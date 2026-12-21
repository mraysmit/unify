package dev.mars.jtable.pipeline.execution;

import com.fasterxml.jackson.databind.*;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.Connector;

import java.util.*;

/** A versioned definition contains only typed contracts and statements. Values belong to the operation. */
public record Recipe(String engine, List<Binding> bindings, List<Stage> stages, Connector output) {
    public Recipe(String engine, List<Binding> bindings, List<Stage> stages) {
        this(engine, bindings, stages, null);
    }
    public Connector destination() { return output == null ? Connector.CSV : output; }
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS);
    public enum StageKind { TRANSFORMATION, JOIN, SQL, VALIDATION, OUTPUT }
    public record Field(String name, LogicalType type, boolean nullable) {}
    public record Binding(String alias, UUID providerId, int version, List<Field> fields, Connector source) {
        public Binding(String alias, UUID providerId, int version, List<Field> fields) {
            this(alias, providerId, version, fields, null);
        }
        public Connector connector() { return source == null ? Connector.CSV : source; }
        public Binding {
            fields = List.copyOf(fields);
            if (providerId == null || version < 1 || fields.isEmpty() || fields.size() > 128)
                throw new IllegalArgumentException("Invalid binding");
            check(alias);
            if (source != null) source.validate(false);
        }
        public TableSchema schema() {
            return TableSchema.of(fields.stream().map(f -> new ColumnDefinition(f.name(), f.type(), f.nullable())).toList());
        }
    }
    public record Stage(StageKind kind, String name, List<String> inputs, String statement, boolean rejectInvalid,
                        UUID viewId, Integer viewVersion) {
        public Stage {
            check(name);
            Objects.requireNonNull(kind);
            inputs = List.copyOf(inputs);
            if (inputs.isEmpty() || inputs.size() > 16 || new HashSet<>(inputs).size() != inputs.size()
                    || (rejectInvalid && kind != StageKind.VALIDATION)
                    || (viewId == null) != (viewVersion == null) || (viewId != null && (viewVersion < 1 || kind != StageKind.SQL)))
                throw new IllegalArgumentException("Invalid stage");
        }
    }
    public Recipe {
        if (output != null) output.validate(true);
        bindings = List.copyOf(bindings);
        stages = List.copyOf(stages);
        if (!Set.of("sqlite", "duckdb").contains(engine) || bindings.isEmpty() || bindings.size() > 16
                || stages.isEmpty() || stages.size() > 24 || stages.getLast().kind() != StageKind.OUTPUT)
            throw new IllegalArgumentException("Invalid pipeline");
    }
    private static void check(String name) {
        if (name == null || !name.matches("[A-Za-z][A-Za-z0-9_]{0,62}")) throw new IllegalArgumentException("Invalid alias");
    }

    public static Recipe parse(String json) {
        if (json == null) return null;
        try { return JSON.readValue(json, Recipe.class); }
        catch (java.io.IOException e) { throw new IllegalArgumentException("Invalid processing definition"); }
    }
    public String json() {
        try { return JSON.writeValueAsString(this); }
        catch (java.io.IOException e) { throw new IllegalArgumentException("Invalid processing definition"); }
    }

    Map<String, String> samples(String text) throws java.io.IOException {
        if (bindings.size() == 1) return Map.of(bindings.getFirst().alias(), text);
        var node = JSON.readTree(text);
        if (!node.isObject() || node.size() != bindings.size()) throw new java.io.IOException("Missing samples");
        var result = new HashMap<String, String>();
        for (var binding : bindings) {
            var csv = node.path(binding.alias());
            if (!csv.isTextual()) throw new java.io.IOException("Missing sample");
            result.put(binding.alias(), csv.textValue());
        }
        return result;
    }
}
