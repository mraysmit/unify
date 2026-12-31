package dev.mars.unify.server;

import org.openapitools.client.ApiClient;
import org.openapitools.client.ApiException;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import java.net.CookieManager;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/** Browser-style cookies over real HTTPS. No shared trust-store or workstation certificate changes. */
record ProxyScenario(Path temp, String token, UUID org, UUID ns) {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String PROXY = "haproxy:2.8-alpine";
    private static final String CONFIG = "src/main/docker/haproxy.cfg";

    void verify(Network network, GenericContainer<?> first, Map<String,String> settings,
                PostgreSQLContainer database) throws Exception {
        var tls = certificate();
        try (var second = new GenericContainer<>(first.getDockerImageName()).withImagePullPolicy(ignored -> false)
                     .withNetwork(network).withNetworkAliases("unify-b").withEnv(settings).withExposedPorts(8080)
                     .waitingFor(Wait.forHttp("/q/health/ready"));
             var proxy = new GenericContainer<>(PROXY).withNetwork(network).withExposedPorts(8443)
                     .withCopyToContainer(Transferable.of(Files.readAllBytes(Path.of(CONFIG))),"/usr/local/etc/haproxy/haproxy.cfg")
                     .withCopyToContainer(Transferable.of(tls.pem()),"/usr/local/etc/haproxy/tls.pem")) {
            second.start();
            proxy.start();
            var base = URI.create("https://"+proxy.getHost()+":"+proxy.getMappedPort(8443));
            var cookies = new CookieManager();
            var builder = HttpClient.newBuilder().sslContext(tls.context()).cookieHandler(cookies)
                    .connectTimeout(Duration.ofSeconds(5));
            try (var http = builder.build()) {
                var api = new ApiClient().setHttpClientBuilder(builder)
                        .setRequestInterceptor(r -> r.header("Authorization","Bearer "+token).timeout(Duration.ofSeconds(20)));
                api.updateBaseUri(base.toString());
                var admin = new AdministrationResourceApi(api);
                var designs = new DesignResourceApi(api);
                var runs = new RunResourceApi(api);
                var workspace = admin.contexts().getFirst().getWorkspace().getId();
                String owner = route(cookies);
                var draft = slowDraft(designs,workspace);
                // Validate only the input here. The deliberately slow query belongs to the
                // live preview below, where the client can cancel after the first event.
                var sample = new SampleInput().subject(draft.getSubject()).revision(draft.getRevision())
                        .binding("Notes").sample(PreviewDiagnosticsTest.notes("duckdb"));
                var handle = runs.supplySample(workspace,ns,org,sample).getId();
                var design = cookies.getCookieStore().getCookies().stream()
                        .filter(c -> c.getName().equals("UnifyDesign")).findFirst().orElseThrow();
                assertTrue(design.getSecure() && design.isHttpOnly());
                cancelLive(http,base,runs,workspace,draft,handle);
                assertEquals(owner,route(cookies));

                // A dead owner must be removed even for clients presenting its route cookie.
                (owner.equals("a") ? first : second).stop();
                awaitPeer(designs,workspace,draft);
                assertNotEquals(owner,route(cookies));
                var preview = new PreviewInput().subject(draft.getSubject()).revision(draft.getRevision())
                        .sampleIds(Map.of("Notes",handle));
                var missing = assertThrows(ApiException.class,() -> runs.previewCsv(workspace,ns,org,preview));
                assertEquals(404,missing.getCode());
                var replacement = runs.supplySample(workspace,ns,org,sample.sample("account,isin,units\nx,X,1\n"));
                // The fixture compares upper-case text with lower-case 'x'. No branch matches.
                assertEquals(List.of("0"),runs.previewCsv(workspace,ns,org,preview.sampleIds(Map.of("Notes",replacement.getId())))
                        .getSample().getRows().getFirst());
                cancelRun(http,base,designs,runs,workspace,draft,owner.equals("a") ? second : first);
                verifyReadiness(http,base,database);
            }
        }
    }

    private static void verifyReadiness(HttpClient http, URI base, PostgreSQLContainer database) throws Exception {
        // The UI can be served without a database. A 503 here must come from the routing layer.
        var ui = HttpRequest.newBuilder(base.resolve("/ui/")).timeout(Duration.ofSeconds(5)).build();
        assertEquals(200,http.send(ui,HttpResponse.BodyHandlers.discarding()).statusCode());
        try (var db = database.createConnection(""); var sql = db.createStatement()) {
            assertEquals(1,sql.executeUpdate("update flyway_schema_history set success=false where version='1'"));
            try {
                awaitStatus(http,ui,503);
            } finally {
                sql.executeUpdate("update flyway_schema_history set success=true where version='1'");
            }
            awaitStatus(http,ui,200);
            // A successful migration and readable tables still cannot serve draft writes
            // when the revision sequence is missing. Verify withdrawal through HAProxy.
            sql.execute("alter sequence draft_revision rename to unavailable_revision");
            try {
                awaitStatus(http,ui,503);
            } finally {
                sql.execute("alter sequence unavailable_revision rename to draft_revision");
            }
            awaitStatus(http,ui,200);
        }
    }

    private static void awaitStatus(HttpClient http, HttpRequest request, int expected) throws Exception {
        long end = System.nanoTime()+TimeUnit.SECONDS.toNanos(15);
        int status;
        do {
            status = http.send(request,HttpResponse.BodyHandlers.discarding()).statusCode();
            if (status==expected) return;
            Thread.sleep(250);
        } while (System.nanoTime()<end);
        assertEquals(expected,status);
    }

    private static String route(CookieManager cookies) {
        var route = cookies.getCookieStore().getCookies().stream().filter(c -> c.getName().equals("UnifyRoute"))
                .findFirst().orElseThrow(() -> new AssertionError("Missing HTTPS affinity cookie"));
        assertTrue(route.getSecure() && route.isHttpOnly());
        assertTrue(Set.of("a","b").contains(route.getValue()));
        return route.getValue();
    }

    private Draft slowDraft(DesignResourceApi designs, UUID workspace) throws Exception {
        var reader = designs.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER").name("Notes")
                .description("").category("Files").connector("CSV")).getId();
        var plan = JSON.readValue(PreviewDiagnosticsTest.slow("duckdb").json(),Recipe.class);
        plan.getBindings().getFirst().providerId(reader).version(1);
        var design = new Design().name("Proxy preview").description("").readerId(reader).readerVersion(1).recipe(plan);
        return designs.applyDraft("new:"+UUID.randomUUID(),workspace,ns,org,
                new DraftInput().baseVersion(0).design(design),"\"0\"");
    }

    private void cancelLive(HttpClient http, URI base, RunResourceApi runs, UUID ws, Draft draft, UUID handle) throws Exception {
        var id = UUID.randomUUID();
        var body = JSON.writeValueAsString(Map.of("id",id,"subject",draft.getSubject(),
                "revision",draft.getRevision(),"sampleIds",Map.of("Notes",handle)));
        var request = HttpRequest.newBuilder(base.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns
                        +"/workspaces/"+ws+"/preview-events"))
                .header("Authorization","Bearer "+token).header("Content-Type","application/json")
                .header("Accept","text/event-stream").timeout(Duration.ofSeconds(20))
                .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        var response = http.send(request,HttpResponse.BodyHandlers.ofLines());
        try (var lines = response.body()) {
            assertEquals(200,response.statusCode());
            var events = lines.filter(s -> s.startsWith("data:")).map(s -> JSON.readTree(s.substring(5))).iterator();
            var first = events.next();
            assertTrue(first.has("progress"),first::toString);
            runs.cancelPreview(id,ws,ns,org);
            var last = first;
            while (events.hasNext()) last = events.next();
            assertTrue(last.has("problem") && last.toString().contains("preview-cancelled"),last::toString);
        }
    }

    private void cancelRun(HttpClient http, URI base, DesignResourceApi designs, RunResourceApi runs,
                           UUID ws, Draft draft, GenericContainer<?> survivor) throws Exception {
        var dir = "/data/"+org+"/"+ns;
        assertEquals(0,survivor.execInContainer("mkdir","-p",dir).getExitCode());
        survivor.copyFileToContainer(Transferable.of(PreviewDiagnosticsTest.notes("duckdb")),dir+"/input.csv");
        var saved = designs.saveDraft(draft.getSubject(),ws,ns,org,
                new SaveInput().sample("account,isin,units\nx,X,1\n"),"\""+draft.getRevision()+"\"");
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var input = new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(UUID.randomUUID());
        // Discard the original response body. Recover the run ID through the public retry contract.
        var submit = HttpRequest.newBuilder(base.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns+"/executions"))
                .header("Authorization","Bearer "+token).header("Content-Type","application/json")
                .timeout(Duration.ofSeconds(20)).POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(
                        Map.of("pipelineId",pipeline,"version",1,"submissionKey",input.getSubmissionKey())))).build();
        assertEquals(202,http.send(submit,HttpResponse.BodyHandlers.discarding()).statusCode());
        var id = runs.submitExecution(ns,org,input).getId();
        var request = HttpRequest.newBuilder(base.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns+"/runs/"+id+"/events"))
                .header("Authorization","Bearer "+token).header("Accept","text/event-stream")
                .timeout(Duration.ofSeconds(20)).build();
        var response = http.send(request,HttpResponse.BodyHandlers.ofLines());
        try (var lines = response.body()) {
            assertEquals(200,response.statusCode());
            var events = lines.filter(s -> s.startsWith("data:")).map(s -> JSON.readTree(s.substring(5))).iterator();
            var run = events.next();
            while ("QUEUED".equals(run.required("status").asString())) run = events.next();
            assertEquals("RUNNING",run.required("status").asString());
            assertTrue(runs.cancelRun(id,ns,org).getCancelRequested());
            while (events.hasNext()) run = events.next();
            assertEquals("CANCELLED",run.required("status").asString());
            assertEquals("NOT_STARTED",run.required("destination").asString());
            assertEquals("no-store",response.headers().firstValue("Cache-Control").orElse(""));
        }
        var history = runs.runHistory(ns,org,null,null,10,pipeline,null,null);
        assertEquals(List.of(id),history.stream().map(Run::getId).toList());
        assertEquals("input.csv",survivor.execInContainer("ls",dir).getStdout().strip());
    }

    private void awaitPeer(DesignResourceApi designs, UUID ws, Draft draft) throws Exception {
        long end = System.nanoTime()+TimeUnit.SECONDS.toNanos(15);
        while (true) {
            try {
                assertTrue(designs.listDrafts(ws,ns,org).stream().anyMatch(d -> d.getSubject().equals(draft.getSubject())
                        && d.getRevision().equals(draft.getRevision())));
                return;
            } catch (ApiException down) {
                if (down.getCode()!=503 || System.nanoTime()>=end) throw down;
                Thread.sleep(250);
            }
        }
    }

    private record Tls(SSLContext context, String pem) {}

    private Tls certificate() throws Exception {
        Path store = temp.resolve("edge.p12");
        var password = UUID.randomUUID().toString();
        var tool = new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","keytool").toString(),
                "-genkeypair","-alias","edge","-keyalg","RSA","-storetype","PKCS12","-keystore",store.toString(),
                "-storepass",password,"-dname","CN=localhost","-ext","SAN=DNS:localhost,IP:127.0.0.1","-validity","1")
                .redirectErrorStream(true).redirectOutput(temp.resolve("keytool.log").toFile()).start();
        try {
            assertTrue(tool.waitFor(20,TimeUnit.SECONDS));
            assertEquals(0,tool.exitValue());
        } finally { if (tool.isAlive()) tool.destroyForcibly(); }
        var keys = KeyStore.getInstance(store.toFile(),password.toCharArray());
        var cert = keys.getCertificate("edge");
        var trust = KeyStore.getInstance("PKCS12");
        trust.load(null,null);
        trust.setCertificateEntry("edge",cert);
        var factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        factory.init(trust);
        var context = SSLContext.getInstance("TLS");
        context.init(null,factory.getTrustManagers(),null);
        return new Tls(context,pem("CERTIFICATE",cert.getEncoded())
                +pem("PRIVATE KEY",keys.getKey("edge",password.toCharArray()).getEncoded()));
    }

    private static String pem(String type, byte[] bytes) {
        return "-----BEGIN "+type+"-----\n"+Base64.getMimeEncoder(64,new byte[]{'\n'}).encodeToString(bytes)
                +"\n-----END "+type+"-----\n";
    }
}
