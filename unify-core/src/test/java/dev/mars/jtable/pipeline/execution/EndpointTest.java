package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.pipeline.execution.Recipe.ConnectionPin;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class EndpointTest {
    private static Endpoint at(String connector, String location) { return new Endpoint(connector, "READ", location, null, null, null); }

    private static String field(Endpoint endpoint) { return endpoint.problem() == null ? null : endpoint.problem().field(); }

    @ParameterizedTest @CsvSource({
            "ORACLE,jdbc:oracle:thin:@tcps://ora.example.org:2484/ledger.example.org",
            "ORACLE,jdbc:oracle:thin:@//127.0.0.1:1521/FREEPDB1",
            "SQLSERVER,jdbc:sqlserver://sql.example.org:1433;databaseName=Ledger"
    })
    void remoteDatabasesRequireAReferenceAndSupportTablesQueriesAndAppend(String kind, String url) {
        var db = new Endpoint(kind, "BOTH", url, "finance/ledger", 1000, 5000);
        assertNull(db.problem());
        assertEquals("credential", field(at(kind, url)));
        var format = dev.mars.jtable.io.common.stream.Connector.of(kind);
        assertTrue(format.database());
        format.validate(true);
        assertNull(db.unusable(kind, true, "Finance.Report"));
        assertNotNull(db.unusable(kind, true, "a.b.c"));
        assertNotNull(db.unusable(kind, true, "Report; DELETE"));
        assertTrue(db.serves(kind, true));
        assertFalse(db.serves("SQLITE", false));
        var query = new SourceQuery("SELECT id FROM Finance.Report WHERE id > ?",
                List.of(new Recipe.Parameter("min", dev.mars.jtable.core.schema.LogicalType.INT32, "0")));
        assertNull(db.sourceProblem(kind, new ConnectionPin(UUID.randomUUID(), 1, null, query)));
        assertNotNull(db.sourceProblem(kind, new ConnectionPin(UUID.randomUUID(), 1, null,
                new SourceQuery("SELECT id INTO copy FROM Finance.Report", List.of()))));
    }

    @ParameterizedTest @CsvSource({
            "ORACLE,jdbc:oracle:thin:user/secret@//localhost:1521/db",
            "ORACLE,jdbc:oracle:thin:@//external.example.org:1521/db",
            "ORACLE,jdbc:oracle:thin:@tcps://host:2484/db?password=secret",
            "ORACLE,jdbc:oracle:thin:@tcps://host:65536/db",
            "SQLSERVER,jdbc:sqlserver://host:1433;databaseName=db;trustServerCertificate=true",
            "SQLSERVER,jdbc:sqlserver://user:secret@host:1433;databaseName=db",
            "SQLSERVER,jdbc:sqlserver://host:0;databaseName=db",
            "SQLSERVER,jdbc:sqlserver://host:1433;databaseName=db;password=secret"
    })
    void remoteUrlsCannotOverrideDriverSettings(String kind, String url) {
        var problem = at(kind, url).problem();
        assertEquals("location", problem.field());
        assertFalse(problem.message().contains("secret"));
    }

    @Test void acceptsEachKindOfLocation() {
        assertEquals(List.of(), at("FILE", ".").folder());
        assertEquals(List.of("feeds", "daily rates"), at("FILE", " ./feeds/daily rates ").folder());
        assertEquals(List.of("ledger"), at("H2", "jdbc:h2:ledger").database());
        assertEquals(List.of("db", "ledger"), at("H2", "jdbc:h2:file:./db/ledger").database());
        assertEquals(List.of("ledger.db"), at("SQLITE", "jdbc:sqlite:ledger.db").database());
        for (var good : List.of(at("FILE", "."), at("FILE", "Zürich/2026-12"), at("H2", "jdbc:h2:file:./db/ledger"),
                at("SQLITE", "jdbc:sqlite:./ledger.sqlite3"), at("HTTP_JSON", "https://rates.example.com/v1/"),
                at("HTTP_JSON", "http://localhost:8080"), at("HTTP_JSON", "http://[::1]:8080/")))
            assertNull(good.problem(), good.toString());
    }

    @ParameterizedTest @ValueSource(strings = {"", "/", "/etc", "C:/feeds", "C:\\feeds", "\\\\host\\share", "..", "feeds/../..", "feeds//daily",
            "feeds/", ".hidden", "~/feeds", "feeds.", "nul", "a/com1.csv", "feeds:stream", "https://user:secret@example.com/", "a;INIT=x", "a\nb"})
    void foldersStayInsideTheNamespaceDirectory(String location) {
        assertEquals("location", field(at("FILE", location)));
        assertEquals("location", field(at("H2", "jdbc:h2:file:" + location)));
        assertEquals("location", field(at("SQLITE", "jdbc:sqlite:" + location + (location.isEmpty() ? "" : "/x"))));
    }

    @ParameterizedTest @ValueSource(strings = {"jdbc:h2:mem:x", "jdbc:h2:tcp://host/x", "jdbc:h2:file:x;PASSWORD=secret",
            "jdbc:h2:file:x;INIT=RUNSCRIPT FROM 'http://example.com/a.sql'", "jdbc:sqlite:x.db", "jdbc:h2:", "jdbc:h2:.", "ledger"})
    void databaseUrlsCarryNoSettingsOrServers(String location) {
        assertEquals("location", field(at("H2", location)));
    }

    @ParameterizedTest @ValueSource(strings = {"jdbc:sqlite::memory:", "jdbc:sqlite:x.db?password=secret", "jdbc:sqlite:credentials.properties",
            "jdbc:sqlite:file:x.db", "jdbc:h2:x.db", "jdbc:sqlite:"})
    void sqliteUrlsNameOneDatabaseFile(String location) {
        assertEquals("location", field(at("SQLITE", location)));
    }

    @ParameterizedTest @ValueSource(strings = {"http://example.com/", "https://user:secret@example.com", "https://user@example.com",
            "https://example.com/?token=secret", "https://example.com/#top", "https://example.com/a/../b", "https://example.com/%2e%2e/b",
            "file:///etc/passwd", "ftp://example.com", "https:///rates", "rates", "http://localhost.example.com/", "https://exa mple.com"})
    void baseUrlsAreEncryptedAndCarryNoSecret(String location) {
        var problem = at("HTTP_JSON", location).problem();
        assertEquals("location", problem.field());
        assertFalse(problem.message().contains("secret"));
    }

    @Test void explicitHttpPortsMustBeUsableByTheClient() {
        for (String port : List.of("0","65536","99999"))
            assertEquals("location",field(at("HTTP_JSON","https://example.org:"+port+"/feeds")));
        for (String port : List.of("1","443","65535"))
            assertNull(at("HTTP_JSON","https://example.org:"+port+"/feeds").problem());
    }

    @Test void checksUseCredentialAndTimeouts() {
        assertEquals("connector", field(at("CSV", ".")));
        assertEquals("connector", field(at(null, ".")));
        assertEquals("usage", field(new Endpoint("FILE", "ANY", ".", null, null, null)));
        assertEquals("usage", field(new Endpoint("HTTP_JSON", "BOTH", "https://example.com", null, null, null)));
        for (var reference : List.of("workspace/rates-reader", "a", "a.b_c/d"))
            assertNull(new Endpoint("H2", "BOTH", "jdbc:h2:x", reference, null, null).problem());
        for (var reference : List.of("Bearer abc", "/a", "a/", "a//b", "../a", "a=b", "x".repeat(201)))
            assertEquals("credential", field(new Endpoint("H2", "READ", "jdbc:h2:x", reference, null, null)));
        assertNull(new Endpoint("FILE", "READ", ".", "  ", null, null).credential());
        assertEquals("credential", field(new Endpoint("SQLITE", "READ", "jdbc:sqlite:x.db", "a", null, null)));
        var defaults = at("HTTP_JSON", "https://example.com");
        assertEquals(List.of(10_000, 30_000), List.of(defaults.connectTimeout(), defaults.readTimeout()));
        assertEquals("connectTimeoutMs", field(new Endpoint("FILE", "READ", ".", null, 5, null)));
        assertEquals("connectTimeoutMs", field(new Endpoint("HTTP_JSON", "READ", "https://example.com", null, 0, null)));
        assertEquals("readTimeoutMs", field(new Endpoint("HTTP_JSON", "READ", "https://example.com", null, 30_000, 60_001)));
    }

    @ParameterizedTest @CsvSource(nullValues = "-", value = {"-,https://example.com:444/v1/", "rates,https://example.com:444/v1/rates",
            "/rates?date=2026-12-01,https://example.com:444/v1/rates?date=2026-12-01", "?page=1,https://example.com:444/v1?page=1",
            "@other.example/x,https://example.com:444/v1/@other.example/x"})
    void requestsStayBelowTheBaseUrl(String resource, String expected) {
        var endpoint = at("HTTP_JSON", "https://example.com:444/v1/");
        assertNull(endpoint.unusable("HTTP_JSON", false, resource));
        assertEquals(expected, endpoint.request(resource).toString());
    }

    @ParameterizedTest @ValueSource(strings = {"//other.example/x", "../admin", "a/%2E%2E/%2e%2e/admin", "rates#x", "rates?api_key=1", "rates?t%6Fken=1", "a b"})
    void requestsCannotClimbOrCarrySecrets(String resource) {
        assertNotNull(at("HTTP_JSON", "https://example.com/v1").unusable("HTTP_JSON", false, resource));
        assertNotNull(at("HTTP_JSON", "https://example.com").unusable("HTTP_JSON", false, resource));
    }

    @Test void filesKeepTheExtensionOfTheirFormat() {
        var feeds = at("FILE", "feeds");
        assertEquals(List.of("feeds", "daily", "a.csv"), feeds.file("daily/a.csv"));
        assertNull(feeds.unusable("CSV", false, "daily/a.CSV"));
        assertNull(feeds.unusable("JSON", true, null));
        for (var bad : List.of("a.json", "credentials.properties", "../a.csv", ".csv", "/a.csv", "."))
            assertNotNull(feeds.unusable("CSV", true, bad), bad);
        assertNotNull(feeds.unusable("CSV", false, null));
        var ledger = at("H2", "jdbc:h2:ledger");
        assertNull(ledger.unusable("H2", false, "positions"));
        for (var bad : List.of("a.b", "\"x\"", "x y", "x;")) assertNotNull(ledger.unusable("H2", true, bad), bad);
        assertNotNull(ledger.unusable("H2", true, null));
    }

    @Test void onePinnedVersionServesSeveralFiles() {
        var id = new UUID(1, 1);
        var pin = new ConnectionPin(id, 2, " a.csv ");
        assertEquals("a.csv", pin.resource());
        assertEquals(new ConnectionPin(id, 2), pin.saved());
        assertEquals(new ConnectionPin(id, 2), new ConnectionPin(id, 2, " "));
        assertThrows(IllegalArgumentException.class, () -> new ConnectionPin(id, 1, "x".repeat(1001)));
    }
}
