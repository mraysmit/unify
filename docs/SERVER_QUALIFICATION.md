# Packaged server load qualification

On 29 December 2026 the P07 workload used Windows 11 x64 (build 26340), an Intel Core Ultra 9 185H, OpenJDK 25+36-3489 and PostgreSQL 18.6 in Docker. The packaged JVM used two workers, a 128–512 MiB heap and `-XX:ActiveProcessorCount=4`. This setting controls JVM sizing. The host did not reserve four physical cores.

The [1 January reference installation](DEPLOYMENT_REHEARSAL.md) applied these limits to two packaged JVMs through HTTPS. All five waves passed. The worst combined preview p95 was 160.14 ms. Peak resident memory was 391.63 MiB per JVM.

## Workload

Each trial started a fresh JVM and database. After one warm-up preview per engine, four concurrent callers using the generated HTTP client issued 64 sequential previews each, split equally between SQLite and DuckDB. Each request supplied 100 CSV rows. A fifth caller submitted 48 execution jobs alternating between the same engines. Each job sorted and published 25,000 rows with an integer ID and text label. Inputs were already ordered to give a byte-for-byte answer key. All destinations were temporary. The measurement used the API over loopback, without a browser or proxy.

The [load test](../unify-server/src/test/java/dev/mars/unify/server/ServerLoadCheck.java) compares each preview and every committed file against its input. It verifies engine identity, read and write counts, readiness and file cleanup. After measuring, it submits 250,001 rows on each engine. Each must fail with `row-limit-failed` and destination `NOT_STARTED`, leave no output or partial file and allow a subsequent preview.

## Provisional local limits

The [profile](../data/qualification/server-windows-11-jdk25.json) records three calibration trials. The release column records the final independent Maven run with monitoring enabled. Calibration finished the workload before the missing-profile assertion failed. Those runs were used only to establish limits.

| Metric | Calibration range | Release check | Limit |
|---|---:|---:|---:|
| Preview p95 | 93.14–114.92 ms | 102.66 ms | ≤ 180 ms |
| Queue wait p95 | 6,745–6,795 ms | 7,043 ms | ≤ 10,200 ms |
| Execution throughput | 5.37–5.58 jobs/s | 5.36 jobs/s | ≥ 4 jobs/s |
| Heap used at GC | 95.73–96.50 MiB | 96.51 MiB | ≤ 128 MiB |
| JVM native committed | 299.71–318.81 MiB | 304.50 MiB | ≤ 400 MiB |
| Resident process memory | 411.22–415.28 MiB | 414.79 MiB | ≤ 528 MiB |
| Temporary disk | 0.768 MiB | 0.768 MiB | ≤ 1 MiB |

For latency, allow 50% above the slowest trial and round up to 10 ms for previews and 100 ms for queue wait. For throughput, take 75% of the lowest rate and round down to 0.1 jobs/s. For memory and disk, allow 25% above the highest observation and round up to 16 MiB and 1 MiB respectively. These are provisional regression limits for this burst, separate from application limits. Recalibrate on the deployment host with representative file sizes, SQL, joins, connectors and sustained concurrency before the pilot.

### How to interpret measurements

- Preview time includes the HTTP round trip and decoding. Queue wait is the PostgreSQL start time minus submission time. Percentiles use nearest rank. Throughput divides 48 by elapsed seconds from first submission to observing all terminal states.
- [LoadResources](../unify-server/src/test/java/dev/mars/unify/server/LoadResources.java) records memory, CPU load and garbage collection pauses with Java Flight Recorder. Heap is the largest GC summary during the measurement. Native memory is the sum of the largest committed values for JVM memory tags other than Java Heap. Peaks may occur at different times. Native memory tracking omits third-party native allocations. Process resident memory includes the engines. Do not add these measurements together.
- Resident memory and native tags are sampled at 100 ms. Temporary bytes are sampled at 10 ms intervals by summing partial destination files and growth in the JVM temporary directory above the warmed baseline. The recording is stored separately. A Windows rename can deny access to a staging file during publication. The sampler verifies the file disappeared after a short delay and fails on persistent denial. Sampling can miss brief peaks. This case does not establish a spill limit or capacity for a production filesystem.

## Reproduction

Run with JDK 25, Maven and Docker from the repository root. Keep the host free of other heavy workloads. The opt-in check prints a JSON measurement line prefixed with `P07` and fails if a measurement is missing or outside the profile. Ordinary verification includes the PostgreSQL alert scenario in `ClusterIT`.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ServerLoadCheck,ClusterIT"
```

To exercise a sustained workload, set `-Dunify.load.waves=5`. The test accepts one to ten waves and defaults to one. Every wave uses the same JVM, database, drafts and pipelines. Each wave checks response bodies, published files, queue alarms and recovery. Each engine's preview p95 is printed separately for diagnosis. The seven limits still apply to the slowest combined p95 values, lowest throughput and peak resource use across the run. Oversized inputs are checked after the last wave.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ServerLoadCheck" "-Dunify.load.waves=5"
```

## 30 December stabilisation run

A repeat of the single-wave check exceeded the 180 ms preview limit at 196.15 ms. A separate lock test reproduced the timeout with a single concurrent design reader. The fix allows independent preview history inserts while preserving the shared lock on the design through commit. The five-wave run used the original limits.

| Wave | SQLite preview p95 (ms) | DuckDB preview p95 (ms) | Combined p95 (ms) | Queue p95 (ms) | Jobs/s |
|---|---:|---:|---:|---:|---:|
| 1 | 113.72 | 162.01 | 134.17 | 8,028 | 4.62 |
| 2 | 57.86 | 86.84 | 80.99 | 7,911 | 5.07 |
| 3 | 58.84 | 96.39 | 81.70 | 7,874 | 5.05 |
| 4 | 49.27 | 79.90 | 71.52 | 7,838 | 5.15 |
| 5 | 43.83 | 73.48 | 67.15 | 7,910 | 5.14 |

Across 1,280 previews and 240 executions, the measured peaks were 100.64 MiB heap, 311.70 MiB native, 440.75 MiB resident and 0.77 MiB temporary storage. All 6 million published rows matched the input files. Both oversized jobs failed before publication and the subsequent previews succeeded. These measurements cover five local bursts. Deployment traffic and long-running memory behaviour still need separate verification.

### Repeat after the queue and catalogue fixes

A fresh five-wave run on the final package used the same thresholds and inputs. All seven limits passed.

| Wave | SQLite preview p95 (ms) | DuckDB preview p95 (ms) | Combined p95 (ms) | Queue p95 (ms) | Jobs/s |
|---|---:|---:|---:|---:|---:|
| 1 | 80.45 | 116.29 | 109.84 | 7,776 | 4.83 |
| 2 | 48.55 | 81.72 | 76.37 | 8,105 | 4.98 |
| 3 | 67.43 | 121.95 | 102.89 | 8,408 | 4.67 |
| 4 | 91.73 | 191.44 | 169.44 | 9,013 | 4.32 |
| 5 | 100.59 | 192.56 | 146.32 | 8,633 | 4.43 |

The 180 ms limit applies to combined preview latency. DuckDB exceeded that value in the last two waves. Retain the per-engine measurements when assessing representative deployment traffic. Peak heap, native, resident and temporary usage were 100.32, 348.49, 454.07 and 0.77 MiB. The two oversized jobs failed before publication and both engines recovered.

## 31 December DuckDB startup

The first wave on the previous package breached the 180 ms combined limit. The [driver regression](../unify-engine-duckdb/src/test/java/dev/mars/jtable/engine/duckdb/DuckDbEngineTest.java) queried DuckDB settings immediately after the native connection opened. It showed that the server applied restrictions only after opening with the host defaults. The [restricted engine](../unify-engine-duckdb/src/main/java/dev/mars/jtable/engine/duckdb/DuckDbEngine.java) now supplies all five restrictions at creation. Each preview still opens a fresh database.

Each row below represents a fresh server and PostgreSQL database, five waves, 1,280 previews, 240 jobs and both oversize recovery checks. Latencies are the worst wave p95 per column. Throughput is the lowest wave rate.

| Package | SQLite (ms) | DuckDB (ms) | Combined (ms) | Queue (ms) | Jobs/s | Result |
|---|---:|---:|---:|---:|---:|---|
| Previous | 170.27 | 294.91 | 240.55 | 8,539 | 4.31 | Preview limit exceeded |
| Startup fix | 74.67 | 101.35 | 100.12 | 7,866 | 5.13 | All seven passed |
| Clean rebuild | 66.48 | 92.59 | 88.59 | 7,382 | 5.40 | All seven passed |

Across both retests the highest measured heap, native, resident and temporary usage were 100.55, 371.26, 456.02 and 0.77 MiB respectively. No profile limits changed. The per-engine figures remain diagnostic.

A separate local JDBC comparison timed opening, configuring and closing an empty database, with five warm-ups and 120 measured iterations per setting. It rotated the order of three variants. The old setup had p95 of 18.37 ms, setting only the thread count at creation took 17.16 ms and setting all five limits at creation took 15.88 ms. SQLite latency also varied between server runs. The full API difference cannot be attributed solely to DuckDB startup. Repeat these checks with representative deployment traffic.

### 31 December readiness regression

The clean package with the expanded PostgreSQL readiness probe passed five waves on one server using the unchanged profile. All 1,280 previews and 240 executions completed. The worst combined preview p95 was 126.30 ms, compared with the 180 ms limit. Per-engine peaks were 95.05 ms for SQLite and 145.45 ms for DuckDB. Queue p95 peaked at 8.35 seconds and the lowest throughput was 4.64 jobs/s. Peaks for heap, native, resident and temporary storage were 100.00, 318.88, 437.04 and 0.77 MiB. Both oversized jobs failed before publication and both engines recovered.

## 1 January 2027 single-node retest

In the first six-check Maven run, the five-wave [HTTPS rehearsal](DEPLOYMENT_REHEARSAL.md) passed. The separate single-node check at the end of that run failed the 180 ms combined preview limit at 251.51 ms. SQLite reached 98.98 ms and DuckDB 314.66 ms. The remaining six measurements were within limits.

The independent five-wave run used the same code and original limits. All seven passed. The worst combined p95 was 102.16 ms, queue p95 reached 8,308.54 ms and throughput stayed at or above 4.88 jobs/s. Heap peaked at 99.84 MiB, native memory at 318.49 MiB, resident memory at 441.21 MiB and temporary storage at 0.7683 MiB.

| Wave | SQLite preview p95 (ms) | DuckDB preview p95 (ms) | Combined p95 (ms) | Queue p95 (ms) | Jobs/s |
|---|---:|---:|---:|---:|---:|
| 1 | 75.72 | 116.82 | 102.16 | 7,695 | 4.91 |
| 2 | 53.02 | 73.91 | 71.21 | 8,232 | 4.89 |
| 3 | 63.14 | 98.22 | 89.55 | 8,035 | 4.92 |
| 4 | 52.20 | 75.61 | 69.67 | 7,775 | 5.18 |
| 5 | 45.72 | 70.29 | 67.94 | 8,309 | 4.96 |

Repeating the original six-check Maven invocation without changes passed all six tests. Single-node combined preview p95 was 88.42 ms, SQLite was 65.52 ms and DuckDB was 95.58 ms. Queue p95 was 7,827.11 ms at 5.00 jobs/s. All seven limits passed.

Host utilisation varied during the follow-up run. There is no CPU trace covering the original failure, so its cause remains undetermined.

## Preview history and latency diagnostics

Three fresh single-node trials with the previous harness measured combined preview p95 of 80.65, 112.25 and 112.44 ms. None reproduced the earlier 251.51 ms result. A fault trial discarded the measured preview rows with an after-insert trigger. All seven performance checks still passed. The output CSV alone could not establish whether a preview had been recorded.

[ServerLoadCheck](../unify-server/src/test/java/dev/mars/unify/server/ServerLoadCheck.java) and [DeploymentCheck](../unify-server/src/test/java/dev/mars/unify/server/DeploymentCheck.java) now keep the ID, engine and HTTP time for each measured preview. A single PostgreSQL query after each wave checks all 256 IDs. It excludes setup and warm-up records. Missing or duplicate IDs, incorrect engines, incomplete previews and invalid recorded durations fail the check. The query runs after the execution timer and client timers stop.

- **Round trip** measures the generated client's call, including decoding. The combined p95 still determines the 180 ms result.
- **Recorded time** measures the pipeline and subsequent design checks up to the call to record history in [Runs.process](../unify-core/src/main/java/dev/mars/jtable/host/Runs.java). PostgreSQL stores this duration at whole-millisecond precision.
- **Remainder** subtracts recorded time from the matching client time for each request before calculating p95. This includes work before processing, the history write and commit, HTTP handling, decoding and rounding. The two component percentiles need not sum to the round-trip p95.

Java Flight Recorder reports mean and peak sampled machine CPU load and the longest JVM garbage collection pause over the measured interval for each process. These diagnostics do not set new thresholds. A run-wide peak cannot establish what caused a particular slow request.

### Verification on 1 January 2027

All three selected checks passed without skips. The regression removes a measured preview from PostgreSQL while a different preview remains. A second, temporary fault injection discarded all 256 measured rows and the updated harness rejected all 256 missing IDs. The normal runs verified 1,280 persisted previews and 240 executions on each topology. Both passed the original seven limits.

| Five-wave run | Worst preview p95 | Worst queue p95 | Lowest throughput | Mean host CPU | Longest GC pause |
| --- | ---: | ---: | ---: | ---: | ---: |
| Direct, one JVM | 90.54 ms | 7,546.28 ms | 5.18 jobs/s | 42.4% | 6.57 ms |
| HTTPS, two JVMs | 161.02 ms | 7,018.60 ms | 4.73 jobs/s | 54.9% | 14.65 ms |

Both runs had their highest combined preview p95 in the first wave. The table below gives the separate first-wave percentiles. Each engine handled 128 measured requests per wave. The independent fault test's one-row control is excluded.

| First wave | Engine | Round trip p95 | Recorded p95 | Remainder p95 |
| --- | --- | ---: | ---: | ---: |
| Direct | SQLite | 69.18 ms | 35 ms | 33.02 ms |
| Direct | DuckDB | 98.60 ms | 67 ms | 32.60 ms |
| HTTPS | SQLite | 134.41 ms | 51 ms | 90.06 ms |
| HTTPS | DuckDB | 174.39 ms | 92 ms | 87.68 ms |

The two runs differ in topology, routing, authentication and host utilisation. Those differences prevent attributing the entire gap to TLS or a particular engine. The original single-node spike remains unexplained.

```powershell
mvn -pl unify-server -am verify "-Dit.test=DeploymentCheck,ServerLoadCheck" "-Dunify.load.waves=5" "-Dunify.deployment.waves=5"
if ($LASTEXITCODE) { throw "Preview history or load check failed" }
```

## Operational alerts

The [monitor](../scripts/README.md#check-run-alertssh) reads seven columns through a restricted role in the test database. The live check uses a one-second diagnostic threshold to detect the burst and confirms it clears after completion. A separate cluster scenario exercises expired claims, sensitive owner loss, uncertain delivery, aged events and a missing store. Configure polling and notification routing on the deployment network before the pilot.
