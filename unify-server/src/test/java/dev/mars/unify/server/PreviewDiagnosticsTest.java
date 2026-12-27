package dev.mars.unify.server;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.io.common.stream.Connector;
import dev.mars.jtable.pipeline.execution.*;
import dev.mars.jtable.pipeline.execution.CsvPipeline.Outcome;
import dev.mars.jtable.pipeline.execution.Diagnostics.*;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.*;

import static org.junit.jupiter.api.Assertions.*;

/** What a preview tells its author: the records behind each row, join matches, removed records and located failures. */
class PreviewDiagnosticsTest {
    @TempDir Path root;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String HOLDINGS = "account,isin,units\nA,X1,2\nB,X9,3\nA,X2,5\nC,X1,1\n";
    private static final String INSTRUMENTS = "isin,ccy\nX1,USD\nX2,EUR\nX3,GBP\n";

    private static Field text(String name) { return new Field(name, LogicalType.STRING, true); }
    private static Field whole(String name) { return new Field(name, LogicalType.INT32, false); }
    private static Stage stage(StageKind kind, String name, String query, String... inputs) {
        return new Stage(kind, name, List.of(inputs), query, false, null, null);
    }
    private static Recipe recipe(String engine, Stage... stages) {
        return new Recipe(engine, List.of(
                new Binding("Holdings", new UUID(2, 1), 1, List.of(text("account"), text("isin"), whole("units"))),
                new Binding("Instruments", new UUID(2, 2), 1, List.of(text("isin"), text("ccy")))), List.of(stages));
    }
    private static Stage joined(String type) {
        return stage(StageKind.JOIN, "Enriched", "select h.account, h.units, i.ccy from Holdings h " + type
                + " join Instruments i on h.isin = i.isin", "Holdings", "Instruments");
    }
    private static Stage report(String query, String input) { return stage(StageKind.OUTPUT, "Report", query, input); }

    /** The first query of a process loads the planner, which would otherwise count towards the time limit of a preview. */
    @BeforeAll static void plan() { RecipePlan.compile(recipe("sqlite", joined("left"), report("select * from Enriched", "Enriched"))); }

    private CsvPipeline pipeline() { return new CsvPipeline(new ServerCsv(root)); }
    private static String samples(String holdings, String instruments) {
        return JSON.writeValueAsString(Map.of("Holdings", holdings, "Instruments", instruments));
    }
    private static CsvPipeline.Sample done(Outcome outcome) {
        assertEquals("COMPLETED", outcome.status(), () -> outcome.issue() + " " + outcome.problem());
        assertEquals(outcome.preview().rows().size(), outcome.preview().origins().size());
        return outcome.preview();
    }
    private static SourceRecords from(String alias, Integer... records) { return new SourceRecords(alias, List.of(records)); }
    private static List<List<SourceRecords>> origins(CsvPipeline.Sample sample) {
        assertTrue(sample.origins().stream().noneMatch(RowOrigin::partial));
        return sample.origins().stream().map(RowOrigin::sources).toList();
    }
    private static List<String> messages(CsvPipeline.Sample sample) {
        return sample.issues().stream().map(issue -> issue.severity() + " " + issue.stage() + ": " + issue.text()).toList();
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void joinedRowsNameTheirRecordsAndUnmatchedRecordsAreReported(String engine) {
        var pipeline = pipeline();
        var samples = samples(HOLDINGS, INSTRUMENTS);
        var left = done(pipeline.preview(samples, recipe(engine, joined("left"), report("select * from Enriched order by units desc", "Enriched"))));
        assertEquals(List.of("5", "3", "2", "1"), left.rows().stream().map(row -> row.get(1)).toList());
        assertEquals(List.of(List.of(from("Holdings", 3), from("Instruments", 2)), List.of(from("Holdings", 2)),
                List.of(from("Holdings", 1), from("Instruments", 1)), List.of(from("Holdings", 4), from("Instruments", 1))), origins(left));
        assertEquals(List.of("WARNING Enriched: 1 of 4 Holdings records has no match in Instruments. The join keeps it with empty Instruments fields."
                + " Source records: Holdings 2."), messages(left));
        assertEquals(List.of(new JoinCounts("Enriched", "Holdings", 4, 1, "Instruments", 3, 1, 1)), left.joins());
        assertEquals(List.of("B", "X9", "3"), left.sources().getFirst().rows().get(1));
        assertFalse(left.limitReached());

        var inner = done(pipeline.preview(samples, recipe(engine, joined("inner"), report("select * from Enriched", "Enriched"))));
        assertEquals(3, inner.rows().size());
        assertEquals(List.of("WARNING Enriched: 1 of 4 Holdings records has no match in Instruments. The join leaves it out."
                + " Source records: Holdings 2."), messages(inner));
        var right = done(pipeline.preview(samples, recipe(engine, joined("right"), report("select * from Enriched", "Enriched"))));
        assertEquals(List.of("WARNING Enriched: 1 of 3 Instruments records has no match in Holdings. The join keeps it with empty Holdings fields."
                + " Source records: Instruments 3."), messages(right));
        assertTrue(origins(right).contains(List.of(from("Instruments", 3))));
        assertEquals(2, done(pipeline.preview(samples, recipe(engine, joined("full"), report("select * from Enriched", "Enriched")))).issues().size());

        // Without an instrument that the holdings lack, nothing needs attention. The unused instrument is still counted.
        var matched = done(pipeline.preview(samples(HOLDINGS.replace("X9", "X1"), INSTRUMENTS),
                recipe(engine, joined("inner"), report("select * from Enriched", "Enriched"))));
        assertEquals(List.of(), matched.issues());
        assertEquals(1, matched.joins().getFirst().rightUnmatched());
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void totalsNameEveryRecordAndCombinedQueriesKeepTheirBranches(String engine) {
        var pipeline = pipeline();
        var samples = samples(HOLDINGS, INSTRUMENTS);
        var totals = stage(StageKind.SQL, "Totals", "select ccy, sum(units) as units, count(*) as lines from Enriched group by ccy", "Enriched");
        var grouped = done(pipeline.preview(samples, recipe(engine, joined("inner"), totals, report("select * from Totals order by ccy", "Totals"))));
        assertEquals(List.of(List.of("EUR", "5", "1"), List.of("USD", "3", "2")), grouped.rows());
        assertEquals(List.of(List.of(from("Holdings", 3), from("Instruments", 2)), List.of(from("Holdings", 1, 4), from("Instruments", 1))), origins(grouped));

        var none = done(pipeline.preview(samples, recipe(engine, stage(StageKind.SQL, "Counted", "select count(*) as lines from Holdings where units > 100", "Holdings"),
                report("select * from Counted", "Counted"))));
        assertEquals(List.of(List.of("0")), none.rows());
        assertEquals(List.of(List.of()), origins(none));

        // One query with a local name, a self join, both branches of a union and a row limit.
        var pairs = stage(StageKind.SQL, "Pairs", """
                with big as (select account, isin, units from Holdings where units > 1)
                select * from (select a.account, b.units from big a join big b on a.account = b.account
                               union all select account, units from Holdings where units = 1) t order by units desc, account limit 3""", "Holdings");
        var combined = done(pipeline.preview(samples, recipe(engine, pairs, report("select * from Pairs", "Pairs"))));
        assertEquals(List.of(List.of("A", "5"), List.of("A", "5"), List.of("B", "3")), combined.rows());
        assertEquals(List.of(List.of(from("Holdings", 1, 3)), List.of(from("Holdings", 3)), List.of(from("Holdings", 2))), origins(combined));
        assertEquals("Holdings", done(pipeline.preview(samples, recipe(engine, pairs, report("select * from Pairs", "Pairs")), null, "Holdings"))
                .origins().get(3).sources().getFirst().alias());
    }

    /** An independent check. The records named for a row are enough to produce that row again. */
    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void namedRecordsAloneReproduceEachRow(String engine) {
        var pipeline = pipeline();
        var plan = recipe(engine, joined("left"),
                stage(StageKind.SQL, "Totals", "select account, ccy, sum(units) as units, min(units) as least from Enriched group by account, ccy", "Enriched"),
                stage(StageKind.SQL, "Shares", "select e.account, e.units, t.units as total, t.ccy from Enriched e join Totals t on e.account = t.account",
                        "Enriched", "Totals"),
                stage(StageKind.VALIDATION, "Known", "select * from Shares where units > 0", "Shares"),
                report("select * from Known order by total desc, units, account", "Known"));
        var random = new Random(79);
        int checked = 0;
        for (int round = 0; round < 6; round++) {
            var holdings = IntStream.range(0, 5).mapToObj(i -> "ABC".charAt(random.nextInt(3)) + ",X" + random.nextInt(4) + "," + (1 + random.nextInt(9))).toList();
            var instruments = List.of("X1,USD", "X2,EUR", "X" + (random.nextBoolean() ? 1 : 3) + ",GBP");
            var full = done(pipeline.preview(samples("account,isin,units\n" + String.join("\n", holdings) + "\n",
                    "isin,ccy\n" + String.join("\n", instruments) + "\n"), plan));
            for (int i = 0; i < full.rows().size(); i++) {
                var origin = full.origins().get(i).sources().stream().collect(Collectors.toMap(SourceRecords::alias, SourceRecords::records));
                var part = samples("account,isin,units\n" + origin.get("Holdings").stream().map(n -> holdings.get(n - 1) + "\n").collect(Collectors.joining()),
                        "isin,ccy\n" + origin.getOrDefault("Instruments", List.of()).stream().map(n -> instruments.get(n - 1) + "\n").collect(Collectors.joining()));
                assertTrue(done(pipeline.preview(part, plan)).rows().contains(full.rows().get(i)), full.rows().get(i) + " " + origin);
                checked++;
            }
        }
        assertEquals(70, checked);
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void recordNumbersCountSkippedRecordsAndCappedSourcesSaySo(String engine) {
        var pipeline = pipeline();
        var ranged = new Connector("CSV", 3, null, 1, true, null, null, null, null, null, null, null, null, null, null);
        var single = new Recipe(engine, List.of(new Binding("Orders", new UUID(2, 3), 1, List.of(whole("id"), whole("units")), ranged)), List.of(
                new Stage(StageKind.VALIDATION, "Valid", List.of("Orders"), "select * from Orders where units > 0", true, null, null),
                report("select id from Valid order by id desc", "Valid")));
        // The first position is the header. The range starts at the second record, and the blank line counts as the fourth.
        var sample = done(pipeline.preview("id,units\n1,1\n2,1\n3,-1\n\n5,1\n", single));
        assertEquals(List.of(List.of("5"), List.of("2")), sample.rows());
        assertEquals(List.of(List.of(from("Orders", 5)), List.of(from("Orders", 2))), origins(sample));
        assertEquals(List.of(2, 3, 5), sample.sources().getFirst().records());
        assertEquals(List.of("WARNING Valid: 1 record does not pass this check and is left out. Source records: Orders 3."), messages(sample));

        var plan = recipe(engine, joined("inner"), report("select * from Enriched", "Enriched"));
        String five = "isin,ccy\nX1,USD\nX2,EUR\nX3,GBP\nX4,CAD\nX5,CHF\n";
        var exact = done(pipeline.preview(samples(HOLDINGS, five), plan, null, null, 5));
        assertFalse(exact.limitReached());
        assertFalse(exact.sources().getLast().capped());
        for (var next : List.of("X9,JPY\n", "malformed\n")) {
            var capped = done(pipeline.preview(samples(HOLDINGS, five + next), plan, null, null, 5));
            assertEquals(List.of(false, true), capped.sources().stream().map(SourceSample::capped).toList());
            assertTrue(capped.limitReached());
            assertTrue(capped.issues().getFirst().message().endsWith("because the preview read only part of Instruments."), capped.issues().toString());
        }
    }

    private static void stops(Outcome outcome, String stage, String text) {
        assertEquals("FAILED", outcome.status());
        assertNull(outcome.preview());
        assertEquals(Severity.ERROR, outcome.problem().severity());
        assertEquals(stage, outcome.problem().stage());
        assertEquals(text, outcome.problem().text());
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void failuresNameTheStageAndRecordButNeverTheValue(String engine) {
        var pipeline = pipeline();
        var plain = recipe(engine, joined("inner"), report("select * from Enriched", "Enriched"));
        stops(pipeline.preview(samples(HOLDINGS.replace("B,X9,3", "B,X9,secret"), INSTRUMENTS), plain), "Holdings",
                "Record 2, field units: expected a whole number.");
        stops(pipeline.preview(samples(HOLDINGS.replace("B,X9,3", "B,X9"), INSTRUMENTS), plain), "Holdings", "Line 3: expected 3 fields but found 2.");
        stops(pipeline.preview(samples(HOLDINGS, "isin,currency\nX1,USD\n"), plain), "Instruments",
                "The records have different fields. This source declares isin, ccy.");
        stops(pipeline.preview(JSON.writeValueAsString(Map.of("Holdings", HOLDINGS)), plain), "Instruments", "Add sample records for this source.");
        stops(pipeline.preview(HOLDINGS, plain), null,
                "This pipeline has several sources. Supply a JSON object with one sample for each source alias.");

        var once = new Stage(StageKind.JOIN, "Enriched", List.of("Holdings", "Instruments"), joined("inner").statement(), false, null, null, null,
                Relationship.MANY_TO_ONE);
        stops(pipeline.preview(samples(HOLDINGS, INSTRUMENTS + "X2,CHF\n"), recipe(engine, once, report("select * from Enriched", "Enriched"))), "Enriched",
                "A key repeats in Instruments, where Enriched expects it once. Source records: Instruments 2, 4.");
        stops(pipeline.preview(samples(HOLDINGS, INSTRUMENTS), recipe(engine, joined("left"),
                        stage(StageKind.VALIDATION, "Known", "select * from Enriched where ccy is not null", "Enriched"),
                        report("select * from Known", "Known"))), "Known",
                "1 record does not pass this check. Source records: Holdings 2.");
        stops(pipeline.preview(samples(HOLDINGS, INSTRUMENTS), recipe(engine, stage(StageKind.SQL, "Ratio", "select units / (units - 3) as r from Holdings", "Holdings"),
                report("select * from Ratio", "Ratio"))), "Ratio", "A calculation divides by zero or gives a number that is too large.");
        // Each stage squares the number of records. The budget covers them all together.
        String same = "account,isin,units\n" + "A,X1,1\n".repeat(5);
        String square = "select a.account, a.isin, a.units from %1$s a join %1$s b on a.isin = b.isin";
        stops(pipeline.preview(samples(same, INSTRUMENTS), recipe(engine, stage(StageKind.SQL, "Twice", square.formatted("Holdings"), "Holdings"),
                stage(StageKind.SQL, "Again", square.formatted("Twice"), "Twice"), stage(StageKind.SQL, "More", square.formatted("Again"), "Again"),
                report("select * from More", "More"))), "More", "This stage makes too many records for a preview. Check the join keys.");
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void longListsOfRecordsAreCutAndMarked(String engine) {
        String same = "account,isin,units\n" + IntStream.rangeClosed(1, 5).mapToObj(i -> "A,X1," + i + "\n").collect(Collectors.joining());
        String square = "select a.account, a.isin, a.units from %1$s a join %1$s b on a.isin = b.isin";
        var wide = recipe(engine, stage(StageKind.SQL, "Twice", square.formatted("Holdings"), "Holdings"),
                stage(StageKind.SQL, "Total", "select a.isin, count(*) as n from Twice a join Twice b on a.isin = b.isin group by a.isin", "Twice"), report("select * from Total", "Total"));
        var sample = done(pipeline().preview(samples(same, INSTRUMENTS), wide));
        assertEquals(List.of(List.of("X1", "625")), sample.rows());
        assertTrue(sample.origins().getFirst().partial());
        assertEquals("Holdings", sample.origins().getFirst().sources().getFirst().alias());
    }

    @Test void queryProblemsNameTheirStage() {
        stops(pipeline().preview(samples(HOLDINGS, INSTRUMENTS), recipe("sqlite", joined("inner"), report("select nothing from Enriched", "Enriched"))),
                "Report", "Invalid reference or type at 1,8.");
    }

    @Test void plainCopyAndLessonNameTheirRecords() {
        var copy = done(pipeline().preview("id,name\n1,a\n2,b\n"));
        assertEquals(List.of(List.of(from("Source", 1)), List.of(from("Source", 2))), origins(copy));
        var lesson = done(pipeline().holdingsLesson(CsvPipeline.LESSON));
        assertEquals(12, lesson.origins().size());
        assertEquals(List.of(from("Holdings", 12)), lesson.origins().getLast().sources());
    }

    /**
     * A query that takes many seconds, although it only reads five records. DuckDB checks for cancellation between blocks
     * of values, so the work is spread over many short branches. Each term differs, so that no result can be reused.
     */
    static Recipe slow(String engine) {
        String branches = IntStream.range(0, 14).mapToObj(b -> "select units from More where " + IntStream.range(0, 9)
                .mapToObj(t -> "upper(lower(coalesce(account,'" + (b * 9 + t) + "')))='x'").collect(Collectors.joining(" or ")))
                .collect(Collectors.joining(" union all "));
        String square = "select a.account, a.isin, a.units from %1$s a join %1$s b on a.isin = b.isin";
        return new Recipe(engine, List.of(new Binding("Notes", new UUID(2, 4), 1, List.of(text("account"), text("isin"), whole("units")))), List.of(
                stage(StageKind.SQL, "Many", square.formatted("Notes"), "Notes"), stage(StageKind.SQL, "More", square.formatted("Many"), "Many"),
                stage(StageKind.SQL, "Slow", "select count(*) as n from (" + branches + ") t", "More"), report("select * from Slow", "Slow")));
    }
    static String notes(String engine) {
        return "account,isin,units\n" + ("n".repeat(engine.equals("duckdb") ? 1500 : 32000) + ",X,1\n").repeat(5);
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void cancellationInterruptsARunningQuery(String engine) throws Exception {
        var seen = new CopyOnWriteArrayList<Progress.Snapshot>();
        var querying = new CountDownLatch(1);
        try (var progress = new Progress(Duration.ofMillis(20), event -> { seen.add(event); if ("Slow".equals(event.stage())) querying.countDown(); });
             var pool = Executors.newSingleThreadExecutor()) {
            var preview = pool.submit(() -> pipeline().preview(notes(engine), slow(engine), progress));
            assertTrue(querying.await(10, TimeUnit.SECONDS), () -> "Never reached the query: " + seen);
            // The engine tests cancel a query without an end. This one shows what the author is told.
            progress.cancel();
            var outcome = preview.get(20, TimeUnit.SECONDS);
            assertEquals("CANCELLED", outcome.status(), () -> outcome.issue() + " " + seen.getLast());
            assertEquals("NOT_STARTED", outcome.destination());
            assertNull(outcome.problem());
        }
        var last = seen.getLast();
        assertEquals(List.of("Slow", 3, 5), List.of(last.stage(), last.completed(), last.total()));
    }
}
