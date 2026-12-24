package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.sql.PortableSql;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class SqlContractTest {
    private static final String ID = """
            {"name":"id","type":"INT32","nullable":false}""";
    private static final String NAME = """
            {"name":"name","type":"STRING","nullable":true}""";

    private Recipe recipe(String schema) {
        return Recipe.parse("""
                {"engine":"sqlite","bindings":[{"alias":"RowsIn","providerId":"00000000-0000-0000-0000-000000000001",
                "version":1,"fields":[%s,%s]}],"stages":[
                {"kind":"SQL","name":"Chosen","inputs":["RowsIn"],"statement":"select id, name from RowsIn",
                "expectedSchema":[%s]},
                {"kind":"OUTPUT","name":"Report","inputs":["Chosen"],"statement":"select * from Chosen"}]}
                """.formatted(ID, NAME, schema));
    }

    @Test void schemaIsCheckedDuringPlanningAndRetainedOnRename() {
        var plan = recipe(ID + "," + NAME);
        assertEquals(2, RecipePlan.compile(plan).output().size());
        var first = plan.stages().getFirst();
        var renamed = first.rewrite("Other",first.inputs(),first.statement());
        var copy = new Recipe("sqlite",plan.bindings(),List.of(renamed,plan.stages().getLast()));
        assertTrue(copy.json().contains("expectedSchema"));
        assertEquals(plan, Recipe.parse(plan.json()));
    }

    @Test void displayNamesAreIndependentOfAliases() {
        var source = recipe(ID + "," + NAME).json()
                .replace("\"alias\":\"RowsIn\"", "\"alias\":\"RowsIn\",\"displayName\":\"Incoming trades\"")
                .replace("\"name\":\"Chosen\"", "\"name\":\"Chosen\",\"displayName\":\"Daily trades\"");
        var plan = Recipe.parse(source);
        assertEquals(2, RecipePlan.compile(plan).output().size());
        var stage = plan.stages().getFirst();
        var renamed = stage.rewrite("Later", stage.inputs(), stage.statement());
        var copy = new Recipe("sqlite", plan.bindings(), List.of(renamed, plan.stages().getLast()));
        assertTrue(copy.json().contains("Daily trades"));
        assertTrue(copy.json().contains("Incoming trades"));
        assertThrows(IllegalArgumentException.class, () -> Recipe.parse(source.replace("Daily trades", "x".repeat(101))));
    }

    @Test void rejectWrongCountOrderNameTypeOrNullabilityEvenWithoutSamples() {
        for (var schema : List.of(ID, NAME + "," + ID, ID + "," + NAME.replace("name\":\"name", "name\":\"label"),
                ID + "," + NAME.replace("STRING","BOOLEAN"), ID + "," + NAME.replace("true","false"))) {
            var plan = recipe(schema);
            var error = assertThrows(PortableSql.QueryProblem.class, () -> RecipePlan.compile(plan));
            assertTrue(error.getMessage().contains("Chosen"));
            assertThrows(PortableSql.QueryProblem.class, () -> RecipePlan.scope(plan, 1));
        }
    }
}
