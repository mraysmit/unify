package dev.mars.unify.server;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.openapitools.client.*;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;
import org.testcontainers.Testcontainers;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.MountableFile;

import javax.net.ssl.SSLHandshakeException;
import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/** Opt-in integrated rehearsal, entirely disposable. No installation data or shared trust store. */
class DeploymentCheck extends CsvLoad {
    private static final String RUNNER = "target/quarkus-app/quarkus-run.jar";
    private record Job(Plan plan, ExecutionInput input) {}
    private final Map<UUID,Job> jobs = new LinkedHashMap<>();
    private UUID workspace;
    private List<Plan> plans;
    private Path expected;
    private final Map<String,Double> worst = new TreeMap<>();
    private final Map<String,Object> evidence = new LinkedHashMap<>();

    @Test @Timeout(840)
    void exercise() throws Exception {
        int waves = Integer.parseInt(System.getProperty("unify.deployment.waves","1"));
        assertTrue(waves>=1 && waves<=10);
        Files.createDirectories(folder());
        var input = new StringBuilder("id,label\n");
        for (int i=ROWS; i>0; i--) input.append(i).append(",item-").append(i).append('\n');
        Files.writeString(folder().resolve("input.csv"),input);
        expected = Files.writeString(root.resolve("expected.csv"),csv(ROWS));
        try (var identity = new DeploymentIdentity()) {
            String authority = identity.start();
            token = identity.issue(http,authority,"load");
            var visitor = identity.issue(http,authority,"visitor");
            var tls = ProxyScenario.certificate(root);
            try (var first = new LoadResources(Files.createDirectory(root.resolve("a")),folder());
                 var second = new LoadResources(Files.createDirectory(root.resolve("b")),folder());
                 var a = backend("a",authority,first);
                 var b = backend("b",authority,second);
                 var proxy = proxy(a,b,tls)) {
                proxy.start();
                var edge = URI.create("https://"+proxy.getHost()+":"+proxy.getMappedPort(8443));
                var clients = sessions(edge,tls,visitor);
                workspace = workspace(clients.getFirst().api);
                assertEquals(workspace,workspace(clients.getLast().api));
                plans = List.of(setup(clients.getFirst().api,workspace,"sqlite"),
                        setup(clients.getLast().api,workspace,"duckdb"));
                for (var client : clients)
                    for (var plan : plans) preview(client.runs,workspace,plan);
                first.begin();
                second.begin();
                for (int i=1; i<=waves; i++) wave(clients,i);
                measure("a",first,a);
                measure("b",second,b);
                var owner = clients.getFirst();
                var peer = clients.getLast();
                (owner.route.equals("a") ? a : b).crash();
                awaitFailover(owner,peer.route);
                replay(owner.runs);
            }
            var backup = restore(authority);
            assertProfile(worst);
            Files.writeString(backup.resolve("verified.json"),json.writeValueAsString(worst));
        }
    }

    private Node backend(String name, String authority, LoadResources resources) throws Exception {
        var options = new ArrayList<>(resources.options());
        options.add("-DUNIFY_ISSUER="+authority);
        return new Node(name,database.getJdbcUrl(),RUNNER,1,options);
    }

    private void measure(String name, LoadResources resources, Node node) throws Exception {
        node.health("ready",200);
        var metrics = new TreeMap<String,Double>();
        resources.finish(node.process,metrics);
        evidence.put("node-"+name,metrics);
        metrics.forEach((key,value) -> worst.merge(key,value,Math::max));
        System.out.println("Backend "+name+" "+json.writeValueAsString(metrics));
        for (var key : List.of("heapMiB","nativeMiB","rssMiB"))
            assertTrue(metrics.getOrDefault(key,0.0)>0,key);
    }

    private GenericContainer<?> proxy(Node a, Node b, ProxyScenario.Tls tls) throws Exception {
        a.health("ready",200);
        b.health("ready",200);
        Testcontainers.exposeHostPorts(a.address.getPort(),b.address.getPort());
        String config = Files.readString(Path.of("src/main/docker/haproxy.cfg"))
                .replace("unify-a:8080","host.testcontainers.internal:"+a.address.getPort())
                .replace("unify-b:8080","host.testcontainers.internal:"+b.address.getPort());
        return new GenericContainer<>("haproxy:2.8-alpine").withExposedPorts(8443)
                .withCopyToContainer(Transferable.of(config),"/usr/local/etc/haproxy/haproxy.cfg")
                .withCopyToContainer(Transferable.of(tls.pem()),"/usr/local/etc/haproxy/tls.pem");
    }

    private record Session(ApiClient api, RunResourceApi runs, CookieManager cookies, String route) {}

    private List<Session> sessions(URI edge, ProxyScenario.Tls tls, String visitor) throws Exception {
        var request = HttpRequest.newBuilder(edge.resolve("/api/v1/contexts")).timeout(Duration.ofSeconds(10)).build();
        assertThrows(SSLHandshakeException.class,() -> http.send(request,HttpResponse.BodyHandlers.discarding()));
        try (var trusted = HttpClient.newBuilder().sslContext(tls.context()).build()) {
            // Wait through both fall intervals so a failed probe cannot hide behind initial rotation.
            Thread.sleep(3000);
            var response = trusted.send(request,HttpResponse.BodyHandlers.discarding());
            assertEquals(401,response.statusCode());
            assertTrue(Set.of("TLSv1.2","TLSv1.3").contains(response.sslSession().orElseThrow().getProtocol()));
        }
        var denied = client(edge,tls,new CookieManager(),visitor);
        var error = assertThrows(ApiException.class,() ->
                new DesignResourceApi(denied).catalogue(ns,org,null,null,null,null,10,null));
        assertEquals(403,error.getCode());
        var sessions = new LinkedHashMap<String,Session>();
        for (int i=0; i<6 && sessions.size()<2; i++) {
            var cookies = new CookieManager();
            var api = client(edge,tls,cookies,token);
            workspace(api);
            String route = ProxyScenario.route(cookies);
            sessions.put(route,new Session(api,new RunResourceApi(api),cookies,route));
        }
        assertEquals(Set.of("a","b"),sessions.keySet());
        return List.copyOf(sessions.values());
    }

    private ApiClient client(URI edge, ProxyScenario.Tls tls, CookieManager cookies, String bearer) {
        var builder = HttpClient.newBuilder().sslContext(tls.context()).cookieHandler(cookies)
                .connectTimeout(Duration.ofSeconds(5));
        var api = new ApiClient().setHttpClientBuilder(builder).setRequestInterceptor(r ->
                r.header("Authorization","Bearer "+bearer).timeout(Duration.ofSeconds(15)));
        api.updateBaseUri(edge.toString());
        return api;
    }

    private UUID workspace(ApiClient api) throws Exception {
        var scope = new AdministrationResourceApi(api).contexts().getFirst();
        assertEquals(ns,scope.getNamespace().getId());
        return scope.getWorkspace().getId();
    }

    private void awaitFailover(Session owner, String peer) throws Exception {
        long end = System.nanoTime()+TimeUnit.SECONDS.toNanos(15);
        do {
            try {
                assertEquals(workspace,workspace(owner.api));
                assertEquals(peer,ProxyScenario.route(owner.cookies));
                return;
            } catch (ApiException failure) {
                if (!Set.of(502,503,504).contains(failure.getCode())) throw failure;
            }
            Thread.sleep(250);
        } while (System.nanoTime()<end);
        fail("No healthy peer");
    }

    private void wave(List<Session> clients, int number) throws Exception {
        var gate = new CyclicBarrier(READERS+1);
        var readers = new ArrayList<Future<List<Double>>>();
        var pending = new ArrayList<UUID>();
        var waits = new ArrayList<Double>();
        var previews = new ArrayList<Double>();
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (int i=0; i<READERS; i++) {
                var plan = plans.get(i%2);
                var client = clients.get(i/2);
                readers.add(pool.submit(() -> {
                    gate.await(10,TimeUnit.SECONDS);
                    var times = new ArrayList<Double>();
                    for (int n=0; n<PREVIEWS; n++) times.add(preview(client.runs,workspace,plan));
                    return times;
                }));
            }
            gate.await(10,TimeUnit.SECONDS);
            long start = System.nanoTime();
            for (int i=0; i<JOBS; i++) {
                var job = job(plans.get(i%2));
                var id = clients.get((i/2)%2).runs.submitExecution(ns,org,job.input).getId();
                assertNull(jobs.put(id,job));
                pending.add(id);
            }
            for (int i=0; i<JOBS; i++) {
                var id = pending.get(i);
                var run = completed(clients.get(1-(i/2)%2).runs,id,jobs.get(id),start);
                waits.add(Duration.between(Instant.parse(run.getSubmittedAt()),Instant.parse(run.getStartedAt()))
                        .toNanos()/1e6);
            }
            double seconds = (System.nanoTime()-start)/1e9;
            for (int i=0; i<plans.size(); i++) {
                var times = new ArrayList<Double>();
                for (int j=i; j<READERS; j+=2) times.addAll(readers.get(j).get(30,TimeUnit.SECONDS));
                System.out.println(plans.get(i).engine()+" preview p95 ms "+p95(times));
                previews.addAll(times);
            }
            assertEquals(READERS*PREVIEWS,previews.size());
            var metrics = Map.of("previewP95Ms",p95(previews),"queueP95Ms",p95(waits),"jobsPerSecond",JOBS/seconds);
            System.out.println("HTTPS wave "+number+" "+json.writeValueAsString(metrics));
            evidence.put("wave-"+number,metrics);
            metrics.forEach((key,value) -> worst.merge(key,value,
                    key.equals("jobsPerSecond") ? Math::min : Math::max));
        }
        for (var session : clients) assertEquals(session.route,ProxyScenario.route(session.cookies));
        for (var id : pending) assertEquals(-1L,Files.mismatch(expected,output(id)));
        countFiles(folder(),number*JOBS+1);
    }

    private Job job(Plan plan) {
        return new Job(plan,new ExecutionInput().pipelineId(plan.pipeline()).version(1).submissionKey(UUID.randomUUID()));
    }

    private Run completed(RunResourceApi runs, UUID id, Job job, long start) throws Exception {
        do {
            var run = runs.getRun(id,ns,org);
            if (run.getEndedAt()!=null) {
                assertEquals(id,run.getId());
                assertEquals("COMPLETED",run.getStatus(),run.getIssue());
                assertEquals("COMMITTED",run.getDestination());
                assertTrue(job.plan.engine().equalsIgnoreCase(run.getEngine()));
                assertEquals(ROWS,run.getRecordsRead());
                assertEquals(ROWS,run.getRecordsWritten());
                return run;
            }
            Thread.sleep(50);
        } while (System.nanoTime()-start<TimeUnit.SECONDS.toNanos(90));
        return fail("Execution backlog did not drain");
    }

    private void replay(RunResourceApi runs) throws Exception {
        var first = jobs.entrySet().iterator().next();
        assertEquals(first.getKey(),runs.submitExecution(ns,org,first.getValue().input).getId());
    }

    private void countFiles(Path directory, int count) throws Exception {
        try (var files = Files.list(directory)) { assertEquals(count,files.count()); }
    }

    private void copyNamespace(Path from, Path to) throws Exception {
        Files.createDirectories(to);
        try (var files = Files.list(from)) {
            for (var file : files.toList()) {
                assertTrue(Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS));
                var copy = Files.copy(file,to.resolve(file.getFileName()));
                assertEquals(-1L,Files.mismatch(file,copy));
            }
        }
        countFiles(to,jobs.size()+1);
    }

    private Path restore(String authority) throws Exception {
        // Both writers have stopped. Take the archive and the namespace at the same quiet point.
        var dump = database.execInContainer("pg_dump","-U",database.getUsername(),"-Fc","-f","/tmp/unify.dump",
                database.getDatabaseName());
        assertEquals(0,dump.getExitCode(),dump.getStderr());
        var directory = Files.createTempDirectory(Files.createDirectories(Path.of("../target/rehearsals")),"stage-");
        System.out.println("Reference backup "+directory.toAbsolutePath().normalize());
        var archive = directory.resolve("unify.dump");
        database.copyFileFromContainer("/tmp/unify.dump",archive.toString());
        var backup = directory.resolve("files").resolve(root.relativize(folder()));
        copyNamespace(folder(),backup);
        evidence.put("organisation",org);
        evidence.put("namespace",ns);
        evidence.put("workspace",workspace);
        evidence.put("issuerAtBackup",authority);
        evidence.put("adminGroup","administrators");
        evidence.put("executionCount",jobs.size());
        evidence.put("postgres","18.6");
        evidence.put("createdAt",Instant.now().toString());
        Files.writeString(directory.resolve("manifest.json"),json.writeValueAsString(evidence));
        database.stop();
        var restored = root.resolve("restored");
        var data = restored.resolve(root.relativize(folder()));
        copyNamespace(backup,data);
        try (var target = new PostgreSQLContainer("postgres:18.6-alpine")) {
            target.start();
            target.copyFileToContainer(MountableFile.forHostPath(archive),"/tmp/unify.dump");
            var result = target.execInContainer("pg_restore","-U",target.getUsername(),"--exit-on-error",
                    "-d",target.getDatabaseName(),"/tmp/unify.dump");
            assertEquals(0,result.getExitCode(),result.getStderr());
            try (var node = new Node("restored",target.getJdbcUrl(),RUNNER,1,
                    List.of("-DUNIFY_ISSUER="+authority,"-Dunify.csv-root="+restored))) {
                node.health("ready",200);
                assertEquals(workspace,workspace(node.client));
                var designs = new DesignResourceApi(node.client);
                for (var plan : plans)
                    assertEquals(plan.draft(),designs.readDraft(plan.draft().getSubject(),workspace,ns,org));
                for (var entry : jobs.entrySet()) {
                    var id = entry.getKey();
                    completed(node.runs,id,entry.getValue(),System.nanoTime());
                    assertEquals(-1L,Files.mismatch(expected,data.resolve(id+".csv")));
                }
                replay(node.runs);
                var next = job(plans.getFirst());
                var id = node.runs.submitExecution(ns,org,next.input).getId();
                assertFalse(jobs.containsKey(id));
                completed(node.runs,id,next,System.nanoTime());
                assertEquals(-1L,Files.mismatch(expected,data.resolve(id+".csv")));
                countFiles(data,jobs.size()+2);
                countFiles(folder(),jobs.size()+1);
                System.out.println("Restored "+jobs.size()+" committed executions and verified a new write");
            }
        }
        return directory;
    }
}
