package dev.mars.unify.postgres;

import dev.mars.jtable.core.schema.LogicalType;
import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Lock;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Recipe.*;
import org.junit.jupiter.api.*;
import org.postgresql.ds.PGSimpleDataSource;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class QueueTransactionIT {
    private final UUID org = UUID.randomUUID(), ns = UUID.randomUUID();
    private final UUID reader = UUID.randomUUID(), pipeline = UUID.randomUUID();
    private final Actor actor = new Actor(new HostContext.Principal("operator","Operator"),Set.of("ops"));
    private final Scope scope = new Scope(org,ns,null);
    private final List<RunParameter> parameters = List.of(new RunParameter("Report","label","private-canary"));
    private final PostgreSQLContainer database = new PostgreSQLContainer("postgres:18.6-alpine");
    private PostgresConfiguration store;
    private Version version;

    @BeforeEach void setup() throws Exception {
        database.start();
        var source = new PGSimpleDataSource();
        source.setURL(database.getJdbcUrl());
        source.setUser(database.getUsername());
        source.setPassword(database.getPassword());
        try (var db = source.getConnection(); var sql = db.createStatement()) {
            sql.execute(Files.readString(Path.of("src/main/resources/db/migration/V1__configuration.sql")));
        }
        store = new PostgresConfiguration(source);
        store.initialize(org,ns,"ops");
        try (var db = source.getConnection(); var sql = db.prepareStatement("""
                with d as (insert into definition(id,ns,kind,name) values (?,?,?,?) returning ns,id)
                insert into definition_version(ns,definition_id,version,envelope,sha256,created_by)
                select ns,id,1,'{}',repeat('a',64),'operator' from d
                """)) {
            for (var id : List.of(reader,pipeline)) {
                sql.setObject(1,id);
                sql.setObject(2,ns);
                sql.setString(3,id.equals(reader) ? "READER_PROVIDER" : "PIPELINE");
                sql.setString(4,id.equals(reader) ? "Input" : "Example");
                assertEquals(1,sql.executeUpdate());
            }
        }
        var binding = new Binding("Orders",reader,1,List.of(new Field("id", LogicalType.INT32,false)));
        var parameter = new Parameter("label",LogicalType.STRING,null,true);
        var report = new Stage(StageKind.OUTPUT,"Report",List.of("Orders"),"select ? as label from Orders",
                false,null,null,List.of(parameter),null);
        version = new Version(pipeline,1,"PIPELINE","Example","","","",reader,1,"operator",null,
                new Recipe("sqlite",List.of(binding),List.of(report)),null,null);
    }

    @AfterEach void stop() { database.close(); }

    private UUID enqueue() {
        return store.transaction(actor,Lock.DESIGN,ns,tx ->
                Result.ok(tx.enqueue(scope,actor,UUID.randomUUID(),version,parameters,null))).orElseThrow().id();
    }

    private void retry(UUID id) {
        var queued = store.transaction(actor,Lock.READ,ns,tx -> Result.ok(tx.run(ns,id))).orElseThrow();
        assertEquals("QUEUED",queued.status());
        var claim = store.transaction(actor,Lock.WORKER,null,tx -> Result.ok(tx.claim())).orElseThrow();
        assertNotNull(claim,"A rolled-back claim must retain its inputs");
        assertEquals(id,claim.run().id());
        assertEquals(parameters,claim.parameters());
        assertNull(store.transaction(actor,Lock.WORKER,null,tx -> Result.ok(tx.claim())).orElseThrow());
    }

    @Test void failedCommitKeepsInputsForTheNextClaim() throws Exception {
        var id = enqueue();
        try (var db = database.createConnection(""); var sql = db.createStatement()) {
            sql.execute("""
                    create function abort_claim() returns trigger language plpgsql as $$
                    begin raise exception 'injected commit failure'; end $$;
                    create constraint trigger reject_claim after update on run_record
                    deferrable initially deferred for each row when (new.status='RUNNING')
                    execute function abort_claim()
                    """);
            var failed = store.transaction(actor,Lock.WORKER,null,tx -> {
                var claim = tx.claim();
                assertEquals(id,claim.run().id());
                assertEquals(parameters,claim.parameters());
                return Result.ok(claim);
            });
            assertInstanceOf(Result.Unavailable.class,failed);
            sql.execute("drop trigger reject_claim on run_record");
        }
        retry(id);
    }

    @Test void rolledBackCancellationAndReapKeepTheQueuedInputs() {
        var id = enqueue();
        var outcome = store.transaction(actor,Lock.WORKER,null,tx -> {
            assertEquals("CANCELLED",tx.cancel(ns,id).status());
            tx.reap();
            return Result.unavailable("injected rollback");
        });
        assertInstanceOf(Result.Unavailable.class,outcome);
        retry(id);
    }

    @Test void aConcurrentWorkerCannotConsumeTheUncommittedClaim() throws Exception {
        var id = enqueue();
        try (var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var first = store.transaction(actor,Lock.WORKER,null,tx -> {
                var claim = tx.claim();
                assertEquals(id,claim.run().id());
                var peer = pool.submit(() -> store.transaction(actor,Lock.WORKER,null,
                        other -> Result.ok(other.claim())).orElseThrow());
                assertNull(assertDoesNotThrow(() -> peer.get(5,java.util.concurrent.TimeUnit.SECONDS)));
                return Result.ok(claim);
            }).orElseThrow();
            assertEquals(parameters,first.parameters());
            assertNull(store.transaction(actor,Lock.WORKER,null,tx -> Result.ok(tx.claim())).orElseThrow());
        }
    }

    @Test void aCommittedBatchCancellationFreesEverySlot() {
        store.transaction(actor,Lock.DESIGN,ns,tx -> {
            var ids = new ArrayList<UUID>();
            for (int i=0; i<64; i++)
                ids.add(tx.enqueue(scope,actor,UUID.randomUUID(),version,parameters,null).id());
            for (var id : ids) assertEquals("CANCELLED",tx.cancel(ns,id).status());
            return Result.ok(true);
        }).orElseThrow();
        verifyCapacity();
    }

    @Test void aRolledBackBatchReleasesEveryReservation() {
        var result = store.transaction(actor,Lock.DESIGN,ns,tx -> {
            for (int i=0; i<64; i++)
                assertNotNull(tx.enqueue(scope,actor,UUID.randomUUID(),version,parameters,null));
            return Result.unavailable("injected rollback");
        });
        assertInstanceOf(Result.Unavailable.class,result);
        verifyCapacity();
    }

    private void verifyCapacity() {
        store.transaction(actor,Lock.DESIGN,ns,tx -> {
            for (int i=0; i<64; i++)
                assertNotNull(tx.enqueue(scope,actor,UUID.randomUUID(),version,parameters,null),"Lost capacity at "+i);
            return Result.ok(true);
        }).orElseThrow();
    }
}
