package dev.mars.unify.server;

import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.ExecutionWorkers;
import dev.mars.jtable.pipeline.execution.CsvPipeline;
import jakarta.annotation.PreDestroy;

import dev.mars.jtable.host.HostContext.Principal;
import dev.mars.unify.postgres.PostgresConfiguration;
import io.quarkus.runtime.Startup;
import io.quarkus.security.identity.SecurityIdentity;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Inject;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;
import org.eclipse.microprofile.config.inject.ConfigProperty;
import org.eclipse.microprofile.health.Readiness;
import org.eclipse.microprofile.jwt.JsonWebToken;
import org.eclipse.microprofile.openapi.annotations.Operation;

import javax.sql.DataSource;
import java.util.UUID;

@ApplicationScoped
@Path("/ui/config.json")
public class Workbench {
    @ConfigProperty(name = "unify.organisation") UUID organisation;
    @ConfigProperty(name = "unify.namespace") UUID namespace;
    @ConfigProperty(name = "unify.admin-group") String adminGroup;
    @ConfigProperty(name = "unify.browser-client") String client;
    @ConfigProperty(name = "quarkus.oidc.auth-server-url") String issuer;
    @ConfigProperty(name = "unify.csv-root") String csvRoot;
    @ConfigProperty(name = "unify.worker-count") int workerCount;
    @Inject DataSource database;
    @Inject @Readiness EngineHealth engines;
    private CsvPipeline pipeline;
    private ExecutionWorkers workers;
    private PostgresConfiguration store;

    @Startup
    void initialize() throws java.io.IOException {
        store = new PostgresConfiguration(database);
        store.initialize(organisation, namespace, adminGroup);
        var ports = new ServerCsv(java.nio.file.Path.of(csvRoot));
        engines.verify(ports);
        pipeline = new CsvPipeline(ports);
        workers = new ExecutionWorkers(store, pipeline, workerCount);
    }

    @PreDestroy
    void shutdown() {
        if (workers != null) workers.close();
        if (store != null) store.clearPendingInputs();
    }

    public record Settings(String issuer, String clientId) {}

    @GET
    @Operation(hidden = true)
    @jakarta.ws.rs.Produces("application/json")
    public Settings settings() {
        return new Settings(issuer, client);
    }

    @Produces
    Configuration caller(JsonWebToken token, SecurityIdentity identity) {
        var subject = new Principal(token.getSubject(), token.getClaim("name"));
        return new Configuration(store, new Configuration.Actor(subject, identity.getRoles()), pipeline);
    }
}
