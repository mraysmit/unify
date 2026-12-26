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
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import dev.mars.jtable.pipeline.execution.CsvPipeline.*;
import dev.mars.jtable.pipeline.execution.Endpoint;
import dev.mars.jtable.pipeline.execution.Recipe;

/**
 * Local resources stay inside the namespace directory. Remote JDBC destinations must match
 * the deployment's approved URL for the namespace credential.
 */
record ServerCsv(Path root, UnaryOperator<String> secrets) implements CsvPipeline.Ports {
    private static final Pattern CREDENTIAL = Pattern.compile("(?:([A-Za-z0-9_.@-]{1,80}):)?(UNIFY_SECRET_[A-Z0-9_]+)");
    private static final int PROBE_LIMIT = 10_000;
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final CsvFormat FORMAT = CsvFormat.DEFAULT.withMaxFieldChars(32768);

    ServerCsv(Path root) { this(root, System::getenv); }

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
        try { return child(child(root.toRealPath(), org.toString()), ns.toString()); }
        catch (IOException missing) {
            throw new Refused(Reach.UNREACHABLE, "This namespace has no data directory. Ask the deployment operator to create it");
        }
    }

    private static Path child(Path parent, String name) throws IOException {
        Path path = parent.resolve(name);
        if (!Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS) || !path.equals(path.toRealPath()))
            throw new IOException("Unavailable directory");
        return path;
    }

    private static Path folder(Path dir, List<String> names) throws IOException {
        Path path = dir;
        for (var name : names) path = child(path, name);
        return path;
    }

    private static Path parent(Path dir, List<String> names) throws IOException {
        return folder(dir, names.subList(0, names.size() - 1));
    }

    /** Resolved only while an endpoint is opened. The text form never shows the secret. */
    record Credential(String user, String secret) {
        @Override public String toString() { return "Credential"; }
        String authorization() {
            return user == null ? "Bearer " + secret : "Basic " + Base64.getEncoder()
                    .encodeToString((user + ":" + secret).getBytes(StandardCharsets.UTF_8));
        }
    }

    /**
     * Looks a reference up in this namespace alone, so an editor cannot use a secret that belongs to another one.
     * Each entry names an environment variable, with a user name in front when the endpoint needs one.
     */
    private Credential credential(Path dir, String reference) throws IOException {
        String entry = Files.exists(dir.resolve("credentials.properties"), LinkOption.NOFOLLOW_LINKS)
                ? properties(dir, "credentials").getProperty(reference) : null;
        return resolve(entry);
    }

    private Credential resolve(String entry) throws IOException {
        var parts = entry == null ? null : CREDENTIAL.matcher(entry.strip());
        String secret = parts != null && parts.matches() ? secrets.apply(parts.group(2)) : null;
        if (secret == null || secret.isBlank()) throw new Refused(Reach.AUTHENTICATION_FAILED,
                "The credential reference is not available in this namespace");
        return new Credential(parts.group(1), secret);
    }

    static Properties properties(Path dir, String name) throws IOException {
        Path file = dir.resolve(name + ".properties");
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
        String ref = props.getProperty("credential");
        String password = "";
        if (ref != null) {
            if (!h2 || !ref.matches("UNIFY_SECRET_[A-Z0-9_]+") || (password = System.getenv(ref)) == null)
                throw new IOException("Invalid credential reference");
        }
        return connect(dir, h2 ? file : file + ".sqlite", h2, input, props.getProperty("user","sa"), password);
    }

    private static Path stored(Path folder, String file, boolean h2) { return folder.resolve(h2 ? file + ".mv.db" : file); }

    /** Opens an existing database file. H2 settings are fixed here, because some of them can run code. */
    private static Connection connect(Path folder, String file, boolean h2, boolean input, String user, String password)
            throws IOException {
        Path database = stored(folder, file, h2);
        if (!Files.isRegularFile(database, LinkOption.NOFOLLOW_LINKS))
            throw new Refused(Reach.UNREACHABLE, "Database not found in this namespace's data directory");
        String url = h2 ? "jdbc:h2:file:" + folder.resolve(file) + ";IFEXISTS=TRUE" + (input ? ";ACCESS_MODE_DATA=r" : "")
                : "jdbc:sqlite:" + database.toUri() + "?mode=" + (input ? "ro" : "rw");
        try {
            return h2 ? DriverManager.getConnection(url, user, password) : DriverManager.getConnection(url);
        } catch (SQLException e) {
            throw "28000".equals(e.getSQLState())
                    ? new Refused(Reach.AUTHENTICATION_FAILED, "The database refused the user name or password")
                    : new Refused(Reach.UNREACHABLE, "The database could not be opened");
        }
    }

    /** Check the operator's binding before resolving a password or contacting the server. */
    private Connection remote(Path dir, Endpoint endpoint) throws IOException {
        if (endpoint.problem() != null) throw new Refused(Reach.REJECTED, "Invalid database endpoint");
        String reference = endpoint.credential();
        Properties approved;
        try { approved = properties(dir, "databases"); }
        catch (IOException | IllegalArgumentException invalid) { approved = new Properties(); }
        if (!endpoint.location().equals(approved.getProperty(reference + ".url")))
            throw new Refused(Reach.NOT_PERMITTED, "This credential is not approved for this database in the namespace");
        var login = resolve(approved.getProperty(reference + ".login"));
        if (login.user() == null)
            throw new Refused(Reach.AUTHENTICATION_FAILED, "The database credential needs a user name");
        var properties = new Properties();
        properties.setProperty("user", login.user());
        properties.setProperty("password", login.secret());
        if (endpoint.connector().equals("ORACLE")) {
            properties.setProperty("oracle.net.CONNECT_TIMEOUT", Integer.toString(endpoint.connectTimeout()));
            properties.setProperty("oracle.jdbc.ReadTimeout", Integer.toString(endpoint.readTimeout()));
            properties.setProperty("oracle.net.ssl_server_dn_match", "true");
            properties.setProperty("oracle.jdbc.mapDateToTimestamp", "false");
        } else {
            properties.setProperty("encrypt", "true");
            properties.setProperty("trustServerCertificate", "false");
            properties.setProperty("loginTimeout", Integer.toString(Math.ceilDiv(endpoint.connectTimeout(), 1000)));
            properties.setProperty("socketTimeout", Integer.toString(endpoint.readTimeout()));
            properties.setProperty("sendTimeAsDatetime", "false");
        }
        try {
            return DriverManager.getConnection(endpoint.location(), properties);
        } catch (SQLException error) {
            if (error instanceof SQLTimeoutException || error.getCause() instanceof java.net.SocketTimeoutException)
                throw new Refused(Reach.TIMED_OUT, "The database connection timed out");
            if ("28000".equals(error.getSQLState()) || error.getErrorCode() == 1017 || error.getErrorCode() == 18456)
                throw new Refused(Reach.AUTHENTICATION_FAILED, "The database refused the user name or password");
            throw new Refused(Reach.UNREACHABLE, "The database could not be opened");
        }
    }

    private Connection connect(Path dir, Endpoint endpoint, boolean input) throws IOException {
        if (endpoint.remoteDatabase()) return remote(dir, endpoint);
        var names = endpoint.database();
        var credential = endpoint.credential() == null ? null : credential(dir, endpoint.credential());
        return connect(parent(dir, names), names.getLast(), endpoint.connector().equals("H2"), input,
                credential == null || credential.user() == null ? "sa" : credential.user(), credential == null ? "" : credential.secret());
    }

    private static Map<String,String> requestHeaders(Path dir, Endpoint endpoint) throws IOException {
        if (endpoint.headers().isEmpty()) return Map.of("Accept","application/json");
        var headers = new TreeMap<String,String>(String.CASE_INSENSITIVE_ORDER);
        headers.put("Accept", "application/json");
        try {
            var configured = new TreeMap<String,String>(String.CASE_INSENSITIVE_ORDER);
            var file = properties(dir, "headers");
            for (String name : file.stringPropertyNames()) {
                if (configured.put(name, file.getProperty(name)) != null) throw new IOException("Duplicate header setting");
            }
            for (String name : endpoint.headers()) {
                String value = configured.get(name);
                if (value == null || value.isBlank() || !value.matches("[ -~]{1,1024}")) throw new IOException();
                headers.put(name, value);
            }
            return headers;
        } catch (IOException | IllegalArgumentException invalid) {
            throw new Refused(Reach.REJECTED, "Check the selected request headers in this namespace's headers.properties");
        }
    }

    private HttpInput http(Path dir, Endpoint endpoint, String resource) throws IOException {
        String reference = endpoint.credential();
        return new HttpInput(endpoint.request(resource), requestHeaders(dir, endpoint),
                reference == null ? null : () -> credential(dir, reference).authorization(),
                endpoint.connectTimeout(), endpoint.connectTimeout() + endpoint.readTimeout());
    }

    @Override public String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException {
        Path dir = directory(org, ns);
        if (Set.of("CSV","XML","JSON").contains(format)) {
            if (!Files.isReadable(dir)) throw new IOException();
            return "Directory accessible";
        }
        if (Connector.of(format).remoteDatabase())
            throw new Refused(Reach.REJECTED, "Test the saved database connection used by this reader");
        return open(dir, properties(dir, "reader-" + provider), format, get);
    }

    @Override public String probe(UUID org, UUID ns, Endpoint endpoint, boolean get) throws IOException {
        Path dir = directory(org, ns);
        boolean write = !endpoint.usage().equals("READ");
        if (endpoint.connector().equals("HTTP_JSON")) return open(http(dir, endpoint, null).within(PROBE_LIMIT), get);
        if (endpoint.connector().equals("FILE")) {
            Path folder;
            try { folder = folder(dir, endpoint.folder()); }
            catch (IOException missing) { throw new Refused(Reach.UNREACHABLE, "Folder not found in this namespace's data directory"); }
            if (!Files.isReadable(folder) || write && !Files.isWritable(folder))
                throw new Refused(Reach.NOT_PERMITTED, "The service does not have access to this folder");
            return write ? "Folder accessible for writing" : "Folder accessible";
        }
        try (var db = connect(dir, endpoint, true)) {
            if (endpoint.remoteDatabase()) return product(db);
            var names = endpoint.database();
            if (write && !Files.isWritable(stored(parent(dir, names), names.getLast(), endpoint.connector().equals("H2"))))
                throw new Refused(Reach.NOT_PERMITTED, "The service cannot write to this database");
            // SQLite opens any file. This reads its header alone and fails when it is not a database.
            if (endpoint.connector().equals("SQLITE")) try (var sql = db.createStatement()) {
                sql.executeQuery("PRAGMA schema_version").close();
            }
            return product(db);
        } catch (SQLException e) { throw new Refused(Reach.UNREACHABLE, "The database could not be opened"); }
    }

    private static String product(Connection db) throws SQLException {
        return db.getMetaData().getDatabaseProductName() + " " + db.getMetaData().getDatabaseProductVersion();
    }

    private static String open(HttpInput http, boolean get) throws IOException {
        if (get) http.get(null, () -> {}); else http.handshake();
        return get ? "GET accepted" : "Handshake succeeded";
    }

    /** Opens the endpoint read only. No table or business record is read. */
    private static String open(Path dir, Properties props, String format, boolean get) throws IOException {
        if (format.equals("HTTP_JSON")) return open(HttpInput.settings(props), get);
        JdbcSettings.validate(props,format);
        try (var db = connect(dir, props, format, true)) {
            return product(db);
        } catch (SQLException e) { throw new IOException("Database unavailable"); }
    }

    /** Reads the pipeline's fields by name. Naming the table stops SQLite from reading a missing column as text. */
    private static String select(String table, TableSchema schema) {
        return schema.columns().stream().map(c -> "src.\"" + c.name().replace("\"", "\"\"") + "\"")
                .collect(java.util.stream.Collectors.joining(",", "SELECT ", " FROM " + JdbcRecords.tableName(table) + " src"));
    }

    @Override public RecordSource input(UUID org, UUID ns, Recipe.Binding binding, boolean primary,
                                         Endpoint endpoint, Wait wait) throws IOException {
        Path dir = directory(org, ns);
        Connector c = binding == null ? Connector.CSV : binding.connector();
        String resource = endpoint == null ? null : binding.connection().resource();
        if (endpoint != null && (endpoint.problem() != null || !endpoint.serves(c.format(), false)
                || endpoint.sourceProblem(c.format(), binding.connection()) != null)) throw new IOException("Invalid connection");
        if (c.database()) {
            if (endpoint != null) {
                var query = binding.connection().query();
                String sql = query == null ? select(resource, binding.schema()) : query.statement();
                var arguments = query == null ? List.of() : query.arguments();
                return JdbcRecords.read(connect(dir, endpoint, true), c, binding.schema(), sql, arguments);
            }
            if (c.remoteDatabase()) throw new IOException("A saved database connection is required");
            var props = properties(dir, "reader-" + binding.providerId());
            var settings = JdbcSettings.validate(props,c.format());
            return JdbcRecords.read(connect(dir, props, c.format(), true), c, binding.schema(), settings.query(), settings.params());
        }
        if (c.format().equals("HTTP_JSON"))
            return (endpoint == null ? HttpInput.settings(properties(dir, "reader-" + binding.providerId()))
                    : http(dir, endpoint, resource)).stage(dir, c, binding.schema(), wait);
        String extension = "." + c.format().toLowerCase(Locale.ROOT);
        Path path;
        if (endpoint == null) path = dir.resolve((primary ? "input" : "reader-" + binding.providerId()) + extension);
        else {
            var names = endpoint.file(resource);
            path = parent(dir, names).resolve(names.getLast());
        }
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

    @Override public RecordSink stage(UUID org, UUID ns, UUID id, TableSchema schema, Connector c,
                                       Endpoint endpoint, String resource) throws IOException {
        Path dir = directory(org, ns);
        if (endpoint != null && (endpoint.problem() != null || !endpoint.serves(c.format(), true)
                || endpoint.unusable(c.format(), true, resource) != null)) throw new IOException("Invalid connection");
        if (c.database()) {
            if (endpoint != null) return JdbcRecords.append(connect(dir, endpoint, false), resource, schema);
            if (c.remoteDatabase()) throw new IOException("A saved database connection is required");
            var props = properties(dir, "output");
            if (!c.format().equals(props.getProperty("format"))) throw new IOException("Wrong database product");
            return JdbcRecords.append(connect(dir,props,c.format(),false), props.getProperty("table",""),schema);
        }
        if (resource == null) resource = (Boolean.TRUE.equals(c.replace()) ? "output" : id.toString())
                + "." + c.format().toLowerCase(Locale.ROOT);
        var names = endpoint == null ? List.of(resource) : endpoint.file(resource);
        return DocumentWriter.stage(parent(dir, names).resolve(names.getLast()), schema, c);
    }

}
