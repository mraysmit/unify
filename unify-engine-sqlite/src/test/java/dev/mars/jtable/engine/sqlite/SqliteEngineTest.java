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
package dev.mars.jtable.engine.sqlite;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.core.schema.RecordBatch;
import dev.mars.jtable.core.schema.TableSchema;
import dev.mars.jtable.io.common.engine.DatasetHandle;
import dev.mars.jtable.io.common.stream.RecordSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.io.IOException;
import java.util.List;
import java.util.concurrent.*;

import static dev.mars.jtable.core.schema.ColumnDefinition.required;
import static org.junit.jupiter.api.Assertions.*;

/** The SQLite engine requirements of stage 2c: minimum version, memory cap, packaging. */
class SqliteEngineTest {

    private static final TableSchema SCHEMA =
            TableSchema.of(required("id", LogicalType.INT32), required("text", LogicalType.STRING));

    /** A source of {@code count} records with ids 1..count, delivered in batches of 1,024. */
    private static RecordSource rows(int count, int textLength) {
        String text = "x".repeat(textLength);
        return new RecordSource() {
            private int next = 1;

            @Override
            public TableSchema schema() {
                return SCHEMA;
            }

            @Override
            public RecordBatch nextBatch() {
                if (next > count) {
                    return null;
                }
                RecordBatch.Builder builder = RecordBatch.builder(SCHEMA, 1024);
                while (next <= count && builder.rowCount() < 1024) {
                    builder.add(next++, text);
                }
                return builder.build();
            }

            @Override
            public void close() {
            }
        };
    }

    @ParameterizedTest
    @CsvSource({"3.39.0,true", "3.39,true", "3.42.0,true", "3.100.0,true", "4.0.0,true",
            "3.38.5,false", "3.37.2,false", "2.99.99,false"})
    void versionsCompareByNumericParts(String version, boolean supported) {
        assertEquals(supported, SqliteEngine.isSupported(version));
    }

    /** The query has no end, so the work can only finish because it was interrupted. */
    @Test
    @Timeout(60)
    void cancellationInterruptsARunningQueryAndLeavesTheEngineUsable() throws Exception {
        TableSchema schema = TableSchema.of(List.of(required("n", LogicalType.INT32)));
        try (SqliteEngine engine = SqliteEngine.inMemory();
             ExecutorService pool = Executors.newSingleThreadExecutor()) {
            Future<DatasetHandle> work = pool.submit(() -> engine.materialize("endless", schema,
                    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT COUNT(*) AS c1,1 AS o FROM n", List.of(), 1));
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
    void anUnparseableVersionIsAnError() {
        assertThrows(IllegalArgumentException.class, () -> SqliteEngine.isSupported("3.x"));
        assertThrows(IllegalArgumentException.class, () -> SqliteEngine.isSupported(null));
    }

    /** Release verification: the bundled SQLite meets the minimum. */
    @Test
    void theBundledLibraryMeetsTheMinimumVersion() throws IOException {
        try (SqliteEngine engine = SqliteEngine.inMemory()) {
            assertTrue(SqliteEngine.isSupported(engine.version()),
                    "bundled SQLite " + engine.version() + " is older than " + SqliteEngine.MINIMUM_VERSION);
        }
    }

    @Test
    void cappedEnginesKeepTemporaryWorkOffDisk() throws IOException {
        var schema = TableSchema.of(required("temp_store", LogicalType.INT32));
        try (var engine = SqliteEngine.inMemory(64L * 1024 * 1024);
             var setting = engine.query("PRAGMA temp_store", schema, 1)) {
            assertEquals(2, setting.nextBatch().value(0, 0), "SQLite temp_store must be MEMORY");
        }
    }

    @Test
    void inMemoryEnginesAreCappedByDefault() throws IOException {
        try (SqliteEngine engine = SqliteEngine.inMemory()) {
            assertEquals(SqliteEngine.DEFAULT_MEMORY_CAP, engine.memoryCap());
        }
        assertThrows(IllegalArgumentException.class, () -> SqliteEngine.inMemory(0));
    }

    @Test
    void aLoadThatReachesTheCapFailsClearlyAndLeavesTheEngineUsable() throws IOException {
        try (SqliteEngine engine = SqliteEngine.inMemory(1024 * 1024)) {
            // About 4 MB of text against a 1 MiB cap.
            IOException e = assertThrows(IOException.class,
                    () -> engine.load("big", rows(20_000, 200)));
            assertTrue(e.getMessage().contains("memory cap"), e.getMessage());

            // The failed load was rolled back; a small dataset still fits.
            DatasetHandle small = engine.load("small", rows(10, 10));
            assertEquals(10, small.rowCount());
            try (RecordSource scan = engine.scan(small, 100)) {
                RecordBatch batch = scan.nextBatch();
                assertEquals(10, batch.rowCount());
                assertEquals(1, batch.value(0, 0));
            }
        }
    }

    /** Packaging evidence: this module ships SQLite without the DuckDB driver. */
    @Test
    void theDuckDbDriverIsNotOnTheClassPath() {
        assertThrows(ClassNotFoundException.class, () -> Class.forName("org.duckdb.DuckDBDriver"));
    }
}
