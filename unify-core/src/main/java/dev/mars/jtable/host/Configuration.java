package dev.mars.jtable.host;

import dev.mars.jtable.pipeline.execution.*;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.AccessPolicy.Action;
import dev.mars.jtable.host.ConfigurationStore.Lock;
import dev.mars.jtable.host.ConfigurationStore.Session;

import java.util.*;
import java.util.function.BiFunction;

/** Public request-scoped entry point for the production service and embedded callers. */
public record Configuration(ConfigurationStore store, Actor actor, dev.mars.jtable.pipeline.execution.CsvPipeline pipeline) {
    public Configuration(ConfigurationStore store, Actor actor) { this(store, actor, null); }

    public Bundles bundles() { return new Bundles(this); }
    public Connections connections() { return new Connections(this); }

    /** The outcome is present only for a live test that reached a conclusion about the endpoint. */
    public record Probe(String operation, boolean successful, String detail, CsvPipeline.Reach outcome) {
        static Probe failed(Exception failure) {
            return failure instanceof CsvPipeline.Refused refused ? new Probe("TEST", false, refused.getMessage(), refused.outcome())
                    : new Probe("TEST", false, "Connection test failed", null);
        }
    }

    public Result<Probe> connection(Scope scope, UUID id, int version, boolean live, boolean get) {
        var checked = check(scope, Action.TEST_CONNECTION, Lock.READ, (tx, policy) -> {
            if (id == null || version < 1) return Configuration.<String>invalid("provider");
            var summary = tx.summary(scope.ns(),id);
            if (summary == null || summary.retired() || summary.kind() != DefinitionKind.READER_PROVIDER)
                return Configuration.<String>missing();
            return tx.load(summary.namespace(),new VersionRef(summary.id(),version))
                    .map(v -> v.envelope().body().path("connector").asText());
        });
        return checked.then(format -> {
            if (!dev.mars.jtable.io.common.stream.Connector.FORMATS.contains(format)
                    || get && (!live || !format.equals("HTTP_JSON"))) return invalid("connector");
            if (!live) return Result.ok(new Probe("VALIDATE",true,"Valid pinned reader format",null));
            try {
                return Result.ok(new Probe("TEST",true,pipeline.test(scope.org(),scope.ns(),id,format,get),CsvPipeline.Reach.REACHABLE));
            } catch (java.io.IOException | IllegalArgumentException failure) {
                return Result.ok(Probe.failed(failure));
            }
        });
    }

    public Runs runs() { return new Runs(this); }
    public enum Role { VIEWER, EDITOR, PUBLISHER, OPERATOR, ADMINISTRATOR }
    public enum Kind { ORGANISATION, NAMESPACE, WORKSPACE }
    public record Actor(HostContext.Principal principal, Set<String> groups) {
        public Actor {
            Objects.requireNonNull(principal);
            groups = Set.copyOf(groups);
        }
        public String id() { return principal.id(); }
    }
    public record Scope(UUID org, UUID ns, UUID ws) {
        public Scope { Objects.requireNonNull(org); }
        public HostContext context(Actor actor) {
            return new HostContext(new OrganisationId(org), ns == null ? null : new NamespaceId(ns),
                    ws == null ? null : new WorkspaceId(ws), actor.principal());
        }
    }
    public record Structure(Kind kind, UUID id, UUID org, String name, String description, long revision) {}
    public record Context(Structure organisation, Structure namespace, Structure workspace,
                          String layout, long preferenceRevision, boolean manageOrganisation) {}
    public record Preference(String layout, long revision) {}
    public record Grant(UUID id, UUID org, UUID ns, String group, Role role) {}
    public record LastRun(UUID id, String mode, String status, int pipelineVersion, String submittedAt) {}
    public record PipelineSummary(List<String> inputs, int stageCount, String outputFormat, String engine, LastRun lastRun) {}
    public record Entry(UUID id, String name, String kind, String description, String category,
                        String connector, int version, long revision, Endpoint endpoint, PipelineSummary pipeline) {}
    public record Page(List<Entry> entries, long total, String next, Map<String,Long> categoryTotals) {
        public Page(List<Entry> entries, long total, String next) {
            this(entries, total, next, Map.of());
        }
    }
    public record Design(String name, String description, UUID readerId, Integer readerVersion, Recipe recipe) {}
    public record Draft(String subject, Design design, int baseVersion, long revision, boolean dirty) {}
    public record Version(UUID id, int version, String kind, String name, String description, String category,
                          String connector, UUID readerId, Integer readerVersion, String createdBy, String createdAt, Recipe recipe,
                          Endpoint endpoint, Integer viewIndex) {}

    public Administration administration() { return new Administration(this); }
    public Plans plans() { return new Plans(this); }
    public Designs designs() { return new Designs(this); }

    public Result<List<Context>> contexts() {
        return store.transaction(actor, Lock.READ, null, tx -> {
            var visible = tx.contexts(actor);
            return visible.isEmpty() ? Result.denied("DISCOVER", "contexts") : Result.ok(visible);
        });
    }

    public Result<CapabilityService.Capabilities> capabilities(Scope scope) {
        return check(scope, Action.DISCOVER, Lock.READ, (tx, policy) ->
                new CapabilityService(policy).discover(scope.context(actor)));
    }

    public Result<Preference> prefer(Scope scope, String layout, long expected) {
        return check(scope, Action.DISCOVER, Lock.DESIGN, (tx, policy) -> {
            if (scope.ws == null || !("cards".equals(layout) || "list".equals(layout))) return invalid("layout");
            var current = tx.preference(scope, actor.id());
            if (current.revision != expected) return stale(current.revision);
            return Result.ok(tx.prefer(scope, actor.id(), layout));
        });
    }

    <T> Result<T> check(Scope scope, Action action, Lock lock, BiFunction<Session, GrantPolicy, Result<T>> op) {
        if (scope.ns == null && action != Action.ADMINISTER_STRUCTURE) return invalid("namespace");
        return store.transaction(actor, lock, scope.ns, tx -> {
            var policy = new GrantPolicy(actor.principal(), scope.org, scope.ns, tx.roles(actor, scope.org, scope.ns));
            if (!policy.permits(action) || !tx.owns(scope.org, scope.ns, scope.ws)) {
                return Result.denied(action.name(), "scope");
            }
            return op.apply(tx, policy);
        });
    }

    static boolean validName(String name) {
        return name != null && !name.isBlank() && name.equals(name.strip()) && name.length() <= 100
                && name.chars().noneMatch(Character::isISOControl);
    }
    static boolean validDescription(String value) {
        return value != null && value.length() <= 2000 && value.indexOf(0) < 0;
    }
    static <T> Result<T> invalid(String field) { return Result.invalid("invalid-field", field, "Invalid value"); }
    static <T> Result<T> missing() { return Result.invalid("not-found", "id", "Resource not found"); }
    static <T> Result<T> stale(long current) { return Result.conflict("stale-revision", current); }
}
