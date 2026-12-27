# Engine qualification for Windows 11 and JDK 25

On 27 December 2026 the [Java selector](../unify-core/src/main/java/dev/mars/jtable/pipeline/selection/EngineSelector.java) was checked with SQLite 3.42.0 and DuckDB v1.5.6 on Windows 11 amd64, OpenJDK 25+36-3489. The [profile](../data/qualification/windows-11-jdk25.json) is version `2026.12.27.2`. Java hosts can pass the result of `SelectionProfile.parse` to `EngineSelector`. The service still requires a chosen engine and enforces 16 MiB per live file or HTTP response and 250,000 source records per execution.

## What passed

[StagesTest](../unify-server/src/test/java/dev/mars/unify/server/StagesTest.java) checks the six-stage holdings calculation against an independent answer key and compares the bytes, counts and lineage on both engines. [PortableSqlTest](../unify-server/src/test/java/dev/mars/unify/server/PortableSqlTest.java) checks values and errors on each backend. These correctness tests run independently of timing.

Two campaigns each ran 600 JVMs, with one cold and one warm operation per process. Each campaign covered 120 cases with five repetitions on each engine. The [release check](../unify-core/src/main/java/dev/mars/jtable/pipeline/selection/ReleaseCheck.java) rejected the first candidate because 11 decisions changed in the independent rerun. All 11 switched between eligible engines. We regenerated the profile from the second campaign. The final worker reproduced both profiles byte for byte from the saved measurements. [EngineMatrixTest](../unify-server/src/test/java/dev/mars/unify/server/EngineMatrixTest.java) checks evidence completeness, selection metadata and the selector at both ends of each range through ten million records. These are selector checks. The measured sizes are listed below.

The 68 derived ranges select SQLite in 26 and DuckDB in 18. The other 24 reject automatic selection before source reads. The table counts cases where all five runs finished within budget, out of twelve combinations of shape and engine state per cell.

| Total source records | SQLite 64 MiB | DuckDB 128 MiB | SQLite 16 MiB | DuckDB 32 MiB |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 12 | 12 | 12 | 12 |
| 10,000 | 12 | 12 | 12 | 12 |
| 100,000 | 12 | 12 | 12 | 12 |
| 1,000,000 | 12 | 8 | 0 | 0 |
| 10,000,000 | 0 | 0 | 0 | 0 |

At ten million records both engines exhausted their budgets during loading. Failed measurements record time to rejection. For example, at 100,000 records a default-budget scan completed on both engines. Cold p50/p95 was 851/1,037 ms on SQLite and 994/1,185 ms on DuckDB. Warm p50/p95 was 246/307 ms on SQLite and 154/163 ms on DuckDB. Eligibility requires five successful runs. The lower p95 wins, with lower measured memory breaking ties within 10%.

## Measurement scope

- The [worker](../unify-server/src/test/java/dev/mars/unify/server/EngineMatrix.java) measures scan, sort, aggregation, left join, inner join with aggregation and a four-source join. It reads CSV facts, adds one H2 JDBC lookup for two-source workloads and adds staged loopback HTTP JSON and another CSV lookup for four-source workloads. Lookup rows count towards the total. Every completed run checks the published CSV against expected output.
- The 1,000-row fixture uses 64 string columns, the 10,000-row fixture uses 16 and the larger fixtures use four. The payload is 128 bytes at the smallest and largest sizes and one byte elsewhere. Width and size vary together. The profile interpolates between sampled sizes using the [derivation rule](../unify-core/src/main/java/dev/mars/jtable/pipeline/selection/ProfileDerivation.java).
- Startup measures the engine open. Elapsed time runs from open through publication, excluding fixture creation and planning. The worker requests GC before measuring retained heap. The native-memory estimate is peak process working set above the initial JVM baseline. It includes heap and VM overhead. The warm process inherits the cold high-water mark. Temporary bytes count the larger of the staged HTTP response and staged result. The engines have no spill allowance. Fixture files, driver extraction and JVM files are excluded.
- Five JVMs ran concurrently with two active processors each and a 384 MiB heap cap. Other build activity overlapped parts of the runs. The changed decisions show the sensitivity to load. Repeat on the deployment hardware before relying on the choices for another workload.

## Reproduce or compare

Use PowerShell 7 on Windows with JDK 25 on PATH. Allow about 4 GB of fixture space per campaign. Use a fresh output directory for each independent measurement. Reusing a directory resumes the same campaign with frozen binaries and completed pairs.

```powershell
mvn clean verify
./scripts/measure-engines.ps1 -Output target/qualification-new -Version 2026.12.27.3
```

The [script](../scripts/measure-engines.ps1) writes the candidate as `profile.json` under the output directory. It compares the measurements against the tracked profile by default. Use `-Baseline` to compare against another candidate. A nonzero result blocks release. Investigate missing or inconsistent measurements first. For changed decisions, review the regenerated candidate, version it separately, replace the tracked profile and rerun verification. Comparing a candidate with its own measurements only establishes internal consistency.
