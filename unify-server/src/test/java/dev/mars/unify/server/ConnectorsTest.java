package dev.mars.unify.server;

import com.sun.net.httpserver.HttpServer;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.io.files.records.*;
import dev.mars.jtable.pipeline.execution.*;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

class ConnectorsTest {
    @TempDir Path root;
    final UUID org = UUID.randomUUID(), ns = UUID.randomUUID(), provider = UUID.randomUUID();
    Path dir;
    CsvPipeline pipeline;
    static final TableSchema SCHEMA = TableSchema.of(List.of(ColumnDefinition.required("id",LogicalType.INT32),
            ColumnDefinition.nullable("name",LogicalType.STRING)));
    static final String CSV = "id,name\n1,José & <team>\n2,\\N\n";
    @BeforeEach void init() throws IOException {
        dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        pipeline = new CsvPipeline(new ServerCsv(root));
    }
    static Connector settings(String json) {
        return new tools.jackson.databind.ObjectMapper().readValue(json, Connector.class);
    }
    Recipe recipe(Connector in, Connector out) {
        return new Recipe("sqlite", List.of(new Binding("Entries",provider,1,
                List.of(new Field("id", LogicalType.INT32,false), new Field("name",LogicalType.STRING,true)),in)),
                List.of(new Stage(StageKind.OUTPUT, "ResultRows", List.of("Entries"),
                        "select id,name from Entries order by id",false,null,null)),out);
    }

    @ParameterizedTest @ValueSource(strings={"CSV","JSON","XML"})
    void preparedBytesAndRoundTrip(String format) throws Exception {
        var options = Connector.of(format);
        var plan = recipe(Connector.CSV,options);
        var sample = pipeline.preview(CSV, plan);
        assertEquals("COMPLETED", sample.status(),sample.issue());
        try (var files = Files.list(dir)) { assertEquals(0,files.count()); }
        Files.writeString(dir.resolve("input.csv"), CSV);
        var id = UUID.randomUUID();
        var result = pipeline.execute(org,ns,id,StagesTest.CONTROL,plan);
        assertEquals("COMMITTED",result.destination(),result.issue());
        var file = dir.resolve(id + "." + format.toLowerCase(Locale.ROOT));
        assertArrayEquals(sample.preview().prepared().getBytes(StandardCharsets.UTF_8),Files.readAllBytes(file));
        var back = pipeline.preview(Files.readString(file), recipe(options, Connector.CSV));
        assertEquals("COMPLETED",back.status(),back.issue());
        assertEquals(CSV,back.preview().csv());
        if (format.equals("JSON")) {
            assertEquals("[{\"id\":1,\"name\":\"José & <team>\"},{\"id\":2,\"name\":null}]",sample.preview().prepared());
            var pretty = settings("{\"format\":\"JSON\",\"indented\":true,\"replace\":true}");
            var target = Files.writeString(dir.resolve("output.json"),"previous");
            var cancel = new CsvPipeline.Control() {
                public void progress(int r,int w) {}
                public void beforePublication(int r,int w) { throw new CsvPipeline.Cancelled(); }
            };
            assertEquals("CANCELLED",pipeline.execute(org,ns,id,cancel,recipe(null,pretty)).status());
            assertEquals("previous", Files.readString(target));
            assertEquals("COMMITTED",pipeline.execute(org,ns,id,StagesTest.CONTROL,recipe(null,pretty)).destination());
            assertTrue(Files.readString(target).contains("\n"));
        }
    }

    @Test void rangesAndMalformedDocuments() {
        var csv = settings("{\"format\":\"CSV\",\"headerRecord\":2,\"first\":3,\"last\":4,\"skipBlank\":true}");
        var sample = pipeline.preview("\ufeffintro\nid,name\n1,\"one\ntwo\"\n\ntrailer\n",recipe(csv,null));
        assertEquals(3,sample.skipped());
        assertEquals("one\ntwo",sample.preview().rows().getFirst().getLast());
        var json = settings("{\"format\":\"JSON\",\"first\":2,\"last\":2,\"member\":\"data\"}");
        var selected = pipeline.preview("{\"data\":[{},{\"id\":2},{}]}",recipe(json,null));
        assertEquals(2,selected.skipped());
        assertEquals("2",selected.preview().rows().getFirst().getFirst());
        assertEquals("FAILED",pipeline.preview("{\"data\":[{}]}",recipe(json,null)).status());
        var xml = settings("{\"format\":\"XML\",\"namespace\":\"urn:test\",\"first\":2}");
        var doc = "<a:records xmlns:a='urn:test'><a:row/><a:row><a:id>2</a:id><a:name/></a:row></a:records>";
        var parsed = pipeline.preview(doc,recipe(xml,null));
        assertEquals(1,parsed.skipped());
        assertEquals("",parsed.preview().rows().getFirst().getLast());
        for (var bad : List.of("[{\"id\":1,\"id\":2}]", "[{\"id\":1,\"name\":{}}]", "[true]", "[] []"))
            assertEquals("FAILED",pipeline.preview(bad,recipe(Connector.of("JSON"),null)).status());
        for (var bad : List.of("<!DOCTYPE records><records/>", "<records><row><id>1</id><id>2</id></row></records>",
                "<records><row><id>1</id><name><n/></name></row></records>"))
            assertEquals("FAILED",pipeline.preview(bad,recipe(Connector.of("XML"),null)).status());
        for (var bad : List.of("id,\n1,x\n", "id,name\n\n", "id,id\n1,2\n"))
            assertEquals("FAILED",pipeline.preview(bad,recipe(null,null)).status());
    }

    @ParameterizedTest @ValueSource(strings={"H2","SQLITE"})
    void transactionalAppendAndBoundRead(String format) throws Exception {
        String jdbc = format.equals("H2") ? "jdbc:h2:file:" + dir.resolve("test") : "jdbc:sqlite:" + dir.resolve("test.sqlite");
        try (var db = DriverManager.getConnection(jdbc,"sa",""); var sql = db.createStatement()) {
            sql.execute("create table \"target\" (\"id\" integer not null unique, \"name\" varchar(60))");
        }
        var options = Connector.of(format);
        var props = "file=test\ntable=target\nformat=" + format;
        Files.writeString(dir.resolve("output.properties"),props);
        var file = Files.writeString(dir.resolve("input.csv"),"id,name\n1,a\n1,b\n");
        var plan = recipe(null,options);
        assertNull(pipeline.preview(CSV,plan).preview().prepared());
        var failed = pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,plan);
        assertEquals("FAILED",failed.status());
        try (var db = DriverManager.getConnection(jdbc,"sa",""); var sql = db.createStatement();
             var rs = sql.executeQuery("select count(*) from \"target\"")) {
            assertTrue(rs.next());
            assertEquals(0,rs.getInt(1));
        }
        Files.writeString(file,CSV);
        var run = pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,plan);
        assertEquals("COMMITTED",run.destination(),run.issue());
        Files.writeString(dir.resolve("reader-" + provider + ".properties"),
                props + "\nquery=SELECT * FROM \"target\" WHERE \"id\">? ORDER BY \"id\"\nparam.1=0");
        var sub = settings("{\"format\":\""+format+"\",\"first\":2}");
        var offline = pipeline.preview(CSV,recipe(sub,null));
        assertEquals(1,offline.skipped());
        assertEquals(1,offline.written());
        assertTrue(pipeline.test(org,ns,provider,format,false).toLowerCase(Locale.ROOT).contains(format.toLowerCase(Locale.ROOT)));
        var read = pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,recipe(sub,null));
        assertEquals("COMMITTED", read.destination(),read.issue());
        assertEquals(1,read.skipped());
        assertEquals(1,read.written());
        assertThrows(IllegalArgumentException.class, () -> JdbcRecords.validateQuery("select * from x where a=?",0));
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void mixedHoldingsWithStagedResponse(String engine) throws Exception {
        var instruments = UUID.randomUUID();
        var rates = UUID.randomUUID();
        var original = StagesTest.holdings(engine,provider,instruments,rates);
        var bindings = new ArrayList<>(original.bindings());
        bindings.set(1,new Binding("Instruments",instruments,1,bindings.get(1).fields(),Connector.of("HTTP_JSON")));
        bindings.set(2,new Binding("FxRates",rates,1,bindings.get(2).fields(),Connector.of("XML")));
        var plan = new Recipe(engine,bindings,original.stages());
        var json = new tools.jackson.databind.ObjectMapper();
        var response = json.writeValueAsString(StagesTest.INSTRUMENTS.lines().skip(1).map(s -> s.split(","))
                .map(pair -> Map.of("instrument",pair[0],"ccy",pair[1])).toList());
        var xml = StagesTest.RATES.lines().skip(1).map(s -> s.split(","))
                .map(pair -> "<row><ccy>"+pair[0]+"</ccy><rate>"+pair[1]+"</rate></row>")
                .collect(java.util.stream.Collectors.joining("","<records>","</records>"));
        var sample = json.writeValueAsString(Map.of("Holdings",StagesTest.HOLDINGS,"Instruments",response,"FxRates",xml));
        var preview = pipeline.preview(sample,plan);
        assertEquals("COMPLETED",preview.status(),preview.issue());
        assertEquals(5,preview.written());
        var calls = new AtomicInteger();
        var http = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        http.createContext("/", exchange -> {
            calls.incrementAndGet();
            exchange.getResponseHeaders().add("Content-Type","application/json");
            var bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200,bytes.length);
            try (var body = exchange.getResponseBody()) { body.write(bytes); }
        });
        http.start();
        try {
            Files.writeString(dir.resolve("input.csv"),StagesTest.HOLDINGS);
            Files.writeString(dir.resolve("reader-"+instruments+".properties"),"url=http://127.0.0.1:"+http.getAddress().getPort()+"/");
            Files.writeString(dir.resolve("reader-"+rates+".xml"),xml);
            var id = UUID.randomUUID();
            var outcome = pipeline.execute(org,ns,id,StagesTest.CONTROL,plan);
            assertEquals("COMMITTED",outcome.destination(),outcome.issue());
            assertEquals(1,calls.get());
            assertEquals(28,outcome.read());
            assertEquals(StagesTest.EXPECTED,Files.readString(dir.resolve(id+".csv")));
        } finally { http.stop(0); }
    }

    @Test void slowAndFailedListenersAreIsolatedAndCancellationStopsPublication() throws Exception {
        var interval = java.time.Duration.ofMillis(20);
        var observed = new java.util.concurrent.CountDownLatch(1);
        var blocked = new java.util.concurrent.CountDownLatch(1);
        var plan = recipe(null,null);
        Files.writeString(dir.resolve("input.csv"),CSV);
        try (var slow = new Progress(interval, event -> {
            observed.countDown();
            try { blocked.await(); } catch (InterruptedException closed) { Thread.currentThread().interrupt(); }
        })) {
            var outcome = assertTimeoutPreemptively(java.time.Duration.ofSeconds(5),
                    () -> pipeline.preview(CSV,plan,slow));
            assertTrue(observed.await(2, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(CSV,outcome.preview().csv());
            slow.cancel();
            assertEquals("CANCELLED",pipeline.preview(CSV,plan,slow).status());
        } finally { blocked.countDown(); }
        var failed = new java.util.concurrent.CountDownLatch(1);
        try (var listener = new Progress(interval, event -> {
            failed.countDown();
            throw new IllegalStateException("Listener stopped");
        })) {
            var run = UUID.randomUUID();
            assertEquals("COMMITTED",pipeline.execute(org,ns,run,StagesTest.CONTROL,plan,listener).destination());
            assertTrue(failed.await(2,java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(CSV,Files.readString(dir.resolve(run + ".csv")));
            var id = UUID.randomUUID();
            var control = new CsvPipeline.Control() {
                public void progress(int r,int w) {}
                public void progress(String phase,int r,int w) {
                    if (phase.equals("stage-ResultRows") && r == 2) listener.cancel();
                }
                public void beforePublication(int r,int w) { fail("Cancelled before publication"); }
            };
            assertEquals("CANCELLED",pipeline.execute(org,ns,id,control,plan,listener).status());
            assertFalse(Files.exists(dir.resolve(id + ".csv")));
        }
    }

    @Test void localSettingsRequireNoLiveConnection() {
        var props = new Properties();
        props.setProperty("file","unprovisioned");
        props.setProperty("query","SELECT * FROM records WHERE id=?");
        props.setProperty("credential","UNIFY_SECRET_TEST");
        assertThrows(IllegalArgumentException.class, () -> ServerCsv.JdbcSettings.validate(props,"H2"));
        props.setProperty("param.1","42");
        assertEquals(List.of("42"),ServerCsv.JdbcSettings.validate(props,"H2").params());
        props.setProperty("password","invalid");
        assertThrows(IllegalArgumentException.class, () -> ServerCsv.JdbcSettings.validate(props,"H2"));
        props.clear();
        props.setProperty("url","https://example.invalid/data");
        assertEquals(5000,HttpInput.settings(props).timeout());
        props.setProperty("header.Cookie","invalid");
        assertThrows(IllegalArgumentException.class, () -> HttpInput.settings(props));
    }

    @Test void singleResponseAndHandshake() throws Exception {
        var calls = new AtomicInteger();
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/data", e -> {
            calls.incrementAndGet();
            e.getResponseHeaders().add("Content-Type","application/json");
            byte[] content = "[{\"id\":3,\"name\":\"API\"}]".getBytes(StandardCharsets.UTF_8);
            e.sendResponseHeaders(200,content.length);
            try (var body = e.getResponseBody()) { body.write(content); }
        });
        server.createContext("/redirect", e -> {
            e.getResponseHeaders().add("Location","/data");
            e.sendResponseHeaders(302,-1);
            e.close();
        });
        server.createContext("/denied", e -> { e.sendResponseHeaders(401,-1); e.close(); });
        server.start();
        String host = "http://127.0.0.1:" + server.getAddress().getPort();
        Path config = dir.resolve("reader-" + provider + ".properties");
        try {
            for (String header : List.of("Authorization","Cookie","Proxy-Authorization"))
                assertThrows(IllegalArgumentException.class, () -> new HttpInput(URI.create(host), Map.of(header,"x"),null,1000));
            assertThrows(IllegalArgumentException.class, () -> new HttpInput(URI.create("https://u:p@example.com"),Map.of(),null,1000));
            Files.writeString(config,"url=" + host + "/data");
            pipeline.test(org,ns,provider,"HTTP_JSON",false);
            assertEquals(0,calls.get());
            pipeline.test(org,ns,provider,"HTTP_JSON",true);
            assertEquals(1,calls.get());
            var plan = recipe(Connector.of("HTTP_JSON"),null);
            var id = UUID.randomUUID();
            var result = pipeline.execute(org,ns,id,StagesTest.CONTROL,plan);
            assertEquals("COMMITTED",result.destination(),result.issue());
            assertEquals("id,name\n3,API\n",Files.readString(dir.resolve(id+".csv")));
            for (String path : List.of("/redirect","/denied")) {
                Files.writeString(config,"url=" + host + path);
                assertEquals("FAILED",pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,plan).status());
            }
            assertEquals(2,calls.get());
            try (var paths = Files.list(dir)) { assertFalse(paths.anyMatch(p -> p.toString().endsWith(".partial"))); }
        } finally { server.stop(0); }
        assertThrows(IOException.class, () -> pipeline.test(org,ns,provider,"HTTP_JSON",false));
    }
}
