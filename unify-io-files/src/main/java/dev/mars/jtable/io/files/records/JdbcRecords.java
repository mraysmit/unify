package dev.mars.jtable.io.files.records;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.*;
import java.io.*;
import java.sql.*;
import java.util.*;
import java.util.stream.Collectors;

/** Owns each supplied connection. Only deployment-owned queries and existing tables are accepted. */
public final class JdbcRecords {
    private JdbcRecords() {}
    private static String quoted(String name) { return "\"" + name.replace("\"", "\"\"") + "\""; }

    public static void validateQuery(String query, int arguments) {
        if (query == null || !query.matches("(?is)\\s*SELECT\\s+.+") || query.contains(";")
                || query.contains("--") || query.contains("/*")) throw new IllegalArgumentException("Expected one SELECT");
        int count = 0;
        char quote = 0;
        for (int i = 0; i < query.length(); i++) {
            var c = query.charAt(i);
            if (quote != 0) {
                if (c == quote) quote = 0;
            } else if (c == '\'' || c == '"') quote = c;
            else if (c == '?') count++;
        }
        if (quote != 0 || count != arguments) throw new IllegalArgumentException("Incorrect parameter count");
    }

    public static RecordSource read(Connection db, Connector c, TableSchema schema, String query, List<?> arguments)
            throws IOException {
        try {
            validateQuery(query, arguments.size());
            var statement = db.prepareStatement(query);
            statement.setFetchSize(128);
            statement.setQueryTimeout(30);
            for (int i = 0; i < arguments.size(); i++) statement.setObject(i + 1, arguments.get(i));
            var results = statement.executeQuery();
            var meta = results.getMetaData();
            var labels = new HashSet<String>();
            if (meta.getColumnCount() != schema.size()) throw new IOException("JDBC width mismatch");
            for (int i = 1; i <= schema.size(); i++) {
                String label = meta.getColumnLabel(i);
                if (!labels.add(label) || !label.equals(schema.column(i - 1).name())) throw new IOException("JDBC label mismatch");
            }
            return new DocumentRecords.Selected(c, schema, 128) {
                @Override Object[] next(boolean include) throws SQLException {
                    if (!results.next()) return null;
                    Object[] row = new Object[schema.size()];
                    if (include) for (int i = 0; i < row.length; i++) {
                        var value = results.getString(i + 1);
                        row[i] = value;
                    }
                    return row;
                }
                public void close() throws IOException {
                    try (db; statement; results) {}
                    catch (SQLException e) { throw new IOException("Closing reader failed", e); }
                }
            };
        } catch (Exception e) {
            try { db.close(); } catch (SQLException ignored) {}
            throw new IOException("Opening JDBC reader failed", e);
        }
    }

    private static boolean compatible(LogicalType type, int sql) {
        return switch (type) {
            case STRING -> Set.of(Types.VARCHAR, Types.CHAR, Types.NVARCHAR, Types.LONGVARCHAR, Types.CLOB).contains(sql);
            case INT32 -> sql == Types.INTEGER || sql == Types.BIGINT;
            case DOUBLE -> Set.of(Types.REAL,Types.DOUBLE,Types.FLOAT,Types.NUMERIC,Types.DECIMAL).contains(sql);
            case BOOLEAN -> sql == Types.BOOLEAN || sql == Types.BIT || sql == Types.INTEGER;
            case DATE -> sql == Types.DATE || sql == Types.VARCHAR;
            case TIME -> sql == Types.TIME || sql == Types.VARCHAR;
            case LOCAL_DATETIME -> sql == Types.TIMESTAMP || sql == Types.VARCHAR;
        };
    }

    public static RecordSink append(Connection db, String table, TableSchema schema) throws IOException {
        try {
            var metadata = db.getMetaData();
            if (!metadata.supportsTransactions() || !db.getAutoCommit()) throw new IOException("Expected a fresh transactional connection");
            var columns = new HashSet<String>();
            try (var fields = metadata.getColumns(null, db.getSchema(), table, null)) {
                while (fields.next()) {
                    if (!table.equals(fields.getString("TABLE_NAME"))) continue;
                    String name = fields.getString("COLUMN_NAME");
                    boolean generated = "YES".equals(fields.getString("IS_GENERATEDCOLUMN"))
                            || "YES".equals(fields.getString("IS_AUTOINCREMENT"));
                    int index = schema.indexOf(name);
                    if (index < 0) {
                        if (!generated && fields.getInt("NULLABLE") == DatabaseMetaData.columnNoNulls
                                && fields.getString("COLUMN_DEF") == null) throw new IOException("Required column omitted");
                    } else if (generated || !columns.add(name) || !compatible(schema.column(index).type(), fields.getInt("DATA_TYPE"))) {
                        throw new IOException("Incompatible JDBC column");
                    }
                }
            }
            if (columns.size() != schema.size()) throw new IOException("Missing JDBC columns");
            String names = schema.columns().stream().map(f -> quoted(f.name())).collect(Collectors.joining(","));
            String args = String.join(",", Collections.nCopies(schema.size(), "?"));
            db.setAutoCommit(false);
            var insert = db.prepareStatement("INSERT INTO " + quoted(table) + "(" + names + ") VALUES(" + args + ")");
            return new RecordSink() {
                private boolean attempted, closed;
                public void write(RecordBatch batch) throws IOException {
                    if (attempted || closed || !schema.equals(batch.schema())) throw new IOException("Invalid JDBC batch");
                    try {
                        for (int i = 0; i < batch.rowCount(); i++) {
                            for (int j = 0; j < schema.size(); j++) {
                                Object cell = batch.value(i,j);
                                insert.setObject(j + 1, cell instanceof java.time.temporal.Temporal ? ValueNormalizer.toText(cell) : cell);
                            }
                            insert.addBatch();
                        }
                        insert.executeBatch();
                        insert.clearBatch();
                    } catch (SQLException e) { throw new IOException("JDBC append failed", e); }
                }
                public void complete() throws IOException {
                    if (attempted || closed) throw new IOException("Already closed");
                    attempted = true;
                    try { db.commit(); }
                    catch (SQLException e) { throw new IOException("Commit unconfirmed", e); }
                }
                public void close() throws IOException {
                    if (closed) return;
                    closed = true;
                    try (db; insert) {
                        if (!attempted) try { db.rollback(); }
                        catch (SQLException e) { throw new RecordSink.UncertainRollback(e); }
                    } catch (SQLException e) { throw new IOException("Closing JDBC writer failed", e); }
                }
            };
        } catch (Exception failure) {
            try { db.close(); } catch (SQLException ignored) {}
            throw new IOException("Invalid JDBC destination", failure);
        }
    }
}
