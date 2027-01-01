package dev.mars.unify.server;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.Testcontainers;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.images.builder.Transferable;

import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/** Test-only bridge from the real monitor to an isolated Alertmanager and loopback receiver. */
class AlertDeliveryCheck extends PackagedNodes {
    private final String instance = UUID.randomUUID().toString();
    private final BlockingQueue<byte[]> deliveries = new LinkedBlockingQueue<>();

    @Test @Timeout(180)
    void retryAndResolve() throws Exception {
        try (var node = new Node("monitor",database.getJdbcUrl())) {
            node.health("ready",200);
            installMonitor();
            var healthy = monitor(60,0);
            assertEquals("OK queue=0 expired=0 unknown=0",healthy);
            var receiver = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            var attempts = new AtomicInteger();
            receiver.createContext("/"+instance,exchange -> {
                try (exchange) {
                    if (!"POST".equals(exchange.getRequestMethod())) {
                        exchange.sendResponseHeaders(405,-1);
                        return;
                    }
                    deliveries.add(exchange.getRequestBody().readAllBytes());
                    exchange.sendResponseHeaders(attempts.incrementAndGet()==1 ? 503 : 200,-1);
                }
            });
            receiver.start();
            try (var manager = manager(receiver.getAddress().getPort());
                 var db = database.createConnection(""); var sql = db.createStatement()) {
                manager.start();
                var api = URI.create("http://"+manager.getHost()+":"+manager.getMappedPort(9093)+"/api/v2/alerts");
                sql.execute("alter role run_monitor nologin");
                String failure = monitor(60,3);
                assertEquals("UNKNOWN run monitor unavailable",failure);
                var start = Instant.now().minusSeconds(5);
                notifyManager(api,start,start.plusSeconds(180),failure);
                expect("firing",failure);
                expect("firing",failure);
                sql.execute("alter role run_monitor login");
                assertEquals(healthy,monitor(60,0));
                notifyManager(api,start,Instant.now().minusSeconds(1),healthy);
                expect("resolved",healthy);
            } finally {
                receiver.stop(0);
            }
        }
    }

    private GenericContainer<?> manager(int port) {
        Testcontainers.exposeHostPorts(port);
        String config = """
                route:
                  receiver: rehearsal
                  group_wait: 0s
                  group_interval: 2s
                  repeat_interval: 1h
                receivers:
                - name: rehearsal
                  webhook_configs:
                  - url: http://host.testcontainers.internal:%d/%s
                    send_resolved: true
                """.formatted(port,instance);
        return new GenericContainer<>("prom/alertmanager:v0.26.0").withExposedPorts(9093)
                .withCopyToContainer(Transferable.of(config),"/etc/alertmanager/alertmanager.yml")
                .withCommand("--config.file=/etc/alertmanager/alertmanager.yml","--storage.path=/alertmanager",
                        "--cluster.listen-address=").waitingFor(Wait.forHttp("/-/ready"));
    }

    private void notifyManager(URI api, Instant start, Instant end, String summary) throws Exception {
        var payload = Map.of("labels",Map.of("alertname","RunMonitor","instance",instance),
                "annotations",Map.of("summary",summary),"startsAt",start.toString(),"endsAt",end.toString());
        var request = HttpRequest.newBuilder(api).timeout(Duration.ofSeconds(5))
                .header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofByteArray(json.writeValueAsBytes(List.of(payload)))).build();
        assertEquals(200,http.send(request,HttpResponse.BodyHandlers.discarding()).statusCode());
    }

    private void expect(String status, String summary) throws Exception {
        var body = deliveries.poll(30,TimeUnit.SECONDS);
        assertNotNull(body,"Missing "+status+" webhook");
        var notification = json.readTree(body);
        assertEquals("rehearsal",notification.required("receiver").asString());
        assertEquals(status,notification.required("status").asString());
        var alerts = notification.required("alerts");
        assertEquals(1,alerts.size());
        var alert = alerts.required(0);
        assertEquals(status,alert.required("status").asString());
        assertEquals(instance,alert.required("labels").required("instance").asString());
        assertEquals("RunMonitor",alert.required("labels").required("alertname").asString());
        assertEquals(summary,alert.required("annotations").required("summary").asString());
    }
}
