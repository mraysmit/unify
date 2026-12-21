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

    @Test void renameKeepsQualifiedReferencesAndLiterals() {
        var schemas = Map.of("Rates", TableSchema.of(List.of(ColumnDefinition.required("name", LogicalType.STRING))));
        var sql = PortableSql.rename(schemas, "select Rates.name from Rates where name = 'Rates'", List.of(), "Rates", "Prices");
        assertTrue(sql.contains("'Rates'"));
        assertTrue(sql.contains("Prices"));
    }
}
