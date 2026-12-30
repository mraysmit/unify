package dev.mars.unify.postgres;

import org.junit.jupiter.api.Test;
import org.testcontainers.postgresql.PostgreSQLContainer;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.SQLException;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

class CatalogueQueryIT {
    private static final int SIZE = 2500;

    @Test void newlyImportedNamespaceDoesNotRescanVersionsForEveryProvider() throws Exception {
        try (var database = new PostgreSQLContainer("postgres:18.6-alpine")) {
            // Reproduce the interval after an import but before the next automatic ANALYZE.
            database.withCommand("postgres","-c","autovacuum=off");
            database.start();
            try (var db = database.createConnection(""); var sql = db.createStatement()) {
                sql.execute(Files.readString(Path.of("src/main/resources/db/migration/V1__configuration.sql")));
                sql.execute("insert into organisation(id,name) values(gen_random_uuid(),'Test')");
                populate(db,"Existing");
                sql.execute("analyze definition, definition_version");
                var ns = populate(db,"Imported");
                db.setAutoCommit(false);
                try {
                    var session = new PgSession(db,new PendingInputs());
                    var page = session.list(ns,true,"","","Files",Set.of("H2","SQLITE","ORACLE","SQLSERVER"),null,50);
                    assertEquals(1,page.total());
                    assertEquals(Map.of("Files",1L),page.categoryTotals());
                    assertEquals(List.of("Ledger 1"),page.entries().stream().map(e -> e.name()).toList());
                    // Allow both queries (count and page) to read both namespaces several times.
                    // Transaction-local counters exclude fixture inserts and other connections.
                    try (var rows = sql.executeQuery("""
                            select relname,seq_tup_read+idx_tup_fetch from pg_stat_xact_user_tables
                            where relname in ('definition','definition_version')
                            """)) {
                        int tables = 0;
                        while (rows.next()) {
                            tables++;
                            long read = rows.getLong(2);
                            var measurement = rows.getString(1)+" read "+read+" rows";
                            System.out.println(measurement);
                            assertTrue(read>0 && read<=16L*SIZE,measurement);
                        }
                        assertEquals(2,tables);
                    }
                } finally {
                    db.rollback();
                }
            }
        }
    }

    private static UUID populate(Connection db, String name) throws SQLException {
        var ns = UUID.randomUUID();
        try (var seed = db.prepareStatement("""
                with space as (
                    insert into namespace(id,org,name) select ?,id,? from organisation returning id
                ), providers as (
                    insert into definition(id,ns,kind,name)
                    select gen_random_uuid(),space.id,'READER_PROVIDER','Ledger '||n
                    from space,generate_series(1,?) n returning ns,id,name
                )
                insert into definition_version(ns,definition_id,version,envelope,sha256,created_by)
                select ns,id,1,jsonb_build_object('body',jsonb_build_object('category','Files',
                    'connector',case when name='Ledger 1' then 'H2' else 'CSV' end)),
                    repeat('a',64),'fixture' from providers
                """)) {
            seed.setObject(1,ns);
            seed.setString(2,name);
            seed.setInt(3,SIZE);
            assertEquals(SIZE,seed.executeUpdate());
        }
        return ns;
    }
}
