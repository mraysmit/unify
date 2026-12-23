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

import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.datasource.IDataSource;
import dev.mars.jtable.io.common.datasource.IDataSourceConnection;
import dev.mars.jtable.io.common.datasource.IJDBCDataSource;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Implementation of the IJDBCReader interface for reading data from databases via JDBC.
 */
public class JDBCReader implements IJDBCReader {
    /**
     * Reads data from a source into a data source using the provided connection.
     *
     * @param dataSource the data source to read into
     * @param connection the connection to the data source
     * @param options additional options for reading (implementation-specific)
     */
    @Override
    public void readData(IDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        // Convert the generic dataSource to a JDBC-specific dataSource
        IJDBCDataSource jdbcDataSource;
        if (dataSource instanceof IJDBCDataSource) {
            jdbcDataSource = (IJDBCDataSource) dataSource;
        } else {
            throw new IllegalArgumentException("Data source must implement IJDBCDataSource");
        }

        // Call the JDBC-specific method
        readData(jdbcDataSource, connection, options);
    }

    @Override
    public void readData(IJDBCDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        // Ensure we have a JDBC connection
        if (!(connection instanceof DbConnection db)) {
            throw new IllegalArgumentException("Connection must be a JDBCConnection");
        }

        // Extract options
        String tableName = options != null && options.containsKey("tableName") ? (String) options.get("tableName") : null;
        String query = options != null && options.containsKey("query") ? (String) options.get("query") : null;

        // Call the appropriate JDBC-specific method
        if (query != null) {
            readFromQuery(dataSource, db, query);
        } else if (tableName != null) {
            readFromDatabase(dataSource, db, tableName);
        } else {
            throw new IllegalArgumentException("Either 'tableName' or 'query' must be specified in options");
        }
    }

    /**
     * Reads data from a database table into a data source.
     *
     * @param dataSource the data source to read into
     * @param connection the JDBC connection
     * @param tableName the name of the table to read from
     */
    public void readFromDatabase(IJDBCDataSource dataSource, DbConnection connection, String tableName) {
        String query = "SELECT * FROM " + tableName;
        readFromQuery(dataSource, connection, query);
    }

    /**
     * Reads data from a SQL query into a data source.
     *
     * @param dataSource the data source to read into
     * @param connection the JDBC connection
     * @param query the SQL query to execute
     */
    public void readFromQuery(IJDBCDataSource dataSource, DbConnection connection, String query) {
        try {
            readQuery(dataSource, connection, query);
        } catch (SQLException failure) {
            throw new IllegalStateException("JDBC read failed", failure);
        }
    }

    public void readQuery(IJDBCDataSource dataSource, DbConnection connection, String query) throws SQLException {
        if (!connection.isConnected() && !connection.connect()) {
            throw new SQLException("Could not open JDBC connection");
        }
        Connection jdbcConnection = (Connection) connection.getRawConnection();
        try (Statement statement = jdbcConnection.createStatement();
             ResultSet resultSet = statement.executeQuery(query)) {
            ResultSetMetaData metaData = resultSet.getMetaData();
            LinkedHashMap<String, String> columns = new LinkedHashMap<>();
            for (int i = 1; i <= metaData.getColumnCount(); i++) {
                String label = metaData.getColumnLabel(i);
                if (columns.putIfAbsent(label, mapSqlTypeToTableType(metaData.getColumnType(i))) != null) {
                    throw new IllegalArgumentException("Duplicate column label " + label + ", use distinct aliases");
                }
            }
            dataSource.setColumns(columns);
            while (resultSet.next()) {
                Map<String, String> row = new HashMap<>();
                int index = 1;
                for (var column : columns.entrySet()) {
                    String value = resultSet.getString(index);
                    if (value != null && column.getValue().equals("boolean")) {
                        value = Boolean.toString(resultSet.getBoolean(index));
                    }
                    row.put(column.getKey(), value);
                    index++;
                }
                dataSource.addRow(row);
            }
        }
    }

    private String mapSqlTypeToTableType(int sqlType) {
        return switch (sqlType) {
            case Types.TINYINT, Types.SMALLINT, Types.INTEGER -> "int";
            case Types.REAL, Types.FLOAT, Types.DOUBLE -> "double";
            case Types.BOOLEAN -> "boolean";
            // Keep driver text for large integers, exact decimals and temporal formats.
            default -> "string";
        };
    }
}
