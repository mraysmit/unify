/*
 * Copyright 2025 Mark Andrew Ray-Smith Cityline Ltd
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package dev.mars.jtable.definitions;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class EnvelopeTest {
    @Test
    void mutableJsonCannotChangeAnEnvelope() {
        var input = new ObjectMapper().createObjectNode();
        input.putObject("child").put("key", "original");
        var envelope = new Envelope(1, DefinitionKind.SCHEMA, input);
        input.removeAll();
        ((ObjectNode) envelope.body().get("child")).removeAll();
        ((ObjectNode) envelope.toJson().get("body")).removeAll();
        assertEquals("original", envelope.body().path("child").path("key").asText());
    }

    @Test
    void onlyIntegralVersionTokensAreValid() {
        var json = new Envelope(1, DefinitionKind.SCHEMA, new ObjectMapper().createObjectNode()).toJson();
        assertEquals(1, Envelope.fromJson(json).envelopeVersion());
        assertThrows(IllegalArgumentException.class, () -> Envelope.fromJson(json.put("envelopeVersion", 1.9)));
        assertThrows(IllegalArgumentException.class, () -> Envelope.fromJson(json.put("envelopeVersion", 2147483648L)));
    }
}
