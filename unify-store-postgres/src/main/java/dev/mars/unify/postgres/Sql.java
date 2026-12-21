package dev.mars.unify.postgres;

import java.sql.*;
import java.util.*;

abstract class Sql {
    private final Connection connection;

    Sql(Connection connection) { this.connection = connection; }

    interface Row<T> { T read(ResultSet row) throws SQLException; }

    private static void bind(PreparedStatement statement, Object[] values) throws SQLException {
        for (int i = 0; i < values.length; i++) {
            var value = values[i];
            if (value instanceof Set<?> groups) {
                value = statement.getConnection().createArrayOf("text", groups.toArray());
            }
            statement.setObject(i + 1, value);
        }
    }

    final int update(String sql, Object... args) {
        try (var statement = connection.prepareStatement(sql)) {
            bind(statement, args);
            return statement.executeUpdate();
        } catch (SQLException e) {
            throw new PostgresConfiguration.SqlFailure(e);
        }
    }

    final <T> List<T> query(String sql, Row<T> mapper, Object... args) {
        try (var statement = connection.prepareStatement(sql)) {
            bind(statement, args);
            try (var rows = statement.executeQuery()) {
                List<T> results = new ArrayList<>();
                while (rows.next()) results.add(mapper.read(rows));
                return results;
            }
        } catch (SQLException e) {
            throw new PostgresConfiguration.SqlFailure(e);
        }
    }

    final <T> T first(String sql, Row<T> mapper, Object... args) {
        var rows = query(sql, mapper, args);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    final boolean exists(String sql, Object... args) {
        return first(sql + " limit 1", r -> true, args) != null;
    }
}
