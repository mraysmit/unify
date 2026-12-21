package dev.mars.unify.server;

import com.microsoft.playwright.*;
import com.microsoft.playwright.options.AriaRole;
import org.junit.jupiter.api.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.openapitools.client.ApiClient;
import org.openapitools.client.ApiException;
import org.openapitools.client.api.AdministrationResourceApi;
import org.openapitools.client.api.DesignResourceApi;
import org.openapitools.client.model.Design;
import org.openapitools.client.api.RunResourceApi;
import org.openapitools.client.model.Run;
import org.openapitools.client.model.PreviewInput;
import org.openapitools.client.model.SaveInput;
import org.openapitools.client.model.ExecutionInput;
import org.openapitools.client.model.DraftInput;
import org.openapitools.client.model.GrantInput;
import org.openapitools.client.model.Kind;
import org.openapitools.client.model.PreferencesInput;
import org.openapitools.client.model.ProviderInput;
import org.openapitools.client.model.Role;
import org.openapitools.client.model.StageKind;
import org.openapitools.client.model.StructureInput;
import org.openapitools.client.api.CapabilityResourceApi;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import java.util.zip.ZipFile;

import static org.junit.jupiter.api.Assertions.*;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class PackagedWorkbenchIT {
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient client = HttpClient.newHttpClient();
    private final String org = UUID.randomUUID().toString();
    private final String ns = UUID.randomUUID().toString();
    private final String path = "/api/v1/orgs/" + org + "/namespaces/" + ns + "/capabilities";
    private final Path ui = Path.of("../unify-ui");
    private final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:19-alpine");
    private static final String CSV = "id,name\n" + java.util.stream.IntStream.rangeClosed(1, 12)
            .mapToObj(i -> "%03d,sample-%d\n".formatted(i, i)).collect(java.util.stream.Collectors.joining());
    private static final String LIVE = CSV.replace("sample-", "server-");
    private Path storage;
    private LocalIssuer provider;
    private Process process;
    private String base;

    @BeforeAll void start(@org.junit.jupiter.api.io.TempDir Path storage) throws Exception {
        this.storage = storage;
        Files.writeString(Files.createDirectories(storage.resolve(org).resolve(ns)).resolve("input.csv"), LIVE);
        postgres.start();
        provider = new LocalIssuer();
        launch();
    }

    private void launch() throws Exception {
        Path log = Path.of("target/packaged.log");
        var builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-Dquarkus.http.port=0", "-Dquarkus.http.host=127.0.0.1",
                "-jar", "target/quarkus-app/quarkus-run.jar");
        builder.environment().putAll(Map.of("UNIFY_ISSUER", provider.issuer, "UNIFY_BROWSER_CLIENT", "browser",
                "UNIFY_AUDIENCE", "unify", "UNIFY_ORGANISATION", org, "UNIFY_NAMESPACE", ns,
                "UNIFY_ADMIN_GROUP", "administrators", "UNIFY_CSV_ROOT", storage.toString(),
                "UNIFY_DB_URL", postgres.getJdbcUrl(),
                "UNIFY_DB_USER", postgres.getUsername(), "UNIFY_DB_PASSWORD", postgres.getPassword()));
        builder.environment().put("UNIFY_WORKERS", "1");
        process = builder.redirectErrorStream(true).redirectOutput(log.toFile()).start();
        var listening = Pattern.compile("Listening on: (http://127[.]0[.]0[.]1:[0-9]+)");
        for (int i = 0; i < 300 && process.isAlive(); i++) {
            var match = listening.matcher(Files.readString(log));
            if (match.find()) {
                base = match.group(1);
                provider.callback = base + "/ui/";
                return;
            }
            Thread.sleep(100);
        }
        fail("Quarkus startup failed. See " + log.toAbsolutePath());
    }

    @AfterAll void stop() throws Exception {
        try { shutdown(); }
        finally {
            if (provider != null) provider.close();
            postgres.close();
        }
    }

    private void shutdown() throws Exception {
        if (process != null) {
            process.destroy();
            if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly();
        }
    }

    private HttpResponse<String> get(String endpoint, String token) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(base + endpoint)).timeout(Duration.ofSeconds(10));
        if (token != null) request.header("Authorization", "Bearer " + token);
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test void packagedContractAndResources() throws Exception {
        assertEquals(200, get("/q/health/ready", null).statusCode());
        var expected = json.readTree(Path.of("../unify-api/src/main/openapi/openapi.json").toFile());
        assertEquals(expected, json.readTree(get("/q/openapi?format=json", null).body()));
        assertEquals(expected, json.readTree(Path.of("target/contract/openapi.json").toFile()));
        try (var jar = new ZipFile(ui.resolve("target/unify-ui-" + System.getProperty("unify.version") + ".jar").toFile())) {
            var names = jar.stream().filter(e -> !e.isDirectory()).map(e -> e.getName()).toList();
            assertTrue(names.contains("META-INF/resources/ui/index.html"));
            for (var name : names) {
                assertTrue(name.matches("META-INF/(MANIFEST.MF|maven/[^/]+/unify-ui/pom[.](xml|properties)"
                        + "|resources/ui/(index[.]html|assets/[^/]+[.](js|css)))"), name);
            }
        }
    }

    @Test void generatedClientReadsScope() throws Exception {
        String token = provider.jwt("unify", true, 120);
        var config = new ApiClient().setScheme("http").setHost("127.0.0.1")
                .setPort(URI.create(base).getPort()).setBasePath("")
                .setRequestInterceptor(request -> request.header("Authorization", "Bearer " + token));
        var capabilities = new CapabilityResourceApi(config).discover(ns, org);
        assertEquals("Alex", capabilities.getDisplayName());
        assertTrue(capabilities.getActions().containsAll(List.of("DISCOVER", "SAVE", "ADMINISTER_STRUCTURE")));
        assertEquals("1", get(path, token).headers().firstValue("X-API-Version").orElseThrow());
    }

    @Test void rejectsInvalidCredentialsAndScope() throws Exception {
        String valid = provider.jwt("unify", true, 120);
        problem(path, null, 401);
        problem(path, "invalid", 401);
        problem(path, provider.jwt("unify", true, -120), 401);
        problem(path, provider.jwt("wrong", true, 120), 401);
        problem(path, provider.jwt("unify", List.of("administrators"), 120, "https://invalid.example"), 401);
        problem(path, provider.jwt("unify", false, 120), 403);
        problem(path.replace(org, UUID.randomUUID().toString()), valid, 403);
        problem(path.replace(ns, UUID.randomUUID().toString()), valid, 403);
        problem(path.replace(ns, "invalid"), valid, 400);
    }

    private void problem(String endpoint, String token, int status) throws Exception {
        var response = get(endpoint, token);
        assertEquals(status, response.statusCode());
        assertTrue(response.headers().firstValue("Content-Type").orElse("").startsWith("application/problem+json"),
                "Expected a structured problem for " + status);
        var problem = json.readTree(response.body());
        assertEquals(status, problem.get("status").asInt());
        assertEquals(response.headers().firstValue("X-Correlation-ID").orElseThrow(),
                problem.get("correlationId").asString());
        assertFalse(response.body().contains("Alex"));
    }

    private ApiClient api(String... groups) throws Exception {
        String token = provider.jwt("unify", List.of(groups), 300, provider.issuer);
        return new ApiClient().setScheme("http").setHost("127.0.0.1")
                .setPort(URI.create(base).getPort()).setBasePath("")
                .setRequestInterceptor(request -> request.header("Authorization", "Bearer " + token));
    }

    private static String tag(long revision) { return "\"" + revision + "\""; }

    private static void rejected(int status, org.junit.jupiter.api.function.Executable action) {
        var failure = assertThrows(ApiException.class, action);
        assertEquals(status, failure.getCode(), failure.getResponseBody());
        assertFalse(failure.getResponseBody().contains("total"));
    }

    @Test @Order(2) void grantsAreScopedAuditedAndRevocable() throws Exception {
        var oid = UUID.fromString(org);
        var nid = UUID.fromString(ns);
        var admin = new AdministrationResourceApi(api("administrators"));
        var last = admin.listGrants(oid, null).getFirst();
        rejected(409, () -> admin.revokeGrant(last.getId(), oid, null));
        var auditor = new DesignResourceApi(api("auditors"));
        rejected(403, () -> auditor.catalogue(nid, oid, null, null, null, 10, null));
        var grant = admin.addGrant(oid, new GrantInput().role(Role.VIEWER).group("auditors"), nid);
        assertNotNull(auditor.catalogue(nid, oid, null, null, null, 10, null).getTotal());
        rejected(403, () -> auditor.registerProvider(nid, oid, reader("Denied")));
        var other = admin.createStructure(oid, structure(Kind.NAMESPACE, "Private"));
        rejected(403, () -> auditor.catalogue(other.getId(), oid, null, null, null, 10, null));
        var contexts = new AdministrationResourceApi(api("auditors")).contexts();
        assertTrue(contexts.stream().allMatch(c -> c.getNamespace().getId().equals(nid)));
        rejected(403, () -> new AdministrationResourceApi(api("auditors")).listGrants(oid, null));
        admin.revokeGrant(grant.getId(), oid, nid);
        rejected(403, () -> auditor.catalogue(nid, oid, null, null, null, 10, null));
        rejected(409, () -> admin.removeStructure(nid, Kind.NAMESPACE, oid, tag(1)));
        admin.removeStructure(other.getId(), Kind.NAMESPACE, oid, tag(1));
        try (var db = postgres.createConnection(""); var sql = db.createStatement();
             var rows = sql.executeQuery("select event,actor from grant_event where group_name='auditors' order by seq")) {
            for (String event : List.of("INSERT", "DELETE")) {
                assertTrue(rows.next());
                assertEquals(event, rows.getString(1));
                assertEquals("u1", rows.getString(2));
            }
            assertFalse(rows.next());
        }
    }

    private static StructureInput structure(Kind kind, String name) {
        return new StructureInput().kind(kind).name(name).description("");
    }

    private static ProviderInput reader(String name) {
        return new ProviderInput().kind("READER_PROVIDER").name(name).category("Files")
                .connector("CSV").description("Source");
    }

    @Test @Order(3) void workspaceRecoveryAndVersionConflicts() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid, structure(Kind.NAMESPACE, "Investments")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var other = admin.createStructure(oid, structure(Kind.WORKSPACE, "Review")).getId();
        var editor = new DesignResourceApi(api("administrators"));
        var source = editor.registerProvider(nid, oid, reader("Prices"));
        rejected(409, () -> editor.registerProvider(nid, oid, reader("PRICES")));
        editor.registerProvider(UUID.fromString(ns), oid, reader("Prices"));
        var input = new DraftInput().baseVersion(0).design(new Design().name("Holdings").description("first")
                .readerId(source.getId()).readerVersion(1));
        var subject = "new:" + UUID.randomUUID();
        rejected(422, () -> editor.applyDraft(subject, ws, UUID.fromString(ns), oid, input, tag(0)));
        var draft = editor.applyDraft(subject, ws, nid, oid, input, tag(0));
        rejected(412, () -> editor.applyDraft(subject, ws, nid, oid, input, tag(0)));
        var saved = editor.saveDraft(subject, ws, nid, oid, new SaveInput().sample(CSV), tag(draft.getRevision()));
        String pipeline = saved.getSubject();
        UUID definition = UUID.fromString(pipeline.substring("pipeline:".length()));
        assertEquals(1, saved.getBaseVersion());
        var revision = editor.reviseProvider(source.getId(), nid, oid, reader("Prices").description("Changed"), tag(1));
        assertEquals(2, revision.getVersion());
        assertEquals(1, editor.loadVersion(definition, 1, nid, oid).getReaderVersion());
        rejected(412, () -> editor.reviseProvider(source.getId(), nid, oid, reader("Prices"), tag(1)));
        assertEquals("u1", editor.loadVersion(definition, 1, nid, oid).getCreatedBy());
        rejected(404, () -> editor.loadVersion(definition, 1, UUID.fromString(ns), oid));
        assertEquals(0L, editor.readDraft(pipeline, other, nid, oid).getRevision());
        input.baseVersion(1).getDesign().description("reviewer's edits");
        var review = editor.applyDraft(pipeline, other, nid, oid, input, tag(0));
        input.getDesign().description("second");
        var edit = editor.applyDraft(pipeline, ws, nid, oid, input, tag(saved.getRevision()));
        assertEquals(2, editor.saveDraft(pipeline, ws, nid, oid, new SaveInput().sample(CSV), tag(edit.getRevision())).getBaseVersion());
        rejected(409, () -> editor.saveDraft(pipeline, other, nid, oid, new SaveInput().sample(CSV), tag(review.getRevision())));
        rejected(409, () -> admin.removeStructure(other, Kind.WORKSPACE, oid, tag(1)));
        rejected(409, () -> admin.removeStructure(nid, Kind.NAMESPACE, oid, tag(1)));
        editor.setPreferences(other, nid, oid, new PreferencesInput().layout("list"), tag(0));
        shutdown();
        launch();
        var reopened = new DesignResourceApi(api("administrators"));
        var restored = reopened.readDraft(pipeline, other, nid, oid);
        assertEquals("reviewer's edits", restored.getDesign().getDescription());
        assertEquals("first", reopened.loadVersion(definition, 1, nid, oid).getDescription());
        assertEquals("second", reopened.loadVersion(definition, 2, nid, oid).getDescription());
        var manager = new AdministrationResourceApi(api("administrators"));
        assertEquals("list", manager.contexts().getFirst().getLayout());
        reopened.discardDraft(pipeline, other, nid, oid, tag(restored.getRevision()));
        assertEquals(2, reopened.readDraft(pipeline, other, nid, oid).getBaseVersion());
        manager.removeStructure(other, Kind.WORKSPACE, oid, tag(1));
        assertEquals("Holdings", reopened.loadVersion(definition, 2, nid, oid).getName());
    }

    @Test @Order(4) void rejectsExtraFieldsAndMissingPreconditions() throws Exception {
        String token = provider.jwt("unify", true, 120);
        var config = api("administrators");
        var scope = new AdministrationResourceApi(config).contexts().getFirst();
        UUID ws = scope.getWorkspace().getId();
        UUID nid = scope.getNamespace().getId();
        var drafts = "/api/v1/orgs/" + org + "/namespaces/" + nid + "/workspaces/" + ws + "/drafts";
        String subject = "new:" + UUID.randomUUID();
        var request = HttpRequest.newBuilder(URI.create(base + drafts + "/" + subject))
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + token)
                .header("If-Match", tag(0)).PUT(HttpRequest.BodyPublishers.ofString("""
                        {"baseVersion":0,"design":{"name":"Reject","description":"","rows":["forbidden-sample"]}}
                        """));
        var response = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(400, response.statusCode());
        assertFalse(response.body().contains("forbidden-sample"));
        assertEquals("invalid-request", json.readTree(response.body()).get("code").asString());
        assertFalse(get(drafts, token).body().contains(subject));
        request = HttpRequest.newBuilder(URI.create(base + drafts + "/" + subject))
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + token)
                .PUT(HttpRequest.BodyPublishers.ofString("""
                        {"baseVersion":0,"design":{"name":"Report","description":"","readerId":null,"readerVersion":null}}
                        """));
        var missing = client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(428, missing.statusCode(), missing.body());
        assertEquals("precondition-required", json.readTree(missing.body()).get("code").asString());
        assertFalse(get(drafts, token).body().contains(subject));
        assertFalse(Files.readString(Path.of("target/packaged.log")).contains(token));
    }

    @Test @Order(4) void largeCatalogueSearchAndPaging() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid, structure(Kind.NAMESPACE, "Inventory")).getId();
        try (var db = postgres.createConnection(""); var seed = db.prepareStatement("""
                with created as (
                    insert into definition(id,ns,kind,name)
                    select gen_random_uuid(),?,'READER_PROVIDER','Reader '||lpad(n::text,4,'0')
                    from generate_series(1,2500) n returning ns,id
                )
                insert into definition_version(ns,definition_id,version,envelope,sha256,created_by)
                select ns,id,1,'{"envelopeVersion":1,"kind":"READER_PROVIDER","body":{
                       "description":"Example","connector":"CSV","category":"Files"}}',repeat('a',64),'fixture'
                from created
                """)) {
            seed.setObject(1, nid);
            assertEquals(2500, seed.executeUpdate());
        }
        var client = new DesignResourceApi(api("administrators"));
        var page = client.catalogue(nid, oid, "Files", null, "READER_PROVIDER", 20, "");
        assertEquals(2500L, page.getTotal());
        assertEquals(20, page.getEntries().size());
        var next = client.catalogue(nid, oid, "Files", page.getNext(), "READER_PROVIDER", 20, "");
        assertEquals("Reader 0021", next.getEntries().getFirst().getName());
        var match = client.catalogue(nid, oid, null, null, null, 20, "READER 2499");
        assertEquals(1L, match.getTotal());
        assertEquals("Reader 2499", match.getEntries().getFirst().getName());
        rejected(422, () -> client.catalogue(nid, oid, null, "?", null, 20, ""));
        rejected(422, () -> client.catalogue(nid, oid, null, null, null, 201, ""));
    }

    private Run terminal(RunResourceApi api, UUID id, UUID nid, UUID oid) throws Exception {
        for (int i = 0; i < 120; i++) {
            var run = api.getRun(id, nid, oid);
            if (run.getEndedAt() != null) return run;
            Thread.sleep(100);
        }
        return fail("Run did not finish " + id);
    }

    @Test @Order(6) void csvPreviewExecutionAndHistory() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid, structure(Kind.NAMESPACE, "CSV jobs")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        var input = Files.writeString(dir.resolve("input.csv"), LIVE);
        admin.addGrant(oid, new GrantInput().group("editors").role(Role.EDITOR), nid);
        admin.addGrant(oid, new GrantInput().group("operators").role(Role.OPERATOR), nid);
        var source = new DesignResourceApi(api("administrators")).registerProvider(nid, oid, reader("Quotes"));
        var editor = new DesignResourceApi(api("editors"));
        var previews = new RunResourceApi(api("editors"));
        var subject = "new:" + UUID.randomUUID();
        var design = new Design().name("Holdings").description("").readerId(source.getId()).readerVersion(1);
        var draft = editor.applyDraft(subject, ws, nid, oid, new DraftInput().baseVersion(0).design(design), tag(0));
        var request = new PreviewInput().subject(subject).revision(draft.getRevision() + 1).sample(CSV);
        rejected(412, () -> previews.previewCsv(ws, nid, oid, request));
        rejected(422, () -> editor.saveDraft(subject, ws, nid, oid, new SaveInput().sample("id,name\nsecret\n"),
                tag(draft.getRevision())));
        var sample = previews.previewCsv(ws, nid, oid, request.revision(draft.getRevision())).getSample();
        assertEquals(5, sample.getRows().size());
        assertEquals(5, sample.getLimit());
        assertTrue(sample.getLimitReached());
        assertEquals(List.of("001", "sample-1"), sample.getRows().getFirst());
        assertEquals(CSV.substring(0, CSV.indexOf("006,")), sample.getCsv());
        var saved = editor.saveDraft(subject, ws, nid, oid, new SaveInput().sample(CSV), tag(draft.getRevision()));
        try (var paths = Files.list(dir)) { assertEquals(List.of(input), paths.toList()); }
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var job = new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(UUID.randomUUID());
        rejected(403, () -> previews.submitExecution(nid, oid, job));
        var operator = new RunResourceApi(api("operators"));
        var id = operator.submitExecution(nid, oid, job).getId();
        assertEquals(id, operator.submitExecution(nid, oid, job).getId());
        rejected(409, () -> operator.submitExecution(nid, oid, job.version(2)));
        var result = terminal(operator, id, nid, oid);
        assertEquals("COMPLETED", result.getStatus(), result.getIssue());
        assertEquals("COMMITTED", result.getDestination());
        assertEquals(12, result.getRecordsRead());
        assertEquals(12, result.getRecordsWritten());
        assertEquals("SQLite", result.getEngine());
        assertNotNull(result.getEngineVersion());
        var output = dir.resolve(id + ".csv");
        assertEquals(LIVE, Files.readString(output));
        rejected(409, () -> operator.cancelRun(id, nid, oid));
        rejected(404, () -> new RunResourceApi(api("administrators")).getRun(id, UUID.fromString(ns), oid));
        var url = "/api/v1/orgs/" + org + "/namespaces/" + nid + "/runs";
        var token = provider.jwt("unify", List.of("operators"), 120, provider.issuer);
        var events = get(url + "/" + id + "/events", token);
        assertEquals(200, events.statusCode(), events.body());
        assertTrue(events.body().startsWith("data:"), events.body());
        assertEquals("COMMITTED", json.readTree(events.body().substring(5)).get("destination").asString());
        assertEquals(id, operator.runHistory(nid, oid, null, 1).getFirst().getId());
        assertEquals("PREVIEW", operator.runHistory(nid, oid, id, 1).getFirst().getMode());
        for (boolean publishing : List.of(false, true)) {
            var stale = UUID.randomUUID();
            try (var db = postgres.createConnection(""); var sql = db.prepareStatement("""
                    insert into run_record (id, org, ns, mode, actor, submission, pipeline_id, pipeline_version,
                        reader_id, reader_version, status, publishing, claim, lease_until)
                    select ?, org, ns, mode, actor, gen_random_uuid(), pipeline_id, pipeline_version,
                        reader_id, reader_version, 'RUNNING', ?, gen_random_uuid(), clock_timestamp()-interval '1 second'
                    from run_record where id=?
                    """)) {
                sql.setObject(1, stale);
                sql.setBoolean(2, publishing);
                sql.setObject(3, id);
                assertEquals(1, sql.executeUpdate());
            }
            var abandoned = terminal(operator, stale, nid, oid);
            assertEquals("ABANDONED", abandoned.getStatus());
            assertEquals(publishing ? "UNKNOWN" : "NOT_STARTED", abandoned.getDestination());
        }
        Files.writeString(input, LIVE + "private-row\n");
        var bad = operator.submitExecution(nid, oid, job.version(1).submissionKey(UUID.randomUUID()));
        var failed = terminal(operator, bad.getId(), nid, oid);
        assertEquals("FAILED", failed.getStatus());
        assertEquals("NOT_STARTED", failed.getDestination());
        assertEquals(1, failed.getRejected());
        Files.writeString(input, "id,name\n" + "1,long\n".repeat(190000));
        var first = operator.submitExecution(nid, oid, job.submissionKey(UUID.randomUUID())).getId();
        for (int i = 0; i < 100 && operator.getRun(first, nid, oid).getStatus().equals("QUEUED"); i++) Thread.sleep(20);
        var second = operator.submitExecution(nid, oid, job.submissionKey(UUID.randomUUID())).getId();
        assertEquals("CANCELLED", operator.cancelRun(second, nid, oid).getStatus());
        operator.cancelRun(first, nid, oid);
        assertEquals("CANCELLED", terminal(operator, first, nid, oid).getStatus());
        try (var paths = Files.list(dir)) { assertEquals(Set.of(input, output), Set.copyOf(paths.toList())); }
        assertEquals(LIVE, Files.readString(output));
        for (String text : List.of(get(url, token).body(), Files.readString(Path.of("target/packaged.log")))) {
            for (String value : List.of("private-row", "server-12", "sample-1", token)) assertFalse(text.contains(value));
        }
    }

    @Test @Order(7) void stagedHoldingsAndPinnedView() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid, structure(Kind.NAMESPACE, "Holdings parity")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        var design = new DesignResourceApi(api("administrators"));
        var a = design.registerProvider(nid, oid, reader("Accounts")).getId();
        var b = design.registerProvider(nid, oid, reader("Instruments")).getId();
        var c = design.registerProvider(nid, oid, reader("Rates")).getId();
        Files.writeString(dir.resolve("input.csv"), StagesTest.HOLDINGS);
        Files.writeString(dir.resolve("reader-" + b + ".csv"), StagesTest.INSTRUMENTS);
        Files.writeString(dir.resolve("reader-" + c + ".csv"), StagesTest.RATES);
        var samples = json.writeValueAsString(Map.of("Holdings", StagesTest.HOLDINGS,
                "Instruments", StagesTest.INSTRUMENTS, "FxRates", StagesTest.RATES));
        var jobs = new RunResourceApi(api("administrators"));
        UUID view = null;
        for (var engine : List.of("sqlite", "duckdb")) {
            var recipe = json.readValue(StagesTest.holdings(engine, a, b, c).json(),
                    org.openapitools.client.model.Recipe.class);
            if (view != null) recipe.getStages().get(2).viewId(view).viewVersion(1);
            if (view == null) {
                var branched = json.readValue(StagesTest.holdings(engine,a,b,c).json(),
                        org.openapitools.client.model.Recipe.class);
                branched.getStages().add(2,new org.openapitools.client.model.Stage()
                        .kind(StageKind.SQL).name("AuditAmounts")
                        .inputs(List.of("Amounts")).statement("select account, amount from Amounts")
                        .rejectInvalid(false));
                var change = new org.openapitools.client.model.ResultRename().recipe(branched)
                        .before("Amounts").after("Money");
                var proposed = design.renameResult(nid,oid,change);
                assertEquals("Money",proposed.getStages().getFirst().getName());
                assertTrue(proposed.getStages().get(1).getInputs().contains("Money"));
                assertTrue(proposed.getStages().get(1).getStatement().contains("Money"));
                assertEquals(List.of("Money"),proposed.getStages().get(2).getInputs());
                assertTrue(proposed.getStages().get(2).getStatement().contains("Money"));
                assertEquals("Amounts",branched.getStages().getFirst().getName());
                rejected(422, () -> design.renameResult(nid,oid,change.after("Holdings")));
            }
            var check = new org.openapitools.client.model.Input().recipe(recipe);
            assertEquals("MULTI_JOIN", design.checkPlan(nid, oid, check).getShape());
            var rename = new org.openapitools.client.model.RenameInput().recipe(recipe)
                    .stage("Amounts").before("Holdings").after("Assets");
            assertTrue(design.proposeRename(nid, oid, rename).getAfter().contains("Assets"));
            String subject = "new:" + UUID.randomUUID();
            var body = new DraftInput().baseVersion(0).design(new Design().name("Positions " + engine)
                    .description("").readerId(a).readerVersion(1).recipe(recipe));
            var draft = design.applyDraft(subject, ws, nid, oid, body, tag(0));
            assertEquals(engine, design.readDraft(subject, ws, nid, oid).getDesign().getRecipe().getEngine());
            var sample = jobs.previewCsv(ws, nid, oid, new PreviewInput().subject(subject)
                    .revision(draft.getRevision()).sample(samples)).getSample();
            assertEquals(engine, sample.getEngine());
            assertEquals(3, sample.getLineage().getLast().getOrigins().size());
            var saved = design.saveDraft(subject, ws, nid, oid, new SaveInput().sample(samples), tag(draft.getRevision()));
            var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
            if (view == null) {
                view = design.publishView(nid, oid, new org.openapitools.client.model.ViewInput()
                        .name("USD").pipelineId(pipeline).version(1).stage("Converted").baseVersion(0)).getId();
                design.reviseProvider(b, nid, oid, reader("Instruments").description("second version"), tag(1));
            } else {
                var stored = design.loadVersion(pipeline, 1, nid, oid).getRecipe();
                assertEquals(view, stored.getStages().get(2).getViewId());
                assertEquals(1, stored.getBindings().get(1).getVersion());
                recipe.getStages().get(2).statement("select 1 from EnrichedHoldings");
                rejected(422, () -> design.checkPlan(nid, oid, check));
            }
            var job = jobs.submitExecution(nid, oid, new ExecutionInput().pipelineId(pipeline)
                    .submissionKey(UUID.randomUUID()).version(1));
            var done = terminal(jobs, job.getId(), nid, oid);
            assertEquals("COMMITTED", done.getDestination(), done.getIssue());
            assertEquals(engine, done.getEngine().toLowerCase(Locale.ROOT));
            assertEquals(28, done.getRecordsRead());
            assertEquals(12, done.getRecordsWritten());
            assertEquals(StagesTest.EXPECTED, Files.readString(dir.resolve(job.getId() + ".csv")));
            if ("duckdb".equals(engine)) {
                var bundle = design.exportBundle(pipeline,1,nid,oid);
                assertEquals(6,bundle.getResources().size());
                assertTrue(bundle.getResources().stream().allMatch(r -> r.getPin().getVersion() == 1));
                assertFalse(json.writeValueAsString(bundle).contains("second version"));
                var destination = admin.createStructure(oid,structure(Kind.NAMESPACE,"Import positions")).getId();
                design.registerProvider(destination,oid,reader("Accounts"));
                design.registerProvider(destination,oid,reader("Rates"));
                var request = new org.openapitools.client.model.Request().bundle(bundle).names(Map.of());
                assertEquals(Set.of(a,c),Set.copyOf(design.inspectBundle(destination,oid,request).getConflicts()));
                rejected(409, () -> design.importBundle(destination,oid,request));
                request.names(Map.of(a.toString(),"New accounts"));
                rejected(409, () -> design.importBundle(destination,oid,request));
                request.names(Map.of(a.toString(),"New accounts",c.toString(),"New rates"));
                assertTrue(design.inspectBundle(destination,oid,request).getConflicts().isEmpty());
                // Force the last insert to fail after the readers and view have been written.
                try (var db = postgres.createConnection(""); var sql = db.createStatement()) {
                    sql.execute("alter table definition add constraint fail_last_import check (ns <> '"
                            + destination + "' or name <> 'Positions duckdb')");
                    try {
                        rejected(503, () -> design.importBundle(destination,oid,request));
                        assertTrue(design.inspectBundle(destination,oid,request).getConflicts().isEmpty());
                    } finally {
                        sql.execute("alter table definition drop constraint fail_last_import");
                    }
                }
                var ids = design.importBundle(destination,oid,request).getImported();
                assertEquals(6,ids.size());
                var imported = ids.get(pipeline.toString());
                assertNotEquals(pipeline,imported);
                var copy = design.loadVersion(imported,1,destination,oid).getRecipe();
                assertEquals(ids.get(view.toString()),copy.getStages().get(2).getViewId());
                assertEquals(ids.get(b.toString()),copy.getBindings().get(1).getProviderId());
                assertEquals(1,copy.getBindings().get(1).getVersion());
                assertEquals(6,design.exportBundle(imported,1,destination,oid).getResources().size());
                rejected(409, () -> design.importBundle(destination,oid,request));
                var later = design.exportBundle(b,2,nid,oid);
                var revision = design.importBundle(destination,oid,new org.openapitools.client.model.Request()
                        .bundle(later).names(Map.of(b.toString(),"Later instruments"))).getImported().get(b.toString());
                assertEquals("second version",design.loadVersion(revision,2,destination,oid).getDescription());
                rejected(404, () -> design.loadVersion(revision,1,destination,oid));
                bundle.getResources().removeFirst();
                rejected(422, () -> design.inspectBundle(destination,oid,request));
            }
        }
    }

    @Test @Order(8) void bundleJsonReaderAndXmlPublication() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Documents")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var design = new DesignResourceApi(api("administrators"));
        var id = design.registerProvider(nid,oid,reader("Document").connector("JSON")).getId();
        assertTrue(design.checkConnection(id,1,nid,oid,false,false).getSuccessful());
        assertFalse(design.checkConnection(id,1,nid,oid,false,true).getSuccessful());
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        String input = """
                [{"id":0,"name":"private sample"},{"id":1,"name":"A & B"}]
                """;
        Files.writeString(dir.resolve("input.json"),input);
        assertTrue(design.checkConnection(id,1,nid,oid,false,true).getSuccessful());
        var recipe = json.readValue("""
                {"engine":"sqlite","bindings":[{"alias":"SourceRows","providerId":"%s","version":1,
                 "source":{"format":"JSON","first":2},
                 "fields":[{"name":"id","type":"INT32","nullable":false},{"name":"name","type":"STRING","nullable":true}]}],
                 "stages":[{"kind":"OUTPUT","name":"Report","inputs":["SourceRows"],
                 "statement":"select id, name from SourceRows order by id","rejectInvalid":false}],
                 "output":{"format":"XML","namespace":"urn:unify:test"}}
                """.formatted(id), org.openapitools.client.model.Recipe.class);
        var subject = "new:" + UUID.randomUUID();
        var draft = design.applyDraft(subject,ws,nid,oid,new DraftInput().baseVersion(0).design(new Design()
                .readerId(id).readerVersion(1).name("XML report").description("").recipe(recipe)),tag(0));
        var jobs = new RunResourceApi(api("administrators"));
        var sample = jobs.previewCsv(ws,nid,oid,new PreviewInput().subject(subject)
                .revision(draft.getRevision()).sample(input)).getSample();
        assertEquals("XML",sample.getFormat());
        assertEquals(1,sample.getSkipped());
        assertTrue(sample.getPrepared().contains("A &amp; B"));
        var saved = design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(input),tag(draft.getRevision()));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var payload = json.writeValueAsString(design.exportBundle(pipeline,1,nid,oid));
        assertFalse(payload.contains("private sample") || payload.contains(dir.toString()) || payload.contains("input.json"));
        var job = jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline)
                .submissionKey(UUID.randomUUID()).version(1));
        var done = terminal(jobs,job.getId(),nid,oid);
        assertEquals("COMMITTED",done.getDestination(),done.getIssue());
        assertEquals(1,done.getSkipped());
        assertEquals("XML",done.getOutputFormat());
        assertEquals(sample.getPrepared(),Files.readString(dir.resolve(job.getId() + ".xml")));
    }

    @Test @Order(5) void organisationAndConcurrentGrantProtection() throws Exception {
        UUID root = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators", "backup"));
        var company = admin.createStructure(root, structure(Kind.ORGANISATION, "Second").adminGroup("administrators"));
        var oid = company.getId();
        var view = admin.contexts().stream().filter(c -> c.getOrganisation().getId().equals(oid))
                .findFirst().orElseThrow();
        assertEquals("default", view.getNamespace().getName());
        rejected(403, () -> new DesignResourceApi(api("administrators")).listDrafts(
                view.getWorkspace().getId(), UUID.fromString(ns), root));
        var original = admin.listGrants(oid, null).getFirst();
        var extra = admin.addGrant(oid, new GrantInput().role(Role.ADMINISTRATOR).group("backup"), null);
        try (var executor = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var gate = new java.util.concurrent.CyclicBarrier(2);
            var attempts = List.of(original, extra).stream().map(grant -> executor.submit(() -> {
                gate.await(10, TimeUnit.SECONDS);
                try {
                    admin.revokeGrant(grant.getId(), oid, null);
                    return 200;
                } catch (ApiException response) { return response.getCode(); }
            })).toList();
            assertEquals(Set.of(200, 409), Set.of(attempts.get(0).get(), attempts.get(1).get()));
        }
        assertEquals(1, admin.listGrants(oid, null).size());
        rejected(409, () -> admin.removeStructure(view.getWorkspace().getId(), Kind.WORKSPACE, oid, tag(1)));
        var renamed = admin.renameStructure(oid, Kind.ORGANISATION, oid, structure(Kind.ORGANISATION, "Renamed"), tag(1));
        rejected(412, () -> admin.removeStructure(oid, Kind.ORGANISATION, oid, tag(1)));
        admin.removeStructure(oid, Kind.ORGANISATION, oid, tag(renamed.getRevision()));
    }

    private Page login(Browser browser, String group) {
        provider.browserGroups = List.of(group);
        Page page = browser.newPage();
        page.setDefaultTimeout(15000);
        page.setViewportSize(1100,850);
        page.navigate(base + "/ui/#/access");
        page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Sign in")).click();
        page.getByText("Alex").waitFor();
        return page;
    }

    @Test @Order(9) void browserConcurrentEditorsAndViewerShortcuts() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Concurrent editing")).getId();
        admin.addGrant(oid,new GrantInput().group("reviewers").role(Role.VIEWER),nid);
        admin.addGrant(oid,new GrantInput().group("publishers").role(Role.PUBLISHER),nid);
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var design = new DesignResourceApi(api("administrators"));
        var source = design.registerProvider(nid,oid,reader("Prices"));
        var subject = "new:" + UUID.randomUUID();
        var draft = design.applyDraft(subject,ws,nid,oid,new DraftInput().baseVersion(0).design(new Design()
                .readerId(source.getId()).readerVersion(1).name("Two editors").description("initial")),tag(0));
        design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(CSV),tag(draft.getRevision()));
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var viewer = login(browser,"reviewers");
                viewer.getByText("Unavailable actions",new Page.GetByTextOptions().setExact(false)).click();
                viewer.getByText("Edit and preview requires Editor, Publisher or Administrator.").waitFor();
                viewer.keyboard().press("Control+Enter");
                viewer.keyboard().press("Control+s");
                assertEquals(0,viewer.getByLabel("Version note").count());
                assertEquals(0,viewer.locator(".editor").count());
                viewer.close();
                var first = login(browser,"publishers");
                var second = login(browser,"publishers");
                for (var page : List.of(first,second)) {
                    page.getByText("Register reader").waitFor();
                    page.getByLabel("Show").selectOption("PIPELINE");
                    page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Open pipeline").setExact(true)).click();
                    page.getByLabel("Description").waitFor();
                    assertEquals("initial",page.getByLabel("Description").inputValue());
                }
                first.getByLabel("Description").fill("First change");
                second.getByLabel("Description").fill("Second change");
                first.getByText("Apply draft").click();
                first.getByText("Draft saved in this workspace.").waitFor();
                second.getByText("Apply draft").click();
                second.getByText("Reload draft").waitFor();
                assertEquals("Second change",second.getByLabel("Description").inputValue());
                second.getByText("Reload draft").click();
                second.waitForFunction("() => document.querySelector('.editor textarea').value === 'First change'");
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(1) void browserCompletesPkceWithKeyboard() throws Exception {
        try (Playwright playwright = Playwright.create()) {
            var options = new BrowserType.LaunchOptions().setHeadless(true);
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(options.setChannel(channel))) {
                Page page = browser.newPage();
                page.setDefaultTimeout(10000);
                page.navigate(base + "/ui/#/access");
                var button = page.getByRole(AriaRole.BUTTON);
                button.waitFor();
                page.reload();
                button.waitFor();
                page.addScriptTag(new Page.AddScriptTagOptions().setPath(ui.resolve("node_modules/axe-core/axe.min.js")));
                assertEquals(List.of(), page.evaluate("async () => (await axe.run()).violations.map(v => v.id)"));
                page.keyboard().press("Tab");
                assertTrue((Boolean) button.evaluate("b => b === document.activeElement"));
                page.keyboard().press("Enter");
                page.getByText("Alex").waitFor();
                page.getByText("Permissions and scope IDs").click();
                assertTrue(page.getByText("DISCOVER").isVisible());
                assertTrue(page.getByText(ns).isVisible());
                assertEquals(base + "/ui/#/access", page.url());
                assertTrue((Boolean) page.evaluate("() => !localStorage.length && !sessionStorage.length"));
                page.addScriptTag(new Page.AddScriptTagOptions().setPath(ui.resolve("node_modules/axe-core/axe.min.js")));
                page.evaluate("() => document.documentElement.style.zoom = '200%'");
                assertTrue((Boolean) page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"));
                assertEquals(List.of(), page.evaluate("async () => (await axe.run()).violations.map(v => [v.id, v.nodes.map(n => n.failureSummary)])"));
                page.setViewportSize(1100,900);
                page.keyboard().press("Control+k");
                page.getByLabel("Page, binding, result or definition").waitFor();
                page.keyboard().press("Escape");
                page.locator(".administration > summary").click();
                page.getByText("List grants").click();
                page.getByText("No direct grants in this namespace.").waitFor();
                page.locator(".administration > summary").click();
                page.getByText("Register reader").click();
                page.getByLabel("New reader name").fill("Market prices");
                page.getByText("Create reader").click();
                page.getByText("Start pipeline",new Page.GetByTextOptions().setExact(true)).waitFor();
                page.getByText("Definition details").click();
                page.getByText("Validate format").click();
                page.getByText("Valid pinned reader format").waitFor();
                var exported = page.waitForDownload(() -> page.getByText("Export bundle").click());
                page.getByText("Import bundle").click();
                page.getByLabel("Bundle file").setInputFiles(exported.path());
                page.getByLabel("New name for Market prices").waitFor();
                assertEquals(0,page.getByText("Import 1 versions").count());
                page.getByText("Import bundle").click();
                page.getByText("New workspace").click();
                page.getByLabel("New workspace name").fill("Alternative");
                page.getByText("Create workspace").click();
                var picker = page.getByLabel("Organisation / Namespace / Workspace");
                picker.selectOption(new com.microsoft.playwright.options.SelectOption().setLabel("Unify / default / Alternative"));
                page.waitForFunction("() => document.querySelector('.scope select').selectedOptions[0].textContent.includes('Alternative')");
                assertEquals(0, page.getByLabel("Pipeline name").count());
                page.getByText("Sign out of Unify").click();
                var admin = new AdministrationResourceApi(api("administrators"));
                var oid = UUID.fromString(org);
                var nid = UUID.fromString(ns);
                admin.addGrant(oid, new GrantInput().group("editors").role(Role.EDITOR), nid);
                admin.addGrant(oid, new GrantInput().group("operators").role(Role.OPERATOR), nid);
                provider.browserGroups = List.of("editors");
                page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Sign in")).click();
                page.getByText("Alex").waitFor();
                page.addScriptTag(new Page.AddScriptTagOptions().setPath(ui.resolve("node_modules/axe-core/axe.min.js")));
                page.evaluate("() => document.documentElement.style.zoom = '200%'");
                page.getByText("Start pipeline",new Page.GetByTextOptions().setExact(true)).click();
                page.getByLabel("Pipeline name").fill("Report");
                page.getByText("Holdings lesson").click();
                var file = page.waitForDownload(() -> {
                    var response = page.waitForResponse(r -> r.url().endsWith("/lessons/holdings"),
                            () -> page.getByText("Get lesson files").click());
                    assertEquals(200,response.status(),response.text());
                });
                page.getByLabel("Follow along").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "wrong.csv","text/csv",new byte[]{65}));
                page.getByText("Use the original holdings.csv file and try again.").waitFor();
                page.getByLabel("Follow along").setInputFiles(file.path());
                page.getByText("Converted holdings · Preview").waitFor();
                assertEquals(12,page.locator("dialog .sample tbody tr").count());
                var lesson = page.waitForDownload(() -> page.getByText("Download preview JSON").click());
                var accounts = json.readTree(Files.readString(lesson.path()));
                assertEquals(12,accounts.size());
                assertEquals(18.0,accounts.get(1).get("usd").asDouble());
                page.getByLabel("Reopen lesson JSON").setInputFiles(lesson.path());
                page.getByText("Lesson complete · 12 records matched.").waitFor();
                page.keyboard().press("Escape");
                page.getByText("Exit lesson").waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
                assertEquals("Report",page.getByLabel("Pipeline name").inputValue());
                page.getByLabel("Description").fill("From browser");
                page.locator(".processing > summary").click();
                page.getByText("Use id and name example").click();
                page.getByText("Advanced definition").click();
                var definition = page.getByLabel("Processing definition");
                var original = definition.inputValue();
                var longPlan = json.readValue(original, org.openapitools.client.model.Recipe.class);
                for (int i = 1; i <= 23; i++) {
                    longPlan.getStages().add(i - 1,new org.openapitools.client.model.Stage()
                            .kind(StageKind.SQL).name("Query" + i).inputs(List.of("SourceRows"))
                            .statement("select * from SourceRows").rejectInvalid(false));
                }
                definition.fill(json.writeValueAsString(longPlan));
                var stages = page.locator(".flow button");
                assertEquals(25,stages.count());
                stages.nth(23).press("Enter");
                page.getByText("Move earlier").click();
                assertTrue(stages.nth(22).innerText().contains("Query23"));
                assertTrue((Boolean)page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"));
                stages.first().press("Enter");
                definition.fill(original);
                page.getByText("Advanced definition").click();
                page.getByLabel("Execution engine").selectOption("duckdb");
                page.getByText("Add after selection").click();
                page.getByLabel("Result alias").fill("Normalized");
                var renameResponse = page.waitForResponse(r -> r.url().endsWith("/plans/rename-result"),
                        () -> page.getByText("Review rename").click());
                assertEquals(200,renameResponse.status(),renameResponse.text());
                page.waitForFunction("() => !document.querySelector('.stageEditor').disabled");
                assertEquals(1,page.getByText("Accept rename").count());
                page.getByText("Accept rename").click();
                page.locator(".flow button").filter(new Locator.FilterOptions().setHasText("Normalized")).waitFor();
                page.getByText("Enlarge editor").click();
                assertFalse(page.locator(".catalogue").isVisible());
                page.getByText("Restore panels").click();
                var checked = page.waitForResponse(r -> r.url().endsWith("/plans/check"),
                        () -> page.getByText("Check plan").click());
                assertEquals(200, checked.status(), checked.text());
                assertEquals("SORT", json.readTree(checked.text()).get("shape").asString());
                page.getByText("Plan checked · SORT").waitFor();
                page.getByText("Apply draft").click();
                page.getByText("Draft saved in this workspace.").waitFor();
                page.getByLabel("CSV sample").fill(CSV);
                page.keyboard().press("Control+Enter");
                page.getByText("Normalized · Preview").waitFor();
                page.locator(".sample th button").first().click();
                page.locator(".sample th button").first().click();
                assertEquals("005",page.locator(".sample tbody td").first().innerText());
                page.locator(".sample tbody button").first().click();
                page.getByText("Close row details").click();
                page.getByText("Preview sample").click();
                page.getByText("Report · Preview").waitFor();
                page.getByText("5 rows · Preview limit reached").waitFor();
                assertTrue(page.getByText("5 rows · Preview limit reached").innerText().contains("DuckDB"));
                assertEquals(5, page.locator(".sample tbody tr").count());
                assertEquals("001", page.locator(".sample tbody td").first().innerText());
                page.getByLabel("Load sample file").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "invalid.csv","text/csv","id,name\n1".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                page.getByText("Reload failed. Showing the last accepted sample.").waitFor();
                assertEquals(CSV,page.getByLabel("CSV sample").inputValue());
                var download = page.waitForDownload(() -> page.getByText("Download preview CSV").click());
                assertEquals(CSV.substring(0, CSV.indexOf("006,")), Files.readString(download.path()));
                var dir = storage.resolve(org).resolve(ns);
                try (var files = Files.list(dir)) { assertEquals(1, files.count()); }
                assertTrue((Boolean) page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"));
                assertEquals(List.of(), page.evaluate("async () => (await axe.run()).violations.map(v => v.id)"));
                page.keyboard().press("Control+s");
                assertTrue((Boolean)page.getByLabel("Version note").evaluate("el => el === document.activeElement"));
                page.getByLabel("Version note").fill("Initial reviewed version");
                page.getByText("Save version").click();
                page.getByText("Saved version 1.").waitFor();
                page.getByLabel("Show").selectOption("PIPELINE");
                page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Open pipeline").setExact(true)).waitFor();
                page.getByText("Definition details").click();
                page.getByText("List versions").click();
                page.getByText("Initial reviewed version").waitFor();
                page.getByText("Inspect v1").click();
                page.getByText("1 input · 3 stages · duckdb · CSV").waitFor();
                assertEquals(0, page.getByText("Run version 1").count());
                page.getByText("Sign out of Unify").click();
                page.getByText("Sign in to Unify").waitFor();
                assertEquals(0, page.getByText("Alex").count());
                provider.browserGroups = List.of("operators");
                page.getByRole(AriaRole.BUTTON, new Page.GetByRoleOptions().setName("Sign in")).click();
                page.getByText("Alex").waitFor();
                page.getByText("Run version 1").click();
                page.getByText("COMMITTED").waitFor();
                page.getByText("12 read · 12 prepared · 0 rejected").waitFor();
                assertTrue(page.locator(".runs article").first().innerText().contains("DuckDB"));
                assertEquals(0, page.getByLabel("CSV sample").count());
                assertFalse(page.locator("body").innerText().contains("sample-1"));
                var output = page.locator(".runs code").innerText().strip();
                assertEquals(LIVE, Files.readString(dir.resolve(output)));
                assertTrue((Boolean) page.evaluate("() => !localStorage.length && !sessionStorage.length"));
                page.getByText("Sign out of Unify").click();
                provider.browserGroups = List.of("administrators");
            }
        }
    }
}
