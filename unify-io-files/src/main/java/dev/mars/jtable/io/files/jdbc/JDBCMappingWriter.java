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

import dev.mars.jtable.core.model.ITable;
import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;

/**
 * Writer for database tables using a mapping configuration.
 * This class writes data to a database table according to a mapping configuration.
 */
public class JDBCMappingWriter {
    private static final Logger logger = LoggerFactory.getLogger(JDBCMappingWriter.class);
    /**
     * Writes data from a table to a database according to a mapping configuration.
     *
     * @param table the table to write from
     * @param config the mapping configuration
     * @throws IllegalArgumentException if table or config is null, or if config has invalid settings
     * @throws SQLException if there is an error writing to the database
     */
    public void writeToDatabase(ITable table, MappingConfiguration config) throws SQLException {
        // Validate input parameters
        writeToDatabase(table, config, null);
    }

    public void writeToDatabase(ITable table, MappingConfiguration config, DbConnection supplied) throws SQLException {
        if (table == null) {
            String errorMsg = "Table cannot be null";
            logger.error(errorMsg);
            throw new IllegalArgumentException(errorMsg);
        }

        if (config == null) {
            String errorMsg = "Mapping configuration cannot be null";
            logger.error(errorMsg);
            throw new IllegalArgumentException(errorMsg);
        }

        String connectionString = config.getSourceLocation();
        if (connectionString == null || connectionString.trim().isEmpty()) {
            String errorMsg = "Source location (connection string) in mapping configuration cannot be null or empty";
            logger.error(errorMsg);
            throw new IllegalArgumentException(errorMsg);
        }

        // Validate column mappings
        List<ColumnMapping> columnMappings = config.getColumnMappings();
        if (columnMappings == null || columnMappings.isEmpty()) {
            String errorMsg = "Column mappings cannot be null or empty";
            logger.error(errorMsg);
            throw new IllegalArgumentException(errorMsg);
        }

        // Extract database options
        String tableName = (String) config.getOption("tableName", null);
        String username = (String) config.getOption("username", "");
        String password = (String) config.getOption("password", "");
        boolean createTable = (boolean) config.getOption("createTable", false);

        if (tableName == null || tableName.isBlank()) {
            String errorMsg = "'tableName' must be specified in options";
            logger.error(errorMsg);
            throw new IllegalArgumentException(errorMsg);
        }

        if (supplied != null && !connectionString.equals(supplied.getConnectionString())) {
            throw new IllegalArgumentException("Mapping and connection specify different destinations");
        }
        List<String> sources = new ArrayList<>();
        List<String> targets = new ArrayList<>();
        for (ColumnMapping mapping : columnMappings) {
            String name = mapping.getSourceColumnName();
            if (mapping.usesSourceColumnIndex()) {
                int index = mapping.getSourceColumnIndex();
                if (index < 0 || index >= table.getColumnCount()) {
                    throw new IllegalArgumentException("Invalid source column index " + index);
                }
                name = table.getColumnName(index);
            }
            if (name == null || table.getColumn(name) == null) {
                throw new IllegalArgumentException("Unknown source column " + name);
            }
            String target = mapping.getTargetColumnName();
            if (target == null || target.isBlank() || targets.contains(target)) {
                throw new IllegalArgumentException("Invalid or duplicate target column " + target);
            }
            sources.add(name);
            targets.add(target);
        }

        DbConnection db = supplied != null ? supplied : new DbConnection(connectionString, username, password);
        JdbcTransactions.Work create = createTable ? c -> createTable(c, tableName, columnMappings) : null;
        JdbcTransactions.write(db, create, connection -> {
            try (PreparedStatement statement = connection.prepareStatement(JdbcTransactions.insert(tableName, targets))) {
                for (int row = 0; row < table.getRowCount(); row++) {
                    for (int i = 0; i < sources.size(); i++) {
                        String value = table.getValueAt(row, sources.get(i));
                        String fallback = columnMappings.get(i).getDefaultValue();
                        if (fallback != null && (value == null || value.isEmpty())) value = fallback;
                        bindValue(statement, i + 1, value);
                    }
                    statement.executeUpdate();
                }
            }
        });
    }

    /**
     * Creates a table in the database based on the column mappings.
     *
     * @param connection the database connection
     * @param tableName the name of the table to create
     * @param columnMappings the column mappings
     * @throws SQLException if there is an error creating the table
     */
    private void createTable(Connection connection, String tableName, List<ColumnMapping> columnMappings) throws SQLException {
        StringBuilder createSql = new StringBuilder("CREATE TABLE IF NOT EXISTS " + tableName + " (");

        for (int i = 0; i < columnMappings.size(); i++) {
            createSql.append(columnDefinition(columnMappings.get(i)));

            if (i < columnMappings.size() - 1) {
                createSql.append(", ");
            }
        }
        createSql.append(")");

        try (Statement statement = connection.createStatement()) {
            statement.executeUpdate(createSql.toString());
        }
    }

    protected void bindValue(PreparedStatement statement, int index, String value) throws SQLException {
        statement.setString(index, value);
    }

    protected String columnDefinition(ColumnMapping mapping) {
        return mapping.getTargetColumnName() + " " + mapTableTypeToSqlType(mapping.getTargetColumnType());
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
