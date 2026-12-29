# Unify development scripts

## Scripts

### `check-run-alerts.sh`

Run this [read-only check](check-run-alerts.sh) once per shared PostgreSQL 18 store from a POSIX host with `psql`. Configure the connection with a libpq service and a password file or equivalent deployment secret. Grant the monitoring role database connection, schema usage and only the following table access.

```sql
GRANT SELECT (mode, status, submitted_at, lease_until, issue, destination, ended_at)
ON run_record TO run_monitor;
```

```sh
PGSERVICE=unify_monitor UNIFY_QUEUE_SECONDS=60 sh scripts/check-run-alerts.sh
```

Schedule the check every minute. The default queue threshold is 60 seconds. Set a positive whole number of seconds appropriate for the deployment. The check has five-second connection and statement timeouts. It prints counts only and sends no notifications itself. Route exit codes through the deployment's monitoring service.

| Exit | Meaning | Response |
|---|---|---|
| 0 | OK | No matching execution in the current window. |
| 2 | CRITICAL | Investigate the nonzero counts below. |
| 3 | UNKNOWN | Check configuration, connectivity and permissions. Treat missing samples as a monitoring failure. |

- **queue** counts executions waiting at least the configured duration. Check worker availability and the rate at which jobs finish.
- **expired** includes overdue worker and queued owner leases plus runs that ended with `worker-lease-expired` or `sensitive-parameters-unavailable` in the last 15 minutes. Check the affected instance and use fresh sensitive inputs when a repeat is appropriate.
- **unknown** counts executions ending with destination `UNKNOWN` in the last 15 minutes. Reconcile the destination with history before requesting a repeat. One run may count in both expired and unknown.

The window uses retained execution history. Ensure retention covers the polling interval. A cleared count does not confirm that an uncertain write was reconciled. Keep the incident open until reviewed. For the load measurements and live queue check, see [server qualification](../docs/SERVER_QUALIFICATION.md).

### `test-production-stack.ps1`

Run from the Unify repository root with sibling checkouts named `unify-query-studio` and `annper`. Use `-ProjectsRoot` to specify another parent directory. This read-only check compares the shared section of all three [production plans](../docs/IMPLEMENTATION_PLAN.md#adoption-across-the-three-projects). A missing plan or different baseline fails either command.

```powershell
./scripts/test-production-stack.ps1
./scripts/test-production-stack.ps1 -RequireManifests
```

The first command reports outstanding implementation gaps. The second also fails for missing or inconsistent tracked declarations. It checks the root Java release, Quarkus BOM and direct extensions, and exact versions of the main UI packages. The paths for planned modules follow the working plans. Update them if the qualified layout changes. This check cannot verify resolved transitive versions, screen behavior or architectural boundaries. Those require the builds and acceptance tests in each project.

### `run-ui-mockup-tests.ps1`
Runs the UI mockup's in-browser tests (`ui-mockup/index.html?tests`) in headless Microsoft Edge or Google Chrome and exits with 0 (all passed), 1 (a test failed) or 2 (no result). Nothing to install. See [docs/UI_MOCKUP.md](../docs/USER_GUIDE.md#verification).

```powershell
./run-ui-mockup-tests.ps1            # all tests
./run-ui-mockup-tests.ps1 -Desktop   # logic and desktop/laptop workflows
./run-ui-mockup-tests.ps1 logic      # or: ui
./run-ui-mockup-tests.ps1 -All       # list every test, not only failures
```

Keep the [offline files](../docs/USER_GUIDE.md#offline-files) together, including the `js/` folder. For ordinary offline startup, open [index.html](../ui-mockup/index.html) or [visualizer.html](../ui-mockup/visualizer.html) without the test query. From the repository root, run `npm ci --prefix ui-mockup --ignore-scripts` after checkout or a lockfile change, then `npm test --prefix ui-mockup` and `.\scripts\run-ui-mockup-tests.ps1 -Desktop`. The 20 December run passed all 65 Node tests and 465 Edge cases. The [verification record](../docs/archive/2026-12-21/UI_MODULARISATION_TASKS.md#implementation-record) distinguishes automated chooser tests from native dialog interaction.

### `add-license-headers.ps1`
Adds Apache License 2.0 headers to Java files that don't have them.

**Usage:**
```powershell
# Add headers to files without them
./add-license-headers.ps1

# Dry run to see what would be changed
./add-license-headers.ps1 -DryRun

# Force update even if headers already exist
./add-license-headers.ps1 -Force

# Clean malformed headers while adding license headers
./add-license-headers.ps1 -CleanHeaders
```

**Features:**
- Detects existing license headers and skips files that already have them
- Can clean malformed headers (like "class: ClassName" patterns)
- Removes duplicate license headers
- Inserts headers before package declarations
- Supports dry run mode for testing

### `update-java-headers.ps1`
Cleans and standardizes Java file headers by removing malformed patterns and ensuring proper Apache license headers.

**Usage:**
```powershell
# Clean headers and ensure proper license headers
./update-java-headers.ps1

# Dry run to see what would be changed
./update-java-headers.ps1 -DryRun

# Force update all files regardless of current state
./update-java-headers.ps1 -Force
```

**Features:**
- Removes malformed JavaDoc headers with "class: ClassName" patterns
- Removes orphaned single-line comments with old file paths
- Removes duplicate Apache license headers
- Ensures clean, standardized Apache License 2.0 headers
- Provides detailed progress reporting

## What Gets Cleaned

The scripts identify and remove these problematic patterns:

1. **Malformed JavaDoc headers:**
   ```java
   /**
    * class: ClassName
    *
    * Project: Unify
    * Author: Mark Andrew Ray-Smith Cityline Ltd
    * Copyright (c) 2025
    */
   ```

2. **Orphaned file path comments:**
   ```java
   // src/main/java/dev/mars/model/Column.java
   ```

3. **Duplicate license headers:**
   - Multiple Apache license blocks in the same file
   - Malformed license headers

## Result

After running the scripts, all Java files will have clean, standardized headers:

```java
/*
 * Copyright 2025 Mark Andrew Ray-Smith Cityline Ltd
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package dev.mars.jtable.core.table;
```

## Execution Policy

If you encounter execution policy errors, run:
```powershell
powershell -ExecutionPolicy Bypass -File script-name.ps1
```

## Notes

- Scripts automatically exclude files in `target` directories
- Module-info.java and package-info.java files are handled appropriately
- All changes preserve the original functionality of the code
- The scripts are safe to run multiple times
