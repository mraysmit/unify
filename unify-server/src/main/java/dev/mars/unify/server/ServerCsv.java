package dev.mars.unify.server;

import dev.mars.jtable.core.schema.TableSchema;
import dev.mars.jtable.engine.sqlite.SqliteEngine;
import dev.mars.jtable.io.common.engine.ExecutionEngine;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.io.files.records.*;
import dev.mars.jtable.pipeline.execution.CsvPipeline;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import dev.mars.jtable.pipeline.execution.Recipe;

/** Deployment-owned directories only. No path or filename comes from a request. */
record ServerCsv(Path root) implements CsvPipeline.Ports {
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final CsvFormat FORMAT = CsvFormat.DEFAULT.withMaxFieldChars(32768);

    @Override public ExecutionEngine sqlite() throws IOException {
        return SqliteEngine.inMemory(64L * 1024 * 1024);
    }

    @Override public ExecutionEngine duckdb() throws IOException {
        return dev.mars.jtable.engine.duckdb.DuckDbEngine.restricted(128);
    }

    @Override public RecordSource sample(String csv, Recipe.Binding binding) throws IOException {
        if (binding != null) {
            var options = binding.connector();
            if (options.database()) {
                // Offline JDBC rows have a CSV header. Database positions count only data records.
                options = new Connector("CSV", afterHeader(options.first()), afterHeader(options.last()),
                        1, false, null, null, null, null, null, null, null, null, null, null);
            }
            return DocumentRecords.open(new StringReader(csv), options, binding.schema(), 1);
        }
        return new CsvRecordSource(new StringReader(csv), FORMAT.withBatchSize(1), 128);
    }

    private static Integer afterHeader(Integer position) {
        return position == null ? null : Math.incrementExact(position);
    }

    private Path directory(UUID org, UUID ns) throws IOException {
        Path path = root.toRealPath();
        for (var id : new UUID[]{org, ns}) {
            path = path.resolve(id.toString());
            if (!Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS) || !path.equals(path.toRealPath())) {
                throw new IOException("Unavailable namespace directory");
            }
        }
        return path;
    }

    static Properties properties(Path dir, UUID provider) throws IOException {
        Path file = dir.resolve(provider == null ? "output.properties" : "reader-" + provider + ".properties");
        var props = new Properties();
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 65536) throw new IOException("No connection");
        try (var in = Files.newBufferedReader(file)) { props.load(in); }
        return props;
    }

    record JdbcSettings(String query, List<String> params) {
        static JdbcSettings validate(Properties props, String format) {
            String ref = props.getProperty("credential");
            String table = props.getProperty("table","");
            if (!Set.of("H2","SQLITE").contains(format) || !format.equals(props.getProperty("format",format))
                    || !props.getProperty("file","").matches("[A-Za-z0-9_-]{1,80}")
                    || ref != null && (!format.equals("H2") || !ref.matches("UNIFY_SECRET_[A-Z0-9_]+")))
                throw new IllegalArgumentException("Invalid JDBC settings");
            String query = props.getProperty("query");
            if (query == null) {
                if (!table.matches("[A-Za-z_][A-Za-z0-9_]*")) throw new IllegalArgumentException("Invalid table");
                query = "SELECT * FROM \"" + table + "\"";
            }
            var params = new ArrayList<String>();
            for (int i = 1; props.containsKey("param." + i); i++) params.add(props.getProperty("param." + i));
            for (var key : props.stringPropertyNames()) {
                if (!Set.of("format","file","credential","table","user","query").contains(key)
                        && !(key.matches("param\\.[1-9][0-9]*") && Integer.parseInt(key.substring(6)) <= params.size()))
                    throw new IllegalArgumentException("Unexpected JDBC setting");
            }
            JdbcRecords.validateQuery(query,params.size());
            return new JdbcSettings(query,List.copyOf(params));
        }
    }

    static Connection connect(Path dir, Properties props, String format, boolean input) throws IOException {
        String file = props.getProperty("file","");
        if (!file.matches("[A-Za-z0-9_-]{1,80}")) throw new IOException("Invalid database name");
        boolean h2 = format.equals("H2");
        Path database = dir.resolve(file + (h2 ? ".mv.db" : ".sqlite"));
        if (!Files.isRegularFile(database, LinkOption.NOFOLLOW_LINKS)) throw new IOException("Database not provisioned");
        String url = h2 ? "jdbc:h2:file:" + dir.resolve(file) + ";IFEXISTS=TRUE" + (input ? ";ACCESS_MODE_DATA=r" : "")
                : "jdbc:sqlite:" + database.toUri() + "?mode=" + (input ? "ro" : "rw");
        String ref = props.getProperty("credential");
        String password = "";
        if (ref != null) {
            if (!h2 || !ref.matches("UNIFY_SECRET_[A-Z0-9_]+") || (password = System.getenv(ref)) == null)
                throw new IOException("Invalid credential reference");
        }
        try {
            return h2 ? DriverManager.getConnection(url, props.getProperty("user","sa"), password)
                    : DriverManager.getConnection(url);
        } catch (SQLException e) { throw new IOException("Connection failed"); }
    }

    @Override public String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException {
        Path dir = directory(org, ns);
        if (Set.of("CSV","XML","JSON").contains(format)) {
            if (!Files.isReadable(dir)) throw new IOException();
            return "Directory accessible";
        }
        var props = properties(dir,provider);
        if (format.equals("HTTP_JSON")) {
            var http = HttpInput.settings(props);
            if (get) http.get(null); else http.handshake();
            return get ? "GET accepted" : "Handshake succeeded";
        }
        JdbcSettings.validate(props,format);
        try (var db = connect(dir, props, format, true)) {
            return db.getMetaData().getDatabaseProductName() + " " + db.getMetaData().getDatabaseProductVersion();
        } catch (SQLException e) { throw new IOException("Database unavailable"); }
    }

    @Override public RecordSource input(UUID org, UUID ns, Recipe.Binding binding, boolean primary) throws IOException {
        Path dir = directory(org, ns);
        Connector c = binding == null ? Connector.CSV : binding.connector();
        if (c.database()) {
            var props = properties(dir, binding.providerId());
            var settings = JdbcSettings.validate(props,c.format());
            return JdbcRecords.read(connect(dir, props, c.format(), true), c, binding.schema(), settings.query(), settings.params());
        }
        if (c.format().equals("HTTP_JSON"))
            return HttpInput.settings(properties(dir, binding.providerId())).stage(dir, c, binding.schema());
        Path path = dir.resolve((primary ? "input" : "reader-" + binding.providerId()) + "." + c.format().toLowerCase(Locale.ROOT));
        if (!Files.isRegularFile(path, LinkOption.NOFOLLOW_LINKS) || Files.size(path) > MAX_BYTES) {
            throw new IOException("Input unavailable or too large");
        }
        var input = new FilterInputStream(Files.newInputStream(path, LinkOption.NOFOLLOW_LINKS)) {
            private int remaining = MAX_BYTES;
            @Override public int read(byte[] bytes, int offset, int length) throws IOException {
                int count = super.read(bytes, offset, Math.min(length, remaining + 1));
                if (count > remaining) throw new IOException("Input limit exceeded");
                if (count > 0) remaining -= count;
                return count;
            }
        };
        var reader = new InputStreamReader(input, StandardCharsets.UTF_8.newDecoder());
        return binding == null ? new CsvRecordSource(reader, FORMAT.withBatchSize(128), 128)
                : DocumentRecords.open(reader, c, binding.schema(), 128);
    }

    @Override public RecordSink render(StringWriter buffer, TableSchema schema, Connector c) throws IOException {
        if (c.database()) return new RecordSink() {
            public void write(dev.mars.jtable.core.schema.RecordBatch batch) {}
            public void complete() {}
            public void close() {}
        };
        return DocumentWriter.render(buffer, schema, c);
    }

    @Override public RecordSink stage(UUID org, UUID ns, UUID id, TableSchema schema, Connector c) throws IOException {
        Path dir = directory(org, ns);
        if (c.database()) {
            var props = properties(dir, null);
            if (!c.format().equals(props.getProperty("format"))) throw new IOException("Wrong database product");
            return JdbcRecords.append(connect(dir,props,c.format(),false), props.getProperty("table",""),schema);
        }
        String name = Boolean.TRUE.equals(c.replace()) ? "output" : id.toString();
        return DocumentWriter.stage(dir.resolve(name + "." + c.format().toLowerCase(Locale.ROOT)), schema, c);
    }
}
