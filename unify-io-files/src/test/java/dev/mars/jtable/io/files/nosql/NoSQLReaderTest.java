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

import dev.mars.jtable.io.common.datasource.NoSQLConnection;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class NoSQLReaderTest {
    @Test
    void unavailableTransportCannotReportSuccessOrSupplyRows() {
        var db = new NoSQLConnection("mongodb://localhost", "db", "items");
        var adapter = new NoSQLTableAdapter("mongodb://localhost", "db", "items");
        assertThrows(UnsupportedOperationException.class, db::connect);
        assertFalse(db.isConnected());
        assertThrows(UnsupportedOperationException.class, () -> new NoSQLReader().readData(adapter, db, null));
        assertThrows(IllegalArgumentException.class, () -> new NoSQLReader().readData(adapter, null, null));
        assertEquals(0, adapter.getRowCount());
        assertEquals(0, adapter.getColumnCount());
    }
}
