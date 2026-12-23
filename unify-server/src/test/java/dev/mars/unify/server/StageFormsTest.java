package dev.mars.unify.server;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.engine.duckdb.DuckDbEngine;
import dev.mars.jtable.engine.sqlite.SqliteEngine;
import dev.mars.jtable.io.common.engine.ExecutionEngine;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.sql.*;
import dev.mars.jtable.sql.StageForms.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.*;

import java.time.*;
import java.util.*;
import java.util.stream.*;

import static dev.mars.jtable.sql.StageForms.Check.*;
import static dev.mars.jtable.sql.StageForms.Operator.*;
import static org.junit.jupiter.api.Assertions.*;

class StageFormsTest {
    private static final TableSchema TRADES = TableSchema.of(List.of(ColumnDefinition.required("id", LogicalType.STRING),
            ColumnDefinition.nullable("desk", LogicalType.STRING), ColumnDefinition.nullable("units", LogicalType.INT32),
            ColumnDefinition.required("price", LogicalType.DOUBLE), ColumnDefinition.nullable("live", LogicalType.BOOLEAN),
            ColumnDefinition.nullable("traded", LogicalType.DATE), ColumnDefinition.nullable("opened", LogicalType.TIME),
            ColumnDefinition.nullable("booked", LogicalType.LOCAL_DATETIME)));
    private static final TableSchema DESKS = TableSchema.of(List.of(ColumnDefinition.required("id", LogicalType.STRING),
            ColumnDefinition.required("desk", LogicalType.STRING), ColumnDefinition.required("limit", LogicalType.INT32)));
    private static final Map<String, TableSchema> ONE = Map.of("Trades", TRADES);
    private static final Map<String, TableSchema> BOTH = Map.of("Trades", TRADES, "Desks", DESKS);

    private static ExecutionEngine engine(String name) throws Exception {
        return name.equals("sqlite") ? SqliteEngine.inMemory(67108864) : DuckDbEngine.inMemory();
    }

    private static RecordSource source(TableSchema schema, Object[]... rows) throws Exception {
        var builder = RecordBatch.builder(schema, rows.length);
        for (var row : rows) builder.add(row);
        var batches = new ArrayDeque<>(List.of(builder.build()));
        return new RecordSource() {
            @Override public TableSchema schema() { return schema; }
            @Override public RecordBatch nextBatch() { return batches.poll(); }
            @Override public void close() {}
        };
    }

    private static List<List<Object>> run(String engineName, Map<String, TableSchema> inputs, String sql,
                                          List<LogicalType> types, Object... arguments) throws Exception {
        try (var engine = engine(engineName)) {
            var tables = Map.of("Trades", engine.load("Trades", source(TRADES,
                            new Object[]{"t1", " Équité ", 5, 2.5, true, LocalDate.of(2026, 1, 2), LocalTime.of(9, 0), LocalDateTime.of(2026, 1, 2, 9, 0)},
                            new Object[]{"t2", "", -1, 9.0, false, LocalDate.of(2026, 1, 3), LocalTime.of(9, 0, 1), LocalDateTime.of(2026, 1, 3, 9, 0)},
                            new Object[]{"t3", null, null, 1.0, null, null, null, null})),
                    "Desks", engine.load("Desks", source(DESKS, new Object[]{"t1", "中央", 10}, new Object[]{"t1", "Rates", 20})));
            var result = PortableSql.compile(inputs, sql, types).execute(engine, "result", tables, List.of(arguments), 100);
            var rows = new ArrayList<List<Object>>();
            try (var scan = engine.scan(result, 10)) {
                for (var batch = scan.nextBatch(); batch != null; batch = scan.nextBatch())
                    for (int i = 0; i < batch.rowCount(); i++) rows.add(Arrays.asList(batch.row(i)));
            }
            return rows;
        }
    }

    private static FormField field(String name, String column, Operation... operations) {
        return new FormField(name, "Trades", column, List.of(operations), null);
    }

    private static Form rules(Rule... rules) { return new Form(null, null, null, null, null, List.of(rules), null, null); }
    private static Form fields(FormField... fields) { return new Form(null, null, null, null, List.of(fields), null, null, null); }

    private static void refused(String message, Shape shape, Map<String, TableSchema> inputs, Form form) {
        var problem = assertThrows(PortableSql.QueryProblem.class, () -> StageForms.write(shape, inputs, form));
        assertTrue(problem.getMessage().contains(message), problem.getMessage());
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void orderedOperationsRoundTripAndRun(String engine) throws Exception {
        var form = new Form(null, null, null, null, List.of(field("id", "id"),
                field("desk", "desk", new Operation(TRIM, null), new Operation(UPPER, null), new Operation(EMPTY_TO_NULL, null), new Operation(DEFAULT, "O'中")),
                field("units", "units", new Operation(DEFAULT, "-7"), new Operation(TO_DOUBLE, null)),
                field("live", "live", new Operation(DEFAULT, "false")),
                new FormField("total", null, null, null, "price * 2")), null, "price < 10", "id DESC");
        String sql = StageForms.write(Shape.PROJECTION, ONE, form);
        var reopened = StageForms.read(Shape.PROJECTION, ONE, sql);
        assertEquals(form.fields().subList(0, 4), reopened.fields().subList(0, 4), sql);
        assertEquals(sql, StageForms.write(Shape.PROJECTION, ONE, reopened));
        // Case rules change ASCII letters only, so the accented letters stay as they are.
        assertEquals(List.of(List.of("t3", "O'中", -7.0, false, 2.0), List.of("t2", "O'中", -1.0, false, 18.0),
                List.of("t1", "ÉQUITé", 5.0, true, 5.0)), run(engine, ONE, sql, List.of()));
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void checksPassNullsUnlessRequired(String engine) throws Exception {
        var form = rules(new Rule(MIN, "units", List.of("0")), new Rule(MAX, "price", List.of("2.5")), new Rule(MAX_LENGTH, "desk", List.of("8")),
                new Rule(ONE_OF, "id", List.of("t1", "t3", "中")), new Rule(EXPRESSION, null, List.of("live OR live IS NULL")));
        String sql = StageForms.write(Shape.VALIDATION, ONE, form);
        assertEquals(List.of("t1", "t3"), run(engine, ONE, sql, List.of()).stream().map(List::getFirst).toList());
        var reopened = StageForms.read(Shape.VALIDATION, ONE, sql);
        assertEquals(form.rules().subList(0, 4), reopened.rules().subList(0, 4));
        assertEquals(sql, StageForms.write(Shape.VALIDATION, ONE, reopened));
        var strict = StageForms.write(Shape.VALIDATION, ONE, rules(new Rule(REQUIRED, "units", null), new Rule(NOT_EMPTY, "desk", null)));
        assertEquals(List.of("t1"), run(engine, ONE, strict, List.of()).stream().map(List::getFirst).toList());
        assertEquals(List.of(), StageForms.read(Shape.VALIDATION, ONE, "SELECT * FROM Trades WHERE 1 = 1").rules());
        // This statement rejects nulls. A MIN rule would accept them, so the form keeps the expression.
        assertEquals(EXPRESSION, StageForms.read(Shape.VALIDATION, ONE, "SELECT * FROM Trades WHERE units >= 0").rules().getFirst().kind());
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void joinSuggestsEditableNames(String engine) throws Exception {
        var form = StageForms.join(BOTH, "Trades", "Desks");
        assertEquals(List.of(new Key("id", "id")), form.keys());
        assertEquals(List.of("id", "desk", "units", "price", "live", "traded", "opened", "booked", "right_id", "right_desk", "limit"),
                form.fields().stream().map(FormField::name).toList());
        String sql = StageForms.write(Shape.JOIN, BOTH, form);
        assertEquals(form, StageForms.read(Shape.JOIN, BOTH, sql), sql);
        assertEquals(List.of(10, 20), run(engine, BOTH, sql, List.of()).stream().map(List::getLast).toList());
        var chosen = new Form(JoinType.LEFT, "Trades", "Desks", form.keys(), List.of(field("trade", "id"),
                new FormField("desk", "Desks", "desk", List.of(new Operation(DEFAULT, "none")), null),
                new FormField("room", null, null, null, "\"Desks\".\"limit\" - \"Trades\".\"units\"")), null,
                "\"Trades\".\"price\" < 9", "trade");
        String edited = StageForms.write(Shape.JOIN, BOTH, chosen);
        assertEquals(List.of(List.of("t1", "中央", 5), List.of("t1", "Rates", 15), Arrays.asList("t3", "none", null)),
                run(engine, BOTH, edited, List.of()));
        assertEquals(edited, StageForms.write(Shape.JOIN, BOTH, StageForms.read(Shape.JOIN, BOTH, edited)));
        assertEquals(1, run(engine, BOTH.entrySet().stream().filter(e -> e.getKey().equals("Desks"))
                .collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue)), "SELECT id FROM Desks GROUP BY id HAVING COUNT(*) > 1", List.of()).size());
    }

    @Test void aliasesBecomeInputNames() {
        var form = StageForms.read(Shape.JOIN, BOTH, "select t.id, d.\"limit\" as cap from Trades t join Desks d on t.id = d.id where cap_ok(1)"
                .replace(" where cap_ok(1)", " where units > 0"));
        assertEquals(List.of("Trades", "Desks"), List.of(form.left(), form.right()));
        assertEquals("\"Trades\".\"units\" > 0", form.filter());
        var renamed = PortableSql.rename(ONE, "select Trades.id from Trades where desk = '中'", List.of(), "Trades", "Orders");
        assertTrue(renamed.contains("'中'"), renamed);
        assertEquals("\"desk\" = '中'", StageForms.read(Shape.PROJECTION, Map.of("Orders", TRADES), renamed).filter());
    }

    @ParameterizedTest @ValueSource(strings = {"select id from Trades limit 1", "select distinct id from Trades", "select count(*) as n from Trades",
            "with t as (select id from Trades) select id from t", "select id from Trades union all select id from Trades",
            "select case when units > 0 then (select max(price) from Trades) else 0 end as p from Trades"})
    void otherStatementsStayInSql(String sql) {
        try { assertNull(StageForms.read(Shape.PROJECTION, ONE, sql)); }
        catch (IllegalArgumentException outsideProfile) { assertTrue(sql.contains("max(price)")); }
    }

    @Test void problemsNameTheFieldToCorrect() {
        refused("\"id\" appears more than once", Shape.PROJECTION, ONE, fields(field("id", "id"), field("id", "desk")));
        refused("Text rules for \"units\"", Shape.PROJECTION, ONE, fields(field("units", "units", new Operation(TRIM, null))));
        refused("whole-number", Shape.PROJECTION, ONE, fields(field("p", "price", new Operation(TO_DOUBLE, null))));
        refused("field's type for \"units\"", Shape.PROJECTION, ONE, fields(field("units", "units", new Operation(DEFAULT, "9999999999"))));
        refused("typed SQL parameter", Shape.PROJECTION, ONE, fields(field("traded", "traded", new Operation(DEFAULT, "2026-01-01"))));
        refused("expression for \"total\"", Shape.PROJECTION, ONE, fields(field("id", "id"), new FormField("total", null, null, null, "missing * 2")));
        refused("expression for \"total\"", Shape.PROJECTION, ONE, fields(new FormField("total", null, null, null, "1 from Trades; drop table x --")));
        refused("record filter", Shape.PROJECTION, ONE, new Form(null, null, null, null, null, null, "price", null));
        refused("sort order", Shape.PROJECTION, ONE, new Form(null, null, null, null, null, null, null, "id limit 1"));
        refused("sort order", Shape.PROJECTION, ONE, new Form(null, null, null, null, null, null, null, "missing"));
        refused("available source field", Shape.PROJECTION, ONE, fields(field("x", "missing")));
        refused("suits the type", Shape.VALIDATION, ONE, rules(new Rule(MIN, "desk", List.of("1"))));
        refused("permitted values", Shape.VALIDATION, ONE, rules(new Rule(ONE_OF, "desk", List.of())));
        refused("Enter a length", Shape.VALIDATION, ONE, rules(new Rule(MAX_LENGTH, "desk", List.of("-1"))));
        refused("expression rule", Shape.VALIDATION, ONE, rules(new Rule(EXPRESSION, null, List.of("price"))));
        refused("two different inputs", Shape.JOIN, BOTH, new Form(JoinType.INNER, "Trades", "Trades", null, null, null, null, null));
        refused("key pair", Shape.JOIN, BOTH, new Form(JoinType.INNER, "Trades", "Desks", List.of(), null, null, null, null));
        refused("different types", Shape.JOIN, BOTH, new Form(JoinType.INNER, "Trades", "Desks", List.of(new Key("id", "limit")), null, null, null, null));
    }

    @ParameterizedTest @ValueSource(strings = {"sqlite", "duckdb"})
    void typedParametersMatchStoredValues(String engine) throws Exception {
        for (var parameter : Map.<String, Map.Entry<LogicalType, Object>>of("traded", Map.entry(LogicalType.DATE, LocalDate.of(2026, 1, 2)),
                "opened", Map.entry(LogicalType.TIME, LocalTime.of(9, 0)), "booked", Map.entry(LogicalType.LOCAL_DATETIME, LocalDateTime.of(2026, 1, 2, 9, 0)),
                "live", Map.entry(LogicalType.BOOLEAN, true), "price", Map.entry(LogicalType.DOUBLE, 2.5), "units", Map.entry(LogicalType.INT32, 5)).entrySet()) {
            var type = parameter.getValue().getKey();
            var value = parameter.getValue().getValue();
            assertEquals(List.of(List.of("t1", value)), run(engine, ONE, "select id, ? as given from Trades where " + parameter.getKey() + " = ?",
                    List.of(type, type), value, value), parameter.getKey());
        }
        String many = IntStream.range(-20, 40).mapToObj(Integer::toString).collect(Collectors.joining(","));
        assertEquals(2, run(engine, ONE, "select id from Trades where units in (" + many + ")", List.of()).size());
    }

    @Test void repeatedResultNamesAndParameterCountsAreReported() {
        for (String sql : List.of("select id, desk as id from Trades", "select a.*, b.id from Trades a join Trades b on a.id = b.id",
                "with x as (select id from Trades) select id, id from x order by 1", "select id, id from Trades union all select id, desk from Trades"))
            assertTrue(assertThrows(PortableSql.QueryProblem.class, () -> PortableSql.compile(ONE, sql, List.of())).getMessage().contains("more than once"), sql);
        assertThrows(PortableSql.QueryProblem.class, () -> PortableSql.compile(ONE, "select id from Trades where id = ?", List.of()));
        assertThrows(PortableSql.QueryProblem.class, () -> PortableSql.compile(ONE, "select id from Trades", List.of(LogicalType.STRING)));
    }
}
