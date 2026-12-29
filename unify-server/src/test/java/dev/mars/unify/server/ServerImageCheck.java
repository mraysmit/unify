package dev.mars.unify.server;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.images.builder.Transferable;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.*;
import java.nio.file.Path;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Opt-in check of an already built local image. The issuer and database have no production configuration. */
class ServerImageCheck {
    private final ObjectMapper json = new ObjectMapper();

    @Test void imageServesTheVerifiedContractAndUi() throws Exception {
        withImage((network,app,settings,http,token,org,ns,db) -> {
            var base = URI.create("http://"+app.getHost()+":"+app.getMappedPort(8080));
            var runtime = app.execInContainer("sh","-ec",
                    "test $(id -u) != 0 && test -w /data && test ! -w /app && ! command -v mvn && ! command -v node");
            assertEquals(0,runtime.getExitCode(),runtime.getStderr());
            var ui = http.send(HttpRequest.newBuilder(base.resolve("/ui/")).build(),HttpResponse.BodyHandlers.ofString());
            assertEquals(200,ui.statusCode());
            assertTrue(ui.body().contains("/ui/assets/"));
            var contract = http.send(HttpRequest.newBuilder(base.resolve("/q/openapi?format=json")).build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(json.readTree(Path.of("../unify-api/src/main/openapi/openapi.json").toFile()),
                    json.readTree(contract.body()));
            var auth = HttpRequest.newBuilder(base.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns+"/capabilities"))
                    .header("Authorization","Bearer "+token).build();
            var response = http.send(auth,HttpResponse.BodyHandlers.ofString());
            assertEquals(200,response.statusCode());
            assertEquals("Alex",json.readTree(response.body()).required("displayName").asText());
        });
    }

    @Test @Timeout(180)
    void proxyRoutesLivePreviewsAndRecoversAfterOwnerLoss(@TempDir Path temp) throws Exception {
        withImage((network,app,settings,http,token,org,ns,db) ->
                new ProxyScenario(temp,token,org,ns).verify(network,app,settings,db));
    }

    private interface Scenario {
        void run(Network network, GenericContainer<?> app, Map<String,String> settings, HttpClient http,
                 String token, UUID org, UUID ns, PostgreSQLContainer db) throws Exception;
    }

    private void withImage(Scenario scenario) throws Exception {
        String image = Objects.requireNonNull(System.getProperty("unify.image"),"Pass -Dunify.image=<local tag>");
        String identity = "http://identity";
        UUID org = UUID.randomUUID(), ns = UUID.randomUUID();
        try (var http = HttpClient.newHttpClient(); var keys = new LocalIssuer(); var network = Network.newNetwork();
             var db = new PostgreSQLContainer("postgres:18.6-alpine").withNetwork(network).withNetworkAliases("store")) {
            var jwks = http.send(HttpRequest.newBuilder(URI.create(keys.issuer+"/keys")).build(),
                    HttpResponse.BodyHandlers.ofByteArray());
            assertEquals(200,jwks.statusCode());
            var discovery = json.writeValueAsBytes(Map.of("issuer",identity,"jwks_uri",identity+"/keys.json",
                    "authorization_endpoint",identity+"/authorize","token_endpoint",identity+"/token"));
            String web = "/usr/share/nginx/html/";
            try (var issuer = new GenericContainer<>("nginx:1.29.8-alpine").withNetwork(network)
                         .withNetworkAliases("identity")
                         .withCopyToContainer(Transferable.of(discovery),web+".well-known/openid-configuration")
                         .withCopyToContainer(Transferable.of(jwks.body()),web+"keys.json");
                 var app = new GenericContainer<>(DockerImageName.parse(image)).withImagePullPolicy(ignored -> false)
                         .withNetwork(network).withNetworkAliases("unify-a").withExposedPorts(8080).waitingFor(Wait.forHttp("/q/health/ready"))) {
                db.start();
                issuer.start();
                var settings = Map.of("UNIFY_ORGANISATION",org.toString(),"UNIFY_NAMESPACE",ns.toString(),
                        "UNIFY_ADMIN_GROUP","administrators","UNIFY_ISSUER",identity,"UNIFY_AUDIENCE","unify",
                        "UNIFY_BROWSER_CLIENT","browser","UNIFY_DB_USER",db.getUsername(),"UNIFY_DB_PASSWORD",db.getPassword(),
                        "UNIFY_DB_URL","jdbc:postgresql://store:5432/"+db.getDatabaseName());
                app.withEnv(settings).start();
                scenario.run(network,app,settings,http,keys.jwt("unify",List.of("administrators"),240,identity),org,ns,db);
            }
        }
    }
}
