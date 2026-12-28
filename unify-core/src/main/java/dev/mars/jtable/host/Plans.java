package dev.mars.jtable.host;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.pipeline.execution.*;
import dev.mars.jtable.sql.*;
import dev.mars.jtable.core.schema.TableSchema;

import java.util.*;

import static dev.mars.jtable.definitions.DefinitionKind.*;
import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;

/** Validation and publication operate on metadata alone. No source is opened by these operations. */
public record Plans(Configuration service) {
    public record Inspection(String shape, List<RecipePlan.Column> columns) {}
    public record Published(UUID id, int version, Recipe.Stage query, List<RecipePlan.Column> columns) {}
    public record Input(Recipe recipe) {}
    public record RenameInput(Recipe recipe, String stage, String before, String after) {}
    public record Rewrite(String before, String after) {}

    /** Readers in binding order, then views in stage order, then distinct connections. */
    static List<VersionRef> pins(Design design) {
        var pins = new ArrayList<>(sources(design));
        if (design.recipe() != null) for (var pin : design.recipe().connections()) pins.add(Connections.ref(pin));
        return List.copyOf(pins);
    }

    private static List<VersionRef> sources(Design design) {
        var pins = new ArrayList<VersionRef>();
        if (design.recipe() == null) pins.add(new VersionRef(new DefinitionId(design.readerId()), design.readerVersion()));
        else {
            for (var binding : design.recipe().bindings())
                pins.add(new VersionRef(new DefinitionId(binding.providerId()), binding.version()));
            for (var step : design.recipe().stages())
                if (step.viewId() != null) pins.add(new VersionRef(new DefinitionId(step.viewId()), step.viewVersion()));
        }
        return List.copyOf(pins);
    }

    static boolean valid(Session tx, Scope scope, Design design) {
        if (design.readerId() == null || design.readerVersion() == null) return false;
        var recipe = design.recipe();
        if (recipe != null) {
            var primary = recipe.bindings().getFirst();
            if (!primary.providerId().equals(design.readerId()) || primary.version() != design.readerVersion()) return false;
        }
        var ns = new NamespaceId(scope.ns());
        int readers = recipe == null ? 1 : recipe.bindings().size();
        for (var ref : sources(design)) {
            var summary = tx.summary(scope.ns(), ref.definition().value());
            if (summary == null || summary.retired()) return false;
            var stored = tx.load(ns, ref);
            if (!stored.isOk()) return false;
            var body = stored.orElseThrow().envelope().body();
            if (readers-- > 0) {
                String expected = recipe == null ? "CSV" :
                        recipe.bindings().get(recipe.bindings().size() - readers - 1).connector().format();
                if (summary.kind() != READER_PROVIDER || !expected.equals(body.path("connector").asText())) return false;
            } else {
                if (summary.kind() != VIEW) return false;
                var source = Recipe.parse(body.path("recipe").asText());
                for (var step : recipe.stages()) {
                    if (ref.definition().value().equals(step.viewId()) && step.viewVersion() == ref.version()
                            && !matches(recipe,step,source,body.path("index").asInt())) return false;
                }
            }
        }
        return Connections.check(tx, scope, recipe).isOk();
    }

    private static List<Recipe.Binding> contracts(Recipe recipe) {
        return recipe.bindings().stream().map(Recipe.Binding::contract).toList();
    }

    static boolean matches(Recipe recipe, Recipe.Stage step, Recipe source, int index) {
        var query = source.stages().get(index);
        return query.statement().equals(step.statement()) && query.inputs().equals(step.inputs())
                && query.parameters().equals(step.parameters())
                && query.expectedSchema().equals(step.expectedSchema())
                && contracts(source).equals(contracts(recipe)) && index == recipe.stages().indexOf(step)
                && source.stages().subList(0,index).equals(recipe.stages().subList(0,index));
    }

    static Result<Inspection> inspect(Recipe recipe) {
        if (recipe == null) return invalid("recipe");
        try {
            var plan = RecipePlan.compile(recipe);
            return Result.ok(new Inspection(plan.shape().name(), plan.output()));
        } catch (RuntimeException error) {
            return Result.invalid("invalid-plan", "recipe", error instanceof PortableSql.QueryProblem
                    ? error.getMessage() : "Invalid stage, type or input");
        }
    }

    public Result<Inspection> check(Scope scope, Recipe recipe) {
        return service.check(scope, SAVE, READ, (tx, policy) -> {
            if (recipe == null) return invalid("recipe");
            var primary = recipe.bindings().getFirst();
            var connected = Connections.check(tx, scope, recipe);
            if (!connected.isOk()) return connected.then(ignored -> invalid("connection"));
            if (!valid(tx, scope, new Design("", "", primary.providerId(), primary.version(), recipe))) return invalid("binding");
            return inspect(recipe);
        });
    }

    public record Dataset(String alias, List<Recipe.Field> fields) {}
    public record Location(Recipe recipe, int position) {}
    /**
     * Every dataset the stage can use. The form is null when the stage can only be edited as SQL.
     * The result is null when the statement has a problem.
     */
    public record Outline(List<Dataset> datasets, StageForms.Form form, List<Recipe.Field> result, String problem) {}
    public record Composition(Recipe recipe, int position, Recipe.StageKind kind, List<String> inputs, StageForms.Form form) {}
    public record Composed(String statement, List<String> inputs, StageForms.Form form) {}

    private static StageForms.Shape shape(Recipe.StageKind kind) {
        return switch (kind) {
            case SQL -> null;
            case JOIN -> StageForms.Shape.JOIN;
            case VALIDATION -> StageForms.Shape.VALIDATION;
            case TRANSFORMATION, OUTPUT -> StageForms.Shape.PROJECTION;
        };
    }

    private static SequencedMap<String, TableSchema> visible(SequencedMap<String, TableSchema> scope, List<String> inputs) {
        var result = new LinkedHashMap<String, TableSchema>();
        for (var input : inputs) if (scope.containsKey(input)) result.put(input, scope.get(input));
        if (result.size() != inputs.size() || result.isEmpty()) throw new PortableSql.QueryProblem("Choose an earlier input for this stage");
        return result;
    }

    private static List<Recipe.Field> fields(TableSchema schema) {
        return schema.columns().stream().map(c -> new Recipe.Field(c.name(), c.type(), c.nullable())).toList();
    }

    private static <T> Result<T> form(RuntimeException error) {
        return Result.invalid("invalid-form", "form", error instanceof PortableSql.QueryProblem
                ? error.getMessage() : "Correct the earlier stages first");
    }

    /** Reads the statement of one stage as a form. No source is opened. */
    public Result<Outline> outline(Scope scope, Location request) {
        return service.check(scope, SAVE, READ, (tx, policy) -> {
            if (request == null || request.recipe() == null || request.position() < 0
                    || request.position() > request.recipe().stages().size()) return invalid("position");
            try {
                var available = RecipePlan.scope(request.recipe(), request.position());
                var datasets = available.entrySet().stream().map(e -> new Dataset(e.getKey(), fields(e.getValue()))).toList();
                StageForms.Form form = null;
                List<Recipe.Field> result = null;
                String problem = null;
                if (request.position() < request.recipe().stages().size()) {
                    var stage = request.recipe().stages().get(request.position());
                    var shape = shape(stage.kind());
                    try { result = fields(RecipePlan.scope(request.recipe(), request.position() + 1).lastEntry().getValue()); }
                    catch (RuntimeException invalid) {
                        problem = invalid instanceof PortableSql.QueryProblem ? invalid.getMessage() : "Check the SQL and its inputs";
                    }
                    if (shape != null && stage.viewId() == null && stage.parameters().isEmpty()) {
                        try { form = StageForms.read(shape, visible(available, stage.inputs()), stage.statement()); }
                        catch (RuntimeException unreadable) { /* The author corrects this statement as SQL. */ }
                    }
                }
                return Result.ok(new Outline(datasets, form, result, problem));
            } catch (RuntimeException error) { return form(error); }
        });
    }

    /** Writes the statement for a form, or a starting statement when the form is absent. Nothing is saved. */
    public Result<Composed> compose(Scope scope, Composition request) {
        return service.check(scope, SAVE, READ, (tx, policy) -> {
            if (request == null || request.recipe() == null || request.kind() == null || request.inputs() == null
                    || request.position() < 0 || request.position() > request.recipe().stages().size()) return invalid("position");
            try {
                var available = RecipePlan.scope(request.recipe(), request.position());
                var shape = shape(request.kind());
                var form = request.form();
                if (shape == null) {
                    var input = visible(available, request.inputs()).firstEntry().getKey();
                    return Result.ok(new Composed("SELECT *\nFROM \"" + input + "\"", request.inputs(), null));
                }
                var inputs = request.inputs();
                if (shape == StageForms.Shape.JOIN) {
                    if (form == null) {
                        if (inputs.size() != 2) throw new PortableSql.QueryProblem("Choose two different inputs to join");
                        form = StageForms.join(visible(available, inputs), inputs.getFirst(), inputs.getLast());
                    } else {
                        if (form.left() == null || form.right() == null || form.left().equals(form.right()))
                            throw new PortableSql.QueryProblem("Choose two different inputs to join");
                        inputs = List.of(form.left(), form.right());
                    }
                }
                if (form == null) form = new StageForms.Form(null, null, null, null, null, null, null, null);
                var sources = visible(available, inputs);
                String sql = StageForms.write(shape, sources, form);
                return Result.ok(new Composed(sql, inputs, StageForms.read(shape, sources, sql)));
            } catch (RuntimeException error) { return form(error); }
        });
    }

    public record ResultRename(Recipe recipe, String before, String after) {}

    /** Propose the whole graph at once. Every affected statement is parsed in its original scope. */
    public Result<Recipe> renameResult(Scope scope, ResultRename request) {
        if (request == null || request.before() == null || request.after() == null) return invalid("rename");
        var recipe = request.recipe();
        String before = request.before(), after = request.after();
        return check(scope,recipe).then(ignored -> {
            try {
                var schemas = new LinkedHashMap<String, dev.mars.jtable.core.schema.TableSchema>();
                for (var binding : recipe.bindings()) schemas.put(binding.alias(),binding.schema());
                var rewritten = new ArrayList<Recipe.Stage>();
                boolean found = false;
                for (var step : RecipePlan.compile(recipe).steps()) {
                    var stage = step.stage();
                    var inputs = stage.inputs();
                    String sql = stage.statement();
                    if (found && inputs.contains(before)) {
                        if (stage.viewId() != null) return invalid("pinned-view");
                        var visible = new LinkedHashMap<>(schemas);
                        visible.keySet().retainAll(inputs);
                        sql = PortableSql.rename(visible,sql,stage.types(),before,after);
                        inputs = inputs.stream().map(i -> i.equals(before) ? after : i).toList();
                    }
                    boolean rename = stage.name().equals(before);
                    found |= rename;
                    rewritten.add(stage.rewrite(rename ? after : stage.name(),inputs,sql));
                    schemas.put(stage.name(),step.plan().schema());
                }
                if (!found) return invalid("stage");
                var proposed = new Recipe(recipe.engine(),recipe.bindings(),rewritten,recipe.output(),recipe.outputConnection());
                return check(scope,proposed).map(ok -> proposed);
            } catch (RuntimeException failure) { return invalid("rename"); }
        });
    }

    public Result<Rewrite> rename(Scope scope, Recipe recipe, String stage, String before, String after) {
        return check(scope, recipe).then(ignored -> {
            try {
                var schemas = new LinkedHashMap<String, dev.mars.jtable.core.schema.TableSchema>();
                for (var binding : recipe.bindings()) schemas.put(binding.alias(), binding.schema());
                for (var step : RecipePlan.compile(recipe).steps()) {
                    var current = step.stage();
                    if (current.name().equals(stage) && current.inputs().contains(before) && current.viewId() == null) {
                        schemas.keySet().retainAll(current.inputs());
                        return Result.ok(new Rewrite(current.statement(),
                                PortableSql.rename(schemas, current.statement(), current.types(), before, after)));
                    }
                    schemas.put(current.name(), step.plan().schema());
                }
            } catch (RuntimeException failure) { return invalid("rename"); }
            return invalid("stage");
        });
    }

    /** input selects the alias to rewire when more than one input matches the publication. */
    public record BindViewInput(Recipe recipe, UUID viewId, int version, String input) {
        public BindViewInput(Recipe recipe, UUID viewId, int version) { this(recipe, viewId, version, null); }
    }

    /** Resolve an exact publication and propose an edit. No draft or business data is touched. */
    public Result<Recipe> bindView(Scope scope, BindViewInput request) {
        return service.check(scope, BIND, READ, (tx, policy) -> {
            if (request == null || request.viewId() == null || request.version() < 1 || request.recipe() == null)
                return invalid("view");
            var summary = tx.summary(scope.ns(), request.viewId());
            if (summary == null || summary.kind() != VIEW || summary.retired() || summary.latestVersion() < request.version())
                return missing();
            var ref = new VersionRef(new DefinitionId(request.viewId()), request.version());
            return tx.load(new NamespaceId(scope.ns()), ref).then(stored -> {
                var body = stored.envelope().body();
                var source = Recipe.parse(body.path("recipe").asText());
                return insertView(request, source, body.path("index").asInt()).then(proposed -> {
                    var primary = proposed.bindings().getFirst();
                    if (!valid(tx, scope, new Design("", "", primary.providerId(), primary.version(), proposed)))
                        return invalid("binding");
                    return inspect(proposed).map(ignored -> proposed);
                });
            });
        });
    }

    private static Result<Recipe> insertView(BindViewInput request, Recipe source, int index) {
        var recipe = request.recipe();
        var stages = new ArrayList<>(recipe.stages());
        if (!contracts(source).equals(contracts(recipe)) || index >= stages.size()
                || !source.stages().subList(0, index).equals(stages.subList(0, index)))
            return Result.invalid("incompatible-view", "viewId", "Match the published inputs and earlier stages first");
        var query = source.stages().get(index);
        var next = stages.get(index);
        boolean replace = request.viewId().equals(next.viewId());
        try {
            var pin = new Recipe.Stage(Recipe.StageKind.SQL, replace ? next.name() : query.name(),
                    query.inputs(), query.statement(), false, request.viewId(), request.version(),
                    query.parameters(), null, query.expectedSchema(), replace ? next.displayName() : query.displayName());
            if (replace) {
                if (request.input() != null) return invalid("input");
                stages.set(index, pin);
            } else {
                var shared = next.inputs().stream().filter(query.inputs()::contains).toList();
                if (next.viewId() != null || shared.isEmpty() || stages.stream().anyMatch(s -> request.viewId().equals(s.viewId())))
                    return Result.invalid("incompatible-view", "viewId", "The next stage needs a matching input and must be editable");
                if (request.input() == null && shared.size() > 1)
                    return Result.invalid("ambiguous-view-input", "input", "Choose which input of the next stage to replace");
                String before = request.input() == null ? shared.getFirst() : request.input();
                if (!shared.contains(before)) return invalid("input");
                var schemas = visible(RecipePlan.scope(recipe, index), next.inputs());
                String sql = PortableSql.rename(schemas, next.statement(), next.types(), before, pin.name());
                var inputs = next.inputs().stream().map(i -> i.equals(before) ? pin.name() : i).toList();
                stages.set(index, next.rewrite(next.name(), inputs, sql));
                stages.add(index, pin);
            }
            return Result.ok(new Recipe(recipe.engine(), recipe.bindings(), stages, recipe.output(), recipe.outputConnection()));
        } catch (IllegalArgumentException error) {
            return Result.invalid("incompatible-view", "viewId", "Check the input names and downstream SQL");
        }
    }

    public Result<Published> publish(Scope scope, String name, UUID pipeline, int version, String stage, int base) {
        return service.check(scope, PUBLISH, DESIGN, (tx, policy) -> {
            if (!validName(name) || version < 1 || pipeline == null || base < 0) return invalid("view");
            return Runs.resolve(tx, scope, pipeline, version).then(saved -> {
                var recipe = saved.recipe();
                if (recipe == null) return invalid("recipe");
                var plan = RecipePlan.compile(recipe);
                for (int i = 0; i < plan.steps().size(); i++) {
                    var step = plan.steps().get(i);
                    var query = step.stage();
                    if (!query.name().equals(stage) || query.kind() != Recipe.StageKind.SQL || query.viewId() != null) continue;
                    var ns = new NamespaceId(scope.ns());
                    var envelope = new Envelope(1, VIEW, JsonNodeFactory.instance.objectNode().put("category","Views")
                            .put("recipe", recipe.json()).put("index", i).put("description", stage));
                    var deps = List.of(new VersionRef(new DefinitionId(pipeline), version));
                    var existing = tx.find(ns, VIEW, name).orElseThrow();
                    if (existing.isPresent() != (base > 0)) return Result.conflict("view-version", null);
                    var result = existing.isEmpty() ? tx.create(ns, name, envelope, deps, "", service.actor().id())
                            : tx.revise(ns, existing.get().id(), base, envelope, deps, "", service.actor().id());
                    return result.map(value -> new Published(value.ref().definition().value(),
                            value.ref().version(), query, step.columns()));
                }
                return invalid("stage");
            });
        });
    }
}
