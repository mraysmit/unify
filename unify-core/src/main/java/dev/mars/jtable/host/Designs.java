package dev.mars.jtable.host;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import dev.mars.jtable.definitions.*;
import dev.mars.jtable.definitions.DefinitionStore.StoredVersion;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.io.common.stream.Connector;

import java.util.*;

import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;
import static dev.mars.jtable.definitions.DefinitionKind.*;

/** Durable configuration metadata. Business rows and credentials have no place in these commands. */
public record Designs(Configuration service) {
    public Result<Page> list(Scope scope, boolean catalogue, String search, String kind, String category,
                             String cursor, int limit) {
        return list(scope, catalogue, search, kind, category, "", cursor, limit);
    }

    public Result<Page> list(Scope scope, boolean catalogue, String search, String kind, String category,
                             String connector, String cursor, int limit) {
        return service.check(scope, DISCOVER, READ, (tx, policy) -> {
            Set<String> connectors;
            if (connector.isEmpty()) connectors = Set.of();
            else if ("JDBC".equals(connector)) connectors = Connector.FORMATS.stream()
                    .filter(format -> Connector.of(format).database()).collect(java.util.stream.Collectors.toUnmodifiableSet());
            else if (Connector.FORMATS.contains(connector)) connectors = Set.of(connector);
            else return invalid("connector");
            if (limit < 1 || limit > CatalogueQuery.MAX_PAGE_SIZE || search.length() > 200) return invalid("page");
            CatalogueQuery.Cursor after;
            try {
                after = cursor == null ? null : CatalogueQuery.Cursor.decode(cursor);
            } catch (IllegalArgumentException ex) {
                return invalid("cursor");
            }
            return Result.ok(tx.list(scope.ns(), catalogue, search.strip(), kind, category, connectors, after, limit));
        });
    }

    public record Revision(int version, String note, String createdBy, String createdAt) {}

    public Result<List<Revision>> revisions(Scope scope, UUID id, int before) {
        return service.check(scope,INSPECT,READ,(tx,policy) -> {
            if (before < 1) return invalid("before");
            if (tx.summary(scope.ns(),id) == null) return missing();
            return Result.ok(tx.revisions(scope.ns(),id,before));
        });
    }

    public Result<Version> load(Scope scope, UUID id, int version) {
        return service.check(scope, INSPECT, READ, (tx, policy) -> {
            if (version < 1) return invalid("version");
            return tx.load(new NamespaceId(scope.ns()), new VersionRef(new DefinitionId(id), version))
                    .map(Designs::describe);
        });
    }

    public Result<Version> provider(Scope scope, UUID id, long expected, String kind, String name,
                                    String description, String category, String connector) {
        return service.check(scope, PUBLISH, DESIGN, (tx, policy) -> {
            if (!validName(name) || !validName(category) || category.contains(".")
                    || !validDescription(description) || connector == null
                    || !Connector.FORMATS.contains(connector)
                    || "WRITER_PROVIDER".equals(kind) && connector.equals("HTTP_JSON")
                    || !("READER_PROVIDER".equals(kind) || "WRITER_PROVIDER".equals(kind))) return invalid("provider");
            var body = JsonNodeFactory.instance.objectNode().put("category", category)
                    .put("description", description).put("connector", connector);
            var envelope = new Envelope(1, DefinitionKind.valueOf(kind), body);
            var ns = new NamespaceId(scope.ns());
            if (id == null) return tx.create(ns, name, envelope, List.of(), "", service.actor().id()).map(Designs::describe);
            var current = tx.summary(scope.ns(), id);
            if (current == null) return missing();
            if (current.revision() != expected) return stale(current.revision());
            if (!current.name().equals(name) || current.kind() != envelope.kind()) return invalid("identity");
            return tx.revise(ns, current.id(), current.latestVersion(), envelope, List.of(), "", service.actor().id())
                    .map(Designs::describe);
        });
    }

    public Result<List<Draft>> drafts(Scope scope) {
        return service.check(scope, SAVE, READ, (tx, policy) -> scope.ws() == null
                ? invalid("workspace") : Result.ok(tx.drafts(scope)));
    }

    public Result<Draft> draft(Scope scope, String subject) {
        return service.check(scope, SAVE, READ, (tx, policy) -> {
            if (scope.ws() == null) return invalid("workspace");
            var draft = tx.draft(scope, subject);
            return draft != null ? Result.ok(draft) : startingPoint(tx, scope, subject);
        });
    }

    private Result<Draft> startingPoint(Session tx, Scope scope, String subject) {
        DraftSubject key;
        try {
            key = DraftSubject.parse(subject);
            if (!key.toString().equals(subject)) return invalid("subject");
        } catch (IllegalArgumentException e) {
            return invalid("subject");
        }
        if (key.isNew()) return Result.ok(new Draft(subject, new Design("", "", null, null, null), 0, 0, false));
        var summary = tx.summary(scope.ns(), key.pipeline().value());
        if (summary == null || summary.kind() != PIPELINE || summary.retired()) return missing();
        return tx.load(summary.namespace(), new VersionRef(summary.id(), summary.latestVersion())).map(value -> {
            var version = describe(value);
            return new Draft(subject, new Design(version.name(), version.description(), version.readerId(),
                    version.readerVersion(), version.recipe()), version.version(), 0, false);
        });
    }

    public Result<Draft> apply(Scope scope, String subject, long expected, int baseVersion, Design edit, String sample) {
        return service.check(scope, SAVE, DESIGN, (tx, policy) -> {
            if (scope.ws() == null || edit == null || !validName(edit.name()) || !validDescription(edit.description()))
                return invalid("design");
            var existing = tx.draft(scope, subject);
            var point = existing != null ? Result.ok(existing) : startingPoint(tx, scope, subject);
            return point.then(before -> {
                if (before.revision() != expected) return stale(before.revision());
                if (before.baseVersion() != baseVersion) return Result.conflict("newer-version", before.baseVersion());
                if (baseVersion > 0 && !before.design().name().equals(edit.name())) return invalid("name");
                if ((edit.readerId() == null) != (edit.readerVersion() == null)) return invalid("reader");
                if (edit.readerId() != null) {
                    var reader = tx.summary(scope.ns(), edit.readerId());
                    if (reader == null || reader.retired() || reader.kind() != READER_PROVIDER
                            || edit.readerVersion() < 1 || edit.readerVersion() > reader.latestVersion()) return invalid("reader");
                }
                if (edit.recipe() != null) {
                    var connected = Connections.check(tx, scope, edit.recipe());
                    if (!connected.isOk()) return connected.then(ignored -> invalid("connection"));
                    if (!Plans.valid(tx, scope, edit)) return invalid("recipe");
                    var inspected = Plans.inspect(edit.recipe());
                    if (!inspected.isOk()) return inspected.then(ignored -> invalid("recipe"));
                }
                if (sample != null) {
                    if (edit.recipe() != null && edit.recipe().requiresSensitiveInputs())
                        return Result.invalid("invalid-parameter", "sample", "Apply the draft without a sample, then preview with runtime parameters.");
                    if (service.pipeline() == null) return Result.unavailable("CSV processor unavailable");
                    var checked = service.pipeline().preview(sample, edit.recipe());
                    if (checked.preview() == null) return Runs.previewFailure(checked);
                }
                return Result.ok(tx.put(scope, new Draft(subject, edit, baseVersion, 0, true), service.actor().id()));
            });
        });
    }

    public Result<Draft> discard(Scope scope, String subject, long expected) {
        return service.check(scope, SAVE, DESIGN, (tx, policy) -> {
            var draft = tx.draft(scope, subject);
            if (draft == null) return missing();
            if (draft.revision() != expected) return stale(draft.revision());
            tx.discard(scope, subject);
            return Result.ok(draft);
        });
    }

    public Result<Draft> save(Scope scope, String subject, long expected, String sample) {
        return save(scope,subject,expected,sample,"");
    }

    public Result<Draft> save(Scope scope, String subject, long expected, String sample, String note) {
        return save(scope, subject, expected, sample, note, null);
    }

    public Result<Draft> save(Scope scope, String subject, long expected, String sample, String note,
                              List<RunParameter> parameters) {
        if (note != null && !validDescription(note)) return invalid("note");
        return service.runs().preparePreview(scope, subject, expected, null, null, parameters)
                .then(plan -> plan.preview(sample, null, null))
                .then(checked -> saveChecked(scope, subject, expected, note == null ? "" : note));
    }

    private Result<Draft> saveChecked(Scope scope, String subject, long expected, String note) {
        return service.check(scope, SAVE, DESIGN, (tx, policy) -> {
            var draft = tx.draft(scope, subject);
            if (draft == null) return missing();
            if (draft.revision() != expected) return stale(draft.revision());
            var design = draft.design();
            if (design.readerId() == null) return invalid("reader");
            var reader = tx.summary(scope.ns(), design.readerId());
            if (reader == null || reader.retired() || reader.kind() != READER_PROVIDER) return invalid("reader");
            var connected = Connections.check(tx, scope, design.recipe());
            if (!connected.isOk()) return connected.then(ignored -> invalid("connection"));
            if (!Plans.valid(tx, scope, design)) return invalid("recipe");
            var pins = Plans.pins(design);
            var body = JsonNodeFactory.instance.objectNode()
                    .put("description", design.description()).put("reader", pins.getFirst().toString());
            if (design.recipe() != null) body.put("recipe", design.recipe().json());
            var envelope = new Envelope(1, PIPELINE, body);
            var ns = new NamespaceId(scope.ns());
            var key = DraftSubject.parse(subject);
            String principal = service.actor().id();
            var saved = key.isNew() ? tx.create(ns, design.name(), envelope, pins, note, principal)
                    : tx.revise(ns, key.pipeline(), draft.baseVersion(), envelope, pins, note, principal);
            return saved.map(version -> {
                String rebased = DraftSubject.of(version.ref().definition()).toString();
                if (key.isNew()) tx.discard(scope, subject);
                return tx.put(scope, new Draft(rebased, design, version.ref().version(), 0, false), principal);
            });
        });
    }

    static Version describe(StoredVersion version) {
        var body = version.envelope().body();
        var reader = version.dependencies().isEmpty() ? null : version.dependencies().getFirst();
        return new Version(version.ref().definition().value(), version.ref().version(), version.envelope().kind().name(),
                version.name(), body.path("description").asText(""), body.path("category").asText(""),
                body.path("connector").asText(""), reader == null ? null : reader.definition().value(),
                reader == null ? null : reader.version(), version.createdBy(), version.createdAt().toString(),
                dev.mars.jtable.pipeline.execution.Recipe.parse(body.path("recipe").asText(null)),
                Connections.endpoint(body), body.hasNonNull("index") ? body.path("index").asInt() : null);
    }
}
