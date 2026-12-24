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
package dev.mars.jtable.integration;

import dev.mars.jtable.core.table.TableCore;
import dev.mars.jtable.integration.csv.CSVProcessor;
import dev.mars.jtable.integration.db.PostgreSQLProcessor;
import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CSVToPostgreSQLDemoTest {
    private static MappingConfiguration mapping(String location) {
        return new MappingConfiguration().setSourceLocation(location).setColumnMappings(List.of(
                new ColumnMapping("id", "id", "int"),
                new ColumnMapping("name", "name", "string"),
                new ColumnMapping("email", "email", "string"),
                new ColumnMapping("age", "age", "int"),
                new ColumnMapping("salary", "salary", "double")));
    }

    @Test
    void csvRoundTripAndRollback(@TempDir Path dir) throws Exception {
        Path csv = Files.writeString(dir.resolve("people.csv"), """
                id,name,email,age,salary
                1,John Doe,john.doe@example.com,30,50000.25
                2,Jane Smith,jane.smith@example.com,25,45000.00
                3,Bob Johnson,bob.johnson@example.com,35,60000.00
                4,Alice Brown,alice.brown@example.com,28,52000.00
                5,Charlie O'Neil,charlie.oneil@example.com,32,55000.75
                """);
        var input = new TableCore("people");
        var source = mapping(csv.toString()).setOption("hasHeaderRow", true);
        assertEquals(5, new CSVProcessor().readFromCSV(input, csv.toString(), source));

        try (var postgres = new PostgreSQLContainer("postgres:18.6-alpine")) {
            postgres.start();
            var db = new DbConnection(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
            assertTrue(db.connect());
            try {
                assertEquals(18, ((Connection) db.getRawConnection()).getMetaData().getDatabaseMajorVersion());
                var processor = new PostgreSQLProcessor();
                var destination = mapping(postgres.getJdbcUrl()).setOption("tableName", "people")
                        .setOption("createTable", true);
                processor.writeToPostgreSQLDatabase(input, db, destination);
                assertTrue(processor.tableExists(db, "people"));

                var query = mapping(postgres.getJdbcUrl()).setOption("query", "SELECT * FROM people ORDER BY id");
                var output = new TableCore();
                processor.readFromPostgreSQLDatabase(output, db, query);
                assertSameData(input, output);

                destination.setOption("createTable", false);
                // A new key followed by a duplicate must leave no partial append.
                input.setValue(0, "id", 6);
                SQLException failure = assertThrows(SQLException.class,
                        () -> processor.writeToPostgreSQLDatabase(input, db, destination));
                assertEquals("23505", failure.getSQLState());
                assertOnlyOriginalRowsCommitted(db);

                // A caller-owned transaction must see its own append without publishing it.
                for (int row = 0; row < input.getRowCount(); row++) {
                    input.setValue(row, "id", row + 6);
                }
                var session = (Connection) db.getRawConnection();
                session.setAutoCommit(false);
                try {
                    processor.writeToPostgreSQLDatabase(input, db, destination);
                    assertFalse(session.getAutoCommit());
                    var pending = new TableCore();
                    processor.readFromPostgreSQLDatabase(pending, db, query);
                    assertEquals(10, pending.getRowCount());
                    assertOnlyOriginalRowsCommitted(db);
                } finally {
                    session.rollback();
                }
                assertOnlyOriginalRowsCommitted(db);
            } finally {
                db.disconnect();
            }
        }
    }

    private static void assertSameData(TableCore input, TableCore output) {
        assertEquals(5, output.getRowCount());
        assertEquals(5, output.getColumnCount());
        for (int row = 0; row < input.getRowCount(); row++) {
            for (int col = 0; col < input.getColumnCount(); col++) {
                String name = input.getColumnName(col);
                assertEquals(input.getValueObject(row, name), output.getValueObject(row, name),
                        "row " + row + ", column " + name);
            }
        }
    }

    private static void assertOnlyOriginalRowsCommitted(DbConnection db) throws SQLException {
        try (Connection observer = db.getConnection();
             var statement = observer.createStatement();
             var rows = statement.executeQuery("SELECT count(*), max(id) FROM people")) {
            assertTrue(rows.next());
            assertEquals(5, rows.getInt(1));
            assertEquals(5, rows.getInt(2));
        }
    }
}
