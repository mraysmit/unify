package dev.mars.jtable.host;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import dev.mars.jtable.pipeline.execution.SourceQuery;
import org.junit.jupiter.api.Test;

import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class RunParameterTest {
    private final Parameter limit = new Parameter("minimum", LogicalType.INT32, "1");
    private final ConnectionPin pin = new ConnectionPin(UUID.randomUUID(), 2, null,
            new SourceQuery("select id from trades where id >= ?", List.of(limit)));
    private final List<Field> fields = List.of(new Field("id", LogicalType.INT32, false));
    private final Recipe recipe = new Recipe("sqlite",
            List.of(new Binding("Trades", UUID.randomUUID(), 1, fields, null, pin)),
            List.of(new Stage(StageKind.SQL, "Chosen", List.of("Trades"), "select id from Trades where id >= ?",
                            false, null, null, List.of(limit), null, fields, "Selected rows"),
                    new Stage(StageKind.OUTPUT, "Report", List.of("Chosen"), "select * from Chosen", false, null, null)));

    @Test void scopedOverridesPreserveDeclarationsAndPins() {
        var copy = RunParameter.apply(recipe, List.of(new RunParameter("Trades", "minimum", "42"),
                new RunParameter("Chosen", "minimum", null)));
        var connection = copy.bindings().getFirst().connection();
        assertEquals(pin.saved(), connection.saved());
        assertEquals(List.of(42), connection.query().arguments());
        assertEquals(fields, copy.stages().getFirst().expectedSchema());
        assertEquals("Selected rows", copy.stages().getFirst().displayName());
        assertNull(copy.stages().getFirst().parameters().getFirst().argument());
        assertEquals(List.of(1), pin.query().arguments());
        assertEquals(1, recipe.stages().getFirst().parameters().getFirst().argument());
    }

    @Test void refuseDuplicatesUnknownNamesAndBadValuesWithoutEchoingInput() {
        var valid = new RunParameter("Chosen", "minimum", "2");
        for (var invalid : List.of(List.of(valid, valid), List.of(new RunParameter("Unknown", "minimum", "2")),
                List.of(new RunParameter("Chosen", "minimum", "private-value")),
                List.of(new RunParameter("Trades", "minimum", "2147483648")))) {
            var failure = assertThrows(IllegalArgumentException.class, () -> RunParameter.apply(recipe, invalid));
            assertFalse(failure.getMessage().contains("private-value"));
        }
    }
}
