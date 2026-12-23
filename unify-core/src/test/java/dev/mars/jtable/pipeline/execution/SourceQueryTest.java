package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class SourceQueryTest {
    private final Parameter limit = new Parameter("lower", LogicalType.INT32, "42");
    private final UUID id = UUID.randomUUID();

    @Test void typedValuesAndSqlSurviveSerializationWithoutAffectingDependencyPins() {
        var query = new SourceQuery("SELECT DISTINCT id AS code, name FROM people WHERE id >= ? AND name LIKE ? "
                + "OR name IS NOT NULL ORDER BY id DESC, name", List.of(limit, new Parameter("match", LogicalType.STRING, null)));
        assertNull(query.problem());
        assertEquals(Arrays.asList(42, null), query.arguments());
        var pin = new ConnectionPin(id, 2, null, query);
        var source = new Binding("Source", UUID.randomUUID(), 1, List.of(new Field("code", LogicalType.INT32, true)),
                dev.mars.jtable.io.common.stream.Connector.of("H2"), pin);
        var stages = List.of(new Stage(StageKind.OUTPUT, "Out", List.of("Source"), "SELECT code FROM Source", false, null, null));
        var plan = new Recipe("sqlite", List.of(source), stages);
        assertEquals(plan, Recipe.parse(plan.json()));
        assertEquals(List.of(new ConnectionPin(id, 2)), plan.connections());
        assertThrows(IllegalArgumentException.class, () -> new ConnectionPin(id, 2, "people", query));
        assertThrows(IllegalArgumentException.class, () -> new Recipe("sqlite", List.of(source), stages, null, pin));
        assertNotNull(new Endpoint("FILE","READ",".",null,null,null).sourceProblem("CSV",pin));
    }

    @Test void invalidQueriesAndParametersFailBeforeContactingTheDatabase() {
        for (String text : List.of("", "DELETE FROM people", "SELECT id INTO copy FROM people",
                "SELECT * FROM people; SELECT * FROM other", "SELECT * FROM people -- text",
                "SELECT * FROM people WHERE id = ?", "SELECT * FROM people WHERE id = 7",
                "SELECT * FROM people UNION SELECT * FROM other", "SELECT FILE_READ(?) FROM people",
                "SELECT * FROM CSVREAD(?)", "SELECT * FROM people ORDER BY RANDOM()",
                "SELECT * FROM people WHERE id IN (SELECT id FROM other)"))
            assertNotNull(new SourceQuery(text, List.of()).problem(), text);
        assertNotNull(new SourceQuery("SELECT * FROM people", List.of(limit)).problem());
        assertNotNull(new SourceQuery("SELECT FILE_READ(?) FROM people", List.of(limit)).problem());
        var invalid = new SourceQuery("SELECT * FROM people WHERE id = ?",
                List.of(new Parameter("id", LogicalType.INT32, "private-value")));
        assertEquals("Check the value of source parameter 1", invalid.problem());
    }

    @Test void onlyApprovedUniqueHttpHeaderNamesAreStored() {
        for (var headers : List.of(List.of("Accept","accept"), List.of("Authorization"), List.of("Cookie"),
                List.of("Host"), List.of("X-Request-ID: private-value"), List.of("User-Agent\r\nOther"))) {
            var problem = new Endpoint("HTTP_JSON","READ","https://example.org",null,null,null,headers).problem();
            assertEquals("headers", problem.field());
            assertFalse(problem.message().contains("private-value"));
        }
        assertNotNull(new Endpoint("H2","READ","jdbc:h2:db",null,null,null,List.of("Accept")).problem());
    }
}
