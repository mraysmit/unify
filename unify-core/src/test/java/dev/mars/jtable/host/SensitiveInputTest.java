package dev.mars.jtable.host;

import dev.mars.jtable.pipeline.execution.Recipe;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;

class SensitiveInputTest {
    private final Recipe recipe = Recipe.parse("""
            {"engine":"sqlite","bindings":[{"alias":"Entries","providerId":"2b134e26-9f19-4377-818f-98e891ef4572",
              "version":1,"fields":[{"name":"id","type":"INT32","nullable":false}],"source":{"format":"SQLITE"},
              "connection":{"id":"8c744e88-85bc-41a0-aec4-f165cdf52ffc","version":1,
                "query":{"statement":"select id from entries where id > ?",
                  "parameters":[{"name":"minimum","type":"INT32","sensitive":true}]}}}],
             "stages":[{"kind":"OUTPUT","name":"Report","inputs":["Entries"],
               "statement":"select id from Entries where id < ?",
               "parameters":[{"name":"maximum","type":"INT32","sensitive":true}]}]}
            """);

    @Test void resolvedArgumentsAreTypedButNeverBecomeSerializableDefaults() {
        var bound = RunParameter.apply(recipe,List.of(new RunParameter("Entries","minimum","784312"),
                new RunParameter("Report","maximum","998745")));
        assertEquals(List.of(784312),bound.bindings().getFirst().connection().query().arguments());
        assertEquals(998745,bound.stages().getFirst().parameters().getFirst().argument());
        assertFalse(bound.toString().contains("784312"));
        assertFalse(bound.toString().contains("998745"));
        assertEquals(recipe.json(),bound.json());
        assertTrue(Recipe.parse(bound.json()).requiresSensitiveInputs());
    }

    @Test void missingAndInvalidValuesCannotRunOrEnterDiagnostics() {
        var valid = new RunParameter("Report","maximum","998745");
        assertThrows(IllegalArgumentException.class, () -> RunParameter.apply(recipe,List.of(valid)));
        for (var value : new String[]{null,"","private-canary"}) {
            var bad = new RunParameter("Entries","minimum",value);
            var error = assertThrows(IllegalArgumentException.class, () -> RunParameter.apply(recipe,List.of(valid,bad)));
            assertFalse(error.getMessage().contains("private-canary"));
            assertNull(error.getCause());
        }
    }
}
