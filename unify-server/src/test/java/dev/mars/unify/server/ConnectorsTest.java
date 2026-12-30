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

    @ParameterizedTest @ValueSource(strings={"ISO-8859-1","windows-1252","UTF-16LE","UTF-16BE"})
    void csvEncodingAppliesAtBothFileBoundaries(String encoding) throws Exception {
        var c = settings("{\"format\":\"CSV\",\"encoding\":\""+encoding+"\"}");
        var plan = recipe(c,c);
        var bytes = CSV.getBytes(encoding);
        Files.write(dir.resolve("input.csv"),bytes);
        var preview = pipeline.preview(CSV,plan);
        assertEquals("COMPLETED", preview.status(),preview.issue());
        assertEquals(CSV,preview.preview().prepared());
        assertArrayEquals(bytes, Base64.getDecoder().decode(preview.preview().preparedBase64()));
        var run = UUID.randomUUID();
        var done = pipeline.execute(org,ns,run,StagesTest.CONTROL,plan);
        assertEquals("COMMITTED",done.destination(),done.issue());
        assertArrayEquals(bytes, Files.readAllBytes(dir.resolve(run+".csv")));
    }

    @Test void lossyCsvWriteFailsBeforePublication() throws Exception {
        var latin = settings("{\"format\":\"CSV\",\"encoding\":\"ISO-8859-1\"}");
        var plan = recipe(null,latin);
        String input = "id,name\n1,東京\n";
        assertEquals("FAILED",pipeline.preview(input,plan).status());
        Files.writeString(dir.resolve("input.csv"),input);
        var run = UUID.randomUUID();
        var result = pipeline.execute(org,ns,run,StagesTest.CONTROL,plan);
        assertEquals("FAILED",result.status());
        assertEquals("NOT_STARTED",result.destination());
        try (var files = Files.list(dir)) { assertEquals(List.of("input.csv"),files.map(p -> p.getFileName().toString()).toList()); }
        assertThrows(RuntimeException.class,()->settings("{\"format\":\"JSON\",\"encoding\":\"UTF-16LE\"}"));
        assertThrows(RuntimeException.class,()->settings("{\"format\":\"CSV\",\"encoding\":\"bogus\"}"));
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

    @ParameterizedTest @ValueSource(strings={"CSV","JSON","XML"})
    void rangeLocationsSurviveBatchingAndTrailers(String format) throws Exception {
        boolean csv = format.equals("CSV");
        var in = csv ? settings("{\"format\":\"CSV\",\"headerRecord\":2,\"first\":3,\"last\":5,\"skipBlank\":true}")
                : settings("{\"format\":\""+format+"\",\"first\":2,\"last\":3}");
        var plan = recipe(in,null);
        String records = switch(format) {
            case "CSV" -> "preamble\nid,name\n1,\"one\nline\"\n\n2,two\ntrailer\n";
            case "JSON" -> "[{},{\"id\":1},{\"id\":2},{},{}]";
            default -> "<records><row/><row><id>1</id></row><row><id>2</id></row><row/><row/></records>";
        };
        var file = dir.resolve("input."+format.toLowerCase(Locale.ROOT));
        Files.writeString(file,records);
        var ok = pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,plan);
        assertEquals("COMMITTED",ok.destination(),ok.issue());
        assertEquals(2,ok.written());
        assertEquals(3,ok.skipped());
        for (int id : List.of(1,2)) {
            var text = records.replace(""+id,format.equals("JSON") ? "\"private\"" : "private");
            Files.writeString(file,text);
            var run = UUID.randomUUID();
            var failed = pipeline.execute(org,ns,run,StagesTest.CONTROL,plan);
            var preview = pipeline.preview(text,plan);
            int position = csv ? id*2+1 : id+1;
            for (var outcome : List.of(failed,preview)) {
                assertEquals("FAILED",outcome.status());
                assertEquals("NOT_STARTED",outcome.destination());
                assertTrue(outcome.problem().message().contains("Record "+position+", field id"),outcome.problem().message());
                assertFalse(outcome.problem().message().contains("private"));
            }
            assertFalse(Files.exists(dir.resolve(run+".csv")));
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
        assertEquals(12,preview.written());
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

    static final ConnectionPin SOURCE = new ConnectionPin(UUID.randomUUID(),1), TARGET = new ConnectionPin(UUID.randomUUID(),2);

    Recipe connected(Connector in, String from, Connector out, String to) {
        var plain = recipe(in,out);
        var b = plain.bindings().getFirst();
        return new Recipe("sqlite",List.of(new Binding(b.alias(),b.providerId(),1,b.fields(),in,new ConnectionPin(SOURCE.id(),1,from))),
                plain.stages(),out,new ConnectionPin(TARGET.id(),2,to));
    }

    static Endpoint at(String connector, String usage, String location) { return at(connector,usage,location,null); }

    static Endpoint at(String connector, String usage, String location, String credential) {
        return new Endpoint(connector,usage,location,credential,null,null);
    }

    CsvPipeline.Outcome execute(UUID run, Recipe plan, Endpoint source, Endpoint target) {
        return pipeline.execute(org,ns,run,StagesTest.CONTROL,plan,null,Map.of(SOURCE,source,TARGET,target));
    }

    String probe(Endpoint endpoint) throws IOException { return pipeline.probe(org,ns,endpoint,false); }

    CsvPipeline.Reach refused(Endpoint endpoint, boolean get) {
        return assertThrows(CsvPipeline.Refused.class, () -> pipeline.probe(org,ns,endpoint,get)).outcome();
    }

    @Test void fileConnectionsReadAndWriteNamedFiles() throws Exception {
        var daily = Files.createDirectories(dir.resolve("feeds").resolve("daily"));
        var input = Files.writeString(daily.resolve("holdings.csv"),CSV);
        Files.writeString(dir.resolve("input.csv"),"id,name\n9,reader default\n");
        var feeds = at("FILE","READ","feeds");
        var both = at("FILE","BOTH","feeds");
        assertEquals("Folder accessible",probe(feeds));
        assertEquals("Folder accessible for writing",probe(both));
        assertEquals("Folder accessible",probe(at("FILE","READ",".")));
        var run = UUID.randomUUID();
        var done = execute(run,connected(null,"daily/holdings.csv",null,null),feeds,both);
        assertEquals("COMMITTED",done.destination(),done.issue());
        assertEquals(CSV,Files.readString(dir.resolve("feeds").resolve(run + ".csv")));
        // A named file is created once. Replacing it has to be asked for.
        var json = Connector.of("JSON");
        var named = connected(null,"daily/holdings.csv",json,"daily/report.json");
        assertEquals("COMMITTED",execute(UUID.randomUUID(),named,feeds,both).destination());
        var again = execute(UUID.randomUUID(),named,feeds,both);
        assertEquals("FAILED",again.status());
        assertEquals("NOT_STARTED",again.destination());
        var replace = settings("{\"format\":\"JSON\",\"replace\":true}");
        assertEquals("COMMITTED",execute(UUID.randomUUID(),connected(null,"daily/holdings.csv",replace,"daily/report.json"),feeds,both).destination());
        assertEquals("COMMITTED",execute(UUID.randomUUID(),connected(null,"daily/holdings.csv",replace,null),feeds,both).destination());
        assertTrue(Files.exists(dir.resolve("feeds").resolve("output.json")));
        assertEquals(CSV,Files.readString(input));
        try (var files = Files.list(daily)) { assertEquals(2,files.count()); }
    }

    @Test void theServerRefusesWhatTheHostShouldHaveStopped() throws Exception {
        Files.writeString(dir.resolve("input.csv"),CSV);
        Files.writeString(dir.resolve("credentials.properties"),"kept=UNIFY_SECRET_KEPT");
        var root = at("FILE","BOTH",".");
        var read = at("FILE","READ",".");
        for (var plan : List.of(connected(null,"../input.csv",null,null),connected(null,"credentials.properties",null,null),
                connected(null,"input.csv",settings("{\"format\":\"CSV\",\"replace\":true}"),"credentials.properties")))
            assertEquals("NOT_STARTED",execute(UUID.randomUUID(),plan,root,root).destination());
        assertEquals("NOT_STARTED",execute(UUID.randomUUID(),connected(null,"input.csv",null,null),root,read).destination());
        assertEquals("connection-failed",pipeline.execute(org,ns,UUID.randomUUID(),StagesTest.CONTROL,
                connected(null,"input.csv",null,null),null,Map.of(SOURCE,read)).issue());
        assertEquals("kept=UNIFY_SECRET_KEPT",Files.readString(dir.resolve("credentials.properties")));
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at("FILE","READ","missing"),false));
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at("FILE","READ","input.csv"),false));
        assertEquals(CsvPipeline.Reach.UNREACHABLE,assertThrows(CsvPipeline.Refused.class, () ->
                pipeline.probe(org,UUID.randomUUID(),read,false)).outcome());
    }

    @Test void linkedDirectoriesCannotEscapeTheNamespace() throws Exception {
        var root = at("FILE","BOTH",".");
        var read = at("FILE","READ",".");
        var outside = Files.createDirectory(root().resolve("outside"));
        Files.writeString(outside.resolve("a.csv"),CSV);
        try { Files.createSymbolicLink(dir.resolve("link"),outside); }
        catch (UnsupportedOperationException | FileSystemException unavailable) {
            Assumptions.abort("Creating a symbolic link requires filesystem support and permission: " + unavailable);
        }
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at("FILE","READ","link"),false));
        assertEquals("FAILED",execute(UUID.randomUUID(),connected(null,"link/a.csv",null,null),read,root).status());
    }

    private Path root() { return root; }

    @ParameterizedTest @ValueSource(strings={"H2","SQLITE"})
    void databaseConnectionsAppendAndReadNamedTables(String format) throws Exception {
        var folder = Files.createDirectory(dir.resolve("db"));
        boolean h2 = format.equals("H2");
        String jdbc = h2 ? "jdbc:h2:file:" + folder.resolve("test") : "jdbc:sqlite:" + folder.resolve("test.db");
        try (var db = DriverManager.getConnection(jdbc,"sa",""); var sql = db.createStatement()) {
            sql.execute("create table \"target\" (\"name\" varchar(60), \"id\" integer not null unique, \"unused\" varchar(9))");
        }
        String location = h2 ? "jdbc:h2:file:./db/test" : "jdbc:sqlite:db/test.db";
        var ledger = at(format,"BOTH",location);
        var files = at("FILE","BOTH",".");
        Files.writeString(dir.resolve("entries.csv"),CSV);
        assertTrue(probe(ledger).toLowerCase(Locale.ROOT).contains(format.toLowerCase(Locale.ROOT)));
        var loaded = execute(UUID.randomUUID(),connected(null,"entries.csv",Connector.of(format),"target"),files,ledger);
        // The pipeline writes the columns it has. A column it leaves out has to allow null.
        assertEquals("COMMITTED",loaded.destination(),loaded.issue());
        var run = UUID.randomUUID();
        var read = execute(run,connected(Connector.of(format),"target",null,null),ledger,files);
        assertEquals("COMMITTED",read.destination(),read.issue());
        assertEquals(CSV,Files.readString(dir.resolve(run + ".csv")));
        for (var table : List.of("missing","target\" --"))
            assertEquals("FAILED",execute(UUID.randomUUID(),connected(Connector.of(format),table,null,null),ledger,files).status());
        // SQLite reads an unknown quoted name as text unless the table qualifies it.
        try (var db = DriverManager.getConnection(jdbc,"sa",""); var sql = db.createStatement()) {
            sql.execute("alter table \"target\" rename column \"name\" to \"label\"");
        }
        assertEquals("FAILED",execute(UUID.randomUUID(),connected(Connector.of(format),"target",null,null),ledger,files).status());
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at(format,"READ",location.replace("test","absent")),false));
        if (!h2) {
            Files.writeString(folder.resolve("text.db"),"This is long enough to look like a file, but it is not a database at all. ".repeat(4));
            assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at(format,"READ","jdbc:sqlite:db/text.db"),false));
        }
    }

    @ParameterizedTest @ValueSource(strings={"H2","SQLITE"})
    void sourceSelectUsesBoundValuesAndChecksLabels(String format) throws Exception {
        boolean h2 = format.equals("H2");
        var file = h2 ? "prices" : "prices.db";
        var prefix = h2 ? "jdbc:h2:file:" : "jdbc:sqlite:";
        try (var db = DriverManager.getConnection(prefix + dir.resolve(file),"sa",""); var sql = db.createStatement()) {
            sql.execute("create table quotes (code integer, label varchar(50))");
            sql.execute("insert into quotes values (1,'First'),(2,'O''Neil'),(3,'Other')");
        }
        var ledger = at(format,"READ",prefix + file);
        var files = at("FILE","WRITE",".");
        var base = connected(Connector.of(format),"quotes",null,null);
        var b = base.bindings().getFirst();
        String sql = "SELECT code AS \"id\", label AS \"name\" FROM quotes WHERE code > ? AND label = ? ORDER BY code";
        var args = List.of(new Recipe.Parameter("after",LogicalType.INT32,"1"),new Recipe.Parameter("label",LogicalType.STRING,"O'Neil"));
        for (var query : List.of(new SourceQuery(sql,args), new SourceQuery(sql.replace("\"id\"","\"missing\""),args),
                new SourceQuery(sql,List.of()), new SourceQuery("SELECT * FROM quotes; DELETE FROM quotes", List.of()))) {
            var pin = new ConnectionPin(SOURCE.id(),1,null,query);
            var binding = new Binding(b.alias(),provider,1,b.fields(),b.source(),pin);
            var plan = new Recipe("sqlite",List.of(binding),base.stages(),null,TARGET);
            var run = UUID.randomUUID();
            var outcome = execute(run,plan,ledger,files);
            if (query.statement().equals(sql) && !query.parameters().isEmpty()) {
                assertEquals("COMMITTED",outcome.destination(),outcome.issue());
                assertEquals("id,name\n2,O'Neil\n",Files.readString(dir.resolve(run + ".csv")));
            } else {
                assertEquals("FAILED",outcome.status());
                assertFalse(Files.exists(dir.resolve(run + ".csv")));
            }
        }
    }

    @Test void namedHttpHeadersComeFromThisNamespaceAtRequestTime() throws Exception {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        var seen = new java.util.concurrent.LinkedBlockingQueue<String>();
        server.createContext("/", e -> {
            var h = e.getRequestHeaders();
            seen.add(h.getFirst("Accept") + "|" + h.getFirst("Accept-Language") + "|" + h.getFirst("X-Request-ID"));
            e.getResponseHeaders().set("Content-Type","application/json");
            try (e) { e.sendResponseHeaders(200,0); e.getResponseBody().write("[]".getBytes(StandardCharsets.UTF_8)); }
        });
        server.start();
        try {
            var endpoint = new Endpoint("HTTP_JSON","READ","http://127.0.0.1:" + server.getAddress().getPort(),
                    null,null,null,List.of("Accept-Language"));
            var file = dir.resolve("headers.properties");
            assertEquals(CsvPipeline.Reach.REJECTED,refused(endpoint,true));
            assertTrue(seen.isEmpty());
            Files.writeString(file, "accept-language=fr\nX-Request-ID=not-selected");
            assertEquals("GET accepted",pipeline.probe(org,ns,endpoint,true));
            assertEquals("application/json|fr|null",seen.remove());
            Files.writeString(file,"Accept-Language=en");
            var plan = connected(Connector.of("HTTP_JSON"),"prices",null,null);
            var result = execute(UUID.randomUUID(),plan,endpoint,at("FILE","WRITE","."));
            assertEquals("COMMITTED",result.destination(),result.issue());
            assertEquals("application/json|en|null",seen.remove());
            Files.writeString(file,"Accept-Language=fr\\r\\nOther: secret");
            assertEquals(CsvPipeline.Reach.REJECTED,refused(endpoint,true));
            Files.writeString(file,"Other=private");
            assertEquals(CsvPipeline.Reach.REJECTED,refused(endpoint,true));
            assertTrue(seen.isEmpty());
        } finally { server.stop(0); }
    }

    @ParameterizedTest @ValueSource(strings = {"ORACLE", "SQLSERVER"})
    void remoteDriversUseOnlyApprovedDestinations(String format) throws Exception {
        var resolved = new AtomicInteger();
        pipeline = new CsvPipeline(new ServerCsv(root, name -> { resolved.incrementAndGet(); return "test-secret"; }));
        try (var listener = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))) {
            String url = format.equals("ORACLE") ? "jdbc:oracle:thin:@//127.0.0.1:" + listener.getLocalPort() + "/FREEPDB1"
                    : "jdbc:sqlserver://127.0.0.1:" + listener.getLocalPort() + ";databaseName=Ledger";
            var endpoint = new Endpoint(format,"BOTH",url,"ledger",1200,1200);
            String mapping = "ledger.login=loader:UNIFY_SECRET_LEDGER\nledger.url=" + url;
            Files.writeString(dir.resolve("databases.properties"), mapping + "2");
            assertEquals(CsvPipeline.Reach.NOT_PERMITTED, refused(endpoint,false));
            assertEquals(0,resolved.get());
            Files.writeString(dir.resolve("databases.properties"), mapping);
            assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED, refused(at("H2","READ","jdbc:h2:test","ledger"),false));
            assertEquals(0,resolved.get());
            var packet = new java.util.concurrent.CompletableFuture<Integer>();
            listener.setSoTimeout(8000);
            Thread.startVirtualThread(() -> {
                try (var client = listener.accept()) {
                    client.setSoTimeout(3000);
                    packet.complete(client.getInputStream().read());
                } catch (IOException error) { packet.completeExceptionally(error); }
            });
            var failure = assertThrows(CsvPipeline.Refused.class, () -> probe(endpoint));
            assertTrue(Set.of(CsvPipeline.Reach.UNREACHABLE, CsvPipeline.Reach.TIMED_OUT).contains(failure.outcome()));
            assertFalse(failure.getMessage().contains("test-secret"));
            assertFalse(failure.getMessage().contains(url));
            assertTrue(packet.get(9, java.util.concurrent.TimeUnit.SECONDS) >= 0);
            assertEquals(1,resolved.get());
        }
    }

    @ParameterizedTest @ValueSource(strings = {"ORACLE", "SQLSERVER"})
    void remoteJdbcRoundTripAndRollback(String format) throws Exception {
        boolean oracle = format.equals("ORACLE");
        String url = "jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=" + (oracle ? "Oracle" : "MSSQLServer");
        var data = remoteRows();
        var schema = data.schema();
        try (var db = DriverManager.getConnection(url); var sql = db.createStatement()) {
            sql.execute("create schema \"Finance\"");
            sql.execute("create table \"Finance\".\"Report\" (\"id\" " + (oracle ? "number(10)" : "int")
                    + " primary key, \"name\" varchar(40), \"active\" " + (oracle ? "number(1)" : "bit")
                    + ", \"entered\" timestamp)");
            var connector = Connector.of(format);
            var abandoned = DriverManager.getConnection(url);
            try (var writer = JdbcRecords.append(abandoned,"Finance.Report",schema)) { writer.write(data); }
            assertTrue(abandoned.isClosed());
            try (var writer = JdbcRecords.append(DriverManager.getConnection(url),"Finance.Report",schema)) {
                failedBatchCannotCommit(writer,data);
            }
            try (var writer = JdbcRecords.append(DriverManager.getConnection(url),"Finance.Report",schema)) {
                writer.write(data);
                writer.complete();
            }
            var reader = DriverManager.getConnection(url);
            try (var rows = JdbcRecords.read(reader,connector,schema,
                    "SELECT * FROM \"Finance\".\"Report\" WHERE \"id\" > ? ORDER BY \"id\"",List.of(6))) {
                checkRemoteRows(rows);
            }
            assertTrue(reader.isClosed());
        }
    }

    private static RecordBatch remoteRows() {
        var schema = TableSchema.of(List.of(ColumnDefinition.required("id",LogicalType.INT32),
                ColumnDefinition.nullable("name",LogicalType.STRING), ColumnDefinition.required("active",LogicalType.BOOLEAN),
                ColumnDefinition.required("entered",LogicalType.LOCAL_DATETIME)));
        var moment = java.time.LocalDateTime.of(2026,12,25,13,14,15);
        return RecordBatch.builder(schema,2).add(7,"Zürich",true,moment).add(8,null,false,moment).build();
    }

    private static void checkRemoteRows(RecordSource rows) throws IOException {
        var batch = rows.nextBatch();
        assertEquals(2,batch.rowCount());
        assertEquals("Zürich",batch.value(0,1));
        assertNull(batch.value(1,1));
        assertEquals("true",batch.value(0,2));
        assertEquals("false",batch.value(1,2));
        assertEquals("2026-12-25T13:14:15",batch.value(0,3));
        assertNull(rows.nextBatch());
    }

    private static void failedBatchCannotCommit(RecordSink writer, RecordBatch rows) throws IOException {
        writer.write(rows);
        assertThrows(IOException.class, () -> writer.write(rows)); // duplicate primary key
        assertThrows(IOException.class, writer::complete);
    }

    @Test @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="UNIFY_IT_ORACLE_URL", matches=".+")
    void liveOracle() throws Exception { liveDatabase("ORACLE"); }

    @Test @org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable(named="UNIFY_IT_SQLSERVER_URL", matches=".+")
    void liveSqlServer() throws Exception { liveDatabase("SQLSERVER"); }

    /** A dedicated test account owns one randomly named table. The connector itself only appends. */
    private void liveDatabase(String format) throws Exception {
        String prefix = "UNIFY_IT_" + format + "_";
        String url = System.getenv(prefix + "URL");
        String user = Objects.requireNonNull(System.getenv(prefix + "USER"), prefix + "USER is required");
        String password = Objects.requireNonNull(System.getenv(prefix + "PASSWORD"), prefix + "PASSWORD is required");
        var endpoint = at(format,"BOTH",url,"ledger");
        assertNull(endpoint.problem());
        Files.writeString(dir.resolve("databases.properties"),"ledger.url=" + url
                + "\nledger.login=" + user + ":UNIFY_SECRET_LEDGER");
        var ports = new ServerCsv(root, key -> "UNIFY_SECRET_LEDGER".equals(key) ? password : null);
        pipeline = new CsvPipeline(ports);
        assertTrue(probe(endpoint).startsWith(format.equals("ORACLE") ? "Oracle" : "Microsoft SQL Server"));
        String table = "UNIFY" + UUID.randomUUID().toString().replace("-","").substring(0,20).toUpperCase(Locale.ROOT);
        var formatSettings = Connector.of(format);
        try (var setup = DriverManager.getConnection(url,user,password); var sql = setup.createStatement()) {
            if (format.equals("ORACLE") && url.startsWith("jdbc:oracle:thin:@tcps:")) {
                try (var transport = sql.executeQuery("select sys_context('USERENV','NETWORK_PROTOCOL') from dual")) {
                    assertTrue(transport.next());
                    assertEquals("tcps", transport.getString(1).toLowerCase(Locale.ROOT));
                }
            }
            String ddl = format.equals("ORACLE")
                    ? "\"id\" NUMBER(10) PRIMARY KEY, \"name\" VARCHAR2(100), \"active\" NUMBER(1), \"entered\" TIMESTAMP"
                    : "\"id\" INT PRIMARY KEY, \"name\" NVARCHAR(100), \"active\" BIT, \"entered\" DATETIME2";
            sql.execute("CREATE TABLE " + table + " (" + ddl + ")");
            try {
                var rows = RecordBatch.builder(SCHEMA,2).add(1,"Zürich").add(2,null).build();
                try (var sink = ports.stage(org,ns,UUID.randomUUID(),SCHEMA,formatSettings,endpoint,table)) {
                    failedBatchCannotCommit(sink,rows);
                }
                for (boolean commit : List.of(false,true)) {
                    try (var sink = ports.stage(org,ns,UUID.randomUUID(),SCHEMA,formatSettings,endpoint,table)) {
                        sink.write(rows);
                        if (commit) sink.complete();
                    }
                }
                var plan = connected(formatSettings,table,null,null);
                var source = plan.bindings().getFirst();
                try (var input = ports.input(org,ns,source,true,endpoint,() -> {})) {
                    assertEquals(2,input.nextBatch().rowCount());
                    assertNull(input.nextBatch());
                }
                var query = new SourceQuery("SELECT \"id\", \"name\" FROM " + table + " WHERE \"id\" = ?",
                        List.of(new Parameter("id",LogicalType.INT32,"1")));
                var filtered = new Binding(source.alias(),provider,1,source.fields(),formatSettings,
                        new ConnectionPin(SOURCE.id(),1,null,query));
                try (var input = ports.input(org,ns,filtered,true,endpoint,() -> {})) {
                    var result = input.nextBatch();
                    assertEquals(1,result.rowCount());
                    assertEquals("Zürich",result.value(0,1));
                }
                var qualified = setup.getSchema() + "." + table;
                var data = remoteRows();
                try (var sink = ports.stage(org,ns,UUID.randomUUID(),data.schema(),formatSettings,endpoint,qualified)) {
                    sink.write(data);
                    sink.complete();
                }
                var read = "SELECT * FROM " + JdbcRecords.tableName(qualified) + " WHERE \"id\" > ? ORDER BY \"id\"";
                try (var input = JdbcRecords.read(DriverManager.getConnection(url,user,password),
                        formatSettings,data.schema(),read,List.of(6))) {
                    checkRemoteRows(input);
                }
            } finally {
                sql.execute("DROP TABLE " + table);
            }
        }
    }

    @Test void credentialsBelongToOneNamespace() throws Exception {
        pipeline = new CsvPipeline(new ServerCsv(root,name -> name.equals("UNIFY_SECRET_LEDGER") ? "s3cret" : null));
        try (var db = DriverManager.getConnection("jdbc:h2:file:" + dir.resolve("test"),"loader","s3cret"); var sql = db.createStatement()) {
            sql.execute("create table \"target\" (\"id\" integer, \"name\" varchar(60))");
        }
        var ledger = at("H2","READ","jdbc:h2:test","workspace/ledger");
        assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED,refused(ledger,false));
        Files.writeString(dir.resolve("credentials.properties"),
                "workspace/ledger=loader:UNIFY_SECRET_LEDGER\nother=UNIFY_SECRET_LEDGER\nunset=UNIFY_SECRET_UNSET\npath=PATH");
        assertTrue(probe(ledger).startsWith("H2"));
        for (var reference : List.of("other","unset","path","absent"))
            assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED,refused(at("H2","READ","jdbc:h2:test",reference),false),reference);
        assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED,refused(at("H2","READ","jdbc:h2:test"),false));
        var other = UUID.randomUUID();
        Files.createDirectories(root.resolve(org.toString()).resolve(other.toString()));
        assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED,assertThrows(CsvPipeline.Refused.class, () ->
                pipeline.probe(org,other,at("HTTP_JSON","READ","https://example.invalid","workspace/ledger"),false)).outcome());
        assertFalse(new ServerCsv.Credential("loader","s3cret").toString().contains("s3cret"));
    }

    @Test void httpConnectionsReportWhyTheyFailAndCanBeCancelled() throws Exception {
        pipeline = new CsvPipeline(new ServerCsv(root,name -> "s3cret"));
        Files.writeString(dir.resolve("credentials.properties"),"token=UNIFY_SECRET_TOKEN\nbasic=reader:UNIFY_SECRET_TOKEN");
        var seen = Collections.synchronizedList(new ArrayList<String>());
        var release = new java.util.concurrent.CountDownLatch(1);
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.setExecutor(java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor());
        server.createContext("/v1/", e -> {
            seen.add(e.getRequestURI() + " " + e.getRequestHeaders().getFirst("Authorization") + " " + e.getRequestHeaders().getFirst("Accept"));
            if (e.getRequestURI().getPath().endsWith("slow"))
                try { release.await(); } catch (InterruptedException stopped) { Thread.currentThread().interrupt(); }
            int status = e.getRequestURI().getPath().endsWith("denied") ? 403 : e.getRequestURI().getPath().endsWith("moved") ? 302 : 200;
            e.getResponseHeaders().add("Content-Type","application/json");
            byte[] content = "[{\"id\":3,\"name\":\"API\"}]".getBytes(StandardCharsets.UTF_8);
            try (e) { e.sendResponseHeaders(status,content.length); e.getResponseBody().write(content); }
            catch (IOException closed) { /* the client left first */ }
        });
        server.start();
        String base = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
        try {
            var files = at("FILE","WRITE",".");
            var plan = connected(Connector.of("HTTP_JSON"),"rates?date=2026-12-01",null,null);
            var run = UUID.randomUUID();
            var done = execute(run,plan,at("HTTP_JSON","READ",base,"token"),files);
            assertEquals("COMMITTED",done.destination(),done.issue());
            assertEquals("id,name\n3,API\n",Files.readString(dir.resolve(run + ".csv")));
            assertEquals("/v1/rates?date=2026-12-01 Bearer s3cret application/json",seen.removeFirst());
            assertEquals("Handshake succeeded",probe(at("HTTP_JSON","READ",base + "/")));
            assertTrue(seen.isEmpty());
            assertEquals("GET accepted",pipeline.probe(org,ns,at("HTTP_JSON","READ",base + "/","basic"),true));
            assertTrue(seen.removeFirst().contains("Basic " + Base64.getEncoder().encodeToString("reader:s3cret".getBytes(StandardCharsets.UTF_8))));
            assertEquals(CsvPipeline.Reach.AUTHENTICATION_FAILED,refused(at("HTTP_JSON","READ",base + "/denied"),true));
            assertEquals(CsvPipeline.Reach.REJECTED,refused(at("HTTP_JSON","READ",base + "/moved"),true));
            // A server that answers a TLS greeting in plain text.
            try (var plain = new ServerSocket(0,1,InetAddress.getLoopbackAddress())) {
                Thread.startVirtualThread(() -> {
                    try (var peer = plain.accept()) {
                        peer.getOutputStream().write("HTTP/1.1 400 Bad Request\r\n\r\n".getBytes(StandardCharsets.US_ASCII));
                        peer.getInputStream().read(new byte[4096]);
                    } catch (IOException closed) { /* the client left first */ }
                });
                assertEquals(CsvPipeline.Reach.REJECTED,refused(at("HTTP_JSON","READ","https://127.0.0.1:" + plain.getLocalPort()),false));
            }
            assertEquals(CsvPipeline.Reach.TIMED_OUT,refused(new Endpoint("HTTP_JSON","READ",base + "/slow",null,150,150),true));
            var ticks = new AtomicInteger();
            var control = new CsvPipeline.Control() {
                public void progress(int r,int w) { if (seen.stream().anyMatch(s -> s.contains("/wait/slow")) && ticks.incrementAndGet() > 2) throw new CsvPipeline.Cancelled(); }
                public void beforePublication(int r,int w) { fail("Cancelled before publication"); }
            };
            // The run keeps reporting while the server is silent, so its lease stays current and Cancel works.
            var stopped = assertTimeoutPreemptively(java.time.Duration.ofSeconds(8), () -> pipeline.execute(org,ns,UUID.randomUUID(),control,
                    connected(Connector.of("HTTP_JSON"),"wait/slow",null,null),null,Map.of(SOURCE,at("HTTP_JSON","READ",base),TARGET,files)));
            assertEquals("CANCELLED",stopped.status());
            assertEquals("NOT_STARTED",stopped.destination());
            try (var paths = Files.list(dir)) { assertFalse(paths.anyMatch(p -> p.toString().endsWith(".partial"))); }
        } finally { release.countDown(); server.stop(0); }
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at("HTTP_JSON","READ",base),false));
        assertEquals(CsvPipeline.Reach.UNREACHABLE,refused(at("HTTP_JSON","READ",base),true));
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

    @Test void deploymentHttpPortsMatchNamedConnections() {
        var props = new Properties();
        for (String port : List.of("0","65536","99999")) {
            props.setProperty("url","http://127.0.0.1:"+port+"/feed");
            assertThrows(IllegalArgumentException.class,() -> HttpInput.settings(props));
        }
        props.setProperty("url","http://127.0.0.1:65535/feed");
        assertEquals(65535,HttpInput.settings(props).uri().getPort());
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
        assertEquals(5000,HttpInput.settings(props).limit());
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
                assertThrows(IllegalArgumentException.class, () -> new HttpInput(URI.create(host), Map.of(header,"x"),null,1000,1000));
            assertThrows(IllegalArgumentException.class, () -> new HttpInput(URI.create("https://u:p@example.com"),Map.of(),null,1000,1000));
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
