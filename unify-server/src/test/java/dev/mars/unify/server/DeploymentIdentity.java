package dev.mars.unify.server;

import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Both principals have the API audience. Only one belongs to the mapped group. */
final class DeploymentIdentity implements AutoCloseable {
    private final String secret = UUID.randomUUID().toString();
    private final ObjectMapper json = new ObjectMapper();
    private final GenericContainer<?> provider = new GenericContainer<>("quay.io/keycloak/keycloak:26.8.2");

    private Map<String,Object> client(String id) {
        return Map.of("clientId",id,"secret",secret,"enabled",true,"protocol","openid-connect",
                "serviceAccountsEnabled",true,"standardFlowEnabled",false,
                "protocolMappers",List.of(
                        Map.of("name","audience","protocol","openid-connect","protocolMapper","oidc-audience-mapper",
                                "config",Map.of("included.custom.audience","unify","access.token.claim","true")),
                        Map.of("name","membership","protocol","openid-connect","protocolMapper","oidc-group-membership-mapper",
                                "config",Map.of("claim.name","groups","full.path","false","access.token.claim","true"))));
    }

    String start() {
        var realm = Map.of("realm","unify","enabled",true,"sslRequired","none","accessTokenLifespan",900,
                "clients",List.of(client("load"),client("visitor")),
                "groups",List.of(Map.of("name","administrators")),
                "users",List.of(Map.of("username","service-account-load","serviceAccountClientId","load",
                        "enabled",true,"groups",List.of("/administrators"))));
        provider.withCopyToContainer(Transferable.of(json.writeValueAsBytes(realm)),
                        "/opt/keycloak/data/import/unify-realm.json")
                .withExposedPorts(8080).withCommand("start-dev","--import-realm")
                .waitingFor(Wait.forHttp("/realms/unify/.well-known/openid-configuration")
                        .withStartupTimeout(Duration.ofSeconds(120))).start();
        return "http://"+provider.getHost()+":"+provider.getMappedPort(8080)+"/realms/unify";
    }

    String issue(HttpClient http, String authority, String client) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(authority+"/protocol/openid-connect/token"))
                .timeout(Duration.ofSeconds(15)).header("Content-Type","application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("grant_type=client_credentials&client_id="+client
                        +"&client_secret="+secret)).build();
        var response = http.send(request,HttpResponse.BodyHandlers.ofString());
        assertEquals(200,response.statusCode(),client);
        return json.readTree(response.body()).required("access_token").asString();
    }

    @Override public void close() { provider.close(); }
}
