package dev.mars.unify.server;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.openapitools.client.api.AdministrationResourceApi;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;

import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.time.Duration;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Opt-in AC72 service identity check. No shared realm, administrator or deployment credentials. */
class KeycloakCheck extends PackagedNodes {
    private final String secret = UUID.randomUUID().toString();

    private Map<String,Object> service(String id, String audience, int lifetime) {
        return Map.of("clientId",id,"secret",secret,"enabled",true,"protocol","openid-connect",
                "serviceAccountsEnabled",true,"standardFlowEnabled",false,
                "attributes",Map.of("access.token.lifespan",Integer.toString(lifetime)),
                "protocolMappers",List.of(
                        Map.of("name","audience","protocol","openid-connect","protocolMapper","oidc-audience-mapper",
                                "config",Map.of("included.custom.audience",audience,"access.token.claim","true")),
                        Map.of("name","membership","protocol","openid-connect","protocolMapper","oidc-hardcoded-claim-mapper",
                                "config",Map.of("claim.name","groups","claim.value","[\"administrators\"]",
                                        "jsonType.label","JSON","access.token.claim","true"))));
    }

    private Transferable realm(String name) {
        return Transferable.of(json.writeValueAsBytes(Map.of("realm",name,"enabled",true,"sslRequired","none",
                "clients",List.of(service("worker","unify",180),service("unrelated","other",180),
                        service("short","unify",2)))));
    }

    private String issue(String authority, String client) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(authority+"/protocol/openid-connect/token"))
                .timeout(Duration.ofSeconds(15)).header("Content-Type","application/x-www-form-urlencoded")
                .POST(HttpRequest.BodyPublishers.ofString("grant_type=client_credentials&client_id="+client
                        +"&client_secret="+secret)).build();
        var response = http.send(request,HttpResponse.BodyHandlers.ofString());
        assertEquals(200,response.statusCode(),client);
        return json.readTree(response.body()).required("access_token").asString();
    }

    @Test @Timeout(240)
    void serviceIdentities() throws Exception {
        try (var provider = new GenericContainer<>("quay.io/keycloak/keycloak:26.8.2")
                .withCopyToContainer(realm("unify"),"/opt/keycloak/data/import/unify-realm.json")
                .withCopyToContainer(realm("other"),"/opt/keycloak/data/import/other-realm.json")
                .withExposedPorts(8080).withCommand("start-dev","--import-realm")
                .waitingFor(Wait.forHttp("/realms/unify/.well-known/openid-configuration")
                        .withStartupTimeout(Duration.ofSeconds(120)))) {
            provider.start();
            String base = "http://"+provider.getHost()+":"+provider.getMappedPort(8080)+"/realms/";
            String authority = base+"unify";
            var shortLived = issue(authority,"short");
            var expiry = System.nanoTime() + Duration.ofSeconds(3).toNanos();
            token = issue(authority,"worker");
            var audience = issue(authority,"unrelated");
            var issuerMismatch = issue(base+"other","worker");
            try (var node = new Node("keycloak",database.getJdbcUrl(),"target/quarkus-app/quarkus-run.jar",1,
                    List.of("-DUNIFY_ISSUER="+authority))) {
                var contexts = new AdministrationResourceApi(node.client).contexts();
                assertEquals(ns,contexts.getFirst().getNamespace().getId());
                long wait = expiry - System.nanoTime();
                if (wait > 0) Thread.sleep(Duration.ofNanos(wait));
                for (var bearer : List.of("",shortLived,audience,issuerMismatch)) {
                    var request = HttpRequest.newBuilder(node.address.resolve("/api/v1/contexts"))
                            .timeout(Duration.ofSeconds(10));
                    if (!bearer.isEmpty()) request.header("Authorization","Bearer "+bearer);
                    var response = http.send(request.build(),HttpResponse.BodyHandlers.ofString());
                    assertEquals(401,response.statusCode());
                    assertEquals(401,json.readTree(response.body()).required("status").asInt());
                }
            }
            String log = Files.readString(root.resolve("keycloak.log"));
            for (String value : List.of(secret,shortLived,audience,issuerMismatch,token)) assertFalse(log.contains(value));
        }
    }
}
