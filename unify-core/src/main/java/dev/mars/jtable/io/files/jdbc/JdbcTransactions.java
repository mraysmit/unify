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

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.util.Collections;
import java.util.List;

final class JdbcTransactions {
    private JdbcTransactions() {}

    @FunctionalInterface
    interface Work {
        void execute(Connection connection) throws SQLException;
    }

    static String insert(String table, List<String> columns) {
        return "INSERT INTO " + table + " (" + String.join(", ", columns) + ") VALUES ("
                + String.join(", ", Collections.nCopies(columns.size(), "?")) + ")";
    }

    // DDL may commit implicitly on some databases. Perform it before starting our append transaction.
    static void write(DbConnection db, Work create, Work work) throws SQLException {
        if (db.isConnected()) {
            write((Connection) db.getRawConnection(), create, work);
        } else {
            try (Connection owned = db.getConnection()) {
                write(owned, create, work);
            }
        }
    }

    private static void write(Connection connection, Work create, Work work) throws SQLException {
        boolean owner = connection.getAutoCommit();
        if (!owner && create != null) {
            throw new SQLException("Creating a table could commit the caller's transaction");
        }
        if (create != null) create.execute(connection);
        Savepoint start = owner ? null : connection.setSavepoint();
        if (owner) connection.setAutoCommit(false);
        try {
            work.execute(connection);
            if (owner) connection.commit();
            else connection.releaseSavepoint(start);
        } catch (SQLException | RuntimeException | Error failure) {
            try {
                if (owner) {
                    connection.rollback();
                    // Restoring auto-commit would commit outstanding work if rollback failed.
                    connection.setAutoCommit(true);
                } else {
                    connection.rollback(start);
                    connection.releaseSavepoint(start);
                }
            } catch (SQLException cleanup) {
                failure.addSuppressed(cleanup);
            }
            throw failure;
        }
        if (owner) connection.setAutoCommit(true);
    }
}
