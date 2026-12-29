package dev.mars.unify.postgres;

import org.flywaydb.core.Flyway;
import org.postgresql.PGConnection;
import org.postgresql.copy.PGCopyInputStream;

import java.io.OutputStream;
import java.security.*;
import java.sql.*;
import java.util.*;

/** Offline copy from the historical public schema to a dedicated, empty PostgreSQL 18 database. */
public final class StoreTransfer {
    private StoreTransfer() {}

    // Flyway checksums from the published migration chain at 357f350, in installation order.
    private static final int[] LEGACY = {665803695,416848955,-1572282671,-1620705062,-743870436};

    private record Table(String name, String key, String columns) {
        String export() {
            return "COPY (SELECT "+columns+" FROM public."+name+" ORDER BY "+key+") TO STDOUT WITH (ENCODING 'UTF8')";
        }
    }

    private static List<Table> tables(int version) {
        var tables = new ArrayList<>(List.of(
                new Table("organisation","id","id,name,description,revision"),
                new Table("namespace","id","id,org,name,description,revision"),
                new Table("workspace","id","id,org,name,description,revision"),
                new Table("role_grant","id","id,org,ns,group_name,role_name"),
                new Table("grant_event","seq","seq,org,ns,grant_id,group_name,role_name,event,actor,changed_at"),
                new Table("definition","id","id,ns,kind,name,latest,revision,retired_at"),
                new Table("definition_version","ns,definition_id,version",
                        "ns,definition_id,version,envelope,sha256,note,created_at,created_by"),
                new Table("dependency_pin","ns,owner_id,owner_version,position",
                        "ns,owner_id,owner_version,position,target_id,target_version"),
                new Table("draft","ws,ns,subject collate \"C\"",
                        "org,ns,ws,subject,base_id,base_version,revision,name,description,reader_id,reader_version,"
                        +"dirty,updated_by,updated_at"+(version>=3 ? ",recipe" : "")),
                new Table("workspace_preference","principal collate \"C\",ws,ns",
                        "principal,org,ns,ws,layout,revision,changed_at")));
        if (version>=2) tables.add(new Table("run_record","id",
                "id,org,ns,mode,actor,actor_groups,submission,pipeline_id,pipeline_version,reader_id,reader_version,"
                +"draft_revision,status,destination,engine,engine_version,records_read,records_written,rejected,issue,"
                +"submitted_at,started_at,ended_at,cancel_requested,publishing,claim,lease_until"
                +(version>=4 ? ",skipped,output_format,replaces,phase" : "")+(version>=5 ? ",output_name" : "")));
        return tables;
    }

    public static void main(String[] args) {
        if (args.length!=1 || !Set.of("plan","transfer").contains(args[0])) {
            System.err.println("Usage: StoreTransfer plan|transfer");
            System.exit(2);
        }
        try {
            execute(args[0].equals("transfer"));
        } catch (Refusal refused) {
            System.err.println(refused.getMessage());
            System.exit(1);
        } catch (Exception failure) {
            // JDBC exceptions may contain endpoint details, credentials or a complete rejected row.
            String state = failure instanceof SQLException sql ? " SQLSTATE "+sql.getSQLState() : "";
            System.err.println("Transfer failed"+state+". Keep the source offline and inspect the destination before retrying.");
            System.exit(1);
        }
    }

    private static String setting(String key) {
        var value = System.getenv("UNIFY_"+key);
        if (value==null || value.isBlank()) throw new Refusal("Missing UNIFY_"+key);
        return value;
    }

    private static void execute(boolean apply) throws Exception {
        var url = setting("TARGET_DB_URL");
        var user = setting("TARGET_DB_USER");
        var password = setting("TARGET_DB_PASSWORD");
        try (var source = DriverManager.getConnection(setting("SOURCE_DB_URL"),setting("SOURCE_DB_USER"),setting("SOURCE_DB_PASSWORD"));
             var target = DriverManager.getConnection(url,user,password)) {
            source.setReadOnly(true);
            source.setTransactionIsolation(Connection.TRANSACTION_REPEATABLE_READ);
            source.setAutoCommit(false);
            try (var old = source.createStatement(); var fresh = target.createStatement()) {
                if (number(fresh,"select count(*) from pg_catalog.pg_class where relnamespace='public'::regnamespace")!=0)
                    throw new Refusal("Target public schema must be empty");
                if (target.getMetaData().getDatabaseMajorVersion()!=18) throw new Refusal("Target requires PostgreSQL 18");
                configure(old);
                int version = history(old);
                var tables = tables(version);
                inspect(old,tables,version);
                long grant = next(old,"grant_event_seq_seq","grant_event","seq");
                long draft = next(old,"draft_revision","draft","revision");
                System.out.println("Ready to transfer historical V"+version+" to a fresh PostgreSQL 18 baseline");
                if (!apply) return;

                // Flyway owns its own transaction. A failed import can leave a schema but no copied data.
                Flyway.configure().dataSource(url,user,password).defaultSchema("public").cleanDisabled(true)
                        .locations("classpath:db/migration").load().migrate();
                target.setAutoCommit(false);
                try {
                    configure(fresh);
                    for (var table : tables) {
                        fresh.execute("lock table public."+table.name+" in access exclusive mode");
                        if (number(fresh,"select count(*) from public."+table.name)!=0)
                            throw new Refusal("Target tables must be empty");
                    }
                    // Preserve the recorded audit trail once. Keep constraints and immutability triggers enabled.
                    fresh.execute("alter table public.role_grant disable trigger audit_grant_change");
                    long rows = 0;
                    for (var table : tables) rows+=copy(source,target,table);
                    fresh.execute("alter table public.role_grant enable trigger audit_grant_change");
                    fresh.execute("set constraints all immediate");
                    fresh.execute("alter sequence public.grant_event_seq_seq restart with "+grant);
                    fresh.execute("alter sequence public.draft_revision restart with "+draft);
                    target.commit();
                    System.out.println("Verified and committed "+rows+" rows across "+tables.size()+" tables");
                } catch (Exception failure) {
                    target.rollback();
                    throw failure;
                }
            } finally { source.rollback(); }
        }
    }

    private static void configure(Statement sql) throws SQLException {
        sql.execute("set local search_path=pg_catalog,public");
        sql.execute("set local row_security=off");
        sql.execute("set local timezone='UTC'");
        sql.execute("set local datestyle='ISO,YMD'");
        sql.execute("set local lock_timeout='5s'");
    }

    private static int history(Statement sql) throws SQLException {
        int applied = 0;
        try (var rows = sql.executeQuery("select version,checksum,success,type from public.flyway_schema_history order by installed_rank")) {
            while (rows.next()) {
                if (applied>=LEGACY.length || !Integer.toString(applied+1).equals(rows.getString(1))
                        || rows.getInt(2)!=LEGACY[applied] || !rows.getBoolean(3) || !"SQL".equals(rows.getString(4)))
                    throw new Refusal("Unsupported or failed Flyway history");
                applied++;
            }
        }
        if (applied==0) throw new Refusal("Empty Flyway history");
        return applied;
    }

    private static void inspect(Statement sql, List<Table> tables, int version) throws SQLException {
        var expected = new HashMap<String,String>();
        for (var table : tables) expected.put(table.name,table.columns);
        try (var rows = sql.executeQuery("""
                select c.relname,string_agg(a.attname,',' order by a.attnum)
                from pg_class c join pg_attribute a on a.attrelid=c.oid
                where c.relnamespace='public'::regnamespace and c.relkind in ('r','p','f')
                    and c.relname<>'flyway_schema_history' and a.attnum>0 and not a.attisdropped
                group by c.relname
                """)) {
            while (rows.next()) {
                if (!rows.getString(2).equals(expected.remove(rows.getString(1))))
                    throw new Refusal("Unexpected source table or column layout");
            }
        }
        if (!expected.isEmpty()) throw new Refusal("Missing source tables");
        if (version>=2 && number(sql,"select count(*) from public.run_record where status in ('QUEUED','RUNNING')")!=0)
            throw new Refusal("Drain active jobs before transfer");
        for (var table : tables) {
            long count = number(sql,"select count(*) from public."+table.name);
            System.out.println(table.name+" "+count);
        }
    }

    private static long number(Statement sql, String query) throws SQLException {
        try (var row = sql.executeQuery(query)) {
            if (!row.next()) throw new Refusal("Missing store metadata");
            return row.getLong(1);
        }
    }

    private static long next(Statement sql, String sequence, String table, String column) throws SQLException {
        // Deleted drafts and rolled back inserts can leave a sequence ahead of the largest retained value.
        return number(sql,"select greatest(last_value+is_called::int,(select max("+column+")+1 from public."
                +table+")) from public."+sequence);
    }

    private static long copy(Connection source, Connection target, Table table) throws Exception {
        var input = MessageDigest.getInstance("SHA-256");
        var output = MessageDigest.getInstance("SHA-256");
        var manager = target.unwrap(PGConnection.class).getCopyAPI();
        long inserted;
        try (var stream = new PGCopyInputStream(source.unwrap(PGConnection.class),table.export());
             var data = new DigestInputStream(stream,input)) {
            inserted = manager.copyIn("COPY public."+table.name+" ("+table.columns+") FROM STDIN WITH (ENCODING 'UTF8')",data);
        }
        long verified = manager.copyOut(table.export(),new DigestOutputStream(OutputStream.nullOutputStream(),output));
        if (inserted!=verified || !MessageDigest.isEqual(input.digest(),output.digest()))
            throw new Refusal("Verification failed for "+table.name);
        return inserted;
    }

    private static final class Refusal extends RuntimeException {
        Refusal(String reason) { super(reason); }
    }
}
