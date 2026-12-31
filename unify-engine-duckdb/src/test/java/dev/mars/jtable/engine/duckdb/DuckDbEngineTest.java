/*
 * Copyright 2025 Mark Andrew Ray-Smith Cityline Ltd
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package dev.mars.jtable.engine.duckdb;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.core.schema.RecordBatch;
import dev.mars.jtable.core.schema.TableSchema;
import dev.mars.jtable.io.common.engine.DatasetHandle;
import dev.mars.jtable.io.common.stream.RecordSource;
import org.duckdb.DuckDBDriver;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.parallel.Isolated;

import java.io.IOException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Properties;
import java.util.concurrent.*;

import static dev.mars.jtable.core.schema.ColumnDefinition.nullable;
import static dev.mars.jtable.core.schema.ColumnDefinition.required;
import static org.junit.jupiter.api.Assertions.*;

/** The DuckDB engine works from its own module; the full contract suite runs in unify-server. */
@Isolated("Observes the DuckDB JDBC driver at connection creation")
class DuckDbEngineTest {

    @Test
    void restrictedLimitsApplyBeforeTheFirstStatement() throws Exception {
        // Observe the real database before the engine can change settings with SET.
        var original = DriverManager.getDriver("jdbc:duckdb:");
        var observer = new DuckDBDriver() {
            String settings;

            @Override public Connection connect(String url, Properties properties) throws SQLException {
                var db = super.connect(url, properties);
                if (db == null) return null;
                try (var sql = db.createStatement(); var result = sql.executeQuery("""
                        select concat_ws('/',current_setting('threads'),current_setting('memory_limit'),
                            current_setting('max_temp_directory_size'),current_setting('enable_external_access'),
                            current_setting('lock_configuration'))
                        """)) {
                    result.next();
                    settings = result.getString(1);
                    return db;
                } catch (SQLException failure) {
                    db.close();
                    throw failure;
                }
            }
        };
        DriverManager.registerDriver(observer);
        try {
            DriverManager.deregisterDriver(original);
            try (var engine = DuckDbEngine.restricted(64)) {
                assertEquals("1/64.0 MiB/0 bytes/false/true", observer.settings);
            } finally {
                DriverManager.registerDriver(original);
            }
        } finally {
            DriverManager.deregisterDriver(observer);
        }
    }

    /** The query has no end, so the work can only finish because it was interrupted. */
    @Test
    @Timeout(60)
    void cancellationInterruptsARunningQueryAndLeavesTheEngineUsable() throws Exception {
        TableSchema schema = TableSchema.of(List.of(required("n", LogicalType.INT32)));
        try (DuckDbEngine engine = DuckDbEngine.restricted(128);
             ExecutorService pool = Executors.newSingleThreadExecutor()) {
            Future<DatasetHandle> work = pool.submit(() -> engine.materialize("endless", schema,
                    "SELECT COUNT(*) AS c1,1 AS o FROM range(1000000000000) t(i) WHERE i % 7 = 3", List.of(), 1));
            assertThrows(TimeoutException.class, () -> work.get(300, TimeUnit.MILLISECONDS));
            while (!work.isDone()) {
                engine.cancelStatement();
                Thread.sleep(50);
            }
            assertInstanceOf(IOException.class, assertThrows(ExecutionException.class, work::get).getCause());
            assertEquals(1, engine.materialize("after", schema, "SELECT 1 AS c1,1 AS o", List.of(), 1).rowCount());
        }
    }

    @Test
    void restrictedEnginesRefuseSpillAndRemainUsable() throws IOException {
        var schema = TableSchema.of(required("n", LogicalType.INT32));
        try (var engine = DuckDbEngine.restricted(16)) {
            try (var setting = engine.query(
                    "SELECT CAST(split_part(current_setting('max_temp_directory_size'), ' ', 1) AS INTEGER) AS n",
                    schema, 1)) {
                assertEquals(0, setting.nextBatch().value(0, 0));
            }
            var failure = assertThrows(IOException.class, () -> engine.materialize("oversize", schema,
                    "SELECT i::INTEGER AS c1, i AS o FROM range(500000) t(i) ORDER BY repeat(md5(i::VARCHAR),4)",
                    List.of(), 500000));
            assertTrue(failure.getMessage().toLowerCase(java.util.Locale.ROOT).contains("memory"), failure.getMessage());
            assertEquals(1, engine.materialize("after", schema, "SELECT 1 AS c1,1 AS o", List.of(), 1).rowCount());
        }
    }

    @Test
    void loadsAndScansRecordsInOrder() throws IOException {
        TableSchema schema = TableSchema.of(required("id", LogicalType.INT32), nullable("day", LogicalType.DATE));
        RecordBatch input = RecordBatch.builder(schema, 2)
                .add(2, LocalDate.of(2026, 11, 25))
                .add(1, null)
                .build();
        try (DuckDbEngine engine = DuckDbEngine.inMemory()) {
            assertEquals("duckdb", engine.name());
            DatasetHandle handle = engine.load("t", sourceOf(input));
            try (RecordSource scan = engine.scan(handle, 10)) {
                RecordBatch batch = scan.nextBatch();
                assertEquals(2, batch.rowCount());
                assertArrayEquals(new Object[]{2, LocalDate.of(2026, 11, 25)}, batch.row(0));
                assertArrayEquals(new Object[]{1, null}, batch.row(1));
                assertNull(scan.nextBatch());
            }
        }
    }

    /** A source that delivers one batch. */
    private static RecordSource sourceOf(RecordBatch batch) {
        return new RecordSource() {
            private boolean delivered;

            @Override
            public TableSchema schema() {
                return batch.schema();
            }

            @Override
            public RecordBatch nextBatch() {
                if (delivered) {
                    return null;
                }
                delivered = true;
                return batch;
            }

            @Override
            public void close() {
            }
        };
    }
}
