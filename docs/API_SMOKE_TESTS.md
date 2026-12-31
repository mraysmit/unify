# Packaged API smoke tests

This plan covers the server contract in [the implementation plan](IMPLEMENTATION_PLAN.md#4-java-api-contract), FR025, FR032, FR035, FR037, FR039–047 and AC57–58, AC64, AC66, AC71–83. Test the installed Quarkus service over HTTP with the local OIDC issuer, a disposable PostgreSQL 18 database, real files and both embedded engines. Use separate namespaces and temporary destinations. No deployment credentials or live customer data are needed.

## Running the checks

Use JDK 25, Maven, Docker and the desktop browser configured for [PackagedWorkbenchIT](../unify-server/src/test/java/dev/mars/unify/server/PackagedWorkbenchIT.java). From the repository root, run the following command. The method selector limits packaged tests and leaves unit and UI checks enabled.

```powershell
mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#singleFlywayBaseline+packagedContractAndResources+rejectsInvalidCredentialsAndScope+workspaceRecoveryAndVersionConflicts+csvPreviewExecutionAndHistory+stageFormsParametersAndRelationships+executionParametersAreIsolatedAndIdempotent+*Smoke"
```

The suite creates its own PostgreSQL 18.6 container, issuer, namespace fixtures and output directories. The report is in `unify-server/target/failsafe-reports`. The [transport tests](../unify-ui/tests/transport.test.ts) exercise the Workbench client against a loopback HTTP server. The packaged tests exercise the production service through the generated Java client and direct HTTP calls.

## Workflow and acceptance checks

| Scenario | Request and evidence | Negative path |
| --- | --- | --- |
| Startup and contract | Compare the live OpenAPI document and build snapshot. Check readiness, single V1 migration, API version and correlation headers. | Reject invalid credentials and requests outside the caller's scope. |
| Authoring | Register a reader, apply a draft with its revision, check the plan and save a version. Reopen after restart and verify pinned dependencies. | Reject stale revisions, unknown properties, schema mismatches and unauthorised changes. |
| Published views and pipelines | Bind a selected publication, execute the original pin after a revision and explicitly upgrade the draft. Compare the flow and latest run with the saved version and history. | Reject operators, missing versions and incompatible input contracts. Preserve the saved consumer. |
| Samples and previews | Accept a bounded sample for a specific draft revision. Preview inline, by whole-draft handle or with individual binding handles. Accept an empty handle map from the generated Java client with inline data. Set eight input rows and two result rows, then reverse the limits. Compare ordinary and streamed results, source coverage, row origins and download content. | Reject stale or foreign handles, mixed nonempty inputs and invalid limits. Failed sample replacement leaves the prior handle usable. No destination writes. |
| Execution | Submit the saved version as an Operator. Verify 202, Location, events, terminal outcome and the published file. | Editors receive 403. A changed request using the same submission key receives 409. |
| History | Filter by pipeline, status and submission time. Verify the recorded name, ordering, cursor boundaries, stage counts and join counts. | Reject malformed ranges and foreign cursors. Inspect responses for sample, credential and record leakage. |
| Repeat | Repeat a terminal execution with fresh values. Verify a new ID, original pipeline version, repeat link, replay of the same key and unchanged original. | Refuse previews, unfinished jobs, missing runs, denied roles and key reuse for a different operation. |
| Retention | Set different age and count policies for previews and executions. Purge directly and on completion. Verify the retained run, another namespace and the original file. | Leave live jobs and namespaces without a policy alone. |
| Recovery | Cancel work and simulate lease expiry before and during publication. Check the recorded destination outcome. | No automatic replay or duplicate publication. See [multi-instance recovery](#multi-instance-recovery-and-readiness) for the two-process checks. |

## Coverage boundaries

- `historySmoke`, `repeatSmoke` and `retentionSmoke` check filtering, replay, authorisation and retention. `repeatSmoke` advances the definition to version two before repeating version one and rejects an unfinished run. `executionParametersAreIsolatedAndIdempotent` checks filters, stage counts and an Operator review with saved defaults after an override. It also checks a fresh repeat override via the generated client. `retentionSmoke` also verifies that 101 expired records are removed in batches of 100 and one.
- `stageFormsParametersAndRelationships` checks persisted counts on SQLite and DuckDB. `previewLimitSmoke` checks the shared default, independent input and result bounds, identical results over both routes and invalid stream requests. The packaged `browserCompletesPkceWithKeyboard` test additionally checks stale downloads, keyboard entry, 200% zoom and an uncapped execution. `sampleSmoke` checks the cookie, a failed reload, missing and foreign sessions, revision conflict, explicit disposal, streamed results and the destination directory.
- `sampleLifetimeSmoke` checks both preview routes after idle expiry and after a service restart with a live handle. Compare the restored draft with the original and search history and logs for a unique sample value.
- `bindingSampleSmoke` uses two offline SQLite connections and one older provider version. Mix aliases and source parameters to check isolation. Change the SQL stage parameter, reload one binding and verify both preview routes, the untouched binding and the absence of database files. Check that a failed replacement preserves the previous handle.
- `remoteJdbcSmoke` checks that Oracle and SQL Server require credential references, accept pinned query and output connections and save offline with no live database. Both packaged JDBC drivers must send a handshake to a local listener and report its failure. The [live tests](../README.md#oracle-and-microsoft-sql-server) require dedicated test databases.
- `sampleFormatSmoke` exercises CSV, JSON, XML, HTTP JSON and offline H2 and SQLite sample contracts. The desktop `previewsExplainTheirResultsAndCanBeCancelled` check loads both files separately, rejects an invalid replacement and checks the original aggregate. See [HTTPS proxy and owner loss](#https-proxy-and-owner-loss) for affinity and cancellation.

- `sensitiveEditorSmoke` checks that the Editor must re-enter a masked value when saving after a preview. Preview downloads are unavailable. Check that the saved declaration has no default.
- `sensitiveParametersSmoke` checks declaration-only storage, required inputs, ordinary and streamed previews, save, execute, idempotent retries and fresh repeats. Pause claims in PostgreSQL, inspect the queued row, cancel one job, restart with another pending and verify that missing values fail before any destination writes. Check history, events, the exported bundle, responses and both service logs for a unique test value. The Operator must re-enter the value for a new run.

- `publishedViewSmoke` binds a view in a second pipeline, publishes a new version and runs the original consumer against live records. Verify explicit upgrades, role checks, missing versions, incompatible bindings, flow metadata and the latest preview or execution. In the packaged browser, open the last run and select both view versions without editing SQL. Publish the same SQL and dependencies again. Check the HTTP response, reload the new version, open the consumer settings and verify the original consumer pin.

- `structureSmoke` checks AC57 through the generated client. Reject Viewer changes, stale revisions, changes to the default namespace name, default namespace removal and last-workspace removal. Delete an empty namespace, verify the same workspace returns to its original default layout and remove the empty organisation without changing another organisation.

Run the companion `browserManagesStructure` test with `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#structureSmoke+browserManagesStructure"`. It checks recovery from a conflicting edit, pending drafts, saved pipeline preservation, non-empty namespace protection and administrator actions in Edge. The browser signs in again to verify that the selection survives a reload.

### Desktop connectors, views and reuse

- `browserCsvAndJsonSettings` checks a byte-order mark, blank records, an empty header and both JSON layouts. `browserJdbcRange` checks an inclusive result range, an invalid range and an open end. `browserHttpHandshake` rejects credentials in the URL and forbidden header names. A loopback listener counts requests separately from connections. Only the explicit read sends a GET with the selected header (AC82).
- `browserDivisionOnBothEngines` verifies that dividing two integers returns DOUBLE with value 2.5 on SQLite and DuckDB. `browserReviewsBothConsumersBeforeRename` checks both before-and-after SQL pairs and the accepted inputs. The stage form tests cover case-only duplicates, join naming, reader creation and unsaved changes.
- `viewInputChoiceSmoke` publishes a two-input view. An ambiguous bind without a choice and a bind naming an unrelated input fail. Select one of the matching inputs in Edge and verify the other remains intact in the joined rows. `publishedViewSmoke` retains the single-input and upgrade cases.
- `browserInspectsBundlesAndActivity` checks actual preview counts, the open recipe and a local export. Recover from malformed JSON and verify no write requests. `browserReusesSettings` copies fields and an output query from version one, previews the changed draft and checks the original reader and saved version.

### Training and native file selection

`positionsLessonSmoke` compares the five-column Watch response with the uploaded CSV, verifies the typed JSON and rejects incompatible input. `browserResumesFirstPipelineCourse` covers CP0 through CP3, reattachment after a pause, recovery from a wrong file, restart, zoom and the unchanged regular draft, history and destination. Training resources are simulated. The application uses the Java preview engine.

`browserReproducesCourseInEmptyNamespace` starts a Publisher with no pipeline, reader or connection. It creates the resources using the normal Workbench, edits the five fields, alias and SQL in **Advanced definition**, attaches the CSV from disk, compares every downloaded JSON object with the course response and inspects saved v1. It verifies one pipeline, one connection, one reader and no new destination file.

The regular `browserReopensLessonFiles` test exercises disk files with Playwright. To include the native chooser on an interactive Windows desktop with Edge, run

```powershell
mvn -pl unify-server -am verify "-Dunify.nativeChooser=true" "-Dit.test=PackagedWorkbenchIT#browserReopensLessonFiles"
```

The opt-in [test helper](../unify-server/src/test/resources/lesson-chooser.ps1) addresses only the uniquely titled test window and its owned file dialog. Cancel, wrong CSV, malformed CSV, a renamed matching CSV, JSON reattachment and a reload with the original CSV are separate steps. Java checks each account and USD amount independently of the browser. This is automated native coverage. Record participant observations separately.

### Sensitive JDBC source checks

- `sensitiveJdbcSourceSmoke` creates a named SQLite query in Edge. Switching an ordinary parameter to **Sensitive** clears its default. Preview and save take fresh masked values before the database exists. Reject execution with a missing value. Supply different account values for the first execution and its repeat, then compare each output CSV with the matching source row. Check the version, exported bundle, responses, history and service log for the unique test marker.
- `browserReloadsSensitiveJdbcSamples` exercises an offline join. Load a database example and a second input file, replace the second file with invalid data and check that the earlier sample survives. Each validation uses an inline preview with fresh values. No sample handle or live connection is needed.

Run both with `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#sensitiveJdbcSourceSmoke+browserReloadsSensitiveJdbcSamples"`.

### First pipeline and workspace preferences

Run `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#browserBuildsFirstPipeline+browserRestoresWorkspaceTabs+browserKeepsPageAndLayouts+firstPipelineBindingSmoke+browserResumesUnfinishedSetup"` with Edge and PostgreSQL 18.

- `firstPipelineBindingSmoke` applies an incomplete workspace draft. Saving it without a reader must return HTTP 422. Check the revision, empty pipeline list and empty run history.
- `browserBuildsFirstPipeline` begins with an empty namespace. Create a connection and a reader. Verify that registration alone and a cancelled binding both leave **New pipeline** disabled. Check the missing file error, switch workspaces while binding and naming, preview a sample and save. Read the saved version over HTTP and check its pinned reader, connection and file.
- `browserRestoresWorkspaceTabs` checks the selected stage, editor, results and data browser tabs, search and browser width. Sample records must be cleared when switching scopes.
- `browserKeepsPageAndLayouts` checks independent catalogue and connection layouts, searches and page continuity across both dimensions. `browserResumesUnfinishedSetup` switches between unfinished reader and connection forms, then cancels both and verifies neither was saved.

### Workspace search and shortcuts

Run the packaged Edge checks with `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#browserSearchesBeyondTheFirstPage+keyboardPermissionsAcrossScopes+browserConcurrentEditorsAndViewerShortcuts"`.

- `browserSearchesBeyondTheFirstPage` searches 2,500 readers and loads a second page. Select a reader by description, inspect it and check that the previous catalogue filter remains intact.
- `keyboardPermissionsAcrossScopes` signs in separately as Viewer, Editor, Publisher, Operator and Administrator. Search for pages and saved metadata with Ctrl+K. Check Escape on help, the scope menu and a populated search. Editors, Publishers and Administrators select a binding and preview it using Ctrl+Enter. Ctrl+S opens the version dialog. Ctrl+Enter in the note must leave that dialog open.
- Switch each session to a second namespace with Viewer access. Check that search excludes the first namespace and that restricted shortcuts leave the original draft revision, run history and destination unchanged.

### Catalogue discovery

- `catalogueConnectorSmoke` combines connector, kind, category and case-insensitive text filters. Check the generated Java client and HTTP results against 2,500 readers and a writer. Insert a matching reader before the cursor and verify the next name, updated total and full category counts. After a reader revision, check the new category and connector replace the older metadata. Reject invalid filters and denied access.
- `browserFiltersCatalogueByConnector` pages two categories independently, finds a description on a later page of a collapsed category, restores the collapsed state and compares card and list order. Change workspace and namespace, then check that the original filters and second page return. Verify the no-match message.
- `screensMatchTheReferenceDesign` checks the connector label and select against the reference and exercises the desktop at 200% zoom.

Run these with `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#catalogueConnectorSmoke+browserFiltersCatalogueByConnector+largeCatalogueSearchAndPaging+screensMatchTheReferenceDesign"`.

### CSV encoding and sample formats

- `previewLimitSmoke` checks the FR013 default of 100 rows and independent input and result caps.
- `encodedCsvSmoke` reads an ISO-8859-1 file through a pinned reader. Compare the generated client's decoded `preparedBase64`, the Edge preview download and the committed UTF-16LE file against the same expected bytes.
- `browserChecksEachSampleFormat` uses an older reader pin for CSV, JSON, XML, HTTP JSON, H2, SQLite, Oracle and SQL Server. Use an example, paste and upload. Reject a bad replacement and check that the accepted sample survives.

Run together with `mvn -pl unify-server -am verify "-Dit.test=PackagedWorkbenchIT#previewLimitSmoke+encodedCsvSmoke+browserChecksEachSampleFormat"`.

### Service identities and grants

[RoleAccessIT](../unify-server/src/test/java/dev/mars/unify/server/RoleAccessIT.java) runs in the standard build. It starts a packaged server against disposable PostgreSQL 18.6 for each scenario. [KeycloakCheck](../unify-server/src/test/java/dev/mars/unify/server/KeycloakCheck.java) is an additional opt-in service identity check. Run both with the associated browser and bundle tests from the repository root.

```powershell
mvn -pl unify-server -am verify "-Dit.test=RoleAccessIT,KeycloakCheck,PackagedWorkbenchIT#browserCompletesPkceWithKeyboard+browserConcurrentEditorsAndViewerShortcuts+bundleJsonReaderAndXmlPublication+browserInspectsBundlesAndActivity"
```

- Use Docker with `quay.io/keycloak/keycloak:26.8.2`. The test imports two temporary realms and creates service accounts with a random secret. It verifies a valid client credentials token, then checks HTTP 401 for an absent token, an expired token, the wrong audience and the other realm. It searches the packaged log for those credentials.
- The loopback issuer tests use a separate subject and display name, rotate signing keys and send malformed JSON with each credential. Expect 401 before JSON validation and 400 for the same body with a valid token. Check each stored author and run actor against the subject. Search all public tables and the packaged log for token values. The packaged logging filter replaces the provider's signature verification detail with a generic warning.
- Compare generated-client and host results for every role at organisation and namespace scope and for a caller without grants. Revoke an Editor grant and retry the same session. A new read-only token and a revoked grant must both return 403 for sample deletion and preview cancellation. Restoring the grant must recover the untouched sample. An authorised deletion must return 204.
- In the Workbench, open **Pipelines** as a Viewer. Check both the row and details for the absence of **Export bundle**. An Editor can export. A missing version returns 404 for both lookup and export. An invalid version number returns 422.

### Multi-instance recovery and readiness

Run `mvn -pl unify-server -am verify "-Dit.test=ClusterIT"` with JDK 25 and Docker. [ClusterIT](../unify-server/src/test/java/dev/mars/unify/server/ClusterIT.java) uses a fresh PostgreSQL 18.6 container per case and starts separate JVMs with one worker each for cross-instance checks.

- Keep a separate reader's shared PostgreSQL namespace lock open. Preview a draft through the generated client, compare the returned CSV and fetch the committed history entry before releasing the reader.
- Block an active source and queue a second job. Refuse connections to the application database, terminate the pool sessions and verify monitor exit 3, readiness 503 and liveness 200. Kill the owner. Reopen the database, retry the queued key on a replacement and verify the original ID, one output and an expired lease alert for the interrupted job.
- Queue more jobs than workers. Observe progress and cancel through the peer. Kill a busy worker and wait for lease expiry. Verify `ABANDONED` with `NOT_STARTED` and check that only an explicit repeat creates another file.
- Hold the completion update after the destination file appears. Kill the writer, verify `ABANDONED` with `UNKNOWN` and retry the same key. Restore a custom-format dump into a new database, then read the original pipeline and the newly saved provider. Verify the original run ID, destination and absence of another source request.
- Present a sample cookie and handle to both instances. Check the peer rejects it while the owner accepts it. Verify queued sensitive work cannot transfer, a remote retry conflicts, cancellation works and losing the owner fails pending sensitive work without storing the supplied value.
- Revoke a grant and verify immediate denial on the peer. Race workspace edits with the same revision. Exactly one succeeds and the stale request receives HTTP 412.
- Reconnect the pool to a read-only PostgreSQL database. Read contexts, attempt a provider write and check that both the write and readiness return 503 while liveness stays at 200. Restore write access and retry the provider creation.
- Revoke queue insert permission or draft sequence usage from an otherwise functional service role in separate cases. Confirm the generated client receives 503 on the affected write and the definition store reports DOWN. Restore the grant and verify readiness, a committed job and the first draft revision.
- Check issuer key retrieval and both engine versions at first readiness. Mark V1 unsuccessful, then separately hide a required table. Expect readiness to return 503. During the table outage check liveness remains 200, the generated client receives 503 and normal requests recover after repair.

For an upgrade and rollback rehearsal, retain the complete earlier Quarkus application directory. Use an absolute path to its runner and a compatible V1 schema.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ClusterIT#publicationLossAndRestoreNeverReplay" "-Dunify.previous.runner=C:\releases\previous\quarkus-app\quarkus-run.jar"
```

The earlier package starts the run. The current package recovers it and saves a new provider. The earlier package reads both definitions from the restored database. This checks application rollback on the same schema. For earlier schemas use the [historical store transfer](#historical-store-transfer) rehearsal. See the [container check](../README.md#package-the-server-image) for image qualification. Repeat the following proxy checks on the target network.

### Historical store transfer

The [opt-in transfer tests](../unify-server/src/test/java/dev/mars/unify/server/StoreTransferCheck.java) require a historical application package. Use the five scripts from revision `357f350` in their original package. The old V1 explicitly requires PostgreSQL 19. Only the disposable source uses this older application environment. The current application, its single Flyway migration and the transfer target remain on PostgreSQL 18.6.

Build the fixture in a fresh directory under the ignored root `target`. Run the current test from the repository root with JDK 25 and Docker. Keep the entire historical Quarkus package together.

```powershell
$fixture = Join-Path $PWD ("target/legacy-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $fixture | Out-Null
git archive --format=zip -o "$fixture/source.zip" 357f350a7fed3e0606b29238215039c27168041d -- pom.xml unify-core unify-api unify-engine-duckdb unify-engine-sqlite unify-server
Expand-Archive -LiteralPath "$fixture/source.zip" -DestinationPath "$fixture/source"
mvn -f "$fixture/source/pom.xml" "-P!workbench" -pl unify-server -am package "-Dmaven.test.skip=true"
$runner = "$fixture/source/unify-server/target/quarkus-app/quarkus-run.jar"
mvn -pl unify-server -am verify "-Dit.test=StoreTransferCheck" "-Dunify.legacy.runner=$runner" "-Dunify.legacy.postgres=postgres:19-alpine"
```

Test each migration prefix against a new target. On the full five-script store use the historical API to publish a pipeline, leave a draft open and complete an execution. Use a read-only exporter. Verify the plan leaves the target empty. Test active jobs, incorrect target version, occupied targets, checksum changes, failed migrations and unexpected columns. A deliberately invalid engine in the disposable fixture must roll back the copy and restore auditing. Start the current service against the transferred store. Check grants, history, both sequences, submission retry and a separate new execution. Never inject faults into a deployed database. Follow the [operator guide](STORE_TRANSFER.md) for real transfers.

### HTTPS proxy and owner loss

Build the [local server image](../README.md#package-the-server-image) first. Run the image checks from the repository root with JDK 25 and Docker.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ServerImageCheck" "-Dunify.image=unify/server:1.0-snapshot-p07"
```

[ServerImageCheck](../unify-server/src/test/java/dev/mars/unify/server/ServerImageCheck.java) runs two opt-in tests. The second uses [ProxyScenario](../unify-server/src/test/java/dev/mars/unify/server/ProxyScenario.java), two containers from the same image, PostgreSQL 18.6, a local issuer and the [HAProxy configuration](../unify-server/src/main/docker/haproxy.cfg). It generates a temporary certificate for loopback and trusts it only in the test client.

1. Keep the two Secure, HttpOnly cookies across requests. Supply a DuckDB preview sample. Wait for the first event, then cancel on another connection and observe `preview-cancelled` on the original stream.
2. Stop the owning container. Wait for the other route to return the same draft and revision. Check the previous sample handle returns 404. Supply a new sample and verify the result.
3. Save the pipeline. Discard the first execution response body after HTTP 202, then retry with the original submission key. Cancel while the event stream reports `RUNNING`. Check `CANCELLED`, destination `NOT_STARTED`, a single history entry for the pipeline and no output file.
4. In the disposable database only, mark the V1 migration unsuccessful. Wait for the proxy to return 503 for the Workbench even though the process is still live. Restore the migration flag and verify HTTP 200 returns.
5. In the same disposable fixture, temporarily rename the draft revision sequence. Confirm the proxy again withdraws the backend and restores traffic after the sequence name is restored.

Before release, repeat the user workflows through the actual ingress with a test namespace. Check certificate trust, session routing, progress delivery and cancellation. Use deployment health controls to drain an instance. Never modify migration history on a deployed store.

### Load and operational alerts

Run the [server qualification](SERVER_QUALIFICATION.md) separately from time-insensitive acceptance tests. Four concurrent callers preview 100 CSV records each per request while two workers process 48 saved jobs through the generated client. Use `-Dunify.load.waves=5` for five consecutive waves on one server. Check every result, the queue alert and its recovery, then submit 250,001 rows per engine. Expect `FAILED`, `row-limit-failed` and `NOT_STARTED` with no new file. Require a successful preview after each failure.

`ClusterIT#operationsAlertOnStaleWorkAndUnknownDelivery` tests the [monitor](../scripts/README.md#check-run-alertssh) with a restricted PostgreSQL login. It stops the test worker before varying timestamps and outcomes in the isolated store. It checks fresh and prolonged waits, overdue and reaped leases, sensitive owner loss, unknown delivery, expiry of the lookback window, invalid configuration and an unavailable table.

## Release evidence

The P07 access review on 29 December 2026 passed 843 Java tests and 55 Workbench tests in a clean JDK 25 build. The 79 packaged tests comprised seven cluster checks, 68 Workbench checks including 26 API smoke scenarios, and four identity and permission checks. The optional MySQL, Oracle and SQL Server tests skipped because their fixtures were absent. The generated and live OpenAPI documents matched the published snapshot.

A subsequent package rebuild included the missing bundle version fix and expanded host comparisons. All 35 selected checks passed on PostgreSQL 18.6. They comprised the same 26 API smoke scenarios, three bundle and browser regressions, five RoleAccessIT scenarios and one Keycloak 26.8.2 service identity check. These results overlap the clean build.

Earlier on 29 December 2026 the clean six-module JDK 25 build passed 834 Java tests and 55 Workbench tests with no failures. The 74 packaged tests included 68 Workbench checks (26 API smoke scenarios) and six cluster checks on PostgreSQL 18.6. The generated and live OpenAPI documents matched the published snapshot. The optional live MySQL, Oracle and SQL Server tests were skipped because their fixtures were not configured. The image and P06 rollback checks passed separately.

On 28 December 2026 the clean six-module JDK 25 build passed 826 Java tests and 55 Workbench tests. All 66 packaged checks passed, including 26 API smoke scenarios. Two additional Java Playwright checks passed against the same package in a separate JUnit run, bringing the total to 828 Java passes and 68 packaged checks. They verified the two-consumer rename and the empty-namespace course rehearsal. PostgreSQL 18.6 ran in both suites. The live and generated OpenAPI documents matched the published snapshot. The optional live Oracle, SQL Server and MySQL tests were skipped because those fixtures were absent.

The P04/P05 clean JDK 25 build on 27 December 2026 passed 806 Java tests and 48 Workbench tests with no failures or skips. The 43 packaged tests included all 22 API smoke scenarios and the multi-input JDBC browser check. Both PostgreSQL suites ran on 18.6. The live OpenAPI document and the generated contract matched the published snapshot.

The packaged smoke scenarios check authoring, connection pins and driver handshakes. Separate [connector tests](../README.md#oracle-and-microsoft-sql-server) passed against Oracle AI Database 26ai Free 23.26.4.0.0 over loopback TCPS and SQL Server 2022 Developer CU10 (16.0.4095.4) over TLS. The MySQL 8.4.13 CSV integration test also passed. See the [verification record](IMPLEMENTATION_PLAN.md#database-verification).

Run the smoke tests after each server contract change. Run the full clean verification before merging. Record the JDK, database, test totals, failures and skipped cases. Compare HTTP output with PostgreSQL history and committed files where relevant. Check both generated clients against the same published document. A passing schema comparison alone cannot establish the runtime behaviour.

The single-instance tests expire the stopped service's lease in PostgreSQL to verify recovery deterministically. The two-instance tests wait for actual lease expiry. [QueueTransactionIT](../unify-server/src/test/java/dev/mars/unify/postgres/QueueTransactionIT.java) also holds a PostgreSQL row lock across expiry. It verifies that a waiting worker cannot start publication, acknowledge delivery or renew an expired sensitive job after the lock clears. The [P04 profile](ENGINE_QUALIFICATION.md) applies to Java hosts on the measured platform. The packaged service pins the engine.
