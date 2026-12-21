package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import dev.mars.jtable.pipeline.selection.ShapeClass;
import dev.mars.jtable.sql.PortableSql;

import java.util.*;

/** Ordered stage compilation. A step sees only its explicit inputs, including earlier stage names. */
public record RecipePlan(List<Step> steps, List<Column> output, ShapeClass shape) {
    public record Origin(String alias, UUID providerId, int version, String column) {}
    public record Column(String name, LogicalType type, boolean nullable, List<Origin> origins) {}
    public record Step(Stage stage, PortableSql.Plan plan, List<Column> columns) {}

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
            var plan = PortableSql.compile(scope, stage.statement(), List.of());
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
            steps.add(new Step(stage, plan, List.copyOf(columns)));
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
