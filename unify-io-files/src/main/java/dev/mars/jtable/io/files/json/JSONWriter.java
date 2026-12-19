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
package dev.mars.jtable.io.files.json;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.mars.jtable.io.common.adapter.ITableAdapter;
import dev.mars.jtable.io.common.datasource.FileConnection;
import dev.mars.jtable.io.common.datasource.IDataSource;
import dev.mars.jtable.io.common.datasource.IDataSourceConnection;
import dev.mars.jtable.io.common.datasource.IJSONDataSource;

import java.io.File;
import java.io.IOException;
import java.nio.file.Path;
import java.util.Map;

/**
 * Implementation of the IJSONWriter interface for writing data to JSON files.
 */
public class JSONWriter implements IJSONWriter {
    /**
     * Writes data from a data source to a destination using the provided connection.
     *
     * @param dataSource the data source to write from
     * @param connection the connection to the destination
     * @param options additional options for writing (implementation-specific)
     */
    @Override
    public void writeData(IDataSource dataSource, IDataSourceConnection connection, Map<String, Object> options) {
        // Convert the generic dataSource to a JSON-specific dataSource
        IJSONDataSource jsonDataSource;
        if (dataSource instanceof IJSONDataSource) {
            jsonDataSource = (IJSONDataSource) dataSource;
        } else {
            throw new IllegalArgumentException("Data source must implement IJSONDataSource");
        }

        // Ensure we have a file connection
        if (!(connection instanceof FileConnection)) {
            throw new IllegalArgumentException("Connection must be a FileConnection");
        }
        FileConnection fileConnection = (FileConnection) connection;

        // Extract options
        boolean prettyPrint = options != null && options.containsKey("prettyPrint") ? (Boolean) options.get("prettyPrint") : false;

        // Connect if not already connected
        if (!fileConnection.isConnected()) {
            fileConnection.connect();
        }

        // Get the file path from the connection
        String destination;
        if (fileConnection.isRemote()) {
            destination = fileConnection.getLocation();
        } else {
            Object rawConnection = fileConnection.getRawConnection();
            if (rawConnection instanceof Path) {
                destination = ((Path) rawConnection).toString();
            } else {
                throw new IllegalArgumentException("Cannot determine file path from connection");
            }
        }

        // Call the JSON-specific method
        writeToJSON(jsonDataSource, destination, prettyPrint);
    }

    /**
     * Writes data from a data source to a JSON file.
     *
     * @param dataSource the data source to write from
     * @param fileName the name of the file to write to
     * @param prettyPrint whether to format the JSON output for readability
     */
    @Override
    public void writeToJSON(IJSONDataSource dataSource, String fileName, boolean prettyPrint) {
        try {
            ObjectMapper mapper = new ObjectMapper();
            if (prettyPrint) {
                mapper.enable(SerializationFeature.INDENT_OUTPUT);
            }

            // Create an array to hold all rows
            ArrayNode rootArray = mapper.createArrayNode();

            // Add each row as an object in the array
            for (int i = 0; i < dataSource.getRowCount(); i++) {
                ObjectNode rowObject = mapper.createObjectNode();
                for (int j = 0; j < dataSource.getColumnCount(); j++) {
                    String columnName = dataSource.getColumnName(j);
                    Object value = dataSource instanceof ITableAdapter adapter
                            ? adapter.getTable().getValueObject(i, columnName)
                            : dataSource.getValueAt(i, columnName);
                    if (value instanceof Double number && !Double.isFinite(number)) {
                        throw new IllegalArgumentException("Non-finite number in column " + columnName);
                    }
                    if (value == null) rowObject.putNull(columnName);
                    else if (value instanceof Number || value instanceof Boolean) {
                        rowObject.set(columnName, mapper.valueToTree(value));
                    } else {
                        rowObject.put(columnName, value.toString());
                    }
                }
                rootArray.add(rowObject);
            }
            mapper.writeValue(new File(fileName), rootArray);
        } catch (IOException e) {
            throw new java.io.UncheckedIOException("Error writing JSON file", e);
        }
    }
}
