package dev.mars.unify.postgres;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.health.HealthCheck;
import org.eclipse.microprofile.health.HealthCheckResponse;
import org.eclipse.microprofile.health.Readiness;

import javax.sql.DataSource;
import java.sql.SQLException;

/** A connection alone does not establish that the migrated definition store is usable. */
@Readiness
@ApplicationScoped
public class DefinitionStoreHealth implements HealthCheck {
    private static final String NAME = "Unify definition store";
    @Inject DataSource database;

    @Override public HealthCheckResponse call() {
        try (var connection = database.getConnection(); var statement = connection.createStatement()) {
            statement.setQueryTimeout(2);
            // Check effective permissions without writing data or advancing draft revisions.
            // A comma-separated privilege list means ANY, so check each table operation separately.
            try (var rows = statement.executeQuery("""
                    select current_setting('server_version_num')::int / 10000 = 18
                        and not current_setting('transaction_read_only')::boolean
                        and exists (select 1 from flyway_schema_history where version='1' and success)
                        and not exists (select 1 from flyway_schema_history where not success)
                        and has_sequence_privilege(to_regclass('draft_revision'), 'USAGE, UPDATE') is true
                        and bool_and(has_table_privilege(to_regclass(name), operation) is true)
                    from (values
                        ('organisation',         'SELECT,INSERT,UPDATE,DELETE'),
                        ('namespace',            'SELECT,INSERT,UPDATE,DELETE'),
                        ('workspace',            'SELECT,INSERT,UPDATE,DELETE'),
                        ('role_grant',           'SELECT,INSERT,DELETE'),
                        ('grant_event',          'SELECT,INSERT'),
                        ('definition',           'SELECT,INSERT,UPDATE'),
                        ('definition_version',   'SELECT,INSERT'),
                        ('dependency_pin',       'SELECT,INSERT'),
                        ('draft',                'SELECT,INSERT,UPDATE,DELETE'),
                        ('workspace_preference', 'SELECT,INSERT,UPDATE'),
                        ('run_record',           'SELECT,INSERT,UPDATE,DELETE'),
                        ('run_retention',        'SELECT')
                    ) required(name, operations)
                    cross join lateral string_to_table(operations, ',') privileges(operation)
                    """)) {
                return HealthCheckResponse.named(NAME).status(rows.next() && rows.getBoolean(1)).build();
            }
        } catch (SQLException unavailable) {
            return HealthCheckResponse.down(NAME);
        }
    }
}
