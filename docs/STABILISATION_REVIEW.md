# Stabilisation review · 30 December 2026

Feature development is paused. The review starts from `a100ea2` on `master`. The release criteria remain in [P07 acceptance](RELEASE_ACCEPTANCE.md). All fault injection uses isolated fixtures. No production database, broker or delivery endpoint is involved.

## Findings and regression tests

| Area | Reproduction before the change | Expected behaviour after the change |
| --- | --- | --- |
| Claim durability | A deferred PostgreSQL trigger rejected a claim at commit. The row was still queued but the next claim returned no job because the first attempt had consumed its private inputs. | The row lock selects one worker. SQL commit releases the inputs from the owner. Rollback leaves the same ID and values available to a retry. |
| Cancellation and recovery | After cancellation and a sweep in a transaction that rolled back, the queued row had lost its inputs. | The sweep schedules removal for commit. Rollback keeps the inputs. |
| Queue capacity | A transaction reserving 64 slots and rolling back released only its last reservation. Committing a batch of cancellations also failed to release every slot. Both tests could reserve only one slot afterwards. | Completion accounts for every affected ID. All 64 slots can be reused after either outcome. |
| HTTP configuration | Named endpoints and deployment properties accepted port zero and ports above 65535. The generated client saved an unusable connection. | The host and server share origin validation. Omitted ports use the scheme default. Explicit ports range from 1 to 65535. An invalid location returns 422 before persistence or network access. |
| Lease expiry during a row lock | A worker reached an unchanged but locked row before expiry. Once the lock cleared, PostgreSQL accepted a late request to publish, a late completion or renewal of an expired sensitive job. Each case failed its own regression test. | Lock the matching row before checking the database clock. Reject late publication and completion. The reaper reports `NOT_STARTED` before publication and `UNKNOWN` after publication began. Expired sensitive jobs fail and release their reserved inputs. |
| Catalogue after bulk import | The full regression timed out at 10 seconds on `connector=JDBC&category=Files`. A PostgreSQL 18 plan showed the same namespace scanned once per provider. With 2,500 imported providers, the count and page read 12,501,112 version rows for one match. | A lateral lookup uses the complete latest-version key for each definition. The same regression read 7,500 version rows. It checks the matching name, total, category counts and work on both tables. The original HTTP smoke scenario passed in 0.888 seconds with its timeout unchanged. |
| Concurrent preview history | With another reader holding a shared namespace lock, the generated client timed out after 10 seconds in `previewCsv`. Recording a preview requested an exclusive design lock. | The server holds a shared lock through the permission check, revision check and independent history insert. Another reader can stay open while the API returns the sample and the client reads back the committed preview. |
| Packaged coverage | The aggregate reported zero of 190 lines across three REST resources. Quarkus adds parameter converters and injection code after compilation. | The aggregate uses a reporting copy of the API classes with the packaged transformations. The same execution data covered 178 of 190 lines. The set of 362 measured classes stayed identical and the other 359 line counts were unchanged. |
| Proxy cancellation setup | The separate proxy test returned 422 during sample upload. It ran the deliberately slow query before the client had an opportunity to cancel it. | Validate the Notes binding at upload. The subsequent full preview must emit progress and report cancellation through the proxy. Owner loss must invalidate the handle. A replacement sample must produce the expected result. The 10-second application deadline is unchanged. |
| Workbench ownership | A loopback server sent a 503 header and part of a response without ending it. Configuration loading and run progress both rejected the request but left the response open. | Both paths cancel the unread body. The server observes a disconnect while the caller receives the original error. |

[QueueTransactionIT](../unify-server/src/test/java/dev/mars/unify/postgres/QueueTransactionIT.java) uses the real V1 migration, JDBC transactions, a deferred trigger, a second claimant and capacity checks. [RunQueries](../unify-server/src/main/java/dev/mars/unify/postgres/RunQueries.java) records both reservations and releases for the current transaction. [PendingInputs](../unify-server/src/main/java/dev/mars/unify/postgres/PendingInputs.java) holds immutable values in the owning process. The PostgreSQL row and its submission key are the durable queue. The process-local values never become a durable message payload. An owner that disappears cannot supply those values again. A lease expiry fails that job without replay.

The expiry tests use separate PostgreSQL sessions. One holds `FOR UPDATE` without changing the row. The test checks `pg_locks` and `pg_blocking_pids` to prove the operation was waiting before expiry, then waits for the database clock to cross the deadline and releases the lock. A timeout or a worker that starts too late fails the test. Changing the row while holding it could force a fresh predicate check and hide the defect.

[EndpointTest](../unify-core/src/test/java/dev/mars/jtable/pipeline/execution/EndpointTest.java), [ConnectorsTest](../unify-server/src/test/java/dev/mars/unify/server/ConnectorsTest.java) and [PackagedWorkbenchIT](../unify-server/src/test/java/dev/mars/unify/server/PackagedWorkbenchIT.java) cover the same port rules. The [transport fixture](../unify-ui/tests/transport.test.ts) observes the server end of an unfinished response. Its cleanup runs after the disconnect assertion.

[ClusterIT](../unify-server/src/test/java/dev/mars/unify/server/ClusterIT.java) holds an independent PostgreSQL reader open through preview history retrieval. A separate scenario blocks a live HTTP source, queues a second submission, disables new connections to the disposable database and terminates the server's database sessions. It checks monitor exit 3, readiness 503 and liveness 200, then kills the worker. After reconnecting, a replacement process completes the queued submission once with the original ID. The interrupted job expires without an output or replay and the monitor reports one expired lease with exit 2.

[CatalogueQueryIT](../unify-server/src/test/java/dev/mars/unify/postgres/CatalogueQueryIT.java) collects statistics in an existing namespace before importing another. Automatic statistics updates are disabled only in the disposable container. Transaction-local row counters check the work done by the production query without a machine-dependent timing assertion. The original `catalogueConnectorSmoke` remains an end-to-end check.

## Review scope

| Review area | Checks and limits of the evidence |
| --- | --- |
| Configuration across layers | Traced Maven and the image runtime to Java 25, server settings to PostgreSQL 18 and V1, issuer and browser client settings through `/ui/config.json`, and typed connection settings through UI, API, host and transport. Checked 1–16 workers with a default of two, 1–1,000 preview rows, 256 KiB samples and HTTP timeout bounds. The 2 MiB request limit applies to the complete request. |
| Transactions and message durability | Checked submission idempotency, the owner marker, claim exclusivity, transaction completion, cancellation and lease expiry. A rolled-back claim is eligible again. Once committed, an expired running job becomes abandoned. A lost acknowledgement after publication intent leaves delivery uncertain and requires operator review. |
| Resource ownership and recovery | Checked failed JDBC batches, close without commit, HTTP cancellation, staged file cleanup, engine cancellation, restricted sort failure and recovery. [ServerCsvTest](../unify-server/src/test/java/dev/mars/unify/server/ServerCsvTest.java) checks concurrent file creation and cancellation immediately before publication. |
| API and runtime | Compare generated and live OpenAPI with the published snapshot. Exercise real client errors, permission changes, stale revisions, database readiness, progress from a peer and explicit repeat. [ClusterIT](../unify-server/src/test/java/dev/mars/unify/server/ClusterIT.java) covers process loss before and during publication. |
| Test effectiveness | The former in-memory race exercised a destructive helper in isolation. The new concurrency test holds the SQL transaction open while another session tries to claim the job. The filesystem test previously returned successfully if symbolic link creation failed. A separate test now reports an unmet filesystem prerequisite as skipped. Check individual live test results before counting a database pass. |
| Regression and fault injection | Run the six production modules, all default integration tests, Keycloak and the three optional database checks. Report optional package, proxy, transfer and load checks separately. Repeated tests do not increase the clean build total. |

## Local verification

The clean six-module build passed 862 Java tests and 57 Workbench tests without failures or skips. The 92 packaged tests included 68 Workbench scenarios with 26 API smoke checks, nine cluster checks, eight queue transaction tests, one catalogue query test, five role and identity tests and one real Keycloak check. The live and generated contracts matched the published OpenAPI snapshot.

JaCoCo reported 85.17% lines and 72.44% branches across 362 classes. The [packaged coverage regression](../scripts/check-packaged-coverage.ps1) confirmed 5 of 5 lines for ConnectionResource, 40 of 40 for DesignResource and 133 of 145 for RunResource. The clean build emitted no class mismatch warnings. Vitest reported 91.57% branch coverage across the API and state directories. Strict TypeScript, ESLint and the production boundary check passed.

The PostgreSQL 18.6 queue run passed eight tests. The three expiry cases first reproduced late publication authorisation, late delivery acknowledgement and renewal of an expired sensitive job. The same cases passed after the row lock change. The two claim rollback cases and both capacity cases failed against the original implementation. A concurrent control confirmed that a second session could not consume a locked job. Both port checks and the packaged API case first failed by accepting unusable ports. The two Workbench tests first failed because their server connections remained open.

All 36 connector cases executed. Oracle Free used its supported loopback TCP URL. SQL Server Developer used an encrypted connection with a test certificate trusted only by the test JVM. MySQL 8.4 used a separate test database and a second session to verify rollback. The symbolic-link test ran on this filesystem. The Keycloak service identity test used two disposable realms.

The following checks ran separately from the Maven regression suite.

- Both transfer checks passed. All five historical scripts matched revision `357f350`. An invalid engine in the source fixture forced a late rollback. The target remained empty and auditing recovered. The successful run then verified the transferred versions, grants, sequences and history.
- Both local image checks passed. The Java 25 container served the Workbench and contract as a non-root user. HAProxy exercised backend withdrawal and recovery, preview cancellation, owner loss, draft recovery and the retry of a submission whose accepted response was discarded. The retry produced only one history entry.
- The initial [load and recovery check](SERVER_QUALIFICATION.md) reached 176.76 ms preview p95. A repeat failed at 196.15 ms against 180 ms. After the preview locking fix, five waves on one server passed all seven unchanged limits across 1,280 previews and 240 executions. Worst preview p95 was 134.17 ms, worst queue p95 was 8.03 s and lowest throughput was 4.62 jobs per second. Peak heap, native, resident and temporary usage were 100.64, 311.70, 440.75 and 0.77 MiB respectively. Both engines rejected the oversized source and recovered.
- The [repeat on the final package](SERVER_QUALIFICATION.md#repeat-after-the-queue-and-catalogue-fixes) passed all seven unchanged limits. Worst combined preview p95 was 169.44 ms, worst queue p95 was 9.01 s and minimum throughput was 4.32 jobs per second. DuckDB preview p95 reached 191.44 and 192.56 ms in waves four and five. The profile sets a combined latency limit only.

## Remaining work

Keep feature work paused. The local workload used synthetic data over loopback. Verify latency and memory with representative deployment traffic and the installation's resource limits. Repeat identity, TLS, routing and alert delivery checks on the deployment network. Rehearse transfer from an installation backup. TR004 remains incomplete. TR009 and the first-time learner portion of UX01 stay deferred to the final pilot.

## Reproduction

Use the [database fixture settings](../README.md#oracle-and-microsoft-sql-server), an isolated MySQL database with `UNIFY_IT_MYSQL_URL`, `UNIFY_IT_MYSQL_USER` and `UNIFY_IT_MYSQL_PASSWORD`, a JVM trust store for the test SQL Server certificate and the [packaged test prerequisites](API_SMOKE_TESTS.md#running-the-checks). Limit cleaning to the modules so the root evidence directory survives.

```powershell
mvn -B -ntp -T 1C -pl unify-core,unify-engine-sqlite,unify-engine-duckdb,unify-api,unify-ui,unify-server clean verify "-Dtest.mysql.enabled=true" "-Dit.test=*IT,KeycloakCheck"
if ($LASTEXITCODE) { throw "Regression suite failed" }
./scripts/check-packaged-coverage.ps1
```

Use [the migration exercise](API_SMOKE_TESTS.md#historical-store-transfer) and [proxy failure sequence](API_SMOKE_TESTS.md#https-proxy-and-owner-loss) only on disposable installations. Historical PostgreSQL 19 applies to the archived source alone.
