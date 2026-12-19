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
package dev.mars.jtable.io.files.jdbc;

import dev.mars.jtable.core.table.TableCore;
import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class JdbcIntegrityTest {
    @Test
    void writesAreAtomicAndRespectCallerTransactions() throws SQLException {
        String url = "jdbc:h2:mem:integrity";
        var db = new DbConnection(url, "", "");
        var table = new TableCore();
        table.setColumns(new LinkedHashMap<>(Map.of("id", "int")));
        table.addRow(Map.of("id", "1"));
        table.addRow(Map.of("id", "1"));
        var adapter = new JDBCTableAdapter(table);
        var config = new MappingConfiguration().setSourceLocation(url).setOption("tableName", "dest")
                .addColumnMapping(new ColumnMapping("id", "id", "int"));
        assertTrue(db.connect());
        try (var c = (Connection) db.getRawConnection(); var st = c.createStatement()) {
            st.execute("CREATE TABLE dest(id INTEGER PRIMARY KEY)");
            assertThrows(IllegalStateException.class, () -> new JDBCWriter().writeData(adapter, db, Map.of("tableName", "dest")));
            assertThrows(SQLException.class, () -> new JDBCMappingWriter().writeToDatabase(table, config));
            assertTrue(c.getAutoCommit());
            assertEquals(0, count(c));
            c.setAutoCommit(false);
            st.execute("INSERT INTO dest VALUES (9)");
            assertThrows(SQLException.class, () -> new JDBCMappingWriter().writeToDatabase(table, config, db));
            assertEquals(1, count(c));
            table.setValue(1, "id", 2);
            new JDBCWriter().writeData(adapter, db, Map.of("tableName", "dest"));
            assertEquals(3, count(c));
            assertFalse(c.getAutoCommit());
            c.rollback();
            assertEquals(0, count(c));
            var invalid = new MappingConfiguration().setSourceLocation(url).setOption("createTable", true)
                    .setOption("tableName", "missing").addColumnMapping(new ColumnMapping("absent", "id", "int"));
            assertThrows(IllegalArgumentException.class, () -> new JDBCMappingWriter().writeToDatabase(table, invalid));
            assertThrows(SQLException.class, () -> st.execute("SELECT * FROM missing"));
        }
    }

    private static int count(Connection c) throws SQLException {
        try (var st = c.createStatement(); var rs = st.executeQuery("SELECT COUNT(*) FROM dest")) {
            assertTrue(rs.next());
            return rs.getInt(1);
        }
    }

    @Test
    void urlAdaptersKeepAliasesNullsTextAndNamedParameters() throws SQLException {
        String url = "jdbc:h2:mem:aliases";
        try (var c = DriverManager.getConnection(url); var st = c.createStatement()) {
            st.execute("CREATE TABLE dest(id INTEGER, id2 INTEGER, txt VARCHAR, other VARCHAR)");
            var source = new JDBCTableAdapter(url, "SELECT a.id AS id, b.id AS id2, 'TRUE' AS txt, "
                    + "CAST(NULL AS VARCHAR) AS other FROM (VALUES (1)) a(id) CROSS JOIN (VALUES (2)) b(id)", "", "", true);
            var t = source.readTable();
            assertEquals(1, t.getValueObject(0, "ID"));
            assertEquals(2, t.getValueObject(0, "ID2"));
            assertEquals("TRUE", t.getValueAt(0, "TXT"));
            assertNull(t.getValueAt(0, "OTHER"));
            var writer = new JDBCWriter();
            writer.writeToDatabase(source, "dest", false);
            t.setValue(0, "TXT", "O'Brien :ID");
            writer.executeBatch(source, "INSERT INTO dest VALUES (:ID, :ID2, :TXT, ':ID')");
            assertEquals(2, count(c));
            var rows = new JDBCTableAdapter(url, "SELECT * FROM dest WHERE other IS NOT NULL", "", "", true).readTable();
            assertEquals("O'Brien :ID", rows.getValueAt(0, "TXT"));
            assertEquals(":ID", rows.getValueAt(0, "OTHER"));
            assertThrows(IllegalArgumentException.class, () ->
                    new JDBCTableAdapter(url, "SELECT 1 AS x, 2 AS x", "", "", true).readTable());
            assertThrows(IllegalStateException.class, () -> new JDBCTableAdapter(url, "missing", "", "").readTable());
        }
    }

    @Test
    void mappingsPreserveNullEmptyAndEditedNumbersAndRejectInvalidIndices() throws SQLException {
        String url = "jdbc:h2:mem:mapping";
        var config = new MappingConfiguration().setSourceLocation(url).setOption("tableName", "dest")
                .setOption("createTable", true)
                .addColumnMapping(new ColumnMapping("text", "txt", "string"))
                .addColumnMapping(new ColumnMapping("amount", "amount", "double"));
        var table = new TableCore();
        table.setColumns(new LinkedHashMap<>(Map.of("text", "string", "amount", "double")));
        table.addRow(Map.of("text", "", "amount", "1.230"));
        table.addRow(Map.of("text", "unused", "amount", "2.30"));
        table.setValue(1, "text", null);
        table.getRow(0).setValue("amount", 4.5);
        try (var c = DriverManager.getConnection(url); var st = c.createStatement()) {
            var writer = new JDBCMappingWriter();
            writer.writeToDatabase(table, config);
            try (var result = st.executeQuery("SELECT * FROM dest ORDER BY amount")) {
                assertTrue(result.next());
                assertNull(result.getString(1));
                assertTrue(result.next());
                assertEquals("", result.getString(1));
                assertEquals(4.5, result.getDouble(2));
            }
            config.addColumnMapping(new ColumnMapping(2, "absent", "string"));
            assertThrows(IllegalArgumentException.class, () -> writer.writeToDatabase(table, config));
            assertEquals(2, count(c));
        }
    }
}
