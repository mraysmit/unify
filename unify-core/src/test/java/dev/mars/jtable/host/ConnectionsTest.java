package dev.mars.jtable.host;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Connections.ConnectionSettings;
import dev.mars.jtable.io.common.stream.Connector;
import dev.mars.jtable.pipeline.execution.Endpoint;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import dev.mars.jtable.core.schema.LogicalType;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ConnectionsTest {
    private static ConnectionSettings settings(String connector, String usage, String location) {
        return new ConnectionSettings("Market", "", new Endpoint(connector, usage, location, null, null, null));
    }

    private static String field(ConnectionSettings value) {
        return Connections.validate(value) instanceof Result.Invalid<?>(var issues) ? issues.getFirst().location() : null;
    }

    @Test void validatesSettingsWithoutContactingAnything() {
        assertNull(field(settings("FILE", "BOTH", "feeds/daily")));
        assertEquals("connector", field(settings("CSV", "READ", ".")));
        assertEquals("connector", field(new ConnectionSettings("Market", "", null)));
        assertEquals("usage", field(settings("HTTP_JSON", "WRITE", "https://example.com")));
        assertEquals("name", field(new ConnectionSettings(" ", "", settings("FILE", "READ", ".").endpoint())));
        assertEquals("description", field(new ConnectionSettings("Market", null, settings("FILE", "READ", ".").endpoint())));
        assertEquals("connection", field(null));
        var refused = Connections.validate(settings("HTTP_JSON", "READ", "https://user:secret@example.com/"));
        assertFalse(refused.isOk());
        assertFalse(refused.toString().contains("secret"));
    }

    @Test void storedSettingsKeepOnlyWhatWasEntered() {
        var full = new ConnectionSettings("Rates", "Daily", new Endpoint("HTTP_JSON", "READ", "https://example.com/v1",
                "workspace/rates", 500, 900, List.of("Accept-Language","X-Request-ID")));
        assertEquals(full.endpoint(), Connections.endpoint(full.body()));
        var plain = settings("FILE", "READ", "feeds");
        assertEquals(plain.endpoint(), Connections.endpoint(plain.body()));
        assertFalse(plain.body().has("credential"));
        assertFalse(plain.body().has("headers"));
        assertNull(Connections.endpoint(com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("connector", "CSV")));
    }

    @Test void fileConnectionsServeEveryDocumentFormatInTheirDirection() {
        for (String format : List.of("CSV", "JSON", "XML")) {
            assertTrue(settings("FILE", "READ", ".").endpoint().serves(format, false));
            assertFalse(settings("FILE", "READ", ".").endpoint().serves(format, true));
            assertTrue(settings("FILE", "BOTH", ".").endpoint().serves(format, true));
        }
        assertFalse(settings("FILE", "BOTH", ".").endpoint().serves("H2", false));
        assertFalse(settings("SQLITE", "BOTH", ".").endpoint().serves("H2", false));
        assertTrue(settings("H2", "WRITE", ".").endpoint().serves("H2", true));
    }

    private static final ConnectionPin MARKET = new ConnectionPin(new UUID(2, 2), 3), ARCHIVE = new ConnectionPin(new UUID(3, 3), 1);

    private static ConnectionPin use(ConnectionPin pin, String resource) { return new ConnectionPin(pin.id(), pin.version(), resource); }

    private static String refusal(ConnectionPin in, ConnectionPin out, String reads, String writes) {
        var found = Connections.check(recipe(in, out), Map.of(MARKET, settings("FILE", "READ", reads).endpoint(),
                ARCHIVE, settings("FILE", "BOTH", writes).endpoint()));
        return found instanceof Result.Invalid<?>(var issues) ? issues.getFirst().message() : null;
    }

    @Test void eachUseNamesASafeFile() {
        assertNull(refusal(use(MARKET, "a.csv"), use(ARCHIVE, "b.json"), "feeds", "feeds"));
        assertNull(refusal(use(MARKET, "a.csv"), ARCHIVE, "feeds", "feeds"));
        assertTrue(refusal(MARKET, ARCHIVE, "feeds", "feeds").startsWith("Check the connection for Prices. Enter a file name that ends in .csv"));
        assertTrue(refusal(use(MARKET, "a.csv"), use(ARCHIVE, "b.csv"), "feeds", "feeds").startsWith("Check the connection for the output."));
        assertTrue(refusal(use(MARKET, "a.csv"), use(MARKET, "b.json"), "feeds", "feeds").contains("for the output that supports JSON"));
        assertTrue(refusal(use(new ConnectionPin(new UUID(9, 9), 1), "a.csv"), null, "feeds", "feeds").contains("for Prices"));
        for (var reserved : List.of("input.json", "Reader-1.json"))
            assertTrue(refusal(null, use(ARCHIVE, reserved), "feeds", ".").contains("reserved"), reserved);
        assertNull(refusal(null, use(ARCHIVE, "input.json"), "feeds", "feeds"));
    }

    @Test void anOutputNeverReplacesItsOwnSource() {
        var json = recipe(use(MARKET, "daily/A.json"), use(ARCHIVE, "a.json"));
        var source = json.bindings().getFirst();
        var same = new Recipe("sqlite", List.of(new Binding(source.alias(), source.providerId(), 1, source.fields(), Connector.of("JSON"),
                source.connection())), json.stages(), json.output(), json.outputConnection());
        var found = Connections.check(same, Map.of(MARKET, settings("FILE", "READ", "feeds").endpoint(),
                ARCHIVE, settings("FILE", "WRITE", "feeds/daily").endpoint()));
        assertTrue(found instanceof Result.Invalid<?>(var issues) && issues.getFirst().message().contains("same file as Prices"));

        // A replaced output without a name is called output, with or without a connection.
        var replace = new Connector("CSV", null, null, null, null, null, null, null, null, null, null, null, null, null, true);
        for (var target : java.util.Arrays.asList(ARCHIVE, null)) for (var output : List.of(replace, Connector.CSV)) {
            var plain = recipe(use(MARKET, "Output.csv"), target);
            var again = Connections.check(new Recipe("sqlite", plain.bindings(), plain.stages(), output, target),
                    Map.of(MARKET, settings("FILE", "READ", ".").endpoint(), ARCHIVE, settings("FILE", "WRITE", ".").endpoint()));
            assertEquals(output != replace, again.isOk());
        }
    }

    private static Recipe recipe(ConnectionPin in, ConnectionPin out) {
        var binding = new Binding("Prices", new UUID(1, 1), 1, List.of(new Field("id", LogicalType.STRING, false)), null, in);
        return new Recipe("sqlite", List.of(binding), List.of(new Stage(StageKind.SQL, "Named", List.of("Prices"),
                "select id from Prices", false, null, null), new Stage(StageKind.OUTPUT, "Report", List.of("Named"),
                "select id from Named", false, null, null)), Connector.of("JSON"), out);
    }

    @Test void pinsSurviveStorageAndLeaveExistingRecipesUnchanged() {
        var market = use(MARKET, "a.csv");
        var archive = ARCHIVE;
        var plain = recipe(null, null);
        assertFalse(plain.json().contains("onnection"));
        assertEquals(plain, Recipe.parse(plain.json()));
        var connected = recipe(market, archive);
        assertEquals(connected, Recipe.parse(connected.json()));
        var design = new Configuration.Design("Report", "", new UUID(1, 1), 1, connected);
        assertEquals(List.of(new UUID(1, 1), market.id(), archive.id()),
                Plans.pins(design).stream().map(p -> p.definition().value()).toList());
        assertEquals(List.of(MARKET), recipe(market, use(MARKET, "b.json")).connections());
        assertThrows(IllegalArgumentException.class, () -> new ConnectionPin(null, 1));
    }

    @Test void publishedQueryMatchesAcrossConnections() {
        var original = recipe(null, null);
        var moved = recipe(new ConnectionPin(new UUID(2, 2), 1), null);
        assertTrue(Plans.matches(moved, moved.stages().getFirst(), original, 0));
    }
}
