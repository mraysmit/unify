package dev.mars.jtable.pipeline.execution;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.*;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.Connector;

import java.util.*;

/** A versioned definition holds contracts, statements and non-secret defaults. */
public record Recipe(String engine, List<Binding> bindings, List<Stage> stages, Connector output,
                     @JsonInclude(JsonInclude.Include.NON_NULL) ConnectionPin outputConnection) {
    public Recipe(String engine, List<Binding> bindings, List<Stage> stages, Connector output) {
        this(engine, bindings, stages, output, null);
    }
    public Recipe(String engine, List<Binding> bindings, List<Stage> stages) {
        this(engine, bindings, stages, null);
    }
    /**
     * One exact saved connection and its file, table, source query or HTTP request path.
     * A missing pin uses the deployment's settings for the reader or output.
     */
    public record ConnectionPin(UUID id, int version, @JsonInclude(JsonInclude.Include.NON_NULL) String resource,
                                @JsonInclude(JsonInclude.Include.NON_NULL) SourceQuery query) {
        public ConnectionPin(UUID id, int version) { this(id, version, null); }
        public ConnectionPin(UUID id, int version, String resource) { this(id, version, resource, null); }
        public ConnectionPin {
            resource = resource == null || resource.isBlank() ? null : resource.strip();
            if (id == null || version < 1 || resource != null && (resource.length() > 1000 || query != null))
                throw new IllegalArgumentException("Invalid connection");
        }
        /** The saved version alone, whatever each source uses there. */
        public ConnectionPin saved() { return new ConnectionPin(id, version); }
    }
    public Connector destination() { return output == null ? Connector.CSV : output; }
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS);
    public enum StageKind { TRANSFORMATION, JOIN, SQL, VALIDATION, OUTPUT }
    public record Field(String name, LogicalType type, boolean nullable) {}
    /** Typed input owned by a single operation. A recipe can serialize only its declaration. */
    public static final class RuntimeValue {
        private final Object argument;
        private RuntimeValue(Object argument) { this.argument = argument; }
        @Override public String toString() { return "[redacted]"; }
    }

    /** Declarations for the question marks in a statement, in order. */
    public record Parameter(String name, LogicalType type, String value,
                            @JsonInclude(JsonInclude.Include.NON_DEFAULT) Boolean sensitive,
                            @com.fasterxml.jackson.annotation.JsonIgnore RuntimeValue runtime) {
        public Parameter(String name, LogicalType type, String value, Boolean sensitive) {
            this(name, type, value, sensitive, null);
        }
        public Parameter(String name, LogicalType type, String value) { this(name, type, value, false); }
        public Parameter {
            sensitive = Boolean.TRUE.equals(sensitive);
            if (sensitive && value != null) throw new IllegalArgumentException("Sensitive parameters cannot have defaults");
            if (!sensitive && runtime != null) throw new IllegalArgumentException("Unexpected runtime value");
            if (name == null || name.isBlank() || name.length() > 100 || type == null || value != null && value.length() > 4096)
                throw new IllegalArgumentException("Invalid parameter");
        }
        public Parameter bind(String text) {
            var supplied = new Parameter(name, type, text);
            var argument = supplied.argument();
            return sensitive ? new Parameter(name, type, null, true, new RuntimeValue(argument)) : supplied;
        }
        public Object argument() {
            if (runtime != null) return runtime.argument;
            return value == null ? null : ValueNormalizer.fromText(value, ColumnDefinition.nullable(name, type));
        }
    }

    public boolean requiresSensitiveInputs() {
        return stages.stream().anyMatch(s -> s.parameters().stream().anyMatch(Parameter::sensitive))
                || bindings.stream().anyMatch(b -> b.connection() != null && b.connection().query() != null &&
                        b.connection().query().parameters().stream().anyMatch(Parameter::sensitive));
    }
    /** What the author expects of the keys in a join. A repeated key on a "one" side fails the stage. */
    public enum Relationship { ONE_TO_ONE, ONE_TO_MANY, MANY_TO_ONE }
    public record Binding(String alias, UUID providerId, int version, List<Field> fields, Connector source,
                          @JsonInclude(JsonInclude.Include.NON_NULL) ConnectionPin connection,
                          @JsonInclude(JsonInclude.Include.NON_NULL) String displayName) {
        public Binding(String alias, UUID providerId, int version, List<Field> fields, Connector source, ConnectionPin connection) {
            this(alias, providerId, version, fields, source, connection, null);
        }
        public Binding(String alias, UUID providerId, int version, List<Field> fields, Connector source) {
            this(alias, providerId, version, fields, source, null);
        }
        public Binding(String alias, UUID providerId, int version, List<Field> fields) {
            this(alias, providerId, version, fields, null);
        }
        /** The data contract alone. Where the records come from does not change a published query. */
        public Binding contract() { return new Binding(alias, providerId, version, fields, source); }
        public Connector connector() { return source == null ? Connector.CSV : source; }
        public Binding {
            fields = List.copyOf(fields);
            if (providerId == null || version < 1 || fields.isEmpty() || fields.size() > 128)
                throw new IllegalArgumentException("Invalid binding");
            check(alias);
            checkDisplayName(displayName);
            if (source != null) source.validate(false);
        }
        public TableSchema schema() {
            return TableSchema.of(fields.stream().map(f -> new ColumnDefinition(f.name(), f.type(), f.nullable())).toList());
        }
    }
    public record Stage(StageKind kind, String name, List<String> inputs, String statement, boolean rejectInvalid,
                        UUID viewId, Integer viewVersion, @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Parameter> parameters,
                        @JsonInclude(JsonInclude.Include.NON_NULL) Relationship relationship,
                        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<Field> expectedSchema,
                        @JsonInclude(JsonInclude.Include.NON_NULL) String displayName) {
        public Stage(StageKind kind, String name, List<String> inputs, String statement, boolean rejectInvalid,
                     UUID viewId, Integer viewVersion, List<Parameter> parameters, Relationship relationship) {
            this(kind, name, inputs, statement, rejectInvalid, viewId, viewVersion, parameters, relationship, null, null);
        }
        public Stage(StageKind kind, String name, List<String> inputs, String statement, boolean rejectInvalid,
                     UUID viewId, Integer viewVersion) {
            this(kind, name, inputs, statement, rejectInvalid, viewId, viewVersion, null, null);
        }
        public Stage rewrite(String name, List<String> inputs, String statement) {
            return new Stage(kind, name, inputs, statement, rejectInvalid, viewId, viewVersion, parameters, relationship, expectedSchema, displayName);
        }
        public Stage pinned(UUID view) {
            return new Stage(kind, name, inputs, statement, rejectInvalid, view, viewVersion, parameters, relationship, expectedSchema, displayName);
        }
        public List<LogicalType> types() { return parameters.stream().map(Parameter::type).toList(); }
        public Stage {
            parameters = parameters == null ? List.of() : List.copyOf(parameters);
            expectedSchema = expectedSchema == null ? List.of() : List.copyOf(expectedSchema);
            check(name);
            checkDisplayName(displayName);
            Objects.requireNonNull(kind);
            inputs = List.copyOf(inputs);
            if (inputs.isEmpty() || inputs.size() > 16 || new HashSet<>(inputs).size() != inputs.size()
                    || (rejectInvalid && kind != StageKind.VALIDATION) || parameters.size() > 32
                    || expectedSchema.size() > 128 || (!expectedSchema.isEmpty() && kind != StageKind.SQL)
                    || (relationship != null && kind != StageKind.JOIN)
                    || (viewId == null) != (viewVersion == null) || (viewId != null && (viewVersion < 1 || kind != StageKind.SQL)))
                throw new IllegalArgumentException("Invalid stage");
        }
    }
    public Recipe {
        if (outputConnection != null && outputConnection.query() != null)
            throw new IllegalArgumentException("A source query cannot be used for output");
        if (output != null) output.validate(true);
        bindings = List.copyOf(bindings);
        stages = List.copyOf(stages);
        if (!Set.of("sqlite", "duckdb").contains(engine) || bindings.isEmpty() || bindings.size() > 16
                || stages.isEmpty() || stages.size() > 24 || stages.getLast().kind() != StageKind.OUTPUT)
            throw new IllegalArgumentException("Invalid pipeline");
    }
    /** Distinct connections in binding order, followed by the output connection. */
    public List<ConnectionPin> connections() {
        var pins = new LinkedHashSet<ConnectionPin>();
        for (var binding : bindings) if (binding.connection() != null) pins.add(binding.connection().saved());
        if (outputConnection != null) pins.add(outputConnection.saved());
        return List.copyOf(pins);
    }
    private static void checkDisplayName(String name) {
        if (name != null && (name.isBlank() || name.length() > 100 || name.chars().anyMatch(Character::isISOControl)))
            throw new IllegalArgumentException("Invalid stage name");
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

    static final class MissingSample extends java.io.IOException {
        final String alias;
        MissingSample(String alias) { super("Missing sample"); this.alias = alias; }
    }

    Map<String, String> samples(String text, java.util.function.Predicate<String> needed) throws java.io.IOException {
        if (bindings.size() == 1) return Map.of(bindings.getFirst().alias(), text);
        var node = JSON.readTree(text);
        if (node == null || !node.isObject()) throw new java.io.IOException("Not a JSON object");
        var result = new HashMap<String, String>();
        for (var binding : bindings) {
            var csv = node.path(binding.alias());
            if (csv.isMissingNode() && !needed.test(binding.alias())) continue;
            if (!csv.isTextual()) throw new MissingSample(binding.alias());
            result.put(binding.alias(), csv.textValue());
        }
        if (node.size() != result.size()) throw new java.io.IOException("Unknown sample");
        return result;
    }
}
