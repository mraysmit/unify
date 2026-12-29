# Transfer an earlier Unify store to PostgreSQL 18

Use this procedure for an offline upgrade from the historical Flyway chain. The [transfer command](../unify-server/src/main/java/dev/mars/unify/postgres/StoreTransfer.java) is included in the existing JVM package. The current service and destination require PostgreSQL 18. The historical V1 at `357f350` required PostgreSQL 19. Keep the historical server and its database separate from the new deployment.

## Supported sources

The command accepts a contiguous, successful sequence starting at the historical V1 and ending at any of these five versions. It compares the Flyway versions, migration types, checksums and application table layouts. These are the scripts recorded in Git before consolidation.

| Version | Script | Flyway checksum |
|---|---|---:|
| 1 | `V1__configuration.sql` | 665803695 |
| 2 | `V2__runs.sql` | 416848955 |
| 3 | `V3__processing.sql` | -1572282671 |
| 4 | `V4__connector_results.sql` | -1620705062 |
| 5 | `V5__output_name.sql` | -743870436 |

A store already using the current consolidated V1 follows the normal [backup and rollback procedure](API_SMOKE_TESTS.md#multi-instance-recovery-and-readiness). For any other history, including an unrecognized checksum or additional migration, stop and identify the original scripts and data model. Do not change checksums, repair the history to force a match or point the current application at the historical database.

## Prepare the databases

1. Rehearse on a restored copy. Back up the database and namespace files separately. Record the issuer, organisation and namespace IDs, grants, credential references and external destinations.
2. For cutover, stop new submissions, drain or cancel all pending work and stop every writer. Reconcile uncertain destinations. Leave the source offline for the entire transfer and verification. A read-only snapshot cannot include later changes.
3. Provide a source login with schema usage and SELECT on the application tables, `flyway_schema_history`, `draft_revision` and `grant_event_seq_seq`. The command reads the source in a repeatable-read, read-only transaction. The login must see all records.
4. Create a dedicated empty PostgreSQL 18 database. Both stores must use the `public` schema. Use the new database owner for the destination. Do not start Unify there first. Startup seeds the empty store and the transfer will refuse a populated target.
5. Supply the following variables through deployment secrets. Use direct JDBC endpoints and keep credentials out of URLs, logs and shell history.

| Historical source | New destination |
|---|---|
| `UNIFY_SOURCE_DB_URL` | `UNIFY_TARGET_DB_URL` |
| `UNIFY_SOURCE_DB_USER` | `UNIFY_TARGET_DB_USER` |
| `UNIFY_SOURCE_DB_PASSWORD` | `UNIFY_TARGET_DB_PASSWORD` |

## Plan and transfer

From the repository root after packaging, use JDK 25. For an extracted distribution, set `$app` to the directory containing `quarkus-run.jar`.

```powershell
$app = (Resolve-Path unify-server/target/quarkus-app).Path
$cp = @("$app/app/*", "$app/lib/main/*", "$app/lib/boot/*") -join [IO.Path]::PathSeparator
java -cp $cp dev.mars.unify.postgres.StoreTransfer plan
```

Check the reported source version, table counts, endpoint selection and backup. Planning leaves the destination untouched. Run the transfer as a separate step once the counts agree.

```powershell
java -cp $cp dev.mars.unify.postgres.StoreTransfer transfer
```

The command repeats preflight, applies the packaged V1 using Flyway and streams PostgreSQL text COPY data directly between the two connections. It copies the grant audit once, preserves immutable versions and pins, and restarts both sequences beyond previously allocated and retained values. Historical run fields that did not exist use the new schema defaults. No retention policies are enabled. The source Flyway history stays behind.

The command compares the SHA-256 digest of the ordered source and destination COPY streams for each transferred column set and checks the inserted and exported row counts. It validates deferred foreign keys before committing the data. Exit 0 with a verified row count indicates a successful transfer. Exit 1 indicates refusal or failure and exit 2 indicates incorrect command usage.

## Verify and recover

- Check database counts against the plan, one successful Flyway V1 and the expected high-water marks for audit and draft revisions. Start one instance on the new database with the original issuer and IDs. Check readiness, roles, saved versions, dependency pins, unfinished drafts, preferences and history.
- Reconnect namespace storage and credentials separately. The command transfers database rows only. Samples held in memory, files, credentials and external writes cannot be recovered from this copy. Use a controlled destination for a new execution. Reusing a retained submission key with identical inputs must return the original run.
- A failed data copy rolls back its application rows and temporary audit trigger change. Flyway commits its baseline separately. Inspect the target after any error, particularly a lost connection during commit. Use another empty database for a retry. Keep the historical database intact.
- Before admitting new work, rollback consists of stopping the new instance and returning to the original application and source database. Once the new store accepts writes, reconcile the differences and any external publication before switching back. Never replay executions automatically.

See the [migration rehearsal](API_SMOKE_TESTS.md#historical-store-transfer) for an isolated verification procedure.
