package dev.mars.unify.server;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.io.File;
import java.nio.file.*;
import java.sql.*;
import java.util.*;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

/** Opt-in rehearsal against the actual pre-consolidation JVM and its original Flyway history. */
class StoreTransferCheck extends PackagedNodes {
    private static final String CSV = "id,name\n001,London\n002,東京\n";
    private static final String HISTORY = "select string_agg(version||':'||checksum,',' order by installed_rank) from flyway_schema_history";

    @Test @Timeout(240)
    void legacyStoreTransfersToFreshV1() throws Exception {
        var previous = Objects.requireNonNull(System.getProperty("unify.legacy.runner"));
        try (var legacy = new PostgreSQLContainer(System.getProperty("unify.legacy.postgres"))) {
            legacy.start();
            var source = legacy.getJdbcUrl();
            var target = database.getJdbcUrl();
            Files.createDirectories(folder());
            Files.writeString(folder().resolve("input.csv"),CSV);
            UUID workspace, run;
            var job = new ExecutionInput().version(1).submissionKey(UUID.randomUUID()).parameters(null);
            try (var node = new Node("historical",source,previous)) {
                workspace = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
                var designs = new DesignResourceApi(node.client);
                var reader = designs.registerProvider(ns,org,new ProviderInput().kind("READER_PROVIDER")
                        .name("Transfer reader").category("Files").description("").connector("CSV")).getId();
                var design = new Design().name("Transfer pipeline").description("v1").readerId(reader).readerVersion(1);
                var request = new DraftInput().baseVersion(0).design(design);
                var draft = designs.applyDraft("new:"+UUID.randomUUID(),workspace,ns,org,request,"\"0\"");
                var saved = designs.saveDraft(draft.getSubject(),workspace,ns,org,
                        new SaveInput().sample(CSV).parameters(null),"\""+draft.getRevision()+"\"");
                job.pipelineId(UUID.fromString(saved.getSubject().substring("pipeline:".length())));
                design.name("Still editing");
                designs.applyDraft("new:"+UUID.randomUUID(),workspace,ns,org,request,"\"0\"");
                run = node.runs.submitExecution(ns,org,job).getId();
                for (int i=0;i<100 && node.runs.getRun(run,ns,org).getEndedAt()==null;i++) Thread.sleep(100);
                assertEquals("COMPLETED",node.runs.getRun(run,ns,org).getStatus());
                assertEquals(CSV,Files.readString(output(run)));
            }
            try (var old = legacy.createConnection(""); var sql = old.createStatement();
                 var fresh = database.createConnection(""); var current = fresh.createStatement()) {
                String history = scalar(sql,HISTORY);
                System.out.println("Historical Flyway versions and checksums "+history);
                sql.execute("insert into workspace_preference(principal,org,ns,ws,layout) select 'transfer-user',org,id,'"
                        +workspace+"','list' from namespace");
                sql.execute("select setval('draft_revision',750),setval('grant_event_seq_seq',900)");
                sql.execute("create role exporter login password 'fixture-only'");
                sql.execute("grant select on all tables in schema public to exporter");
                sql.execute("grant select on all sequences in schema public to exporter");
                String original = snapshot(sql);
                String empty = "select count(*) from pg_tables where schemaname='public'";
                transfer(source,target,"plan",0,"Ready");
                assertEquals("0",scalar(current,empty));
                transfer(source,source,"transfer",1,"empty");
                sql.execute("create database wrong_major");
                var wrong = source.replace("/"+legacy.getDatabaseName(),"/wrong_major");
                transfer(source,wrong,"transfer",1,"PostgreSQL 18");
                sql.execute("update flyway_schema_history set success=false where version='5'");
                transfer(source,target,"transfer",1,"history");
                sql.execute("update flyway_schema_history set success=true where version='5'");
                sql.execute("update run_record set status='QUEUED' where mode='EXECUTION'");
                transfer(source,target,"transfer",1,"active");
                sql.execute("update run_record set status='COMPLETED' where mode='EXECUTION'");
                assertEquals("0",scalar(current,empty));
                sql.execute("update flyway_schema_history set checksum=0 where version='3'");
                transfer(source,target,"transfer",1,"history");
                sql.execute("update flyway_schema_history set checksum=-1572282671 where version='3'");
                sql.execute("alter table draft add column unrecognised text");
                transfer(source,target,"transfer",1,"layout");
                sql.execute("alter table draft drop column unrecognised");
                assertEquals("0",scalar(current,empty));

                // Deliberately violate a late target constraint on a separate disposable copy attempt.
                current.execute("create database rollback_trial");
                var rollback = target.replace("/"+database.getDatabaseName(),"/rollback_trial");
                sql.execute("alter table run_record drop constraint known_engine");
                sql.execute("update run_record set engine='Unsupported' where mode='EXECUTION'");
                transfer(source,rollback,"transfer",1,"23514");
                try (var db = DriverManager.getConnection(rollback,database.getUsername(),database.getPassword());
                     var check = db.createStatement()) {
                    for (var table : List.of("organisation","role_grant","grant_event","definition","definition_version",
                            "draft","dependency_pin","workspace_preference","run_record"))
                        assertEquals("0",scalar(check,"select count(*) from "+table));
                    assertEquals("O",scalar(check,"select tgenabled from pg_trigger where tgname='audit_grant_change'"));
                }
                sql.execute("update run_record set engine='SQLite' where mode='EXECUTION'");
                sql.execute("alter table run_record add constraint known_engine check (engine in ('SQLite','DuckDB'))");
                transfer(source,target,"transfer",0,"Verified");
                assertEquals(original,snapshot(current));
                assertEquals("1",scalar(current,"select string_agg(version,',') from flyway_schema_history where success"));
                transfer(source,target,"transfer",1,"empty");
                assertEquals(original,snapshot(current));
                assertEquals(original,snapshot(sql));
                assertEquals(history,scalar(sql,HISTORY));
                assertEquals("750",scalar(sql,"select last_value from draft_revision"));
                assertEquals("900",scalar(sql,"select last_value from grant_event_seq_seq"));
                try (var node = new Node("current",target)) {
                    node.health("ready",200);
                    var designs = new DesignResourceApi(node.client);
                    assertEquals("Transfer pipeline",designs.loadVersion(job.getPipelineId(),1,ns,org).getName());
                    assertTrue(designs.listDrafts(workspace,ns,org).stream().anyMatch(d -> d.getDesign().getName().equals("Still editing")));
                    assertEquals("COMMITTED",node.runs.getRun(run,ns,org).getDestination());
                    assertEquals(run,node.runs.submitExecution(ns,org,job).getId());
                    assertEquals("1",scalar(current,"select count(*) from run_record where mode='EXECUTION'"));
                    assertEquals("751",scalar(current,"select nextval('draft_revision')"));
                    new AdministrationResourceApi(node.client).addGrant(org,new GrantInput().group("after").role(Role.VIEWER),ns);
                    assertEquals("901",scalar(current,"select max(seq) from grant_event"));
                    var next = node.runs.submitExecution(ns,org,job.submissionKey(UUID.randomUUID())).getId();
                    assertNotEquals(run,next);
                    for (int i=0;i<150 && node.runs.getRun(next,ns,org).getEndedAt()==null;i++) Thread.sleep(100);
                    assertEquals("COMMITTED",node.runs.getRun(next,ns,org).getDestination());
                    assertEquals(CSV,Files.readString(output(next)));
                    assertEquals(CSV,Files.readString(output(run)));
                    assertEquals(original,snapshot(sql));
                }
            }
        }
    }

    @Test @Timeout(240)
    void eachEarlierMigrationPrefixTransfers() throws Exception {
        Path app = Path.of(System.getProperty("unify.legacy.runner")).getParent().resolve("app");
        var scripts = Files.createDirectory(root.resolve("historical-sql"));
        try (var jars = Files.list(app);
             var zip = new java.util.zip.ZipFile(jars.filter(p -> p.toString().endsWith(".jar")).findFirst().orElseThrow().toFile())) {
            var migrations = zip.stream().filter(e -> e.getName().matches("db/migration/V[1-5]__\\w+\\.sql")).toList();
            assertEquals(5,migrations.size());
            for (var script : migrations) {
                try (var stream = zip.getInputStream(script)) {
                    Files.copy(stream,scripts.resolve(Path.of(script.getName()).getFileName()));
                }
            }
        }
        try (var legacy = new PostgreSQLContainer(System.getProperty("unify.legacy.postgres"))) {
            legacy.start();
            try (var db = legacy.createConnection(""); var sql = db.createStatement();
                 var server = database.createConnection(""); var admin = server.createStatement()) {
                sql.execute("create role exporter login password 'fixture-only'");
                for (int version=1;version<=4;version++) {
                    Flyway.configure().dataSource(legacy.getJdbcUrl(),legacy.getUsername(),legacy.getPassword())
                            .locations("filesystem:"+scripts).target(Integer.toString(version)).load().migrate();
                    if (version==1) {
                        sql.execute("insert into organisation(id,name) values ('"+org+"','Earlier')");
                        sql.execute("insert into namespace(id,org,name) values ('"+ns+"','"+org+"','Source')");
                        sql.execute("insert into workspace(id,org,name) values ('"+ns+"','"+org+"','Edit')");
                        sql.execute("insert into draft(org,ns,ws,subject,revision,name,description,dirty,updated_by) "
                                +"select org,id,id,'new:1',9,'Edited','Before recipes',true,'author' from namespace");
                    }
                    if (version==2) sql.execute("insert into definition(id,ns,kind,name) "
                            +"select id,id,'READER_PROVIDER','Reader' from namespace; "
                            +"insert into definition_version(ns,definition_id,version,envelope,sha256,created_by) "
                            +"select id,id,1,'{}',repeat('0',64),'author' from namespace; "
                            +"insert into run_record(id,org,ns,mode,actor,reader_id,reader_version,"
                            +"draft_revision,status,ended_at) select gen_random_uuid(),org,id,'PREVIEW','author',"
                            +"id,1,9,'COMPLETED',now() from namespace");
                    sql.execute("grant select on all tables in schema public to exporter");
                    sql.execute("grant select on all sequences in schema public to exporter");
                    String name = "prefix"+version;
                    admin.execute("create database "+name);
                    String target = database.getJdbcUrl().replace("/"+database.getDatabaseName(),"/"+name);
                    transfer(legacy.getJdbcUrl(),target,"transfer",0,"Verified");
                    try (var dest = DriverManager.getConnection(target,database.getUsername(),database.getPassword());
                         var copy = dest.createStatement()) {
                        assertEquals("Edited",scalar(copy,"select name from draft where recipe is null"));
                        assertEquals("10",scalar(copy,"select nextval('draft_revision')"));
                        assertEquals(version==1 ? "0" : "1",scalar(copy,"select count(*) from run_record where skipped=0 "
                                +"and output_format='CSV' and output_name is null and stage_rows='{}' and join_counts='[]'"));
                    }
                }
            }
        }
    }

    private static String scalar(Statement sql, String query) throws SQLException {
        try (var rows = sql.executeQuery(query)) {
            assertTrue(rows.next());
            return rows.getString(1);
        }
    }

    private static String snapshot(Statement sql) throws SQLException {
        var result = new StringBuilder();
        for (String table : List.of("organisation","namespace","workspace","role_grant","grant_event","definition",
                "definition_version","dependency_pin","draft","workspace_preference")) {
            result.append(scalar(sql,"select jsonb_agg(to_jsonb(t) order by to_jsonb(t)) from "+table+" t"));
        }
        return result.append(scalar(sql,"select jsonb_agg(to_jsonb(t) - array['pipeline_name','repeat_of','stage_rows',"
                +"'join_counts','queued_parameters','parameter_digest'] order by id) from run_record t")).toString();
    }

    private void transfer(String source, String target, String mode, int expected, String message) throws Exception {
        String cp = String.join(File.pathSeparator,"target/quarkus-app/app/*","target/quarkus-app/lib/main/*",
                "target/quarkus-app/lib/boot/*");
        var builder = new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","java").toString(),
                "-cp",cp,"dev.mars.unify.postgres.StoreTransfer",mode);
        builder.environment().putAll(Map.of("UNIFY_SOURCE_DB_URL",source,"UNIFY_SOURCE_DB_USER","exporter",
                "UNIFY_SOURCE_DB_PASSWORD","fixture-only","UNIFY_TARGET_DB_URL",target,
                "UNIFY_TARGET_DB_USER",database.getUsername(),"UNIFY_TARGET_DB_PASSWORD",database.getPassword()));
        var log = root.resolve("transfer.log");
        var process = builder.redirectErrorStream(true).redirectOutput(log.toFile()).start();
        try {
            assertTrue(process.waitFor(40,TimeUnit.SECONDS));
            var report = Files.readString(log);
            assertFalse(report.contains("fixture-only") || report.contains("東京"));
            assertEquals(expected,process.exitValue(),report);
            assertTrue(report.contains(message),report);
        } finally { if (process.isAlive()) process.destroyForcibly(); }
    }
}
