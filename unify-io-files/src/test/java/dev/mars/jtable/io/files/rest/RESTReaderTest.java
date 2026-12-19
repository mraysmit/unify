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

import com.sun.net.httpserver.HttpServer;
import dev.mars.jtable.io.common.datasource.RESTConnection;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

class RESTReaderTest {
    private HttpServer server;
    private String base;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        respond("/csv", 200, "id,name\r\n001,\"A, B\"\r\n002,\"line 1\r\nline 2\"\r\n");
        respond("/json", 200, "[{\"a\":\"café, \\\"two\\\"\",\"id\":2},{\"id\":null,\"b\":true}]");
        respond("/xml", 200, "<rows>\r\n</rows>");
        respond("/error", 503, "Unavailable");
        respond("/empty", 200, "[]");
        respond("/broken", 200, "[{]");
        respond("/truncated", 200, "a,b\n1");
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private void respond(String path, int status, String body) {
        server.createContext(path, exchange -> {
            try (exchange) {
                byte[] data = body.getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders("GET".equals(exchange.getRequestMethod()) ? status : 405, data.length);
                exchange.getResponseBody().write(data);
            }
        });
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void csvPreservesRecordsAndQuotedLineBreaks() {
        var t = new RESTTableAdapter(base + "/csv").withResponseFormat("csv").readTable();
        assertEquals(2, t.getRowCount());
        assertEquals("001", t.getValueAt(0, "id"));
        assertEquals("A, B", t.getValueAt(0, "name"));
        assertEquals("line 1\r\nline 2", t.getValueAt(1, "name"));
    }

    @Test
    void jsonHandlesEscapesAndNullsAndXmlRetainsLineBreaks() {
        var adapter = new RESTTableAdapter(base + "/json");
        new RESTReader().readData(adapter, new RESTConnection(base + "/json"), null);
        assertEquals(2, adapter.getRowCount());
        assertEquals("café, \"two\"", adapter.getValueAt(0, "a"));
        assertNull(adapter.getValueAt(1, "id"));
        assertEquals("true", adapter.getValueAt(1, "b"));
        var xml = new RESTTableAdapter(base + "/xml").withResponseFormat("xml").readTable();
        assertEquals("<rows>\r\n</rows>", xml.getValueAt(0, "response"));
    }

    @Test
    void errorsReachTheCaller() {
        assertEquals(0, new RESTTableAdapter(base + "/empty").readTable().getRowCount());
        var adapter = new RESTTableAdapter(base + "/error");
        var error = assertThrows(UncheckedIOException.class, adapter::readTable);
        assertTrue(error.getMessage().contains("503"));
        assertThrows(UncheckedIOException.class, () -> new RESTTableAdapter(base + "/broken").readTable());
        assertThrows(UncheckedIOException.class,
                () -> new RESTTableAdapter(base + "/truncated").withResponseFormat("csv").readTable());
        assertThrows(IllegalArgumentException.class, () -> adapter.withResponseFormat("invalid").readTable());
        assertThrows(IllegalArgumentException.class, () -> new RESTReader().readData(adapter, null, null));
    }
}
