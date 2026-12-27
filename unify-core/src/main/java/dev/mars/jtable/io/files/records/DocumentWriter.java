package dev.mars.jtable.io.files.records;

import com.fasterxml.jackson.core.*;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.stream.*;
import javax.xml.stream.*;
import java.io.*;
import java.nio.file.*;

/** Prepared previews and staged destinations use the connector's declared encoding. */
public final class DocumentWriter implements RecordSink {
    private final Connector settings;
    private final TableSchema schema;
    private final Writer writer;
    private JsonGenerator json;
    private XMLStreamWriter xml;
    private boolean finished;

    public static RecordSink render(Writer writer, TableSchema schema, Connector settings) throws IOException {
        return settings.format().equals("CSV") ? new CsvRecordSink(writer, schema, DocumentRecords.csv(settings))
                : new DocumentWriter(writer, schema, settings);
    }

    public static RecordSink stage(Path target, TableSchema schema, Connector settings) throws IOException {
        boolean replace = Boolean.TRUE.equals(settings.replace());
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)
                && (!replace || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS))) throw new IOException("Destination exists");
        Path temp = Files.createTempFile(target.getParent(), ".unify-", ".partial");
        try {
            var out = Files.newBufferedWriter(temp, settings.charset());
            RecordSink encoder;
            try { encoder = render(out, schema, settings); }
            catch (Exception e) { out.close(); throw e; }
            return new RecordSink() {
                private boolean prepared, published;
                public void write(RecordBatch batch) throws IOException { encoder.write(batch); }
                public void prepare() throws IOException {
                    if (!prepared) {
                        encoder.complete();
                        out.close();
                        prepared = true;
                    }
                }
                public void complete() throws IOException {
                    if (published) throw new IOException("Already published");
                    prepare();
                    if (replace) Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                    else Files.createLink(target, temp);
                    published = true;
                }
                public void close() throws IOException {
                    try (out; encoder) { /* cleanup in reverse acquisition order */ }
                    finally { Files.deleteIfExists(temp); }
                }
            };
        } catch (Exception failure) {
            Files.deleteIfExists(temp);
            throw failure;
        }
    }

    private DocumentWriter(Writer writer, TableSchema schema, Connector c) throws IOException {
        this.writer = writer;
        this.schema = schema;
        settings = c;
        if (c.format().equals("JSON")) {
            json = new JsonFactory().createGenerator(writer);
            if (Boolean.TRUE.equals(c.indented())) json.useDefaultPrettyPrinter();
            if (c.member() != null) { json.writeStartObject(); json.writeFieldName(c.member()); }
            json.writeStartArray();
        } else if (c.format().equals("XML")) {
            for (var field : schema.columns()) if (!Connector.xmlName(field.name())) throw new IOException("Invalid XML name");
            try {
                xml = XMLOutputFactory.newDefaultFactory().createXMLStreamWriter(writer);
                xml.writeStartDocument("UTF-8", "1.0");
                xml.writeStartElement(c.rootName());
                if (!c.uri().isEmpty()) xml.writeDefaultNamespace(c.uri());
                xml.writeNamespace("xsi", DocumentRecords.XSI);
            } catch (XMLStreamException e) { throw new IOException(e); }
        } else throw new IOException("Unsupported output");
    }

    public void write(RecordBatch batch) throws IOException {
        if (finished || !schema.equals(batch.schema())) throw new IOException("Invalid batch");
        try {
            for (int i = 0; i < batch.rowCount(); i++) {
                if (json != null) json.writeStartObject();
                else xml.writeStartElement(settings.rowName());
                for (int j = 0; j < schema.size(); j++) {
                    String name = schema.column(j).name();
                    Object value = batch.value(i, j);
                    if (json != null) {
                        json.writeFieldName(name);
                        switch (value) {
                            case null -> json.writeNull();
                            case Boolean b -> json.writeBoolean(b);
                            case Integer n -> json.writeNumber(n);
                            case Double n -> json.writeNumber(n);
                            default -> json.writeString(ValueNormalizer.toText(value));
                        }
                    } else {
                        xml.writeStartElement(name);
                        if (value == null) xml.writeAttribute("xsi", DocumentRecords.XSI, "nil", "true");
                        else {
                            String text = ValueNormalizer.toText(value);
                            if (text.codePoints().anyMatch(x -> x < 32 && x != 9 && x != 10 && x != 13
                                    || x == 65534 || x == 65535)) throw new IOException("Invalid XML character");
                            String[] parts = text.split("\r",-1);
                            for (int k = 0; k < parts.length; k++) {
                                if (k > 0) xml.writeEntityRef("#13");
                                xml.writeCharacters(parts[k]);
                            }
                        }
                        xml.writeEndElement();
                    }
                }
                if (json != null) json.writeEndObject();
                else xml.writeEndElement();
            }
        } catch (XMLStreamException e) { throw new IOException(e); }
    }

    public void complete() throws IOException {
        if (finished) throw new IOException("Already complete");
        if (json != null) {
            json.writeEndArray();
            if (settings.member() != null) json.writeEndObject();
            json.close();
        } else try {
            xml.writeEndElement();
            xml.writeEndDocument();
            xml.flush();
            xml.close();
        } catch (XMLStreamException e) { throw new IOException(e); }
        if (xml != null) writer.flush();
        finished = true;
    }
    public void close() throws IOException {
        try {
            if (!finished && json != null) json.close();
            if (!finished && xml != null) xml.close();
        } catch (XMLStreamException e) { throw new IOException(e); }
        finally { writer.close(); }
    }
}
