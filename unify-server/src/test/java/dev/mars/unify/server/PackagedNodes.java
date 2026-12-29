package dev.mars.unify.server;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.openapitools.client.ApiClient;
import org.openapitools.client.api.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.images.builder.Transferable;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;

import static org.junit.jupiter.api.Assertions.*;

/** Starts real packaged JVMs on ephemeral ports with a disposable store and issuer. */
abstract class PackagedNodes {
    final UUID org = UUID.randomUUID(), ns = UUID.randomUUID();
    final ObjectMapper json = new ObjectMapper();
    final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
    final PostgreSQLContainer database = new PostgreSQLContainer("postgres:18.6-alpine");
    LocalIssuer issuer;
    String token;
    @TempDir Path root;

    @BeforeEach void start() throws Exception {
        database.start();
        issuer = new LocalIssuer();
        token = issuer.jwt("unify",true,300);
    }

    @AfterEach void stop() {
        try {
            http.close();
            if (issuer != null) issuer.close();
        } finally { database.close(); }
    }

    final class Node implements AutoCloseable {
        final Process process;
        final URI address;
        final ApiClient client;
        final RunResourceApi runs;

        Node(String name, String jdbc) throws Exception {
            this(name,jdbc,"target/quarkus-app/quarkus-run.jar");
        }

        Node(String name, String jdbc, String runner) throws Exception {
            this(name,jdbc,runner,1,List.of());
        }

        Node(String name, String jdbc, String runner, int workers, List<String> options) throws Exception {
            var log = root.resolve(name+".log");
            var command = new ArrayList<>(List.of(Path.of(System.getProperty("java.home"),"bin","java").toString()));
            command.addAll(options);
            Collections.addAll(command,
                    "-Dquarkus.http.host=127.0.0.1","-Dquarkus.http.port=0","-jar",runner);
            var builder = new ProcessBuilder(command);
            builder.environment().putAll(Map.of("UNIFY_ISSUER",issuer.issuer,"UNIFY_BROWSER_CLIENT","browser",
                    "UNIFY_AUDIENCE","unify","UNIFY_ORGANISATION",org.toString(),"UNIFY_NAMESPACE",ns.toString(),
                    "UNIFY_ADMIN_GROUP","administrators","UNIFY_CSV_ROOT",root.toString(),"UNIFY_WORKERS",Integer.toString(workers),
                    "UNIFY_DB_URL",jdbc,"UNIFY_DB_USER",database.getUsername()));
            builder.environment().put("UNIFY_DB_PASSWORD",database.getPassword());
            process = builder.redirectErrorStream(true).redirectOutput(log.toFile()).start();
            try {
                address = listening(log);
                client = authenticated(token);
                runs = new RunResourceApi(client);
            } catch (Throwable failure) {
                close();
                throw failure;
            }
        }

        ApiClient authenticated(String bearer) {
            return new ApiClient().setScheme("http").setHost("127.0.0.1").setPort(address.getPort())
                    .setBasePath("").setRequestInterceptor(r -> r.header("Authorization","Bearer "+bearer)
                            .timeout(Duration.ofSeconds(10)));
        }

        private URI listening(Path log) throws Exception {
            var pattern = Pattern.compile("Listening on: (http://127[.]0[.]0[.]1:[0-9]+)");
            for (int i = 0; i < 450 && process.isAlive(); i++) {
                var match = pattern.matcher(Files.readString(log));
                if (match.find()) return URI.create(match.group(1));
                Thread.sleep(100);
            }
            return fail("No listener from packaged server. See "+log);
        }

        JsonNode health(String check, int status) throws Exception {
            var response = http.send(HttpRequest.newBuilder(address.resolve("/q/health/"+check))
                    .timeout(Duration.ofSeconds(10)).build(),HttpResponse.BodyHandlers.ofString());
            assertEquals(status,response.statusCode(),response.body());
            var body = json.readTree(response.body());
            assertEquals(status == 200 ? "UP" : "DOWN",body.required("status").asText());
            return body;
        }

        void crash() throws Exception {
            process.destroyForcibly();
            assertTrue(process.waitFor(10,TimeUnit.SECONDS));
        }

        @Override public void close() throws Exception {
            if (process.isAlive()) {
                process.destroy();
                if (!process.waitFor(10,TimeUnit.SECONDS)) crash();
            }
        }
    }

    void installMonitor() throws Exception {
        var script = Path.of("../scripts/check-run-alerts.sh");
        database.copyFileToContainer(Transferable.of(Files.readAllBytes(script)),"/tmp/check-runs.sh");
        try (var db = database.createConnection(""); var sql = db.createStatement()) {
            sql.execute("create role run_monitor login");
            sql.execute("grant select (mode,status,submitted_at,lease_until,issue,destination,ended_at) "
                    +"on run_record to run_monitor");
        }
    }

    String monitor(int seconds, int exit) throws Exception {
        var result = database.execInContainer("env","PGUSER=run_monitor","PGDATABASE="+database.getDatabaseName(),
                "UNIFY_QUEUE_SECONDS="+seconds,"sh","/tmp/check-runs.sh");
        assertEquals(exit,result.getExitCode(),result.getStdout());
        assertTrue(result.getStderr().isBlank());
        return result.getStdout().strip();
    }

    Path folder() { return root.resolve(org.toString()).resolve(ns.toString()); }
    Path output(UUID id) { return folder().resolve(id+".csv"); }
}
