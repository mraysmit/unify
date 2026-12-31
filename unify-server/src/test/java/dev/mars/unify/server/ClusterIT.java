package dev.mars.unify.server;

import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.openapitools.client.ApiException;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;

import java.net.*;
import java.net.http.*;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/** Independent JVMs, one PostgreSQL store, a shared destination and a real HTTP source. */
@Timeout(value = 3, unit = TimeUnit.MINUTES)
class ClusterIT extends PackagedNodes {
    private static final String RECORDS = "[{\"id\":\"001\",\"name\":\"North\"}]";

    /** Each GET waits for its own release so claims are observable regardless of machine speed. */
    private static final class Source implements AutoCloseable {
        final HttpServer server;
        final ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor();
        final BlockingQueue<CountDownLatch> requests = new LinkedBlockingQueue<>();

        Source() throws Exception {
            server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            server.setExecutor(threads);
            server.createContext("/records", exchange -> {
                try (exchange) {
                    var release = new CountDownLatch(1);
                    requests.add(release);
                    if (!release.await(60,TimeUnit.SECONDS)) return;
                    var body = RECORDS.getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type","application/json");
                    exchange.sendResponseHeaders(200,body.length);
                    exchange.getResponseBody().write(body);
                } catch (InterruptedException stop) { Thread.currentThread().interrupt(); }
            });
            server.start();
        }

        CountDownLatch next() throws Exception {
            var request = requests.poll(12,TimeUnit.SECONDS);
            assertNotNull(request,"Expected a worker to open the HTTP source");
            return request;
        }

        @Override public void close() {
            server.stop(0);
            threads.shutdownNow();
        }
    }

    private ExecutionInput pipeline(Node node, Source source) throws Exception {
        Files.createDirectories(folder());
        var workspace = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
        var design = new DesignResourceApi(node.client);
        var reader = design.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER").name("Source")
                .description("").category("Web").connector("HTTP_JSON")).getId();
        var connection = new ConnectionResourceApi(node.client).createConnection(ns,org,
                new ConnectionSettings().name("Feed").description("").endpoint(new Endpoint().connector("HTTP_JSON")
                        .usage("READ").location("http://127.0.0.1:"+source.server.getAddress().getPort()).readTimeoutMs(60000)));
        var recipe = json.readValue("""
                {"engine":"sqlite","bindings":[{"alias":"SourceRows","providerId":"%s","version":1,
                 "connection":{"id":"%s","version":1,"resource":"records"},"source":{"format":"HTTP_JSON"},
                 "fields":[{"name":"id","type":"STRING","nullable":false},{"name":"name","type":"STRING","nullable":false}]}],
                 "stages":[{"kind":"OUTPUT","name":"Report","inputs":["SourceRows"],
                 "statement":"select id, name from SourceRows","rejectInvalid":false}]}
                """.formatted(reader,connection.getId()),Recipe.class);
        var draft = design.applyDraft("new:"+UUID.randomUUID(),workspace,ns,org,new DraftInput().baseVersion(0)
                .design(new Design().name("Delivery").description("").readerId(reader).readerVersion(1).recipe(recipe)),"\"0\"");
        var saved = design.saveDraft(draft.getSubject(),workspace,ns,org,new SaveInput().sample(RECORDS),
                "\""+draft.getRevision()+"\"");
        return new ExecutionInput().pipelineId(UUID.fromString(saved.getSubject().substring("pipeline:".length())))
                .version(1).submissionKey(UUID.randomUUID());
    }

    private Run await(Node node, UUID id, String status) throws Exception {
        long deadline = System.nanoTime()+TimeUnit.SECONDS.toNanos(25);
        Run run;
        do {
            run = node.runs.getRun(id,ns,org);
            if (status.equals(run.getStatus())) return run;
            if (run.getEndedAt()!=null) break;
            Thread.sleep(100);
        } while (System.nanoTime()<deadline);
        return fail("Expected "+status+" but found "+run.getStatus()+" ("+run.getIssue()+")");
    }

    private void cancelRemotely(Node peer, UUID id) throws Exception {
        var request = HttpRequest.newBuilder(peer.address.resolve("/api/v1/orgs/"+org+"/namespaces/"+ns+"/runs/"+id+"/events"))
                .header("Authorization","Bearer "+token).timeout(Duration.ofSeconds(20)).build();
        var response = http.send(request,HttpResponse.BodyHandlers.ofLines());
        try (var lines = response.body()) {
            assertEquals(200,response.statusCode());
            var events = lines.filter(s -> s.startsWith("data:")).map(s -> json.readTree(s.substring(5))).iterator();
            var first = events.next();
            assertEquals(id.toString(),first.required("id").asText());
            assertEquals("RUNNING",first.required("status").asText());
            assertFalse(first.required("phase").asText("").isBlank());
            assertTrue(peer.runs.cancelRun(id,ns,org).getCancelRequested());
            var last = first;
            while (events.hasNext()) last = events.next();
            assertEquals("CANCELLED",last.required("status").asText());
            assertEquals("NOT_STARTED",last.required("destination").asText());
        }
    }

    @Test void crossInstanceQueueCancellationAndLoss() throws Exception {
        try (var feed = new Source(); var primary = new Node("primary",database.getJdbcUrl())) {
            var input = pipeline(primary,feed);
            var first = primary.runs.submitExecution(ns,org,input).getId();
            var blocked = feed.next();
            try (var peer = new Node("peer",database.getJdbcUrl())) {
                assertEquals(first,peer.runs.submitExecution(ns,org,input).getId());
                var second = primary.runs.submitExecution(ns,org,input.submissionKey(UUID.randomUUID())).getId();
                var interrupted = feed.next();
                await(primary,second,"RUNNING");
                var third = peer.runs.submitExecution(ns,org,input.submissionKey(UUID.randomUUID())).getId();
                await(primary,third,"QUEUED");
                var fourth = peer.runs.submitExecution(ns,org,input.submissionKey(UUID.randomUUID())).getId();
                assertEquals("CANCELLED",primary.runs.cancelRun(fourth,ns,org).getStatus());
                cancelRemotely(peer,first);
                blocked.countDown();
                var next = feed.next();
                await(peer,third,"RUNNING");
                next.countDown();
                assertEquals("COMMITTED",await(peer,third,"COMPLETED").getDestination());
                assertEquals("id,name\n001,North\n",Files.readString(output(third)));

                peer.crash();
                interrupted.countDown();
                var abandoned = await(primary,second,"ABANDONED");
                assertEquals("NOT_STARTED",abandoned.getDestination());
                assertEquals("worker-lease-expired",abandoned.getIssue());
                for (var id : List.of(first,second,fourth)) assertFalse(Files.exists(output(id)));
                assertTrue(feed.requests.isEmpty(),"Neither cancelled nor lost work should be replayed");
                var repeat = primary.runs.repeatRun(second,ns,org,new RepeatInput().submissionKey(UUID.randomUUID()));
                assertEquals(second,repeat.getRepeatOf());
                feed.next().countDown();
                assertEquals("COMMITTED",await(primary,repeat.getId(),"COMPLETED").getDestination());
                assertEquals(Files.readString(output(third)),Files.readString(output(repeat.getId())));
                assertTrue(feed.requests.isEmpty());
            }
        }
    }

    private void command(String... args) throws Exception {
        var result = database.execInContainer(args);
        assertEquals(0,result.getExitCode(),result.getStderr());
    }

    @Test void publicationLossAndRestoreNeverReplay() throws Exception {
        // For release rehearsal the writer and rollback process use the previous compatible package.
        String baseline = System.getProperty("unify.previous.runner","target/quarkus-app/quarkus-run.jar");
        try (var feed = new Source(); var writer = new Node("writer",database.getJdbcUrl(),baseline);
             var db = database.createConnection(""); var sql = db.createStatement()) {
            var input = pipeline(writer,feed);
            var id = writer.runs.submitExecution(ns,org,input).getId();
            var reading = feed.next();
            // Keep the external commit real, but block its acknowledgement before history is durable.
            sql.execute("""
                    select pg_advisory_lock(74001);
                    create function hold_completion() returns trigger language plpgsql as $$
                    begin
                      perform pg_advisory_xact_lock(74001);
                      raise exception 'lost completion';
                    end $$;
                    create trigger hold_completion before update on run_record for each row
                      when (new.status='COMPLETED') execute function hold_completion()
                    """);
            UUID addedBySurvivor;
            try (var survivor = new Node("survivor",database.getJdbcUrl())) {
                try {
                    reading.countDown();
                    boolean blocked = false;
                    for (int i=0; i<150 && !blocked; i++) {
                        try (var rows = sql.executeQuery("""
                                select 1 from pg_locks where locktype='advisory' and objid=74001 and not granted
                                """)) { blocked = rows.next(); }
                        if (!blocked) Thread.sleep(100);
                    }
                    assertTrue(blocked,"The writer must be waiting to acknowledge its commit");
                    assertEquals("publishing",survivor.runs.getRun(id,ns,org).getPhase());
                    assertEquals("id,name\n001,North\n",Files.readString(output(id)));
                    writer.crash();
                } finally {
                    sql.execute("select pg_advisory_unlock(74001)");
                    sql.execute("drop trigger hold_completion on run_record; drop function hold_completion()");
                }
                var result = await(survivor,id,"ABANDONED");
                assertEquals("UNKNOWN",result.getDestination());
                assertEquals(id,survivor.runs.submitExecution(ns,org,input).getId());
                assertEquals("ABANDONED",survivor.runs.getRun(id,ns,org).getStatus());
                addedBySurvivor = new DesignResourceApi(survivor.client).registerProvider(ns,org,
                        new ProviderInput().name("After upgrade").kind("READER_PROVIDER")
                                .description("").category("Files").connector("CSV")).getId();
            }

            // Restore into a fresh database. Preserve the original store and external file.
            String user = database.getUsername();
            command("pg_dump","-U",user,"-Fc","-f","/tmp/unify.dump",database.getDatabaseName());
            command("createdb","-U",user,"restored");
            command("pg_restore","--exit-on-error","-U",user,"-d","restored","/tmp/unify.dump");
            var jdbc = database.getJdbcUrl().replace("/"+database.getDatabaseName(),"/restored");
            assertNotEquals(database.getJdbcUrl(),jdbc);
            try (var restored = new Node("restored",jdbc,baseline)) {
                restored.health("ready",200);
                var designs = new DesignResourceApi(restored.client);
                assertEquals("After upgrade",designs.loadVersion(addedBySurvivor,1,ns,org).getName());
                var saved = designs.loadVersion(input.getPipelineId(),1,ns,org);
                assertEquals("Delivery",saved.getName());
                assertEquals(id,restored.runs.submitExecution(ns,org,input).getId());
                var recovered = restored.runs.getRun(id,ns,org);
                assertEquals("ABANDONED",recovered.getStatus());
                assertEquals("UNKNOWN",recovered.getDestination());
                assertEquals("id,name\n001,North\n",Files.readString(output(id)));
                assertTrue(feed.requests.isEmpty(),"Restoring history must not replay external writes");
            }
        }
    }

    @Test void samplesAndSensitiveJobsStayWithTheirOwner() throws Exception {
        try (var feed = new Source(); var owner = new Node("owner",database.getJdbcUrl())) {
            var ordinary = pipeline(owner,feed);
            var workspace = new AdministrationResourceApi(owner.client).contexts().getFirst().getWorkspace().getId();
            var designs = new DesignResourceApi(owner.client);
            var reader = designs.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER").name("Local CSV")
                    .description("").category("Files").connector("CSV")).getId();
            var design = new Design().name("Private filter").description("").readerId(reader).readerVersion(1);
            var draft = designs.applyDraft("new:"+UUID.randomUUID(),workspace,ns,org,
                    new DraftInput().baseVersion(0).design(design),"\"0\"");
            var handle = owner.runs.supplySampleWithHttpInfo(workspace,ns,org,new SampleInput()
                    .subject(draft.getSubject()).revision(draft.getRevision()).sample("id,name\n1,Session\n"));
            var cookie = handle.getHeaders().entrySet().stream().filter(e -> e.getKey().equalsIgnoreCase("set-cookie"))
                    .findFirst().orElseThrow().getValue().getFirst().split(";")[0];
            var headers = Map.of("Cookie",cookie);
            var preview = new PreviewInput().subject(draft.getSubject()).revision(draft.getRevision()).sampleId(handle.getData().getId());

            // One worker per JVM. Occupy the owner's worker before the other one can claim anything.
            var active = owner.runs.submitExecution(ns,org,ordinary).getId();
            var held = feed.next();
            try (var peer = new Node("peer",database.getJdbcUrl())) {
                var miss = assertThrows(ApiException.class,
                        () -> peer.runs.previewCsv(workspace,ns,org,preview,headers));
                assertEquals(404,miss.getCode());
                assertEquals(List.of("1","Session"),owner.runs.previewCsv(workspace,ns,org,preview,headers)
                        .getSample().getRows().getFirst());

                var secret = "private-"+UUID.randomUUID();
                var arguments = List.of(new RunParameter().stage("FilterRows").name("needle").value(secret));
                var recipe = json.readValue("""
                        {"engine":"sqlite","bindings":[{"alias":"SourceRows","providerId":"%s","version":1,
                        "source":{"format":"CSV"},"fields":[{"name":"id","type":"STRING","nullable":false},
                        {"name":"name","type":"STRING","nullable":false}]}],"stages":[
                        {"kind":"SQL","name":"FilterRows","inputs":["SourceRows"],"rejectInvalid":false,
                         "statement":"select id from SourceRows where name = ?",
                         "parameters":[{"name":"needle","type":"STRING","sensitive":true}]},
                        {"kind":"OUTPUT","name":"Report","inputs":["FilterRows"],"rejectInvalid":false,
                         "statement":"select id from FilterRows"}]}
                        """.formatted(reader),Recipe.class);
                var edited = designs.applyDraft(draft.getSubject(),workspace,ns,org,
                        new DraftInput().baseVersion(0).design(design.recipe(recipe)),"\""+draft.getRevision()+"\"");
                var saved = designs.saveDraft(edited.getSubject(),workspace,ns,org,
                        new SaveInput().parameters(arguments).sample("id,name\n1,Other\n"),"\""+edited.getRevision()+"\"");
                var sensitive = new ExecutionInput().pipelineId(UUID.fromString(saved.getSubject().substring(9)))
                        .version(1).submissionKey(UUID.randomUUID()).parameters(arguments);
                var queued = owner.runs.submitExecution(ns,org,sensitive).getId();
                assertEquals(queued,owner.runs.submitExecution(ns,org,sensitive).getId());
                var retry = assertThrows(ApiException.class,
                        () -> peer.runs.submitExecution(ns,org,sensitive));
                assertEquals(409,retry.getCode());
                var later = owner.runs.submitExecution(ns,org,ordinary.submissionKey(UUID.randomUUID())).getId();
                feed.next().countDown();
                await(peer,later,"COMPLETED");
                assertEquals("QUEUED",peer.runs.getRun(queued,ns,org).getStatus());
                var cancel = owner.runs.submitExecution(ns,org,sensitive.submissionKey(UUID.randomUUID())).getId();
                assertEquals("CANCELLED",peer.runs.cancelRun(cancel,ns,org).getStatus());
                try (var db = database.createConnection(""); var sql = db.createStatement();
                     var rows = sql.executeQuery("select to_jsonb(r)::text from run_record r")) {
                    while (rows.next()) assertFalse(rows.getString(1).contains(secret));
                }
                owner.crash();
                held.countDown();
                var failed = await(peer,queued,"FAILED");
                assertEquals("sensitive-parameters-unavailable",failed.getIssue());
                assertEquals("NOT_STARTED",failed.getDestination());
                assertEquals("NOT_STARTED",await(peer,active,"ABANDONED").getDestination());
                for (var id : List.of(queued,cancel,active)) assertFalse(Files.exists(output(id)));
                for (var file : List.of("owner.log","peer.log")) assertFalse(Files.readString(root.resolve(file)).contains(secret));
            }
        }
    }

    @Test void firstReadinessIncludesIdentityKeysAndBothEngines() throws Exception {
        try (var node = new Node("startup",database.getJdbcUrl())) {
            var checks = node.health("ready",200).required("checks");
            assertTrue(issuer.keysRequested,"Readiness preceded identity key retrieval");
            var engines = checks.valueStream().filter(check -> "Unify processing engines".equals(check.path("name").asText()))
                    .findFirst().orElseThrow(() -> new AssertionError("Engine startup checks missing: "+checks));
            for (String name : List.of("sqlite","duckdb")) {
                assertFalse(engines.required("data").required(name).asText().isBlank());
            }
        }
    }

    @Test void grantsAndStructureRevisionsAreShared() throws Exception {
        try (var first = new Node("primary",database.getJdbcUrl());
             var second = new Node("peer",database.getJdbcUrl())) {
            var admin = new AdministrationResourceApi(first.client);
            var peer = new AdministrationResourceApi(second.client);
            var readerToken = issuer.jwt("unify",List.of("audit"),120,issuer.issuer);
            var reader = new DesignResourceApi(second.authenticated(readerToken));
            var grant = admin.addGrant(org,new GrantInput().group("audit").role(Role.VIEWER),ns);
            assertNotNull(reader.catalogue(ns,org,null,null,null,null,10,null).getTotal());
            admin.revokeGrant(grant.getId(),org,ns);
            var denied = assertThrows(ApiException.class,
                    () -> reader.catalogue(ns,org,null,null,null,null,10,null));
            assertEquals(403,denied.getCode());
            assertFalse(denied.getResponseBody().contains("total"));

            var workspace = admin.contexts().getFirst().getWorkspace();
            var tag = "\""+workspace.getRevision()+"\"";
            var gate = new CyclicBarrier(2);
            try (var threads = Executors.newVirtualThreadPerTaskExecutor()) {
                var edits = List.of(admin,peer).stream().map(client -> threads.submit(() -> {
                    var name = client == admin ? "Primary" : "Peer";
                    var input = new StructureInput().kind(Kind.WORKSPACE).name(name).description("");
                    gate.await(10,TimeUnit.SECONDS);
                    try {
                        return client.renameStructure(workspace.getId(),Kind.WORKSPACE,org,input,tag).getName();
                    } catch (ApiException conflict) {
                        assertEquals(412,conflict.getCode());
                        return "stale";
                    }
                })).toList();
                var result = List.of(edits.getFirst().get(),edits.getLast().get());
                var winner = admin.contexts().getFirst().getWorkspace();
                assertEquals(workspace.getRevision()+1,winner.getRevision());
                assertEquals(Set.of("stale",winner.getName()),Set.copyOf(result));
                assertEquals(winner,peer.contexts().getFirst().getWorkspace());
            }
        }
    }

    @Test void operationsAlertOnStaleWorkAndUnknownDelivery() throws Exception {
        UUID id;
        try (var feed = new Source(); var node = new Node("monitor",database.getJdbcUrl())) {
            var input = pipeline(node,feed);
            id = node.runs.submitExecution(ns,org,input).getId();
            feed.next().countDown();
            await(node,id,"COMPLETED");
        }
        // Freeze the worker, then vary the same real execution without racing the queue reaper.
        installMonitor();
        assertEquals("UNKNOWN run monitor unavailable",monitor(0,3));
        try (var db = database.createConnection(""); var sql = db.createStatement()) {
            checkAlert(0,"OK queue=0 expired=0 unknown=0");
            assertEquals(1,sql.executeUpdate("update run_record set status='QUEUED', ended_at=null, "
                    +"submitted_at=now()-interval '20 seconds',destination='NOT_STARTED' where id='"+id+"'"));
            checkAlert(0,"OK queue=0 expired=0 unknown=0");
            String job = " where id='"+id+"'";
            sql.executeUpdate("update run_record set submitted_at=now()-interval '2 minutes'"+job);
            checkAlert(2,"CRITICAL queue=1 expired=0 unknown=0");
            sql.executeUpdate("update run_record set status='RUNNING',lease_until=now()-interval '1 second'"+job);
            checkAlert(2,"CRITICAL queue=0 expired=1 unknown=0");
            sql.executeUpdate("update run_record set status='ABANDONED',lease_until=null,ended_at=now(),"
                    +"issue='worker-lease-expired',destination='UNKNOWN'"+job);
            checkAlert(2,"CRITICAL queue=0 expired=1 unknown=1");
            sql.executeUpdate("update run_record set status='FAILED',issue='sensitive-parameters-unavailable',"
                    +"destination='NOT_STARTED'"+job);
            checkAlert(2,"CRITICAL queue=0 expired=1 unknown=0");
            sql.executeUpdate("update run_record set issue=null,destination='UNKNOWN'"+job);
            checkAlert(2,"CRITICAL queue=0 expired=0 unknown=1");
            sql.executeUpdate("update run_record set ended_at=now()-interval '20 minutes'"+job);
            checkAlert(0,"OK queue=0 expired=0 unknown=0");
            sql.executeUpdate("alter table run_record rename to unavailable_run");
            checkAlert(3,"UNKNOWN run monitor unavailable");
        }
    }

    private void checkAlert(int exit, String expected) throws Exception {
        assertEquals(expected,monitor(60,exit));
    }

    @Test void previewHistoryDoesNotBlockOnAnotherDesignReader() throws Exception {
        try (var node = new Node("preview",database.getJdbcUrl());
             var db = database.createConnection("")) {
            var ws = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
            var api = new DesignResourceApi(node.client);
            var reader = api.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER").name("CSV input")
                    .description("").category("Files").connector("CSV")).getId();
            var design = new Design().name("Concurrent preview").description("").readerId(reader).readerVersion(1);
            var draft = api.applyDraft("new:"+UUID.randomUUID(),ws,ns,org,
                    new DraftInput().baseVersion(0).design(design),"\"0\"");
            var input = new PreviewInput().subject(draft.getSubject()).revision(draft.getRevision()).sample("id,name\n001,North\n");
            db.setAutoCommit(false);
            try (var lock = db.prepareStatement("select pg_advisory_xact_lock_shared(1903,hashtext(?))")) {
                lock.setString(1,ns.toString());
                lock.execute();
                // The client has a bounded timeout. Keep the other reader open through the metadata commit.
                var preview = node.runs.previewCsv(ws,ns,org,input);
                assertEquals(input.getSample(),preview.getSample().getCsv());
                assertEquals("PREVIEW",node.runs.getRun(preview.getId(),ns,org).getMode());
            } finally {
                db.rollback();
            }
        }
    }

    @Test void queuedWorkSurvivesDatabaseDisconnectAndOwnerLoss() throws Exception {
        try (var feed = new Source(); var owner = new Node("owner",database.getJdbcUrl());
             var db = java.sql.DriverManager.getConnection(database.getJdbcUrl().replace("/"+database.getDatabaseName(),"/postgres"),
                     database.getUsername(),database.getPassword()); var sql = db.createStatement()) {
            installMonitor();
            var input = pipeline(owner,feed);
            var running = owner.runs.submitExecution(ns,org,input).getId();
            var blocked = feed.next();
            input.submissionKey(UUID.randomUUID());
            var queued = owner.runs.submitExecution(ns,org,input).getId();
            await(owner,queued,"QUEUED");

            // Control the outage from the maintenance database, outside the application pool.
            var name = sql.enquoteIdentifier(database.getDatabaseName(),true);
            sql.execute("alter database "+name+" allow_connections false");
            try {
                try (var rows = sql.executeQuery("select pg_terminate_backend(pid,5000) from pg_stat_activity "
                        +"where datname="+sql.enquoteLiteral(database.getDatabaseName())+" and backend_type='client backend'")) {
                    assertTrue(rows.next(),"Expected an active server connection");
                    do { assertTrue(rows.getBoolean(1)); } while (rows.next());
                }
                checkAlert(3,"UNKNOWN run monitor unavailable");
                owner.health("ready",503);
                owner.health("live",200);
                owner.crash();
            } finally {
                sql.execute("alter database "+name+" allow_connections true");
                blocked.countDown();
            }
            assertFalse(Files.exists(output(running)));
            assertFalse(Files.exists(output(queued)));
            try (var peer = new Node("replacement",database.getJdbcUrl())) {
                peer.health("ready",200);
                assertEquals(queued,peer.runs.submitExecution(ns,org,input).getId());
                var release = feed.next();
                await(peer,queued,"RUNNING");
                release.countDown();
                assertEquals("COMMITTED",await(peer,queued,"COMPLETED").getDestination());
                assertEquals("id,name\n001,North\n",Files.readString(output(queued)));
                assertEquals("worker-lease-expired",await(peer,running,"ABANDONED").getIssue());
                assertFalse(Files.exists(output(running)));
                assertTrue(feed.requests.isEmpty());
                checkAlert(2,"CRITICAL queue=0 expired=1 unknown=0");
            }
        }
    }

    private void reconnectPool(java.sql.Statement sql) throws Exception {
        try (var rows = sql.executeQuery("""
                select pg_terminate_backend(pid,5000) from pg_stat_activity
                where datname=current_database() and pid<>pg_backend_pid() and backend_type='client backend'
                """)) {
            assertTrue(rows.next(),"Expected an active server connection");
            do { assertTrue(rows.getBoolean(1)); } while (rows.next());
        }
    }

    private void awaitReadable(Node node) throws Exception {
        var admin = new AdministrationResourceApi(node.client);
        for (int attempt=0;attempt<20;attempt++) {
            try {
                assertFalse(admin.contexts().isEmpty());
                return;
            } catch (ApiException stale) {
                if (stale.getCode()!=503) throw stale;
                Thread.sleep(100);
            }
        }
        fail("The pool did not regain read access");
    }

    private void assertStoreUnavailable(Node node) throws Exception {
        node.health("live",200);
        var checks = node.health("ready",503).required("checks");
        assertTrue(checks.valueStream().anyMatch(check ->
                "Unify definition store".equals(check.path("name").asText())
                        && "DOWN".equals(check.path("status").asText())),checks::toString);
    }

    @Test void readOnlyStoreWithdrawsFromReadinessUntilWritesRecover() throws Exception {
        try (var node = new Node("readonly",database.getJdbcUrl());
             var db = database.createConnection(""); var sql = db.createStatement()) {
            node.health("ready",200);
            var designs = new DesignResourceApi(node.client);
            var input = new ProviderInput().kind("READER_PROVIDER").name("Import")
                    .description("").category("Files").connector("CSV");
            var alter = "alter database "+sql.enquoteIdentifier(database.getDatabaseName(),true);
            sql.execute(alter+" set default_transaction_read_only=on");
            try {
                reconnectPool(sql);
                awaitReadable(node);
                var rejected = assertThrows(ApiException.class,() -> designs.registerProvider(ns,org,input));
                assertEquals(503,rejected.getCode());
                assertStoreUnavailable(node);
            } finally {
                sql.execute(alter+" reset default_transaction_read_only");
                reconnectPool(sql);
            }
            awaitReadable(node);
            assertNotNull(designs.registerProvider(ns,org,input).getId());
            node.health("ready",200);
        }
    }

    private void useServiceRole(Node node, java.sql.Statement sql) throws Exception {
        // Grant only the operations used by V1. In particular, version and audit rows are immutable.
        sql.execute("create role service_writer");
        sql.execute("grant select on all tables in schema public to service_writer");
        sql.execute("grant insert on role_grant, grant_event, definition, definition_version, dependency_pin, "
                +"organisation, namespace, workspace, draft, workspace_preference, run_record to service_writer");
        sql.execute("grant update on organisation, namespace, workspace, definition, draft, "
                +"workspace_preference, run_record to service_writer");
        sql.execute("grant delete on organisation, namespace, workspace, role_grant, draft, run_record to service_writer");
        sql.execute("grant usage on sequence draft_revision to service_writer");
        sql.execute("alter database "+sql.enquoteIdentifier(database.getDatabaseName(),true)+" set role=service_writer");
        reconnectPool(sql);
        awaitReadable(node);
        node.health("ready",200);
    }

    @Test void readinessRequiresDraftRevisionAllocation() throws Exception {
        try (var node = new Node("draft-revision",database.getJdbcUrl());
             var db = database.createConnection(""); var sql = db.createStatement()) {
            var ws = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
            var api = new DesignResourceApi(node.client);
            var reader = api.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER").name("Draft input")
                    .description("").category("Files").connector("CSV")).getId();
            var subject = "new:"+UUID.randomUUID();
            var input = new DraftInput().baseVersion(0).design(new Design().name("Draft").description("")
                    .readerId(reader).readerVersion(1));
            useServiceRole(node,sql);
            sql.execute("revoke usage on sequence draft_revision from service_writer");
            var rejected = assertThrows(ApiException.class,() -> api.applyDraft(subject,ws,ns,org,input,"\"0\""));
            assertEquals(503,rejected.getCode());
            assertStoreUnavailable(node);
            sql.execute("grant usage on sequence draft_revision to service_writer");
            node.health("ready",200);
            assertEquals(1L,api.applyDraft(subject,ws,ns,org,input,"\"0\"").getRevision(),
                    "Readiness probes must not consume draft revisions");
        }
    }

    @Test void readinessRequiresQueueWritesEvenWhenReadsSucceed() throws Exception {
        try (var feed = new Source(); var node = new Node("privileges",database.getJdbcUrl());
             var db = database.createConnection(""); var sql = db.createStatement()) {
            var input = pipeline(node,feed);
            useServiceRole(node,sql);
            sql.execute("revoke insert on run_record from service_writer");
            var rejected = assertThrows(ApiException.class,() -> node.runs.submitExecution(ns,org,input));
            assertEquals(503,rejected.getCode());
            assertStoreUnavailable(node);
            sql.execute("grant insert on run_record to service_writer");
            node.health("ready",200);
            var id = node.runs.submitExecution(ns,org,input).getId();
            feed.next().countDown();
            assertEquals("COMMITTED",await(node,id,"COMPLETED").getDestination());
        }
    }

    @Test void readinessRequiresTheDefinitionStore() throws Exception {
        try (var primary = new Node("primary",database.getJdbcUrl());
             var db = database.createConnection(""); var sql = db.createStatement()) {
            primary.health("ready",200);
            primary.health("live",200);
            sql.executeUpdate("update flyway_schema_history set success=false where version='1'");
            try {
                primary.health("ready",503);
            } finally {
                sql.executeUpdate("update flyway_schema_history set success=true where version='1'");
            }
            var designs = new DesignResourceApi(primary.client);
            sql.execute("alter table definition_version rename to unavailable_version");
            try {
                primary.health("ready",503);
                primary.health("live",200);
                var failure = assertThrows(ApiException.class,
                        () -> designs.definitions(ns,org,null,null,"PIPELINE",10,null));
                assertEquals(503,failure.getCode());
            } finally {
                sql.execute("alter table unavailable_version rename to definition_version");
            }
            primary.health("ready",200);
            assertTrue(designs.definitions(ns,org,null,null,"PIPELINE",10,null).getEntries().isEmpty());
        }
    }
}
