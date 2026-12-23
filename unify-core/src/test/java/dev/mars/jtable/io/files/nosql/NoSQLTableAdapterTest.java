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
package dev.mars.jtable.io.files.nosql;

import dev.mars.jtable.core.model.ITable;
import dev.mars.jtable.core.table.TableCore;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class NoSQLTableAdapterTest {

    private NoSQLTableAdapter adapter;

    @BeforeEach
    void setUp() {

        // Create the adapter with test parameters
        adapter = new NoSQLTableAdapter("mongodb://localhost:27017", "testdb", "testcollection");
    }

    @Test
    void testConstructorWithTable() {
        ITable table = new TableCore();
        assertSame(table, new NoSQLTableAdapter(table).getTable());
    }

    @Test
    void testConstructorWithConnectionParameters() {
        // Verify the adapter was created correctly
        assertNotNull(adapter);
        assertNotNull(adapter.getTable());
    }

    @Test
    void testConstructorWithAuthentication() {
        // Create adapter with authentication
        NoSQLTableAdapter authAdapter = new NoSQLTableAdapter(
                "mongodb://localhost:27017", 
                "testdb", 
                "testcollection", 
                "username", 
                "password");

        // Verify the adapter was created correctly
        assertNotNull(authAdapter);
        assertNotNull(authAdapter.getTable());
    }

    @Test
    void testWithQuery() {
        // Set a query
        NoSQLTableAdapter queryAdapter = adapter.withQuery("{ \"status\": \"active\" }");

        // Verify the adapter was returned (for method chaining)
        assertSame(adapter, queryAdapter);
    }

    @Test
    void testWithLimit() {
        // Set a limit
        NoSQLTableAdapter limitAdapter = adapter.withLimit(10);

        // Verify the adapter was returned (for method chaining)
        assertSame(adapter, limitAdapter);
    }

    @Test
    void readFailsExplicitlyWithOrWithoutCredentials() {
        assertThrows(UnsupportedOperationException.class, adapter::readTable);
        var authenticated = new NoSQLTableAdapter("mongodb://localhost", "db", "items", "user", "password");
        assertThrows(UnsupportedOperationException.class, authenticated::readTable);
    }
}
