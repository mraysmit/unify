# Unify

[![Java](https://img.shields.io/badge/Java-25-orange.svg)](https://openjdk.java.net/projects/jdk/25/)
[![Maven](https://img.shields.io/badge/Maven-3.9.11-blue.svg)](https://maven.apache.org/)
[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Build Status](https://img.shields.io/badge/Build-Passing-brightgreen.svg)](#)
[![Coverage](https://img.shields.io/badge/Coverage-JaCoCo-yellow.svg)](#)
[![Modules](https://img.shields.io/badge/Modules-6-blue.svg)](docs/TECHNICAL_DESIGN.md#module-architecture)
[![Data Formats](https://img.shields.io/badge/Formats-CSV%20|%20JSON%20|%20XML%20|%20JDBC%20|%20REST-informational.svg)](#supported-data-formats)

**Unify** is a comprehensive Java data integration framework that provides a unified interface for working with diverse data sources and formats. Built on the adapter pattern, Unify enables seamless data transformation, mapping, and processing across multiple data formats including CSV, JSON, XML, databases (JDBC) and REST APIs.

## 🚀 Key Features

- **Universal Data Access**: Connect to multiple data sources through a unified table interface
- **Format Agnostic**: Support for CSV, JSON, XML, JDBC and REST APIs
- **Flexible Mapping**: Configurable data mapping with serialization support (JSON, YAML, JDBC)
- **Performance Optimized**: Multiple table implementations optimized for different usage patterns
- **Modular architecture** — One embedded library with optional SQLite and DuckDB engines
- **Comprehensive Testing**: Extensive test coverage with JUnit 5 and property-based testing
- **Deployment** — Use the headless Java 25 library or package the React Workbench with Quarkus.

## 🏗️ Architecture Overview

The Workbench and embedded Java clients share the same processing library.

### Core Concepts

- **Table Interface (`ITable`)**: Central abstraction for tabular data with support for columns, rows, and type inference
- **Adapter Pattern**: Decouples table operations from specific data source implementations
- **Mapping Framework**: Configurable data transformation with support for multiple serialization formats
- **Connection Management**: Unified connection handling for databases, files, and web services

### Supported Data Formats

| Format | Read | Write | Features |
|--------|------|-------|----------|
| **CSV** | ✅ | ✅ | Header support, custom delimiters, encoding options |
| **JSON** | ✅ | ✅ | Nested objects, arrays, schema validation |
| **XML** | ✅ | ✅ | XPath queries, namespace support, schema validation |
| **JDBC** | ✅ | ✅ | H2, SQLite, [Oracle Database and Microsoft SQL Server](#oracle-and-microsoft-sql-server). |
| **REST APIs** | ✅ | ❌ | UTF-8 flat JSON, headered CSV, or raw XML in a single `response` field |
| **NoSQL** | ❌ | ❌ | Reserved API. Connection and read attempts throw `UnsupportedOperationException`. |

## 📦 Modules

The default build produces six Unify JARs. The parent POM coordinates the build. The `workbench` profile includes the UI by default.

| Module | Contents |
| --- | --- |
| `unify-core` | Tables, connectors, definitions, SQL planning, pipelines and the embedded host API |
| `unify-engine-sqlite` | SQLite engine and its JDBC driver dependency |
| `unify-engine-duckdb` | DuckDB engine and its JDBC driver dependency |
| `unify-api` | REST resources and the OpenAPI contract |
| `unify-server` | Quarkus application, PostgreSQL store, Flyway migrations, identity and workers |
| `unify-ui` | Compiled React Workbench assets |

Examples and connector integration tests live in `unify-core/src/test`. Tests that run both engines live in `unify-server/src/test`. After `mvn clean verify`, open `unify-server/target/site/jacoco-aggregate/index.html` for combined Java coverage.

## Embedded Java example

Use Maven dependency `dev.mars.jtable:unify-core:1.0-SNAPSHOT` with Java 25. For JPMS, declare `requires dev.mars.jtable.core;` and include its dependencies on the module path. Add the engine artifacts you use or supply your own JDBC driver for a direct database connection. Compile this as `Example.java` to print one row.

```java
import dev.mars.jtable.core.model.ITable;
import dev.mars.jtable.core.table.Column;
import dev.mars.jtable.core.table.TableCore;
import java.util.Map;

public class Example {
    public static void main(String[] args) {
        ITable table = new TableCore("Holdings");
        table.addColumn(new Column<>("id", Integer.class, null));
        table.addColumn(new Column<>("name", String.class, null));
        table.addRow(Map.of("id", "1", "name", "Sample"));
        System.out.println(table.getRowCount());
    }
}
```

For runnable connector examples see the [CSV mapping tests](unify-core/src/test/java/dev/mars/jtable/io/files/csv/CSVMappingConnectionIntegrationTest.java), [PostgreSQL round trip](unify-core/src/test/java/dev/mars/jtable/integration/CSVToPostgreSQLDemoTest.java) and [HTTP reader tests](unify-core/src/test/java/dev/mars/jtable/io/files/rest/RESTReaderTest.java).

## Production Workbench

The Quarkus application serves the React Workbench and the versioned Java API. Both support workspace selection, reader registration and bundle exchange, scoped drafts, immutable versions, SQLite and DuckDB preview, queued execution, cancellation and run history. Each saved version pins its readers and any published SQL views. See the [processing checks](docs/IMPLEMENTATION_PLAN.md#p04-processing-evidence) for the verified scope.

The Workbench has the look and layout of the [Unify mockup](ui-mockup/index.html). The sidebar opens **Workbench**, **Catalogue**, **Pipelines**, **Connections**, **Definition library**, **Run history** and **Organisation structure**. The button at the top left changes the organisation, namespace or design workspace. The information buttons explain nearby controls.

Run `mvn clean verify` on JDK 25. Keep the entire `unify-server/target/quarkus-app/` directory together. Configure the following environment variables before launching `java -jar unify-server/target/quarkus-app/quarkus-run.jar`.

| Variable | Value |
| --- | --- |
| `UNIFY_ISSUER` | OIDC issuer URL with discovery and signing keys |
| `UNIFY_AUDIENCE` | Required API access-token audience |
| `UNIFY_BROWSER_CLIENT` | Public client ID for authorization code with PKCE. Register the exact HTTPS callback ending in `/ui/` and allow the Workbench origin at the issuer. |
| `UNIFY_DB_URL` | JDBC URL for a dedicated PostgreSQL 18 database |
| `UNIFY_DB_USER`, `UNIFY_DB_PASSWORD` | Database credentials. The application account needs permission to apply Flyway migrations in its schema. |
| `UNIFY_ORGANISATION`, `UNIFY_NAMESPACE` | Stable UUIDs for the first organisation and its default namespace on a fresh installation |
| `UNIFY_ADMIN_GROUP` | Exact OIDC group for the initial organisation administrator grant |
| `UNIFY_CSV_ROOT` | Required server directory for namespace inputs and outputs. Use an absolute path on a local filesystem supporting hard links. |
| `UNIFY_WORKERS` | Optional concurrent execution limit per instance, 1–16, default 2 |

**Database compatibility.** Use a dedicated PostgreSQL 18 database. The server checks the major version on every startup. Flyway creates a new store from [one baseline](unify-server/src/main/resources/db/migration/V1__configuration.sql). The consolidated V1 replaces the five historical scripts recorded in Git. For an earlier installation, follow the [offline transfer procedure](docs/STORE_TRANSFER.md). The packaged command checks the legacy history, rejects active work and copies into an empty PostgreSQL 18 database. Keep the source intact until verification and cutover are complete.

**Preparing a namespace** requires a trusted directory at `<UNIFY_CSV_ROOT>/<organisation UUID>/<namespace UUID>/`. Use the scope IDs shown under **Organisation structure**. Give the service read access to `input.csv` and permission to create files, links and temporary files in that directory. Keep the directory under deployment control, avoid symbolic links and keep the input stable during a run. The server stages the output beside the input and publishes it as `<run UUID>.csv` without overwriting an existing file. Each run reads the current input. The first binding reads `input.csv`. Additional bindings read `reader-<provider UUID>.csv` in the same directory. The deployment operator supplies the live files.

**Upgrading from P01** requires an explicit administrator group. The old `UNIFY_DISCOVERY_GROUP` is ignored. Choose a group with administrative authority. To preserve read-only access, add the former group as a Viewer using the grants API. The service seeds an empty store once. Restarting does not recreate revoked grants. The previous workflow stored no user definitions to migrate. Keep the configured issuer stable because grants and preferences use its group names and subject IDs.

Use `GET /api/v1/contexts` to discover authorised combinations of organisation, namespace and workspace. Administrators use `POST /api/v1/orgs/{org}/grants` with a group and role, optionally adding `?namespace={ns}` to limit the grant. Read and revoke it at the same scope. Roles are `VIEWER`, `EDITOR`, `PUBLISHER`, `OPERATOR` and `ADMINISTRATOR`. The last organisation-wide administrator is protected.

**Saving work** starts with a Publisher or Administrator registering a CSV reader. In **Catalogue**, choose **New reader**. As an Editor, choose **Start pipeline** on that reader, enter a name and select **Apply to draft**. In the Workbench, paste a headered sample into **Sample data**, choose **Preview pipeline** and inspect or download up to 100 records by default. **Save version** takes an optional note, repeats the sample check and publishes an immutable version in the namespace. The sample stays local to the open editor between requests. Supply it again after reopening a draft. For a stale draft, keep your edits with **Save as copy** or reload before trying again. An API client uses `If-Match: "0"` for a new draft, then sends the latest quoted revision. A stale draft returns 412. Saving from an older published version returns 409 and leaves the draft intact.

**Using typed processing** is optional for CSV. In the Workbench, choose **Use typed stages** to start from an example with id and name fields. Select SQLite or DuckDB in the toolbar, then **Check plan** to inspect the output types and field origins without reading data. The example expects the following sample.

```csv
id,name
002,Marie
001,Chen
```

Preview and check that `001,Chen` is first. For a different header, select the source stage and edit its **Fields**. **Configure pipeline** shows the whole definition as JSON under **Advanced definition**. Every binding declares an ordered field list, an alias and a pinned reader. Each stage names the inputs that its query can see. The final stage must be `OUTPUT`. Keep column and alias case exact. Use double quotes for SQL identifiers containing spaces or reserved words. For multiple bindings, paste one JSON object with a string in the corresponding sample format for each alias. The [holdings fixture](unify-server/src/test/java/dev/mars/unify/server/StagesTest.java) shows the complete six-stage example with the expected file.

**Building stages** starts in the **Pipeline stages** strip. Select a source or stage, choose **Add stage** and pick the kind. It goes after the selection, or in front of the output. **Stage settings** renames, moves or removes the selected stage. In a narrow window, open it with the **Stage settings** button.

| Stage | Settings |
| --- | --- |
| Transform, output | Result fields in order. Each takes a source field with ordered rules, or an expression. The rules trim spaces, change ASCII letter case, turn empty text into null, convert whole numbers to decimals and replace null. Optionally filter and sort the records. |
| Validation | Ordered checks on presence, range, length or permitted values, or your own condition. A record must pass every check. Null passes unless you add **Is present**. A condition of your own must be true. A failing record stops the run unless **Reject invalid rows and continue** is selected. |
| Join | Two inputs, the records to keep, key pairs and result fields. A repeated name on the right starts with `right_` and can be edited. **Expected relationship** stops a preview or run when a key repeats on a side that should have it once. |
| SQL query | The statement, its declared inputs, typed parameters and optional expected result schema. |

The **SQL** tab shows the statement behind any form. That statement is what the pipeline stores. A statement that the form cannot represent exactly stays in SQL. So does one with parameters. Every result field needs a unique name. An older pipeline that returns the same name twice is now refused until you add aliases.

Each `?` in a statement takes the next typed parameter in the list. Enter dates as `2026-01-02`, times as `09:30:00` and local date-times as `2026-01-02T09:30:00`. Set defaults in **Stage settings**. Defaults are saved with the pipeline and included in exported bundles. Operators can override values for one execution under **Run saved version**. Keep secrets out of both defaults and overrides.

For a SQL stage, open **Parameters** and choose **Use result as expected schema** to keep the current column order, names, types and nullability as a requirement. **Check plan** reports any mismatch before reading records. To accept a deliberate change, clear the expected schema, check the new result, then declare it again.

**Pending edits** are applied before a preview, a saved version, a run, a change of stage or a switch of workspace. If the edits fail a check, nothing changes and the edits stay in the editor. **Apply to draft** and **Save version** also check the current sample. Opening another pipeline or signing out asks whether to save or discard them.

**Reader versions** are pinned. A Publisher chooses **Inspect** on the reader in **Catalogue**, then **Revise reader**, to save the next version. Existing pipelines keep theirs. Select the source stage and choose **Use reader v2** to move that input. A changed format resets the source settings and fields and needs a new sample.

### Connectors and exchange

In **Catalogue**, choose **New reader** and select a format. Starting a pipeline with a non-CSV reader fills in an editable two-column recipe. Match its fields to the data before applying. Select the output stage to choose the output format. For additional options, edit the binding’s `source` and the recipe’s `output` under **Configure pipeline → Advanced definition**. Changing the output format resets its options. A CSV input can omit `source` and a CSV output can omit `output`.

| Format | Reader settings | Output settings |
| --- | --- | --- |
| CSV | `headerRecord` defaults to 1. Use 0 with positional fields. Blank records fail unless `skipBlank` is true. | Use `headerRecord: 0` to omit the header. Choose LF or CRLF with `separator`. Both directions accept `delimiter`, `quote` and `nullToken`. |
| JSON | Read an array of flat objects. Set `member` for an array under one object key. | Set `member` for a wrapper and `indented: true` for pretty printing. |
| XML | Match `root`, `row` and `namespace` by local name and URI. Defaults are `records`, `row` and no namespace. | The same settings control element names. Null uses the XML Schema instance nil attribute. |
| H2 or SQLITE | Use a table or parameterised SELECT. Paste CSV with a header to sample result rows offline. | Append to an existing compatible table in one transaction. |
| HTTP_JSON | Paste a JSON response for preview. A run stages one response before loading the engine. | Input only. |

All inputs accept inclusive, one-based `first` and `last`. CSV counts logical records including a preamble and header. JDBC counts result rows. For example, `{"format":"CSV","headerRecord":2,"first":3,"last":8,"skipBlank":true}` selects up to six records following the header. Check skipped counts in the preview and run history.

**[Reuse a published SQL view](docs/USER_GUIDE.md#reuse-a-published-sql-view)** from the Catalogue. The namespace endpoint `POST /plans/bind-view` takes `recipe`, `viewId` and `version` and returns a validated recipe for review. Existing pipelines keep their version pins. Pipeline entries from `GET /definitions?kind=PIPELINE` include the saved flow, engine and latest retained run summary.

**Preview results** show the source records behind each row, field types and origins, issues and join matches. See [Preview results](docs/USER_GUIDE.md#preview-results). An API client can choose the request ID, follow `/preview-events` and stop a preview with `POST /previews/{id}/cancel` in the same workspace. A preview ends after 10 seconds.

Use **Load sample file**, paste text, or choose **Use example sample** for the default id and name fields. A failed reload restores the last accepted sample for the applied draft. Choose CSV input and output encodings separately. The supported values are `UTF-8` (default), `ISO-8859-1`, `windows-1252`, `UTF-16LE` and `UTF-16BE`. The reader rejects malformed bytes. The writer rejects unrepresentable characters before publication. Preview downloads use the same bytes as execution. For non-UTF-8 CSV, API clients should decode `sample.preparedBase64` to save the file. JDBC previews display rows only. File inputs use the CSV directory convention above with the appropriate extension. The default output is `<run UUID>.<csv|json|xml>`. Setting `"replace":true` explicitly targets `output.<extension>` and requires atomic replacement support on that filesystem.

**Named connections** say where an endpoint is and how to reach it. Editors configure them in the Workbench. Operators supply credentials and selected header values on the server.

1. In **Connections**, choose **New connection** and enter a name, type, use and location. **Validate settings** checks the entries without contacting anything. **Test connection** is optional and reads no records. For HTTP it completes the network handshake, and **Test with GET request** sends one request.
2. Select a source stage or the output and choose its connection. **New connection for …** opens the same editor and returns with the saved connection selected. Unapplied pipeline edits are kept.
3. Choose the file, table, source query or HTTP path to use. Preview again before saving.

| Type | Location | What each source or output adds |
| --- | --- | --- |
| Files | **Base directory**, such as `feeds/daily`. Enter `.` for the namespace directory itself. | A file name that ends in `.csv`, `.json` or `.xml` to match the format. Leave an output blank to create `<run UUID>.<extension>`. A named output is created once. Set `"replace":true` to replace it. |
| H2 database | **JDBC URL**, such as `jdbc:h2:file:ledger` for `ledger.mv.db` | A source reads a table by field name or runs a parameterised **Source query**. Outputs append to existing tables. |
| SQLite database | **JDBC URL**, such as `jdbc:sqlite:ledger.db`. The file ends in `.db`, `.sqlite` or `.sqlite3`. | As for H2 |
| Oracle Database | `jdbc:oracle:thin:@tcps://ora.example.org:2484/ledger` | [Named connection](#oracle-and-microsoft-sql-server), table or source query, append to an existing table |
| Microsoft SQL Server | `jdbc:sqlserver://sql.example.org:1433;databaseName=Reports` | As for Oracle |
| HTTP JSON | **Base URL** starting with `https://`. `http://` is accepted only for localhost. | A path and query below the base URL, such as `rates?date=2026-12-01`. Input only. |

**Database source queries** run on the source database when a job executes. Choose **Source query** on the input binding. For example, use `SELECT id, name FROM prices WHERE id > ? ORDER BY id` and add an INT32 parameter with value `100`. Result column labels must match the declared fields in order, including case. On H2, use aliases such as `ID AS "id"` if the database returns uppercase labels. Preview uses a CSV sample of the query result. It does not open the database or apply the filter to the sample.

Named connections accept one table, column names or `*`, optional `DISTINCT`, `AS` aliases, `WHERE` and `ORDER BY`. Use comparisons against positional `?` parameters, `LIKE ?`, `IS NULL` or `IS NOT NULL` and combine conditions with `AND` or `OR`. Add up to 32 parameters in placeholder order. Values are saved in the pipeline version and exported in bundles. Keep secrets out of these fields. Use pipeline stages for joins and calculations.

**HTTP request headers** are selected by name on the connection. The operator supplies non-secret values in `headers.properties` in that namespace's directory. Only selected entries are used. Names are case-insensitive. When no override is selected, the request uses `Accept: application/json`. Authentication uses the credential reference.

```properties
Accept=application/json
Accept-Language=en-GB
User-Agent=Unify
X-Request-ID=market-reader
```

Folders and database files must already exist inside the namespace directory. Absolute paths, `..`, symbolic links and extra JDBC URL settings are refused. HTTP timeouts default to 10,000 ms to connect and 30,000 ms to read. A run can be cancelled while it waits for a server.

Each connection version is immutable and a pipeline pins the version selected. Use **Edit connection** to save the next version, then select it in each pipeline that should change.

**HTTP and H2 credentials** are never entered in the Workbench. An Editor enters a credential reference, such as `workspace/rates-reader`. The operator lists it in `credentials.properties` in the namespace directory and sets the environment variable it names:

```properties
workspace/rates-reader=UNIFY_SECRET_RATES
workspace/ledger=loader:UNIFY_SECRET_LEDGER
```

Put a user name and a colon before the variable when the endpoint needs one. HTTP then uses Basic authentication instead of a Bearer token. A reference works only in the namespace that lists it. An Editor there can use the credential with any H2 or HTTPS endpoint they enter, so list only credentials you trust that namespace's Editors with.

### Oracle and Microsoft SQL Server

Use a named connection with format `ORACLE` or `SQLSERVER` on the reader or output. The server packages Oracle Thin and Microsoft JDBC drivers. PostgreSQL 18 remains the configuration store. SQLite and DuckDB remain the processing engines.

The live connector tests passed on 26 December 2026 with these versions.

| Database | JDBC driver | Test connection |
| --- | --- | --- |
| Oracle AI Database 26ai Free 23.26.4.0.0 | `ojdbc17` 23.26.4.0.0 | Loopback TCP to FREEPDB1 |
| SQL Server 2022 Developer CU10 (16.0.4095.4) | `mssql-jdbc` 13.6.3.jre11 | TLS with a trusted localhost certificate |

The tests cover connection checks, table and parameterised reads, schema-qualified appends, rollback, Unicode strings, nulls, booleans and timestamps. The live Oracle test also checks the session protocol when using TCPS. The Windows verification used Oracle TCPS and SQL Server TLS with trusted test certificates.

For each namespace, the operator creates `databases.properties` under `<UNIFY_CSV_ROOT>/<organisation UUID>/<namespace UUID>/`. For example,

```properties
finance/ledger.url=jdbc:oracle:thin:@tcps://ora.example.org:2484/ledger.example.org
finance/ledger.login=ledger_reader:UNIFY_SECRET_LEDGER
finance/report.url=jdbc:sqlserver://sql.example.org:1433;databaseName=Reports
finance/report.login=report_writer:UNIFY_SECRET_REPORT
```

Set the two named password environment variables on the server. Use a dedicated account with read access to source objects or insert access to destination tables and the metadata needed to validate them. Keep these logins separate from HTTP and H2 entries in `credentials.properties`. In **Connections**, enter the exact URL and the corresponding reference, such as `finance/ledger`. The server checks the approved URL before resolving the password. Driver options, inline credentials and missing references are rejected. Changing a URL under the same reference blocks old pins, so keep separate references for endpoints that remain in use.

Use a server certificate trusted by the service JVM with the configured host name. Oracle requires TCPS outside loopback. Local Oracle testing also accepts `jdbc:oracle:thin:@//127.0.0.1:1521/FREEPDB1`. SQL Server uses encryption and certificate verification, including on localhost. Set the explicit port. The connection and socket read timeout defaults are 10 and 30 seconds. SQL Server login timeouts round up to whole seconds.

Use **Test connection** on the saved connection to check reachability. Select an existing table by exact name or `schema.table`, or use a parameterised source query. Table and column identifiers are quoted, so use the stored case. For Oracle, `SELECT ID AS "id", NAME AS "name" FROM FINANCE.HOLDINGS WHERE ID > ?` returns lowercase labels. Outputs append transactionally to existing tables. Preview and save use headered CSV samples without opening either database.

**Live verification.** Use dedicated accounts that can create and drop a table in an isolated test schema. Set the following environment variables for each database you want to test.

| Database | JDBC URL | User | Password |
| --- | --- | --- | --- |
| Oracle | `UNIFY_IT_ORACLE_URL` | `UNIFY_IT_ORACLE_USER` | `UNIFY_IT_ORACLE_PASSWORD` |
| SQL Server | `UNIFY_IT_SQLSERVER_URL` | `UNIFY_IT_SQLSERVER_USER` | `UNIFY_IT_SQLSERVER_PASSWORD` |

Run `mvn -pl unify-server -am test "-Dtest=ConnectorsTest#liveOracle+liveSqlServer" "-Dsurefire.failIfNoSpecifiedTests=false"`. A missing URL skips that product. Check the skipped count before recording a pass. Each enabled test probes the connection, creates a uniquely named table and drops it on exit. It checks rollback after a duplicate key and after closing without a commit, then appends the same keys successfully and verifies table and parameterised reads.

### Default connections and execution

For local databases, files and HTTP, choose **Deployment default** to use the files below. Existing pipelines continue to use them.

**Default server connections** belong in the namespace directory. Choose **Inspect** on the reader to find its provider UUID. Keep these UTF-8 Java properties files under deployment control.

- For an H2 or SQLite reader, create `reader-<provider UUID>.properties`. Set `file=market` for an existing `market.mv.db` or `market.sqlite`. Set `table=prices` or `query=SELECT * FROM prices WHERE id > ? ORDER BY id` with `param.1=100`. Use consecutive parameter numbers. H2 accepts `user` and an environment variable reference such as `credential=UNIFY_SECRET_MARKET`.
- For H2 or SQLite output, use `output.properties` with `format=H2` or `format=SQLITE`, a database basename in `file`, and the exact destination `table`. H2 uses the same credential convention.
- For HTTP, use `reader-<provider UUID>.properties` with `url`, optional `timeoutMs` (default 5000, maximum 10000) and optional Bearer credential reference. Use HTTPS except for loopback tests. Permitted header properties are `header.Accept`, `header.Accept-Language`, `header.User-Agent` and `header.X-Request-ID`. Redirects fail. The response must be JSON within 16 MiB.

**Validate format** checks the saved reader without contacting its source. **Test connection** checks directory access, database connectivity or the network handshake. **Test GET** explicitly sends an HTTP request and discards its body. Verify deployment settings separately. Keep secrets out of names, descriptions, URLs and SQL.

**Export bundle**, in **Pipelines** or when you inspect a definition, downloads the selected version and its pinned dependencies. In the target namespace, open **Pipelines** and choose **Import bundle**, select the file and assign a new name for every conflict. Use **Check names** and confirm the import. All versions are created together under new IDs. Named connections travel with their settings and credential references, never a secret. Before running, supply the folders, databases and credentials they use in the target namespace, and any default files for the new reader IDs.

**Running a version** requires Operator or Administrator access. In **Pipelines**, choose **Run saved version**. Check **Run history** for counts and the destination outcome. Open a run to see its output and versions. Prepared records become a published file only on **Committed**. **Cancel run** requests cancellation until publication begins. For **Unknown**, check the destination and run ID before resubmitting. The service never retries an abandoned run automatically.

A client sends `POST /api/v1/orgs/{org}/namespaces/{ns}/executions` with `pipelineId`, `version` and a UUID `submissionKey`. Reuse the key after a lost response to recover the same run for that subject and namespace. A different version with the same key returns 409. Follow the returned location for status, append `/events` for authenticated progress or POST to `/cancel`. The namespace's `/runs` endpoint accepts `limit` and a `before` run ID. Filter by `pipelineId`, `status` and submission time with ISO 8601 instants `from` (inclusive) and `to` (exclusive). History includes the recorded pipeline name, stage row counts and join counts.

**Sensitive parameters.** Set `sensitive` to `true` on the SQL stage or JDBC source parameter declaration and omit the default. The API rejects a saved value for that declaration. Send a fresh, nonempty value in the operation's `parameters` array on each preview, version save, execution and repeat. Each entry has `stage` (the alias), `name` and `value`. Apply the draft without a sample first. Use inline samples with sensitive parameters. These previews return schema, counts and a warning. Rows, origins and prepared downloads are withheld because a query can project a sensitive value. Use credential references for connector authentication.

A service instance can hold up to 64 pending sensitive executions. Its workers claim them locally. The PostgreSQL queue holds an instance marker and a keyed retry verifier. The values and verifier key stay in memory. Route retries to the submitting instance using the same key and values. An unverifiable retry after restart or on another instance returns 409. Check history before submitting again. A queued job whose owner loses its lease fails with `sensitive-parameters-unavailable` before reading or writing data. The ordinary worker lease applies after claim.

To repeat a finished execution, send `POST /runs/{id}/repeat` under the same namespace with a new `submissionKey` and `parameters` for any required values or overrides. The service resolves the original version and checks permissions again. Omitted non-sensitive overrides use saved defaults. The new record identifies its predecessor in `repeatOf`. The [Run history page](docs/USER_GUIDE.md#inspect-and-repeat-a-run) lets Operators review the destination and enter fresh values before submission. Retry the identical request with the same key while its record is retained.

By default history is kept indefinitely. A database administrator can configure `run_retention` per namespace and mode (`PREVIEW` or `EXECUTION`) with either a positive `keep_count` or a positive `max_age` interval. Each completion removes at most 100 expired records. A host can also call `purge_expired_runs(namespace_uuid)`. Retention leaves published files intact. Once a record expires its submission key no longer protects against retries.

For a reusable sample, send `subject`, `revision` and `sample` to `POST /workspaces/{ws}/samples`. Send the returned `id` as `sampleId` with the session cookie instead of inline text on `/previews` or `/preview-events` under that workspace. Route the cookie to the same instance. Use `DELETE /workspaces/{ws}/samples` to clear the workspace session. Handles are limited to 64 per instance and expire after 30 idle minutes by default (`unify.samples.idle-timeout`). Restarting the instance discards them. See the [API smoke tests](docs/API_SMOKE_TESTS.md).

For an individual input, include its alias as `binding` on the sample request. Optional `parameters` use the same non-secret `stage`, `name` and `value` fields as execution. Here `stage` is the input alias. Supply offline result rows for a JDBC query. The service checks their format without running that query. A successful reload replaces the previous handle for the same session, revision, binding and effective source parameters. An invalid reload leaves it available.

Send `sampleIds` as an object mapping input aliases to handles on either preview route. Use only one of `sample`, `sampleId` and `sampleIds`. The server treats an empty `sampleIds` map as omitted. Pass the corresponding source overrides again in `parameters`. SQL stages may also receive overrides for that preview. Omitted values use the pinned defaults. A stage preview only needs records for its dependencies. A missing, expired or mismatched handle returns HTTP 404. Supply the records again to continue with the saved draft.

**Workbench limits** are 256 KiB per preview sample, 16 MiB per live file or HTTP response and 250,000 total source records per execution, 128 columns and 32,768 characters per field. Default CSV uses UTF-8 with a header, comma separators and double quotes. Unquoted `\N` represents null. Quoted `"\N"` is literal text. The default copy preserves text, including leading zeros and decimal precision. Typed numeric fields use INT32 or floating-point DOUBLE. The API defaults to 100 records per input and 100 output rows. On `/previews` and `/preview-events`, `limit` sets rows per input and optional `resultLimit` caps the result and download. Both accept 1 through 1,000. When omitted, `resultLimit` follows `limit`. The [desktop preview settings](docs/USER_GUIDE.md#preview-results) expose both controls. A malformed later record can fail the full run.

The [engine qualification results](docs/ENGINE_QUALIFICATION.md) include an opt-in Windows 11 and JDK 25 selection profile for Java hosts. The packaged service keeps explicit engine selection and the limits above.

Use HTTPS at the deployment boundary. Open `/ui/` on that origin. The browser keeps tokens in memory. Reloading or signing out clears the local session. The identity provider may still have a session. A service client can send a bearer token to `GET /api/v1/orgs/{org}/namespaces/{ns}/capabilities`. The live contract is at `/q/openapi?format=json` and readiness at `/q/health/ready`.

After an intentional API change, run `mvn -Prefresh-openapi -pl unify-server -am verify "-Dmaven.test.skip=true"`, review the [snapshot](unify-api/src/main/openapi/openapi.json) for compatibility, then run the full build. An ordinary build compares the snapshot with the generated and served schemas.

### Package the server image

Start with a verified six-module build. The [JVM image](unify-server/src/main/docker/Dockerfile.jvm) copies only the Quarkus application, including its matching Workbench assets. Build and check a local version from the repository root.

```powershell
docker build --build-arg VERSION=1.0-SNAPSHOT -t unify/server:1.0-snapshot-p07 -f unify-server/src/main/docker/Dockerfile.jvm unify-server/target/quarkus-app
mvn -pl unify-server -am verify "-Dit.test=ServerImageCheck" "-Dunify.image=unify/server:1.0-snapshot-p07"
```

The image runs as UID and GID 10001 on port 8080. Configure the same database, issuer and namespace variables as for the JVM. Mount the namespace data root at `/data` with appropriate permissions for this user. For multiple workers, each instance needs access to the same destination storage. Keep credentials in deployment configuration. Terminate HTTPS at the deployment boundary.

Use `/q/health/live` to check the process. Direct traffic only to instances passing `/q/health/ready`. Startup opens both engines before starting workers. Readiness checks PostgreSQL 18, the successful V1 migration, a writable transaction, the [table permissions used by the service](docs/TECHNICAL_DESIGN.md#definition-store-readiness) and access to the draft revision sequence. A store that still serves reads can return 503 on the readiness endpoint while liveness stays at 200. Check the connection's read-only setting and the service role's grants before restarting the process. The [packaging check](unify-server/src/test/java/dev/mars/unify/server/ServerImageCheck.java) uses disposable PostgreSQL and identity fixtures and the specified local tag.

### Run two instances behind HAProxy

The [HAProxy configuration](unify-server/src/main/docker/haproxy.cfg) serves HTTPS on port 8443. It uses the same origin for the Workbench and API. To use the reference deployment, follow these steps.

1. Start two instances with the same PostgreSQL database, identity configuration and shared destination storage. Give them stable private names `unify-a` and `unify-b` on port 8080. Keep those HTTP ports private. Check readiness on each before starting the proxy.
2. Mount the configuration read-only at `/usr/local/etc/haproxy/haproxy.cfg`. Mount the certificate chain and private key as a single PEM secret at `/usr/local/etc/haproxy/tls.pem`, readable by the HAProxy user. Use a certificate for the public hostname. Keep the key out of the image and repository.
3. Start HAProxy on the same private network. Register the external HTTPS address ending in `/ui/` as the browser client's redirect URI. Reload the proxy after replacing a backend with a different IP address or rotating the certificate.
4. Retain **both** cookies on API calls. HAProxy uses `UnifyRoute` to select the instance. Unify uses `UnifyDesign` to find in-memory samples. After owner loss, reopen the saved draft and supply the sample again. Retry an uncertain execution submission with its original key and unchanged inputs.

The image check above also exercises this configuration with HAProxy 2.8, a temporary certificate and two local server containers. See the [proxy smoke test](docs/API_SMOKE_TESTS.md#https-proxy-and-owner-loss) for the checks to repeat on the deployment network.

### Check load and monitor the execution queue

The [packaged server workload](docs/SERVER_QUALIFICATION.md) exercises concurrent requests, verifies committed output on SQLite and DuckDB, checks refusal above 250,000 rows and compares seven measurements to a local Windows 11 and JDK 25 profile. Recalibrate for different deployment hardware.

```powershell
mvn -pl unify-server -am verify "-Dit.test=ServerLoadCheck,ClusterIT"
```

Use [the PostgreSQL monitoring check](scripts/README.md#check-run-alertssh) once per shared store. It reports prolonged queues, expired leases and uncertain destinations. Configure the deployment monitor to act on nonzero exit codes. An unknown destination requires reconciliation before a repeat.

### First pipeline course answer key

Open **Holdings lesson** and choose **First pipeline course**. The [practice instructions](docs/USER_GUIDE.md#practise-a-first-pipeline) explain how to resume the simulated Publisher workspace. Only the checkpoint is saved in this browser tab. The server previews the course file through Java without live connections or writes.

Keep this five-column course separate from the four-column USD exercise. Start with an empty training session. **Position files** holds a file location, **Files.Holdings** describes CSV, **h** binds the input and **Daily holdings** v1 prepares a new JSON file. There are 12 data rows and no rejected rows in the corrected file.

| Input | Output | Type |
| --- | --- | --- |
| Account | portfolio | STRING |
| ISIN | isin | STRING |
| Quantity | units | INT32 |
| Price | price | DOUBLE |
| Currency | currency | STRING |

The first CSV row is `" A, Fund ",US001,2,10.00,usd`. Keep the spaces and lowercase currency for the first mapping. Its first object is `{"portfolio":" A, Fund ","isin":"US001","units":2,"price":10.0,"currency":"usd"}`. In the second row the local value is 3 × 5 = 15 EUR. At 1.20 USD per EUR this is 18 USD. The USD rate is 1. For the planned follow-on exercises, the instrument lookup has no match for US011 or US012, so an inner join has 10 rows and a left join has 12. The deliberate failure examples use data row 2 for a non-numeric quantity, 3 for a missing ISIN, 4 for a negative quantity, 5 for an unsupported currency and 6 for a missing price.

### Practice with holdings

Open **Holdings lesson** from the sidebar of the production Workbench. The exercise uses a fixed in-memory recipe and never opens a live reader, saves a draft or publishes to a destination. Choose **Watch** to run the example or **Get lesson files** to download `holdings.csv` and follow along. The service checks the uploaded sample against the lesson and uses the regular Java preview encoders. Download the JSON and reopen it for comparison. Closing the lesson leaves the open pipeline unchanged.

The CSV columns are account (STRING), units (INT32), price (DOUBLE) and rate (DOUBLE). For the input `B,3,5,1.2`, multiply 3 units by 5 to get 15 local units and multiply 15 by 1.2 to get 18 USD. The corresponding JSON object is `{"account":"B","usd":18.0}`. Expect 12 inputs and 12 results, zero rejected rows and no unmatched identifiers because the exchange rate is supplied on each row.

| Account | A, Fund | B | C | D | E | F | G | H | J | K | L | M |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| USD | 20 | 18 | 15 | 12 | 8.75 | 0.18 | 12 | 8 | 1 | 13.5 | 50 | 12 |

## Portable pipeline configurations

Open the [Workbench](ui-mockup/index.html) to build a pipeline. **Versions → Export configuration** downloads a JSON bundle. Reopen it under **Pipelines → Import bundle**, inspect it with the standalone [read-only visualizer](ui-mockup/visualizer.html), or run it with the [Node.js middleware](docs/USER_GUIDE.md#portable-pipeline-configurations). The browser tools work offline. The standalone runner uses the same processing code as the Workbench.

## 🛠️ Building and Testing

### Prerequisites
- JDK 25 and Maven (verified with 3.9.11)
- Edge on Windows or Playwright Chromium elsewhere for the packaged tests. Override the installed browser channel with `-Dunify.browser=...`. Maven installs Node 22.22.2 and npm 10.9.4 locally.
- A running Docker engine for the PostgreSQL tests. The packaged tests start their own PostgreSQL 18 container and local identity provider. No deployment credentials are needed.

### Build Commands

```bash
# Build all modules
mvn clean compile

# Run tests
mvn test

# Verify the service, UI, contracts, packaged browser workflow and coverage
mvn clean verify

# Package all modules
mvn package
```

### Running Integration Tests

The CSV connector and packaged service tests each start a separate `postgres:18.6-alpine` container with Testcontainers. Both check the database major version through JDBC. No local PostgreSQL configuration is needed.

```bash
# Run the PostgreSQL test from the repository root
mvn -pl unify-core test -Dtest=CSVToPostgreSQLDemoTest

# Run specific integration tests
mvn -pl unify-core test "-Dtest=CSVToSQLiteDemoTest,CSVToH2DemoTest"

# Run all core tests, including connector integrations
mvn -pl unify-core test
```

## 📊 Performance Considerations

Unify provides multiple table implementations optimized for different scenarios:

- **`TableCore`**: General-purpose implementation suitable for most use cases
- **`OptimizedTableCore`**: Optimized for specific read/write patterns with appropriate collection types
- **`ProfiledOptimizedTableCore`**: Includes performance monitoring for bottleneck identification

Choose the appropriate implementation based on your specific performance requirements and usage patterns.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📄 License

This project is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) file for details.

## 🔗 Related Documentation

[User guide](docs/USER_GUIDE.md) · [Functional design](docs/FUNCTIONAL_DESIGN.md) · [Technical design](docs/TECHNICAL_DESIGN.md) · [Implementation plan](docs/IMPLEMENTATION_PLAN.md)

Start with the user guide for the offline Workbench. The implementation plan distinguishes the current Java library from the packaged production workflow. [Historical reviews and evidence](docs/archive/2026-12-21/) remain available.
- [Adapter documentation](unify-core/src/main/java/dev/mars/jtable/io/common/adapter/README.MD)

---

**Unify** - Bringing unity to diverse data sources through elegant Java abstractions.
