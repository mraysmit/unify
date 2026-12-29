package dev.mars.unify.server;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.HostContext;
import dev.mars.unify.postgres.PostgresConfiguration;
import org.postgresql.ds.PGSimpleDataSource;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.junit.jupiter.api.function.Executable;
import org.openapitools.client.ApiClient;
import org.openapitools.client.ApiException;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;

import java.net.http.*;
import java.nio.file.Files;
import java.time.Instant;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** FR044 and FR045 through the published client, two scopes, one identity with changing groups. */
@Timeout(180)
class RoleAccessIT extends PackagedNodes {
    private static final String CSV = "id,name\n1,Test\n";
    private static final String SUBJECT = "author-123";

    private ApiClient member(Node node, String... groups) throws Exception {
        return node.authenticated(issuer.jwt("unify",List.of(groups),240,issuer.issuer,SUBJECT,0));
    }

    private static ProviderInput provider(String name) {
        return new ProviderInput().name(name).kind("READER_PROVIDER").description("").connector("CSV").category("Files");
    }

    private static DraftInput edit(UUID reader, String name) {
        return new DraftInput().baseVersion(0).design(new Design().name(name).description("").readerId(reader).readerVersion(1));
    }

    private void denied(Executable action) {
        problem(403,"access-denied",action);
    }

    private void problem(int status, String code, Executable action) {
        var error = assertThrows(ApiException.class,action);
        assertEquals(status,error.getCode(),error.getResponseBody());
        var problem = json.readTree(error.getResponseBody());
        assertEquals(code,problem.required("code").asString());
        assertTrue(problem.hasNonNull("correlationId"));
    }

    private UUID save(DesignResourceApi designs, UUID reader, UUID ws) throws Exception {
        var draft = designs.applyDraft("new:"+UUID.randomUUID(),ws,ns,org,edit(reader,"Saved"),"\"0\"");
        var saved = designs.saveDraft(draft.getSubject(),ws,ns,org,new SaveInput().sample(CSV),"\""+draft.getRevision()+"\"");
        return UUID.fromString(saved.getSubject().substring("pipeline:".length()));
    }

    private void completed(RunResourceApi runs, UUID id) throws Exception {
        for (int i=0; i<200; i++) {
            var run = runs.getRun(id,ns,org);
            if (Set.of("QUEUED","RUNNING").contains(run.getStatus())) {
                Thread.sleep(100);
                continue;
            }
            assertEquals("COMPLETED",run.getStatus());
            assertEquals(SUBJECT,run.getActor());
            assertEquals(CSV,Files.readString(output(id)));
            return;
        }
        fail("Run did not finish");
    }

    @Test void missingBundleRootMatchesVersionLookup() throws Exception {
        try (var node = new Node("missing",database.getJdbcUrl())) {
            var designs = new DesignResourceApi(node.client);
            var id = designs.registerProvider(ns,org,provider("Reader")).getId();
            problem(422,"invalid-field",() -> designs.exportBundle(id,0,ns,org));
            problem(404,"not-found",() -> designs.loadVersion(id,2,ns,org));
            problem(404,"not-found",() -> designs.exportBundle(id,2,ns,org));
            problem(404,"not-found",() -> designs.exportBundle(UUID.randomUUID(),1,ns,org));
        }
    }

    @Test void refreshesSigningKeysWithoutRestart() throws Exception {
        try (var node = new Node("rotation",database.getJdbcUrl())) {
            assertFalse(new AdministrationResourceApi(node.client).contexts().isEmpty());
            assertTrue(issuer.keysRequested);
            issuer.rotate("replacement");
            issuer.keysRequested = false;
            var fresh = new AdministrationResourceApi(member(node,"administrators"));
            assertFalse(fresh.contexts().isEmpty());
            assertTrue(issuer.keysRequested);
            var previous = new AdministrationResourceApi(node.client);
            assertEquals(401,assertThrows(ApiException.class,previous::contexts).getCode());
        }
    }

    @Test void authenticationPrecedesInputAndRecordsTheTokenSubject() throws Exception {
        var groups = List.of("administrators");
        String valid = issuer.jwt("unify",groups,240,issuer.issuer,SUBJECT,0);
        try (var node = new Node("identity",database.getJdbcUrl()); var other = new LocalIssuer()) {
            var uri = node.address.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns+"/providers");
            var tokens = List.of("",issuer.jwt("unify",groups,-180,issuer.issuer),
                    issuer.jwt("unify",groups,240,other.issuer),issuer.jwt("another",groups,240,issuer.issuer),
                    issuer.jwt("unify",groups,600,issuer.issuer,SUBJECT,Instant.now().getEpochSecond()+300),
                    other.jwt("unify",groups,240,issuer.issuer),valid);
            for (String bearer : tokens) {
                var request = HttpRequest.newBuilder(uri).header("Content-Type","application/json")
                        .POST(HttpRequest.BodyPublishers.ofString("{"));
                if (!bearer.isEmpty()) request.header("Authorization","Bearer "+bearer);
                var response = http.send(request.build(),HttpResponse.BodyHandlers.ofString());
                assertEquals(bearer.equals(valid) ? 400 : 401,response.statusCode());
                if (!bearer.isEmpty()) assertFalse(response.body().contains(bearer));
            }
            var client = node.authenticated(valid);
            var ws = new AdministrationResourceApi(client).contexts().getFirst().getWorkspace().getId();
            var designs = new DesignResourceApi(client);
            var reader = designs.registerProvider(ns,org,provider("Reader")).getId();
            Files.writeString(Files.createDirectories(folder()).resolve("input.csv"),CSV);
            var runs = new RunResourceApi(client);
            var job = new ExecutionInput().version(1).pipelineId(save(designs,reader,ws)).submissionKey(UUID.randomUUID());
            completed(runs,runs.submitExecution(ns,org,job).getId());
            try (var db = database.createConnection(""); var sql = db.createStatement()) {
                for (var query : List.of("select created_by from definition_version","select updated_by from draft",
                        "select actor from run_record")) {
                    try (var rows = sql.executeQuery(query)) {
                        assertTrue(rows.next(),query);
                        do { assertEquals(SUBJECT,rows.getString(1)); } while (rows.next());
                    }
                }
                var tables = new ArrayList<String>();
                try (var rows = sql.executeQuery("select quote_ident(tablename) from pg_tables where schemaname='public'")) {
                    while (rows.next()) tables.add(rows.getString(1));
                }
                assertTrue(tables.contains("run_record"));
                for (var table : tables) {
                    try (var rows = sql.executeQuery("select to_jsonb(t)::text from public."+table+" t")) {
                        while (rows.next()) for (var bearer : tokens)
                            if (!bearer.isEmpty()) assertFalse(rows.getString(1).contains(bearer),table);
                    }
                }
            }
            var log = Files.readString(root.resolve("identity.log"));
            for (var bearer : tokens) if (!bearer.isEmpty()) assertFalse(log.contains(bearer));
            assertTrue(log.contains("Access token verification failed"));
        }
    }

    @Test void roleActionsAtBothScopes() throws Exception {
        try (var node = new Node("roles",database.getJdbcUrl())) {
            var admin = new AdministrationResourceApi(node.client);
            var sibling = admin.createStructure(org,new StructureInput().kind(Kind.NAMESPACE)
                    .name("Sibling").description("")).getId();
            var ws = admin.contexts().getFirst().getWorkspace().getId();
            var designs = new DesignResourceApi(node.client);
            var reader = designs.registerProvider(ns,org,provider("Source")).getId();
            Files.createDirectories(folder().resolve("feeds"));
            Files.writeString(folder().resolve("input.csv"),CSV);
            var pipeline = save(designs,reader,ws);
            var bundle = designs.exportBundle(reader,1,ns,org);
            var checks = new ArrayList<Executable>();
            for (var scope : Arrays.asList(null,ns)) for (var role : Role.values()) {
                String group = role.name()+(scope==null ? "-org" : "-ns");
                var grant = admin.addGrant(org,new GrantInput().group(group).role(role),scope);
                checks.add(() -> {
                    var client = member(node,group);
                    try {
                        verifyActions(client,role,group,scope,ws,sibling,reader,pipeline,bundle);
                    } finally { admin.revokeGrant(grant.getId(),org,scope); }
                    denied(() -> new CapabilityResourceApi(client).discover(ns.toString(),org.toString()));
                });
            }
            checks.add(() -> verifyActions(member(node),null,"none",ns,ws,sibling,reader,pipeline,bundle));
            assertAll(checks);
        }
    }

    private void verifyActions(ApiClient client, Role role, String name, UUID scope, UUID ws,
                               UUID sibling, UUID reader, UUID pipeline, Bundle bundle) throws Exception {
        var capabilities = new CapabilityResourceApi(client);
        var designs = new DesignResourceApi(client);
        var admin = new AdministrationResourceApi(client);
        var connections = new ConnectionResourceApi(client);
        var runs = new RunResourceApi(client);
        boolean owner = role==Role.ADMINISTRATOR;
        boolean publish = owner || role==Role.PUBLISHER;
        boolean editing = publish || role==Role.EDITOR;
        boolean execute = owner || role==Role.OPERATOR;
        var source = new PGSimpleDataSource();
        source.setURL(database.getJdbcUrl());
        source.setUser(database.getUsername());
        source.setPassword(database.getPassword());
        var actor = new Configuration.Actor(new HostContext.Principal(SUBJECT,"Alex"),role==null ? Set.of() : Set.of(name));
        var host = new Configuration(new PostgresConfiguration(source),actor);
        var namespace = new Configuration.Scope(org,ns,null);
        var workspace = new Configuration.Scope(org,ns,ws);
        var access = host.capabilities(namespace);
        var page = host.designs().list(namespace,true,"","","",null,10);
        var version = host.designs().load(namespace,reader,1);
        var history = host.runs().history(namespace,10,null,null,null,null,null);
        assertEquals(role!=null,access.isOk());
        if (role!=null) {
            var actions = Set.copyOf(capabilities.discover(ns.toString(),org.toString()).getActions());
            assertEquals(Set.copyOf(access.orElseThrow().actions()),actions);
            var expected = new HashSet<>(Set.of("DISCOVER","INSPECT","VIEW_HISTORY"));
            if (editing) expected.addAll(Set.of("SAVE","BIND","TEST_CONNECTION","USE_CONNECTION"));
            if (publish) expected.add("PUBLISH");
            if (execute) expected.addAll(Set.of("EXECUTE","USE_CONNECTION"));
            if (owner) expected.add("ADMINISTER_STRUCTURE");
            assertEquals(expected,actions,name);
            assertEquals("Source",version.orElseThrow().name());
            assertEquals(version.orElseThrow().createdBy(),designs.loadVersion(reader,1,ns,org).getCreatedBy());
            var catalogue = designs.catalogue(ns,org,null,null,null,null,10,null);
            assertEquals(page.orElseThrow().total(),catalogue.getTotal());
            assertEquals(page.orElseThrow().entries().stream().map(Configuration.Entry::id).toList(),
                    catalogue.getEntries().stream().map(Entry::getId).toList());
            assertEquals(history.orElseThrow().stream().map(dev.mars.jtable.host.Runs.Run::id).toList(),
                    runs.runHistory(ns,org,null,null,10,null,null,null).stream().map(Run::getId).toList());
            if (scope==null) assertEquals(expected,Set.copyOf(capabilities.discover(sibling.toString(),org.toString()).getActions()));
            else denied(() -> designs.catalogue(sibling,org,null,null,null,null,10,null));
        } else {
            for (var result : List.of(access,page,version,history)) assertInstanceOf(Result.Denied.class,result);
            denied(() -> capabilities.discover(ns.toString(),org.toString()));
            denied(() -> designs.catalogue(ns,org,null,null,null,null,10,null));
            denied(() -> designs.loadVersion(reader,1,ns,org));
            denied(() -> runs.runHistory(ns,org,null,null,10,null,null,null));
        }
        if (owner) assertFalse(admin.listGrants(org,scope).isEmpty());
        else denied(() -> admin.listGrants(org,scope));
        if (!owner || scope!=null) denied(() -> admin.createStructure(org,
                new StructureInput().kind(Kind.NAMESPACE).name("Forbidden").description("")));
        if (publish) assertNotNull(designs.registerProvider(ns,org,provider("Reader "+name)));
        else denied(() -> designs.registerProvider(ns,org,provider("Reader "+name)));
        var request = new Request().bundle(bundle).names(Map.of(reader.toString(),"Copy "+name));
        if (publish) assertNotNull(designs.importBundle(ns,org,request).getImported().get(reader.toString()));
        else denied(() -> designs.importBundle(ns,org,request));
        var settings = new ConnectionSettings().name("Feed "+name).description("")
                .endpoint(new Endpoint().connector("FILE").usage("READ").location("feeds"));
        var subject = "new:"+UUID.randomUUID();
        var draft = edit(reader,"Design "+name);
        if (editing) {
            var exported = host.bundles().export(namespace,reader,1).orElseThrow();
            assertEquals(exported.root().id(),designs.exportBundle(reader,1,ns,org).getRoot().getId());
            assertNotNull(connections.checkConnectionSettings(ns,org,settings,false,false));
            assertNotNull(connections.createConnection(ns,org,settings));
            var saved = designs.applyDraft(subject,ws,ns,org,draft,"\"0\"");
            var stored = host.designs().draft(workspace,subject).orElseThrow();
            assertEquals(stored.revision(),saved.getRevision());
            assertEquals(stored.design().readerId(),saved.getDesign().getReaderId());
            var preview = new PreviewInput().subject(subject).revision(saved.getRevision()).sample(CSV);
            assertEquals(CSV,runs.previewCsv(ws,ns,org,preview).getSample().getCsv());
            runs.clearSamples(ws,ns,org);
            var published = designs.saveDraft(subject,ws,ns,org,new SaveInput().sample(CSV),"\""+saved.getRevision()+"\"");
            assertEquals(1,published.getBaseVersion());
        } else {
            assertInstanceOf(Result.Denied.class,host.designs().draft(workspace,subject));
            assertInstanceOf(Result.Denied.class,host.bundles().export(namespace,reader,1));
            denied(() -> connections.checkConnectionSettings(ns,org,settings,false,false));
            denied(() -> connections.createConnection(ns,org,settings));
            denied(() -> designs.applyDraft(subject,ws,ns,org,draft,"\"0\""));
            denied(() -> designs.listDrafts(ws,ns,org));
            denied(() -> designs.saveDraft(subject,ws,ns,org,new SaveInput().sample(CSV),"\"1\""));
            denied(() -> runs.previewCsv(ws,ns,org,new PreviewInput().subject(subject).revision(1L).sample(CSV)));
            denied(() -> designs.exportBundle(reader,1,ns,org));
        }
        var job = new ExecutionInput().version(1).pipelineId(pipeline).submissionKey(UUID.randomUUID());
        if (!execute) {
            assertInstanceOf(Result.Denied.class,host.runs().submit(namespace,job.getSubmissionKey(),pipeline,1));
            denied(() -> runs.submitExecution(ns,org,job));
            denied(() -> runs.cancelRun(UUID.randomUUID(),ns,org));
            denied(() -> runs.repeatRun(UUID.randomUUID(),ns,org,new RepeatInput().submissionKey(UUID.randomUUID())));
        } else {
            var id = runs.submitExecution(ns,org,job).getId();
            completed(runs,id);
            var storedRun = host.runs().get(namespace,id).orElseThrow();
            assertEquals(SUBJECT,storedRun.actor());
            assertEquals("COMMITTED",storedRun.destination());
            completed(runs,runs.repeatRun(id,ns,org,new RepeatInput().submissionKey(UUID.randomUUID())).getId());
        }
    }

    @Test void previewSessionRechecksMembership() throws Exception {
        try (var node = new Node("membership",database.getJdbcUrl())) {
            var admin = new AdministrationResourceApi(node.client);
            var ws = admin.contexts().getFirst().getWorkspace().getId();
            var grant = admin.addGrant(org,new GrantInput().group("authors").role(Role.EDITOR),ns);
            admin.addGrant(org,new GrantInput().group("readers").role(Role.VIEWER),ns);
            var reader = new DesignResourceApi(node.client).registerProvider(ns,org,provider("CSV")).getId();
            var editor = member(node,"authors");
            var design = new DesignResourceApi(editor);
            var draft = design.applyDraft("new:"+UUID.randomUUID(),ws,ns,org,edit(reader,"Working"),"\"0\"");
            var runs = new RunResourceApi(editor);
            var sample = runs.supplySampleWithHttpInfo(ws,ns,org,new SampleInput().subject(draft.getSubject())
                    .revision(draft.getRevision()).sample(CSV));
            var cookie = sample.getHeaders().entrySet().stream().filter(h -> h.getKey().equalsIgnoreCase("set-cookie"))
                    .findFirst().orElseThrow().getValue().getFirst().split(";")[0];
            var headers = Map.of("Cookie",cookie);
            var next = new RunResourceApi(member(node,"readers"));
            assertAll(
                    () -> denied(() -> next.clearSamples(ws,ns,org,headers)),
                    () -> denied(() -> next.cancelPreview(UUID.randomUUID(),ws,ns,org)));
            admin.revokeGrant(grant.getId(),org,ns);
            assertAll(
                    () -> denied(() -> runs.clearSamples(ws,ns,org,headers)),
                    () -> denied(() -> runs.cancelPreview(UUID.randomUUID(),ws,ns,org)));
            admin.addGrant(org,new GrantInput().group("authors").role(Role.EDITOR),ns);
            var preview = new PreviewInput().subject(draft.getSubject()).revision(draft.getRevision())
                    .sampleId(sample.getData().getId());
            assertEquals(CSV,runs.previewCsv(ws,ns,org,preview,headers).getSample().getCsv());
            runs.clearSamples(ws,ns,org,headers);
            assertEquals(404,assertThrows(ApiException.class,() -> runs.previewCsv(ws,ns,org,preview,headers)).getCode());
        }
    }
}
