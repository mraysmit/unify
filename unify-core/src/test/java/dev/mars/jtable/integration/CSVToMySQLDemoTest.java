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
import dev.mars.jtable.integration.db.DbConnectionManager;
import dev.mars.jtable.integration.db.MySQLProcessor;
import dev.mars.jtable.integration.utils.DatabaseProperties;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.SQLException;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/** Opt in with -Dtest.mysql.enabled=true against a disposable database. */
@EnabledIfSystemProperty(named = "test.mysql.enabled", matches = "true")
class CSVToMySQLDemoTest {
    private static MappingConfiguration mapping(String location) {
        return new MappingConfiguration().setSourceLocation(location).setColumnMappings(List.of(
                new ColumnMapping("id", "id", "int"),
                new ColumnMapping("name", "name", "string"),
                new ColumnMapping("email", "email", "string"),
                new ColumnMapping("age", "age", "int"),
                new ColumnMapping("salary", "salary", "double")));
    }

    @Test
    void testCSVToMySQLIntegration(@TempDir Path dir) throws Exception {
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

        var manager = new DbConnectionManager();
        String url = System.getenv("UNIFY_IT_MYSQL_URL");
        var db = url == null ? manager.createMySQLConnection(new DatabaseProperties())
                : manager.createConnection(url, Objects.requireNonNull(System.getenv("UNIFY_IT_MYSQL_USER")),
                        Objects.requireNonNull(System.getenv("UNIFY_IT_MYSQL_PASSWORD")));
        var processor = new MySQLProcessor();
        String table = "test_employees_" + UUID.randomUUID().toString().replace("-", "");
        assertTrue(db.connect(), "Could not open the MySQL test connection");
        try {
            var destination = mapping(db.getConnectionString()).setOption("tableName", table)
                    .setOption("createTable", true);
            processor.writeToMySQLDatabase(input, db, destination);
            assertTrue(processor.tableExists(db, table));

            var query = mapping(db.getConnectionString()).setOption("query", "SELECT * FROM " + table + " ORDER BY id");
            var output = new TableCore();
            processor.readFromMySQLDatabase(output, db, query);
            assertEquals(5, output.getRowCount());
            assertEquals(5, output.getColumnCount());
            for (int row = 0; row < input.getRowCount(); row++) {
                for (int col = 0; col < input.getColumnCount(); col++) {
                    String name = input.getColumnName(col);
                    assertEquals(input.getValueObject(row, name), output.getValueObject(row, name),
                            "row " + row + ", column " + name);
                }
            }

            // The second insert has a duplicate key. The first must not be visible to another session.
            destination.setOption("createTable", false);
            input.setValue(0, "id", 6);
            SQLException duplicate = assertThrows(SQLException.class,
                    () -> processor.writeToMySQLDatabase(input, db, destination));
            assertEquals(1062, duplicate.getErrorCode());
            try (var observer = db.getConnection(); var statement = observer.createStatement();
                 var rows = statement.executeQuery("SELECT count(*), max(id) FROM " + table)) {
                assertTrue(rows.next());
                assertEquals(5, rows.getInt(1));
                assertEquals(5, rows.getInt(2));
            }
        } finally {
            try {
                processor.executeQuery(db, "DROP TABLE IF EXISTS " + table);
                assertFalse(processor.tableExists(db, table));
            } finally {
                db.disconnect();
            }
        }
        assertFalse(db.isConnected());
    }
}
