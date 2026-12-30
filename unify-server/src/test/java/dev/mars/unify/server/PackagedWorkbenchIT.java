package dev.mars.unify.server;

import com.microsoft.playwright.*;
import com.microsoft.playwright.options.AriaRole;
import com.sun.tools.attach.VirtualMachine;
import org.junit.jupiter.api.*;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.openapitools.client.ApiClient;
import org.openapitools.client.ApiException;
import org.openapitools.client.api.AdministrationResourceApi;
import org.openapitools.client.api.ConnectionResourceApi;
import org.openapitools.client.api.DesignResourceApi;
import org.openapitools.client.model.ConnectionSettings;
import org.openapitools.client.model.Design;
import org.openapitools.client.api.RunResourceApi;
import org.openapitools.client.model.Run;
import org.openapitools.client.model.PreviewInput;
import org.openapitools.client.model.SaveInput;
import org.openapitools.client.model.ExecutionInput;
import org.openapitools.client.model.DraftInput;
import org.openapitools.client.model.GrantInput;
import org.openapitools.client.model.Kind;
import org.openapitools.client.model.LogicalType;
import org.openapitools.client.model.PreferencesInput;
import org.openapitools.client.model.ProviderInput;
import org.openapitools.client.model.Relationship;
import org.openapitools.client.model.Role;
import org.openapitools.client.model.StageKind;
import org.openapitools.client.model.StructureInput;
import org.openapitools.client.api.CapabilityResourceApi;
import tools.jackson.databind.ObjectMapper;

import javax.management.ObjectName;
import javax.management.remote.JMXConnectorFactory;
import javax.management.remote.JMXServiceURL;
import java.lang.management.ManagementFactory;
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
    private final PostgreSQLContainer postgres = new PostgreSQLContainer("postgres:18.6-alpine");
    private static final String CSV = "id,name\n" + java.util.stream.IntStream.rangeClosed(1, 12)
            .mapToObj(i -> "%03d,sample-%d\n".formatted(i, i)).collect(java.util.stream.Collectors.joining());
    private static final String LIVE = CSV.replace("sample-", "server-");
    private final Path log = Path.of("target",System.getProperty("unify.packaged.log","packaged.log"));
    private Path storage;
    private LocalIssuer provider;
    private Process process;
    private String base;
    // Reuse Maven's agent only when coverage is enabled. Keep the packaged app unchanged.
    private final Optional<String> coverageAgent = ManagementFactory.getRuntimeMXBean().getInputArguments().stream()
            .filter(arg -> arg.startsWith("-javaagent:") && arg.contains("org.jacoco.agent-"))
            .map(arg -> arg.split("=", 2)[0] + "=destfile=target/jacoco-workbench.exec,append=true,"
                    + "includes=dev.mars.*,jmx=true,dumponexit=false")
            .findFirst();

    @BeforeAll void start(@org.junit.jupiter.api.io.TempDir Path storage) throws Exception {
        this.storage = storage;
        Files.writeString(Files.createDirectories(storage.resolve(org).resolve(ns)).resolve("input.csv"), LIVE);
        postgres.start();
        try (var db = postgres.createConnection("")) {
            assertEquals(18, db.getMetaData().getDatabaseMajorVersion(), "Workbench PostgreSQL major version");
        }
        provider = new LocalIssuer();
        launch();
    }

    private void launch() throws Exception {
        launch(null);
    }

    private void launch(String sampleTimeout) throws Exception {
        var builder = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-Dquarkus.http.port=0", "-Dquarkus.http.host=127.0.0.1",
                "-jar", "target/quarkus-app/quarkus-run.jar");
        coverageAgent.ifPresent(agent -> builder.command().add(1, agent));
        builder.environment().putAll(Map.of("UNIFY_ISSUER", provider.issuer, "UNIFY_BROWSER_CLIENT", "browser",
                "UNIFY_AUDIENCE", "unify", "UNIFY_ORGANISATION", org, "UNIFY_NAMESPACE", ns,
                "UNIFY_ADMIN_GROUP", "administrators", "UNIFY_CSV_ROOT", storage.toString(),
                "UNIFY_DB_URL", postgres.getJdbcUrl(),
                "UNIFY_DB_USER", postgres.getUsername(), "UNIFY_DB_PASSWORD", postgres.getPassword()));
        builder.environment().put("UNIFY_WORKERS", "1");
        builder.environment().put("UNIFY_SECRET_TEST_JDBC",UUID.randomUUID().toString());
        if (sampleTimeout != null) builder.command().add(1, "-Dunify.samples.idle-timeout=" + sampleTimeout);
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
        if (process == null || !process.isAlive()) return;
        try {
            if (coverageAgent.isPresent()) dumpCoverage();
        } finally {
            process.destroy();
            if (!process.waitFor(5, TimeUnit.SECONDS)) process.destroyForcibly();
        }
    }

    // Windows can terminate a child without running shutdown hooks. Flush each launch locally.
    private void dumpCoverage() throws Exception {
        var vm = VirtualMachine.attach(Long.toString(process.pid()));
        String address;
        try { address = vm.startLocalManagementAgent(); }
        finally { vm.detach(); }
        try (var connection = JMXConnectorFactory.connect(new JMXServiceURL(address))) {
            connection.getMBeanServerConnection().invoke(new ObjectName("org.jacoco:type=Runtime"),
                    "dump", new Object[]{false}, new String[]{"boolean"});
        }
    }

    private HttpResponse<String> get(String endpoint, String token) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(base + endpoint)).timeout(Duration.ofSeconds(10));
        if (token != null) request.header("Authorization", "Bearer " + token);
        return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test void singleFlywayBaseline() throws Exception {
        var baseline = "db/migration/V1__configuration.sql";
        try (var db = postgres.createConnection(""); var sql = db.createStatement();
             var rows = sql.executeQuery("select script from flyway_schema_history where success order by installed_rank")) {
            var applied = new ArrayList<String>();
            while (rows.next()) applied.add(rows.getString(1));
            assertEquals(List.of(baseline), applied);
        }
        var app = Path.of("target/quarkus-app/app/unify-server-" + System.getProperty("unify.version") + ".jar");
        try (var jar = new ZipFile(app.toFile())) {
            var scripts = jar.stream().map(entry -> entry.getName())
                    .filter(name -> name.startsWith("db/migration/") && name.endsWith(".sql")).toList();
            assertEquals(List.of(baseline), scripts);
        }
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
        rejected(403, () -> auditor.catalogue(nid, oid, null, null, null, null, 10, null));
        var grant = admin.addGrant(oid, new GrantInput().role(Role.VIEWER).group("auditors"), nid);
        assertNotNull(auditor.catalogue(nid, oid, null, null, null, null, 10, null).getTotal());
        rejected(403, () -> auditor.registerProvider(nid, oid, reader("Denied")));
        var other = admin.createStructure(oid, structure(Kind.NAMESPACE, "Private"));
        rejected(403, () -> auditor.catalogue(other.getId(), oid, null, null, null, null, 10, null));
        var contexts = new AdministrationResourceApi(api("auditors")).contexts();
        assertTrue(contexts.stream().allMatch(c -> c.getNamespace().getId().equals(nid)));
        rejected(403, () -> new AdministrationResourceApi(api("auditors")).listGrants(oid, null));
        admin.revokeGrant(grant.getId(), oid, nid);
        rejected(403, () -> auditor.catalogue(nid, oid, null, null, null, null, 10, null));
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
        assertFalse(Files.readString(log).contains(token));
    }

    private void seedCatalogue(UUID nid) throws Exception {
        try (var db = postgres.createConnection(""); var seed = db.prepareStatement("""
                with created as (
                    insert into definition(id,ns,kind,name)
                    select gen_random_uuid(),?,'READER_PROVIDER','Ledger '||lpad(n::text,4,'0')
                    from generate_series(1,2500) n returning ns,id,name
                )
                insert into definition_version(ns,definition_id,version,envelope,sha256,created_by)
                select ns,id,1,jsonb_build_object('envelopeVersion',1,'kind','READER_PROVIDER','body',
                    jsonb_build_object('description',case when name='Ledger 2499' then 'Year end' else 'Monthly' end,
                    'connector',case when name<='Ledger 0052' then
                        (array['H2','SQLITE','ORACLE','SQLSERVER'])[1 + (right(name,4)::int - 1) % 4]
                        when name='Ledger 2499' then 'HTTP_JSON' else 'CSV' end,
                    'category',case when name<='Ledger 0052' then 'Accounts' else 'Files' end)),
                    repeat('a',64),'fixture' from created
                """)) {
            seed.setObject(1,nid);
            assertEquals(2500,seed.executeUpdate());
        }
    }

    @Test @Order(39) void catalogueConnectorSmoke() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Provider filters")).getId();
        seedCatalogue(nid);
        var design = new DesignResourceApi(api("administrators"));
        design.registerProvider(nid,oid,reader("Ledger export").kind("WRITER_PROVIDER").connector("H2"));
        var url = "/api/v1/orgs/" + org + "/namespaces/" + nid + "/catalogue?";
        var token = provider.jwt("unify",true,120);
        var query = url + "connector=JDBC&kind=READER_PROVIDER&q=LeDgEr&limit=5";
        var generated = design.catalogue(nid,oid,null,"JDBC",null,"READER_PROVIDER",5,"LeDgEr");
        assertEquals(52L,generated.getTotal());
        assertEquals(Map.of("Accounts",52L),generated.getCategoryTotals());
        var first = json.readTree(get(query,token).body());
        assertEquals(52,first.path("total").asInt());
        assertEquals(52,first.path("categoryTotals").path("Accounts").asInt());
        assertEquals(5,first.path("entries").size());
        assertEquals("Ledger 0001",first.path("entries").get(0).path("name").asString());
        design.registerProvider(nid,oid,reader("Ledger 0000").category("Accounts").connector("H2"));
        var next = json.readTree(get(query + "&cursor=" + first.path("next").asString(),token).body());
        assertEquals("Ledger 0006",next.path("entries").get(0).path("name").asString());
        assertEquals(53,next.path("total").asInt());
        assertEquals(13,json.readTree(get(url+"connector=ORACLE",token).body()).path("total").asInt());
        assertEquals(1,json.readTree(get(url+"connector=HTTP_JSON&q=YEAR",token).body()).path("total").asInt());
        assertEquals(1,json.readTree(get(url+"connector=JDBC&category=Files",token).body()).path("total").asInt());
        assertEquals(0,json.readTree(get(url+"connector=CSV&kind=WRITER_PROVIDER",token).body()).path("total").asInt());
        var added = design.registerProvider(nid,oid,reader("Quarterly").connector("JSON"));
        assertEquals(Map.of("Files",1L),design.catalogue(nid,oid,null,"JSON",null,null,50,"").getCategoryTotals());
        design.reviseProvider(added.getId(),nid,oid,reader("Quarterly").connector("XML").category("Reports"),tag(1));
        assertEquals(0,design.catalogue(nid,oid,null,"JSON",null,null,50,"").getTotal());
        var revised = design.catalogue(nid,oid,null,"XML",null,null,50,"");
        assertEquals(Map.of("Reports",1L),revised.getCategoryTotals());
        assertEquals(2,revised.getEntries().getFirst().getVersion());
        problem(url+"connector=INVALID",token,422);
        problem(url+"connector=CSV",provider.jwt("unify",false,120),403);
    }

    @Test @Order(40) void browserFiltersCatalogueByConnector() throws Exception {
        var oid = new AdministrationResourceApi(api("administrators")).createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Catalogue checks").adminGroup("catalogue-admin")).getId();
        var admin = new AdministrationResourceApi(api("catalogue-admin"));
        var first = admin.contexts().getFirst();
        var home = first.getNamespace().getId();
        seedCatalogue(home);
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Reserve")).getId();
        var work = admin.createStructure(oid,structure(Kind.WORKSPACE,"Review")).getId();
        var design = new DesignResourceApi(api("catalogue-admin"));
        design.registerProvider(home,oid,reader("Ledger export").kind("WRITER_PROVIDER").connector("H2"));
        design.registerProvider(other,oid,reader("Reserve reader").connector("XML"));
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"catalogue-admin");
                visit(page,"Catalogue");
                page.getByText("2501 matching entries").waitFor();
                var connector = page.getByRole(AriaRole.COMBOBOX,new Page.GetByRoleOptions().setName("Connector").setExact(true));
                assertEquals(1,connector.count());
                var files = page.locator(".category").filter(new Locator.FilterOptions().setHasText("Files"));
                files.getByText("2449 entries").waitFor();
                files.getByText("Ledger 0053").waitFor();
                files.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Next").setExact(true)).click();
                files.getByText("Ledger 0103").waitFor();
                control(page,"Inspect Ledger 0001").waitFor();
                files.locator("summary").click();
                var search = page.getByLabel("Find providers or views");
                search.fill("YEAR END");
                control(page,"Inspect Ledger 2499").waitFor();
                search.fill("");
                files.getByText("2449 entries").waitFor();
                assertFalse((Boolean) files.evaluate("e => e.open"));
                files.locator("summary").click();
                files.getByText("Ledger 0053").waitFor();
                files.locator("summary").click();
                connector.selectOption("JDBC");
                page.getByText("53 matching entries").waitFor();
                control(page,"Read").click();
                search.fill("ledger");
                page.getByText("52 matching entries").waitFor();
                page.getByText("52 entries").waitFor();
                page.locator(".cards").getByText("Ledger 0001").waitFor();
                control(page,"Next").click();
                control(page,"Inspect Ledger 0051").waitFor();
                assertEquals(List.of("Ledger 0051","Ledger 0052"),page.locator(".cards h3").allTextContents());
                control(page,"List").click();
                page.locator(".categoryList").getByText("Ledger 0051").waitFor();
                assertEquals(List.of("Ledger 0051","Ledger 0052"),page.locator(".categoryList .linkButton").allTextContents());
                var scope = page.locator(".scopeSwitch");
                var menu = page.locator(".scopeMenu");
                scope.click();
                menu.getByLabel("Design workspace").selectOption(work.toString());
                scope.getByText("Review").waitFor();
                visit(page,"Catalogue");
                page.getByText("2501 matching entries").waitFor();
                assertEquals("",connector.inputValue());
                connector.selectOption("CSV");
                page.getByText("2447 matching entries").waitFor();
                scope.click();
                menu.getByLabel("Namespace").selectOption(other.toString());
                scope.getByText("Reserve").waitFor();
                visit(page,"Catalogue");
                connector.selectOption("XML");
                control(page,"Inspect Reserve reader").waitFor();
                scope.click();
                menu.getByLabel("Namespace").selectOption(home.toString());
                scope.getByText("default").waitFor();
                visit(page,"Catalogue");
                page.getByText("2447 matching entries").waitFor();
                assertEquals("CSV",connector.inputValue());
                scope.click();
                menu.getByLabel("Design workspace").selectOption(first.getWorkspace().getId().toString());
                scope.getByText("Design").waitFor();
                visit(page,"Catalogue");
                page.locator(".categoryList").getByText("Ledger 0051").waitFor();
                assertEquals("JDBC",connector.inputValue());
                assertEquals("ledger",search.inputValue());
                assertEquals("true",control(page,"Read").getAttribute("aria-pressed"));
                connector.selectOption("HTTP_JSON");
                control(page,"Inspect Ledger 2499").waitFor();
                control(page,"Write").click();
                page.getByText("0 matching entries").waitFor();
                assertEquals(0,page.locator(".category").count());
                page.getByText("No entries match",new Page.GetByTextOptions().setExact(false)).waitFor();
            }
        } finally { provider.browserGroups = List.of("administrators"); }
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
        var page = client.catalogue(nid, oid, "Files", null, null, "READER_PROVIDER", 20, "");
        assertEquals(2500L, page.getTotal());
        assertEquals(20, page.getEntries().size());
        var next = client.catalogue(nid, oid, "Files", null, page.getNext(), "READER_PROVIDER", 20, "");
        assertEquals("Reader 0021", next.getEntries().getFirst().getName());
        var match = client.catalogue(nid, oid, null, null, null, null, 20, "READER 2499");
        assertEquals(1L, match.getTotal());
        assertEquals("Reader 2499", match.getEntries().getFirst().getName());
        rejected(422, () -> client.catalogue(nid, oid, null, null, "?", null, 20, ""));
        rejected(422, () -> client.catalogue(nid, oid, null, null, null, null, 201, ""));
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
        assertEquals(12, sample.getRows().size());
        assertEquals(100, sample.getLimit());
        assertFalse(sample.getLimitReached());
        assertEquals(List.of("001", "sample-1"), sample.getRows().getFirst());
        assertEquals(CSV, sample.getCsv());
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
        assertEquals(id, operator.runHistory(nid, oid, null, null, 1, null, null, null).getFirst().getId());
        assertEquals("PREVIEW", operator.runHistory(nid, oid, id, null, 1, null, null, null).getFirst().getMode());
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
        for (String text : List.of(get(url, token).body(), Files.readString(log))) {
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

    @Test @Order(33) void structureSmoke() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var owner = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Structure checks").adminGroup("structure-owners")).getId();
        var admin = new AdministrationResourceApi(api("structure-owners"));
        var design = new DesignResourceApi(api("structure-owners"));
        var initial = admin.contexts().getFirst();
        var home = initial.getNamespace().getId();
        var first = initial.getWorkspace().getId();
        var other = admin.createStructure(owner,structure(Kind.WORKSPACE,"Review")).getId();
        var empty = admin.createStructure(owner,structure(Kind.NAMESPACE,"Temporary")).getId();
        admin.addGrant(owner,new GrantInput().group("structure-viewers").role(Role.VIEWER),home);
        var viewer = new AdministrationResourceApi(api("structure-viewers"));
        var edit = structure(Kind.WORKSPACE,"Reviewed").description("Second workspace");
        rejected(403, () -> viewer.renameStructure(other,Kind.WORKSPACE,owner,edit,tag(1)));
        rejected(403, () -> viewer.removeStructure(other,Kind.WORKSPACE,owner,tag(1)));
        var updated = admin.renameStructure(other,Kind.WORKSPACE,owner,edit,tag(1));
        assertEquals(2,updated.getRevision());
        assertEquals("Second workspace",updated.getDescription());
        rejected(412, () -> admin.renameStructure(other,Kind.WORKSPACE,owner,edit,tag(1)));
        rejected(412, () -> admin.removeStructure(other,Kind.WORKSPACE,owner,tag(1)));
        rejected(409, () -> admin.renameStructure(home,Kind.NAMESPACE,owner,structure(Kind.NAMESPACE,"Moved"),tag(1)));
        rejected(409, () -> admin.removeStructure(home,Kind.NAMESPACE,owner,tag(1)));
        design.setPreferences(other,home,owner,new PreferencesInput().layout("list"),tag(0));
        design.setPreferences(first,home,owner,new PreferencesInput().layout("cards"),tag(0));
        design.setPreferences(other,empty,owner,new PreferencesInput().layout("cards"),tag(0));
        admin.removeStructure(empty,Kind.NAMESPACE,owner,tag(1));
        var fallback = admin.contexts().getFirst();
        assertEquals(other,fallback.getWorkspace().getId());
        assertEquals(home,fallback.getNamespace().getId());
        assertEquals("list",fallback.getLayout());
        assertEquals(1,fallback.getPreferenceRevision());
        admin.removeStructure(other,Kind.WORKSPACE,owner,tag(2));
        rejected(409, () -> admin.removeStructure(first,Kind.WORKSPACE,owner,tag(1)));
        admin.removeStructure(owner,Kind.ORGANISATION,owner,tag(1));
        assertTrue(root.contexts().stream().anyMatch(c -> c.getNamespace().getId().toString().equals(ns)));
    }

    @Test @Order(34) void browserManagesStructure() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var owner = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Operations").adminGroup("ops-admin")).getId();
        var admin = new AdministrationResourceApi(api("ops-admin"));
        var home = admin.contexts().getFirst().getNamespace().getId();
        var work = admin.createStructure(owner,structure(Kind.WORKSPACE,"Reporting")).getId();
        var books = admin.createStructure(owner,structure(Kind.NAMESPACE,"Accounts")).getId();
        admin.addGrant(owner,new GrantInput().group("ops-view").role(Role.VIEWER),home);
        var design = new DesignResourceApi(api("ops-admin"));
        var source = design.registerProvider(books,owner,reader("Prices"));
        var subject = "new:" + UUID.randomUUID();
        var input = new DraftInput().baseVersion(0).design(new Design().readerId(source.getId())
                .readerVersion(1).name("Report").description(""));
        var draft = design.applyDraft(subject,work,books,owner,input,tag(0));
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var viewer = login(browser,"ops-view");
                visit(viewer,"Organisation structure");
                control(viewer,"Open Design in default").waitFor();
                assertEquals(0,control(viewer,"Edit workspace").count());
                assertEquals(0,control(viewer,"Remove namespace").count());
                viewer.close();
                var page = login(browser,"ops-admin");
                visit(page,"Organisation structure");
                assertTrue(control(page,"Remove namespace").isDisabled());
                control(page,"Edit namespace").click();
                assertFalse(page.getByLabel("Namespace name").isEditable());
                page.keyboard().press("Escape");
                control(page,"Open Reporting in Accounts").click();
                var scope = page.locator(".scopeSwitch");
                scope.getByText("Operations / Accounts / Reporting").waitFor();
                control(page,"Edit workspace").click();
                page.getByLabel("Workspace name").fill("Stale");
                admin.renameStructure(work,Kind.WORKSPACE,owner,structure(Kind.WORKSPACE,"Latest"),tag(1));
                control(page,"Save changes").click();
                alert(page,"This item changed").waitFor();
                control(page,"Reload details").click();
                page.waitForFunction("() => document.querySelector('dialog[open] input')?.value === 'Latest'");
                page.getByLabel("Workspace name").fill("Published reports");
                page.getByLabel("Workspace description").fill("Daily close");
                control(page,"Save changes").click();
                scope.getByText("Operations / Accounts / Published reports").waitFor();
                assertEquals("Daily close",admin.contexts().getFirst().getWorkspace().getDescription());
                control(page,"Remove workspace").click();
                control(page,"Confirm removal").click();
                alert(page,"Save or discard").waitFor();
                control(page,"Cancel").click();
                var saved = design.saveDraft(subject,work,books,owner,new SaveInput().sample(CSV),tag(draft.getRevision()));
                control(page,"Remove workspace").click();
                control(page,"Confirm removal").click();
                scope.getByText("Operations / Accounts / Design").waitFor();
                var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
                assertEquals("Report",design.loadVersion(pipeline,1,books,owner).getName());
                assertTrue(control(page,"Remove workspace").isDisabled());
                control(page,"Remove namespace").click();
                control(page,"Confirm removal").click();
                alert(page,"empty namespace").waitFor();
                control(page,"Cancel").click();
                control(page,"New namespace").click();
                page.getByLabel("New namespace name").fill("Spare");
                control(page,"Create namespace").click();
                control(page,"Open Design in Spare").click();
                scope.getByText("Operations / Spare / Design").waitFor();
                control(page,"Edit namespace").click();
                page.getByLabel("Namespace name").fill("Unused");
                control(page,"Save changes").click();
                scope.getByText("Operations / Unused / Design").waitFor();
                control(page,"Remove namespace").click();
                control(page,"Confirm removal").click();
                scope.getByText("Operations / default / Design").waitFor();
                page.reload();
                control(page,"Sign in").click();
                scope.getByText("Operations / default / Design").waitFor();
                visit(page,"Organisation structure");
                control(page,"New organisation").click();
                page.getByLabel("New organisation name").fill("Temporary team");
                page.getByLabel("Administrator group").fill("ops-admin");
                control(page,"Create organisation").click();
                page.locator(".structure tbody tr").filter(new Locator.FilterOptions().setHasText("Temporary team"))
                        .getByRole(AriaRole.BUTTON).click();
                scope.getByText("Temporary team / default / Design").waitFor();
                control(page,"Edit organisation").click();
                page.getByLabel("Organisation name").fill("Empty team");
                control(page,"Save changes").click();
                scope.getByText("Empty team / default / Design").waitFor();
                control(page,"Remove organisation").click();
                accessibleWhenZoomed(page);
                control(page,"Confirm removal").click();
                scope.getByText("Operations / default / Design").waitFor();
                assertTrue(admin.contexts().stream().allMatch(c -> c.getOrganisation().getId().equals(owner)));
            }
        }
    }

    private Page login(Browser browser, String group) {
        provider.browserGroups = List.of(group);
        Page page = browser.newPage();
        page.setDefaultTimeout(15000);
        page.setViewportSize(1440,900);
        page.navigate(base + "/ui/#/access");
        page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Sign in")).click();
        page.getByText("Alex").waitFor();
        return page;
    }

    private Fixture desktopFixture(String group, String format) throws Exception {
        var f = fixture(group);
        var oid = UUID.fromString(org);
        new AdministrationResourceApi(api("administrators")).addGrant(oid,new GrantInput().group(group).role(Role.EDITOR),f.ns);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.registerProvider(f.ns,oid,reader("Input records").connector(format)).getId();
        var recipe = textRecipe(reader);
        recipe.getBindings().getFirst().getSource().setFormat(format);
        design.applyDraft(f.subject,f.ws,f.ns,oid,new DraftInput().baseVersion(0).design(new Design()
                .name("Desktop report").description("").readerId(reader).readerVersion(1).recipe(recipe)),tag(f.revision));
        return f;
    }

    private static void desktopDraft(Page page) {
        visit(page,"Pipelines");
        control(page,"Continue Desktop report").click();
        page.locator(".flow button").first().waitFor();
    }

    @Test @Order(48) void browserCsvAndJsonSettings() throws Exception {
        var f = desktopFixture("csv-options","CSV");
        var files = new ArrayList<Path>();
        withWorkspace("csv-options",page -> {
            desktopDraft(page);
            var skip = page.getByLabel("Skip blank records");
            assertEquals(1,skip.count(),"CSV blank records need an explicit policy");
            assertFalse(skip.isChecked());
            sample(page,"id,\n1,A\n");
            control(page,"Preview pipeline").click();
            alert(page,"blank or duplicate header").waitFor();
            sample(page,"\ufeffid,name\n1,A\n\n2,B\n");
            control(page,"Preview pipeline").click();
            alert(page,"blank record").waitFor();
            skip.check();
            page.locator(".flow button").last().click();
            page.getByLabel("Output format").selectOption("JSON");
            var style = page.getByLabel("JSON formatting");
            for (var mode : List.of("Indented","Compact")) {
                style.selectOption(mode);
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                page.getByText("1 skipped").waitFor();
                assertEquals(List.of("1|A","2|B"),rows(page));
                var download = page.waitForDownload(() -> control(page,"Download preview JSON").click());
                var file = f.dir.resolve(mode + ".json");
                download.saveAs(file);
                files.add(file);
            }
            accessibleWhenZoomed(page);
        });
        var pretty = Files.readString(files.getFirst());
        var compact = Files.readString(files.getLast());
        assertTrue(pretty.contains("\n"));
        assertFalse(compact.strip().contains("\n"));
        assertEquals(json.readTree(pretty),json.readTree(compact));
        assertEquals("B",json.readTree(compact).get(1).get("name").asText());
    }

    @Test @Order(49) void browserJdbcRange() throws Exception {
        desktopFixture("jdbc-options","SQLITE");
        withWorkspace("jdbc-options",page -> {
            desktopDraft(page);
            var first = page.getByLabel("First result row");
            assertEquals(1,first.count(),"JDBC readers need an inclusive row range");
            first.fill("2");
            page.getByLabel("Last result row").fill("3");
            tab(page,"Sample data").click();
            page.getByLabel("SQLITE sample").fill("id,name\n1,A\n2,B\n3,C\n4,D\n");
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals(List.of("2|B","3|C"),rows(page));
            page.getByText("2 skipped").waitFor();
            page.getByLabel("Last result row").fill("1");
            alert(page,"Last result row").waitFor();
            assertTrue(control(page,"Preview pipeline").isDisabled());
            assertTrue(control(page,"Apply to draft").isDisabled());
            page.getByLabel("Last result row").fill("");
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals(List.of("2|B","3|C","4|D"),rows(page));
        });
    }

    @Test @Order(50) void browserHttpHandshake() throws Exception {
        var f = desktopFixture("http-options","HTTP_JSON");
        var oid = UUID.fromString(org);
        var api = new ConnectionResourceApi(api("administrators"));
        for (var forbidden : List.of("Authorization","cOoKiE")) {
            var input = connection("Restricted","HTTP_JSON","READ","https://example.org");
            input.getEndpoint().headers(List.of(forbidden));
            rejected(422,() -> api.createConnection(f.ns,oid,input));
        }
        var requests = new java.util.concurrent.ConcurrentLinkedQueue<String>();
        var endpoint = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        endpoint.createContext("/",exchange -> {
            try (exchange) {
                requests.add(exchange.getRequestMethod()+" "+exchange.getRequestHeaders().getFirst("Accept-Language"));
                exchange.sendResponseHeaders(200,-1);
            }
        });
        Files.writeString(f.dir.resolve("headers.properties"),"Accept-Language=en\n");
        endpoint.start();
        try {
            withWorkspace("http-options",page -> {
                visit(page,"Connections");
                control(page,"New connection").click();
                page.getByLabel("Connection name").fill("Rates");
                page.getByRole(AriaRole.COMBOBOX,new Page.GetByRoleOptions().setName("Connector").setExact(true)).selectOption("HTTP_JSON");
                page.getByLabel("Accept-Language").check();
                assertEquals(0,page.getByRole(AriaRole.CHECKBOX,new Page.GetByRoleOptions().setName("Cookie")).count());
                assertEquals(0,page.getByRole(AriaRole.CHECKBOX,new Page.GetByRoleOptions().setName("Authorization")).count());
                var url = page.getByLabel("Base URL");
                url.fill("http://test@127.0.0.1:"+endpoint.getAddress().getPort());
                control(page,"Validate settings").click();
                alert(page,"without a user name").waitFor();
                url.fill("http://127.0.0.1:"+endpoint.getAddress().getPort());
                control(page,"Test connection (handshake)").click();
                page.getByText("Handshake succeeded").waitFor();
                assertTrue(requests.isEmpty());
                control(page,"Test with GET request").click();
                page.getByText("GET accepted").waitFor();
                assertEquals(List.of("GET en"),List.copyOf(requests));
            });
        } finally { endpoint.stop(0); }
    }

    @Test @Order(51) void browserDivisionOnBothEngines() throws Exception {
        desktopFixture("division-check","CSV");
        withWorkspace("division-check",page -> {
            desktopDraft(page);
            sample(page,"id,name\n1,A\n");
            page.locator(".flow button").last().click();
            tab(page,"SQL").click();
            page.getByLabel("Stage SQL").fill("select 5 / 2 as ratio from SourceRows");
            for (var engine : List.of("sqlite","duckdb")) {
                page.getByLabel("Execution engine",new Page.GetByLabelOptions().setExact(true)).selectOption(engine);
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                assertEquals(List.of("2.5"),rows(page));
                tab(page,"Schema").click();
                page.locator(".results").getByText("DOUBLE").first().waitFor();
            }
        });
    }

    @Test @Order(52) void viewInputChoiceSmoke() throws Exception {
        var f = fixture("View input choice");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        var recipe = textRecipe(reader);
        recipe.addBindingsItem(textRecipe(reader).getBindings().getFirst().alias("Labels"));
        recipe.setStages(List.of(stage(StageKind.SQL,"Combined",
                "select a.id, b.name from SourceRows a join Labels b on a.id = b.id","SourceRows","Labels"),
                stage(StageKind.OUTPUT,"Report","select * from Combined","Combined")));
        var input = new DraftInput().baseVersion(0).design(new Design().name("Published lookup").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        var draft = design.applyDraft(f.subject,f.ws,f.ns,oid,input,tag(f.revision));
        var records = json.writeValueAsString(Map.of("SourceRows","id,name\n1,First\n","Labels","id,name\n1,Second\n"));
        var saved = design.saveDraft(f.subject,f.ws,f.ns,oid,new SaveInput().sample(records),tag(draft.getRevision()));
        var view = design.publishView(f.ns,oid,new org.openapitools.client.model.ViewInput().name("Combined lookup")
                .pipelineId(UUID.fromString(saved.getSubject().substring(9))).version(1).stage("Combined").baseVersion(0));
        recipe.setStages(List.of(stage(StageKind.JOIN,"Matched",
                "select a.id, a.name, b.name as label from SourceRows a join Labels b on a.id = b.id","SourceRows","Labels"),
                stage(StageKind.OUTPUT,"Report","select * from Matched","Matched")));
        var before = design.applyDraft("new:"+UUID.randomUUID(),f.ws,f.ns,oid,input.design(input.getDesign().name("Use lookup")),tag(0));
        var request = new HashMap<String,Object>(Map.of("recipe",recipe,"viewId",view.getId(),"version",1));
        assertEquals(422,postJson(f.ns,"/plans/bind-view",request).statusCode());
        request.put("input","Missing");
        assertEquals(422,postJson(f.ns,"/plans/bind-view",request).statusCode());
        for (var alias : List.of("SourceRows","Labels")) {
            request.put("input",alias);
            var response = postJson(f.ns,"/plans/bind-view",request);
            assertEquals(200,response.statusCode(),response.body());
            var stages = json.readTree(response.body()).required("stages");
            assertEquals(view.getId().toString(),stages.get(0).get("viewId").asText());
            assertEquals(alias.equals("Labels") ? "[\"SourceRows\",\"Combined\"]" : "[\"Combined\",\"Labels\"]",
                    stages.get(1).required("inputs").toString());
        }
        assertEquals(before.getRevision(),design.readDraft(before.getSubject(),f.ws,f.ns,oid).getRevision());
        new AdministrationResourceApi(api("administrators")).addGrant(oid,new GrantInput().group("choose-input").role(Role.EDITOR),f.ns);
        withWorkspace("choose-input",page -> {
            visit(page,"Pipelines");
            control(page,"Continue Use lookup").click();
            visit(page,"Catalogue");
            control(page,"Inspect Combined lookup").click();
            control(page,"Inspect v1").click();
            var use = control(page,"Use view v1");
            assertTrue(use.isDisabled());
            page.getByLabel("Replace input of Matched").selectOption("SourceRows");
            use.click();
            page.getByText("Bound Combined lookup · v1.").waitFor();
            sample(page,records);
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals(List.of("1|Second|Second"),rows(page));
        });
    }

    private static void chooseLessonFile(Page page, String label, Path file, boolean nativeChooser) throws Exception {
        var picker = page.getByLabel(label);
        if (!nativeChooser) {
            picker.setInputFiles(file);
            return;
        }
        String title = "Unify-QA03-"+UUID.randomUUID();
        page.evaluate("title => document.title = title",title);
        var script = Path.of("src/test/resources/lesson-chooser.ps1").toAbsolutePath();
        var assistant = new ProcessBuilder("powershell.exe","-NoProfile","-NonInteractive","-WindowStyle","Hidden",
                "-File",script.toString(),title,file == null ? "Cancel" : file.toAbsolutePath().toString())
                .redirectErrorStream(true).start();
        try {
            picker.click();
            assertTrue(assistant.waitFor(25,TimeUnit.SECONDS),"Chooser did not close");
            assertEquals(0,assistant.exitValue(),new String(assistant.getInputStream().readAllBytes()));
        } finally { if (assistant.isAlive()) assistant.destroyForcibly(); }
    }

    @Test @Order(53) void browserReopensLessonFiles() throws Exception {
        boolean nativeChooser = Boolean.getBoolean("unify.nativeChooser");
        var f = desktopFixture("lesson-files","CSV");
        var dir = Files.createTempDirectory(storage,"lesson-");
        var original = dir.resolve("holdings.csv");
        var renamed = dir.resolve("renamed.csv");
        var invalid = Files.writeString(dir.resolve("invalid.csv"),"account,units,price,rate\n\"broken");
        var wrong = Files.writeString(dir.resolve("other.csv"),"id,name\n1,Other\n");
        var report = dir.resolve("converted.json");
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(!nativeChooser).setChannel(channel))) {
                var page = login(browser,"lesson-files");
                desktopDraft(page);
                sample(page,CSV);
                control(page,"Holdings lesson").click();
                page.waitForDownload(() -> control(page,"Get lesson files").click()).saveAs(original);
                Files.copy(original,renamed);
                if (nativeChooser) {
                    chooseLessonFile(page,"Follow along",null,true);
                    assertTrue(page.getByLabel("Follow along").isVisible());
                    assertEquals(0,page.locator("dialog[open] .sample").count());
                }
                for (var bad : List.of(wrong,invalid)) {
                    var response = page.waitForResponse(r -> r.url().endsWith("/lessons/holdings"),() -> {
                        try { chooseLessonFile(page,"Follow along",bad,nativeChooser); }
                        catch (Exception e) { throw new IllegalStateException(e); }
                    });
                    assertEquals(422,response.status());
                    page.getByText("Use the original holdings.csv file and try again.").waitFor();
                }
                chooseLessonFile(page,"Follow along",renamed,nativeChooser);
                page.getByText("Converted holdings · Preview").waitFor();
                page.waitForDownload(() -> control(page,"Download preview JSON").click()).saveAs(report);
                var records = json.readTree(Files.readString(report));
                var names = List.of("A, Fund","B","C","D","E","F","G","H","J","K","L","M");
                var totals = List.of(20.,18.,15.,12.,8.75,0.18,12.,8.,1.,13.5,50.,12.);
                assertEquals(12,records.size());
                for (int i=0;i<12;i++) {
                    assertEquals(names.get(i),records.get(i).required("account").asText());
                    assertEquals(totals.get(i),records.get(i).required("usd").asDouble(),1e-8);
                }
                chooseLessonFile(page,"Reopen lesson JSON",report,nativeChooser);
                page.getByText("Lesson complete · 12 records matched.").waitFor();
                control(page,"Exit lesson").click();
                assertEquals(CSV,page.getByLabel("CSV sample").inputValue());
                page.reload();
                control(page,"Sign in").click();
                control(page,"Holdings lesson").click();
                page.waitForDownload(() -> control(page,"Get lesson files").click());
                chooseLessonFile(page,"Follow along",original,nativeChooser);
                page.getByText("Converted holdings · Preview").waitFor();
                assertEquals(12,page.locator("dialog .sample tbody tr").count());
            }
        } finally { provider.browserGroups = List.of("administrators"); }
        assertTrue(runIds(f.ns).isEmpty());
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    @Test @Order(54) void browserResumesFirstPipelineCourse() throws Exception {
        var f = desktopFixture("training-session","CSV");
        var original = new DesignResourceApi(api("administrators")).readDraft(f.subject,f.ws,f.ns,UUID.fromString(org));
        withWorkspace("training-session",page -> {
            desktopDraft(page);
            sample(page,CSV);
            control(page,"Holdings lesson").click();
            var start = control(page,"First pipeline course");
            assertEquals(1,start.count(),"The guided course is separate from the four-column exercise");
            start.click();
            page.getByText("CP0 · Empty training workspace").waitFor();
            var file = page.waitForDownload(() -> control(page,"Download course CSV").click());
            control(page,"Start this lesson").click();
            page.getByLabel("Connection name").fill("Position files");
            page.getByLabel("Base directory").fill("positions");
            control(page,"Save connection").click();
            page.getByText("CP1 · Position files").waitFor();
            control(page,"Pause lesson").click();
            assertEquals(CSV,page.getByLabel("CSV sample").inputValue());
            control(page,"Holdings lesson").click();
            control(page,"First pipeline course").click();
            control(page,"Resume lesson").click();
            page.getByLabel("New reader name").fill("Holdings");
            control(page,"Create reader").click();
            page.getByText("CP2 · Files.Holdings v1").waitFor();
            control(page,"Pause lesson").click();
            control(page,"Holdings lesson").click();
            control(page,"First pipeline course").click();
            control(page,"Resume lesson").click();
            assertTrue(control(page,"Bind input").isDisabled());
            page.getByLabel("Course CSV").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                    "wrong.csv","text/csv",new byte[]{65}));
            alert(page,"Use the five-column").waitFor();
            page.getByLabel("Course CSV").setInputFiles(file.path());
            page.getByLabel("Input alias").fill("h");
            control(page,"Bind input").click();
            page.getByLabel("Pipeline name").fill("Daily holdings");
            page.getByLabel("Output format").selectOption("JSON");
            var course = page.locator("dialog[open]");
            course.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Preview pipeline").setExact(true)).click();
            page.getByText("Daily holdings · Preview").waitFor();
            assertEquals(12,page.locator("dialog[open] .sample tbody tr").count());
            var jsonFile = page.waitForDownload(() -> control(page,"Download preview JSON").click());
            page.getByLabel("Check course JSON").setInputFiles(jsonFile.path());
            course.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Save version").setExact(true)).click();
            page.getByText("CP3 · Daily holdings v1").waitFor();
            control(page,"Reopen version").click();
            page.getByText("Daily holdings · Preview").waitFor();
            accessibleWhenZoomed(page);
            control(page,"Stop lesson").click();
            assertEquals(CSV,page.getByLabel("CSV sample").inputValue());
            page.reload();
            control(page,"Sign in").click();
            control(page,"Holdings lesson").click();
            control(page,"First pipeline course").click();
            page.getByText("CP3 · Daily holdings v1").waitFor();
            control(page,"Inspect starting configuration").click();
            page.getByText("Position files",new Page.GetByTextOptions().setExact(false)).first().waitFor();
            page.onceDialog(Dialog::accept);
            control(page,"Build from scratch").click();
            page.getByText("CP0 · Empty training workspace").waitFor();
            control(page,"Watch course").click();
            page.getByText("Follow the four steps").first().waitFor();
            control(page,"Lesson help").click();
            page.getByText("The connection locates holdings.csv.",new Page.GetByTextOptions().setExact(false)).first().waitFor();
            page.getByText("Daily holdings · Preview").waitFor();
            assertEquals(12,page.locator("dialog[open] .sample tbody tr").count());
            control(page,"Stop lesson").click();
        });
        assertTrue(runIds(f.ns).isEmpty());
        assertEquals(original,new DesignResourceApi(api("administrators")).readDraft(f.subject,f.ws,f.ns,UUID.fromString(org)));
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    @Test @Order(55) void positionsLessonSmoke() throws Exception {
        var f = fixture("Course preview");
        String path = "/lessons/positions";
        var watch = postJson(f.ns,path,Map.of());
        assertEquals(200,watch.statusCode(),watch.body());
        var result = json.readTree(watch.body());
        var csv = result.required("csv").asText();
        assertEquals(13,csv.lines().count());
        assertTrue(csv.startsWith("Account,ISIN,Quantity,Price,Currency\n\" A, Fund \",US001,2,10.00,usd\n"));
        var records = json.readTree(result.required("preview").required("prepared").asText());
        assertEquals(12,records.size());
        assertEquals(" A, Fund ",records.get(0).get("portfolio").asText());
        assertEquals("US012",records.get(11).get("isin").asText());
        assertTrue(records.get(0).get("units").isIntegralNumber());
        assertTrue(records.get(0).get("price").isFloatingPointNumber());
        assertEquals("usd",records.get(0).get("currency").asText());
        assertEquals(18.0,records.get(1).get("units").asInt()*records.get(1).get("price").asDouble()*1.2,1e-8);
        var follow = Map.of("csv",csv.replace("\n","\r\n"),"alias","h","format","JSON");
        var reread = request(f.ns,path,follow,"smoke-editors",null);
        assertEquals(200,reread.statusCode(),reread.body());
        assertEquals(records,json.readTree(json.readTree(reread.body()).get("preview").get("prepared").asText()));
        assertEquals(422,postJson(f.ns,path,Map.of("csv","wrong","alias","h","format","JSON")).statusCode());
        assertEquals(422,postJson(f.ns,path,Map.of("csv",csv,"alias","h","format","CSV")).statusCode());
        assertEquals(422,postJson(f.ns,path,Map.of("csv",csv,"alias","other","format","JSON")).statusCode());
        assertTrue(runIds(f.ns).isEmpty());
    }

    @Test @Order(56) void browserInspectsBundlesAndActivity() throws Exception {
        var f = desktopFixture("inspect-flow","CSV");
        withWorkspace("inspect-flow",page -> {
            desktopDraft(page);
            sample(page,CSV);
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals(1,tab(page,"Activity").count());
            tab(page,"Activity").click();
            page.getByRole(AriaRole.TABLE,new Page.GetByRoleOptions().setName("Preview activity")).getByText("Report").first().waitFor();
            assertTrue(page.locator(".results [role=tabpanel]").innerText().contains("12"));
            saveVersion(page);
            page.getByText("Saved version 1.").waitFor();
            control(page,"Visualize").click();
            var dialog = page.locator("dialog[open]");
            dialog.getByText("Configuration visualizer").waitFor();
            assertTrue(dialog.innerText().contains("SourceRows"));
            assertTrue(dialog.innerText().contains("Report"));
            assertFalse(dialog.innerText().contains("sample-1"));
            dismissWindow(page);
            control(page,"Versions").click();
            var download = page.waitForDownload(() -> control(page,"Export bundle").click());
            dismissWindow(page);
            visit(page,"Pipelines");
            var writes = new ArrayList<String>();
            page.onRequest(r -> { if (!r.method().equals("GET") && r.url().contains("/api/v1/")) writes.add(r.url()); });
            control(page,"View bundle").click();
            var select = dialog.getByLabel("Bundle file");
            select.setInputFiles(new com.microsoft.playwright.options.FilePayload("bad.json","application/json",new byte[]{123}));
            alert(page,"valid").waitFor();
            select.setInputFiles(download.path());
            dialog.getByText("Desktop report").first().waitFor();
            assertTrue(dialog.innerText().contains("Input records"));
            assertFalse(dialog.innerText().contains("sample-1"));
            accessibleWhenZoomed(page);
            dismissWindow(page);
            assertTrue(writes.isEmpty(),writes.toString());
        });
        assertEquals(2,runIds(f.ns).size());
    }

    @Test @Order(57) void browserReusesSettings() throws Exception {
        var f = desktopFixture("reuse-settings","CSV");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var before = design.readDraft(f.subject,f.ws,f.ns,oid);
        var source = before.getDesign().getReaderId();
        var recipe = textRecipe(source);
        recipe.getStages().getFirst().setStatement("select name, id from SourceRows order by id");
        recipe.getBindings().getFirst().getFields().getLast().setNullable(false);
        var template = design.applyDraft("new:"+UUID.randomUUID(),f.ws,f.ns,oid,new DraftInput().baseVersion(0)
                .design(new Design().name("Reusable layout").readerId(source).readerVersion(1).description("").recipe(recipe)),tag(0));
        var saved = design.saveDraft(template.getSubject(),f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(template.getRevision()));
        withWorkspace("reuse-settings",page -> {
            desktopDraft(page);
            for (var action : List.of("Reuse fields from SourceRows","Reuse settings from Report")) {
                visit(page,"Definition library");
                control(page,"Reusable layout").click();
                control(page,"Inspect v1").click();
                var reuse = control(page,action);
                page.locator("dialog[open] h3").getByText("Reusable layout · v1").waitFor();
                assertEquals(1,reuse.count(),action);
                reuse.click();
                page.locator(".navItem[aria-current=page]").getByText("Workbench").waitFor();
                page.locator(".flow button").last().click();
            }
            sample(page,CSV);
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals("sample-1|001",rows(page).getFirst());
        });
        var changed = design.readDraft(f.subject,f.ws,f.ns,oid);
        assertFalse(changed.getDesign().getRecipe().getBindings().getFirst().getFields().getLast().getNullable());
        assertEquals("Desktop report",changed.getDesign().getName());
        assertEquals(source,changed.getDesign().getReaderId());
        assertEquals(1,design.loadVersion(UUID.fromString(saved.getSubject().substring(9)),1,f.ns,oid).getVersion());
    }

    @Test @Order(58) void browserReviewsBothConsumersBeforeRename() throws Exception {
        var f = desktopFixture("branch-review","CSV");
        var api = new DesignResourceApi(api("administrators"));
        var oid = UUID.fromString(org);
        var draft = api.readDraft(f.subject,f.ws,f.ns,oid);
        var recipe = draft.getDesign().getRecipe();
        recipe.setStages(List.of(
                stage(StageKind.SQL,"BaseRows","select id, name from SourceRows","SourceRows"),
                stage(StageKind.SQL,"ItemNames","select id, name from BaseRows","BaseRows"),
                stage(StageKind.SQL,"ItemKeys","select a.name from BaseRows a join ItemNames b on a.id = b.id","BaseRows","ItemNames"),
                stage(StageKind.OUTPUT,"Report","select name from ItemKeys","ItemKeys")));
        api.applyDraft(f.subject,f.ws,f.ns,oid,new DraftInput().baseVersion(0).design(draft.getDesign()),tag(draft.getRevision()));
        withWorkspace("branch-review",page -> {
            desktopDraft(page);
            sample(page,"id,name\n1,West\n");
            page.locator(".flow button").filter(new Locator.FilterOptions().setHasText("BaseRows")).click();
            page.getByLabel("Result alias").fill("SourceData");
            control(page,"Review rename").click();
            var changes = page.locator(".proposal pre");
            changes.first().waitFor();
            assertEquals(4,changes.count());
            for (int i : List.of(0,2)) {
                assertTrue(changes.nth(i).innerText().contains("BaseRows"));
                assertTrue(changes.nth(i+1).innerText().contains("SourceData"));
            }
            control(page,"Accept rename").click();
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            assertEquals(List.of("West"),rows(page));
        });
        var revised = api.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getRecipe().getStages();
        assertEquals(List.of("SourceData"),revised.get(1).getInputs());
        assertEquals(List.of("SourceData","ItemNames"),revised.get(2).getInputs());
    }

    @Test @Order(59) void browserReproducesCourseInEmptyNamespace() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var ns = admin.createStructure(oid,structure(Kind.NAMESPACE,"Course rehearsal")).getId();
        admin.addGrant(oid,new GrantInput().group("course-author").role(Role.PUBLISHER),ns);
        var folder = Files.createDirectories(storage.resolve(org).resolve(ns.toString()).resolve("positions"));
        var example = json.readTree(postJson(ns,"/lessons/positions",Map.of()).body());
        var csv = Files.writeString(folder.resolve("holdings.csv"),example.required("csv").asText());
        var design = new DesignResourceApi(api("administrators"));
        assertTrue(design.definitions(ns,oid,null,null,"PIPELINE",10,null).getEntries().isEmpty());
        withWorkspace("course-author",page -> {
            visit(page,"Workbench");
            control(page,"New connection").click();
            page.getByLabel("Connection name").fill("Position files");
            page.getByLabel("Base directory").fill("positions");
            control(page,"Save connection").click();
            control(page,"New reader").click();
            page.getByLabel("New reader name").fill("Holdings");
            control(page,"Create reader").click();
            control(page,"Bind input from Holdings").click();
            page.getByLabel("Connection for SourceRows").selectOption(new com.microsoft.playwright.options.SelectOption()
                    .setLabel("Position files · v1"));
            page.getByLabel("File name for SourceRows").fill("holdings.csv");
            control(page,"Bind input").click();
            page.getByText("Ready to build a pipeline").waitFor();
            visit(page,"Pipelines");
            control(page,"New pipeline").click();
            page.getByLabel("Pipeline name").fill("Daily holdings");
            page.getByText("Advanced definition").click();
            var editor = page.getByLabel("Processing definition");
            var recipe = (tools.jackson.databind.node.ObjectNode) json.readTree(editor.inputValue());
            var binding = (tools.jackson.databind.node.ObjectNode) recipe.required("bindings").get(0);
            binding.put("alias","h");
            var fields = binding.putArray("fields");
            for (String name : List.of("Account","ISIN","Quantity","Price","Currency")) {
                String type = name.equals("Quantity") ? "INT32" : name.equals("Price") ? "DOUBLE" : "STRING";
                fields.addObject().put("name",name).put("type",type).put("nullable",false);
            }
            var output = (tools.jackson.databind.node.ObjectNode) recipe.required("stages").get(0);
            output.putArray("inputs").add("h");
            output.put("statement","select Account as portfolio, ISIN as isin, Quantity as units, Price as price, Currency as currency from h");
            recipe.putObject("output").put("format","JSON").put("replace",false);
            editor.fill(recipe.toString());
            control(page,"Apply to draft").click();
            page.locator(".flow button").first().waitFor();
            tab(page,"Sample data").click();
            page.getByLabel("Load sample file").setInputFiles(csv);
            page.getByText("Report · Preview").waitFor();
            var download = page.waitForDownload(() -> control(page,"Download preview JSON").click());
            assertEquals(json.readTree(example.required("preview").required("prepared").asText()),json.readTree(download.path().toFile()));
            saveVersion(page);
            page.getByText("Saved version 1.").waitFor();
            control(page,"Versions").click();
            control(page,"Inspect v1").click();
            page.getByText("Daily holdings · v1").first().waitFor();
        });
        var saved = design.definitions(ns,oid,null,null,"PIPELINE",10,null).getEntries();
        assertEquals(1,saved.size());
        var recipe = design.loadVersion(saved.getFirst().getId(),1,ns,oid).getRecipe();
        assertEquals("h",recipe.getBindings().getFirst().getAlias());
        assertEquals(1,recipe.getBindings().getFirst().getVersion());
        assertEquals("JSON",recipe.getOutput().getFormat());
        assertEquals(1,design.definitions(ns,oid,null,null,"CONNECTION",10,null).getEntries().size());
        assertEquals(1,design.definitions(ns,oid,null,null,"READER_PROVIDER",10,null).getEntries().size());
        try (var files = Files.walk(folder.getParent())) {
            assertEquals(List.of(csv),files.filter(Files::isRegularFile).toList());
        }
    }

    private void withWorkspace(String group, java.util.function.Consumer<Page> check) {
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                check.accept(login(browser,group));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private static void changeScope(Page page, String field, UUID id, String expected) {
        var scope = page.locator(".scopeSwitch");
        scope.click();
        page.locator(".scopeMenu").getByLabel(field).selectOption(id.toString());
        scope.getByText(expected).waitFor();
        assertFalse(page.locator(".scopeMenu").isVisible());
    }

    @Test @Order(43) void browserBuildsFirstPipeline() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var oid = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"First pipeline").adminGroup("first-author")).getId();
        var admin = new AdministrationResourceApi(api("first-author"));
        var context = admin.contexts().getFirst();
        var ns = context.getNamespace().getId();
        var other = admin.createStructure(oid,structure(Kind.WORKSPACE,"Review")).getId();
        Files.createDirectories(storage.resolve(oid.toString()).resolve(ns.toString()).resolve("feeds"));
        var design = new DesignResourceApi(api("first-author"));
        withWorkspace("first-author",page -> {
            visit(page,"Pipelines");
            var create = control(page,"New pipeline");
            create.waitFor();
            assertTrue(create.isDisabled(),"An empty namespace needs a binding first");
            page.getByText("Bind a reader",new Page.GetByTextOptions().setExact(false)).first().waitFor();
            visit(page,"Workbench");
            var guide = page.locator(".card.empty");
            assertTrue(guide.innerText().contains("input binding"));
            control(page,"New connection").click();
            page.getByLabel("Connection name").fill("Inbox");
            page.getByLabel("Base directory").fill("feeds");
            control(page,"Save connection").click();
            control(page,"New reader").click();
            page.getByLabel("New reader name").fill("Customers");
            control(page,"Create reader").click();
            control(page,"Bind input from Customers").waitFor();
            visit(page,"Pipelines");
            assertTrue(create.isDisabled(),"Registering a reader must not create an input binding");
            control(page,"Browse catalogue").click();
            var bind = control(page,"Bind input from Customers");
            bind.click();
            control(page,"Back to Catalogue").click();
            visit(page,"Pipelines");
            assertTrue(create.isDisabled(),"Cancelling must leave no partial binding");
            control(page,"Browse catalogue").click();
            bind.click();
            page.getByLabel("Connection for SourceRows").selectOption(new com.microsoft.playwright.options.SelectOption().setLabel("Inbox · v1"));
            control(page,"Bind input").click();
            alert(page,"Check the connection for SourceRows").waitFor();
            page.getByLabel("File name for SourceRows").fill("customers.csv");
            changeScope(page,"Design workspace",other,"Review");
            control(page,"Bind input from Customers").waitFor();
            changeScope(page,"Design workspace",context.getWorkspace().getId(),"Design");
            assertEquals("customers.csv",page.getByLabel("File name for SourceRows").inputValue());
            control(page,"Bind input").click();
            page.getByText("Ready to build a pipeline").waitFor();
            visit(page,"Pipelines");
            assertTrue(create.isEnabled());
            changeScope(page,"Design workspace",other,"Review");
            create.waitFor();
            assertTrue(create.isDisabled(),"Bindings belong to one workspace");
            changeScope(page,"Design workspace",context.getWorkspace().getId(),"Design");
            create.click();
            page.getByLabel("Pipeline name").fill("First report");
            page.getByLabel("Preview rows per input").fill("17");
            changeScope(page,"Design workspace",other,"Review");
            page.getByText("Start or open a pipeline").waitFor();
            visit(page,"Connections");
            changeScope(page,"Design workspace",context.getWorkspace().getId(),"Design");
            assertEquals("First report",page.getByLabel("Pipeline name").inputValue());
            assertEquals("17",page.getByLabel("Preview rows per input").inputValue());
            control(page,"Apply to draft").click();
            page.locator(".flow button").first().waitFor();
            assertEquals(2,page.locator(".flow button").count());
            assertEquals("customers.csv",page.getByLabel("File name for SourceRows").inputValue());
            sample(page,CSV);
            control(page,"Preview pipeline").click();
            page.getByText("Report · Preview").waitFor();
            saveVersion(page);
            page.getByText("Saved version 1.").waitFor();
        });
        var saved = design.definitions(ns,oid,null,null,"PIPELINE",10,null).getEntries();
        assertEquals(1,saved.size());
        var recipe = design.loadVersion(saved.getFirst().getId(),1,ns,oid).getRecipe();
        assertEquals(1,recipe.getBindings().size());
        var binding = recipe.getBindings().getFirst();
        assertEquals(design.definitions(ns,oid,null,null,"READER_PROVIDER",10,null).getEntries().getFirst().getId(),binding.getProviderId());
        assertEquals(design.definitions(ns,oid,null,null,"CONNECTION",10,null).getEntries().getFirst().getId(),binding.getConnection().getId());
        assertEquals("customers.csv",binding.getConnection().getResource());
    }

    @Test @Order(44) void browserRestoresWorkspaceTabs() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var oid = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Tab preferences").adminGroup("tab-author")).getId();
        var admin = new AdministrationResourceApi(api("tab-author"));
        var context = admin.contexts().getFirst();
        var ns = context.getNamespace().getId();
        var ws = context.getWorkspace().getId();
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Reserve")).getId();
        var work = admin.createStructure(oid,structure(Kind.WORKSPACE,"Review")).getId();
        var design = new DesignResourceApi(api("tab-author"));
        var reader = design.registerProvider(ns,oid,reader("Feed")).getId();
        var draft = new DraftInput().baseVersion(0).design(new Design().name("Daily").description("")
                .readerId(reader).readerVersion(1).recipe(textRecipe(reader)));
        for (var id : List.of(ws,work)) design.applyDraft("new:" + UUID.randomUUID(),id,ns,oid,draft,tag(0));
        withWorkspace("tab-author",page -> {
            visit(page,"Pipelines");
            control(page,"Continue Daily").click();
            control(page,"Use a wide browser").click();
            page.getByLabel("Search this scope").fill("Feed");
            tab(page,"Pipeline data").click();
            tab(page,"Fields").click();
            sample(page,CSV);
            page.locator(".flow button").last().click();
            tab(page,"SQL").click();
            changeScope(page,"Design workspace",work,"Review");
            page.getByText("Start or open a pipeline").waitFor();
            visit(page,"Pipelines");
            control(page,"Continue Daily").click();
            control(page,"Use a wide browser").waitFor();
            assertEquals("",page.getByLabel("Search this scope").inputValue());
            assertEquals("true",tab(page,"Input").getAttribute("aria-selected"));
            changeScope(page,"Namespace",other,"Reserve");
            page.getByText("Start or open a pipeline").waitFor();
            changeScope(page,"Namespace",ns,"default");
            page.locator(".flow button").first().waitFor();
            assertEquals("true",tab(page,"Input").getAttribute("aria-selected"));
            changeScope(page,"Design workspace",ws,"Design");
            page.locator(".flow button[aria-pressed=true]").getByText("Report").waitFor();
            control(page,"Use the standard width").waitFor();
            assertEquals("true",tab(page,"SQL").getAttribute("aria-selected"));
            assertEquals("true",tab(page,"Pipeline data").getAttribute("aria-selected"));
            assertEquals("true",tab(page,"Sample data").getAttribute("aria-selected"));
            assertEquals("",page.getByLabel("CSV sample").inputValue(),"Record data is not a preference");
            tab(page,"Catalogue").click();
            assertEquals("Feed",page.getByLabel("Search this scope").inputValue());
            page.locator(".flow button").first().click();
            assertEquals("true",tab(page,"Fields").getAttribute("aria-selected"));
        });
    }

    @Test @Order(45) void browserKeepsPageAndLayouts() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var oid = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Layout preferences").adminGroup("layout-author")).getId();
        var admin = new AdministrationResourceApi(api("layout-author"));
        var context = admin.contexts().getFirst();
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Reserve")).getId();
        var work = admin.createStructure(oid,structure(Kind.WORKSPACE,"Review")).getId();
        withWorkspace("layout-author",page -> {
            visit(page,"Connections");
            control(page,"List").click();
            var search = page.getByLabel("Search connections");
            search.fill("Inbox");
            visit(page,"Catalogue");
            assertEquals("true",control(page,"Cards").getAttribute("aria-pressed"),"Catalogue has its own layout");
            page.getByLabel("Find providers or views").fill("Sales");
            changeScope(page,"Namespace",other,"Reserve");
            assertEquals("",page.getByLabel("Find providers or views").inputValue());
            visit(page,"Connections");
            assertEquals("",search.inputValue());
            assertEquals("true",control(page,"Cards").getAttribute("aria-pressed"));
            search.fill("Archive");
            changeScope(page,"Design workspace",work,"Review");
            assertEquals("",search.inputValue());
            changeScope(page,"Design workspace",context.getWorkspace().getId(),"Design");
            assertEquals("Archive",search.inputValue());
            changeScope(page,"Namespace",context.getNamespace().getId(),"default");
            assertEquals("Inbox",search.inputValue());
            assertEquals("true",control(page,"List").getAttribute("aria-pressed"));
            visit(page,"Catalogue");
            assertEquals("Sales",page.getByLabel("Find providers or views").inputValue());
            assertEquals("true",control(page,"Cards").getAttribute("aria-pressed"));
        });
    }

    @Test @Order(46) void firstPipelineBindingSmoke() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Binding checks")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid)).findFirst().orElseThrow().getWorkspace().getId();
        var design = new DesignResourceApi(api("administrators"));
        var subject = "new:" + UUID.randomUUID();
        var input = new DraftInput().baseVersion(0).design(new Design().name("Unbound").description(""));
        var draft = design.applyDraft(subject,ws,nid,oid,input,tag(0));
        rejected(422,() -> design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(CSV),tag(draft.getRevision())));
        assertEquals(0L,design.definitions(nid,oid,null,null,"PIPELINE",10,null).getTotal());
        assertEquals(draft.getRevision(),design.readDraft(subject,ws,nid,oid).getRevision());
        assertTrue(runIds(nid).isEmpty());
    }

    @Test @Order(47) void browserResumesUnfinishedSetup() throws Exception {
        var root = new AdministrationResourceApi(api("administrators"));
        var oid = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Pending setup").adminGroup("setup-author")).getId();
        var admin = new AdministrationResourceApi(api("setup-author"));
        var context = admin.contexts().getFirst();
        var home = context.getNamespace().getId();
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Reserve")).getId();
        withWorkspace("setup-author", page -> {
            visit(page,"Catalogue");
            control(page,"New reader").click();
            page.getByLabel("New reader name").fill("Pending feed");
            assertTrue(page.locator(".scopeSwitch").isEnabled(),"A reader can be left unfinished");
            changeScope(page,"Namespace",other,"Reserve");
            control(page,"New reader").waitFor();
            visit(page,"Connections");
            control(page,"New connection").click();
            page.getByLabel("Connection name").fill("Pending location");
            changeScope(page,"Namespace",home,"default");
            assertEquals("Pending feed",page.getByLabel("New reader name").inputValue());
            control(page,"Back to Catalogue").click();
            control(page,"New reader").waitFor();
            changeScope(page,"Namespace",other,"Reserve");
            assertEquals("Pending location",page.getByLabel("Connection name").inputValue());
            control(page,"Back to Connections").click();
            changeScope(page,"Namespace",home,"default");
            control(page,"New connection").waitFor();
            assertEquals(0,page.getByLabel("New reader name").count());
        });
        var design = new DesignResourceApi(api("setup-author"));
        assertEquals(0L,design.definitions(home,oid,null,null,null,10,null).getTotal());
        assertEquals(0L,design.definitions(other,oid,null,null,null,10,null).getTotal());
    }

    private static Locator workspaceSearch(Page page, String text) {
        page.keyboard().press("Control+k");
        var field = page.getByLabel("Search datasets, definitions or pages");
        field.fill(text);
        return page.locator(".foundList");
    }

    private static void dismissWindow(Page page) {
        page.keyboard().press("Escape");
        page.locator("dialog[open]").waitFor(new Locator.WaitForOptions()
                .setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
    }

    @Test @Order(41) void browserSearchesBeyondTheFirstPage() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Search inventory")).getId();
        admin.addGrant(oid,new GrantInput().group("searchers").role(Role.VIEWER),nid);
        seedCatalogue(nid);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"searchers");
                visit(page,"Catalogue");
                page.locator(".catalogueFilter select").selectOption("XML");
                page.getByText("0 matching entries").waitFor();
                var results = workspaceSearch(page,"Ledger");
                results.getByText("Ledger 0001").waitFor();
                var more = control(page,"More results");
                assertEquals(1,more.count(),"Workspace search must reach the next metadata page");
                more.click();
                results.getByText("Ledger 0025").waitFor();
                assertEquals(48,results.locator(".found").count());
                page.getByLabel("Search datasets, definitions or pages").fill("year end");
                results.getByText("Ledger 2499").click();
                page.locator("dialog[open] h2").getByText("Ledger 2499").waitFor();
                dismissWindow(page);
                assertEquals("XML",page.locator(".catalogueFilter select").inputValue());
                page.getByText("0 matching entries").waitFor();
                workspaceSearch(page,"unknown entry").getByText("No matches").waitFor();
                dismissWindow(page);
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.EnumSource(Role.class)
    @Order(42) void keyboardPermissionsAcrossScopes(Role role) throws Exception {
        var group = "keys-" + role.name().toLowerCase(Locale.ROOT);
        var root = new AdministrationResourceApi(api("administrators"));
        var oid = root.createStructure(UUID.fromString(org),
                structure(Kind.ORGANISATION,"Keyboard " + role.name()).adminGroup(group + "-owner")).getId();
        var owner = api(group + "-owner");
        var admin = new AdministrationResourceApi(owner);
        var initial = admin.contexts().getFirst();
        var home = initial.getNamespace().getId();
        var ws = initial.getWorkspace().getId();
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Second")).getId();
        admin.addGrant(oid,new GrantInput().group(group).role(role),home);
        admin.addGrant(oid,new GrantInput().group(group).role(Role.VIEWER),other);
        var design = new DesignResourceApi(owner);
        var source = design.registerProvider(home,oid,reader("Inbox reader")).getId();
        design.registerProvider(other,oid,reader("Second reader"));
        new ConnectionResourceApi(owner).createConnection(home,oid,connection("Upload directory","READ","incoming"));
        var recipe = textRecipe(source);
        var input = new DraftInput().baseVersion(0).design(new Design().name("Published ledger").description("")
                .readerId(source).readerVersion(1).recipe(recipe));
        var saved = "new:" + UUID.randomUUID();
        var revision = design.applyDraft(saved,ws,home,oid,input,tag(0)).getRevision();
        design.saveDraft(saved,ws,home,oid,new SaveInput().sample(CSV),tag(revision));
        var subject = "new:" + UUID.randomUUID();
        input.getDesign().setName("Pending ledger");
        var draft = design.applyDraft(subject,ws,home,oid,input,tag(0));
        var dir = Files.createDirectories(storage.resolve(oid.toString()).resolve(home.toString()));
        // Saving the fixture pipeline records its validation preview.
        var initialRuns = runIds(home);
        assertEquals(1,initialRuns.size());
        boolean editing = role == Role.EDITOR || role == Role.PUBLISHER || role == Role.ADMINISTRATOR;
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,group);
                var scope = page.locator(".scopeSwitch");
                scope.getByText("default").waitFor();
                scope.click();
                page.keyboard().press("Escape");
                assertFalse(page.locator(".scopeMenu").isVisible());
                assertTrue((Boolean) scope.evaluate("b => b === document.activeElement"));
                control(page,"About Your session").click();
                page.locator(".helpPopover").waitFor();
                page.keyboard().press("Escape");
                assertFalse(page.locator(".helpPopover").isVisible());
                var notice = page.locator(".roleNotice");
                String restrictions = notice.count() > 0 ? notice.innerText() : "";
                assertEquals(!editing,restrictions.contains("edit and preview (Editor, Publisher or Administrator)"));
                assertEquals(role != Role.ADMINISTRATOR && role != Role.PUBLISHER,
                        restrictions.contains("register readers and publish views (Publisher or Administrator)"));
                assertEquals(role != Role.ADMINISTRATOR && role != Role.OPERATOR,
                        restrictions.contains("run saved pipelines (Operator or Administrator)"));
                assertEquals(role != Role.ADMINISTRATOR,restrictions.contains("manage structure and grants (Administrator)"));
                workspaceSearch(page,"Pipelines").getByText("Pipelines").click();
                page.locator(".navItem[aria-current=page]").getByText("Pipelines").waitFor();
                for (var name : List.of("Inbox reader","Upload directory","Published ledger")) {
                    var matches = workspaceSearch(page,name);
                    matches.getByText(name).waitFor();
                    dismissWindow(page);
                }
                var writes = new ArrayList<String>();
                page.onRequest(request -> {
                    if (!request.method().equals("GET") && request.url().contains("/api/v1/")) writes.add(request.url());
                });
                if (editing) {
                    control(page,"Continue Pending ledger").click();
                    sample(page,CSV);
                    workspaceSearch(page,"Report").getByText("Report").click();
                    page.locator(".flow button[aria-pressed=true]").getByText("Report").waitFor();
                    workspaceSearch(page,"  sourcerows  ").getByText("SourceRows").click();
                    page.locator(".flow button[aria-pressed=true]").getByText("SourceRows").waitFor();
                    page.keyboard().press("Control+Enter");
                    page.getByText("SourceRows · Preview").waitFor();
                    assertTrue(writes.stream().anyMatch(url -> url.contains("/preview-events")));
                    writes.clear();
                    page.keyboard().press("Control+s");
                    var note = page.getByLabel("Version note");
                    note.fill("Do not publish");
                    page.keyboard().press("Control+Enter");
                    assertTrue(note.isVisible(),"Preview shortcut inside a dialog cannot save");
                    dismissWindow(page);
                } else {
                    visit(page,"Workbench");
                    page.keyboard().press("Control+Enter");
                    page.keyboard().press("Control+s");
                    assertEquals(0,page.locator("dialog[open]").count());
                    for (var action : List.of("Preview stage","Save version")) {
                        var button = control(page,action);
                        assertEquals(1,button.count(),action);
                        assertTrue(button.isDisabled());
                        assertEquals("Requires Editor, Publisher or Administrator",button.getAttribute("title"));
                    }
                    assertTrue(restrictions.contains("Ctrl+Enter") && restrictions.contains("Ctrl+S"),restrictions);
                }
                var found = workspaceSearch(page,"SourceRows");
                if (editing) found.getByText("SourceRows").waitFor();
                else found.getByText("No matches").waitFor();
                dismissWindow(page);
                assertTrue(writes.isEmpty(),writes.toString());
                assertEquals(draft.getRevision(),design.readDraft(subject,ws,home,oid).getRevision());
                var beforeSwitch = runIds(home);
                if (editing) {
                    assertTrue(beforeSwitch.containsAll(initialRuns));
                    assertEquals(initialRuns.size() + 1,beforeSwitch.size());
                } else assertEquals(initialRuns,beforeSwitch);
                scope.click();
                page.locator(".scopeMenu").getByLabel("Namespace").selectOption(other.toString());
                scope.getByText("Second").waitFor();
                page.locator(".roleNotice").waitFor();
                workspaceSearch(page,"Second reader").getByText("Second reader").waitFor();
                page.getByLabel("Search datasets, definitions or pages").fill("Inbox reader");
                page.getByText("No matches").waitFor();
                dismissWindow(page);
                writes.clear();
                page.keyboard().press("Control+s");
                page.keyboard().press("Control+Enter");
                assertEquals(0,page.locator("dialog[open]").count());
                assertTrue(writes.isEmpty(),writes.toString());
                assertTrue(runIds(other).isEmpty());
                assertEquals(beforeSwitch,runIds(home));
                try (var files = Files.list(dir)) { assertEquals(0,files.count()); }
                assertEquals(draft.getRevision(),design.readDraft(subject,ws,home,oid).getRevision());
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private Set<UUID> runIds(UUID namespace) throws Exception {
        try (var db = postgres.createConnection(""); var sql = db.prepareStatement("select id from run_record where ns=?")) {
            sql.setObject(1,namespace);
            try (var rows = sql.executeQuery()) {
                var ids = new HashSet<UUID>();
                while (rows.next()) ids.add(rows.getObject(1,UUID.class));
                return ids;
            }
        }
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
                assertTrue(viewer.locator(".roleNotice").innerText().contains("edit and preview (Editor, Publisher or Administrator)"));
                viewer.keyboard().press("Control+Enter");
                viewer.keyboard().press("Control+s");
                assertEquals(0,viewer.getByLabel("Version note").count());
                assertEquals(0,viewer.locator(".editor").count());
                visit(viewer,"Pipelines");
                control(viewer,"View Two editors").waitFor();
                assertEquals(0,control(viewer,"Export bundle for Two editors").count());
                control(viewer,"View Two editors").click();
                viewer.locator("dialog[open] h2").getByText("Two editors").waitFor();
                assertEquals(0,control(viewer,"Export bundle").count());
                viewer.close();
                var first = login(browser,"publishers");
                var second = login(browser,"publishers");
                for (var page : List.of(first,second)) {
                    visit(page,"Pipelines");
                    control(page,"Open Two editors").click();
                    control(page,"Configure pipeline").click();
                    assertEquals("initial",page.getByLabel("Description").inputValue());
                }
                first.getByLabel("Description").fill("First change");
                second.getByLabel("Description").fill("Second change");
                control(first,"Apply to draft").click();
                first.getByText("Draft saved in this workspace.").waitFor();
                control(second,"Apply to draft").click();
                second.getByText("Reload draft").waitFor();
                assertEquals("Second change",second.getByLabel("Description").inputValue());
                second.getByText("Reload draft").click();
                second.waitForFunction("() => document.querySelector('.editorPage textarea').value === 'First change'");
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private static ConnectionSettings connection(String name, String usage, String location) {
        return connection(name,"FILE",usage,location);
    }

    private static ConnectionSettings connection(String name, String connector, String usage, String location) {
        return new ConnectionSettings().name(name).description("").endpoint(
                new org.openapitools.client.model.Endpoint().connector(connector).usage(usage).location(location));
    }

    private static org.openapitools.client.model.ConnectionPin pin(UUID id, int version, String resource) {
        return new org.openapitools.client.model.ConnectionPin().id(id).version(version).resource(resource);
    }

    private org.openapitools.client.model.Recipe textRecipe(UUID reader) throws Exception {
        return json.readValue("""
                {"engine":"sqlite","bindings":[{"alias":"SourceRows","providerId":"%s","version":1,"source":{"format":"CSV"},
                 "fields":[{"name":"id","type":"STRING","nullable":false},{"name":"name","type":"STRING","nullable":true}]}],
                 "stages":[{"kind":"OUTPUT","name":"Report","inputs":["SourceRows"],
                 "statement":"select id, name from SourceRows order by id","rejectInvalid":false}]}
                """.formatted(reader), org.openapitools.client.model.Recipe.class);
    }

    @Test @Order(10) void editorsConfigureConnections() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Connected")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        admin.addGrant(oid,new GrantInput().group("editors").role(Role.EDITOR),nid);
        admin.addGrant(oid,new GrantInput().group("viewers").role(Role.VIEWER),nid);
        admin.addGrant(oid,new GrantInput().group("operators").role(Role.OPERATOR),nid);
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        Files.writeString(Files.createDirectory(dir.resolve("feeds")).resolve("holdings.csv"),LIVE);
        var archive = Files.createDirectory(dir.resolve("archive"));
        var reader = new DesignResourceApi(api("administrators")).registerProvider(nid,oid,reader("Quotes")).getId();

        var connections = new ConnectionResourceApi(api("editors"));
        var design = new DesignResourceApi(api("editors"));
        rejected(403, () -> new ConnectionResourceApi(api("viewers")).createConnection(nid,oid,connection("Feed","READ","feeds")));
        for (var bad : List.of(connection("Feed","READ","../feeds"),connection("Feed","READ","C:/feeds"),connection("Feed","READ",""),
                connection("Feed","HTTP_JSON","READ","https://user:secret@example.com"),
                connection("Feed","HTTP_JSON","READ","http://127.0.0.1:65536"),
                connection("Feed","HTTP_JSON","READ","https://example.org:0"),
                connection("Feed","H2","READ","jdbc:h2:file:ledger;PASSWORD=secret"))) {
            var failure = assertThrows(ApiException.class, () ->
                    connections.createConnection(nid,oid,bad));
            assertEquals(422,failure.getCode());
            assertFalse(failure.getResponseBody().contains("secret"));
        }
        String token = provider.jwt("unify",List.of("editors"),120,provider.issuer);
        var secret = client.send(HttpRequest.newBuilder(URI.create(base + "/api/v1/orgs/" + org + "/namespaces/" + nid + "/connections"))
                .header("Content-Type","application/json").header("Authorization","Bearer " + token)
                .POST(HttpRequest.BodyPublishers.ofString("""
                        {"name":"Feed","description":"","endpoint":{"connector":"FILE","usage":"READ","location":"feeds","password":"hidden-value"}}
                        """)).build(),HttpResponse.BodyHandlers.ofString());
        assertEquals(400,secret.statusCode());
        assertFalse(secret.body().contains("hidden-value"));
        assertEquals(0L,design.definitions(nid,oid,null,null,"CONNECTION",10,null).getTotal());

        assertTrue(connections.checkConnectionSettings(nid,oid,connection("New","READ","missing"),false,false).getSuccessful());
        var absent = connections.checkConnectionSettings(nid,oid,connection("New","READ","missing"),false,true);
        assertFalse(absent.getSuccessful());
        assertEquals("UNREACHABLE",absent.getOutcome().getValue());
        assertEquals("Folder accessible",connections.checkConnectionSettings(nid,oid,connection("New","READ","feeds"),false,true).getDetail());
        var feed = connections.createConnection(nid,oid,connection("Feed","READ","feeds")).getId();
        var target = connections.createConnection(nid,oid,connection("Archive","WRITE","archive")).getId();
        rejected(409, () -> connections.createConnection(nid,oid,connection("FEED","READ","feeds")));
        var listed = new DesignResourceApi(api("viewers")).definitions(nid,oid,null,null,"CONNECTION",10,null).getEntries();
        assertEquals(List.of("archive","feeds"),listed.stream().map(e -> e.getEndpoint().getLocation()).toList());

        var recipe = textRecipe(reader);
        var body = new DraftInput().baseVersion(0).design(new Design().name("Connected").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        String subject = "new:" + UUID.randomUUID();
        for (var wrong : List.of(pin(target,1,"holdings.csv"),pin(feed,2,"holdings.csv"),pin(reader,1,"holdings.csv"),
                pin(UUID.randomUUID(),1,"holdings.csv"),pin(feed,1,null),pin(feed,1,"../input.csv"))) {
            recipe.getBindings().getFirst().setConnection(wrong);
            rejected(422, () -> design.checkPlan(nid,oid,new org.openapitools.client.model.Input().recipe(recipe)));
            rejected(422, () -> design.applyDraft(subject,ws,nid,oid,body,tag(0)));
        }
        recipe.getBindings().getFirst().setConnection(pin(feed,1,"holdings.csv"));
        recipe.outputConnection(pin(target,1,"daily.csv"));
        var draft = design.applyDraft(subject,ws,nid,oid,body,tag(0));
        var saved = design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(CSV),tag(draft.getRevision()));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));

        // The saved pipeline keeps version 1 after the connection moves to another folder.
        assertEquals(2,connections.reviseConnection(feed,nid,oid,connection("Feed","READ","missing"),tag(1)).getVersion());
        rejected(412, () -> connections.reviseConnection(feed,nid,oid,connection("Feed","READ","feeds"),tag(1)));
        rejected(422, () -> connections.reviseConnection(feed,nid,oid,connection("Renamed","READ","feeds"),tag(2)));
        var jobs = new RunResourceApi(api("operators"));
        var submission = new ExecutionInput().pipelineId(pipeline).version(1);
        var run = jobs.submitExecution(nid,oid,submission.submissionKey(UUID.randomUUID())).getId();
        var done = terminal(jobs,run,nid,oid);
        assertEquals("COMMITTED",done.getDestination(),done.getIssue());
        assertEquals("daily.csv",done.getOutputName());
        assertEquals(LIVE,Files.readString(archive.resolve("daily.csv")));
        // The output creates its file once. A second run leaves the first result alone.
        var denied = terminal(jobs,jobs.submitExecution(nid,oid,submission.submissionKey(UUID.randomUUID())).getId(),nid,oid);
        assertEquals("FAILED",denied.getStatus());
        assertEquals("NOT_STARTED",denied.getDestination());
        try (var files = Files.list(archive)) { assertEquals(1,files.count()); }

        var bundle = design.exportBundle(pipeline,1,nid,oid);
        assertEquals(4,bundle.getResources().size());
        var text = json.writeValueAsString(bundle);
        assertTrue(text.contains("feeds"));
        for (var hidden : List.of("missing",storage.getFileName().toString())) assertFalse(text.contains(hidden),hidden);
        var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Connected copy")).getId();
        var importer = new DesignResourceApi(api("administrators"));
        new ConnectionResourceApi(api("administrators")).createConnection(other,oid,connection("Feed","READ","."));
        var request = new org.openapitools.client.model.Request().bundle(bundle).names(Map.of());
        assertEquals(List.of(feed),importer.inspectBundle(other,oid,request).getConflicts());
        rejected(409, () -> importer.importBundle(other,oid,request));
        var ids = importer.importBundle(other,oid,request.names(Map.of(feed.toString(),"Imported feed"))).getImported();
        var copy = importer.loadVersion(ids.get(pipeline.toString()),1,other,oid).getRecipe();
        assertEquals(ids.get(feed.toString()),copy.getBindings().getFirst().getConnection().getId());
        assertEquals(ids.get(target.toString()),copy.getOutputConnection().getId());
        assertEquals("daily.csv",copy.getOutputConnection().getResource());
        assertEquals("feeds",importer.loadVersion(ids.get(feed.toString()),1,other,oid).getEndpoint().getLocation());
        var endpoint = bundle.getResources().stream().filter(r -> r.getPin().getId().equals(target)).findFirst().orElseThrow().getEndpoint();
        for (var unsafe : List.of("../archive","/archive")) {
            endpoint.setLocation(unsafe);
            rejected(422, () -> importer.inspectBundle(other,oid,request));
        }
        endpoint.location("archive").setUsage("READ");
        rejected(422, () -> importer.inspectBundle(other,oid,request));
    }

    @Test @Order(17) void namedQueriesAndHeaderNamesSurvivePublication() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Source queries")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        var connections = new ConnectionResourceApi(api("administrators"));
        var design = new DesignResourceApi(api("administrators"));
        var http = connection("Rates","HTTP_JSON","READ","https://example.org");
        http.getEndpoint().headers(List.of("Authorization"));
        rejected(422, () -> connections.createConnection(nid,oid,http));
        http.getEndpoint().headers(List.of("Accept-Language"));
        var rates = connections.createConnection(nid,oid,http);
        assertEquals(List.of("Accept-Language"),design.loadVersion(rates.getId(),1,nid,oid).getEndpoint().getHeaders());

        var jdbc = connections.createConnection(nid,oid,connection("Local","SQLITE","READ","jdbc:sqlite:prices.db"));
        var reader = design.registerProvider(nid,oid,reader("Prices").connector("SQLITE")).getId();
        var recipe = textRecipe(reader);
        var input = recipe.getBindings().getFirst();
        input.getSource().setFormat("SQLITE");
        var query = new org.openapitools.client.model.SourceQuery().statement("SELECT id, name FROM prices WHERE id > ?");
        input.setConnection(pin(jdbc.getId(),1,null).query(query));
        rejected(422, () -> design.checkPlan(nid,oid,new org.openapitools.client.model.Input().recipe(recipe)));
        query.addParametersItem(new org.openapitools.client.model.Parameter().name("lower").type(LogicalType.INT32).value("1"));
        var body = new DraftInput().baseVersion(0).design(new Design().name("Filtered").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        String subject = "new:" + UUID.randomUUID();
        var draft = design.applyDraft(subject,ws,nid,oid,body,tag(0));
        // Sample validation must work before the live database exists.
        var saved = design.saveDraft(subject,ws,nid,oid,new SaveInput().sample("id,name\n2,Sample\n"),tag(draft.getRevision()));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var restored = design.loadVersion(pipeline,1,nid,oid).getRecipe().getBindings().getFirst().getConnection();
        assertEquals(query, restored.getQuery());
        try (var db = java.sql.DriverManager.getConnection("jdbc:sqlite:" + dir.resolve("prices.db"));
             var sql = db.createStatement()) {
            sql.execute("create table prices(id integer, name text)");
            sql.execute("insert into prices values(1,'Excluded'),(2,'Included')");
        }
        var jobs = new RunResourceApi(api("administrators"));
        var run = jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(UUID.randomUUID()));
        var result = terminal(jobs,run.getId(),nid,oid);
        assertEquals("COMMITTED",result.getDestination(),result.getIssue());
        assertEquals("id,name\n2,Included\n",Files.readString(dir.resolve(run.getId() + ".csv")));
    }

    @Test @Order(18) void browserEditsNamedSourceOptions() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Database inputs")).getId();
        admin.addGrant(oid,new GrantInput().group("query-authors").role(Role.EDITOR),nid);
        new DesignResourceApi(api("administrators")).registerProvider(nid,oid,reader("Entries").connector("SQLITE"));
        var connections = new ConnectionResourceApi(api("administrators"));
        var db = connections.createConnection(nid,oid,connection("Ledger","SQLITE","READ","jdbc:sqlite:ledger.db"));
        var http = connection("Rates","HTTP_JSON","READ","https://example.org");
        http.getEndpoint().headers(List.of("Accept-Language"));
        connections.createConnection(nid,oid,http);
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"query-authors");
                visit(page,"Connections");
                control(page,"Edit connection Rates").click();
                assertTrue(page.getByLabel("Accept-Language").isChecked());
                page.getByLabel("X-Request-ID").press("Space");
                assertTrue(page.getByLabel("X-Request-ID").isChecked());
                accessibleWhenZoomed(page);
                control(page,"Back to Connections").click();
                visit(page,"Catalogue");
                control(page,"Start pipeline from Entries").click();
                page.getByLabel("Pipeline name").fill("Filtered entries");
                control(page,"Back to Workbench").click();
                page.getByLabel("Connection for SourceRows").selectOption(db.getId() + "/1");
                page.getByLabel("Source type for SourceRows").selectOption("query");
                page.getByLabel("SQL for SourceRows").fill("SELECT id, name FROM entries WHERE id > ?");
                control(page,"Apply to draft").click();
                alert(page,"Supply one parameter").waitFor();
                control(page,"Add parameter").click();
                page.getByLabel("Type of parameter 1").selectOption("INT32");
                page.getByLabel("Value of parameter 1").fill("1");
                accessibleWhenZoomed(page);
                tab(page,"Sample data").click();
                page.getByLabel("SQLITE sample").fill("id,name\n2,Sample\n");
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                page.getByLabel("Value of parameter 1").fill("2");
                page.getByText("Earlier preview · Preview again").first().waitFor();
                assertTrue(control(page,"Download preview CSV").isDisabled());
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(11) void browserCreatesConnectionsFromBindingAndOutput() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Connection workflow")).getId();
        for (var role : List.of(Role.EDITOR,Role.OPERATOR)) admin.addGrant(oid,new GrantInput().group("maintainers").role(role),nid);
        new DesignResourceApi(api("administrators")).registerProvider(nid,oid,reader("Quotes"));
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        Files.writeString(Files.createDirectory(dir.resolve("feeds")).resolve("holdings.csv"),LIVE);
        var archive = Files.createDirectory(dir.resolve("archive"));
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"maintainers");
                var exact = new Page.GetByTextOptions().setExact(true);
                visit(page,"Catalogue");
                control(page,"Start pipeline from Quotes").click();
                page.getByLabel("Pipeline name").fill("Connected report");
                control(page,"Back to Workbench").click();
                control(page,"Use typed stages").click();
                control(page,"Apply to draft").click();
                page.getByText("Draft saved in this workspace.").waitFor();
                control(page,"Preview pipeline").click();
                alert(page,"Add sample records first").waitFor();
                page.waitForFunction("() => document.activeElement.matches('.results textarea')");
                page.getByLabel("CSV sample").fill(CSV);
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();

                // From the binding. A refused save keeps the form, and a saved connection invalidates the preview.
                control(page,"New connection for SourceRows").press("Enter");
                var editor = page.locator(".editorPage");
                editor.waitFor();
                assertTrue((Boolean)editor.locator("h1").evaluate("h => h === document.activeElement"));
                assertFalse(page.locator(".workbench").isVisible());
                assertTrue(control(page,"Find anything").isDisabled());
                assertTrue(page.locator(".sidebar").getByText("Run history").locator("..").isDisabled());
                editor.getByLabel("Connection name").fill("Market");
                var location = editor.getByLabel("Base directory");
                location.fill("../feeds");
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Save connection").setExact(true)).click();
                page.locator("[role=alert]").filter(new Locator.FilterOptions().setHasText("Enter a folder in this namespace's data directory")).waitFor();
                assertEquals("../feeds",location.inputValue());
                location.fill("missing");
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Test connection")).click();
                page.locator("[role=alert]").filter(new Locator.FilterOptions().setHasText("Folder not found")).waitFor();
                location.fill("feeds");
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Test connection")).click();
                page.getByText("Folder accessible",exact).waitFor();
                accessibleWhenZoomed(page);
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Save connection").setExact(true)).click();
                page.getByText("Saved Market · v1 and selected it.",new Page.GetByTextOptions().setExact(false)).waitFor();
                var source = page.getByLabel("Connection for SourceRows");
                source.locator("option",new Locator.LocatorOptions().setHasText("Market · v1")).first().waitFor(
                        new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.ATTACHED));
                assertTrue(((String)source.evaluate("s => s.selectedOptions[0].textContent")).startsWith("Market"));
                page.waitForFunction("() => document.activeElement.textContent === 'New connection for SourceRows'");
                page.getByText("Earlier preview · Preview again").first().waitFor();
                assertTrue(control(page,"Download preview CSV").isDisabled());
                // A selected connection needs a file before the draft can be applied.
                control(page,"Apply to draft").click();
                alert(page,"Check the connection for SourceRows").waitFor();
                page.getByLabel("File name for SourceRows").fill("holdings.csv");
                // Saving and previewing stay available because each applies the pending edits first.
                assertTrue(control(page,"Save version").isEnabled());
                assertTrue(control(page,"Preview pipeline").isEnabled());

                // From the output, with edits pending in the pipeline and an abandoned attempt first.
                settings(page,p -> p.getByLabel("Description").fill("Pending while connecting"));
                page.locator(".flow button").last().click();
                control(page,"New connection for output").click();
                editor.getByLabel("Connection name").fill("Abandoned");
                control(page,"Back to Workbench").click();
                control(page,"New connection for output").click();
                assertEquals("",editor.getByLabel("Connection name").inputValue());
                editor.getByLabel("Connection name").fill("Archive");
                location.fill("archive");
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Test connection")).click();
                page.getByText("Folder accessible for writing").waitFor();
                editor.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Save connection").setExact(true)).click();
                page.getByText("Saved Archive · v1 and selected it.",new Page.GetByTextOptions().setExact(false)).waitFor();
                assertEquals("Pending while connecting",description(page));
                assertTrue(((String)page.getByLabel("Connection for output").evaluate("s => s.selectedOptions[0].textContent")).startsWith("Archive"));

                // Applying and saving run the preview again and refuse a sample that fails it.
                sample(page,"id,name\n1");
                control(page,"Apply to draft").click();
                alert(page,"Line 2").waitFor();
                assertEquals("Pending while connecting",description(page));
                assertTrue(control(page,"Apply to draft").isEnabled());
                sample(page,CSV);
                control(page,"Apply to draft").click();
                page.getByText("Draft saved in this workspace.").waitFor();
                assertEquals(0,alert(page,"Line 2").count());
                sample(page,"id,name\n1");
                saveVersion(page);
                alert(page,"Line 2").waitFor();
                assertEquals(0,page.getByText("Saved version 1.").count());
                sample(page,CSV);
                control(page,"Preview stage").click();
                page.getByText("Report · Preview").waitFor();
                try (var files = Files.list(archive)) { assertEquals(0,files.count()); }
                saveVersion(page);
                page.getByText("Saved version 1.").waitFor();

                visit(page,"Connections");
                page.getByText("2 connections in namespace Connection workflow").waitFor();
                for (var layout : List.of("List","Cards")) {
                    control(page,layout).click();
                    page.locator(layout.equals("List") ? ".page tbody tr" : ".cards article").nth(1).waitFor();
                    assertEquals("archive",page.locator(".page code:visible").first().innerText());
                }
                control(page,"Edit connection Market").click();
                editor.getByText("Market · v1").waitFor();
                assertEquals("feeds",location.inputValue());
                control(page,"Back to Connections").click();
                page.waitForFunction("() => document.activeElement.ariaLabel === 'Edit connection Market'");
                visit(page,"Pipelines");
                control(page,"Run saved version 1 of Connected report").click();
                page.getByText("accepted. See run history for progress.",new Page.GetByTextOptions().setExact(false)).waitFor();
                var file = committedFile(page);
                assertEquals(LIVE,Files.readString(archive.resolve(file)));
                page.close();
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private static org.openapitools.client.model.Stage stage(StageKind kind, String name, String sql, String... inputs) {
        return new org.openapitools.client.model.Stage().kind(kind).name(name).inputs(List.of(inputs)).statement(sql).rejectInvalid(false);
    }

    private HttpResponse<String> postJson(UUID nid, String path, Object body) throws Exception {
        String token = provider.jwt("unify",List.of("administrators"),120,provider.issuer);
        return client.send(HttpRequest.newBuilder(URI.create(base + "/api/v1/orgs/" + org + "/namespaces/" + nid + path))
                .header("Content-Type","application/json").header("Authorization","Bearer " + token)
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build(), HttpResponse.BodyHandlers.ofString());
    }

    @Test @Order(19) void sqlResultContractIsCheckedWithoutReadingRecords() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"SQL contracts")).getId();
        var id = new DesignResourceApi(api("administrators")).registerProvider(nid,oid,reader("Entries")).getId();
        var recipe = textRecipe(id);
        recipe.setStages(List.of(stage(StageKind.SQL,"Filtered","select id, name from SourceRows","SourceRows"),
                stage(StageKind.OUTPUT,"Report","select * from Filtered","Filtered")));
        var body = json.valueToTree(recipe);
        var query = (tools.jackson.databind.node.ObjectNode) body.path("stages").get(0);
        query.set("expectedSchema",body.path("bindings").get(0).path("fields").deepCopy());
        var ok = postJson(nid,"/plans/check",Map.of("recipe",body));
        assertEquals(200,ok.statusCode(),ok.body());
        ((tools.jackson.databind.node.ObjectNode)query.path("expectedSchema").get(0)).put("type","INT32");
        var bad = postJson(nid,"/plans/check",Map.of("recipe",body));
        assertEquals(422,bad.statusCode(),bad.body());
        assertTrue(bad.body().contains("Filtered") && bad.body().contains("id"),bad.body());
    }

    @Test @Order(20) void executionParametersAreIsolatedAndIdempotent() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Run parameters")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.registerProvider(nid,oid,reader("Entries")).getId();
        var recipe = textRecipe(reader);
        recipe.setStages(List.of(stage(StageKind.SQL,"Filtered","select id, name from SourceRows where id = ?","SourceRows")
                .addParametersItem(new org.openapitools.client.model.Parameter().name("code").type(LogicalType.STRING).value("1")),
                stage(StageKind.OUTPUT,"Report","select * from Filtered","Filtered")));
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        String rows = "id,name\n1,Default\n2,Override\n";
        Files.writeString(dir.resolve("input.csv"),rows);
        var draft = new DraftInput().baseVersion(0).design(new Design().name("Report").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        String subject = "new:" + UUID.randomUUID();
        var applied = design.applyDraft(subject,ws,nid,oid,draft,tag(0));
        var saved = design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(rows),tag(applied.getRevision()));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var jobs = new RunResourceApi(api("administrators"));
        admin.addGrant(oid,new GrantInput().group("parameter-operators").role(Role.OPERATOR),nid);
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"parameter-operators");
                visit(page,"Pipelines");
                control(page,"Run saved version 1 of Report").click();
                var code = page.getByLabel("Filtered · code (STRING)");
                assertEquals("1",code.inputValue());
                code.fill("2");
                accessibleWhenZoomed(page);
                control(page,"Run now").click();
                page.getByText("accepted. See run history for progress.",new Page.GetByTextOptions().setExact(false)).waitFor();
                assertEquals("id,name\n2,Override\n",Files.readString(dir.resolve(committedFile(page))));
                var committed = page.locator(".runs tbody tr").filter(new Locator.FilterOptions().setHasText("Committed")).first();
                assertTrue(committed.innerText().contains("Report"));
                page.getByLabel("Filter by pipeline").selectOption(pipeline.toString());
                page.getByLabel("Filter by status").selectOption("FAILED");
                control(page,"Apply filters").press("Enter");
                page.getByText("No runs match these filters.").waitFor();
                page.getByLabel("Filter by status").selectOption("COMPLETED");
                control(page,"Apply filters").press("Enter");
                committed.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Inspect run")).press("Enter");
                page.getByRole(AriaRole.TABLE,new Page.GetByRoleOptions().setName("Stage records")).getByText("Filtered").waitFor();
                control(page,"Repeat original run").press("Enter");
                page.getByRole(AriaRole.DIALOG,new Page.GetByRoleOptions().setName("Repeat run")).waitFor();
                assertTrue(page.locator("dialog[open]").innerText().contains("Report · v1"));
                assertTrue(page.locator("dialog[open]").innerText().contains("CSV"));
                assertEquals("1",code.inputValue());
                accessibleWhenZoomed(page);
                var repeatResponse = page.waitForResponse(r -> r.url().endsWith("/repeat"),
                        () -> control(page,"Submit repeat").press("Enter"));
                assertEquals(202,repeatResponse.status(),repeatResponse.text());
                var repeatedId = UUID.fromString(json.readTree(repeatResponse.text()).path("id").asText());
                assertEquals("COMMITTED",terminal(jobs,repeatedId,nid,oid).getDestination());
                assertEquals("id,name\n1,Default\n",Files.readString(dir.resolve(repeatedId+".csv")));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
        var input = new HashMap<String,Object>();
        input.put("submissionKey",UUID.randomUUID());
        input.put("pipelineId",pipeline);
        input.put("version",1);
        input.put("parameters",List.of(Map.of("stage","Filtered","name","unknown","value","private-value")));
        var rejected = postJson(nid,"/executions",input);
        assertEquals(422,rejected.statusCode(),rejected.body());
        assertFalse(rejected.body().contains("private-value"));
        input.put("parameters",List.of(Map.of("stage","Filtered","name","code","value","2")));
        var accepted = postJson(nid,"/executions",input);
        assertEquals(202,accepted.statusCode(),accepted.body());
        var run = UUID.fromString(json.readTree(accepted.body()).path("id").asText());
        assertEquals("COMMITTED",terminal(jobs,run,nid,oid).getDestination());
        assertEquals("id,name\n2,Override\n",Files.readString(dir.resolve(run + ".csv")));
        assertEquals(run.toString(),json.readTree(postJson(nid,"/executions",input).body()).path("id").asText());
        input.remove("parameters");
        assertEquals(409,postJson(nid,"/executions",input).statusCode());
        var defaults = jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(UUID.randomUUID()));
        assertEquals("COMMITTED",terminal(jobs,defaults.getId(),nid,oid).getDestination());
        assertEquals("id,name\n1,Default\n",Files.readString(dir.resolve(defaults.getId() + ".csv")));
        assertEquals(recipe,design.loadVersion(pipeline,1,nid,oid).getRecipe());
        var repeat = postJson(nid,"/runs/"+run+"/repeat",Map.of("submissionKey",UUID.randomUUID()));
        assertEquals(202,repeat.statusCode(),repeat.body());
        var fresh = UUID.fromString(json.readTree(repeat.body()).path("id").asText());
        assertEquals("COMMITTED",terminal(jobs,fresh,nid,oid).getDestination());
        assertEquals("id,name\n1,Default\n",Files.readString(dir.resolve(fresh+".csv")));
        var again = jobs.repeatRun(fresh,nid,oid,new org.openapitools.client.model.RepeatInput()
                .submissionKey(UUID.randomUUID()).addParametersItem(new org.openapitools.client.model.RunParameter()
                        .stage("Filtered").name("code").value("2")));
        assertEquals(fresh,again.getRepeatOf());
        assertEquals("COMMITTED",terminal(jobs,again.getId(),nid,oid).getDestination());
        assertEquals("id,name\n2,Override\n",Files.readString(dir.resolve(again.getId()+".csv")));
        assertEquals("id,name\n2,Override\n",Files.readString(dir.resolve(run+".csv")));
    }

    private record Fixture(UUID ns, UUID ws, String subject, long revision, Path dir) {
        String workspace() { return "/workspaces/" + ws; }
    }

    private Fixture fixture(String name) throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,name)).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        admin.addGrant(oid,new GrantInput().group("smoke-editors").role(Role.EDITOR),nid);
        admin.addGrant(oid,new GrantInput().group("smoke-operators").role(Role.OPERATOR),nid);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.registerProvider(nid,oid,reader("Entries")).getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        Files.writeString(dir.resolve("input.csv"),LIVE);
        String subject = "new:" + UUID.randomUUID();
        var body = new DraftInput().baseVersion(0).design(new Design().name("Quotes").description("")
                .readerId(reader).readerVersion(1));
        var draft = design.applyDraft(subject,ws,nid,oid,body,tag(0));
        return new Fixture(nid,ws,subject,draft.getRevision(),dir);
    }

    private enum Method { DELETE }

    private HttpResponse<String> request(UUID nid, String path, Object body, String group, String cookie) throws Exception {
        var token = provider.jwt("unify",List.of(group),120,provider.issuer);
        var builder = HttpRequest.newBuilder(URI.create(base + "/api/v1/orgs/" + org + "/namespaces/" + nid + path))
                .header("Authorization","Bearer " + token).timeout(Duration.ofSeconds(20));
        if (cookie != null) builder.header("Cookie",cookie);
        if (body == Method.DELETE) builder.DELETE();
        else if (body != null) builder.header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
        var response = client.send(builder.build(),HttpResponse.BodyHandlers.ofString());
        assertEquals("1",response.headers().firstValue("X-API-Version").orElse("missing"),response.statusCode()+" "+response.body());
        assertTrue(response.headers().firstValue("X-Correlation-ID").isPresent());
        return response;
    }

    private String history(UUID nid, String path, int expected) throws Exception {
        var reply = request(nid,"/runs" + path,null,"smoke-operators",null);
        assertEquals(expected,reply.statusCode(),reply.body());
        return reply.body();
    }

    private org.openapitools.client.model.Run execute(Fixture f, UUID key) throws Exception {
        var oid = UUID.fromString(org);
        var saved = new DesignResourceApi(api("administrators")).saveDraft(f.subject,f.ws,f.ns,oid,
                new SaveInput().sample(CSV),tag(f.revision));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var jobs = new RunResourceApi(api("smoke-operators"));
        var run = jobs.submitExecution(f.ns,oid,new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(key));
        return terminal(jobs,run.getId(),f.ns,oid);
    }

    @Test @Order(21) void historySmoke() throws Exception {
        var f = fixture("History filters");
        var preview = postJson(f.ns,f.workspace()+"/previews",Map.of("subject",f.subject,"revision",f.revision,"sample",CSV));
        assertEquals(200,preview.statusCode(),preview.body());
        var run = execute(f,UUID.randomUUID());
        String filter = "?pipelineId=" + run.getPipelineId() + "&status=COMPLETED";
        assertEquals(0,json.readTree(history(f.ns,"?status=FAILED",200)).size());
        assertEquals(0,json.readTree(history(f.ns,"?pipelineId=" + UUID.randomUUID(),200)).size());
        var page = json.readTree(history(f.ns,filter,200));
        assertEquals(1,page.size());
        assertEquals("Quotes",page.get(0).path("pipelineName").asText());
        String time = page.get(0).path("submittedAt").asText();
        assertEquals(1,json.readTree(history(f.ns,filter+"&from="+time,200)).size());
        assertEquals(0,json.readTree(history(f.ns,filter+"&to="+time,200)).size());
        assertEquals(0,json.readTree(history(f.ns,filter+"&before="+run.getId(),200)).size());
        for (String query : List.of("status=UNKNOWN","from=bad","from="+time+"&to="+time,"before="+UUID.randomUUID()))
            history(f.ns,"?"+query,422);
        var previewId = json.readTree(preview.body()).path("id").asText();
        assertEquals(409,postJson(f.ns,"/runs/"+previewId+"/repeat",Map.of("submissionKey",UUID.randomUUID())).statusCode());
        assertFalse(history(f.ns,"",200).contains("sample-"));
    }

    @Test @Order(22) void repeatSmoke() throws Exception {
        var f = fixture("Repeat run");
        var key = UUID.randomUUID();
        var run = execute(f,key);
        // Advance the live definition before repeating. A repeat must still resolve version one.
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        String subject = "pipeline:" + run.getPipelineId();
        var current = design.readDraft(subject,f.ws,f.ns,oid);
        var inputV2 = new DraftInput().baseVersion(1).design(current.getDesign().description("Second version"));
        var updated = design.applyDraft(subject,f.ws,f.ns,oid,inputV2,tag(current.getRevision()));
        assertEquals(2,design.saveDraft(subject,f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(updated.getRevision())).getBaseVersion());
        String path = "/runs/" + run.getId() + "/repeat";
        var input = Map.of("submissionKey",UUID.randomUUID());
        var reply = request(f.ns,path,input,"smoke-operators",null);
        assertEquals(202,reply.statusCode(),reply.body());
        var repeated = json.readTree(reply.body());
        assertEquals(run.getId().toString(),repeated.path("repeatOf").asText());
        assertEquals(run.getPipelineId().toString(),repeated.path("pipelineId").asText());
        assertEquals(1,repeated.path("pipelineVersion").asInt());
        var id = UUID.fromString(repeated.path("id").asText());
        assertNotEquals(run.getId(),id);
        assertTrue(reply.headers().firstValue("Location").orElseThrow().endsWith("/runs/" + id));
        assertEquals("COMMITTED",terminal(new RunResourceApi(api("smoke-operators")),id,f.ns,UUID.fromString(org)).getDestination());
        assertEquals(LIVE,Files.readString(f.dir.resolve(id+".csv")));
        assertEquals(id.toString(),json.readTree(request(f.ns,path,input,"smoke-operators",null).body()).path("id").asText());
        assertEquals(409,request(f.ns,path,Map.of("submissionKey",key),"smoke-operators",null).statusCode());
        assertEquals(403,request(f.ns,path,input,"smoke-editors",null).statusCode());
        assertEquals(404,postJson(fixture("Other history").ns,path,input).statusCode());
        var records = json.readTree(history(f.ns,"?pipelineId="+run.getPipelineId(),200));
        int executions = 0;
        for (var record : records) if ("EXECUTION".equals(record.path("mode").asText())) executions++;
        assertEquals(2,executions);
        try (var db = postgres.createConnection(""); var insert = db.prepareStatement("""
                insert into run_record(id,org,ns,mode,actor,submission,pipeline_id,pipeline_version,
                    reader_id,reader_version,status,claim,lease_until)
                select ?,org,ns,mode,actor,gen_random_uuid(),pipeline_id,pipeline_version,
                    reader_id,reader_version,'RUNNING',gen_random_uuid(),now()+interval '1 minute'
                from run_record where id=?
                """)) {
            var active = UUID.randomUUID();
            insert.setObject(1,active);
            insert.setObject(2,run.getId());
            assertEquals(1,insert.executeUpdate());
            assertEquals(409,postJson(f.ns,"/runs/"+active+"/repeat",Map.of("submissionKey",UUID.randomUUID())).statusCode());
        }
        var original = json.readTree(history(f.ns,"/"+run.getId(),200));
        assertTrue(original.path("repeatOf").isNull());
        assertEquals(1,original.path("pipelineVersion").asInt());
    }

    @Test @Order(23) void previewLimitSmoke() throws Exception {
        var f = fixture("Preview limits");
        var input = new HashMap<String,Object>(Map.of("subject",f.subject,"revision",f.revision,"sample",CSV));
        for (int limit : List.of(2,12,1000,0,-1,1001)) {
            input.put("limit",limit);
            var reply = postJson(f.ns,f.workspace()+"/previews",input);
            if (limit < 1 || limit > 1000) assertEquals(422,reply.statusCode(),reply.body());
            else {
                assertEquals(200,reply.statusCode(),reply.body());
                var sample = json.readTree(reply.body()).path("sample");
                assertEquals(limit,sample.path("limit").asInt());
                assertEquals(Math.min(limit,12),sample.path("rows").size());
                assertEquals(limit<12,sample.path("limitReached").asBoolean());
            }
        }
        assertEquals(422,postJson(f.ns,f.workspace()+"/preview-events",input).statusCode());
        assertEquals(3,json.readTree(history(f.ns,"",200)).size());
        input.put("limit",8);
        input.put("resultLimit",2);
        var normal = postJson(f.ns,f.workspace()+"/previews",input);
        assertEquals(200,normal.statusCode(),normal.body());
        var sample = json.readTree(normal.body()).path("sample");
        assertEquals(8,sample.path("sources").get(0).path("rows").size());
        assertEquals(2,sample.path("rows").size());
        assertEquals(2,sample.path("origins").size());
        assertEquals(2,sample.path("limit").asInt());
        assertEquals(CSV.substring(0,CSV.indexOf("003,")),sample.path("prepared").asText());
        var events = postJson(f.ns,f.workspace()+"/preview-events",input);
        assertEquals(200,events.statusCode(),events.body());
        var event = events.body().lines().filter(line -> line.startsWith("data: ") && line.contains("\"preview\""))
                .findFirst().orElseThrow();
        assertEquals(sample,json.readTree(event.substring(6)).path("preview").path("sample"));
        input.put("limit",2);
        input.put("resultLimit",8);
        var restricted = json.readTree(postJson(f.ns,f.workspace()+"/previews",input).body()).path("sample");
        assertEquals(2,restricted.path("rows").size());
        assertTrue(restricted.path("sources").get(0).path("capped").asBoolean());
        for (int invalid : List.of(0,-1,1001)) {
            input.put("resultLimit",invalid);
            for (String route : List.of("/previews","/preview-events"))
                assertEquals(422,postJson(f.ns,f.workspace()+route,input).statusCode());
        }
        assertEquals(6,json.readTree(history(f.ns,"",200)).size());
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    @Test @Order(24) void sampleSmoke() throws Exception {
        var f = fixture("Sample session");
        String root = f.workspace();
        var input = new HashMap<String,Object>(Map.of("subject",f.subject,"revision",f.revision,"sample",CSV));
        var accepted = postJson(f.ns,root+"/samples",input);
        assertEquals(201,accepted.statusCode(),accepted.body());
        assertFalse(accepted.body().contains("sample-"));
        var set = accepted.headers().firstValue("Set-Cookie").orElseThrow();
        assertTrue(set.contains("HttpOnly") && set.contains("SameSite=Strict"),set);
        String cookie = set.split(";")[0];
        input.put("sample","id,name\nbad\n");
        assertEquals(422,request(f.ns,root+"/samples",input,"administrators",cookie).statusCode());
        input.remove("sample");
        input.put("sampleId",json.readTree(accepted.body()).path("id").asText());
        input.put("limit",2);
        assertEquals(404,postJson(f.ns,root+"/previews",input).statusCode());
        var second = postJson(f.ns,root+"/samples",Map.of("subject",f.subject,"revision",f.revision,"sample",LIVE));
        assertEquals(201,second.statusCode(),second.body());
        String foreign = second.headers().firstValue("Set-Cookie").orElseThrow().split(";")[0];
        assertEquals(404,request(f.ns,root+"/previews",input,"administrators",foreign).statusCode());
        var preview = request(f.ns,root+"/previews",input,"administrators",cookie);
        assertEquals(200,preview.statusCode(),preview.body());
        assertEquals(2,json.readTree(preview.body()).path("sample").path("rows").size());
        // Generated Java clients initialise optional maps even when using a whole-draft handle.
        input.put("sampleIds",Map.of());
        var stream = request(f.ns,root+"/preview-events",input,"administrators",cookie);
        assertEquals(200,stream.statusCode(),stream.body());
        assertTrue(stream.body().contains("sample-1") && stream.body().contains("\"limit\":2"),stream.body());
        input.put("limit",0);
        assertEquals(422,request(f.ns,root+"/preview-events",input,"administrators",cookie).statusCode());
        input.put("limit",2);
        input.put("sample",CSV);
        assertEquals(422,request(f.ns,root+"/previews",input,"administrators",cookie).statusCode());
        input.remove("sample");
        input.put("revision",f.revision+1);
        assertEquals(412,request(f.ns,root+"/previews",input,"administrators",cookie).statusCode());
        input.put("revision",f.revision);
        assertEquals(204,request(f.ns,root+"/samples",Method.DELETE,"administrators",cookie).statusCode());
        assertEquals(404,request(f.ns,root+"/previews",input,"administrators",cookie).statusCode());
        assertFalse(history(f.ns,"",200).contains("sample-"));
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    @Test @Order(26) void bindingSampleSmoke() throws Exception {
        var f = fixture("Binding samples");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var connections = new ConnectionResourceApi(api("administrators"));
        var reader = design.registerProvider(f.ns,oid,reader("Offline").connector("SQLITE")).getId();
        var recipe = textRecipe(reader);
        var left = recipe.getBindings().getFirst();
        var right = textRecipe(reader).getBindings().getFirst().alias("Labels");
        recipe.addBindingsItem(right);
        for (var binding : List.of(left,right)) {
            var name = binding.getAlias();
            var conn = connections.createConnection(f.ns,oid,connection(name,"SQLITE","READ","jdbc:sqlite:"+name+".db"));
            binding.getSource().setFormat("SQLITE");
            binding.setConnection(pin(conn.getId(),1,null).query(new org.openapitools.client.model.SourceQuery()
                    .statement("SELECT id, name FROM prices WHERE id > ?").addParametersItem(
                            new org.openapitools.client.model.Parameter().name("lower").type(LogicalType.INT32).value("1"))));
        }
        recipe.setStages(List.of(stage(StageKind.JOIN,"Pairs",
                "select a.id, a.name, b.name as label from SourceRows a join Labels b on a.id = b.id","SourceRows","Labels"),
                stage(StageKind.SQL,"Selected","select * from Pairs where id = ?","Pairs")
                    .addParametersItem(new org.openapitools.client.model.Parameter().name("code").type(LogicalType.STRING).value("2")),
                stage(StageKind.OUTPUT,"Report","select * from Selected","Selected")));
        var body = new DraftInput().baseVersion(0).design(new Design().name("Pairing").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        var draft = design.applyDraft(f.subject,f.ws,f.ns,oid,body,tag(f.revision));
        design.reviseProvider(reader,f.ns,oid,reader("Offline").connector("SQLITE").description("newer"),tag(1));
        var root = f.workspace();
        var input = new HashMap<String,Object>(Map.of("subject",f.subject,"revision",draft.getRevision()));
        var upload = new HashMap<>(input);
        upload.put("binding","SourceRows");
        upload.put("sample","id,name\n2,OriginalSample\n");
        var first = postJson(f.ns,root+"/samples",upload);
        assertEquals(201,first.statusCode(),first.body());
        var cookie = first.headers().firstValue("Set-Cookie").orElseThrow().split(";")[0];
        String original = json.readTree(first.body()).path("id").asText();
        var partial = new HashMap<>(input);
        partial.put("sampleIds",Map.of("SourceRows",original));
        partial.put("target","SourceRows");
        var onlyLeft = request(f.ns,root+"/preview-events",partial,"administrators",cookie);
        assertEquals(200,onlyLeft.statusCode(),onlyLeft.body());
        assertTrue(onlyLeft.body().contains("OriginalSample"),onlyLeft.body());
        partial.put("sample","id,name\n2,inline\n");
        assertEquals(422,request(f.ns,root+"/preview-events",partial,"administrators",cookie).statusCode());
        upload.put("binding","Labels");
        upload.put("sample","id,name\n2,StableLabel\n3,OtherLabel\n");
        String labels = acceptSample(f,upload,cookie);
        var source = Map.of("stage","SourceRows","name","lower","value","2");
        var stage = Map.of("stage","Selected","name","code","value","3");
        upload.put("binding","SourceRows");
        upload.put("parameters",List.of(source));
        upload.put("sample","id,name\n3,ReplacementSample\n");
        String changed = acceptSample(f,upload,cookie);
        upload.put("sample","wrong,name\n3,InvalidSample\n");
        assertEquals(422,request(f.ns,root+"/samples",upload,"administrators",cookie).statusCode());
        upload.put("sample","id,name\n3,InvalidSample\n");
        upload.put("parameters",List.of(Map.of("stage","SourceRows","name","lower","value","bad")));
        assertEquals(422,request(f.ns,root+"/samples",upload,"administrators",cookie).statusCode());
        for (var route : List.of("/previews","/preview-events")) {
            input.remove("parameters");
            input.put("sampleIds",Map.of("SourceRows",original,"Labels",labels));
            var saved = request(f.ns,root+route,input,"administrators",cookie);
            assertEquals(200,saved.statusCode(),saved.body());
            assertTrue(saved.body().contains("OriginalSample") && saved.body().contains("StableLabel"));
            input.put("parameters",List.of(stage,source));
            assertEquals(404,request(f.ns,root+route,input,"administrators",cookie).statusCode());
            input.put("sampleIds",Map.of("SourceRows",labels,"Labels",changed));
            assertEquals(404,request(f.ns,root+route,input,"administrators",cookie).statusCode());
            input.put("sampleIds",Map.of("SourceRows",changed,"Labels",labels));
            var filtered = request(f.ns,root+route,input,"administrators",cookie);
            assertEquals(200,filtered.statusCode(),filtered.body());
            assertTrue(filtered.body().contains("ReplacementSample") && filtered.body().contains("OtherLabel"),filtered.body());
        }
        upload.put("parameters",List.of(source));
        upload.put("sample","id,name\n3,UpdatedSample\n");
        String refreshed = acceptSample(f,upload,cookie);
        assertEquals(404,request(f.ns,root+"/previews",input,"administrators",cookie).statusCode());
        input.put("sampleIds",Map.of("SourceRows",refreshed,"Labels",labels));
        assertEquals(404,postJson(f.ns,root+"/previews",input).statusCode());
        var updated = request(f.ns,root+"/previews",input,"administrators",cookie);
        assertEquals(200,updated.statusCode(),updated.body());
        assertTrue(updated.body().contains("UpdatedSample") && updated.body().contains("OtherLabel"));
        assertEquals(draft,design.readDraft(f.subject,f.ws,f.ns,oid));
        assertEquals(2,design.loadVersion(reader,2,f.ns,oid).getVersion());
        assertFalse(history(f.ns,"",200).contains("ReplacementSample"));
        assertFalse(Files.readString(log).contains("ReplacementSample"));
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    private String acceptSample(Fixture f, Map<String,Object> upload, String cookie) throws Exception {
        var response = request(f.ns,f.workspace()+"/samples",upload,"administrators",cookie);
        assertEquals(201,response.statusCode(),response.body());
        assertEquals(cookie,response.headers().firstValue("Set-Cookie").orElseThrow().split(";")[0]);
        return json.readTree(response.body()).required("id").asText();
    }

    private void checkPackagedDriver(Fixture f, String format, ConnectionResourceApi connections) throws Exception {
        try (var socket = new java.net.ServerSocket(0, 8, java.net.InetAddress.getByName("127.0.0.1"))) {
            String url = format.equals("ORACLE") ? "jdbc:oracle:thin:@//127.0.0.1:" + socket.getLocalPort() + "/FREEPDB1"
                    : "jdbc:sqlserver://127.0.0.1:" + socket.getLocalPort() + ";databaseName=Ledger";
            Files.writeString(f.dir.resolve("databases.properties"),
                    "probe.url=" + url + "\nprobe.login=test:UNIFY_SECRET_TEST_JDBC");
            var settings = connection("Probe",format,"READ",url);
            settings.getEndpoint().credential("probe").connectTimeoutMs(1500).readTimeoutMs(1500);
            socket.setSoTimeout(8000);
            var seen = new java.util.concurrent.CompletableFuture<Integer>();
            Thread.startVirtualThread(() -> {
                try (var peer = socket.accept()) {
                    peer.setSoTimeout(3000);
                    seen.complete(peer.getInputStream().read());
                } catch (Exception failure) { seen.completeExceptionally(failure); }
            });
            var probe = connections.checkConnectionSettings(f.ns,UUID.fromString(org),settings,false,true);
            assertFalse(probe.getSuccessful());
            assertTrue(Set.of("UNREACHABLE","TIMED_OUT").contains(probe.getOutcome().getValue()),probe.getDetail());
            assertTrue(seen.get(9,TimeUnit.SECONDS) >= 0, format);
        }
    }

    @Test @Order(32) void remoteJdbcSmoke() throws Exception {
        var f = fixture("Remote databases");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var connections = new ConnectionResourceApi(api("administrators"));
        for (var format : List.of("ORACLE","SQLSERVER")) {
            String url = format.equals("ORACLE") ? "jdbc:oracle:thin:@tcps://oracle.example.org:2484/ledger"
                    : "jdbc:sqlserver://sql.example.org:1433;databaseName=Ledger";
            var settings = connection(format,format,"BOTH",url);
            rejected(422, () -> connections.createConnection(f.ns,oid,settings));
            settings.getEndpoint().credential("finance/ledger");
            assertTrue(connections.checkConnectionSettings(f.ns,oid,settings,false,false).getSuccessful());
            var denied = connections.checkConnectionSettings(f.ns,oid,settings,false,true);
            assertEquals("NOT_PERMITTED",denied.getOutcome().getValue());
            checkPackagedDriver(f,format,connections);
            var saved = connections.createConnection(f.ns,oid,settings);
            var reader = design.registerProvider(f.ns,oid,reader(format+" reader").connector(format)).getId();
            var recipe = textRecipe(reader);
            var source = recipe.getBindings().getFirst();
            source.getSource().setFormat(format);
            source.setConnection(pin(saved.getId(),1,null).query(new org.openapitools.client.model.SourceQuery()
                    .statement("SELECT id, name FROM Finance.Holdings WHERE id > ?")
                    .addParametersItem(new org.openapitools.client.model.Parameter().name("min").type(LogicalType.INT32).value("0"))));
            recipe.setOutput(new org.openapitools.client.model.Connector().format(format));
            recipe.setOutputConnection(pin(saved.getId(),1,"Finance.Report"));
            var subject = "new:"+UUID.randomUUID();
            var body = new DraftInput().baseVersion(0).design(new Design().name(format+" report").description("")
                    .readerId(reader).readerVersion(1).recipe(recipe));
            var draft = design.applyDraft(subject,f.ws,f.ns,oid,body,tag(0));
            var copy = design.saveDraft(subject,f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(draft.getRevision()));
            var pipeline = UUID.fromString(copy.getSubject().substring(9));
            var restored = design.loadVersion(pipeline,1,f.ns,oid).getRecipe();
            assertEquals(source.getConnection(),restored.getBindings().getFirst().getConnection());
            assertEquals(recipe.getOutputConnection(),restored.getOutputConnection());
            assertEquals(format,pipelineEntry(f,pipeline).required("pipeline").required("outputFormat").asText());
        }
    }

    @Test @Order(27) void sampleFormatSmoke() throws Exception {
        var f = fixture("Sample formats");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        for (String format : List.of("CSV","JSON","XML","HTTP_JSON","H2","SQLITE")) {
            var reader = design.registerProvider(f.ns,oid,reader("Offline "+format).connector(format)).getId();
            var recipe = textRecipe(reader);
            recipe.getBindings().getFirst().getSource().setFormat(format);
            String subject = "new:" + UUID.randomUUID();
            var body = new DraftInput().baseVersion(0).design(new Design().name("Example "+format).description("")
                    .readerId(reader).readerVersion(1).recipe(recipe));
            var draft = design.applyDraft(subject,f.ws,f.ns,oid,body,tag(0));
            var text = switch (format) {
                case "JSON","HTTP_JSON" -> "[{\"id\":\"001\",\"name\":\"North\"}]";
                case "XML" -> "<records><row><id>001</id><name>North</name></row></records>";
                default -> "id,name\n001,North\n";
            };
            var accepted = postJson(f.ns,f.workspace()+"/samples",Map.of("subject",subject,"revision",draft.getRevision(),
                    "binding","SourceRows","sample",text));
            assertEquals(201,accepted.statusCode(),format+" "+accepted.body());
            var cookie = accepted.headers().firstValue("Set-Cookie").orElseThrow().split(";")[0];
            String handle = json.readTree(accepted.body()).required("id").asText();
            var result = request(f.ns,f.workspace()+"/previews",Map.of("subject",subject,"revision",draft.getRevision(),
                    "sampleIds",Map.of("SourceRows",handle)),"administrators",cookie);
            assertEquals(200,result.statusCode(),format+" "+result.body());
            assertEquals(json.readTree("[[\"001\",\"North\"]]"),json.readTree(result.body()).path("sample").path("rows"),format);
        }
        try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList()); }
    }

    private HttpResponse<String> draftRequest(Fixture f, String method, long revision, Object body) throws Exception {
        var endpoint = "/api/v1/orgs/"+org+"/namespaces/"+f.ns+f.workspace()+"/drafts/"+f.subject;
        if (method.equals("POST")) endpoint += "/versions";
        var token = provider.jwt("unify",List.of("administrators"),120,provider.issuer);
        return client.send(HttpRequest.newBuilder(URI.create(base+endpoint)).timeout(Duration.ofSeconds(20))
                .header("Authorization","Bearer "+token).header("Content-Type","application/json")
                .header("If-Match",tag(revision)).method(method,HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)))
                .build(),HttpResponse.BodyHandlers.ofString());
    }

    private tools.jackson.databind.JsonNode pipelineEntry(Fixture f, UUID pipeline) throws Exception {
        var page = request(f.ns,"/definitions?kind=PIPELINE&limit=25",null,"administrators",null);
        assertEquals(200,page.statusCode(),page.body());
        for (var entry : json.readTree(page.body()).required("entries"))
            if (pipeline.toString().equals(entry.required("id").asText())) return entry;
        return fail("Pipeline missing from listing");
    }

    @Test @Order(31) void publishedViewSmoke() throws Exception {
        var f = fixture("View consumers");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        var producer = textRecipe(reader);
        String query = "select id, name from SourceRows where id = '001'";
        producer.setStages(List.of(stage(StageKind.SQL,"Selected",query,"SourceRows"),
                stage(StageKind.OUTPUT,"Report","select id, name from Selected","Selected")));
        var author = new DraftInput().baseVersion(0).design(new Design().name("View source").description("")
                .readerId(reader).readerVersion(1).recipe(producer));
        var applied = design.applyDraft(f.subject,f.ws,f.ns,oid,author,tag(f.revision));
        var saved = design.saveDraft(f.subject,f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(applied.getRevision()));
        UUID id = UUID.fromString(saved.getSubject().substring(9));
        var publication = new org.openapitools.client.model.ViewInput().name("Selection").pipelineId(id)
                .version(1).stage("Selected").baseVersion(0);
        var view = design.publishView(f.ns,oid,publication);
        var base = textRecipe(reader);
        var input = new HashMap<String,Object>(Map.of("recipe",base,"viewId",view.getId(),"version",1));
        var reply = request(f.ns,"/plans/bind-view",input,"smoke-editors",null);
        assertEquals(200,reply.statusCode(),reply.body());
        var bound = json.readValue(reply.body(),org.openapitools.client.model.Recipe.class);
        assertEquals(2,bound.getStages().size());
        assertEquals(view.getId(),bound.getStages().getFirst().getViewId());
        assertEquals(1,bound.getStages().getFirst().getViewVersion());
        assertEquals(List.of("Selected"),bound.getStages().getLast().getInputs());
        assertEquals(403,request(f.ns,"/plans/bind-view",input,"smoke-operators",null).statusCode());
        var wrong = textRecipe(design.registerProvider(f.ns,oid,reader("Different reader")).getId());
        input.put("recipe",wrong);
        assertEquals(422,postJson(f.ns,"/plans/bind-view",input).statusCode());
        input.put("recipe",base);
        input.put("version",2);
        assertEquals(404,postJson(f.ns,"/plans/bind-view",input).statusCode());
        String subject = "new:"+UUID.randomUUID();
        var consumer = new DraftInput().baseVersion(0).design(new Design().name("Saved consumer").description("")
                .readerId(reader).readerVersion(1).recipe(bound));
        var draft = design.applyDraft(subject,f.ws,f.ns,oid,consumer,tag(0));
        var copy = design.saveDraft(subject,f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(draft.getRevision()));
        UUID copyId = UUID.fromString(copy.getSubject().substring(9));
        var flow = pipelineEntry(f,copyId).required("pipeline");
        assertEquals("SourceRows",flow.required("inputs").get(0).asText());
        assertEquals(3,flow.required("stageCount").asInt());
        assertEquals("CSV",flow.required("outputFormat").asText());
        assertEquals("sqlite",flow.required("engine").asText());
        assertFalse(flow.hasNonNull("lastRun"));

        producer.getStages().getFirst().statement(query.replace("001","002"));
        var changed = design.applyDraft(saved.getSubject(),f.ws,f.ns,oid,author.baseVersion(1),tag(saved.getRevision()));
        design.saveDraft(saved.getSubject(),f.ws,f.ns,oid,new SaveInput().sample(CSV),tag(changed.getRevision()));
        var latest = design.publishView(f.ns,oid,publication.version(2).baseVersion(1));
        assertEquals(view.getId(),latest.getId());
        assertEquals(2,latest.getVersion());
        var jobs = new RunResourceApi(api("administrators"));
        var accepted = jobs.submitExecution(f.ns,oid,new ExecutionInput().pipelineId(copyId).version(1).submissionKey(UUID.randomUUID()));
        assertEquals("COMPLETED",terminal(jobs,accepted.getId(),f.ns,oid).getStatus());
        assertEquals("id,name\n001,server-1\n",Files.readString(f.dir.resolve(accepted.getId()+".csv")));
        var last = pipelineEntry(f,copyId).required("pipeline").required("lastRun");
        assertEquals(accepted.getId().toString(),last.required("id").asText());
        assertEquals("EXECUTION",last.required("mode").asText());
        assertEquals("COMPLETED",last.required("status").asText());
        assertEquals(1,last.required("pipelineVersion").asInt());
        assertFalse(last.has("actor"));
        input.put("recipe",bound);
        var upgrade = postJson(f.ns,"/plans/bind-view",input);
        assertEquals(200,upgrade.statusCode(),upgrade.body());
        var newer = json.readValue(upgrade.body(),org.openapitools.client.model.Recipe.class);
        assertEquals(2,newer.getStages().size());
        assertEquals(2,newer.getStages().getFirst().getViewVersion());
        assertEquals(1,design.loadVersion(copyId,1,f.ns,oid).getRecipe().getStages().getFirst().getViewVersion());
        var next = design.applyDraft(copy.getSubject(),f.ws,f.ns,oid,
                consumer.baseVersion(1).design(consumer.getDesign().recipe(newer)),tag(copy.getRevision()));
        var preview = jobs.previewCsv(f.ws,f.ns,oid,new PreviewInput().subject(copy.getSubject()).revision(next.getRevision()).sample(CSV));
        assertEquals("002",preview.getSample().getRows().getFirst().getFirst());
        var recent = pipelineEntry(f,copyId).required("pipeline").required("lastRun");
        assertEquals("PREVIEW",recent.required("mode").asText());
        assertEquals(preview.getId().toString(),recent.required("id").asText());
        assertFalse(pipelineEntry(f,id).required("pipeline").required("lastRun").equals(recent));

        var uiDraft = new DraftInput().baseVersion(0).design(new Design().name("Desktop consumer").description("")
                .readerId(reader).readerVersion(1).recipe(base));
        design.applyDraft("new:"+UUID.randomUUID(),f.ws,f.ns,oid,uiDraft,tag(0));
        new AdministrationResourceApi(api("administrators")).addGrant(oid,
                new GrantInput().group("view-authors").role(Role.PUBLISHER),f.ns);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"view-authors");
                visit(page,"Pipelines");
                var row = page.getByRole(AriaRole.ROW).filter(new Locator.FilterOptions().setHasText("Saved consumer")).first();
                row.getByText("SourceRows → 3 stages → CSV").waitFor();
                row.getByText("SQLite").waitFor();
                control(page,"Last run of Saved consumer").press("Enter");
                page.getByText(preview.getId().toString()).waitFor();
                page.keyboard().press("Escape");
                control(page,"Continue Desktop consumer").click();
                visit(page,"Catalogue");
                control(page,"Inspect Selection").click();
                control(page,"Inspect v1").click();
                control(page,"Use view v1").press("Enter");
                page.getByText("Bound Selection · v1.").waitFor();
                sample(page,CSV);
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                assertEquals(List.of("001|sample-1"),rows(page));
                visit(page,"Catalogue");
                control(page,"Inspect Selection").click();
                control(page,"Inspect v2").click();
                control(page,"Use view v2").click();
                page.getByText("Bound Selection · v2.").waitFor();
                control(page,"Preview pipeline").click();
                page.waitForFunction("() => document.querySelector('.sample tbody')?.textContent.includes('sample-2')");
                assertEquals(List.of("002|sample-2"),rows(page));
                visit(page,"Pipelines");
                control(page,"View View source").click();
                control(page,"Inspect v2").click();
                page.getByLabel("Publish Selected to").selectOption(view.getId().toString());
                var published = page.waitForResponse(response -> response.url().endsWith("/views"),
                        () -> control(page,"Publish Selection v3").click());
                assertEquals(200,published.status(),published.text());
                assertEquals(3,json.readTree(published.text()).required("version").asInt());
                assertEquals(query.replace("001","002"),design.loadVersion(view.getId(),3,f.ns,oid)
                        .getRecipe().getStages().getFirst().getStatement());
                page.getByText("Published Selection · v3").waitFor();
                page.keyboard().press("Escape");
                control(page,"Configure Saved consumer").press("Enter");
                page.getByLabel("Preview rows per input").waitFor();
                assertEquals(1,design.loadVersion(copyId,1,f.ns,oid).getRecipe().getStages().getFirst().getViewVersion());
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(38) void browserChecksEachSampleFormat() throws Exception {
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var admin = new AdministrationResourceApi(api("administrators"));
        var connections = new ConnectionResourceApi(api("administrators"));
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                for (String format : List.of("CSV","JSON","XML","HTTP_JSON","H2","SQLITE","ORACLE","SQLSERVER")) {
                    var f = fixture("Offline "+format);
                    String group = "format-"+format;
                    admin.addGrant(oid,new GrantInput().group(group).role(Role.EDITOR),f.ns);
                    var reader = design.registerProvider(f.ns,oid,reader("Records").connector(format)).getId();
                    var recipe = textRecipe(reader);
                    var binding = recipe.getBindings().getFirst();
                    binding.getSource().setFormat(format);
                    if (format.equals("ORACLE") || format.equals("SQLSERVER")) {
                        var url = format.equals("ORACLE") ? "jdbc:oracle:thin:@tcps://oracle.example.org:2484/ledger"
                                : "jdbc:sqlserver://sql.example.org:1433;databaseName=Ledger";
                        var settings = connection("Offline",format,"READ",url);
                        settings.getEndpoint().credential("finance/ledger");
                        var saved = connections.createConnection(f.ns,oid,settings);
                        binding.setConnection(pin(saved.getId(),1,"Finance.Holdings"));
                    }
                    design.applyDraft(f.subject,f.ws,f.ns,oid,new DraftInput().baseVersion(0).design(new Design()
                            .name("Offline records").description("").readerId(reader).readerVersion(1).recipe(recipe)),tag(f.revision));
                    design.reviseProvider(reader,f.ns,oid,reader("Records").connector(format).description("Revised"),tag(1));
                    var page = login(browser,group);
                    visit(page,"Pipelines");
                    control(page,"Continue Offline records").click();
                    page.getByText("Reader version 2 is available. This pipeline keeps v1.").waitFor();
                    tab(page,"Sample data").click();
                    control(page,"Use example sample").click();
                    var field = page.getByLabel(format+" sample");
                    String example = field.inputValue();
                    assertTrue(example.contains("North"),format);
                    control(page,"Preview pipeline").click();
                    awaitSampleRows(page,"North");
                    tab(page,"Sample data").click();
                    field.fill(example.replace("North","Pasted"));
                    control(page,"Preview pipeline").click();
                    awaitSampleRows(page,"Pasted");
                    tab(page,"Sample data").click();
                    var upload = page.getByLabel("Load sample file");
                    upload.setInputFiles(new com.microsoft.playwright.options.FilePayload("records.txt","text/plain",
                            example.replace("North","Uploaded").getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                    awaitSampleRows(page,"Uploaded");
                    tab(page,"Sample data").click();
                    upload.setInputFiles(new com.microsoft.playwright.options.FilePayload("invalid.txt","text/plain",
                            "invalid".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                    page.getByText("Reload failed. Showing the last accepted sample.").waitFor();
                    assertEquals(example.replace("North","Uploaded"),field.inputValue(),format);
                    assertFalse(history(f.ns,"",200).contains("Uploaded"),format);
                    try (var files = Files.list(f.dir)) { assertEquals(List.of(f.dir.resolve("input.csv")),files.toList(),format); }
                    page.close();
                }
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private static void awaitSampleRows(Page page, String value) {
        page.waitForFunction("value => document.querySelector('.sample tbody')?.textContent.includes(value)",value);
        assertEquals(List.of("001|"+value,"002|South"),rows(page));
    }

    @Test @Order(37) void encodedCsvSmoke() throws Exception {
        var f = fixture("Encoded files");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        var recipe = textRecipe(reader);
        recipe.getBindings().getFirst().getSource().setEncoding("ISO-8859-1");
        recipe.setOutput(new org.openapitools.client.model.Connector().format("CSV").encoding("UTF-16LE"));
        var data = "id,name\n001,José\n";
        var source = data.getBytes(java.nio.charset.StandardCharsets.ISO_8859_1);
        var expected = data.getBytes(java.nio.charset.StandardCharsets.UTF_16LE);
        Files.write(f.dir.resolve("input.csv"),source);
        var draft = design.applyDraft(f.subject,f.ws,f.ns,oid,new DraftInput().baseVersion(0).design(new Design()
                .name("Encoded ledger").description("").readerId(reader).readerVersion(1).recipe(recipe)),tag(f.revision));
        var jobs = new RunResourceApi(api("administrators"));
        var sample = jobs.previewCsv(f.ws,f.ns,oid,new PreviewInput().subject(f.subject).revision(draft.getRevision())
                .sample(data)).getSample();
        assertArrayEquals(expected, Base64.getDecoder().decode(sample.getPreparedBase64()));
        new AdministrationResourceApi(api("administrators")).addGrant(oid,
                new GrantInput().group("encoding-editors").role(Role.EDITOR),f.ns);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"encoding-editors");
                visit(page,"Pipelines");
                control(page,"Continue Encoded ledger").click();
                assertEquals("ISO-8859-1",page.getByLabel("CSV encoding for SourceRows").inputValue());
                tab(page,"Sample data").click();
                page.getByLabel("Load sample file").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "sample.csv","text/csv",source));
                page.getByText("Report · Preview").waitFor();
                var download = page.waitForDownload(() -> control(page,"Download preview CSV").click());
                assertArrayEquals(expected,Files.readAllBytes(download.path()));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
        var saved = design.saveDraft(f.subject,f.ws,f.ns,oid,new SaveInput().sample(data),tag(draft.getRevision()));
        var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
        var job = jobs.submitExecution(f.ns,oid,new ExecutionInput().pipelineId(pipeline).submissionKey(UUID.randomUUID()).version(1));
        assertEquals("COMMITTED",terminal(jobs,job.getId(),f.ns,oid).getDestination());
        assertArrayEquals(expected,Files.readAllBytes(f.dir.resolve(job.getId()+".csv")));
    }

    @Test @Order(35) void sensitiveJdbcSourceSmoke() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Private source queries")).getId();
        for (var role : List.of(Role.EDITOR,Role.OPERATOR))
            admin.addGrant(oid,new GrantInput().group("ledger-users").role(role),nid);
        var design = new DesignResourceApi(api("administrators"));
        design.registerProvider(nid,oid,reader("Entries").connector("SQLITE"));
        var connection = new ConnectionResourceApi(api("administrators")).createConnection(nid,oid,
                connection("Ledger","SQLITE","READ","jdbc:sqlite:ledger.db"));
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        var jobs = new RunResourceApi(api("administrators"));
        String marker = "private-" + UUID.randomUUID();
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"ledger-users");
                visit(page,"Catalogue");
                control(page,"Start pipeline from Entries").click();
                page.getByLabel("Pipeline name").fill("Ledger filter");
                control(page,"Back to Workbench").click();
                page.getByLabel("Connection for SourceRows").selectOption(connection.getId() + "/1");
                page.getByLabel("Source type for SourceRows").selectOption("query");
                page.getByLabel("SQL for SourceRows").fill("SELECT id, name FROM entries WHERE account = ?");
                control(page,"Add parameter").click();
                page.getByLabel("Name of parameter 1").fill("account");
                page.getByLabel("Value of parameter 1").fill(marker + "-previous");
                page.getByLabel("Sensitive parameter 1").check();
                assertEquals(0,page.getByLabel("Value of parameter 1").count());
                tab(page,"Sample data").click();
                page.getByLabel("SQLITE sample").fill("id,name\n0,Sample\n");
                control(page,"Preview pipeline").click();
                var field = page.getByLabel("SourceRows · account (STRING)");
                assertFreshInput(page,field,"Preview");
                field.fill(marker + "-preview");
                control(page,"Preview").press("Enter");
                page.getByText("Report · Preview").waitFor();
                assertEquals(0,page.getByText("Download preview CSV").count());
                saveVersion(page);
                assertFreshInput(page,field,"Save");
                field.fill(marker + "-save");
                var saved = page.waitForResponse(r -> r.url().endsWith("/versions") && r.request().method().equals("POST"),
                        () -> control(page,"Save").press("Enter"));
                assertEquals(200,saved.status());
                assertFalse(saved.text().contains(marker));
                UUID pipeline = UUID.fromString(json.readTree(saved.text()).required("subject").asText().substring("pipeline:".length()));
                var version = design.loadVersion(pipeline,1,nid,oid);
                var param = version.getRecipe().getBindings().getFirst().getConnection().getQuery().getParameters().getFirst();
                assertEquals(Boolean.TRUE,param.getSensitive());
                assertNull(param.getValue());
                assertFalse(json.writeValueAsString(version).contains(marker));
                assertFalse(json.writeValueAsString(design.exportBundle(pipeline,1,nid,oid)).contains(marker));
                assertFalse(Files.exists(dir.resolve("ledger.db")));
                // Only the live source can return either of these rows.
                try (var db = java.sql.DriverManager.getConnection("jdbc:sqlite:" + dir.resolve("ledger.db"));
                     var sql = db.createStatement()) {
                    sql.execute("create table entries(id integer, name text, account text)");
                    try (var insert = db.prepareStatement("insert into entries values(1,'North',?),(2,'South',?)")) {
                        insert.setString(1,marker + "-north");
                        insert.setString(2,marker + "-south");
                        insert.executeUpdate();
                    }
                }
                rejected(422, () -> jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline)
                        .version(1).submissionKey(UUID.randomUUID())));
                visit(page,"Pipelines");
                control(page,"Run saved version 1 of Ledger filter").click();
                assertFreshInput(page,field,"Run now");
                accessibleWhenZoomed(page);
                field.fill(marker + "-north");
                var run = page.waitForResponse(r -> r.url().endsWith("/executions"),
                        () -> control(page,"Run now").press("Enter"));
                assertEquals(202,run.status());
                assertFalse(run.text().contains(marker));
                var id = UUID.fromString(json.readTree(run.text()).required("id").asText());
                assertEquals("COMMITTED",terminal(jobs,id,nid,oid).getDestination());
                assertEquals("id,name\n1,North\n",Files.readString(dir.resolve(id+".csv")));
                control(page,"Run saved version 1 of Ledger filter").click();
                assertFreshInput(page,field,"Run now");
                control(page,"Cancel").click();
                visit(page,"Run history");
                page.locator(".runs tbody tr").filter(new Locator.FilterOptions().setHasText("Committed")).first()
                        .getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Inspect run")).click();
                control(page,"Repeat original run").click();
                assertFreshInput(page,field,"Submit repeat");
                field.fill(marker + "-south");
                var repeat = page.waitForResponse(r -> r.url().endsWith("/repeat"),
                        () -> control(page,"Submit repeat").press("Enter"));
                assertEquals(202,repeat.status());
                assertFalse(repeat.text().contains(marker));
                var again = UUID.fromString(json.readTree(repeat.text()).required("id").asText());
                assertEquals("COMMITTED",terminal(jobs,again,nid,oid).getDestination());
                assertEquals("id,name\n2,South\n",Files.readString(dir.resolve(again+".csv")));
                var history = request(nid,"/runs",null,"ledger-users",null);
                assertEquals(200,history.statusCode());
                assertTrue(history.body().contains(again.toString()));
                assertFalse(history.body().contains(marker));
                assertFalse(Files.readString(log).contains(marker));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(36) void browserReloadsSensitiveJdbcSamples() throws Exception {
        var f = fixture("Private input samples");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.registerProvider(f.ns,oid,reader("Offline ledger").connector("SQLITE")).getId();
        var ledger = new ConnectionResourceApi(api("administrators")).createConnection(f.ns,oid,
                connection("Local","SQLITE","READ","jdbc:sqlite:offline.db"));
        var recipe = textRecipe(reader);
        var source = recipe.getBindings().getFirst();
        source.getSource().setFormat("SQLITE");
        source.setConnection(pin(ledger.getId(),1,null).query(new org.openapitools.client.model.SourceQuery()
                .statement("SELECT id, name FROM entries WHERE account = ?").addParametersItem(
                        new org.openapitools.client.model.Parameter().name("account").type(LogicalType.STRING).sensitive(true))));
        var labels = design.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        recipe.addBindingsItem(textRecipe(labels).getBindings().getFirst().alias("Labels"));
        recipe.setStages(List.of(stage(StageKind.JOIN,"Pairs",
                "select a.id, a.name, b.name as label from SourceRows a join Labels b on a.id = b.id","SourceRows","Labels"),
                stage(StageKind.OUTPUT,"Report","select * from Pairs","Pairs")));
        design.applyDraft(f.subject,f.ws,f.ns,oid,new DraftInput().baseVersion(0).design(new Design()
                .name("Account lookup").description("").readerId(reader).readerVersion(1).recipe(recipe)),tag(f.revision));
        new AdministrationResourceApi(api("administrators")).addGrant(oid,
                new GrantInput().group("ledger-samples").role(Role.EDITOR),f.ns);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"ledger-samples");
                var handles = new java.util.concurrent.atomic.AtomicInteger();
                page.onRequest(request -> { if (request.method().equals("POST") && request.url().endsWith("/samples")) handles.incrementAndGet(); });
                visit(page,"Pipelines");
                control(page,"Continue Account lookup").click();
                tab(page,"Sample data").click();
                var combined = page.getByLabel("SQLITE sample");
                var field = page.getByLabel("SourceRows · account (STRING)");
                var marker = "private-" + UUID.randomUUID();
                control(page,"Use example for SourceRows").click();
                assertFreshInput(page,field,"Preview");
                field.fill(marker);
                control(page,"Preview").click();
                page.getByText("Loaded sample for SourceRows.").waitFor();
                assertFalse(json.readTree(combined.inputValue()).required("SourceRows").asText().isBlank());
                var upload = page.getByLabel("Load records for Labels");
                upload.setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "labels.csv","text/csv","id,name\n001,Label\n".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                assertFreshInput(page,field,"Preview");
                field.fill(marker);
                control(page,"Preview").click();
                page.getByText("Loaded sample for Labels.").waitFor();
                String accepted = combined.inputValue();
                assertEquals("id,name\n001,Label\n",json.readTree(accepted).required("Labels").asText());
                upload.setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "bad.csv","text/csv","wrong,fields\n1,2\n".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                assertFreshInput(page,field,"Preview");
                field.fill(marker);
                control(page,"Preview").click();
                alert(page,"Kept the previous sample for Labels").waitFor();
                assertEquals(accepted,combined.inputValue());
                control(page,"Preview pipeline").click();
                assertFreshInput(page,field,"Preview");
                field.fill(marker);
                control(page,"Preview").click();
                page.getByText("Report · Preview").waitFor();
                assertEquals(0,handles.get());
                assertFalse(Files.exists(f.dir.resolve("offline.db")));
                assertFalse(history(f.ns,"",200).contains(marker));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    private static void assertFreshInput(Page page, Locator field, String action) {
        assertEquals("password",field.getAttribute("type"));
        assertEquals("",field.inputValue());
        assertTrue(control(page,action).isDisabled());
    }

    @Test @Order(30) void sensitiveEditorSmoke() throws Exception {
        var f = fixture("Sensitive editor");
        var oid = UUID.fromString(org);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        var recipe = textRecipe(reader);
        recipe.setStages(List.of(stage(StageKind.SQL,"Chosen","select id from SourceRows where name = ?","SourceRows")
                        .addParametersItem(new org.openapitools.client.model.Parameter().name("entry")
                                .type(LogicalType.STRING).sensitive(true)),
                stage(StageKind.OUTPUT,"Report","select * from Chosen","Chosen")));
        var edited = new DraftInput().baseVersion(0).design(new Design().name("Private selection").description("")
                .readerId(reader).readerVersion(1).recipe(recipe));
        design.applyDraft(f.subject,f.ws,f.ns,oid,edited,tag(f.revision));
        new AdministrationResourceApi(api("administrators")).addGrant(oid,
                new GrantInput().group("private-editor").role(Role.EDITOR),f.ns);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"private-editor");
                visit(page,"Pipelines");
                control(page,"Continue Private selection").click();
                sample(page,CSV);
                control(page,"Preview pipeline").click();
                var field = page.getByLabel("Chosen · entry (STRING)");
                assertEquals("password",field.getAttribute("type"));
                field.fill("sample-2");
                control(page,"Preview").press("Enter");
                page.getByText("Report · Preview").waitFor();
                assertEquals(0,page.getByText("Download preview CSV").count());
                saveVersion(page);
                assertEquals("",field.inputValue());
                field.fill("sample-3");
                control(page,"Save").press("Enter");
                page.getByText("Saved version 1.").waitFor();
                assertFalse(history(f.ns,"",200).contains("sample-"));
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(29) void sensitiveParametersSmoke() throws Exception {
        var f = fixture("Private arguments");
        var oid = UUID.fromString(org);
        var admin = new DesignResourceApi(api("administrators"));
        var reader = admin.readDraft(f.subject,f.ws,f.ns,oid).getDesign().getReaderId();
        var jobs = new RunResourceApi(api("administrators"));
        var secret = "canary-"+UUID.randomUUID();
        var records = "id,name\n1,Other\n2,"+secret+"\n";
        Files.writeString(f.dir.resolve("input.csv"),records);
        var declaration = new HashMap<String,Object>(Map.of("name","needle","type","STRING","sensitive",true));
        var recipe = Map.of("engine","sqlite","bindings",textRecipe(reader).getBindings(),"stages",List.of(
                Map.of("kind","SQL","name","Matched","inputs",List.of("SourceRows"),"rejectInvalid",false,
                        "statement","select id from SourceRows where name = ?","parameters",List.of(declaration)),
                Map.of("kind","OUTPUT","name","Report","inputs",List.of("Matched"),"rejectInvalid",false,"statement","select id from Matched")));
        var draft = Map.of("baseVersion",0,"design",Map.of("name","Private filter","description","",
                "readerId",reader,"readerVersion",1,"recipe",recipe));
        var applied = draftRequest(f,"PUT",f.revision,draft);
        assertEquals(200,applied.statusCode(),applied.body());
        assertFalse(applied.body().contains("\"runtime\""));
        long revision = json.readTree(applied.body()).required("revision").asLong();
        declaration.put("value",secret);
        var unsafe = draftRequest(f,"PUT",revision,draft);
        assertTrue(Set.of(400,422).contains(unsafe.statusCode()));
        assertFalse(unsafe.body().contains(secret));
        var values = List.of(Map.of("stage","Matched","name","needle","value",secret));
        var preview = new HashMap<String,Object>(Map.of("subject",f.subject,"revision",revision,"sample",records));
        assertEquals(422,postJson(f.ns,f.workspace()+"/previews",preview).statusCode());
        preview.put("parameters",values);
        for (var route : List.of("/previews","/preview-events")) {
            var result = postJson(f.ns,f.workspace()+route,preview);
            assertEquals(200,result.statusCode());
            assertFalse(result.body().contains(secret));
            assertTrue(result.body().contains("\"Matched\":1"));
        }
        assertEquals(422,draftRequest(f,"POST",revision,Map.of("sample",records)).statusCode());
        var saved = draftRequest(f,"POST",revision,Map.of("sample",records,"parameters",values));
        assertEquals(200,saved.statusCode());
        assertFalse(saved.body().contains(secret));
        var pipeline = UUID.fromString(json.readTree(saved.body()).required("subject").asText().substring("pipeline:".length()));
        assertFalse(json.writeValueAsString(admin.loadVersion(pipeline,1,f.ns,oid)).contains(secret));
        assertFalse(json.writeValueAsString(admin.exportBundle(pipeline,1,f.ns,oid)).contains(secret));
        var input = new HashMap<String,Object>(Map.of("submissionKey",UUID.randomUUID(),"pipelineId",pipeline,"version",1));
        assertEquals(422,postJson(f.ns,"/executions",input).statusCode());
        input.put("parameters",values);
        var accepted = postJson(f.ns,"/executions",input);
        assertEquals(202,accepted.statusCode());
        assertFalse(accepted.body().contains(secret));
        var run = UUID.fromString(json.readTree(accepted.body()).required("id").asText());
        assertEquals("COMPLETED",terminal(jobs,run,f.ns,oid).getStatus());
        assertEquals("id\n2\n",Files.readString(f.dir.resolve(run+".csv")));
        var events = request(f.ns,"/runs/"+run+"/events",null,"administrators",null);
        assertEquals(200,events.statusCode());
        assertFalse(events.body().contains(secret));
        assertEquals(run.toString(),json.readTree(postJson(f.ns,"/executions",input).body()).required("id").asText());
        var changed = List.of(Map.of("stage","Matched","name","needle","value","Other"));
        input.put("parameters",changed);
        assertEquals(409,postJson(f.ns,"/executions",input).statusCode());
        var repeat = "/runs/"+run+"/repeat";
        assertEquals(422,postJson(f.ns,repeat,Map.of("submissionKey",UUID.randomUUID())).statusCode());
        var again = postJson(f.ns,repeat,Map.of("submissionKey",UUID.randomUUID(),"parameters",changed));
        var repeated = UUID.fromString(json.readTree(again.body()).required("id").asText());
        assertEquals("COMPLETED",terminal(jobs,repeated,f.ns,oid).getStatus());
        assertEquals("id\n1\n",Files.readString(f.dir.resolve(repeated+".csv")));

        new AdministrationResourceApi(api("administrators")).addGrant(oid,
                new GrantInput().group("private-operator").role(Role.OPERATOR),f.ns);
        try (var playwright = Playwright.create()) {
            var channel = System.getProperty("unify.browser",System.getProperty("os.name").startsWith("Windows") ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"private-operator");
                visit(page,"Pipelines");
                control(page,"Run saved version 1 of Private filter").click();
                var field = page.getByLabel("Matched · needle (STRING)");
                assertEquals("password",field.getAttribute("type"));
                assertEquals("",field.inputValue());
                assertTrue(control(page,"Run now").isDisabled());
                field.fill(secret);
                var response = page.waitForResponse(r -> r.url().endsWith("/executions") && r.status()==202,
                        () -> control(page,"Run now").press("Enter"));
                var submitted = UUID.fromString(json.readTree(response.text()).required("id").asText());
                assertEquals("COMPLETED",terminal(jobs,submitted,f.ns,oid).getStatus());
                assertEquals("id\n2\n",Files.readString(f.dir.resolve(submitted+".csv")));
                control(page,"Run saved version 1 of Private filter").click();
                assertEquals("",field.inputValue());
                control(page,"Cancel").click();
            }
        } finally { provider.browserGroups = List.of("administrators"); }

        // Hold the real worker at the claim boundary without relying on file size or scheduling.
        input.put("parameters",values);
        UUID lost;
        try (var db = postgres.createConnection(""); var sql = db.createStatement()) {
            sql.execute("""
                create function pause_claim() returns trigger language plpgsql as $$
                begin if old.status='QUEUED' and new.status='RUNNING' then return null; end if; return new; end $$;
                create trigger pause_claim before update on run_record for each row execute function pause_claim()
                """);
            try {
                input.put("submissionKey",UUID.randomUUID());
                var cancelled = UUID.fromString(json.readTree(postJson(f.ns,"/executions",input).body()).required("id").asText());
                assertEquals("CANCELLED",jobs.cancelRun(cancelled,f.ns,oid).getStatus());
                input.put("submissionKey",UUID.randomUUID());
                lost = UUID.fromString(json.readTree(postJson(f.ns,"/executions",input).body()).required("id").asText());
                assertEquals("QUEUED",jobs.getRun(lost,f.ns,oid).getStatus());
                try (var rows = sql.executeQuery("select to_jsonb(r)::text from run_record r")) {
                    while (rows.next()) assertFalse(rows.getString(1).contains(secret));
                }
                assertFalse(history(f.ns,"",200).contains(secret));
                assertFalse(Files.readString(log).contains(secret));
                shutdown();
                assertFalse(Files.readString(log).contains(secret));
                sql.executeUpdate("update run_record set lease_until=clock_timestamp()-interval '1 second' where id='"+lost+"'");
            } finally { sql.execute("drop trigger pause_claim on run_record; drop function pause_claim()"); }
        }
        launch();
        var failed = terminal(new RunResourceApi(api("administrators")),lost,f.ns,oid);
        assertEquals("FAILED",failed.getStatus());
        assertEquals("sensitive-parameters-unavailable",failed.getIssue());
        assertEquals("NOT_STARTED",failed.getDestination());
        assertFalse(Files.exists(f.dir.resolve(lost+".csv")));
        assertEquals(409,postJson(f.ns,"/executions",input).statusCode());
        assertFalse(history(f.ns,"",200).contains(secret));
        assertFalse(Files.readString(log).contains(secret));
    }

    @Test @Order(28) void sampleLifetimeSmoke() throws Exception {
        var oid = UUID.fromString(org);
        var f = fixture("Sample lifetime");
        String marker = "private-" + UUID.randomUUID();
        var draft = new DesignResourceApi(api("administrators")).readDraft(f.subject,f.ws,f.ns,oid);
        var body = Map.of("subject",f.subject,"revision",f.revision,"sample","id,name\n1,"+marker+"\n");
        for (boolean restart : List.of(true,false)) {
            var accepted = postJson(f.ns,f.workspace()+"/samples",body);
            assertEquals(201,accepted.statusCode(),accepted.body());
            var cookie = accepted.headers().firstValue("Set-Cookie").orElseThrow().split(";")[0];
            var input = Map.of("subject",f.subject,"revision",f.revision,"sampleId",json.readTree(accepted.body()).path("id").asText());
            var live = request(f.ns,f.workspace()+"/previews",input,"administrators",cookie);
            assertEquals(200,live.statusCode(),live.body());
            assertTrue(live.body().contains(marker));
            assertFalse(Files.readString(log).contains(marker));
            if (restart) {
                shutdown();
                assertFalse(Files.readString(log).contains(marker));
                launch("PT2S");
            } else Thread.sleep(2200);
            for (String path : List.of("/previews","/preview-events")) {
                var expired = request(f.ns,f.workspace()+path,input,"administrators",cookie);
                assertEquals(404,expired.statusCode(),expired.body());
                assertFalse(expired.body().contains(marker));
            }
            assertEquals(draft,new DesignResourceApi(api("administrators")).readDraft(f.subject,f.ws,f.ns,oid));
            assertFalse(history(f.ns,"",200).contains(marker));
            assertFalse(Files.readString(log).contains(marker));
        }
    }

    @Test @Order(25) void retentionSmoke() throws Exception {
        var f = fixture("Retention");
        var run = execute(f,UUID.randomUUID());
        var other = fixture("Separate retention");
        var input = Map.of("subject",other.subject,"revision",other.revision,"sample",CSV);
        assertEquals(200,postJson(other.ns,other.workspace()+"/previews",input).statusCode());
        var jobs = new RunResourceApi(api("smoke-operators"));
        var oid = UUID.fromString(org);
        var pipeline = run.getPipelineId();
        assertEquals(2,json.readTree(history(f.ns,"",200)).size());
        try (var db = postgres.createConnection("");
             var configure = db.prepareStatement("insert into run_retention(ns,mode,keep_count,max_age) values " +
                     "(?,'PREVIEW',null,interval '1 day'),(?,'EXECUTION',1,null)");
             var age = db.prepareStatement("update run_record set ended_at=now()-interval '2 days' where ns=? and mode='PREVIEW'");
             var purge = db.prepareStatement("select purge_expired_runs(?)")) {
            age.setObject(1,f.ns);
            assertEquals(1,age.executeUpdate());
            configure.setObject(1,f.ns);
            configure.setObject(2,f.ns);
            configure.executeUpdate();
            purge.setObject(1,f.ns);
            try (var result = purge.executeQuery()) {
                assertTrue(result.next());
                assertEquals(1,result.getInt(1));
            }
            assertEquals(run.getId().toString(),json.readTree(history(f.ns,"",200)).get(0).path("id").asText());
            var next = jobs.submitExecution(f.ns,oid,new ExecutionInput().pipelineId(pipeline).version(1).submissionKey(UUID.randomUUID()));
            assertEquals("COMMITTED",terminal(jobs,next.getId(),f.ns,oid).getDestination());
            var retained = json.readTree(history(f.ns,"",200));
            assertEquals(1,retained.size());
            assertEquals(next.getId().toString(),retained.get(0).path("id").asText());
            assertEquals(1,json.readTree(history(other.ns,"",200)).size());
            assertEquals(LIVE,Files.readString(f.dir.resolve(run.getId()+".csv")));
            try (var rows = db.prepareStatement("""
                    insert into run_record(id,org,ns,mode,actor,reader_id,reader_version,draft_revision,status,ended_at)
                    select gen_random_uuid(),org,ns,'PREVIEW',actor,reader_id,reader_version,1,'COMPLETED',now()-interval '3 days'
                    from run_record cross join generate_series(1,101) where id=?
                    """)) {
                // Simulate an existing backlog before a host enables retention.
                try (var policy = db.prepareStatement("delete from run_retention where ns=?")) {
                    policy.setObject(1,f.ns);
                    policy.executeUpdate();
                }
                rows.setObject(1,next.getId());
                assertEquals(101,rows.executeUpdate());
                configure.executeUpdate();
                for (int expected : List.of(100,1,0)) {
                    try (var result = purge.executeQuery()) {
                        assertTrue(result.next());
                        assertEquals(expected,result.getInt(1));
                    }
                }
            }
        }
    }

    @Test @Order(12) void stageFormsParametersAndRelationships() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Stage forms")).getId();
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid))
                .findFirst().orElseThrow().getWorkspace().getId();
        admin.addGrant(oid,new GrantInput().group("viewers").role(Role.VIEWER),nid);
        var design = new DesignResourceApi(api("administrators"));
        var trades = design.registerProvider(nid,oid,reader("Trades")).getId();
        var desks = design.registerProvider(nid,oid,reader("Desks")).getId();
        String tradeRows = "desk,traded\nA,2026-01-01\nB,2026-01-02\nB,2026-01-03\n", deskRows = "desk,name\nA,North\nB,South\n";
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        Files.writeString(dir.resolve("input.csv"),tradeRows);
        Files.writeString(dir.resolve("reader-" + desks + ".csv"),deskRows);
        for (var engine : List.of("sqlite","duckdb")) {
            var recipe = json.readValue("""
                    {"engine":"%s","bindings":[
                     {"alias":"Trades","providerId":"%s","version":1,"fields":[{"name":"desk","type":"STRING","nullable":false},{"name":"traded","type":"DATE","nullable":false}]},
                     {"alias":"Desks","providerId":"%s","version":1,"fields":[{"name":"desk","type":"STRING","nullable":false},{"name":"name","type":"STRING","nullable":true}]}],
                     "stages":[]}
                    """.formatted(engine,trades,desks),org.openapitools.client.model.Recipe.class);
            recipe.addStagesItem(stage(StageKind.SQL,"Recent","select * from Trades where traded >= ?","Trades").addParametersItem(
                    new org.openapitools.client.model.Parameter().name("since").type(LogicalType.DATE).value("2026-01-02")));
            recipe.addStagesItem(stage(StageKind.OUTPUT,"Report","select * from Recent","Recent"));
            var request = new org.openapitools.client.model.Composition().recipe(recipe).position(1).kind(StageKind.JOIN).inputs(List.of("Recent","Desks"));
            var start = design.composeStage(nid,oid,request);
            assertEquals(List.of("desk","traded","right_desk","name"),start.getForm().getFields().stream().map(f -> f.getName()).toList());
            start.getForm().getFields().get(3).name("office");
            start.getForm().getFields().remove(2);
            start.getForm().filter("price > 1");
            var refused = assertThrows(ApiException.class, () -> design.composeStage(nid,oid,request.form(start.getForm())));
            assertEquals(422,refused.getCode());
            assertTrue(refused.getResponseBody().contains("record filter"),refused.getResponseBody());
            start.getForm().filter(null);
            var written = design.composeStage(nid,oid,request.form(start.getForm()));
            recipe.getStages().add(1,stage(StageKind.JOIN,"Named",written.getStatement(),"Recent","Desks")
                    .relationship(Relationship.MANY_TO_ONE));
            recipe.getStages().getLast().inputs(List.of("Named")).statement("select * from Named order by traded");
            var location = new org.openapitools.client.model.Location().recipe(recipe).position(1);
            var outline = design.outlineStage(nid,oid,location);
            assertEquals(written.getForm(),outline.getForm());
            assertEquals(List.of("Trades","Desks","Recent"),outline.getDatasets().stream().map(d -> d.getAlias()).toList());
            assertEquals(List.of("desk","traded","office"),outline.getResult().stream().map(f -> f.getName()).toList());
            var sqlOutline = design.outlineStage(nid,oid,location.position(0));
            assertNull(sqlOutline.getForm());
            recipe.getBindings().getFirst().displayName("Trade dates");
            recipe.getStages().getFirst().expectedSchema(sqlOutline.getResult()).displayName("Recent trades");
            rejected(403, () -> new DesignResourceApi(api("viewers")).outlineStage(nid,oid,location));

            String subject = "new:" + UUID.randomUUID();
            var body = new DraftInput().baseVersion(0).design(new Design().name("Recent " + engine).description("")
                    .readerId(trades).readerVersion(1).recipe(recipe));
            var draft = design.applyDraft(subject,ws,nid,oid,body,tag(0));
            var repeated = assertThrows(ApiException.class, () -> design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(json.writeValueAsString(
                    Map.of("Trades",tradeRows,"Desks",deskRows + "B,West\n"))),tag(draft.getRevision())));
            assertEquals(422,repeated.getCode());
            assertTrue(repeated.getResponseBody().contains("A key repeats in Desks, where Named expects it once. Source records: Desks 2, 3."),repeated.getResponseBody());
            var saved = design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(json.writeValueAsString(
                    Map.of("Trades",tradeRows,"Desks",deskRows))),tag(draft.getRevision()));
            var pipeline = UUID.fromString(saved.getSubject().substring("pipeline:".length()));
            var jobs = new RunResourceApi(api("administrators"));
            var run = jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline).submissionKey(UUID.randomUUID()).version(1)).getId();
            var done = terminal(jobs,run,nid,oid);
            assertEquals("COMMITTED",done.getDestination(),done.getIssue());
            assertEquals("desk,traded,office\nB,2026-01-02,South\nB,2026-01-03,South\n",Files.readString(dir.resolve(run + ".csv")));
            var detail = request(nid,"/runs/"+run,null,"administrators",null);
            var metrics = json.readTree(detail.body());
            assertEquals(2,metrics.path("stageRows").path("Named").asInt(),detail.body());
            var counts = metrics.path("joins").get(0);
            assertEquals("Named",counts.path("stage").asText());
            assertEquals(2,counts.path("leftRecords").asInt());
            assertEquals(1,counts.path("rightUnmatched").asInt());
            assertFalse(detail.body().contains("South"));
            var since = new org.openapitools.client.model.RunParameter().stage("Recent").name("since").value("bad-date");
            var override = new ExecutionInput().pipelineId(pipeline).submissionKey(UUID.randomUUID()).version(1).addParametersItem(since);
            rejected(422, () -> jobs.submitExecution(nid,oid,override));
            since.value("2026-01-03");
            var filtered = terminal(jobs,jobs.submitExecution(nid,oid,override).getId(),nid,oid);
            assertEquals("COMMITTED",filtered.getDestination(),filtered.getIssue());
            assertEquals("desk,traded,office\nB,2026-01-03,South\n",Files.readString(dir.resolve(filtered.getId() + ".csv")));
            Files.writeString(dir.resolve("reader-" + desks + ".csv"),deskRows + "B,West\n");
            var stopped = terminal(jobs,jobs.submitExecution(nid,oid,new ExecutionInput().pipelineId(pipeline)
                    .submissionKey(UUID.randomUUID()).version(1)).getId(),nid,oid);
            assertEquals("relationship-Named-failed",stopped.getIssue());
            assertEquals("NOT_STARTED",stopped.getDestination());
            Files.writeString(dir.resolve("reader-" + desks + ".csv"),deskRows);

            var other = admin.createStructure(oid,structure(Kind.NAMESPACE,"Stage forms " + engine)).getId();
            var ids = design.importBundle(other,oid,new org.openapitools.client.model.Request().names(Map.of())
                    .bundle(design.exportBundle(pipeline,1,nid,oid))).getImported();
            var copy = design.loadVersion(ids.get(pipeline.toString()),1,other,oid).getRecipe().getStages();
            assertEquals(recipe.getStages().getFirst().getParameters(),copy.getFirst().getParameters());
            assertEquals(sqlOutline.getResult(),copy.getFirst().getExpectedSchema());
            assertEquals("Recent trades",copy.getFirst().getDisplayName());
            assertEquals(recipe.getStages().get(1).getRelationship(),copy.get(1).getRelationship());
        }
    }

    private static void visit(Page page, String name) {
        page.locator(".sidebar").getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName(name).setExact(true)).click();
        page.locator(".navItem[aria-current=page]").filter(new Locator.FilterOptions().setHasText(name)).waitFor();
    }

    private static Locator tab(Page page, String name) {
        return page.getByRole(AriaRole.TAB,new Page.GetByRoleOptions().setName(name));
    }

    private static void sample(Page page, String records) {
        tab(page,"Sample data").click();
        page.getByLabel("CSV sample").fill(records);
    }

    /** The values of each previewed row, without its number. */
    @SuppressWarnings("unchecked")
    private static List<String> rows(Page page) {
        return (List<String>)page.locator(".sample tbody tr").evaluateAll("rows => rows.map(r => [...r.cells].slice(1).map(c => c.textContent).join('|'))");
    }

    private static void saveVersion(Page page) {
        control(page,"Save version").click();
        control(page,"Save this version").click();
    }

    private static void settings(Page page, java.util.function.Consumer<Page> steps) {
        control(page,"Configure pipeline").click();
        steps.accept(page);
        control(page,"Back to Workbench").click();
        // The router can show this page a moment longer, and it has an Apply button of its own.
        control(page,"Back to Workbench").waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
    }

    private static String description(Page page) {
        var value = new String[1];
        settings(page,p -> value[0] = p.getByLabel("Description").inputValue());
        return value[0];
    }

    /** The file named in the details of the newest committed run. */
    private static String committedFile(Page page) {
        visit(page,"Run history");
        page.locator(".runs tbody tr").filter(new Locator.FilterOptions().setHasText("Committed")).first()
                .getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Inspect run")).click();
        var file = page.locator("dialog[open] dt:text-is('Output') + dd").innerText().strip();
        page.keyboard().press("Escape");
        return file;
    }

    private void accessible(Page page) {
        if (!(Boolean)page.evaluate("() => 'axe' in window"))
            page.addScriptTag(new Page.AddScriptTagOptions().setPath(ui.resolve("node_modules/axe-core/axe.min.js")));
        // A button that is fading between states has no settled colour to measure.
        page.evaluate("() => document.getAnimations().filter(a => a.effect.getComputedTiming().endTime !== Infinity).forEach(a => a.finish())");
        assertEquals(List.of(),page.evaluate("async () => (await axe.run()).violations.map(v => [v.id, v.nodes.map(n => [n.html, n.failureSummary])])"),page.url());
    }

    private void accessibleWhenZoomed(Page page) {
        page.evaluate("() => document.documentElement.style.zoom = '200%'");
        assertTrue((Boolean)page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"),page.url());
        accessible(page);
        page.evaluate("() => document.documentElement.style.zoom = ''");
    }

    private static Locator control(Page page, String name) {
        return page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName(name).setExact(true));
    }

    private static Locator alert(Page page, String text) {
        return page.locator("[role=alert]").filter(new Locator.FilterOptions().setHasText(text));
    }

    private static void insert(Page page, String kind, String name) {
        control(page,"Add stage").click();
        page.locator("dialog[open] .stageTypes button").filter(new Locator.FilterOptions().setHasText(kind)).click();
        page.locator(".flow button[aria-pressed=true]").filter(new Locator.FilterOptions().setHasText(name)).waitFor();
        page.getByText("Reading stage…").waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
    }

    @Test @Order(13) void browserBuildsStagesFromForms() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Guided stages")).getId();
        for (var role : List.of(Role.PUBLISHER,Role.OPERATOR)) admin.addGrant(oid,new GrantInput().group("builders").role(role),nid);
        var design = new DesignResourceApi(api("administrators"));
        design.registerProvider(nid,oid,reader("Trades"));
        var desks = design.registerProvider(nid,oid,reader("Desks")).getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        String trades = "id,name\n1, north \n2,\n3,south\n", offices = "id,name\n1,Leeds\n2,Rome\n";
        Files.writeString(dir.resolve("input.csv"),trades);
        Files.writeString(dir.resolve("reader-" + desks + ".csv"),offices);
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"builders");
                var flow = page.locator(".flow button");
                var pressed = page.locator(".flow button[aria-pressed=true]");
                visit(page,"Catalogue");
                control(page,"Start pipeline from Trades").click();
                control(page,"Back to Workbench").click();
                control(page,"Use typed stages").click();
                flow.last().click();
                alert(page,"Enter a pipeline name first. Your edits are kept.").waitFor();
                assertTrue(pressed.innerText().contains("SourceRows"));
                settings(page,p -> p.getByLabel("Pipeline name").fill("Desk report"));
                control(page,"Bind Desks").click();
                page.getByText("Added Desks as Source2.",new Page.GetByTextOptions().setExact(false)).waitFor();
                sample(page,json.writeValueAsString(Map.of("SourceRows",trades,"Source2",offices)));

                // Each kind is added after the selection. The previous stage's edits are applied on the way.
                flow.first().press("Enter");
                page.getByText("Draft saved in this workspace.").waitFor();
                insert(page,"Transform","Step1");
                tab(page,"Rules").click();
                page.getByLabel("Pass every field through").uncheck();
                for (var rule : List.of("Trim spaces","Empty text to null","Replace null with"))
                    page.getByLabel("Add rule to field 2").selectOption(new com.microsoft.playwright.options.SelectOption().setLabel(rule));
                page.getByLabel("Replacement 3 for field 2").fill("none");
                page.getByText("Typed parameters",new Page.GetByTextOptions().setExact(false)).waitFor(
                        new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.DETACHED));
                insert(page,"Validation","Step2");
                tab(page,"Rules").click();
                control(page,"Add rule").click();
                page.getByLabel("Field for rule 1").selectOption("name");
                page.getByLabel("Check for rule 1").selectOption("MAX_LENGTH");
                page.getByLabel("Value for rule 1").fill("many");
                control(page,"Preview stage").click();
                alert(page,"Enter a length").waitFor();
                flow.last().click();
                alert(page,"Enter a length").waitFor();
                assertTrue(pressed.innerText().contains("Step2"));
                assertEquals("many",page.getByLabel("Value for rule 1").inputValue());
                page.getByLabel("Value for rule 1").fill("5");
                page.keyboard().press("Control+Enter");
                page.getByText("Step2 · Preview").waitFor();
                assertEquals(List.of("1|north","2|none","3|south"),rows(page));

                insert(page,"Join","Step3");
                page.getByLabel("Right input").selectOption("Source2");
                tab(page,"Match keys and fields").click();
                page.getByText("Every field from both inputs.",new Page.GetByTextOptions().setExact(false)).waitFor();
                control(page,"Apply to draft").click();
                page.getByLabel("Name of field 4").waitFor();
                assertEquals("right_name",page.getByLabel("Name of field 4").inputValue());
                page.getByLabel("Name of field 4").fill("office");
                page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Remove field 3")).click();
                tab(page,"Match keys and fields").press("ArrowLeft");
                assertEquals("Inputs and settings",page.evaluate("() => document.activeElement.textContent"));
                page.getByLabel("Records to keep").selectOption("LEFT");
                page.getByLabel("Expected relationship").selectOption("MANY_TO_ONE");
                accessibleWhenZoomed(page);
                control(page,"Preview stage").click();
                page.getByText("Step3 · Preview").waitFor();
                assertEquals(List.of("1|north|Leeds","2|none|Rome","3|south|NULL"),rows(page).stream().sorted().toList());

                // SQL reports its problem without a preview. The parameter resolves it.
                insert(page,"SQL query","Step4");
                assertTrue((Boolean)pressed.evaluate("b => b.getBoundingClientRect().right <= b.parentElement.getBoundingClientRect().right"));
                page.getByLabel("Stage SQL").fill("select * from Step3 where id < ? order by id");
                page.getByText("Step4: Add a typed parameter",new Page.GetByTextOptions().setExact(false)).waitFor();
                tab(page,"Parameters").click();
                control(page,"Add parameter").click();
                page.getByLabel("Value of parameter 1").fill("3");
                page.getByText("Expected result fields (3)").waitFor();
                assertTrue(page.getByText("Step4: Add a typed parameter",new Page.GetByTextOptions().setExact(false)).count() == 0);
                flow.last().click();
                page.waitForFunction("() => document.querySelector('.flow button[aria-pressed=true]').textContent.includes('Report')");
                page.getByLabel("Sort by").fill("office desc");
                tab(page,"Field mapping").click();
                page.getByLabel("Pass every field through").check();
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                assertEquals(List.of("2|none|Rome","1|north|Leeds"),rows(page));

                // Renaming shows both statements. Removal asks first and reconnects the consumer.
                flow.filter(new Locator.FilterOptions().setHasText("Step3")).click();
                page.waitForFunction("() => document.querySelector('.flow button[aria-pressed=true]').textContent.includes('Step3')");
                page.getByLabel("Result alias").fill("Located");
                control(page,"Review rename").click();
                page.getByText("Rename Step3 to Located").waitFor();
                assertEquals(2,page.locator(".proposal pre").count());
                assertTrue(page.locator(".proposal pre").last().innerText().contains("Located"));
                control(page,"Accept rename").click();
                flow.filter(new Locator.FilterOptions().setHasText("Step4")).click();
                assertEquals("true",tab(page,"Parameters").getAttribute("aria-selected"));
                tab(page,"SQL").click();
                page.getByLabel("Stage SQL").waitFor();
                assertTrue(page.getByLabel("Stage SQL").inputValue().contains("Located"));
                page.onceDialog(Dialog::dismiss);
                control(page,"Remove stage").click();
                assertEquals(7,flow.count());
                page.onceDialog(Dialog::accept);
                control(page,"Remove stage").click();
                page.waitForFunction("() => document.querySelectorAll('.flow button').length === 6");

                // A revised reader changes nothing until the author chooses it.
                control(page,"Bind Desks").waitFor();
                visit(page,"Catalogue");
                control(page,"Inspect Desks").click();
                control(page,"Revise reader").click();
                page.locator(".editorPage").getByText("Desks · v1").first().waitFor();
                assertTrue(page.getByLabel("Reader name").isDisabled());
                page.getByLabel("Reader description").fill("Second source");
                control(page,"Save reader version").click();
                page.getByText("Saved Desks · v2.",new Page.GetByTextOptions().setExact(false)).waitFor();
                visit(page,"Workbench");
                flow.nth(1).click();
                page.getByText("Reader version 2 is available. This pipeline keeps v1.").waitFor();
                assertTrue(flow.nth(1).innerText().contains("v1"));
                control(page,"Use reader v2").press("Enter");
                page.waitForFunction("() => document.querySelectorAll('.flow button')[1].textContent.includes('v2')");
                visit(page,"Catalogue");
                control(page,"New reader").click();
                page.getByLabel("New reader name").fill("DESKS");
                control(page,"Create reader").click();
                alert(page,"").first().waitFor();
                assertEquals("DESKS",page.getByLabel("New reader name").inputValue());
                control(page,"Back to Catalogue").click();
                assertEquals(0,page.getByText("Reload draft").count());

                // Replacing the pipeline asks while edits are pending.
                control(page,"Start pipeline from Trades").click();
                var question = page.getByRole(AriaRole.DIALOG,new Page.GetByRoleOptions().setName("Save your edits to Desk report?"));
                question.waitFor();
                page.keyboard().press("Escape");
                question.waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
                visit(page,"Workbench");
                assertEquals("Desk report",page.locator("main h1:visible").innerText());
                visit(page,"Catalogue");
                control(page,"Start pipeline from Trades").press("Enter");
                control(page,"Save draft and continue").click();
                page.waitForFunction("() => document.querySelector('.editorPage input[required]')?.value === ''");
                visit(page,"Catalogue");
                control(page,"Start pipeline from Desks").click();
                page.getByText("Using Desks · version 2").waitFor();
                assertFalse(question.isVisible());
                page.getByLabel("Pipeline name").fill("Abandoned");
                visit(page,"Pipelines");
                control(page,"Continue Desk report").click();
                control(page,"Discard edits").click();
                page.waitForFunction("() => [...document.querySelectorAll('main h1')].some(h => h.checkVisibility() && h.textContent === 'Desk report')");
                assertEquals("Source · v2",flow.nth(1).locator("small").innerText().strip());

                page.getByLabel("Execution engine",new Page.GetByLabelOptions().setExact(true)).selectOption("duckdb");
                sample(page,json.writeValueAsString(Map.of("SourceRows",trades,"Source2",offices)));
                saveVersion(page);
                page.getByText("Saved version 1.").waitFor();
                settings(page,p -> p.getByLabel("Description").fill("Kept by the run"));
                control(page,"Run saved version").click();
                page.getByText("accepted. See run history for progress.",new Page.GetByTextOptions().setExact(false)).waitFor();
                assertEquals("Kept by the run",description(page));
                assertTrue(control(page,"Apply to draft").isDisabled());
                var file = committedFile(page);
                assertEquals("id,name,office\n2,none,Rome\n1,north,Leeds\n3,south,\\N\n",Files.readString(dir.resolve(file)));
                page.close();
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
                accessibleWhenZoomed(page);
                page.keyboard().press("Tab");
                assertTrue((Boolean) button.evaluate("b => b === document.activeElement"));
                page.keyboard().press("Enter");
                page.getByText("Alex").waitFor();
                assertEquals(base + "/ui/#/workbench", page.url());
                visit(page,"Organisation structure");
                page.getByText("Permissions and scope IDs").waitFor();
                assertTrue(page.getByText("DISCOVER").isVisible());
                assertTrue(page.getByText(ns).isVisible());
                assertTrue((Boolean) page.evaluate("() => !localStorage.length && !sessionStorage.length"));
                accessibleWhenZoomed(page);
                page.setViewportSize(1100,900);
                page.keyboard().press("Control+k");
                page.getByLabel("Search datasets, definitions or pages").waitFor();
                accessible(page);
                page.keyboard().press("Escape");
                control(page,"List grants").click();
                page.getByText("No direct grants in this namespace.").waitFor();
                visit(page,"Catalogue");
                control(page,"New reader").click();
                page.getByLabel("New reader name").fill("Market prices");
                control(page,"Create reader").click();
                control(page,"Start pipeline from Market prices").waitFor();
                control(page,"Inspect Market prices").click();
                control(page,"Validate format").click();
                page.getByText("Valid pinned reader format").waitFor();
                accessible(page);
                var exported = page.waitForDownload(() -> control(page,"Export bundle").click());
                page.keyboard().press("Escape");
                visit(page,"Pipelines");
                control(page,"Import bundle").click();
                page.getByLabel("Bundle file").setInputFiles(exported.path());
                page.getByLabel("New name for Market prices").waitFor();
                assertEquals(0,page.getByText("Import 1 versions").count());
                control(page,"Close import").click();
                visit(page,"Organisation structure");
                control(page,"New workspace").click();
                page.getByLabel("New workspace name").fill("Alternative");
                control(page,"Create workspace").click();
                var scope = page.locator(".scopeSwitch");
                control(page,"Open Alternative in default").waitFor();
                scope.click();
                page.locator(".scopeMenu").getByLabel("Design workspace").selectOption(new com.microsoft.playwright.options.SelectOption().setLabel("Alternative"));
                page.waitForFunction("() => document.querySelector('.scopeSwitch').textContent.includes('Alternative')");
                assertFalse(page.locator(".scopeMenu").isVisible());
                assertTrue((Boolean)scope.evaluate("b => b === document.activeElement"));
                visit(page,"Workbench");
                page.getByText("Start or open a pipeline").waitFor();
                control(page,"Sign out").click();
                var admin = new AdministrationResourceApi(api("administrators"));
                var oid = UUID.fromString(org);
                var nid = UUID.fromString(ns);
                admin.addGrant(oid, new GrantInput().group("editors").role(Role.EDITOR), nid);
                admin.addGrant(oid, new GrantInput().group("operators").role(Role.OPERATOR), nid);
                provider.browserGroups = List.of("editors");
                control(page,"Sign in").click();
                page.getByText("Alex").waitFor();
                page.evaluate("() => document.documentElement.style.zoom = '200%'");
                visit(page,"Catalogue");
                control(page,"Start pipeline from Market prices").click();
                page.getByLabel("Pipeline name").fill("Report");
                control(page,"Back to Workbench").click();
                control(page,"Holdings lesson").click();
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
                accessible(page);
                var lesson = page.waitForDownload(() -> page.getByText("Download preview JSON").click());
                var accounts = json.readTree(Files.readString(lesson.path()));
                assertEquals(12,accounts.size());
                assertEquals(18.0,accounts.get(1).get("usd").asDouble());
                page.getByLabel("Reopen lesson JSON").setInputFiles(lesson.path());
                page.getByText("Lesson complete · 12 records matched.").waitFor();
                page.keyboard().press("Escape");
                page.getByText("Exit lesson").waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.HIDDEN));
                assertEquals("Report",page.locator("main h1:visible").innerText());
                control(page,"Use typed stages").click();
                control(page,"Configure pipeline").click();
                assertEquals("Report",page.getByLabel("Pipeline name").inputValue());
                page.getByLabel("Description").fill("From browser");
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
                accessible(page);
                control(page,"Back to Workbench").click();
                var stages = page.locator(".flow button");
                assertEquals(25,stages.count());
                stages.nth(23).press("Enter");
                page.locator(".settingsButton").click();
                control(page,"Move earlier").click();
                page.waitForFunction("() => document.querySelectorAll('.flow button')[22].textContent.includes('Query23')");
                assertTrue((Boolean)page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"));
                stages.first().press("Enter");
                // Switching away from an edited stage applies the draft asynchronously.
                page.locator(".flow button:first-child[aria-pressed=true]").waitFor();
                settings(page,p -> {
                    p.getByText("Advanced definition").click();
                    definition.fill(original);
                });
                assertEquals(2,stages.count());
                page.getByLabel("Execution engine",new Page.GetByLabelOptions().setExact(true)).selectOption("duckdb");
                insert(page,"SQL query","Step1");
                page.getByLabel("Result alias").fill("Normalized");
                var renameResponse = page.waitForResponse(r -> r.url().endsWith("/plans/rename-result"),
                        () -> control(page,"Review rename").click());
                assertEquals(200,renameResponse.status(),renameResponse.text());
                control(page,"Accept rename").click();
                page.locator(".flow button").filter(new Locator.FilterOptions().setHasText("Normalized")).waitFor();
                control(page,"Expand editor").click();
                assertFalse(page.locator(".browser").isVisible());
                control(page,"Restore layout").click();
                assertTrue(page.locator(".browser").isVisible());
                var checked = page.waitForResponse(r -> r.url().endsWith("/plans/check"),
                        () -> control(page,"Check plan").click());
                assertEquals(200, checked.status(), checked.text());
                assertEquals("SORT", json.readTree(checked.text()).get("shape").asString());
                page.getByText("Plan checked · SORT").waitFor();
                control(page,"Apply to draft").click();
                page.getByText("Draft saved in this workspace.").waitFor();
                sample(page,CSV);
                page.keyboard().press("Control+Enter");
                page.getByText("Normalized · Preview").waitFor();
                page.locator(".sample th button").first().click();
                page.locator(".sample th button").first().click();
                assertTrue(rows(page).getFirst().startsWith("012|"));
                page.locator(".sample tbody button").first().click();
                page.getByText("Source record 12").waitFor();
                control(page,"Done").click();
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                page.getByText("12 rows · End of sample").waitFor();
                assertTrue(page.getByText("12 rows · End of sample").innerText().contains("DuckDB"));
                assertEquals(12, page.locator(".sample tbody tr").count());
                assertTrue(rows(page).getFirst().startsWith("001|"));
                accessible(page);
                tab(page,"Sample data").click();
                page.getByLabel("Load sample file").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "invalid.csv","text/csv","id,name\n1".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                page.getByText("Reload failed. Showing the last accepted sample.").waitFor();
                assertEquals(CSV,page.getByLabel("CSV sample").inputValue());
                var download = page.waitForDownload(() -> control(page,"Download preview CSV").click());
                assertEquals(CSV, Files.readString(download.path()));
                control(page,"Configure pipeline").press("Enter");
                var sourceLimit = page.getByLabel("Preview rows per input");
                var resultLimit = page.getByLabel("Final preview rows");
                assertEquals("100",sourceLimit.inputValue());
                sourceLimit.fill("0");
                control(page,"Apply to draft").click();
                assertTrue((Boolean) sourceLimit.evaluate("e => !e.validity.valid && document.activeElement === e"));
                sourceLimit.fill("2");
                sourceLimit.press("Tab");
                assertTrue((Boolean) resultLimit.evaluate("e => document.activeElement === e"));
                resultLimit.fill("1001");
                assertFalse((Boolean) resultLimit.evaluate("e => e.validity.valid"));
                resultLimit.fill("2");
                accessibleWhenZoomed(page);
                control(page,"Apply to draft").press("Enter");
                page.getByText("Earlier preview · Preview again").first().waitFor();
                assertTrue(control(page,"Download preview CSV").isDisabled());
                control(page,"Preview pipeline").press("Enter");
                page.getByText("2 rows · Preview limit reached").waitFor();
                assertEquals(2,page.locator(".sample tbody tr").count());
                var limited = page.waitForDownload(() -> control(page,"Download preview CSV").press("Enter"));
                assertEquals(CSV.substring(0,CSV.indexOf("003,")),Files.readString(limited.path()));
                settings(page,p -> {
                    assertEquals("2",sourceLimit.inputValue());
                    sourceLimit.fill("8");
                    assertEquals("2",resultLimit.inputValue());
                });
                page.getByText("Earlier preview · Preview again").first().waitFor();
                page.keyboard().press("Control+Enter");
                page.getByText("Normalized · Preview").waitFor();
                assertEquals(2,page.locator(".sample tbody tr").count());
                page.getByText("Source sample capped",new Page.GetByTextOptions().setExact(false)).first().waitFor();
                var dir = storage.resolve(org).resolve(ns);
                try (var files = Files.list(dir)) { assertEquals(1, files.count()); }
                assertTrue((Boolean) page.evaluate("() => document.documentElement.scrollWidth <= innerWidth"));
                accessible(page);
                page.keyboard().press("Control+s");
                page.waitForFunction("() => document.activeElement.id === 'version-note'");
                page.getByLabel("Version note").fill("Initial reviewed version");
                control(page,"Save this version").click();
                page.getByText("Saved version 1.").waitFor();
                visit(page,"Pipelines");
                control(page,"Open Report").waitFor();
                assertEquals(0, page.getByRole(AriaRole.BUTTON,new Page.GetByRoleOptions().setName("Run saved version")).count());
                control(page,"View Report").click();
                page.getByText("Initial reviewed version").waitFor();
                control(page,"Inspect v1").click();
                page.getByText("1 input · 3 stages · duckdb · CSV").waitFor();
                page.keyboard().press("Escape");
                control(page,"Sign out").click();
                page.getByText("Sign in to Unify").waitFor();
                assertEquals(0, page.getByText("Alex").count());
                provider.browserGroups = List.of("operators");
                control(page,"Sign in").click();
                page.getByText("Alex").waitFor();
                visit(page,"Pipelines");
                control(page,"Run saved version 1 of Report").click();
                page.getByText("accepted. See run history for progress.",new Page.GetByTextOptions().setExact(false)).waitFor();
                visit(page,"Run history");
                var completed = page.locator(".runs tbody tr").filter(new Locator.FilterOptions().setHasText("Committed"));
                completed.waitFor();
                assertTrue(completed.innerText().contains("DuckDB"));
                completed.getByRole(AriaRole.BUTTON,new Locator.GetByRoleOptions().setName("Inspect run")).click();
                assertEquals(List.of("12","12","0","0"),page.locator("dialog[open] .stats dd").allInnerTexts());
                accessible(page);
                page.keyboard().press("Escape");
                assertFalse(page.locator("body").innerText().contains("sample-1"));
                assertEquals(LIVE, Files.readString(dir.resolve(committedFile(page))));
                visit(page,"Workbench");
                assertEquals(0, page.getByLabel("CSV sample").count());
                assertTrue((Boolean) page.evaluate("() => !localStorage.length && !sessionStorage.length"));
                control(page,"Sign out").click();
                provider.browserGroups = List.of("administrators");
            }
        }
    }

    /** The reference design's small-text colours that miss 4.5:1, and the darker reference colours used instead. */
    private static final Map<String,String> READABLE = Map.of("rgb(104, 119, 139)","rgb(92, 109, 131)",
            "rgb(0, 143, 131)","rgb(8, 115, 99)", "rgb(8, 126, 109)","rgb(8, 115, 99)", "rgb(173, 112, 24)","rgb(147, 105, 34)", "rgb(177, 131, 60)","rgb(147, 105, 34)",
            "rgb(129, 144, 166)","rgb(92, 109, 131)", "rgb(154, 167, 185)","rgb(92, 109, 131)", "rgb(138, 152, 172)","rgb(92, 109, 131)",
            "rgb(138, 153, 174)","rgb(92, 109, 131)");

    @SuppressWarnings("unchecked")
    private static Map<String,String> look(Page page, String selector) {
        page.mouse().move(0,0);
        var look = (Map<String,String>)page.evaluate("""
                selector => {
                    const element = [...document.querySelectorAll(selector)].find(e => e.checkVisibility());
                    if (!element) return null;
                    element.getAnimations({ subtree: true }).filter(a => a.effect.getComputedTiming().endTime !== Infinity).forEach(a => a.finish());
                    const style = getComputedStyle(element), result = {};
                    for (const name of ['color','backgroundColor','borderTopWidth','borderTopLeftRadius','fontFamily','fontSize','fontWeight','letterSpacing'])
                        result[name] = style[name];
                    if (parseFloat(style.borderTopWidth)) result.borderTopColor = style.borderTopColor;
                    return result;
                }""",selector);
        assertNotNull(look,"Nothing visible matches " + selector + " at " + page.url());
        return look;
    }

    private static List<String> differences(Page reference, Page product, String... pairs) {
        var differences = new ArrayList<String>();
        for (int i = 0; i < pairs.length; i += 2) {
            var expected = look(reference,pairs[i]);
            var actual = look(product,pairs[i + 1]);
            for (var name : expected.keySet()) {
                var value = expected.get(name);
                if (!value.equals(actual.get(name)) && !(name.equals("color") && actual.get(name).equals(READABLE.get(value))))
                    differences.add(product.url().replaceFirst(".*#","") + " " + pairs[i + 1] + " " + name + " is " + actual.get(name) + ", reference " + pairs[i] + " has " + value);
            }
        }
        return differences;
    }

    @Test @Order(14) void screensMatchTheReferenceDesign() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Reference look")).getId();
        for (var role : List.of(Role.PUBLISHER,Role.OPERATOR)) admin.addGrant(oid,new GrantInput().group("designers").role(role),nid);
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid)).findFirst().orElseThrow().getWorkspace().getId();
        Files.writeString(Files.createDirectories(storage.resolve(org).resolve(nid.toString())).resolve("input.csv"),LIVE);
        var design = new DesignResourceApi(api("administrators"));
        var reader = design.registerProvider(nid,oid,reader("Positions")).getId();
        new ConnectionResourceApi(api("administrators")).createConnection(nid,oid,connection("Position files","READ","feeds"));
        var subject = "new:" + UUID.randomUUID();
        var recipe = textRecipe(reader);
        recipe.getStages().add(0,stage(StageKind.SQL,"Normalized","select * from SourceRows","SourceRows"));
        var draft = design.applyDraft(subject,ws,nid,oid,new DraftInput().baseVersion(0).design(new Design()
                .readerId(reader).readerVersion(1).name("Daily holdings").description("Holdings").recipe(recipe)),tag(0));
        design.saveDraft(subject,ws,nid,oid,new SaveInput().sample(CSV),tag(draft.getRevision()));
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var reference = browser.newPage();
                reference.setDefaultTimeout(15000);
                reference.setViewportSize(1440,900);
                reference.navigate(ui.resolve("../ui-mockup/index.html").toRealPath().toUri().toString());
                reference.locator(".sidebar").waitFor();
                java.util.function.Consumer<String> open = view -> {
                    reference.locator(".nav-item[data-view=" + view + "]").first().click();
                    reference.locator(".nav-item.active[data-view=" + view + "]").waitFor();
                };
                var found = new ArrayList<String>();
                var page = login(browser,"designers");
                visit(page,"Pipelines");
                control(page,"Open Daily holdings").click();
                sample(page,CSV);
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                page.locator(".flow button").nth(1).click();
                control(page,"Preview stage").click();
                page.getByText("Normalized · Preview").waitFor();
                found.addAll(differences(reference,page, "body","body", ".sidebar",".sidebar", ".brand",".brand", ".nav-item.active",".navItem[aria-current]",
                        ".nav-item:not(.active)",".navItem:not([aria-current])", ".global-header",".globalHeader", ".command-button",".findButton",
                        ".page",".page", "h1","main h1", ".page-heading .badge",".pageHeading .badge", ".heading-actions .btn:not(.primary):not(.small)",".actions .ant-btn-default",
                        ".heading-actions .btn.primary",".actions .ant-btn-primary", ".explorer",".browser", ".explorer h2",".browser h2",
                        ".explorer .tab.active",".browser .tab[aria-selected=true]", ".explorer .tab:not(.active)",".browser .tab[aria-selected=false]",
                        ".pipeline-panel",".stages", ".pipeline-panel h2",".stages h2", ".stage-card.active",".flow [aria-pressed=true]",
                        ".stage-card:not(.active)",".flow [aria-pressed=false]", ".stage-link",".stageLink", ".stage-summary",".stageSummary",
                        ".editor-card",".editor", ".preview-strip",".previewStrip", ".preview-strip .btn.primary",".previewStrip .ant-btn-primary",
                        ".code-wrap",".sqlBox", ".sql-keyword",".sqlBox .keyword", ".results-card",".results", ".tab-count",".results [aria-selected=true] .count",
                        ".results-summary",".resultSummary", ".results-card th:not(.row-number):not(.numeric)",".sample th:nth-child(2)",
                        ".results-card td:not(.row-number):not(.numeric)",".sample td:nth-child(2)", ".inspector",".inspector", ".inspector h2",".inspector h2",
                        ".inspector h3",".inspector h3", ".inspector .form-label",".inspector label"));
                for (var size : List.of(List.of(".sidebar",".sidebar","width"),List.of(".global-header",".globalHeader","height"),
                        List.of(".explorer",".browser","width"),
                        List.of(".preview-strip .btn.primary",".previewStrip .ant-btn-primary","height"), List.of("h1","main h1","height"),
                        List.of(".nav-item.active",".navItem[aria-current]","height"), List.of(".stage-card",".flow button","height"),List.of(".inspector",".inspector","width"))) {
                    var measure = "([s, side]) => document.querySelector(s).getBoundingClientRect()[side]";
                    assertEquals(reference.evaluate(measure,List.of(size.get(0),size.get(2))),page.evaluate(measure,List.of(size.get(1),size.get(2))),size.get(1));
                }
                accessibleWhenZoomed(page);
                control(page,"About Save version").click();
                var about = page.getByRole(AriaRole.DIALOG,new Page.GetByRoleOptions().setName("Save version"));
                about.waitFor();
                accessible(page);
                reference.locator(".help-tip[data-help=save-version]").click();
                found.addAll(differences(reference,page, ".help-popover",".helpPopover", ".help-head strong",".helpHead strong", ".help-note",".helpNote"));
                reference.keyboard().press("Escape");
                page.keyboard().press("Escape");
                assertEquals(0,about.count());
                assertEquals("About Save version",page.evaluate("() => document.activeElement.ariaLabel"));

                open.accept("providers");
                visit(page,"Catalogue");
                control(page,"Inspect Positions").waitFor();
                found.addAll(differences(reference,page, ".page-heading p",".pageHeading p", ".help-tip",".helpTip", ".catalogue-explanation",".explanation", ".filter-chip.active",".choice[aria-pressed=true]",
                        ".catalogue-filter",".catalogueFilter", "#catalogue-connector",".catalogueFilter select",
                        ".search-field input",".search input", ".catalogue-category",".category", ".catalogue-category summary",".category summary",
                        ".catalogue-category summary strong",".category summary h2", ".provider-card",".cards article", ".provider-card h3",".cards h3",
                        ".type-tile.green",".glyph.READER_PROVIDER", ".badge.blue",".badge.blue", ".badge.outline",".category summary .badge"));
                accessibleWhenZoomed(page);
                String[] listed = {".page th",".listing th", ".page td",".listing td", ".page td small",".listing td small"};
                reference.locator("[data-action=catalogue-view], .catalogue-view-switch button").filter(new Locator.FilterOptions().setHasText("List")).first().click();
                control(page,"List").click();
                page.locator(".listing").first().waitFor();
                found.addAll(differences(reference,page,listed));
                found.addAll(differences(reference,page, ".page td button",".listing .linkButton"));
                accessible(page);
                control(page,"Cards").click();
                page.locator(".cards article").first().waitFor();

                open.accept("sources");
                visit(page,"Connections");
                control(page,"Edit connection Position files").waitFor();
                found.addAll(differences(reference,page, ".connection-card",".cards article", ".connection-card h3",".cards h2", ".connection-card p",".cards p", ".type-tile",".glyph",
                        ".connection-card .btn",".cards .ant-btn", ".content-note",".note"));
                accessibleWhenZoomed(page);

                open.accept("runs");
                visit(page,"Run history");
                page.locator(".runs tbody tr").first().waitFor();
                found.addAll(differences(reference,page,listed));
                found.addAll(differences(reference,page, ".run-name",".runs td strong", ".badge.green",".badge.green", ".stat-box",".stats .card", ".stat-box strong",".stats dd"));
                accessibleWhenZoomed(page);
                for (var name : List.of("Pipelines","Definition library","Organisation structure")) {
                    visit(page,name);
                    if (name.equals("Pipelines")) {
                        open.accept("pipelines");
                        control(page,"Open Daily holdings").waitFor();
                        found.addAll(differences(reference,page,listed));
                    } else if (name.equals("Definition library")) {
                        open.accept("catalog");
                        control(page,"Daily holdings").waitFor();
                        found.addAll(differences(reference,page, ".definition-card",".cards article", ".definition-card h3",".cards h2", ".definition-card p",".cards p"));
                    } else {
                        reference.locator("[data-action=manage-structure]:visible").first().click();
                        page.locator(".structure tbody tr").first().waitFor();
                        found.addAll(differences(reference,page,listed));
                    }
                    accessibleWhenZoomed(page);
                }
                reference.locator(".global-header [data-action=sign-out]").click();
                control(page,"Sign out").click();
                control(page,"Sign in").waitFor();
                found.addAll(differences(reference,page, ".sign-in-card",".signIn .card", ".sign-in-card h1",".signIn h1", ".sign-in-card .btn.primary",".signIn .ant-btn-primary"));
                assertEquals(List.of(),found);
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    /** A proxy that reads the server's answer to its end after the browser has gone, as some deployment proxies do. */
    private com.sun.net.httpserver.HttpServer relay(String upstream, List<String> streams) throws Exception {
        var relay = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1",0),0);
        relay.setExecutor(java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor());
        relay.createContext("/",exchange -> {
            try (exchange) {
                var body = HttpRequest.BodyPublishers.ofByteArray(exchange.getRequestBody().readAllBytes());
                var request = HttpRequest.newBuilder(URI.create(upstream + exchange.getRequestURI())).version(HttpClient.Version.HTTP_1_1)
                        .method(exchange.getRequestMethod(),body);
                exchange.getRequestHeaders().forEach((name, values) -> {
                    if (!Set.of("host","connection","content-length","upgrade").contains(name.toLowerCase(Locale.ROOT))) values.forEach(v -> request.header(name,v));
                });
                var response = client.send(request.build(),HttpResponse.BodyHandlers.ofInputStream());
                response.headers().map().forEach((name, values) -> {
                    if (!Set.of("content-length","transfer-encoding","connection").contains(name.toLowerCase(Locale.ROOT))) exchange.getResponseHeaders().put(name,values);
                });
                exchange.sendResponseHeaders(response.statusCode(),Set.of(204,304).contains(response.statusCode()) ? -1 : 0);
                var received = new java.io.ByteArrayOutputStream();
                boolean listening = true;
                try (var in = response.body()) {
                    var buffer = new byte[8192];
                    for (int n; (n = in.read(buffer)) > 0;) {
                        received.write(buffer,0,n);
                        try { if (listening) { exchange.getResponseBody().write(buffer,0,n); exchange.getResponseBody().flush(); } }
                        catch (java.io.IOException gone) { listening = false; }
                    }
                }
                if (exchange.getRequestURI().getPath().endsWith("/preview-events")) streams.add(received.toString(java.nio.charset.StandardCharsets.UTF_8));
            } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        });
        relay.start();
        return relay;
    }

    private static final Map<String,String> POSITIONS = Map.of("Holdings","account,isin,units\nA,X1,2\nB,X9,4\nA,X2,5\nC,X1,1\n",
            "Instruments","isin,ccy\nX1,USD\nX2,EUR\nX3,GBP\n");

    /** One holding has no instrument, and two holdings share a currency. */
    private org.openapitools.client.model.Recipe positions(DesignResourceApi design, UUID nid, UUID oid) throws Exception {
        var recipe = json.readValue("""
                {"engine":"sqlite","bindings":[
                 {"alias":"Holdings","providerId":"%s","version":1,"fields":[{"name":"account","type":"STRING","nullable":false},{"name":"isin","type":"STRING","nullable":false},{"name":"units","type":"INT32","nullable":false}]},
                 {"alias":"Instruments","providerId":"%s","version":1,"fields":[{"name":"isin","type":"STRING","nullable":false},{"name":"ccy","type":"STRING","nullable":true}]}],
                 "stages":[]}
                """.formatted(design.registerProvider(nid,oid,reader("Holdings")).getId(),design.registerProvider(nid,oid,reader("Instruments")).getId()),
                org.openapitools.client.model.Recipe.class);
        recipe.addStagesItem(stage(StageKind.JOIN,"Enriched","select h.account, h.units, i.ccy from Holdings h left join Instruments i on h.isin = i.isin","Holdings","Instruments")
                .relationship(Relationship.MANY_TO_ONE));
        recipe.addStagesItem(stage(StageKind.SQL,"Totals","select ccy, sum(units) as units, count(*) as lines from Enriched group by ccy","Enriched"));
        return recipe.addStagesItem(stage(StageKind.OUTPUT,"Report","select ccy, units, lines from Totals order by units desc","Totals"));
    }

    @Test @Order(16) void previewResultsMatchTheReferenceDesign() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Results look")).getId();
        admin.addGrant(oid,new GrantInput().group("stylists").role(Role.EDITOR),nid);
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid)).findFirst().orElseThrow().getWorkspace().getId();
        var design = new DesignResourceApi(api("administrators"));
        var recipe = positions(design,nid,oid);
        design.applyDraft("new:" + UUID.randomUUID(),ws,nid,oid,new DraftInput().baseVersion(0).design(new Design()
                .readerId(recipe.getBindings().getFirst().getProviderId()).readerVersion(1).name("Positions").description("").recipe(recipe)),tag(0));
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var reference = browser.newPage();
                reference.setDefaultTimeout(15000);
                reference.setViewportSize(1440,900);
                reference.navigate(ui.resolve("../ui-mockup/index.html").toRealPath().toUri().toString());
                reference.locator(".sidebar").waitFor();
                var page = login(browser,"stylists");
                visit(page,"Pipelines");
                control(page,"Continue Positions").click();
                control(page,"Issues (0)").waitFor();
                var found = new ArrayList<String>();
                // The reference page shows its empty state for a query that failed.
                String query = reference.locator("#sql-editor").inputValue();
                reference.locator("#sql-editor").fill("select missing from nowhere");
                reference.locator("[data-action=preview-stage]").first().click();
                reference.locator(".results-message.error").waitFor();
                reference.locator("[data-action=result-tab][data-tab=results]").click();
                found.addAll(differences(reference,page, ".empty-state",".emptyState", ".empty-state h3",".emptyState h3", ".empty-state p",".emptyState p"));
                assertEquals(look(reference,".empty-state .icon").get("color"),look(page,".emptyState .anticon").get("color"));
                reference.locator("#sql-editor").fill(query);

                // The request is held while the progress strips are compared. The reference page takes long enough by itself.
                sample(page,json.writeValueAsString(Map.of("Holdings",POSITIONS.get("Holdings").replace("X9",""),"Instruments",POSITIONS.get("Instruments"))));
                var held = new java.util.concurrent.CompletableFuture<Route>();
                page.route("**/preview-events",held::complete);
                control(page,"Preview pipeline").click();
                page.locator(".progressStrip").waitFor();
                reference.locator("[data-action=run-pipeline]").first().click();
                reference.locator(".progress-strip").waitFor();
                found.addAll(differences(reference,page, ".progress-strip",".progressStrip", ".progress-track",".progressTrack", ".progress-fill",".progressTrack div",
                        ".spinner",".spinner", ".progress-strip .btn",".progressStrip .ant-btn"));
                accessible(page);
                page.waitForCondition(held::isDone);
                held.join().resume();
                page.unroute("**/preview-events");
                page.getByText("Report · Preview").waitFor();
                reference.locator(".progress-strip").waitFor(new Locator.WaitForOptions().setState(com.microsoft.playwright.options.WaitForSelectorState.DETACHED));
                tab(page,"Results").first().click();
                reference.locator("[data-action=result-tab][data-tab=results]").click();
                found.addAll(differences(reference,page, "th.row-number",".sample th.rowNumber", "td.row-number",".sample td.rowNumber", ".table-footer",".tableFooter",
                        ".sort-button",".sample th button", ".null-value",".sample .null", ".results-message",".resultMessage", ".results-message .btn",".resultMessage .ant-btn",
                        ".preview-strip .btn.subtle",".previewStrip .ant-btn-text", ".results-tabs .tab.active",".results .tab[aria-selected=true]", ".editor-tabs .tab.active",".editor .tab[aria-selected=true]"));

                reference.locator("tr[data-action=row-detail]").first().click();
                control(page,"Inspect row 1").click();
                found.addAll(differences(reference,page, ".modal","dialog[open]", ".modal h2","dialog[open] h2", ".modal-header p","dialog[open] .dialogHead p",
                        ".detail-field","dialog[open] .detailFields > div", ".detail-field span:first-child","dialog[open] dt", ".detail-field strong","dialog[open] dd",
                        ".modal .key-value","dialog[open] .keyValue", ".modal .key-value strong","dialog[open] .keyValue strong", ".modal-body h3","dialog[open] h3",
                        ".modal-footer .btn.primary","dialog[open] .dialogFoot .ant-btn-primary"));
                reference.keyboard().press("Escape");
                page.keyboard().press("Escape");

                String[] issue = {".issue-row",".issueRow", ".issue-row strong",".issueRow strong",
                        ".issue-row p",".issueRow p", ".issue-meta",".issueMeta"};
                for (var view : List.of("issues","lineage","schema")) {
                    reference.locator("[data-action=result-tab][data-tab=" + view + "]").click();
                    tab(page,view.substring(0,1).toUpperCase(Locale.ROOT) + view.substring(1)).last().click();
                    found.addAll(differences(reference,page,switch (view) {
                        case "issues" -> issue;
                        case "lineage" -> new String[] {".lineage-node",".lineageNode", ".lineage-node h3",".lineageNode h3", ".lineage-node p",".lineageNode p"};
                        default -> new String[] {".schema-type",".schemaType", ".results-card td.mono",".results td.mono", ".results-card .badge.amber",".results .badge.amber"};
                    }));
                }
                reference.locator("[data-action=result-tab][data-tab=issues]").click();
                tab(page,"Issues").last().click();
                assertEquals(look(reference,".issue-row > .icon").get("color"),look(page,".issueRow > .anticon").get("color"));
                sample(page,json.writeValueAsString(Map.of("Holdings",POSITIONS.get("Holdings"),"Instruments",POSITIONS.get("Instruments") + "X1,CHF\n")));
                control(page,"Preview pipeline").click();
                page.locator(".issueRow.error").waitFor();
                reference.locator("#sql-editor").fill("select missing from nowhere");
                reference.locator("[data-action=preview-stage]").first().click();
                reference.locator(".results-message.error").waitFor();
                reference.locator("[data-action=result-tab][data-tab=issues]").click();
                found.addAll(differences(reference,page, ".results-message.error",".resultMessage.error", ".summary-error",".resultSummary .problem", ".issue-row .btn",".issueRow .ant-btn"));
                assertEquals(look(reference,".issue-row.error > .icon").get("color"),look(page,".issueRow.error > .anticon").get("color"));
                assertEquals(List.of(),found);
            }
        } finally { provider.browserGroups = List.of("administrators"); }
    }

    @Test @Order(15) void previewsExplainTheirResultsAndCanBeCancelled() throws Exception {
        var oid = UUID.fromString(org);
        var admin = new AdministrationResourceApi(api("administrators"));
        var nid = admin.createStructure(oid,structure(Kind.NAMESPACE,"Preview diagnostics")).getId();
        for (var role : List.of(Role.EDITOR,Role.OPERATOR)) admin.addGrant(oid,new GrantInput().group("analysts").role(role),nid);
        var ws = admin.contexts().stream().filter(c -> c.getNamespace().getId().equals(nid)).findFirst().orElseThrow().getWorkspace().getId();
        var dir = Files.createDirectories(storage.resolve(org).resolve(nid.toString()));
        Files.writeString(dir.resolve("earlier.csv"),LIVE);
        var design = new DesignResourceApi(api("administrators"));
        var recipe = positions(design,nid,oid);
        var holdings = recipe.getBindings().getFirst().getProviderId();
        var slow = json.readValue(PreviewDiagnosticsTest.slow("duckdb").json(),org.openapitools.client.model.Recipe.class);
        slow.getBindings().getFirst().providerId(holdings).version(1);
        for (var plan : List.of(recipe,slow)) design.applyDraft("new:" + UUID.randomUUID(),ws,nid,oid,new DraftInput().baseVersion(0).design(new Design()
                .readerId(holdings).readerVersion(1).name(plan == slow ? "Slow report" : "Explained holdings").description("").recipe(plan)),tag(0));
        var streams = new java.util.concurrent.CopyOnWriteArrayList<String>();
        String direct = base;
        var relay = relay(direct,streams);
        base = "http://127.0.0.1:" + relay.getAddress().getPort();
        provider.callback = base + "/ui/";
        try (var playwright = Playwright.create()) {
            String channel = System.getProperty("unify.browser", System.getProperty("os.name").startsWith("Windows")
                    ? "msedge" : "chromium");
            try (var browser = playwright.chromium().launch(new BrowserType.LaunchOptions().setHeadless(true).setChannel(channel))) {
                var page = login(browser,"analysts");
                var part = new Page.GetByTextOptions().setExact(false);
                var pressed = page.locator(".flow button[aria-pressed=true]");
                visit(page,"Pipelines");
                control(page,"Continue Explained holdings").click();
                control(page,"Issues (0)").click();
                page.getByText("No preview yet").waitFor();
                tab(page,"Sample data").click();
                for (var alias : List.of("Holdings","Instruments")) {
                    page.getByLabel("Load records for "+alias).setInputFiles(new com.microsoft.playwright.options.FilePayload(
                            alias+".csv","text/csv",POSITIONS.get(alias).getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                    page.getByText("Loaded sample for "+alias+".").waitFor();
                }
                var accepted = page.getByLabel("CSV sample").inputValue();
                assertEquals(json.valueToTree(POSITIONS),json.readTree(accepted));
                page.getByLabel("Load records for Holdings").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "bad.csv","text/csv","wrong,fields\n1,2\n".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                alert(page,"Kept the previous sample for Holdings").waitFor();
                assertEquals(accepted,page.getByLabel("CSV sample").inputValue());
                control(page,"Preview pipeline").click();
                page.getByText("Report · Preview").waitFor();
                assertEquals(List.of("EUR|5|1","NULL|4|1","USD|3|2"),rows(page));

                // The unmatched record leads to its issue, and the issue to its stage.
                page.getByText("1 input record did not match a joined dataset.").waitFor();
                control(page,"Inspect").click();
                page.getByText("1 of 4 Holdings records has no match in Instruments. The join keeps it with empty Instruments fields.").waitFor();
                page.getByText("Source records: Holdings 2 · No rows rejected").waitFor();
                accessibleWhenZoomed(page);
                control(page,"Go to Enriched").press("Enter");
                page.waitForFunction("() => document.querySelector('.flow button[aria-pressed=true]').textContent.includes('Enriched')");
                page.waitForFunction("() => document.activeElement.closest('.stageEditor')");
                control(page,"Issues (1)").click();
                page.waitForFunction("() => document.activeElement.textContent === 'Issues1'");

                tab(page,"Lineage").click();
                page.getByText("4 contributing sampled records").waitFor();
                page.getByText("2 contributing sampled records").waitFor();
                page.getByText("3 of 4 Holdings matched, 2 of 3 Instruments matched").waitFor();
                accessibleWhenZoomed(page);
                tab(page,"Schema").click();
                assertEquals(List.of("ccy|STRING|Nullable|Instruments v1 / ccy","units|INT32|Required|Holdings v1 / units","lines|INT32|Required|Derived expression"),
                        page.locator("[aria-label='Result schema'] tbody tr").evaluateAll("rows => rows.map(r => [...r.cells].map(c => c.textContent).join('|'))"));
                accessibleWhenZoomed(page);

                // A total names every record behind it. The dialog works from the keyboard and returns focus.
                tab(page,"Results").first().click();
                control(page,"units").click();
                assertEquals("USD|3|2",rows(page).getFirst());
                control(page,"Inspect row 1").press("Enter");
                var row = page.getByRole(AriaRole.DIALOG,new Page.GetByRoleOptions().setName("Result row 1"));
                row.getByText("Aggregate result: 3 contributing records; no single source row.").waitFor();
                row.getByText("Source records 1, 4").waitFor();
                assertEquals(List.of("1|A|X1|2","4|C|X1|1"),row.locator("[aria-label='Holdings records'] tbody tr")
                        .evaluateAll("rows => rows.map(r => [...r.cells].map(c => c.textContent).join('|'))"));
                accessibleWhenZoomed(page);
                page.keyboard().press("Escape");
                assertEquals(0,row.count());
                assertEquals("Inspect row 1",page.evaluate("() => document.activeElement.ariaLabel"));
                control(page,"Preview stage").click();
                page.getByText("Enriched · Preview").waitFor();
                assertEquals(4,rows(page).size());

                // A failure names its stage and records, and pending edits can still be applied by moving to that stage.
                sample(page,json.writeValueAsString(Map.of("Holdings",POSITIONS.get("Holdings"),"Instruments",POSITIONS.get("Instruments") + "X1,CHF\n")));
                page.getByText("Earlier preview · Preview again").first().waitFor();
                control(page,"Preview pipeline").click();
                alert(page,"A key repeats in Instruments, where Enriched expects it once. Source records: Instruments 1, 4.").waitFor();
                assertEquals(2,page.getByText("Failed at Enriched").count());
                page.getByText("Destination not started").waitFor();
                accessibleWhenZoomed(page);
                page.locator(".flow button").last().click();
                page.waitForFunction("() => document.querySelector('.flow button[aria-pressed=true]').textContent.includes('Report')");
                page.getByLabel("Sort by").fill("units");
                page.getByText("Earlier issue · Preview again").first().waitFor();
                control(page,"Go to Enriched").click();
                page.getByText("Draft saved in this workspace.").waitFor();
                assertTrue(pressed.innerText().contains("Enriched"));

                // Cancelling stops the query on the server although the proxy still reads from it.
                visit(page,"Pipelines");
                control(page,"Continue Slow report").click();
                tab(page,"Sample data").click();
                page.getByLabel("Load sample file").setInputFiles(new com.microsoft.playwright.options.FilePayload(
                        "broken.csv","text/csv","account,isin,units\nA,X1\n".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
                alert(page,"Line 2").waitFor();
                tab(page,"Sample data").click();
                assertEquals("account,isin,units\nA,X1\n",page.getByLabel("CSV sample").inputValue());
                sample(page,PreviewDiagnosticsTest.notes("duckdb"));
                control(page,"Preview pipeline").click();
                var strip = page.locator(".progressStrip");
                strip.getByText("Running Slow · stage 4 of 5").waitFor();
                page.waitForFunction("() => document.querySelector('.progressTrack div').offsetWidth === 60");
                control(page,"Cancel preview").click();
                page.getByText("Preview cancelled. The destination is unchanged.").waitFor();
                assertEquals(0,strip.count());
                page.waitForFunction("() => document.activeElement.textContent === 'Preview pipeline'");
                for (int i = 0; i < 200 && !streams.getLast().contains("preview-cancelled"); i++) Thread.sleep(100);
                assertTrue(streams.getLast().contains("preview-cancelled"),streams.getLast());
                visit(page,"Run history");
                var cancelled = page.locator(".runs tbody tr").filter(new Locator.FilterOptions().setHasText("Cancelled"));
                cancelled.waitFor();
                assertTrue(cancelled.innerText().contains("Not started"),cancelled.innerText());
                try (var files = Files.list(dir)) { assertEquals(List.of("earlier.csv"),files.map(f -> f.getFileName().toString()).toList()); }
                assertEquals(LIVE,Files.readString(dir.resolve("earlier.csv")));
                rejected(404, () -> new RunResourceApi(api("administrators")).cancelPreview(UUID.randomUUID(),ws,nid,oid));
            }
        } finally {
            base = direct;
            provider.callback = base + "/ui/";
            provider.browserGroups = List.of("administrators");
            relay.stop(0);
        }
    }
}
