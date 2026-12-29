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
            // Resolve every baseline table and check read access without scanning business records.
            try (var rows = statement.executeQuery("""
                    select current_setting('server_version_num')::int / 10000 = 18
                        and exists (select 1 from flyway_schema_history where version='1' and success)
                        and not exists (select 1 from flyway_schema_history where not success)
                        and bool_and(has_table_privilege(to_regclass(name), 'SELECT') is true)
                    from unnest(array['organisation','namespace','workspace','role_grant','grant_event',
                                      'definition','definition_version','dependency_pin','draft',
                                      'workspace_preference','run_record','run_retention']) required(name)
                    """)) {
                return HealthCheckResponse.named(NAME).status(rows.next() && rows.getBoolean(1)).build();
            }
        } catch (SQLException unavailable) {
            return HealthCheckResponse.down(NAME);
        }
    }
}
