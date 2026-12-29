package dev.mars.unify.server;

import jakarta.enterprise.context.ApplicationScoped;
import org.eclipse.microprofile.health.HealthCheck;
import org.eclipse.microprofile.health.HealthCheckResponse;
import org.eclipse.microprofile.health.Readiness;

import java.io.IOException;

/** Check native engine loading before accepting jobs, without opening engines on every probe. */
@Readiness
@ApplicationScoped
public class EngineHealth implements HealthCheck {
    private static final String NAME = "Unify processing engines";
    private volatile HealthCheckResponse result = HealthCheckResponse.down(NAME);

    void verify(ServerCsv ports) throws IOException {
        var check = HealthCheckResponse.named(NAME);
        try (var sqlite = ports.sqlite(); var duckdb = ports.duckdb()) {
            check.withData("sqlite",sqlite.version()).withData("duckdb",duckdb.version());
        }
        result = check.up().build();
    }

    @Override public HealthCheckResponse call() { return result; }
}
