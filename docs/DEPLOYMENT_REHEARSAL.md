# Reference installation rehearsal

This is a disposable two-node installation for the [stabilisation review](STABILISATION_REVIEW.md). It creates an organisation, a namespace, a service account with the administrator group and a second service account without a grant. The runner generates client secrets and a one-day loopback certificate. It leaves the workstation trust store alone. No customer records, shared credentials or external notification recipients are needed.

## Run it

Use JDK 25, Maven and Docker Desktop on a quiet host. Start in the repository root. The [packaged prerequisites](API_SMOKE_TESTS.md#running-the-checks) also apply. Docker needs the PostgreSQL 18.6 Alpine, HAProxy 2.8 Alpine, Keycloak 26.8.2 and Alertmanager 0.26.0 images and the Testcontainers host-port helper.

```powershell
mvn -pl unify-server -am verify "-Dit.test=DeploymentCheck,AlertDeliveryCheck" "-Dunify.deployment.waves=5"
if ($LASTEXITCODE) { throw "Reference installation check failed" }
```

To run the targeted checks, build the [local server image](../README.md#package-the-server-image) first. Use its local tag for `unify.image`. Both image tests use the same image. The direct load test defaults to one wave. The current selection includes a seventh test that deletes one generated history row to verify the load check detects it.

```powershell
mvn -pl unify-server -am verify "-Dtest=NoUnitTests" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=DeploymentCheck,AlertDeliveryCheck,ServerLoadCheck,KeycloakCheck,ServerImageCheck" "-Dunify.image=unify/server:ready31" "-Dunify.deployment.waves=5"
if ($LASTEXITCODE) { throw "Targeted deployment checks failed" }
```

The checks run on demand. The default is one wave. Use five for sustained qualification. Pick a value between one and ten. The runner stops the servers and containers on exit. The two tests have independent databases and can be repeated separately.

## What the checks prove

[DeploymentCheck](../unify-server/src/test/java/dev/mars/unify/server/DeploymentCheck.java) runs two copies of the packaged server. Each has one worker, 128 to 512 MiB of Java heap and a JVM processor count of four. They share PostgreSQL and one CSV namespace. The processor count controls JVM sizing. It reserves no physical CPU capacity.

1. Keycloak issues both tokens with the API audience. Group membership grants access to the first account. The second receives 403 on the catalogue. A request without a token receives 401. The issuer is local HTTP in development mode.
2. HAProxy terminates TLS using the [deployment configuration](../unify-server/src/main/docker/haproxy.cfg) with only the two backend addresses substituted. The default client rejects the generated certificate. A client trusting that certificate requires TLS 1.2 or 1.3. Separate cookie stores must reach both servers and retain secure, HTTP-only affinity cookies.
3. Four clients per wave request 64 previews each, split evenly across SQLite and DuckDB on both routes. The runner submits 48 jobs with 25,000 rows each and reads status from the opposite route. Reverse-ordered input must produce sorted CSV. Every published file is compared byte for byte with an independently generated result. The [preview history check](SERVER_QUALIFICATION.md#preview-history-and-latency-diagnostics) matches each measured response to its persisted run ID after the wave drains.
4. The runner kills one server after the queue drains. The original client must reach its workspace through the other server. Reusing the original submission key must return the same execution ID.
5. After both writers stop, the runner takes a PostgreSQL custom-format dump and copies the namespace. It stops the source database, restores the dump into a fresh PostgreSQL 18.6 instance and uses a different directory for the restored files. It verifies workspace identity, both drafts, every execution and file, then retries the submission and makes one new write. The original namespace must remain unchanged in size.

[AlertDeliveryCheck](../unify-server/src/test/java/dev/mars/unify/server/AlertDeliveryCheck.java) runs the [monitor](../scripts/check-run-alerts.sh) under a restricted PostgreSQL account. Disabling login must change the exit code from 0 to 3. A test adapter posts the actual summary to Alertmanager. A private receiver deliberately rejects the first firing notification with 503. The test requires another firing delivery and, after login is restored and the monitor returns 0, a resolved notification with the matching instance, name and summary. No external paging service participates.

## Backup and evidence

Each run that reaches backup creates a new `target/rehearsals/stage-*` directory under the repository root. Keep the following files together.

| File | Purpose |
| --- | --- |
| `unify.dump` | PostgreSQL custom archive of the consolidated V1 store, including Flyway history |
| `files/<organisation>/<namespace>/` | CSV input and every committed output at the quiet point |
| `manifest.json` | Original issuer, scope IDs, workspace, group, creation time, workload and node measurements |
| `verified.json` | Worst measurements, written only after the recovery checks and all seven limits pass |

The archive contains synthetic application data. It excludes the identity service, its secrets and TLS keys. The recorded issuer address expires when the fixture stops. A missing `verified.json` means the archive has no completed recovery and performance evidence. Check the separate AlertDeliveryCheck result for notifications. These current V1 backups follow the normal restore path. The [historical transfer](STORE_TRANSFER.md) applies to earlier schemas only.

## 1 January 2027 results

All five waves passed on Windows and JDK 25. Each metric uses the [existing profile](../data/qualification/server-windows-11-jdk25.json). The slowest wave or largest per-node reading decides each upper bound. The lowest throughput decides the lower bound. Memory readings describe the two application JVMs individually. They exclude the database, proxy and identity service. Both samplers see the same CSV staging files.

| Wave | SQLite p95 ms | DuckDB p95 ms | Combined preview p95 ms | Queue p95 ms | Jobs/s |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 146.64 | 171.62 | 160.10 | 6,290.17 | 4.67 |
| 2 | 132.79 | 177.44 | 160.14 | 6,405.57 | 4.76 |
| 3 | 108.79 | 150.89 | 142.84 | 6,303.26 | 4.97 |
| 4 | 112.94 | 152.86 | 141.14 | 5,825.84 | 5.21 |
| 5 | 100.95 | 140.63 | 136.79 | 5,962.46 | 5.20 |
| Limit | Diagnostic | Diagnostic | ≤180 | ≤10,200 | ≥4 |

| Node | Heap MiB | Native MiB | Resident MiB | Temporary MiB |
| --- | ---: | ---: | ---: | ---: |
| A | 96.51 | 307.91 | 387.32 | 0.7683 |
| B | 96.77 | 279.71 | 391.63 | 0.7683 |
| Limit | 128 | 400 | 528 | 1 |

The run completed 1,280 previews and 240 executions covering six million input rows. The restored application reopened both drafts, verified the 240 committed outputs and published a new one in its own directory. The alert retry and resolution check passed separately.

A second five-wave run also passed. Its worst combined preview p95 was 131.01 ms, worst queue p95 was 7,349.41 ms and slowest throughput was 4.73 jobs/s. A second independent restore verified another 240 outputs and one fresh write. The [single-node measurements](SERVER_QUALIFICATION.md#1-january-2027-single-node-retest) include the failed latency check from the first Maven invocation.

The first runs exposed a readiness failure. HAProxy's default probe received 400 from both JVMs, so the proxy returned 503 to API requests. Direct probes reproduced 400 for HTTP/1.0 and 200 for HTTP/1.1 with a Host header. The revised probe keeps the exact 200 requirement. A separate rehearsal error initially pointed the restored writer at the original directory. The missing new file failed the test. The runner now sets the effective `unify.csv-root` property explicitly.

These results apply to this reference installation. The workload uses generated data and a local network. A different installation needs measurements on its own hardware and checks against its issuer, certificate chain, logging service, notification routes and backups.
