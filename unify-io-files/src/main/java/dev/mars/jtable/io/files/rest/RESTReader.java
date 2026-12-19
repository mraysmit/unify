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
package dev.mars.jtable.io.files.rest;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.mars.jtable.io.common.datasource.IDataReader;
import dev.mars.jtable.io.common.datasource.IDataSource;
import dev.mars.jtable.io.common.datasource.IDataSourceConnection;
import dev.mars.jtable.io.common.datasource.RESTConnection;
import dev.mars.jtable.io.files.records.CsvRecordSource;

import java.io.IOException;
import java.io.InputStreamReader;
import java.io.Reader;
import java.io.StringWriter;
import java.io.UncheckedIOException;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Reads flat JSON objects, headered CSV, or one verbatim XML response. */
public class RESTReader implements IDataReader {
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);

    @Override
    public void readData(IDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        if (!(connection instanceof RESTConnection rest)) {
            throw new IllegalArgumentException("Connection must be a RESTConnection");
        }
        Map<String, Object> settings = options == null ? Map.of() : options;
        String method = (String) settings.getOrDefault("method", "GET");
        String format = ((String) settings.getOrDefault("responseFormat", "json")).toLowerCase(Locale.ROOT);
        if (!List.of("csv", "json", "xml").contains(format)) {
            throw new IllegalArgumentException("Unsupported response format: " + format);
        }

        // The request itself establishes connectivity. A separate HEAD may be unsupported.
        HttpURLConnection request = null;
        try {
            request = rest.createConnection(method);
            request.setConnectTimeout(15000);
            request.setReadTimeout(30000);
            int status = request.getResponseCode();
            if (status < 200 || status >= 300) {
                try (var error = request.getErrorStream()) {
                    throw new IOException("HTTP error code: " + status);
                }
            }
            if (status == 204 || status == 205 || "HEAD".equalsIgnoreCase(method)) return;
            try (var reader = new InputStreamReader(request.getInputStream(), StandardCharsets.UTF_8.newDecoder())) {
                switch (format) {
                    case "csv" -> readCsv(dataSource, reader);
                    case "json" -> readJson(dataSource, reader);
                    case "xml" -> {
                        var response = new StringWriter();
                        reader.transferTo(response);
                        dataSource.setColumns(new LinkedHashMap<>(Map.of("response", "string")));
                        dataSource.addRow(Map.of("response", response.toString()));
                    }
                }
            }
        } catch (IOException failure) {
            throw new UncheckedIOException("REST request failed: " + failure.getMessage(), failure);
        } finally {
            if (request != null) request.disconnect();
        }
    }

    private static void readCsv(IDataSource target, Reader reader) throws IOException {
        try (var csv = new CsvRecordSource(reader)) {
            var columns = new LinkedHashMap<String, String>();
            csv.schema().columns().forEach(c -> columns.put(c.name(), "string"));
            target.setColumns(columns);
            for (var batch = csv.nextBatch(); batch != null; batch = csv.nextBatch()) {
                for (int i = 0; i < batch.rowCount(); i++) {
                    var row = new LinkedHashMap<String, String>();
                    int index = 0;
                    for (String name : columns.keySet()) row.put(name, (String) batch.value(i, index++));
                    target.addRow(row);
                }
            }
        }
    }

    private static void readJson(IDataSource target, Reader reader) throws IOException {
        JsonNode root = JSON.readTree(reader);
        if (root == null || !(root.isArray() || root.isObject())) {
            throw new IOException("Expected a JSON object or array of objects");
        }
        Iterable<JsonNode> rows = root.isArray() ? root : List.of(root);
        var columns = new LinkedHashMap<String, String>();
        for (JsonNode row : rows) {
            if (!row.isObject()) throw new IOException("Expected a JSON object for each row");
            for (var fields = row.fields(); fields.hasNext();) {
                var field = fields.next();
                if (field.getValue().isContainerNode()) throw new IOException("Nested JSON field " + field.getKey());
                columns.put(field.getKey(), "string");
            }
        }
        target.setColumns(columns);
        for (JsonNode record : rows) {
            var row = new LinkedHashMap<String, String>();
            for (String name : columns.keySet()) row.put(name, record.path(name).asText(null));
            target.addRow(row);
        }
    }
}
