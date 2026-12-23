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
package dev.mars.jtable.io.files.records;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.mars.jtable.core.table.TableCore;
import dev.mars.jtable.io.common.adapter.CSVTableAdapter;
import dev.mars.jtable.io.common.adapter.JSONTableAdapter;
import dev.mars.jtable.io.common.adapter.XMLTableAdapter;
import dev.mars.jtable.io.common.mapping.ColumnMapping;
import dev.mars.jtable.io.common.mapping.MappingConfiguration;
import dev.mars.jtable.io.files.csv.CSVMappingWriter;
import dev.mars.jtable.io.files.csv.CSVWriter;
import dev.mars.jtable.io.files.json.JSONWriter;
import dev.mars.jtable.io.files.xml.XMLWriter;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import javax.xml.parsers.DocumentBuilderFactory;

import static org.junit.jupiter.api.Assertions.*;

class FileExportTest {
    @TempDir Path dir;

    @Test
    void csvEscapesNamesAndValuesInBothPaths() throws Exception {
        var table = new TableCore();
        String name = "last, \"first\"";
        table.setColumns(new LinkedHashMap<>(Map.of(name, "string")));
        table.addRow(Map.of(name, "a\rb"));
        table.addRow(Map.of(name, "\"quoted\", test\nline"));
        table.addRow(Map.of(name, "\\N"));
        table.addRow(Map.of(name, ""));
        table.addRow(java.util.Collections.singletonMap(name, null));
        var plain = dir.resolve("plain.csv");
        var mapped = dir.resolve("mapped.csv");
        new CSVWriter().writeToCSV(new CSVTableAdapter(table), plain.toString(), true);
        new CSVMappingWriter().writeToCSV(table, new MappingConfiguration().setSourceLocation(mapped.toString())
                .addColumnMapping(new ColumnMapping(name, name, "string")).setOption("withHeaderRow", true));
        assertEquals(Files.readString(plain), Files.readString(mapped));
        try (var csv = new CsvRecordSource(Files.newBufferedReader(plain))) {
            assertEquals(name, csv.schema().column(0).name());
            var batch = csv.nextBatch();
            assertEquals(5, batch.rowCount());
            assertEquals("\\N", batch.value(2, 0));
            assertEquals("", batch.value(3, 0));
            assertNull(batch.value(4, 0));
            assertEquals("a\rb", batch.value(0, 0));
            assertEquals("\"quoted\", test\nline", batch.value(1, 0));
        }
    }

    @Test
    void jsonRespectsTypesAndSurfacesIoErrors() throws Exception {
        var table = new TableCore();
        table.setColumns(new LinkedHashMap<>(Map.of("id", "string", "flag", "string", "empty", "string",
                "count", "int", "missing", "string")));
        table.addRow(Map.of("id", "00042", "flag", "TRUE", "empty", "", "count", "2"));
        table.setValue(0, "missing", null);
        var out = dir.resolve("rows.json");
        var adapter = new JSONTableAdapter(table);
        var writer = new JSONWriter();
        writer.writeToJSON(adapter, out.toString(), false);
        var row = new ObjectMapper().readTree(out.toFile()).get(0);
        assertEquals("00042", row.get("id").textValue());
        assertEquals("TRUE", row.get("flag").textValue());
        assertEquals("", row.get("empty").textValue());
        assertTrue(row.get("count").isInt());
        assertTrue(row.get("missing").isNull());
        assertThrows(UncheckedIOException.class, () -> writer.writeToJSON(adapter, dir.toString(), false));
    }

    @Test
    void xmlChecksNamesCharactersAndDestination() throws Exception {
        var table = new TableCore();
        table.setColumns(new LinkedHashMap<>(Map.of("name", "string")));
        table.addRow(Map.of("name", "A & B\r<text>"));
        var out = dir.resolve("rows.xml");
        var adapter = new XMLTableAdapter(table);
        var writer = new XMLWriter();
        writer.writeToXML(adapter, out.toString(), "root", "row", true);
        assertThrows(IllegalArgumentException.class, () -> writer.writeToXML(adapter, out.toString(), "bad name", "row", true));
        var doc = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(out.toFile());
        assertEquals("A & B\r<text>", doc.getElementsByTagName("name").item(0).getTextContent());
        assertThrows(UncheckedIOException.class, () -> writer.writeToXML(adapter, dir.toString(), "root", "row", false));
        var invalid = new TableCore();
        invalid.setColumns(new LinkedHashMap<>(Map.of("display name", "string")));
        assertThrows(IllegalArgumentException.class, () ->
                writer.writeToXML(new XMLTableAdapter(invalid), out.toString(), "root", "row", false));
        assertTrue(Files.readString(out).contains("A &amp; B"));
        table.setValue(0, "name", "bad\u0001");
        assertThrows(IllegalArgumentException.class, () -> writer.writeToXML(adapter, out.toString(), "root", "row", false));
    }
}
