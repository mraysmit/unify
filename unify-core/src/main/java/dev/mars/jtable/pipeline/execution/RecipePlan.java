package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import dev.mars.jtable.pipeline.selection.ShapeClass;
import dev.mars.jtable.sql.PortableSql;
import dev.mars.jtable.sql.StageForms;

import java.util.*;

/** Ordered stage compilation. A step sees only its explicit inputs, including earlier stage names. */
public record RecipePlan(List<Step> steps, List<Column> output, ShapeClass shape) {
    public record Origin(String alias, UUID providerId, int version, String column) {}
    public record Column(String name, LogicalType type, boolean nullable, List<Origin> origins) {}
    /** A side of a join whose keys must not repeat. */
    public record Unique(String input, PortableSql.Plan repeated) {}
    public record Step(Stage stage, PortableSql.Plan plan, List<Column> columns, List<Object> arguments, List<Unique> unique) {
        public Step { arguments = Collections.unmodifiableList(new ArrayList<>(arguments)); }
    }

    /** Fields visible to the stage at {@code position}. Later stages can be incomplete. */
    public static SequencedMap<String, TableSchema> scope(Recipe recipe, int position) {
        var schemas = new LinkedHashMap<String, TableSchema>();
        for (var binding : recipe.bindings()) schemas.put(binding.alias(), binding.schema());
        for (var stage : recipe.stages().subList(0, position)) {
            var inputs = new LinkedHashMap<>(schemas);
            inputs.keySet().retainAll(stage.inputs());
            schemas.put(stage.name(), query(stage, inputs).schema());
        }
        return schemas;
    }

    private static PortableSql.Plan query(Stage stage, Map<String, TableSchema> inputs) {
        try {
            var plan = PortableSql.compile(inputs, stage.statement(), stage.types());
            var expected = stage.expectedSchema();
            var actual = plan.schema();
            if (!expected.isEmpty() && expected.size() != actual.size())
                throw new PortableSql.QueryProblem("Expected " + expected.size() + " columns but found " + actual.size());
            for (int i = 0; i < expected.size(); i++) {
                var field = expected.get(i);
                var column = actual.column(i);
                if (!column.name().equals(field.name()) || column.type() != field.type() || column.nullable() != field.nullable())
                    throw new PortableSql.QueryProblem("Column " + (i + 1) + " (" + column.name()
                            + ") does not match the expected name, type or nullability");
            }
            return plan;
        }
        catch (PortableSql.QueryProblem problem) { throw new PortableSql.QueryProblem(stage.name() + ": " + problem.getMessage()); }
    }

    private static List<Object> arguments(Stage stage) {
        var result = new ArrayList<Object>();
        for (var parameter : stage.parameters()) {
            try { result.add(parameter.argument()); }
            catch (RuntimeException invalid) {
                throw new PortableSql.QueryProblem(stage.name() + ": Check the value of parameter " + parameter.name());
            }
        }
        return result;
    }

    private static List<Unique> unique(Stage stage, Map<String, TableSchema> inputs) {
        if (stage.relationship() == null) return List.of();
        var form = stage.parameters().isEmpty() ? StageForms.read(StageForms.Shape.JOIN, inputs, stage.statement()) : null;
        if (form == null) throw new PortableSql.QueryProblem(stage.name() + ": An expected relationship needs plain key pairs in the join");
        var result = new ArrayList<Unique>();
        if (stage.relationship() != Relationship.MANY_TO_ONE) result.add(new Unique(form.left(),
                StageForms.repeated(form.left(), inputs.get(form.left()), form.keys().stream().map(StageForms.Key::left).toList())));
        if (stage.relationship() != Relationship.ONE_TO_MANY) result.add(new Unique(form.right(),
                StageForms.repeated(form.right(), inputs.get(form.right()), form.keys().stream().map(StageForms.Key::right).toList())));
        return result;
    }

    public static RecipePlan compile(Recipe recipe) {
        var schemas = new LinkedHashMap<String, TableSchema>();
        var lineage = new HashMap<String, Map<String, List<Origin>>>();
        for (var binding : recipe.bindings()) {
            if (schemas.putIfAbsent(binding.alias(), binding.schema()) != null) throw invalid();
            var fields = new HashMap<String, List<Origin>>();
            for (var f : binding.fields()) {
                fields.put(f.name(), List.of(new Origin(binding.alias(), binding.providerId(), binding.version(), f.name())));
            }
            lineage.put(binding.alias(), fields);
        }
        List<Step> steps = new ArrayList<>();
        int joins = 0;
        boolean aggregate = false, ordered = false;
        for (var stage : recipe.stages()) {
            if (schemas.containsKey(stage.name())) throw invalid();
            var scope = new LinkedHashMap<String, TableSchema>();
            for (var input : stage.inputs()) {
                if (!schemas.containsKey(input)) throw invalid();
                scope.put(input, schemas.get(input));
            }
            var plan = query(stage, scope);
            var traits = plan.traits();
            switch (stage.kind()) {
                case SQL -> { }
                case JOIN -> {
                    if (scope.size() != 2 || traits.joins() != 1 || traits.aggregate()) throw invalid();
                }
                case VALIDATION -> {
                    if (scope.size() != 1 || !plan.filterOnly()
                            || !plan.schema().columns().equals(scope.values().iterator().next().columns())) throw invalid();
                }
                case OUTPUT, TRANSFORMATION -> {
                    if (scope.size() != 1 || traits.joins() != 0 || traits.aggregate()
                            || (stage.kind() == StageKind.OUTPUT && stage != recipe.stages().getLast())) throw invalid();
                }
            }
            var columns = new ArrayList<Column>();
            var fields = new HashMap<String, List<Origin>>();
            for (int i = 0; i < plan.schema().size(); i++) {
                var c = plan.schema().column(i);
                var origins = plan.origins().get(i).stream()
                        .flatMap(source -> lineage.get(source.input()).get(source.column()).stream())
                        .distinct().sorted(Comparator.comparing(Origin::alias).thenComparing(Origin::column)).toList();
                fields.put(c.name(), origins);
                columns.add(new Column(c.name(), c.type(), c.nullable(), origins));
            }
            schemas.put(stage.name(), plan.schema());
            lineage.put(stage.name(), fields);
            steps.add(new Step(stage, plan, List.copyOf(columns), arguments(stage), unique(stage, scope)));
            joins += traits.joins();
            aggregate |= traits.aggregate();
            ordered |= traits.ordered();
        }
        return new RecipePlan(List.copyOf(steps), steps.getLast().columns(), ShapeClass.classify(joins, aggregate, false, ordered));
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid stage shape, alias or dependency");
    }
}
