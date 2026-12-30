package dev.mars.jtable.pipeline.execution;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.net.URI;
import java.util.*;

/**
 * Where a connection points and how to reach it. An editor supplies every value, so all of it is untrusted.
 * The checks here are offline. Their messages never repeat rejected text, because it may hold a secret.
 */
public record Endpoint(String connector, String usage, String location, String credential,
                       Integer connectTimeoutMs, Integer readTimeoutMs,
                       @JsonInclude(JsonInclude.Include.NON_EMPTY) List<String> headers) {
    public Endpoint(String connector, String usage, String location, String credential,
                    Integer connectTimeoutMs, Integer readTimeoutMs) {
        this(connector, usage, location, credential, connectTimeoutMs, readTimeoutMs, List.of());
    }
    public record Problem(String field, String message) {}

    public static final int CONNECT_TIMEOUT = 10_000, READ_TIMEOUT = 30_000;
    private static final int MAX_CONNECT = 30_000, MAX_READ = 60_000;
    private static final Set<String> FILES = Set.of("CSV", "JSON", "XML");
    private static final Set<String> KINDS = Set.of("FILE", "H2", "SQLITE", "ORACLE", "SQLSERVER", "HTTP_JSON");
    private static final Set<String> USES = Set.of("READ", "WRITE", "BOTH");
    public static final Set<String> HTTP_HEADERS = Set.of("accept", "accept-language", "user-agent", "x-request-id");

    public Endpoint {
        headers = headers == null ? List.of() : List.copyOf(headers);
        location = location == null ? null : location.strip();
        credential = credential == null || credential.isBlank() ? null : credential.strip();
    }

    /** The first problem in the settings, or null. */
    public Problem problem() {
        if (connector == null || !KINDS.contains(connector)) return new Problem("connector", "Choose a connection type");
        boolean http = connector.equals("HTTP_JSON");
        if (usage == null || !USES.contains(usage)) return new Problem("usage", "Choose reading, writing or both");
        if (http && !usage.equals("READ")) return new Problem("usage", "HTTP connections are read only");
        if (!http && !headers.isEmpty()) return new Problem("headers", "Only HTTP connections use request headers");
        var seen = new TreeSet<String>(String.CASE_INSENSITIVE_ORDER);
        for (var header : headers) {
            if (!HTTP_HEADERS.contains(header.toLowerCase(Locale.ROOT)) || !seen.add(header))
                return new Problem("headers", "Choose each permitted HTTP header once. Values come from the server");
        }
        if (location == null || location.length() > 1000 || !located()) return new Problem("location", switch (connector) {
            case "FILE" -> "Enter a folder in this namespace's data directory, such as feeds/daily. "
                    + "Enter . for the directory itself. Absolute paths and .. are not accepted";
            case "H2" -> "Enter a URL such as jdbc:h2:file:ledger for a database in this namespace's data directory. "
                    + "Passwords and other URL settings are not accepted";
            case "ORACLE" -> "Use jdbc:oracle:thin:@tcps://host:2484/service without credentials or settings";
            case "SQLSERVER" -> "Use jdbc:sqlserver://host:1433;databaseName=Ledger without other settings";
            case "SQLITE" -> "Enter a URL such as jdbc:sqlite:ledger.db for a database in this namespace's data directory. "
                    + "The file name ends in .db, .sqlite or .sqlite3";
            default -> "Enter an https:// base URL without a user name, password or query. http:// is accepted only for localhost";
        });
        if (remoteDatabase() && credential == null)
            return new Problem("credential", "Choose the credential reference for this database");
        if (credential != null && !connector.equals("H2") && !http && !remoteDatabase())
            return new Problem("credential", "Files and SQLite databases do not use a credential");
        if (credential != null && (credential.length() > 200
                || !credential.matches("[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*")))
            return new Problem("credential", "Enter a credential reference such as workspace/rates-reader, never the password or token");
        if (!http && !remoteDatabase() && (connectTimeoutMs != null || readTimeoutMs != null))
            return new Problem("connectTimeoutMs", "Only HTTP and remote databases use timeouts");
        if (connectTimeoutMs != null && (connectTimeoutMs < 1 || connectTimeoutMs > MAX_CONNECT))
            return new Problem("connectTimeoutMs", "Enter a connect timeout from 1 to " + MAX_CONNECT + " ms");
        if (readTimeoutMs != null && (readTimeoutMs < 1 || readTimeoutMs > MAX_READ))
            return new Problem("readTimeoutMs", "Enter a read timeout from 1 to " + MAX_READ + " ms");
        return null;
    }

    public boolean remoteDatabase() { return "ORACLE".equals(connector) || "SQLSERVER".equals(connector); }

    private boolean located() {
        if (remoteDatabase()) {
            boolean oracle = connector.equals("ORACLE");
            String prefix = oracle ? "jdbc:oracle:thin:@" : "jdbc:sqlserver:";
            if (!location.startsWith(prefix)) return false;
            String address = location.substring(prefix.length());
            if (oracle && address.startsWith("tcps:")) address = address.substring(5);
            else if (oracle && !address.startsWith("//127.0.0.1:") && !address.startsWith("//localhost:")) return false;
            var match = java.util.regex.Pattern.compile("//([A-Za-z0-9.-]{1,253}):([0-9]{1,5})"
                    + (oracle ? "/[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}" : ";databaseName=[A-Za-z0-9_][A-Za-z0-9_-]{0,127}"))
                    .matcher(address);
            if (!match.matches()) return false;
            int port = Integer.parseInt(match.group(2));
            return port > 0 && port <= 65535 && URI.create("tcp://" + match.group(1)).getHost() != null;
        }
        if (connector.equals("HTTP_JSON")) return base() != null;
        return connector.equals("FILE") ? path(location) != null : database() != null;
    }

    public boolean serves(String format, boolean output) {
        return (connector.equals("FILE") ? FILES.contains(format) : connector.equals(format))
                && (usage.equals("BOTH") || usage.equals(output ? "WRITE" : "READ"));
    }

    public int connectTimeout() { return connectTimeoutMs == null ? CONNECT_TIMEOUT : connectTimeoutMs; }
    public int readTimeout() { return readTimeoutMs == null ? READ_TIMEOUT : readTimeoutMs; }

    /**
     * Names below the namespace directory, or null when the text is anything else. The directory itself is empty.
     * Hidden names, parent steps, drives, absolute paths, device names and URL syntax all fall outside this form.
     */
    private static List<String> path(String text) {
        if (text.equals(".")) return List.of();
        var names = List.of((text.startsWith("./") ? text.substring(2) : text).split("/", -1));
        for (var name : names) {
            if (!name.matches("[\\p{L}\\p{N}_][\\p{L}\\p{N}._ -]{0,99}") || name.endsWith(".") || name.endsWith(" ")
                    || name.matches("(?i)(con|prn|aux|nul|com[0-9]|lpt[0-9])(\\..*)?")) return null;
        }
        return names.size() > 16 ? null : names;
    }

    public String sourceProblem(String format, Recipe.ConnectionPin pin) {
        if (pin.query() == null) return unusable(format, false, pin.resource());
        if (!remoteDatabase() && !connector.equals("H2") && !connector.equals("SQLITE")) return "Only a database reader can use a source query";
        return pin.query().problem(remoteDatabase());
    }

    /** The folder of a file connection. */
    public List<String> folder() { return path(location); }

    /** The path in a JDBC URL. H2 leaves out its file extension. Anything after the path would be a driver setting. */
    public List<String> database() {
        String prefix = connector.equals("H2") ? "jdbc:h2:" : "jdbc:sqlite:";
        if (!location.startsWith(prefix)) return null;
        String text = location.substring(prefix.length());
        if (connector.equals("H2") && text.startsWith("file:")) text = text.substring(5);
        var names = path(text);
        return names == null || names.isEmpty()
                || connector.equals("SQLITE") && !names.getLast().matches("(?i).+\\.(db|sqlite|sqlite3)") ? null : names;
    }

    /** Shared transport rules for named HTTP endpoints and deployment-supplied URLs. */
    public static boolean validHttpOrigin(URI uri) {
        String host = uri.getHost();
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host);
        int port = uri.getPort();
        return host != null && uri.getUserInfo() == null && uri.getRawFragment() == null
                && (port == -1 || port > 0 && port <= 65535)
                && ("https".equals(uri.getScheme()) || local && "http".equals(uri.getScheme()));
    }

    private URI base() {
        try {
            var uri = new URI(location);
            return !validHttpOrigin(uri) || uri.getRawQuery() != null || climbs(uri) ? null : uri;
        } catch (java.net.URISyntaxException e) { return null; }
    }

    private static boolean climbs(URI uri) {
        return uri.getPath() != null && Arrays.asList(uri.getPath().split("[/\\\\]")).contains("..");
    }

    /** Names that suggest a secret. A location is stored and shown, so it must not carry one. */
    public static boolean secret(String query) {
        return query != null && query.matches("(?is).*(token|key|password|secret|signature|credential).*");
    }

    /** The URL for one request, or null. The path and query are added to the base and cannot change its host. */
    public URI request(String resource) {
        var base = base();
        if (base == null || resource == null) return base;
        if (resource.startsWith("//") || resource.contains("#")) return null;
        String root = location.replaceAll("/+$", "");
        try {
            var uri = new URI(root + (resource.startsWith("?") || resource.startsWith("/") ? "" : "/") + resource);
            return !base.getHost().equals(uri.getHost()) || base.getPort() != uri.getPort() || uri.getUserInfo() != null
                    || climbs(uri) || secret(uri.getQuery()) ? null : uri;
        } catch (java.net.URISyntaxException e) { return null; }
    }

    /** A file below the connection's folder, as names from the namespace directory. */
    public List<String> file(String resource) {
        var names = new ArrayList<>(folder());
        names.addAll(path(resource));
        return List.copyOf(names);
    }

    /**
     * What a source or output uses at this endpoint: a file, a table, or a request path and query. Null when usable.
     * A file keeps the extension of its format, so a pipeline can never read or replace a settings file.
     */
    public String unusable(String format, boolean output, String resource) {
        if (connector.equals("HTTP_JSON")) return request(resource) != null ? null
                : "Enter a path and query below the base URL, such as rates?date=2026-12-01, without passwords, tokens or keys";
        if (remoteDatabase()) return resource != null && resource.matches("([A-Za-z_][A-Za-z0-9_]{0,127}\\.)?[A-Za-z_][A-Za-z0-9_]{0,127}")
                ? null : "Enter an existing table or schema.table using letters, digits and underscores";
        if (!connector.equals("FILE")) return resource != null && resource.matches("[A-Za-z_][A-Za-z0-9_]{0,127}") ? null
                : "Enter the name of an existing table, using letters, digits and underscores";
        if (resource == null && output) return null;
        String extension = "." + format.toLowerCase(Locale.ROOT);
        var names = resource == null ? null : path(resource);
        return names != null && !names.isEmpty() && names.getLast().toLowerCase(Locale.ROOT).endsWith(extension) ? null
                : "Enter a file name that ends in " + extension + ", such as daily/holdings" + extension;
    }
}
