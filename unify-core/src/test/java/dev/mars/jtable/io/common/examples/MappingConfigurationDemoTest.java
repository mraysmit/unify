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
package dev.mars.jtable.io.common.examples;

import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.io.PrintStream;

import static org.junit.jupiter.api.Assertions.assertTrue;

class MappingConfigurationDemoTest {
    @Test
    void executableExampleRoundTripsMappingsAndPrintsTheTwoRows() {
        var original = System.out;
        var bytes = new ByteArrayOutputStream();
        try (var output = new PrintStream(bytes)) {
            System.setOut(output);
            MappingConfigurationDemo.main(new String[0]);
        } finally {
            System.setOut(original);
        }
        String text = bytes.toString();
        assertTrue(text.contains("Added 2 rows to the table"));
        assertTrue(text.contains("MappingConfiguration demonstration completed successfully"));
    }
}
