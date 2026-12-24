# Packaged API smoke tests

This plan covers the server contract in [the implementation plan](IMPLEMENTATION_PLAN.md#4-java-api-contract), FR039–046 and AC64, AC71–79. Test the installed Quarkus service over HTTP with the local OIDC issuer, a disposable PostgreSQL 18 database, real files and both embedded engines. Use separate namespaces and temporary destinations. No deployment credentials or live customer data are needed.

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
| Samples and previews | Accept a bounded sample for a specific draft revision. Preview inline or by handle. Verify selected limits, rows, download and streamed completion. | Reject stale or foreign handles and invalid limits. Failed sample replacement leaves the prior handle usable. No destination writes. |
| Execution | Submit the saved version as an Operator. Verify 202, Location, events, terminal outcome and the published file. | Editors receive 403. A changed request using the same submission key receives 409. |
| History | Filter by pipeline, status and submission time. Verify the recorded name, ordering, cursor boundaries, stage counts and join counts. | Reject malformed ranges and foreign cursors. Inspect responses for sample, credential and record leakage. |
| Repeat | Repeat a terminal execution with fresh values. Verify a new ID, original pipeline version, repeat link, replay of the same key and unchanged original. | Refuse previews, unfinished jobs, missing runs, denied roles and key reuse for a different operation. |
| Retention | Set different age and count policies for previews and executions. Purge directly and on completion. Verify the retained run, another namespace and the original file. | Leave live jobs and namespaces without a policy alone. |
| Recovery | Cancel work and simulate lease expiry before and during publication. Check the recorded destination outcome. | No automatic replay or duplicate publication. Multi-instance and production proxy checks remain P07 deployment tests. |

## Coverage boundaries

- `historySmoke`, `repeatSmoke` and `retentionSmoke` check filtering, replay, authorisation and retention. `repeatSmoke` advances the definition to version two before repeating version one and rejects an unfinished run. `executionParametersAreIsolatedAndIdempotent` checks both a new override and a repeat without overrides. `retentionSmoke` also verifies that 101 expired records are removed in batches of 100 and one.
- `stageFormsParametersAndRelationships` checks persisted counts on SQLite and DuckDB. `previewLimitSmoke` checks both limit boundaries and invalid stream requests. `sampleSmoke` checks the cookie, a failed reload, missing and foreign sessions, revision conflict, explicit disposal, streamed results and the destination directory.
- Additional qualification covers idle expiry, a server restart with active handles and per-binding reload with different parameters. Include deployed session affinity, cancellation through the production proxy and cross-instance recovery in P07.

## Release evidence

On 24 December 2026 the clean JDK 25 build passed 752 Java tests, including all 30 packaged tests, and 35 Workbench tests. The optional MySQL demonstration was skipped. Both PostgreSQL suites used 18.6. The expanded selection above passed separately with 12 tests, zero failures and zero skips. The focused rerun reused the built UI and skipped repeating unit tests. The OpenAPI snapshot matched the live service and the generated contract.

Run the smoke tests after each server contract change. Run the full clean verification before merging. Record the JDK, database, test totals, failures and skipped cases. Compare HTTP output with PostgreSQL history and committed files where relevant. Check both generated clients against the same published document. A passing schema comparison alone cannot establish the runtime behaviour.

Sensitive values require a separate test of in-memory delivery to the claiming worker, including restart, cancellation, log redaction and absence from both the queue and history. Automatic selection requires a qualified P04 profile. Keep both out of advertised capabilities until those checks pass.
