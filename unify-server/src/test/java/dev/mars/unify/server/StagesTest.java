package dev.mars.unify.server;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.pipeline.execution.*;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.nio.file.*;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class StagesTest {
    @TempDir Path root;
    static final String HOLDINGS = """
            account,instrument,units,price
            "A, Fund",I1,2,10
            B,I2,3,5
            C,I3,5,2
            D,I4,4,4
            E,I5,1,7
            F,I6,6,3
            G,I7,2,5
            H,I8,8,1
            J,I9,1,100
            K,I10,2,9
            L,I1,5,10
            M,I2,5,2
            """;
    static final String INSTRUMENTS = "instrument,ccy\nI1,USD\nI2,EUR\nI3,GBP\nI4,CAD\nI5,CHF\nI6,JPY\nI7,EUR\nI8,USD\nI9,JPY\nI10,CAD\n";
    static final String RATES = "ccy,rate\nUSD,1\nEUR,1.2\nGBP,1.5\nCAD,0.75\nCHF,1.25\nJPY,0.01\n";
    static final String EXPECTED = """
            account,usd
            "A, Fund",20.0
            B,18.0
            C,15.0
            D,12.0
            E,8.75
            F,0.18
            G,12.0
            H,8.0
            J,1.0
            K,13.5
            L,50.0
            M,12.0
            """;
    static final CsvPipeline.Control CONTROL = new CsvPipeline.Control() {
        public void progress(int read, int written) {}
        public void beforePublication(int read, int written) {}
    };

    private static Field text(String name) { return new Field(name, LogicalType.STRING, false); }
    private static Field number(String name) { return new Field(name, LogicalType.DOUBLE, false); }
    private static Stage stage(StageKind kind, String name, String query, String... inputs) {
        return new Stage(kind, name, List.of(inputs), query, false, null, null);
    }
    static Recipe holdings(String engine, UUID a, UUID b, UUID c) {
        return new Recipe(engine, List.of(
                new Binding("Holdings", a, 1, List.of(text("account"), text("instrument"),
                        new Field("units", LogicalType.INT32, false), number("price"))),
                new Binding("Instruments", b, 1, List.of(text("instrument"), text("ccy"))),
                new Binding("FxRates", c, 1, List.of(text("ccy"), number("rate")))),
                List.of(
                        stage(StageKind.TRANSFORMATION, "Amounts",
                                "select account,instrument,units*price as amount from Holdings", "Holdings"),
                        stage(StageKind.JOIN, "EnrichedHoldings",
                                "select h.account,h.amount,i.ccy from Amounts h join Instruments i on h.instrument=i.instrument",
                                "Amounts", "Instruments"),
                        stage(StageKind.SQL, "Converted",
                                "select h.account,h.amount*f.rate as usd from EnrichedHoldings h join FxRates f on h.ccy=f.ccy",
                                "EnrichedHoldings", "FxRates"),
                        stage(StageKind.VALIDATION, "Checked", "select * from Converted where usd >= 0", "Converted"),
                        stage(StageKind.OUTPUT, "Report", "select account,usd from Checked order by account", "Checked")));
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void previewCountsAllIntermediateRowsEvenWithOneResultRequested(String engine) {
        var pipeline = new CsvPipeline(new ServerCsv(root));
        var source = new Binding("Orders", UUID.randomUUID(), 1, List.of(new Field("units", LogicalType.INT32, false)));
        var stages = new ArrayList<Stage>();
        String previous = "Orders";
        for (int i = 1; i <= 10; i++) {
            String name = "Step" + i;
            stages.add(stage(StageKind.TRANSFORMATION, name, "select units from " + previous, previous));
            previous = name;
        }
        stages.add(stage(StageKind.OUTPUT, "Report", "select units from Step10 limit 1", "Step10"));
        var recipe = new Recipe(engine, List.of(source), stages);
        var over = pipeline.preview("units\n" + "1\n".repeat(1000), recipe, null, null, 1000, 1);
        assertEquals("stage-Report-failed", over.issue());
        assertEquals("NOT_STARTED", over.destination());
        assertNull(over.preview());
        assertEquals(1000L, over.stageRows().get("Step10"));
        var within = pipeline.preview("units\n" + "1\n".repeat(999), recipe, null, null, 1000, 1);
        assertEquals(List.of(List.of("1")), within.preview().rows());
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void validationCancellationAndPlanScope(String engine) throws Exception {
        var pipeline = new CsvPipeline(new ServerCsv(root));
        var org = UUID.randomUUID();
        var ns = UUID.randomUUID();
        var dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        var input = Files.writeString(dir.resolve("input.csv"), "units\n3\n-1\n2\n");
        var binding = new Binding("Orders", UUID.randomUUID(), 1, List.of(new Field("units", LogicalType.INT32, false)));
        var checked = stage(StageKind.VALIDATION, "Valid", "select * from Orders where units > 0", "Orders");
        var report = stage(StageKind.OUTPUT, "Report", "select units from Valid", "Valid");
        var strict = new Recipe(engine, List.of(binding), List.of(checked, report));
        var failure = pipeline.execute(org, ns, UUID.randomUUID(), CONTROL, strict);
        assertEquals("FAILED", failure.status());
        assertEquals("NOT_STARTED", failure.destination());
        assertEquals(1, failure.rejected());
        var filter = new Stage(checked.kind(), checked.name(), checked.inputs(), checked.statement(), true, null, null);
        var lenient = new Recipe(engine, List.of(binding), List.of(filter, report));
        var stopped = pipeline.execute(org, ns, UUID.randomUUID(), new CsvPipeline.Control() {
            public void progress(int read, int written) { if (read > 0) throw new CsvPipeline.Cancelled(); }
            public void beforePublication(int read, int written) { fail("Cancelled run tried to publish"); }
        }, lenient);
        assertEquals("CANCELLED", stopped.status());
        try (var files = Files.list(dir)) { assertEquals(List.of(input), files.toList()); }
        var id = UUID.randomUUID();
        var ok = pipeline.execute(org, ns, id, CONTROL, lenient);
        assertEquals("COMMITTED", ok.destination());
        assertEquals(1, ok.rejected());
        assertEquals("units\n3\n2\n", Files.readString(dir.resolve(id + ".csv")));
        var escape = stage(StageKind.OUTPUT, "Result", "select units from Orders", "Valid");
        assertThrows(IllegalArgumentException.class, () -> RecipePlan.compile(
                new Recipe(engine, List.of(binding), List.of(checked, escape))));
        var alias = stage(StageKind.OUTPUT, "Orders", "select * from Orders", "Orders");
        assertThrows(IllegalArgumentException.class, () -> RecipePlan.compile(
                new Recipe(engine, List.of(binding), List.of(alias))));
        assertEquals("FAILED", pipeline.preview("units\nwrong\n", strict).status());
    }

    private static Recipe trades(String engine, String type, Relationship relationship, List<Parameter> parameters, String filter) {
        return new Recipe(engine, List.of(
                new Binding("Trades", new UUID(1, 1), 1, List.of(text("desk"), new Field("traded", LogicalType.DATE, false))),
                new Binding("Desks", new UUID(1, 2), 1, List.of(text("desk"), text("name")))), List.of(
                new Stage(StageKind.JOIN, "Named", List.of("Trades", "Desks"), "select t.desk, t.traded, d.name from Trades t " + type
                        + " join Desks d on t.desk = d.desk", false, null, null, null, relationship),
                new Stage(StageKind.SQL, "Recent", List.of("Named"), "select desk, name from Named" + filter, false, null, null, parameters, null),
                stage(StageKind.OUTPUT, "Report", "select desk, name from Recent order by desk", "Recent")));
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void typedParametersAndExpectedRelationships(String engine) throws Exception {
        var pipeline = new CsvPipeline(new ServerCsv(root));
        var mapper = new tools.jackson.databind.ObjectMapper();
        String trades = "desk,traded\nA,2026-01-01\nB,2026-01-02\nB,2026-01-03\n";
        String single = mapper.writeValueAsString(Map.of("Trades", trades, "Desks", "desk,name\nA,North\nB,South\n"));
        String repeated = mapper.writeValueAsString(Map.of("Trades", trades, "Desks", "desk,name\nA,North\nA,South\n"));
        var since = List.of(new Parameter("since", LogicalType.DATE, "2026-01-02"), new Parameter("name", LogicalType.STRING, "South"));
        var recipe = trades(engine, "inner", Relationship.MANY_TO_ONE, since, " where traded >= ? and name = ?");
        assertEquals(recipe, Recipe.parse(recipe.json()));
        var result = pipeline.preview(single, recipe);
        assertEquals("COMPLETED", result.status(), result.issue());
        assertEquals(List.of(List.of("B", "South"), List.of("B", "South")), result.preview().rows());
        assertEquals("relationship-Named-failed", pipeline.preview(repeated, recipe).issue());
        for (var expected : List.of(Relationship.ONE_TO_ONE, Relationship.ONE_TO_MANY))
            assertEquals("relationship-Named-failed", pipeline.preview(single, trades(engine, "inner", expected, since, " where traded >= ? and name = ?")).issue());
        var absent = List.of(new Parameter("name", LogicalType.STRING, null));
        assertEquals(0, pipeline.preview(single, trades(engine, "left", null, absent, " where name = ?")).preview().rows().size());
        var wrong = trades(engine, "inner", null, List.of(new Parameter("since", LogicalType.DATE, "yesterday")), " where traded >= ?");
        assertEquals("Recent: Check the value of parameter since",
                assertThrows(IllegalArgumentException.class, () -> RecipePlan.compile(wrong)).getMessage());
        assertTrue(assertThrows(IllegalArgumentException.class, () -> RecipePlan.compile(trades(engine, "inner", null, List.of(), " where traded >= ?")))
                .getMessage().startsWith("Recent: Add a typed parameter"));
        assertEquals(List.of("Trades", "Desks", "Named"), List.copyOf(RecipePlan.scope(wrong, 1).keySet()));
    }

    @org.junit.jupiter.api.Test void cancellingOneOfTwoConcurrentEnginesKeepsTheOtherPublication() throws Exception {
        var org = UUID.randomUUID();
        var ns = UUID.randomUUID();
        var b = UUID.randomUUID();
        var c = UUID.randomUUID();
        var a = UUID.randomUUID();
        var dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        Files.writeString(dir.resolve("input.csv"),HOLDINGS);
        Files.writeString(dir.resolve("reader-"+b+".csv"),INSTRUMENTS);
        Files.writeString(dir.resolve("reader-"+c+".csv"),RATES);
        var pipeline = new CsvPipeline(new ServerCsv(root));
        var waiting = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var stoppedId = UUID.randomUUID();
        var completedId = UUID.randomUUID();
        var cancel = new CsvPipeline.Control() {
            public void progress(int read,int written) {}
            public void beforePublication(int read,int written) {
                assertEquals(28,read);
                assertEquals(12,written);
                waiting.countDown();
                try { assertTrue(release.await(30,java.util.concurrent.TimeUnit.SECONDS)); }
                catch (InterruptedException e) { throw new AssertionError(e); }
                throw new CsvPipeline.Cancelled();
            }
        };
        try (var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var stopped = pool.submit(() -> pipeline.execute(org,ns,stoppedId,cancel,holdings("sqlite",a,b,c)));
            CsvPipeline.Outcome done;
            try {
                assertTrue(waiting.await(30,java.util.concurrent.TimeUnit.SECONDS));
                done = pipeline.execute(org,ns,completedId,CONTROL,holdings("duckdb",a,b,c));
                assertEquals("COMMITTED",done.destination());
                assertEquals(EXPECTED,Files.readString(dir.resolve(completedId+".csv")));
            } finally { release.countDown(); }
            var cancelled = stopped.get(30,java.util.concurrent.TimeUnit.SECONDS);
            assertEquals("CANCELLED",cancelled.status());
            assertEquals(done.stageRows(),cancelled.stageRows());
            assertFalse(Files.exists(dir.resolve(stoppedId+".csv")));
            try (var files = Files.list(dir)) { assertFalse(files.anyMatch(path -> path.toString().endsWith(".partial"))); }
        }
    }

    @org.junit.jupiter.api.Test void isolatedLesson() {
        var pipeline = new CsvPipeline(new ServerCsv(root));
        var result = pipeline.holdingsLesson(CsvPipeline.LESSON);
        assertEquals("COMPLETED",result.status(),result.issue());
        assertEquals(12,result.written());
        assertEquals("NOT_STARTED",result.destination());
        assertEquals(EXPECTED.lines().skip(1).map(line -> line.substring(line.lastIndexOf(',') + 1)).toList(),
                result.preview().rows().stream().map(List::getLast).toList());
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void holdingsParity(String engine) throws Exception {
        var org = UUID.randomUUID();
        var ns = UUID.randomUUID();
        var id = UUID.randomUUID();
        var a = UUID.randomUUID();
        var b = UUID.randomUUID();
        var c = UUID.randomUUID();
        var recipe = holdings(engine, a, b, c);
        var plan = RecipePlan.compile(recipe);
        assertEquals(List.of("rate","price","units"), plan.output().getLast().origins().stream()
                .map(RecipePlan.Origin::column).toList());
        assertEquals("MULTI_JOIN", plan.shape().name());
        var pipeline = new CsvPipeline(new ServerCsv(root));
        String samples = new tools.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
                "Holdings", HOLDINGS, "Instruments", INSTRUMENTS, "FxRates", RATES));
        var partial = new tools.jackson.databind.ObjectMapper().writeValueAsString(Map.of(
                "Holdings", HOLDINGS, "Instruments","not a valid sample", "FxRates","invalid too"));
        var amounts = pipeline.preview(partial,recipe,null,"Amounts");
        assertEquals("COMPLETED", amounts.status(),amounts.issue());
        assertEquals(Set.of("Holdings","Amounts"),amounts.preview().stageRows().keySet());
        assertEquals("15.0",amounts.preview().rows().get(1).getLast());
        assertEquals(12,amounts.read());
        var source = pipeline.preview(partial,recipe,null,"Holdings");
        assertEquals(List.of("account","instrument","units","price"),source.preview().columns());
        assertEquals("Holdings",source.preview().lineage().getFirst().origins().getFirst().alias());
        assertEquals("FAILED",pipeline.preview(partial,recipe,null,"Converted").status());
        var preview = pipeline.preview(samples, recipe);
        assertEquals("COMPLETED", preview.status(), preview.issue());
        assertEquals(engine, preview.preview().engine());
        assertFalse(preview.preview().limitReached());
        assertEquals(12, preview.preview().rows().size());
        assertEquals(100, preview.preview().limit());
        var capped = pipeline.preview(samples, recipe, null, null, 5);
        assertTrue(capped.preview().limitReached());
        assertEquals(5,capped.written());
        var dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        Files.writeString(dir.resolve("input.csv"), HOLDINGS);
        Files.writeString(dir.resolve("reader-" + b + ".csv"), INSTRUMENTS);
        Files.writeString(dir.resolve("reader-" + c + ".csv"), RATES);
        var run = pipeline.execute(org, ns, id, CONTROL, recipe);
        assertEquals("COMPLETED", run.status(), run.issue());
        assertEquals(28, run.read());
        assertEquals(12, run.written());
        assertEquals(EXPECTED, Files.readString(dir.resolve(id + ".csv")));

        // A warm end-to-end timing sample, never used as a release profile or a pass/fail threshold.
        long[] elapsed = new long[5];
        for (int i = 0; i < elapsed.length; i++) {
            var next = UUID.randomUUID();
            long start = System.nanoTime();
            var repeated = pipeline.execute(org, ns, next, CONTROL, recipe);
            elapsed[i] = System.nanoTime() - start;
            assertEquals("COMMITTED", repeated.destination(), repeated.issue());
            assertEquals(EXPECTED, Files.readString(dir.resolve(next + ".csv")));
        }
        Arrays.sort(elapsed);
        System.out.printf(Locale.ROOT, "Holdings %s %s warm n=5 p50=%.2fms p95=%.2fms%n",
                engine, run.engineVersion(), elapsed[2] / 1e6, elapsed[4] / 1e6);
    }
}
