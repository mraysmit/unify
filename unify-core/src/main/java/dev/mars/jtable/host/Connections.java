package dev.mars.jtable.host;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.pipeline.execution.CsvPipeline.Reach;
import dev.mars.jtable.pipeline.execution.Endpoint;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Recipe.ConnectionPin;

import java.util.*;

import static dev.mars.jtable.definitions.DefinitionKind.CONNECTION;
import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;

/**
 * Versioned connections. Editors enter every setting. A credential is saved only as a reference, which the host
 * resolves inside the namespace when it opens the endpoint.
 */
public record Connections(Configuration service) {
    static final String CATEGORY = "Connections";

    public record ConnectionSettings(String name, String description, Endpoint endpoint) {
        ObjectNode body() {
            var body = JsonNodeFactory.instance.objectNode().put("category", CATEGORY).put("description", description)
                    .put("connector", endpoint.connector()).put("usage", endpoint.usage()).put("location", endpoint.location());
            if (endpoint.credential() != null) body.put("credential", endpoint.credential());
            if (endpoint.connectTimeoutMs() != null) body.put("connectTimeoutMs", endpoint.connectTimeoutMs());
            if (endpoint.readTimeoutMs() != null) body.put("readTimeoutMs", endpoint.readTimeoutMs());
            if (!endpoint.headers().isEmpty()) endpoint.headers().forEach(body.putArray("headers")::add);
            return body;
        }
    }

    private static Integer number(JsonNode value) { return value.isInt() ? value.intValue() : null; }

    /** The endpoint in a stored connection, or null for any other definition. */
    public static Endpoint endpoint(JsonNode body) {
        return !body.has("location") ? null : new Endpoint(body.path("connector").asText(), body.path("usage").asText(),
                body.path("location").asText(), body.path("credential").asText(null),
                number(body.path("connectTimeoutMs")), number(body.path("readTimeoutMs")),
                body.path("headers").valueStream().map(JsonNode::asText).toList());
    }

    /** The first problem in the settings, or null. This check performs no I/O. */
    static Result<ConnectionSettings> validate(ConnectionSettings value) {
        if (value == null) return invalid("connection");
        if (!validName(value.name())) return problem("name", "Enter a name of up to 100 characters");
        if (!validDescription(value.description())) return problem("description", "Use up to 2000 characters");
        if (value.endpoint() == null) return problem("connector", "Choose a connection type");
        var found = value.endpoint().problem();
        return found == null ? Result.ok(value) : problem(found.field(), found.message());
    }

    private static <T> Result<T> problem(String field, String message) {
        return Result.invalid("invalid-connection", field, message);
    }


    /** Settings alone by default. A live test opens the endpoint, reads no records and stores nothing. */
    public Result<Probe> check(Scope scope, ConnectionSettings value, boolean live, boolean get) {
        return service.check(scope, TEST_CONNECTION, READ, (tx, policy) -> validate(value)).then(valid -> {
            if (get && (!live || !valid.endpoint().connector().equals("HTTP_JSON"))) return invalid("get");
            if (!live) return Result.ok(new Probe("VALIDATE", true, "Settings are valid. The endpoint was not contacted", null));
            if (service.pipeline() == null) return Result.unavailable("Connection tests unavailable");
            try {
                return Result.ok(new Probe("TEST", true, service.pipeline().probe(scope.org(), scope.ns(), valid.endpoint(), get),
                        Reach.REACHABLE));
            } catch (java.io.IOException | IllegalArgumentException failure) {
                return Result.ok(Probe.failed(failure));
            }
        });
    }

    /** Creates a connection when {@code id} is null, otherwise revises it from the expected latest version. */
    public Result<Version> save(Scope scope, UUID id, long expected, ConnectionSettings value) {
        return service.check(scope, SAVE, DESIGN, (tx, policy) -> validate(value).then(valid -> {
            var ns = new NamespaceId(scope.ns());
            var envelope = new Envelope(1, CONNECTION, valid.body());
            String principal = service.actor().id();
            if (id == null) return tx.create(ns, valid.name(), envelope, List.of(), "", principal).map(Designs::describe);
            var current = tx.summary(scope.ns(), id);
            if (current == null || current.retired() || current.kind() != CONNECTION) return missing();
            if (current.latestVersion() != expected) return stale(current.latestVersion());
            var previous = tx.load(ns, new VersionRef(current.id(), current.latestVersion())).orElseThrow();
            if (!current.name().equals(valid.name())
                    || !valid.endpoint().connector().equals(previous.envelope().body().path("connector").asText())) return invalid("identity");
            return tx.revise(ns, current.id(), current.latestVersion(), envelope, List.of(), "", principal)
                    .map(Designs::describe);
        }));
    }

    static VersionRef ref(ConnectionPin pin) { return new VersionRef(new DefinitionId(pin.id()), pin.version()); }

    private static Endpoint load(Session tx, Scope scope, ConnectionPin pin) {
        var summary = tx.summary(scope.ns(), pin.id());
        if (summary == null || summary.retired() || summary.kind() != CONNECTION) return null;
        var stored = tx.load(summary.namespace(), ref(pin));
        var endpoint = stored.isOk() ? endpoint(stored.orElseThrow().envelope().body()) : null;
        return endpoint == null || endpoint.problem() != null ? null : endpoint;
    }

    /** The first problem with the connections in a recipe. Settings alone are checked, and nothing is opened. */
    static Result<Boolean> check(Session tx, Scope scope, Recipe recipe) {
        if (recipe == null) return Result.ok(true);
        var endpoints = new HashMap<ConnectionPin, Endpoint>();
        for (var pin : recipe.connections()) endpoints.put(pin, load(tx, scope, pin));
        return check(recipe, endpoints);
    }

    static Result<Boolean> check(Recipe recipe, Map<ConnectionPin, Endpoint> endpoints) {
        var files = new HashMap<String, String>();
        for (var binding : recipe.bindings()) {
            var pin = binding.connection();
            if (pin == null && binding.connector().remoteDatabase())
                return problem("connection", "Choose a saved database connection for " + binding.alias());
            if (pin == null) continue;
            String format = binding.connector().format();
            var found = check(endpoints.get(pin.saved()), format, false, pin, binding.alias());
            if (!found.isOk()) return found;
            var endpoint = endpoints.get(pin.saved());
            if (endpoint.connector().equals("FILE")) files.put(file(endpoint, pin.resource()), binding.alias());
        }
        var pin = recipe.outputConnection();
        var output = recipe.destination();
        if (pin == null && output.remoteDatabase()) return problem("connection", "Choose a saved database connection for the output");
        var endpoint = pin == null ? null : endpoints.get(pin.saved());
        var found = pin == null ? Result.ok(true) : check(endpoint, output.format(), true, pin, "the output");
        if (!found.isOk() || output.database()) return found;
        // Without a name, a replaced file is called output and a new file takes the run identifier.
        String name = pin != null && pin.resource() != null ? pin.resource()
                : Boolean.TRUE.equals(output.replace()) ? "output." + output.format().toLowerCase(Locale.ROOT) : null;
        if (name == null) return found;
        String target = endpoint == null ? name : file(endpoint, name);
        if (files.containsKey(target)) return problem("connection", "The output would use the same file as "
                + files.get(target) + ". Enter another file name");
        // Readers without a connection use these names in the namespace directory.
        if (target.matches("(input|reader-[^/]*)\\.[a-z]+"))
            return problem("connection", "That file name is reserved for readers without a connection. Enter another file name");
        return found;
    }

    private static Result<Boolean> check(Endpoint endpoint, String format, boolean output, ConnectionPin pin, String target) {
        if (endpoint == null || !endpoint.serves(format, output))
            return problem("connection", "Choose a connection for " + target + " that supports " + format + " and this direction");
        String found = output ? endpoint.unusable(format, true, pin.resource()) : endpoint.sourceProblem(format, pin);
        return found == null ? Result.ok(true) : problem("connection", "Check the connection for " + target + ". " + found);
    }

    /** Letter case is ignored because some file systems ignore it. */
    private static String file(Endpoint endpoint, String resource) {
        return String.join("/", endpoint.file(resource)).toLowerCase(Locale.ROOT);
    }

    /** Resolves pins for one execution, after {@link #check} has accepted the recipe. */
    static Map<ConnectionPin, Endpoint> endpoints(Session tx, Scope scope, Recipe recipe) {
        var result = new LinkedHashMap<ConnectionPin, Endpoint>();
        if (recipe != null) for (var pin : recipe.connections()) result.put(pin, load(tx, scope, pin));
        return result;
    }
}
