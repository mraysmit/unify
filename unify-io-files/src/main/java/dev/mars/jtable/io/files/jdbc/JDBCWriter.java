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

import dev.mars.jtable.io.common.adapter.ITableAdapter;
import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.datasource.IDataSource;
import dev.mars.jtable.io.common.datasource.IDataSourceConnection;
import dev.mars.jtable.io.common.datasource.IJDBCDataSource;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Implementation of the IJDBCWriter interface for writing data to databases via JDBC.
 */
public class JDBCWriter implements IJDBCWriter {

    /**
     * Writes data from a JDBCTableAdapter to a database table.
     * This is a convenience method that uses the adapter's connection information.
     *
     * @param adapter the JDBCTableAdapter to write from
     * @param tableName the name of the table to write to
     * @param createTable whether to create the table if it doesn't exist
     * @throws IllegalArgumentException if the adapter's connection information is incomplete
     */
    public void writeToDatabase(JDBCTableAdapter adapter, String tableName, boolean createTable) {
        if (adapter.getConnectionString() == null) {
            throw new IllegalArgumentException("JDBCTableAdapter must have a connection string");
        }

        // Create a JDBC connection
        DbConnection db = new DbConnection(
                adapter.getConnectionString(),
                adapter.getUsername() != null ? adapter.getUsername() : "",
                adapter.getPassword() != null ? adapter.getPassword() : "");

        // Create options map
        Map<String, Object> options = new HashMap<>();
        options.put("tableName", tableName);
        options.put("createTable", createTable);

        writeData(adapter, db, options);
    }

    /**
     * Executes a batch of SQL statements using data from a JDBCTableAdapter.
     * This is a convenience method that uses the adapter's connection information.
     *
     * @param adapter the JDBCTableAdapter to get data from
     * @param sqlTemplate the SQL template to use for each row
     * @throws IllegalArgumentException if the adapter's connection information is incomplete
     */
    public void executeBatch(JDBCTableAdapter adapter, String sqlTemplate) {
        if (adapter.getConnectionString() == null) {
            throw new IllegalArgumentException("JDBCTableAdapter must have a connection string");
        }

        // Create a JDBC connection
        DbConnection db = new DbConnection(
                adapter.getConnectionString(),
                adapter.getUsername() != null ? adapter.getUsername() : "",
                adapter.getPassword() != null ? adapter.getPassword() : "");

        // Create options map
        Map<String, Object> options = new HashMap<>();
        options.put("sqlTemplate", sqlTemplate);

        writeData(adapter, db, options);
    }

    @Override
    public void writeData(IDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        // Check if dataSource is a JDBC data source
        if (dataSource instanceof IJDBCDataSource) {
            writeData((IJDBCDataSource) dataSource, connection, options);
        } else {
            throw new IllegalArgumentException("Data source must implement IJDBCDataSource");
        }
    }

    /**
     * Writes data from a data source to a destination using the provided connection.
     * This method is part of the IDataWriter interface.
     *
     * @param dataSource the data source to write from
     * @param connection the connection to the destination
     * @param options additional options for writing (implementation-specific)
     */
    @Override
    public void writeData(IJDBCDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        // Ensure we have a JDBC connection
        if (!(connection instanceof DbConnection)) {
            throw new IllegalArgumentException("Connection must be a JDBCConnection");
        }
        DbConnection db = (DbConnection) connection;
        Map<String, Object> settings = options == null ? Map.of() : options;
        String table = (String) settings.get("tableName");
        String template = (String) settings.get("sqlTemplate");
        if (dataSource instanceof JDBCTableAdapter adapter) {
            if (adapter.getConnectionString() != null && !adapter.getConnectionString().equals(db.getConnectionString())) {
                throw new IllegalArgumentException("Adapter and connection specify different destinations");
            }
            if (table == null) table = adapter.getTableName();
        }
        if (template == null && (table == null || table.isBlank())) {
            throw new IllegalArgumentException("Either 'tableName' or 'sqlTemplate' must be specified in options");
        }
        if (!db.isConnected() && (settings.containsKey("username") || settings.containsKey("password"))) {
            db = new DbConnection(db.getConnectionString(), (String) settings.getOrDefault("username", db.getUsername()),
                    (String) settings.getOrDefault("password", db.getPassword()));
        }
        List<String> columns = new ArrayList<>();
        for (int i = 0; i < dataSource.getColumnCount(); i++) columns.add(dataSource.getColumnName(i));
        if (columns.isEmpty()) throw new IllegalArgumentException("No columns to write");

        boolean create = template == null && Boolean.TRUE.equals(settings.get("createTable"));
        String destination = table;
        List<String> parameters = new ArrayList<>();
        String sql;
        if (template == null) {
            sql = JdbcTransactions.insert(destination, columns);
            parameters.addAll(columns);
        } else {
            sql = bindTemplate(template, columns, parameters);
        }
        try {
            JdbcTransactions.Work ddl = create ? c -> createTable(c, destination, dataSource) : null;
            JdbcTransactions.write(db, ddl, jdbc -> {
                try (PreparedStatement statement = jdbc.prepareStatement(sql)) {
                    for (int row = 0; row < dataSource.getRowCount(); row++) {
                        for (int i = 0; i < parameters.size(); i++) {
                            statement.setString(i + 1, dataSource.getValueAt(row, parameters.get(i)));
                        }
                        statement.executeUpdate();
                    }
                }
            });
        } catch (SQLException failure) {
            throw new IllegalStateException("JDBC write failed", failure);
        }
    }

    // Skip quoted text, comments and SQL casts. Bind repeated parameters in occurrence order.
    private static final Pattern TOKEN = Pattern.compile(
            "'(?:''|[^'])*'|\"(?:\"\"|[^\"])*\"|--[^\\r\\n]*|/\\*[\\s\\S]*?\\*/|::|:([\\p{L}_][\\p{L}\\d_]*)");

    private static String bindTemplate(String template, List<String> columns, List<String> parameters) {
        var matcher = TOKEN.matcher(template);
        StringBuilder sql = new StringBuilder();
        while (matcher.find()) {
            String name = matcher.group(1);
            if (name == null) continue;
            if (!columns.contains(name)) throw new IllegalArgumentException("Unknown parameter " + name);
            parameters.add(name);
            matcher.appendReplacement(sql, "?");
        }
        return matcher.appendTail(sql).toString();
    }

    private void createTable(Connection connection, String tableName, IJDBCDataSource dataSource) throws SQLException {
        StringBuilder createSql = new StringBuilder("CREATE TABLE IF NOT EXISTS " + tableName + " (");

        for (int i = 0; i < dataSource.getColumnCount(); i++) {
            String columnName = dataSource.getColumnName(i);
            String columnType = "VARCHAR(255)";
            if (dataSource instanceof ITableAdapter adapter) {
                Class<?> type = adapter.getTable().getColumn(columnName).getType();
                if (type == Integer.class) columnType = "INTEGER";
                else if (type == Double.class) columnType = "DOUBLE";
                else if (type == Boolean.class) columnType = "BOOLEAN";
            } else if (dataSource.getRowCount() > 0) {
                columnType = mapTableTypeToSqlType(dataSource.inferType(dataSource.getValueAt(0, columnName)));
            }
            createSql.append(columnName).append(" ").append(columnType);

            if (i < dataSource.getColumnCount() - 1) {
                createSql.append(", ");
            }
        }
        createSql.append(")");

        try (Statement statement = connection.createStatement()) {
            statement.executeUpdate(createSql.toString());
        }
    }

    /**
     * Maps Table types to SQL types.
     *
     * @param tableType the Table type
     * @return the corresponding SQL type
     */
    private String mapTableTypeToSqlType(String tableType) {
        switch (tableType) {
            case "int":
                return "INTEGER";
            case "double":
                return "DOUBLE";
            case "boolean":
                return "BOOLEAN";
            case "string":
            default:
                return "VARCHAR(255)";
        }
    }

}
