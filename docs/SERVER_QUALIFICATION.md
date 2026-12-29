# Packaged server load qualification

On 29 December 2026 the P07 workload used Windows 11 x64 (build 26340), an Intel Core Ultra 9 185H, OpenJDK 25+36-3489 and PostgreSQL 18.6 in Docker. The packaged JVM used two workers, a 128–512 MiB heap and `-XX:ActiveProcessorCount=4`. This setting controls JVM sizing. The host did not reserve four physical cores.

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
- [LoadResources](../unify-server/src/test/java/dev/mars/unify/server/LoadResources.java) uses a memory-only Java Flight Recorder configuration. Heap is the largest GC summary during the measurement. Native memory is the sum of the largest committed values for JVM memory tags other than Java Heap. Peaks may occur at different times. Native memory tracking omits third-party native allocations. Process resident memory includes the engines. Do not add these measurements together.
- Resident memory and native tags are sampled at 100 ms. Temporary bytes are sampled at 10 ms intervals by summing partial destination files and growth in the JVM temporary directory above the warmed baseline. The recording is stored separately. A Windows rename can deny access to a staging file during publication. The sampler verifies the file disappeared after a short delay and fails on persistent denial. Sampling can miss brief peaks. This case does not establish a spill limit or capacity for a production filesystem.

## Reproduction

Run with JDK 25, Maven and Docker from the repository root. Keep the host free of other heavy workloads. The opt-in check prints a JSON measurement line prefixed with `P07` and fails if a measurement is missing or outside the profile. Ordinary verification includes the PostgreSQL alert scenario in `ClusterIT`.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ServerLoadCheck,ClusterIT"
```

## Operational alerts

The [monitor](../scripts/README.md#check-run-alertssh) reads seven columns through a restricted role in the test database. The live check uses a one-second diagnostic threshold to detect the burst and confirms it clears after completion. A separate cluster scenario exercises expired claims, sensitive owner loss, uncertain delivery, aged events and a missing store. Configure polling and notification routing on the deployment network before the pilot.
