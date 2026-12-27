package dev.mars.jtable.io.files.records;

import com.fasterxml.jackson.core.*;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.*;
import javax.xml.stream.*;
import javax.xml.namespace.QName;
import javax.xml.XMLConstants;
import java.io.*;

/** Streaming file and HTTP document codecs for explicitly declared columns. */
public final class DocumentRecords {
    private DocumentRecords() {}
    static final String XSI = XMLConstants.W3C_XML_SCHEMA_INSTANCE_NS_URI;
    private static final JsonFactory JSON = JsonFactory.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .streamReadConstraints(StreamReadConstraints.builder().maxNestingDepth(64).maxStringLength(32768).build()).build();

    public static RecordSource open(Reader input, Connector options, TableSchema schema, int batch) throws IOException {
        try {
            return switch (options.format()) {
                case "CSV" -> new CsvRecordSource(input, csv(options).withBatchSize(batch), 128, options, text(schema));
                case "XML" -> new Xml(input, options, schema, batch);
                case "JSON", "HTTP_JSON" -> new Json(input, options, schema, batch);
                default -> throw new IOException("Not a file connector");
            };
        } catch (Exception failure) {
            input.close();
            if (failure instanceof IOException io) throw io;
            throw new IOException("Invalid document", failure);
        }
    }

    static TableSchema text(TableSchema schema) {
        return TableSchema.of(schema.columns().stream()
                .map(c -> ColumnDefinition.nullable(c.name(), LogicalType.STRING)).toList());
    }

    static CsvFormat csv(Connector c) {
        var f = CsvFormat.DEFAULT.withMaxFieldChars(32768).withHeader(c.header() != 0);
        if (c.quote() != null) f = f.withQuote(c.quote().charAt(0));
        if (c.delimiter() != null) f = f.withDelimiter(c.delimiter().charAt(0));
        if (c.separator() != null) f = f.withLineSeparator(c.separator());
        if (c.nullToken() != null) f = f.withNullToken(c.nullToken());
        return f;
    }

    static abstract class Selected implements RecordSource {
        final Connector options;
        final TableSchema schema;
        private final int batch;
        private int seen, skipped, delivered;
        private boolean end;
        Selected(Connector options, TableSchema declared, int batch) {
            this.options = options;
            schema = text(declared);
            this.batch = batch;
        }
        public TableSchema schema() { return schema; }
        public int skipped() { return skipped; }
        public int position() { return delivered; }
        abstract Object[] next(boolean include) throws Exception;
        public RecordBatch nextBatch() throws IOException {
            if (end) return null;
            var rows = RecordBatch.builder(schema, batch);
            try {
                while (rows.rowCount() < batch) {
                    boolean include = seen + 1 >= options.start() && (options.last() == null || seen < options.last());
                    var row = next(include);
                    if (row == null) {
                        end = true;
                        if (options.last() != null && seen < options.last() || options.first() != null && seen < options.first())
                            throw new IOException("Range beyond input");
                        break;
                    }
                    if (include) {
                        for (Object cell : row)
                            if (cell instanceof String s && s.length() > 32768) throw new IOException("Field too large");
                        rows.add(row);
                        delivered = seen + 1;
                    } else skipped++;
                    seen++;
                }
            } catch (Exception failure) {
                throw new IOException("Record " + (seen + 1) + ": invalid input", failure);
            }
            return rows.rowCount() == 0 ? null : rows.build();
        }
    }

    private static final class Json extends Selected {
        final JsonParser p;
        Json(Reader input, Connector options, TableSchema schema, int batch) throws IOException {
            super(options, schema, batch);
            p = JSON.createParser(input);
            if (options.member() != null) {
                if (p.nextToken() != JsonToken.START_OBJECT) throw new IOException("Missing JSON object");
                while (p.nextToken() == JsonToken.FIELD_NAME) {
                    if (options.member().equals(p.currentName())) break;
                    p.nextToken();
                    p.skipChildren();
                }
                if (p.currentToken() != JsonToken.FIELD_NAME) throw new IOException("Missing JSON member");
            }
            if (p.nextToken() != JsonToken.START_ARRAY) throw new IOException("Expected JSON array");
        }
        Object[] next(boolean include) throws Exception {
            var token = p.nextToken();
            if (token == JsonToken.END_ARRAY) {
                if (options.member() != null) {
                    while (p.nextToken() == JsonToken.FIELD_NAME) { p.nextToken(); p.skipChildren(); }
                    if (p.currentToken() != JsonToken.END_OBJECT) throw new IOException();
                }
                if (p.nextToken() != null) throw new IOException();
                return null;
            }
            if (token != JsonToken.START_OBJECT) throw new IOException();
            Object[] values = new Object[schema.size()];
            while (p.nextToken() == JsonToken.FIELD_NAME) {
                int i = schema.indexOf(p.currentName());
                var value = p.nextToken();
                if (i < 0 || !include) p.skipChildren();
                else if (!value.isScalarValue()) throw new IOException();
                else values[i] = value == JsonToken.VALUE_NULL ? null : p.getText();
            }
            if (p.currentToken() != JsonToken.END_OBJECT) throw new IOException();
            return values;
        }
        public void close() throws IOException { p.close(); }
    }

    private static final class Xml extends Selected {
        final XMLStreamReader xml;
        final Reader input;
        Xml(Reader input, Connector options, TableSchema schema, int batch) throws Exception {
            super(options, schema, batch);
            this.input = input;
            var factory = XMLInputFactory.newDefaultFactory();
            factory.setProperty(XMLInputFactory.SUPPORT_DTD, false);
            factory.setProperty(XMLInputFactory.IS_SUPPORTING_EXTERNAL_ENTITIES, false);
            factory.setProperty(XMLConstants.ACCESS_EXTERNAL_DTD, "");
            xml = factory.createXMLStreamReader(input);
            if (tag() != XMLStreamConstants.START_ELEMENT || !named(options.rootName())) throw new IOException();
        }
        private boolean named(String name) { return xml.getName().equals(new QName(options.uri(), name)); }
        private int tag() throws XMLStreamException, IOException {
            while (xml.hasNext()) {
                int event = xml.next();
                if (xml.isStartElement() || xml.isEndElement()) return event;
                if (event == XMLStreamConstants.DTD || event == XMLStreamConstants.ENTITY_REFERENCE
                        || xml.isCharacters() && !xml.isWhiteSpace()) throw new IOException();
            }
            return XMLStreamConstants.END_DOCUMENT;
        }
        Object[] next(boolean include) throws Exception {
            if (tag() == XMLStreamConstants.END_ELEMENT) {
                if (tag() != XMLStreamConstants.END_DOCUMENT) throw new IOException();
                return null;
            }
            if (!xml.isStartElement() || !named(options.rowName())) throw new IOException();
            Object[] values = new Object[schema.size()];
            boolean[] seen = new boolean[values.length];
            while (tag() == XMLStreamConstants.START_ELEMENT) {
                int i = schema.indexOf(xml.getLocalName());
                if (!include || i < 0 || !named(schema.column(i).name())) {
                    int depth = 1;
                    while (depth > 0) {
                        xml.next();
                        if (xml.isStartElement() && ++depth > 64) throw new IOException();
                        if (xml.isEndElement()) depth--;
                    }
                    continue;
                }
                if (seen[i]) throw new IOException();
                seen[i] = true;
                var nil = xml.getAttributeValue(XSI, "nil");
                String text = xml.getElementText();
                if (nil == null || nil.equals("false") || nil.equals("0")) values[i] = text;
                else if (!text.isEmpty() || !nil.equals("true") && !nil.equals("1")) throw new IOException();
            }
            return values;
        }
        public void close() throws IOException {
            try { xml.close(); } catch (XMLStreamException e) { throw new IOException(e); }
            finally { input.close(); }
        }
    }
}
