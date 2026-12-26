package dev.mars.jtable.io.files.records;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.*;
import java.io.*;
import java.sql.*;
import java.util.*;
import java.util.stream.Collectors;

/** Owns each supplied connection. The caller authorizes source SQL before opening the database. */
public final class JdbcRecords {
    private JdbcRecords() {}
    private static String quoted(String name) { return "\"" + name.replace("\"", "\"\"") + "\""; }

    /** Quote schema and table independently. Endpoint validation limits names to one or two parts. */
    public static String tableName(String table) {
        return Arrays.stream(table.split("\\.", -1)).map(JdbcRecords::quoted).collect(Collectors.joining("."));
    }

    private static String remoteValue(ResultSet rows, int index, LogicalType type, int sql) throws SQLException {
        if (type == LogicalType.BOOLEAN && (sql == Types.BOOLEAN || sql == Types.BIT)) {
            boolean value = rows.getBoolean(index);
            return rows.wasNull() ? null : Boolean.toString(value);
        }
        if (type == LogicalType.BOOLEAN && (sql == Types.NUMERIC || sql == Types.DECIMAL)) {
            String value = rows.getString(index);
            if ("1".equals(value)) return "true";
            if ("0".equals(value)) return "false";
            return value;
        }
        if (type == LogicalType.LOCAL_DATETIME && sql == Types.TIMESTAMP) {
            var value = rows.getTimestamp(index);
            return value == null ? null : value.toLocalDateTime().toString();
        }
        if (type == LogicalType.DATE && sql == Types.DATE) {
            var value = rows.getDate(index);
            return value == null ? null : value.toLocalDate().toString();
        }
        return rows.getString(index);
    }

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
            var sqlTypes = new int[schema.size()];
            var declared = schema;
            if (meta.getColumnCount() != schema.size()) throw new IOException("JDBC width mismatch");
            for (int i = 1; i <= schema.size(); i++) {
                String label = meta.getColumnLabel(i);
                sqlTypes[i - 1] = meta.getColumnType(i);
                if (!labels.add(label) || !label.equals(schema.column(i - 1).name())) throw new IOException("JDBC label mismatch");
            }
            return new DocumentRecords.Selected(c, schema, 128) {
                @Override Object[] next(boolean include) throws SQLException {
                    if (!results.next()) return null;
                    Object[] row = new Object[schema.size()];
                    if (include) for (int i = 0; i < row.length; i++) {
                        row[i] = c.remoteDatabase()
                                ? remoteValue(results, i + 1, declared.column(i).type(), sqlTypes[i])
                                : results.getString(i + 1);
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

    private static boolean compatible(LogicalType type, int sql, int scale) {
        boolean integral = (sql == Types.NUMERIC || sql == Types.DECIMAL) && scale == 0;
        return switch (type) {
            case STRING -> Set.of(Types.VARCHAR, Types.CHAR, Types.NVARCHAR, Types.LONGVARCHAR, Types.CLOB).contains(sql);
            case INT32 -> integral || sql == Types.INTEGER || sql == Types.BIGINT || sql == Types.SMALLINT;
            case DOUBLE -> Set.of(Types.REAL,Types.DOUBLE,Types.FLOAT,Types.NUMERIC,Types.DECIMAL).contains(sql);
            case BOOLEAN -> integral || sql == Types.BOOLEAN || sql == Types.BIT || sql == Types.INTEGER;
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
            int dot = table.indexOf('.');
            String owner = dot < 0 ? db.getSchema() : table.substring(0, dot);
            String target = table.substring(dot + 1);
            var types = new int[schema.size()];
            try (var fields = metadata.getColumns(db.getCatalog(), owner, target, null)) {
                while (fields.next()) {
                    if (!target.equals(fields.getString("TABLE_NAME"))
                            || owner != null && !owner.equals(fields.getString("TABLE_SCHEM"))) continue;
                    String name = fields.getString("COLUMN_NAME");
                    boolean generated = "YES".equals(fields.getString("IS_GENERATEDCOLUMN"))
                            || "YES".equals(fields.getString("IS_AUTOINCREMENT"));
                    int index = schema.indexOf(name);
                    if (index < 0) {
                        if (!generated && fields.getInt("NULLABLE") == DatabaseMetaData.columnNoNulls
                                && fields.getString("COLUMN_DEF") == null) throw new IOException("Required column omitted");
                    } else {
                        types[index] = fields.getInt("DATA_TYPE");
                        if (generated || !columns.add(name) || !compatible(schema.column(index).type(), types[index],
                                fields.getInt("DECIMAL_DIGITS"))) throw new IOException("Incompatible JDBC column");
                    }
                }
            }
            if (columns.size() != schema.size()) throw new IOException("Missing JDBC columns");
            String names = schema.columns().stream().map(f -> quoted(f.name())).collect(Collectors.joining(","));
            String args = String.join(",", Collections.nCopies(schema.size(), "?"));
            db.setAutoCommit(false);
            var insert = db.prepareStatement("INSERT INTO " + tableName(table) + "(" + names + ") VALUES(" + args + ")");
            return new RecordSink() {
                private boolean rollbackOnly, attempted, closed;
                public void write(RecordBatch batch) throws IOException {
                    if (attempted || closed || rollbackOnly) throw new IOException("JDBC writer cannot accept batches");
                    // A driver may execute part of a batch before throwing. Only a successful write clears the guard.
                    rollbackOnly = true;
                    if (!schema.equals(batch.schema())) throw new IOException("Invalid JDBC batch");
                    try {
                        for (int i = 0; i < batch.rowCount(); i++) {
                            for (int j = 0; j < schema.size(); j++) {
                                Object cell = batch.value(i,j);
                                if (cell == null) insert.setNull(j + 1, types[j]);
                                else if (cell instanceof Boolean flag && (types[j] == Types.NUMERIC || types[j] == Types.DECIMAL))
                                    insert.setInt(j + 1, flag ? 1 : 0);
                                else if (cell instanceof java.time.LocalDateTime stamp && types[j] == Types.TIMESTAMP)
                                    insert.setTimestamp(j + 1, Timestamp.valueOf(stamp));
                                else if (cell instanceof java.time.LocalDate day && types[j] == Types.DATE)
                                    insert.setDate(j + 1, java.sql.Date.valueOf(day));
                                else if (cell instanceof java.time.LocalTime && types[j] == Types.TIME) insert.setObject(j + 1, cell);
                                else insert.setObject(j + 1, cell instanceof java.time.temporal.Temporal ? ValueNormalizer.toText(cell) : cell);
                            }
                            insert.addBatch();
                        }
                        insert.executeBatch();
                        insert.clearBatch();
                        rollbackOnly = false;
                    } catch (SQLException e) { throw new IOException("JDBC append failed", e); }
                }
                public void complete() throws IOException {
                    if (attempted || closed) throw new IOException("Already closed");
                    if (rollbackOnly) throw new IOException("Cannot commit after a failed JDBC batch");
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
