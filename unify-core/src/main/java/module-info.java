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

module dev.mars.jtable.core {
    requires java.sql;
    requires java.xml;
    requires org.slf4j;
    requires transitive com.fasterxml.jackson.databind;
    requires com.fasterxml.jackson.dataformat.yaml;
    requires calcite.core;
    requires avatica.core;
    requires com.google.common;

    exports dev.mars.jtable.core.collections;
    exports dev.mars.jtable.core.exception;
    exports dev.mars.jtable.core.model;
    exports dev.mars.jtable.core.profiling;
    exports dev.mars.jtable.core.schema;
    exports dev.mars.jtable.core.table;
    exports dev.mars.jtable.io.common.adapter;
    exports dev.mars.jtable.io.common.datasource;
    exports dev.mars.jtable.io.common.engine;
    exports dev.mars.jtable.io.common.legacy;
    exports dev.mars.jtable.io.common.mapping;
    exports dev.mars.jtable.io.common.size;
    exports dev.mars.jtable.io.common.stream;
    exports dev.mars.jtable.io.files;
    exports dev.mars.jtable.io.files.csv;
    exports dev.mars.jtable.io.files.jdbc;
    exports dev.mars.jtable.io.files.json;
    exports dev.mars.jtable.io.files.nosql;
    exports dev.mars.jtable.io.files.records;
    exports dev.mars.jtable.io.files.rest;
    exports dev.mars.jtable.io.files.xml;
    exports dev.mars.jtable.definitions;
    exports dev.mars.jtable.sql;
    exports dev.mars.jtable.pipeline.selection;
    exports dev.mars.jtable.pipeline.execution;
    exports dev.mars.jtable.host;

    opens dev.mars.jtable.io.common.mapping to com.fasterxml.jackson.databind;
}
