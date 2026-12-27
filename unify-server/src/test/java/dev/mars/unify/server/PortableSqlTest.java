package dev.mars.unify.server;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.engine.duckdb.DuckDbEngine;
import dev.mars.jtable.engine.sqlite.SqliteEngine;
import dev.mars.jtable.io.common.engine.ExecutionEngine;
import dev.mars.jtable.io.files.records.CsvRecordSource;
import dev.mars.jtable.sql.PortableSql;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.io.*;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class PortableSqlTest {
    @ParameterizedTest @ValueSource(strings={"sqlite", "duckdb"})
    void closedTranslation(String engineName) throws Exception {
        try (ExecutionEngine engine = engineName.equals("sqlite") ? SqliteEngine.inMemory(67108864) : DuckDbEngine.inMemory();
             var rows = new CsvRecordSource(new StringReader("code,cat\nx,EUR\ny,USD\nz,EUR\nw,\\N\n"))) {
            var table = engine.load("Rates", rows);
            var tables = Map.of("Rates", table);
            var schemas = Map.of("Rates", table.schema());
            var plan = PortableSql.compile(schemas, "select code as label, 7/2 as ratio from Rates where cat = ? order by code desc",
                    List.of(LogicalType.STRING));
            assertEquals(Set.of(new PortableSql.Origin("Rates","code")), plan.origins().getFirst());
            assertEquals(LogicalType.DOUBLE, plan.schema().column(1).type());
            var output = plan.execute(engine, "result", tables, List.of("EUR"), 20);
            try (var scan = engine.scan(output, 10)) {
                var batch = scan.nextBatch();
                assertEquals(2, batch.rowCount());
                assertArrayEquals(new Object[]{"z", 3.5}, batch.row(0));
                assertArrayEquals(new Object[]{"x", 3.5}, batch.row(1));
            }
            var group = PortableSql.compile(schemas, "select cat,count(*) as n from Rates group by cat order by cat", List.of());
            try (var scan = engine.scan(group.execute(engine, "grouped", tables, List.of(), 10), 10)) {
                var batch = scan.nextBatch();
                assertArrayEquals(new Object[]{null,1}, batch.row(0));
                assertArrayEquals(new Object[]{"EUR",2}, batch.row(1));
            }
            var join = PortableSql.compile(schemas, "select a.code as x,b.code as y from Rates a join Rates b on a.cat=b.cat limit 1", List.of());
            assertThrows(IOException.class, () -> join.execute(engine, "limited", tables, List.of(), 4));
            var budget = new PortableSql.JoinBudget(8);
            assertEquals(1, join.execute(engine, "allowed", tables, List.of(), 5, budget).rowCount());
            assertEquals(3, budget.remaining());
            assertThrows(IOException.class, () -> join.execute(engine, "over", tables, List.of(), 5, budget));
            var union = PortableSql.compile(schemas, """
                    with ids as (select code from Rates where cat = 'USD')
                    select code from ids union all select code from ids
                    """, List.of());
            assertEquals(2, union.execute(engine, "repeated", tables, List.of(), 10).rowCount());
            var left = PortableSql.compile(schemas, """
                    select a.code as src,b.code as dst from Rates a left join Rates b on a.cat=b.cat
                    order by a.code,b.code
                    """, List.of());
            try (var scan = engine.scan(left.execute(engine, "left", tables, List.of(), 10), 10)) {
                var batch = scan.nextBatch();
                assertEquals(6, batch.rowCount());
                assertArrayEquals(new Object[]{"w",null}, batch.row(0));
                assertArrayEquals(new Object[]{"x","x"}, batch.row(1));
            }
            var failing = PortableSql.compile(schemas, "select 7/? as ratio from Rates", List.of(LogicalType.INT32));
            assertThrows(IOException.class, () -> failing.execute(engine, "zero", tables, List.of(0), 10));
            assertThrows(IllegalArgumentException.class, () -> failing.execute(engine, "missing", tables, List.of(), 10));
            for (String sql : List.of("delete from Rates", "select * from Missing", "select missing from Rates",
                    "select * from Rates; select * from Rates", "select * from read_csv('path')", "select random() from Rates")) {
                assertThrows(IllegalArgumentException.class, () -> PortableSql.compile(schemas, sql, List.of()), sql);
            }
        }
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void portableExpressions(String backend) throws Exception {
        try (var e = engine(backend); var rows = new CsvRecordSource(new StringReader("code,grp\n Aé😀 ,a\nb,b\nc,\\N\n"))) {
            var t = e.load("Entries",rows);
            var data = Map.of("Entries",t);
            var schema = Map.of("Entries",t.schema());
            var queries = List.of(
                Map.entry("select upper(trim(code)) as u,lower(trim(code)) as l,length(trim(code)) as n from Entries where grp='a'",
                        "[Aé😀, aé😀, 3]"),
                Map.entry("select case when grp is null then 'missing' else grp end as v,code || grp as label from Entries where grp is null",
                        "[missing, null]"),
                Map.entry("select distinct grp from (select grp from Entries where grp in ('a','b')) t order by grp desc limit 1 offset 1","[a]"),
                Map.entry("select abs(-2) as a, nullif(grp,'b') as b,coalesce(grp,'c') as c from Entries where grp='b'","[2, null, b]"),
                Map.entry("select count(*) as n,sum(1) as s,avg(1) as a,min(code) as mi,max(code) as ma from Entries where grp='x'",
                        "[0, null, null, null, null]"),
                Map.entry("select avg(case when grp='a' then 1 else 2 end) as mean from Entries where grp is not null","[1.5]"),
                Map.entry("select grp, count(*) as n from Entries group by grp having count(*) between 1 and 2 order by grp desc limit 1","[b, 1]"));
            assertAll(queries.stream().map(q -> () -> {
                var plan = PortableSql.compile(schema,q.getKey(),List.of());
                var out = plan.execute(e,UUID.randomUUID().toString(),data,List.of(),20);
                try (var scan = e.scan(out,5)) {
                    assertEquals(1,out.rowCount(),q.getKey());
                    assertEquals(q.getValue(),Arrays.toString(scan.nextBatch().row(0)),q.getKey());
                }
            }));
        }
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void strictNumbersAliasesAndTypes(String backend) throws Exception {
        try (var e = engine(backend);
             var rows = new CsvRecordSource(new StringReader("n,flag,d,t,stamp\n+12,true,2026-12-27,02:03:04,2026-12-27T02:03:04\n"))) {
            var table = e.load("Entries",rows);
            var schema = Map.of("Entries",table.schema());
            var data = Map.of("Entries",table);
            var casts = PortableSql.compile(schema,"""
                select cast(n as INT32) as a, cast(n as REAL) as b, cast(n as STRING) as c,
                    cast(flag as BOOL) as d1, cast(d as DATE) as d2, cast(t as TIME) as t1,
                    cast(stamp as LOCAL_DATETIME) as t2, cast(n as TEXT) as s from Entries
                """,List.of());
            try (var scan = e.scan(casts.execute(e,"Types",data,List.of(),10),10)) {
                assertArrayEquals(new Object[]{12,12.0,"+12",true,java.time.LocalDate.of(2026,12,27),
                        java.time.LocalTime.of(2,3,4),java.time.LocalDateTime.of(2026,12,27,2,3,4),"+12"},scan.nextBatch().row(0));
            }
            for (String expr : List.of("n / 2","avg(n)","n + 2","n = 2","sum(n)"))
                assertThrows(IllegalArgumentException.class, () ->
                        PortableSql.compile(schema,"select "+expr+" as v from Entries",List.of()),expr);
            for (String value : List.of("NaN","1e999","-Infinity"," 3","3.5.3",""))
                assertThrows(IOException.class, () -> {
                    var plan = PortableSql.compile(schema,"select cast(? as double) as v from Entries",List.of(LogicalType.STRING));
                    plan.execute(e,"Invalid"+UUID.randomUUID(),data,List.of(value),10);
                },value);
            var overflow = PortableSql.compile(schema,"select ? * ? as v from Entries",List.of(LogicalType.DOUBLE,LogicalType.DOUBLE));
            assertThrows(IOException.class, () -> overflow.execute(e,"TooBig",data,List.of(Double.MAX_VALUE,2d),10));
        }
    }

    private static ExecutionEngine engine(String backend) throws IOException {
        return backend.equals("sqlite") ? SqliteEngine.inMemory() : DuckDbEngine.restricted(128);
    }

    @ParameterizedTest @ValueSource(strings={"sqlite","duckdb"})
    void strictConversionsAndIntermediateOverflow(String backend) throws Exception {
        try (var e = engine(backend); var rows = new CsvRecordSource(new StringReader("code\n12\ninvalid\n"))) {
            var table = e.load("Entries",rows);
            var schema = Map.of("Entries",table.schema());
            var data = Map.of("Entries",table);
            var cast = PortableSql.compile(schema,"select cast(code as integer) as n from Entries where code='12'",List.of());
            try (var scan = e.scan(cast.execute(e,"Valid",data,List.of(),10),2)) {
                assertEquals(12,scan.nextBatch().value(0,0));
            }
            for (String expr : List.of("cast(code as integer)", "cast(code as double)", "(2147483647 + 1) - 1", "1 / 0")) {
                var plan = PortableSql.compile(schema,"select "+expr+" as n from Entries",List.of());
                assertThrows(IOException.class, () -> plan.execute(e,"Invalid",data,List.of(),10),expr);
            }
            for (var sql : List.of("select code,count(*) as n from Entries","select code as x,code as x from Entries",
                    "select cast(code as outside.INT32) as n from Entries",
                    "select code from Entries where code = 12"))
                assertThrows(IllegalArgumentException.class, () -> PortableSql.compile(schema,sql,List.of()),sql);
        }
    }

    @Test void renameKeepsQualifiedReferencesAndLiterals() {
        var schemas = Map.of("Rates", TableSchema.of(List.of(ColumnDefinition.required("name", LogicalType.STRING))));
        var sql = PortableSql.rename(schemas, "select Rates.name from Rates where name = 'Rates'", List.of(), "Rates", "Prices");
        assertTrue(sql.contains("'Rates'"));
        assertTrue(sql.contains("Prices"));
    }
}
