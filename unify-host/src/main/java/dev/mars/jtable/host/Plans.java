package dev.mars.jtable.host;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.pipeline.execution.*;
import dev.mars.jtable.sql.PortableSql;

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

    static List<VersionRef> pins(Design design) {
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
        for (var ref : pins(design)) {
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
        return true;
    }

    static boolean matches(Recipe recipe, Recipe.Stage step, Recipe source, int index) {
        var query = source.stages().get(index);
        return query.statement().equals(step.statement()) && query.inputs().equals(step.inputs())
                && source.bindings().equals(recipe.bindings()) && index == recipe.stages().indexOf(step)
                && source.stages().subList(0,index).equals(recipe.stages().subList(0,index));
    }

    static Result<Inspection> inspect(Recipe recipe) {
        if (recipe == null) return invalid("recipe");
        try {
            var plan = RecipePlan.compile(recipe);
            return Result.ok(new Inspection(plan.shape().name(), plan.output()));
        } catch (RuntimeException error) {
            String message = error.getMessage();
            return Result.invalid("invalid-plan", "recipe", message != null
                    && message.matches("Invalid (query|reference or type) at [a-z0-9 ,]+") ? message : "Invalid stage, type or input");
        }
    }

    public Result<Inspection> check(Scope scope, Recipe recipe) {
        return service.check(scope, SAVE, READ, (tx, policy) -> {
            if (recipe == null) return invalid("recipe");
            var primary = recipe.bindings().getFirst();
            if (!valid(tx, scope, new Design("", "", primary.providerId(), primary.version(), recipe))) return invalid("binding");
            return inspect(recipe);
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
                        sql = PortableSql.rename(visible,sql,List.of(),before,after);
                        inputs = inputs.stream().map(i -> i.equals(before) ? after : i).toList();
                    }
                    boolean rename = stage.name().equals(before);
                    found |= rename;
                    rewritten.add(new Recipe.Stage(stage.kind(),rename ? after : stage.name(),inputs,sql,
                            stage.rejectInvalid(),stage.viewId(),stage.viewVersion()));
                    schemas.put(stage.name(),step.plan().schema());
                }
                if (!found) return invalid("stage");
                var proposed = new Recipe(recipe.engine(),recipe.bindings(),rewritten,recipe.output());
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
                                PortableSql.rename(schemas, current.statement(), List.of(), before, after)));
                    }
                    schemas.put(current.name(), step.plan().schema());
                }
            } catch (RuntimeException failure) { return invalid("rename"); }
            return invalid("stage");
        });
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
