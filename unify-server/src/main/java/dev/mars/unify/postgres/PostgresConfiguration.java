package dev.mars.unify.postgres;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Administration;
import dev.mars.jtable.host.Configuration.Actor;
import dev.mars.jtable.host.ConfigurationStore;
import dev.mars.jtable.host.HostContext;

import javax.sql.DataSource;
import java.lang.System.Logger.Level;
import java.sql.*;
import java.util.*;
import java.util.function.Function;

/** Explicit local transactions. Neither the host nor the HTTP layer owns a JDBC connection. */
public final class PostgresConfiguration implements ConfigurationStore {
    private final DataSource dataSource;
    private final PendingInputs inputs = new PendingInputs();

    public PostgresConfiguration(DataSource dataSource) { this.dataSource = dataSource; }
    public void clearPendingInputs() { inputs.clear(); }

    public void initialize(UUID org, UUID ns, String group) {
        var system = new Actor(new HostContext.Principal("system:bootstrap", "Bootstrap"), Set.of());
        transaction(system, Lock.ADMIN, null, session -> {
            var sql = (PgSession) session;
            // The baseline checks fresh databases. A server upgrade can change the major version later.
            int major = sql.first("show server_version_num", row -> row.getInt(1) / 10000);
            if (major != 18)
                throw new IllegalStateException("Unify requires PostgreSQL 18, found PostgreSQL " + major);
            if (!sql.exists("select 1 from organisation")) {
                Administration.install(session, org, "Unify", "", ns, group);
            }
            return Result.ok(true);
        }).orElseThrow();
    }

    @Override public <T> Result<T> transaction(Actor actor, Lock lock, UUID namespace,
                                               Function<Session, Result<T>> work) {
        try (var connection = dataSource.getConnection()) {
            connection.setAutoCommit(false);
            var tx = new PgSession(connection, inputs);
            boolean committed = false;
            try {
                // Serialize structure and grant changes against all users. Independent namespace writes can run together.
                tx.query(lock == Lock.ADMIN ? "select pg_advisory_xact_lock(1902,1)"
                        : "select pg_advisory_xact_lock_shared(1902,1)", r -> true);
                if (lock == Lock.DESIGN) {
                    tx.query("select pg_advisory_xact_lock(1903,hashtext(?))", r -> true, namespace.toString());
                }
                if (lock == Lock.READ) {
                    tx.query("select pg_advisory_xact_lock_shared(1903,hashtext(?))", r -> true,
                            namespace == null ? "" : namespace.toString());
                }
                tx.query("select set_config('unify.actor', ?, true)", r -> true, actor.id());
                var result = work.apply(tx);
                if (result.isOk()) {
                    connection.commit();
                    committed = true;
                } else connection.rollback();
                return result;
            } catch (SqlFailure failure) {
                connection.rollback();
                throw failure.cause;
            } catch (SQLException | RuntimeException failure) {
                connection.rollback();
                throw failure;
            } finally {
                tx.completed(committed);
            }
        } catch (SQLException error) {
            if ("23505".equals(error.getSQLState())) return Result.conflict("duplicate-name-or-grant", null);
            if ("23503".equals(error.getSQLState())) return Result.conflict("reference-in-use", null);
            System.getLogger(getClass().getName()).log(Level.ERROR, "Configuration SQL state {0}", error.getSQLState());
            return Result.unavailable("Configuration store unavailable");
        }
    }

    static final class SqlFailure extends RuntimeException {
        final SQLException cause;
        SqlFailure(SQLException cause) { super(cause); this.cause = cause; }
    }
}
