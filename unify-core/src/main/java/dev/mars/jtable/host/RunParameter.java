package dev.mars.jtable.host;

import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import dev.mars.jtable.pipeline.execution.SourceQuery;

import java.util.*;

/** Sensitivity comes from the pinned declaration, never from the submitting client. */
public record RunParameter(String stage, String name, String value) {
    @Override public String toString() { return "RunParameter[redacted]"; }
    private record Key(String stage, String name) {}

    static List<RunParameter> ordered(List<RunParameter> supplied) {
        if (supplied == null) return List.of();
        if (supplied.size() > (16 + 24) * 32) throw invalid();
        for (var p : supplied)
            if (p == null || p.stage == null || p.name == null || p.value != null && p.value.length() > 4096)
                throw invalid();
        return supplied.stream().sorted(Comparator.comparing(RunParameter::stage).thenComparing(RunParameter::name)).toList();
    }

    static Recipe apply(Recipe recipe, List<RunParameter> overrides) {
        if (overrides.isEmpty() && (recipe == null || !recipe.requiresSensitiveInputs())) return recipe;
        if (recipe == null) throw invalid();
        var values = new HashMap<Key, RunParameter>();
        for (var p : overrides)
            if (values.put(new Key(p.stage, p.name), p) != null) throw invalid();
        var used = new HashSet<Key>();
        var bindings = new ArrayList<Binding>();
        for (var binding : recipe.bindings()) {
            var pin = binding.connection();
            if (pin != null && pin.query() != null) {
                var query = new SourceQuery(pin.query().statement(),
                        bind(binding.alias(), pin.query().parameters(), values, used));
                binding = new Binding(binding.alias(), binding.providerId(), binding.version(), binding.fields(),
                        binding.source(), new ConnectionPin(pin.id(), pin.version(), null, query), binding.displayName());
            }
            bindings.add(binding);
        }
        var stages = recipe.stages().stream().map(s -> new Stage(s.kind(), s.name(), s.inputs(), s.statement(),
                s.rejectInvalid(), s.viewId(), s.viewVersion(), bind(s.name(), s.parameters(), values, used),
                s.relationship(), s.expectedSchema(), s.displayName())).toList();
        if (used.size() != values.size()) throw invalid();
        return new Recipe(recipe.engine(), bindings, stages, recipe.output(), recipe.outputConnection());
    }

    private static List<Parameter> bind(String stage, List<Parameter> declarations,
                                        Map<Key, RunParameter> values, Set<Key> used) {
        return declarations.stream().map(parameter -> {
            var key = new Key(stage, parameter.name());
            var override = values.get(key);
            if (parameter.sensitive() && (override == null || override.value == null || override.value.isEmpty()))
                throw new IllegalArgumentException("Supply every sensitive parameter for this operation.");
            if (override == null) return parameter;
            if (!used.add(key)) throw invalid();
            try { return parameter.bind(override.value); }
            catch (RuntimeException error) { throw invalid(); }
        }).toList();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Check the stage, parameter name and declared type. Supply each value once.");
    }
}
