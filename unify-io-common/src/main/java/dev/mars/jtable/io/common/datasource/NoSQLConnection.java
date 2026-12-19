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
package dev.mars.jtable.io.common.datasource;


import java.util.HashMap;
import java.util.Map;

/**
 * Reserved connection descriptor. No NoSQL transport is available.
 */
public class NoSQLConnection implements IDataSourceConnection {
    private String connectionString;
    private String database;
    private String collection;
    private Map<String, Object> properties;

    /**
     * Creates a new NoSQL connection.
     *
     * @param connectionString the connection string
     * @param database the database name
     * @param collection the collection name
     */
    public NoSQLConnection(String connectionString, String database, String collection) {
        this.connectionString = connectionString;
        this.database = database;
        this.collection = collection;
        this.properties = new HashMap<>();
    }

    /**
     * Creates a new NoSQL connection with authentication.
     *
     * @param connectionString the connection string
     * @param database the database name
     * @param collection the collection name
     * @param username the username
     * @param password the password
     */
    public NoSQLConnection(String connectionString, String database, String collection, String username, String password) {
        this(connectionString, database, collection);
    }

    @Override
    public boolean connect() {
        throw new UnsupportedOperationException("NoSQL transport is not implemented");
    }

    @Override
    public void disconnect() {
        // No live transport.
    }

    @Override
    public boolean isConnected() {
        return false;
    }

    @Override
    public String getConnectionType() {
        return "nosql";
    }

    @Override
    public Object getRawConnection() {
        return null;
    }

    @Override
    public Map<String, Object> getProperties() {
        return properties;
    }

    /**
     * Gets the database name.
     *
     * @return the database name
     */
    public String getDatabase() {
        return database;
    }

    /**
     * Gets the collection name.
     *
     * @return the collection name
     */
    public String getCollection() {
        return collection;
    }

    /**
     * Gets the connection string.
     *
     * @return the connection string
     */
    public String getConnectionString() {
        return connectionString;
    }
}
