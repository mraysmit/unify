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
package dev.mars.jtable.integration.db;

import dev.mars.jtable.core.model.ITable;
import dev.mars.jtable.io.common.datasource.DbConnection;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import dev.mars.jtable.io.files.jdbc.JDBCMappingReader;
import dev.mars.jtable.io.files.jdbc.JDBCMappingWriter;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;

/**
 * Processor for PostgreSQL database operations using the Unify framework.
 * This class provides methods to read from and write to PostgreSQL databases
 * using mapping configurations.
 */
public class PostgreSQLProcessor {
    private static final Logger logger = LoggerFactory.getLogger(PostgreSQLProcessor.class);

    /**
     * Reads data from a PostgreSQL database into a table using mapping configuration.
     *
     * @param table the table to populate with data
     * @param connection the database connection
     * @param mappingConfiguration the mapping configuration
     * @throws SQLException if a database error occurs
     */
    public void readFromPostgreSQLDatabase(ITable table, 
                                         DbConnection connection, 
                                         MappingConfiguration mappingConfiguration) throws SQLException {
        new JDBCMappingReader().readFromDatabase(table, mappingConfiguration, connection);
        logger.info("Successfully read {} rows from PostgreSQL database", table.getRowCount());
    }

    /**
     * Writes data from a table to a PostgreSQL database using mapping configuration.
     *
     * @param table the table containing data to write
     * @param connection the database connection
     * @param mappingConfiguration the mapping configuration
     * @throws SQLException if a database error occurs
     */
    public void writeToPostgreSQLDatabase(ITable table, 
                                        DbConnection connection, 
                                        MappingConfiguration mappingConfiguration) throws SQLException {
        if (!connection.isConnected()) {
            throw new SQLException("Database connection is not established");
        }
        new PostgreSQLWriter().writeToDatabase(table, mappingConfiguration, connection);
        logger.info("Successfully wrote {} rows to PostgreSQL database", table.getRowCount());
    }

    private static final class PostgreSQLWriter extends JDBCMappingWriter {
        @Override
        protected void bindValue(PreparedStatement statement, int index, String value) throws SQLException {
            // pgJDBC sends these text parameters with an unspecified type. PostgreSQL uses the
            // destination column's input function, including for integers, decimals and dates.
            statement.setObject(index, value, Types.OTHER);
        }

        @Override
        protected String columnDefinition(ColumnMapping mapping) {
            String name = mapping.getTargetColumnName();
            String type = mapDataTypeToPostgreSQL(mapping.getTargetColumnType());
            return name + " " + type + ("id".equalsIgnoreCase(name) ? " PRIMARY KEY" : "");
        }
    }

    /**
     * Maps generic data types to PostgreSQL-specific data types.
     *
     * @param genericType the generic data type
     * @return the PostgreSQL-specific data type
     */
    private static String mapDataTypeToPostgreSQL(String genericType) {
        if (genericType == null) {
            return "TEXT";
        }

        return switch (genericType.toLowerCase()) {
            case "int", "integer" -> "INTEGER";
            case "long", "bigint" -> "BIGINT";
            case "double", "float" -> "DOUBLE PRECISION";
            case "decimal", "numeric" -> "NUMERIC";
            case "boolean", "bool" -> "BOOLEAN";
            case "date" -> "DATE";
            case "time" -> "TIME";
            case "datetime", "timestamp" -> "TIMESTAMP";
            case "varchar", "string" -> "VARCHAR(255)";
            case "text" -> "TEXT";
            case "blob", "binary" -> "BYTEA";
            default -> "TEXT";
        };
    }

    /**
     * Executes a custom SQL query on the PostgreSQL database.
     *
     * @param connection the database connection
     * @param sql the SQL query to execute
     * @throws SQLException if a database error occurs
     */
    public void executeQuery(DbConnection connection, String sql) throws SQLException {
        logger.debug("Executing PostgreSQL query: {}", sql);
        
        if (!connection.isConnected()) {
            throw new SQLException("Database connection is not established");
        }

        try (Connection conn = connection.getConnection();
             Statement stmt = conn.createStatement()) {
            
            stmt.executeUpdate(sql);
            logger.info("Successfully executed PostgreSQL query");
            
        } catch (SQLException e) {
            logger.error("Error executing PostgreSQL query: {}", e.getMessage(), e);
            throw e;
        }
    }

    /**
     * Checks if a table exists in the PostgreSQL database.
     *
     * @param connection the database connection
     * @param tableName the name of the table to check
     * @return true if the table exists, false otherwise
     * @throws SQLException if a database error occurs
     */
    public boolean tableExists(DbConnection connection, String tableName) throws SQLException {
        String sql = "SELECT EXISTS (SELECT FROM information_schema.tables WHERE table_name = ?)";
        
        try (Connection conn = connection.getConnection();
             var stmt = conn.prepareStatement(sql)) {
            
            stmt.setString(1, tableName.toLowerCase());
            var rs = stmt.executeQuery();
            
            if (rs.next()) {
                return rs.getBoolean(1);
            }
            
            return false;
            
        } catch (SQLException e) {
            logger.error("Error checking if PostgreSQL table exists: {}", e.getMessage(), e);
            throw e;
        }
    }
}
