# Unify implementation plan

**Read-only prototype.** Treat the entire `ui-mockup/` folder as a read-only visual and functional reference. This includes its pages, scripts, styles, sample data, tests, configuration, lockfile and installed dependencies. Build production features and tests independently in `unify-server`, `unify-api`, `unify-ui` and the Java library modules.

Do not edit, move, delete, refactor, regenerate or migrate prototype files. Keep formatters, dependency installation, build output and test updates away from them. Use observed behavior to write independent production code and tests. Do not import or package prototype code, assets or fixtures.

**Version 1.21 · Delivery plan · Updated 1 January 2027**

**Feature development paused · 30 December 2026.** The [stabilisation review](STABILISATION_REVIEW.md) covers settings, transaction integrity, durable delivery, resource ownership, recovery, API behaviour and test effectiveness. Reproduce each confirmed defect in a regression test before changing production code. Keep TR004 and new course modules on hold. First-time learner observations remain scheduled for the final pilot.

**Current status · P07 release qualification in progress.** P04 and P05 are verified. P06 automated desktop checks passed. See [P07 deployment evidence](#p07-deployment-evidence) for multi-instance tests, recovery and package rollback. P06 now covers [catalogue connector filtering](API_SMOKE_TESTS.md#catalogue-discovery) and [workspace search and shortcuts](API_SMOKE_TESTS.md#workspace-search-and-shortcuts) across all five roles (AC80). The P04/P05 build included live Oracle, SQL Server, MySQL and PostgreSQL tests. See [database verification](#database-verification) and the [24 December handover](../HANDOVER-2026-12-24-171143.md) for the results. Structure administration (AC57) and sensitive JDBC source checks (FR032) passed. [First pipeline setup and preference restoration](API_SMOKE_TESTS.md#first-pipeline-and-workspace-preferences) passed (AC81). [Desktop connector settings, integer division and multi-input views](API_SMOKE_TESTS.md#desktop-connectors-views-and-reuse) now have packaged coverage. First-time learner observations are scheduled for the final phase of P07 release qualification.

This is the single delivery backlog. See the [milestone sequence](#6-delivery-sequence-and-acceptance). Check the [delivery register](#8-delivery-register) for unresolved work and evidence.

**Contents**

- [1. What we will build](#1-what-we-will-build) · [2. Architecture and ownership](#2-architecture-and-ownership) · [3. Java server and processing](#3-java-server-and-processing) · [4. Java API contract](#4-java-api-contract)
- [5. Production Workbench](#5-production-workbench) · [6. Delivery sequence and acceptance](#6-delivery-sequence-and-acceptance) · [7. Migration, release and rollback](#7-migration-release-and-rollback) · [8. Delivery register](#8-delivery-register)

## 1. What we will build

Build **one Java server, a separately testable Java API layer and a production web Workbench**. Java owns every decision that affects data, permissions or saved state. The Workbench helps users express intent and understand the result. An external client can perform the same operations through the published API.

Deploy one Quarkus application. Package the Java API as a separate Maven module so HTTP resources, processing and presentation can change independently. Serve the compiled UI from the same origin. Retain an embedded Java entry point for applications that already use Unify.

**First demonstration.** An editor signs in, opens a workspace, configures a CSV reader, previews a sample, saves a pipeline version and signs out. An operator signs in, runs that version against a configured server input and sees the committed output and counts in history. A Java client repeats the workflow without a browser. This proves the boundary between all three layers before we migrate the full Workbench.

Use a 12-row file and a five-row preview limit for this demonstration. The preview must show five rows, identify the limit and leave the destination untouched. The saved run must publish all 12 valid rows. An editor without Operator rights must be denied execution even when calling the API directly.

### Current implementation and next work

The [six-module build](../pom.xml) delivers the first demonstration above. The packaged tests exercise the desktop and API workflows together.

| Area | Implemented | Remaining work |
| --- | --- | --- |
| Core and engines | `unify-core` validates typed stages, expected SQL schemas and declaration-based runtime inputs. SQLite and DuckDB execute pinned plans. | Use the [measured Windows profile](ENGINE_QUALIFICATION.md) with the Java selector. Requalify changes of platform, workload or engine version. The service keeps explicit engine selection. |
| Server and storage | PostgreSQL 18 stores versions, jobs, history, counts and opt-in retention. Flyway uses one V1 baseline. | The [offline transfer](STORE_TRANSFER.md) passed locally for all five recorded legacy versions. Preserve detailed, sanitised diagnostics. See [two-instance recovery](#p07-deployment-evidence). |
| HTTP API | View binding, pipeline summaries, binding and whole-draft samples, typed preview parameters, preview limits, filtered history, stage and join counts and repeat submission are available in the [published contract](../unify-api/src/main/openapi/openapi.json). | Repeat the [HTTPS proxy checks](API_SMOKE_TESTS.md#https-proxy-and-owner-loss) on the target network. |
| Desktop Workbench | Authors edit named connections, bindings, SQL contracts and preview limits. History shows names and counts and supports filtering. Operators can review and repeat pinned executions. Each sensitive field requires fresh masked input. | Complete the independent [manual walkthrough](#training-verification) under TR004. |

**Final evaluation (P07).** Schedule TR009 and the first-time learner sessions in [UX01](#moderated-desktop-evaluation) for the final release pilot. P06 and further course development can proceed without these observations.

Use [Functional Design 0.15](FUNCTIONAL_DESIGN.md) for observable behavior, including FR047 and AC77–AC83. Use [Technical Design 0.4](TECHNICAL_DESIGN.md) for the underlying architecture, especially ADR-001 through ADR-005. It targets an earlier functional draft. Where they differ, follow the newer functional behavior and record the discrepancy in the relevant acceptance test.

## 2. Architecture and ownership

```text
Production Workbench (unify-ui)       Other clients and external schedulers
             |                                       |
             +------------ HTTPS /api/v1 ------------+
                                |
        +-----------------------+--------------------------+
        | unify-server          |   Quarkus application    |
        |                  unify-api                       |
        |             HTTP resources and DTOs              |
        |                       |                          |
        |                  unify-core <----- job workers   |
        |            Java use cases and policy             |
        |                 /           \                    |
        |       definitions           pipeline + SQL       |
        |       store adapter         core + I/O + engines |
        +-------------|----------------------|-------------+
                      |                      |
                PostgreSQL 18        Files, JDBC, HTTP
```

An embedding Java application calls the `dev.mars.jtable.host` API in `unify-core` with its own principal and policy. The web service and workers use that same entry point. The following are compile-time boundaries as well as team responsibilities.

| Layer | Modules and responsibilities | Boundary to enforce in the build |
| --- | --- | --- |
| **Java processing server** | `unify-core` contains the host API, definitions, pipeline execution, Calcite planning and connectors. The application selects the SQLite and DuckDB engine modules. | Processing runs headlessly. The embedded library has no REST server, UI or Quarkus dependencies. |
| **Java API** | `unify-api` uses Quarkus REST and Jakarta REST resources to map authenticated requests to host commands and queries. It owns versioned request/response types, request validation, HTTP status mapping, event streams and OpenAPI. | API handlers depend on host contracts. They cannot call engine drivers, connectors or database repositories directly. |
| **Production UI** | New `unify-ui` owns screens, navigation, input buffers, accessibility, presentation and a client built on generated OpenAPI types. | Only the published HTTP contract crosses into the browser. No imports from `ui-mockup`, engine code, connector credentials or direct database access. |
| **Assembly and infrastructure** | `unify-server` is the Quarkus application. It uses CDI to wire the API, identity, policy, workers, health checks and static assets. It also contains the PostgreSQL store and migrations. | Only assembly selects concrete adapters. The API and server ship together in one container. |

**Backend decision.** Use Quarkus for the server and HTTP API. Manage extension versions through the Quarkus platform BOM and package the application in `unify-server`. Keep Quarkus dependencies out of `unify-core` so embedded clients can run without starting the service. Run blocking JDBC and file operations off the HTTP event loop. Keep long executions in the bounded job pool.

**Frontend decision (D16).** Adopt the engineering approach of the sister project's `peegeeq-cache/peegee-cache-management-ui`. Build `unify-ui` with React, strict TypeScript, Vite, React Router and Ant Design. The [Unify mockup](USER_GUIDE.md) defines the workflows and visual design. Section 5 sets out the state, transport, build and test decisions. Unify builds independently of the sister repository.

**First release scope.** Support the file, database and HTTP connectors listed in P05. External schedulers may submit work through the API. Defer a built-in scheduler, independently deployed processing services and additional connectors. Keep the existing Java library usable throughout the transition.

### Shared production baseline · 1

Unify, Unify Query Studio and annper share this target. Each product builds, deploys and owns its data independently. Compare the build manifests and acceptance evidence before claiming implementation parity.

| Area | Common decision |
| --- | --- |
| Look, feel and usability | Identical in every product, and all follow Unify. Use one theme and the same controls, layout conventions, states, keyboard behaviour and wording. Someone who can use one product can use the others. No product-specific exceptions. |
| Prototype preservation | Keep each original prototype and its supporting files intact as a read-only reference. Build and test production functionality independently. Exclude prototype files from production dependencies, builds and deployment. |
| Architecture | One modular Java application per product. A headless Java core owns rules, policy and transactions. A separate Java HTTP API calls public use cases. The browser handles interaction and presentation. Only the composition root selects concrete adapters. Workers call the same use cases. |
| Java and hosting | Java 25, Maven multi-module build, Quarkus in JVM mode, CDI for wiring, Quarkus REST with Jackson, Quarkus OIDC and SmallRye Health. Keep framework dependencies outside domain logic. |
| Persistence | JDBC behind adapters. Use Flyway for application-owned relational schemas where supported. Keep product data, databases and migration histories independent. |
| API and identity | Same-origin HTTPS under `/api/v1`, SmallRye OpenAPI 3.1, generated TypeScript types, scoped authorization, revision checks, idempotent commands, correlation IDs and structured problems. Use OpenID Connect with the product's approved browser session model. Use authenticated server-sent events for live job progress where required. |
| Browser | React, strict TypeScript, Vite, React Router, Ant Design and its icons. Use Recharts for charts. RTK Query owns cacheable server metadata, Zustand owns shared transient UI state and React owns local edit buffers. Durable state belongs to Java. |
| Client boundary | Generate types with `openapi-typescript`. Centralize Fetch and stream handling in the API client. Validate incoming payloads with Zod. Exclude tokens, credentials and business rows from shared stores, logs and persistent browser storage. |
| Build | Maven installs pinned Node.js and npm with `frontend-maven-plugin`, runs `npm ci`, generates types, checks the contract, runs strict type checking and ESLint, tests and packages Vite assets. Ship the UI with Quarkus. No Node.js runtime in production. |
| Verification | JUnit and Quarkus tests, real databases and protocol fixtures, Vitest, React Testing Library, Java Playwright and axe-core. Verify desktop keyboard use and 200% zoom. Use no mocking framework. Require at least 80% branch coverage separately for frontend API and state code and retain stricter existing gates. |

Start qualification with Query Studio's Quarkus 4.0.1 BOM and the PeeGeeQ Cache frontend toolchain as reference points. Pin the same tested versions in each product's Maven configuration and npm lockfile. Compare resolved versions at release time. Record any exception with its reason, owner, evidence and review date. Preserve product-specific workflows and provider contracts. Look, feel and usability are not product-specific, and the exception process does not apply to them.

### Adoption across the three projects

| Product | Starting point on 21 December 2026 | Next evidence required |
| --- | --- | --- |
| Unify | Java 25, Quarkus 4.0.1, PostgreSQL 18 and the React Workbench share one application lifecycle. The Workbench and Java client support typed CSV stages with SQLite and DuckDB. | Use the [holdings comparison](#p04-processing-evidence) for correctness and the [engine matrix](ENGINE_QUALIFICATION.md) for resource limits. |
| Unify Query Studio | Java 25 and Quarkus already run behind both designer pages. The browser still uses native JavaScript modules. | Move the UI to the shared stack and controls with Unify's look, feel and usability. `/unify.html` is the page for users. Keep the Access-styled page working and preserve the existing coverage requirements. Verify save and reopen after a lost response through Java, HTTP and the packaged UI. |
| annper | The working plan is at Phase 0. The prototype and Node/SQLite experiment are separate from the production build. | Qualify the common stack at Gate C for both Workspace and Studio. Keep the approved server-side OIDC session and provider-neutral architecture. Record D-001 and D-008 through the controlled decision process. |

Keep each product's identity contract explicit. Unify validates bearer tokens, Query Studio supports its existing browser and bearer identities, and annper keeps identity tokens on the server. Share OIDC integration conventions while testing each product's session, expiry and permission rules.

Run [the alignment check](../scripts/test-production-stack.ps1) from a checkout with the three repositories side by side. It compares this baseline with the two sibling plans and reports declared build gaps. Use `-RequireManifests` to make missing or divergent tracked dependencies fail the check. Require a clean build, resolved dependency comparison and the product-specific journeys before declaring implementation parity.

## 3. Java server and processing

### Configuration and persistence

- Store organisations, namespaces, workspaces, drafts, immutable definition versions, dependency pins, connections, grants, audit events and runs in PostgreSQL 18. Give each mutable resource a revision. Check and update that revision in the same transaction.
- An organisation owns both namespaces and design workspaces. A namespace owns saved resources and history. Keep drafts separate by workspace, namespace and draft subject. Switching context must restore the right draft without resolving same-named resources elsewhere.
- Build the acting principal from authenticated identity. Pass it and explicit scope into every host operation. Filter discovery, counts and search before pagination. Recheck access to each pinned provider, view and connection at use time. Apply grant changes on the next request across instances and protect the last administrator grant transactionally.
- Store credential references only. Resolve secrets at the connector boundary. Keep uploaded or pasted samples in a bounded, expiring design session on one instance. A failed reload preserves the previous sample. After session loss, ask for the sample again and restore the persisted draft.

### One processing path

1. Resolve the requested draft revision or saved version and its pinned dependencies. Validate parameters, permissions, schemas, connections, capabilities and limits.
2. Compile Source, Transformation, Join, SQL query, Validation and Output stages into an ordered plan. Resolve SQL against declared bindings and earlier results. Use Calcite to validate, plan and rewrite references on rename. Show the changed queries before applying the edit.
3. Stream typed batches into the selected engine. Keep intermediate datasets in SQLite or DuckDB. Bound Java memory, engine memory, temporary disk, generated rows, payloads, elapsed time and retained issues. Enable automatic selection only with an evidenced profile.
4. **Preview** uses the same plan with bounded inputs, sampling indicators, lineage and a disabled destination writer. Return prepared output for explicit download. A changed draft, binding, parameter or sample invalidates the previous preview. Enforce preview-before-apply and save rules in Java, including for direct API calls.
5. **Execution** pins a saved version and settings, resolves live inputs and applies execution limits independently of preview caps. Validate before publishing. Use staged file publication or a transactional JDBC writer. Report completion, rejection counts and destination outcome separately. A lost commit acknowledgement must remain visibly uncertain.

### Jobs and recovery

Persist each accepted execution as `QUEUED` before returning its ID. Bounded workers claim work transactionally, renew a lease and report progress. Use a claim token to reject updates from stale workers and check ownership before publication. A cancellation request is acknowledged separately from the final outcome.

If a worker disappears, mark the run `ABANDONED`. Report `NOT_STARTED` when publication never began and `UNKNOWN` when it may have begun. Never retry automatically. An operator can reconcile the destination and explicitly repeat a run under a new ID using its pinned versions and newly supplied credentials. Retain referenced versions while history needs them.

## 4. Java API contract

Run the [end-to-end API smoke tests](API_SMOKE_TESTS.md) when changing the server contract.

Generate the authoritative OpenAPI 3.1 document from the assembled Quarkus REST resources with SmallRye OpenAPI. Publish it as a build artifact. Generate TypeScript operation and schema types with `openapi-typescript` and a Java acceptance client from the same contract. The UI wraps the generated types in a small transport layer that handles identity, cancellation, errors and streams. Return the API version and a correlation ID with every response.

The selected OpenAPI routes below are relative to `/api/v1/orgs/{org}/namespaces/{ns}`. Organisation and workspace administration sit under `/api/v1/orgs`. Workspace IDs appear on design requests and must belong to the organisation.

| Operation | Published HTTP contract | Observable result |
| --- | --- | --- |
| Discover | `GET /capabilities`, `GET /catalogue`, `GET /definitions` | Allowed actions, qualified connectors and engines, filtered totals, pipeline summaries and stable cursor pages |
| Edit | `GET`, `PUT` and `DELETE /workspaces/{ws}/drafts/{subject}` | Restorable draft, current revision and located issues |
| Configure | `POST /connections/check`, `POST /providers/{id}/versions/{version}/connection` | Validate settings or explicitly probe a connection |
| Samples | `POST` and `DELETE /workspaces/{ws}/samples` | Validate a whole draft or one binding with its pinned contract and effective source parameters, or clear the workspace session |
| Bind a view | `POST /plans/bind-view` | Validate an exact publication and return a proposed recipe. Saving requires a separate operation. |
| Check and preview | `POST /plans/check`, `POST /workspaces/{ws}/previews`, `POST /workspaces/{ws}/preview-events` | Query diagnostics without reading data, or a bounded preview with stage results and prepared download content |
| Save and publish | `POST /workspaces/{ws}/drafts/{subject}/versions`, `POST /views` | Immutable version and exact dependency references |
| Cancel preview | `POST /workspaces/{ws}/previews/{id}/cancel` | Request cancellation on the instance running this preview |
| Execute | `POST /executions` | `202 Accepted`, durable run ID and status URL. A repeated submission key with the same request returns the original run. |
| History | `GET /runs`, `POST /runs/{id}/repeat` | Filtered, cursor-paged history and a new execution of a pinned version with fresh parameters |
| Monitor | `GET /runs/{id}`, `GET /runs/{id}/events`, `POST /runs/{id}/cancel` | Authoritative snapshot, server-sent progress events and cancellation status |
| Exchange | `POST /bundles/inspect`, `POST /bundles/import`, `GET /definitions/{id}/versions/{version}/bundle` | Read-only inspection, atomic import with reviewed renames, or portable export |

The [OpenAPI document](../unify-api/src/main/openapi/openapi.json) records the implemented routes for structure, grants, providers, bindings, settings, history, repeat and preview progress. Downloads use the prepared preview content. Previews remain request-bound. Use a request ID known before submission so the UI can follow or cancel a long preview. On stream interruption read the latest snapshot before reconnecting.

- **Concurrency.** Return `ETag` and require `If-Match` for changes. Return 412 on stale revisions and 409 on domain conflicts. Preserve the user's edits and offer reload, compare or save as a copy.
- **Errors.** Use `application/problem+json` with a stable code, correlation ID and sanitised field, stage or record locations. Distinguish malformed requests, failed validation, unauthenticated callers, denied access, missing resources and unavailable dependencies.
- **Identity.** Configure Quarkus OIDC to validate bearer tokens on every API request. Use authorization code with PKCE for users and client credentials for services. Pass the authenticated principal and groups into the host access policy for scoped grants to Viewer, Editor, Publisher, Operator and Administrator. Keep browser tokens in memory. Send authenticated event requests without putting tokens in URLs.
- **Data exposure.** Only explicit sample, preview and download responses may carry business values. Exclude values, tokens and secrets from history, logs, events and bundles. Preserve decimal precision, large integers, nulls, empty strings and missing values across the wire with tested representations.

## 5. Production Workbench

### Frontend stack and ownership

Follow the separation used by PeeGeeQ Cache in `src/api`, `src/store/api`, `src/state` and `src/features`. Keep the production Workbench in its own Maven module. Share engineering conventions across the products while retaining Unify's own navigation, terminology and layout.

| Concern | Decision | Ownership rule |
| --- | --- | --- |
| Screens and navigation | React, strict TypeScript, Vite and React Router | Feature screens own navigation, focus and unsent input. Keep SQL text, samples and credentials out of URLs. |
| Components and charts | Ant Design, Ant Design Icons and Recharts | Use shared controls for forms, catalogues, tables, menus and dialogs. Use charts for run metrics, with equivalent text or tabular information. |
| Server data | Redux Toolkit, React Redux and RTK Query | Use one API slice with feature endpoints. Cache allowed metadata and invalidate affected lists, versions and counts after changes. PostgreSQL holds the durable drafts through Java. |
| Workspace state | Zustand and local React state | Use Zustand for selected context, panel preferences and live connection status. Keep form buffers and dialogs local. Never duplicate API results or draft documents in Zustand. |
| Contracts and transport | OpenAPI types, Zod and a shared Fetch client | Only `src/api` opens HTTP requests and event streams. Validate received JSON, problems and progress events at runtime. Java owns business validation. |
| Identity and progress | Quarkus OIDC and authenticated server-sent events | Use PKCE, in-memory tokens and an authorization header on streamed requests. Reconnect through a run snapshot. The cache console's session login and monitoring WebSocket are specific to that product. |

Include organisation and namespace in query keys, plus workspace and revision wherever relevant. On scope change, cancel pending requests, close streams and discard late responses. Clear user-specific state on sign-out or loss of access. Keep tokens, uploaded data, preview rows and downloaded content out of shared stores, persistent storage and diagnostic logs. Render bounded preview data from transient view state.

### Workbench components to evaluate

Ant Design is the default. Test the following candidates in P01 with representative desktop workflows. Record a decision before adopting each dependency. Check licensing, accessibility, bundle size and performance against the standard controls.

| Candidate | Decision test |
| --- | --- |
| Monaco Editor and its diff view | Edit SQL with keyboard navigation, insert a field, locate a Java diagnostic, compare server-proposed renames and return focus to the editor. |
| AG Grid Community | Compare against Ant Design Table on a wide preview. Verify sorting, keyboard traversal, row details, precise values, lineage and 200% zoom using only available community features. |
| React Flow | Show pinned dependencies and stage order in a read-only view with a keyboard-accessible list equivalent. Add it only if it improves inspection over the ordered stage list. |
| `react-resizable-panels` | Resize, collapse and restore Workbench panes by keyboard, preserving focus and layout per workspace and namespace. |

### P01 qualification record

The [build instructions](../README.md#production-workbench) cover configuration and contract refresh. All 31 direct packages shared with PeeGeeQ Cache resolved to the same versions. Unify adds `oidc-client-ts` 3.3.0. The alignment check found that Query Studio still lacked the health extension and six UI declarations. annper lacked production manifests. Recheck both repositories before claiming implementation parity.

P01 introduced the packaged Workbench and verified issuer, audience, expiry and subject. P02 supersedes the original single-scope discovery grant and removes scope IDs from public settings.

The acceptance fixture starts a loopback OIDC issuer and the packaged Quarkus JVM on dynamic ports. It uses ephemeral signing keys, checks the browser's code verifier and exercises a generated Java client independently. Tests cover rejected tokens and scopes, version and correlation headers, structured errors, readiness, the live schema, packaged assets, keyboard sign-in, a deep-link reload, local sign-out, axe and 200% zoom. The UI suite checks cancellation and callback replay. Live jobs, reconnect and stale editing tests follow the corresponding operations.

**Desktop component decisions, 21 December 2026.** An isolated Vite 6.4.3 build used React 18.3.1, Edge at 1440 × 900 and 200% CSS zoom. All four candidate packages declared MIT in their installed manifests. Figures below are gzip sizes for the main lazy chunk and one observed navigation-to-element time. Shared chunks, workers, styles and fonts are additional. Timings are directional observations on one machine. No candidate is included in the production lockfile.

| Component | Independent fixture and observation | Decision |
| --- | --- | --- |
| Monaco 0.52.2 | 599 kB, 399 ms. F8 reached a supplied diagnostic at line 1, column 8 after including the error navigation contribution. Escape returned focus, keyboard insertion produced `SELECT price, id FROM holdings`, and a diff displayed the proposed `code` rename. | Defer the editor to the SQL workflow. Load on demand only if diagnostics and diff navigation justify the extra bundle. Test against real Java diagnostics then. |
| AG Grid Community 34.3.1 and Ant Design Table 5.26.5 | 290 kB and 347 ms versus 198 kB and 196 ms. A 1,000-row, 30-column preview retained `9007199254740993.0001` as text. Both sorted by ID and exposed `holdings.v1:price` on Enter. Arrow navigation moved between grid cells while the table retained row focus. | Use Ant Design with explicit row actions and keyboard support. Revisit AG Grid if users need cell traversal. |
| React Flow 12.8.5 | 60 kB, 105 ms. Two pinned inputs fed a join, check, projection and output. Six nodes and five edges matched the list. Tab reached the second pinned input in the list. | Keep the ordered list. Revisit a diagram for more complex dependencies. |
| react-resizable-panels 2.1.9 | 9.5 kB, 82 ms. ArrowRight moved the split from 40% to 50%. Enter collapsed it to zero. A second Enter restored the 15% minimum and retained focus. Reload kept 15% under the scoped layout key. | Defer adoption until exact restoration and isolation between workspaces pass. Keep transient preferences in Zustand. |

The fixtures were written independently from the documented workflows. The six-stage, twelve-row holdings comparison passed on SQLite and DuckDB in P04. The original prototype is excluded from every build and test.

### P02 qualification record

The [deployment settings](../README.md#production-workbench) now include a dedicated PostgreSQL 18 database and an initial administrator group. [The migration](../unify-server/src/main/resources/db/migration/V1__configuration.sql) creates the store. P01 had no durable user definitions. The prototype remains independent. Existing configuration bundles are reserved for the migration workflow.

- **Structure and grants.** Each organisation starts with a default namespace and a design workspace. Scoped group membership is read from the verified token. The Java host checks current PostgreSQL grants in the operation's transaction. Structure and grant writes take an exclusive transaction lock. Design writes serialize per namespace. Two concurrent removals must leave one administrator. Grant history includes the subject and time.
- **Discovery.** The browser receives only authorised context combinations. Search and counts run inside the selected namespace before keyset paging. The acceptance fixture contains 2,500 synthetic reader descriptions. It checks page boundaries, invalid cursors, filtering and an off-page match. Layout and selection are stored by subject, workspace and namespace. A late response has a separate RTK Query cache key.
- **Editing.** A CSV provider is metadata. At P02 a pipeline draft contained a name, description and optional exact reader pin. Current drafts can also contain a typed recipe. Publishing requires a reader. Workspace revisions protect edits and the published base version protects against changes from another workspace. A successful save rebases the draft. A stale save leaves the previous version and the editor's draft intact. Stored versions remain available by exact ID and version.
- **Operations.** The generated Java client exercises grant administration, isolated scopes, conflict recovery and restart. The Workbench manages namespace grants and uses the existing revision-checked API to [edit and remove structure](USER_GUIDE.md#manage-organisation-structure).
- **Compatibility.** The Quarkus 4.0.1 BOM supplies Flyway 13.12.2 and pgJDBC 42.7.14. Both PostgreSQL suites use `postgres:18.6-alpine` and check the server major version through JDBC. The baseline checks the server version before creating the tables. The [store startup check](../unify-server/src/main/java/dev/mars/unify/postgres/PostgresConfiguration.java) also runs when the schema is current. On 24 December the packaged service rejected an unsupported major version both before creating the organisation table and with a restored, up-to-date V1 schema. Retest before release and on dependency upgrades.

This evidence covers the configuration portions of AC55–58, AC63 and AC71–73. The [P07 review](RELEASE_ACCEPTANCE.md) connects the later execution, processing, permission, history and bundle checks to the release criteria. The live [OpenAPI snapshot](../unify-api/src/main/openapi/openapi.json) defines the available operations.

### P03 qualification record

The [packaged tests](../unify-server/src/test/java/dev/mars/unify/server/PackagedWorkbenchIT.java) use the Quarkus application, a loopback OIDC issuer, PostgreSQL 18, SQLite and a private server directory. The [deployment instructions](../README.md#production-workbench) describe the required CSV root and the optional worker count. The [Flyway baseline](../unify-server/src/main/resources/db/migration/V1__configuration.sql) includes the queue and history.

- **Preview and save.** An Editor applies a workspace draft with a pinned CSV reader. A draft can be kept without a sample. When a sample accompanies an edit, Java checks it before applying the change. Saving a version always checks the current revision and processes the supplied sample. An explicit five-row cap returns five rows from a twelve-row sample. The current default returns all twelve. The download preserves the leading zeros. Preview creates no destination file. Both preview routes accept inline records, a whole-draft handle or handles by input alias. The desktop uses binding handles when all inputs have been loaded separately for the current revision.
- **Execution.** After the Editor signs out, an Operator selects the saved version. The browser and generated Java client both see twelve rows read and prepared, no rejected records and a committed CSV containing the distinct server values. The Editor receives HTTP 403 on direct submission. Repeating a submission key returns the same run. Changing the version under that key returns 409.
- **History and recovery.** PostgreSQL orders the runs and stores counts, version references, status and destination outcome. The API exposes filtered and paged history, a snapshot, authenticated event streams and repeat submission. See the [packaged smoke checks](API_SMOKE_TESTS.md) for version pins, stage counts, sample handles and opt-in retention. Tests cover a malformed later row, queued and running cancellation, an expired claim before and during publication, and exclusion of sample values and bearer tokens from history and logs. The [file tests](../unify-server/src/test/java/dev/mars/unify/server/ServerCsvTest.java) cover cancellation after staging and concurrent destination creation.
- **Scope.** The workflow transfers headered text through one SQLite source and output. P04 covers typed stages, joins, SQL and a second engine. P05 extends connector and download contracts. P07 adds [multi-instance failure tests](API_SMOKE_TESTS.md#multi-instance-recovery-and-readiness). The read-only prototype stays outside the build and tests.

### P04 processing evidence

The [holdings test](../unify-server/src/test/java/dev/mars/unify/server/StagesTest.java) supplies independently authored CSV files and an explicit answer key. Its Source stage reads 12 positions, ten instruments and six rates. Transformation multiplies units by price. Join adds currency by instrument. SQL joins the exchange rate and calculates USD. Validation checks nonnegative values. Output sorts the two selected fields by account. For account B, 3 × 5 gives 15 local units and 15 × 1.2 gives 18 USD. The two engines publish the same twelve rows byte for byte. With an explicit limit of five, both previews return five records and identify the three source fields behind USD.

The documented offline example uses JSON for the two lookup datasets. This production fixture uses headered CSV for all three inputs, with independently chosen data and no prototype assets. Its 28 records read include the lookup rows. The difference from 12 output records comes from the two joins. P05 covers additional connector formats.

- **SQL.** [PortableSqlTest](../unify-server/src/test/java/dev/mars/unify/server/PortableSqlTest.java) checks case-sensitive scopes, typed positional parameters, arithmetic, grouping, null ordering, inner and outer joins, CTEs, UNION ALL, stable aliases, rename proposals and rejected queries. The shared corpus covers all seven logical types, cast aliases, predicates, string functions, fractional averages, overflow, division by zero and rejected implicit conversions. Calcite validates references before source access. The renderer accepts a restricted set of relational nodes. P06 supports saved defaults for ordinary parameters. Sensitive declarations require fresh values on each preview, save, execution and repeat.
- **Publication and lineage.** The generated Java client checks a plan, proposes a binding rename and publishes a SQL stage with a pipeline version pin. Reuse requires matching input bindings, upstream steps and SQL. The test revises a reader, reads the original pin back, runs the second pipeline and checks its file. A changed query under a view pin is rejected. The desktop browser checks, previews and runs a typed DuckDB definition. P06 adds dedicated stage controls alongside advanced JSON editing.
- **Budgets and failure.** Previews default to 100 rows per alias. The API accepts separate input and result limits of 1–1,000 rows. The result limit follows the input limit when omitted. The demonstration sets five explicitly. Intermediate results stay in the selected engine. A preflight counts join pairs up to the remaining allowance plus one before filters and limits. A separate bound covers cumulative stage output. Validation can fail a run or reject individual records. Tests check cancellation and invalid data on both engines. Cancelling a staged SQLite run leaves a concurrent DuckDB publication intact. Execution checks its lease during native stage processing.
- **Selection.** The [qualification report](ENGINE_QUALIFICATION.md) records two independent campaigns on Windows 11 and JDK 25. The [release check](../unify-core/src/main/java/dev/mars/jtable/pipeline/selection/ReleaseCheck.java) blocked the first profile after 11 decisions changed. Regeneration from the second set yielded 68 ranges. The Java selector checks unsupported budgets before using size shortcuts. The service still requires a pinned engine and caps live input at 250,000 records.

Five timed warm repetitions per engine on 21 December 2026 included Java compilation of the recipe, opening the engine and publishing the file. Each repetition passed the byte comparison. The timings below describe this small fixture under Maven test instrumentation. They do not justify a general engine preference.

| Engine | Median | 95th percentile |
| --- | ---: | ---: |
| SQLite 3.42.0 | 41.05 ms | 44.21 ms |
| DuckDB 1.5.6 | 52.03 ms | 55.84 ms |

### P05 connector and exchange evidence

The [production instructions](../README.md#connectors-and-exchange) describe deployment properties, format options, sample loading and the transfer workflow. The prototype remains reference-only.

- [Connector tests](../unify-server/src/test/java/dev/mars/unify/server/ConnectorsTest.java) exercise bounded previews, exact CSV, JSON and XML bytes, replacement cancellation, inclusive ranges, malformed records, JDBC appends and duplicate-key rollback in H2 and SQLite. A local HTTP fixture distinguishes a handshake from an explicit GET and checks rejected credentials, redirects, unreachable endpoints and temporary file cleanup.
- **Oracle and Microsoft SQL Server.** Named JDBC connections use approved URLs and credential references. The [adapter tests](../unify-server/src/test/java/dev/mars/unify/server/ConnectorsTest.java) cover driver handshakes and H2 compatibility modes. Both modes check that a duplicate key in a later batch prevents commit of the earlier batch (FR018). The [packaged API check](API_SMOKE_TESTS.md) exercises offline authoring and driver loading. Both [live product tests](../README.md#oracle-and-microsoft-sql-server) passed, including typed values and schema-qualified appends.
- The mixed holdings test reads 12 CSV positions, ten instruments from one staged HTTP JSON response and six XML rates. Both engines produce the same twelve-row answer key as P04.
- [Packaged tests](../unify-server/src/test/java/dev/mars/unify/server/PackagedWorkbenchIT.java) exercise the generated API, pinned view and reader imports, namespace conflicts, malformed dependencies, sparse versions and transactional failure. The desktop workflow checks a real bundle download and inspection, failed sample reload, CSV download, keyboard access, 200% zoom and axe.
- The Java listener test isolates slow and failing consumers and checks cancellation before publication. The P06 editor adds streamed progress, cancellation and [record tracing](TECHNICAL_DESIGN.md#desktop-editor-implementation) to the preview workflow.
- P05 endpoint settings are deployment-owned. The UI validates the pinned reader format and offers separate live probes. P06 adds [named connections](#p06-desktop-workbench-evidence) that Editors configure in the Workbench. P06 supports separate input files and examples. API clients can select handles for different source parameter values. The desktop uses the current binding values.
- **Acceptance.** Connection tests distinguish settings checks, handshakes and reads (AC65, AC82). The [packaged tests](API_SMOKE_TESTS.md#csv-encoding-and-sample-formats) cover file upload, paste, examples and failed reload on eight older reader pins (AC66). Bundle tests verify conflict detection, complete renaming and rollback (AC67, AC76). Listener and cancellation tests cover AC68. CSV, JSON and XML selection preserves physical record numbers on conversion errors (AC69). Five CSV encodings are supported. An unrepresentable value fails before publication intent. The download tests compare the prepared bytes with execution (AC75).

### P06 desktop Workbench evidence

The [production guide](USER_GUIDE.md#production-desktop-shortcuts) describes the editor and shortcuts. All implementation and test fixtures live in production modules. The prototype remains reference-only.

| Workflow | Implemented behavior and verification | Remaining acceptance work |
| --- | --- | --- |
| Configuration and stage edits (AC78, AC83) | Bind additional readers, edit field contracts, add or move stages, confirm removal, review parsed SQL changes and check the graph. Fields, rules and joins open as forms that [Java reads from and writes to SQL](TECHNICAL_DESIGN.md#desktop-editor-implementation). SQL stages declare an optional expected schema. Stage settings let authors change display names independently of SQL aliases. They show parameter values, input and result limits and invalid-record handling. Operators can override ordinary values on a saved run and supply required sensitive values. The packaged HTTP tests check mismatches before reading records, saved defaults, run isolation and submission retries. Pending stage edits are applied before a preview, save, run, stage change or workspace switch. A refusal keeps them. Records that fail a preview do not block a stage change. Replacing the pipeline asks to save or discard. [Form tests](../unify-server/src/test/java/dev/mars/unify/server/StageFormsTest.java) run the written SQL on both engines. A packaged API test covers forms, parameters and relationships through preview, execution and bundle import. A packaged browser test adds every stage kind, edits each one, checks 200% zoom and axe rules, then verifies the committed file. A generated-client test renames one result used by two later queries and rejects a collision. | Sensitive JDBC source checks passed. See FR032 below. |
| Connections (AC77, AC82) | Editors enter the directory, JDBC URL or base URL, the credential reference and the timeouts. Each binding and output pins an exact version and names its file, table or request path. A named H2 or SQLite input also accepts a [single-table SELECT](../unify-core/src/main/java/dev/mars/jtable/pipeline/execution/SourceQuery.java) with typed positional parameters. Named HTTP inputs select header names and the namespace supplies the values. [Endpoint tests](../unify-core/src/test/java/dev/mars/jtable/pipeline/execution/EndpointTest.java) and [host tests](../unify-core/src/test/java/dev/mars/jtable/host/ConnectionsTest.java) reject path escapes, driver settings, embedded secrets and an output that replaces its source. [Connector tests](../unify-server/src/test/java/dev/mars/unify/server/ConnectorsTest.java) read and write files, H2 and SQLite tables, read HTTP, keep credentials to one namespace, report each test outcome and cancel a run that is waiting for a server. The packaged browser test creates connections from a binding and an output, keeps unapplied edits, returns with the new connection selected and marks the old preview as earlier. Apply and save are refused while the sample fails. A Publisher saves the next reader version in a full-page editor. A pipeline keeps its version until the author selects the new one. The browser tests cover that change and the card and list layouts. | The packaged client saved and reopened a parameterised query and ran it on SQLite. Edge verified header selection, missing parameter recovery, preview invalidation, axe and 200% zoom. The desktop checks cover CSV headers and blanks, JDBC ranges, both JSON formats, prohibited headers, URL user information and the separation of handshakes from GET. Binding sample tests cover parameter-specific reuse. |
| SQL views and saved pipelines (FR035, FR047) | [Packaged smoke test](API_SMOKE_TESTS.md) covers publishing, binding, executing a saved pin after a new publication and explicitly upgrading a draft. The pipeline list shows the saved flow and engine and opens the latest retained run. The author chooses which input to replace when several aliases match. | Saved versions retain their pins. Reuse checks the proposed recipe and leaves the source unchanged. |
| Sensitive parameters (FR032) | [API and browser tests](API_SMOKE_TESTS.md) exercise fresh, masked inputs, preview redaction, validation on save, execution, repeat, retry, cancellation and restart. In Edge a named SQLite query returned different rows for the original run and repeat. The saved version, exported bundle, history and service log contained neither value. The [worker handoff](../unify-server/src/main/java/dev/mars/unify/postgres/PendingInputs.java) is bounded and instance-local. [Core tests](../unify-core/src/test/java/dev/mars/jtable/host/SensitiveInputTest.java) cover typed SQL and JDBC arguments and serialization. | Two instances verified remote cancellation, rejection of a retry on the peer and safe failure on owner loss. |
| Design samples (AC66) | The [sample tests](API_SMOKE_TESTS.md) exercise idle expiry, a service restart, pinned input contracts, independent reloads, typed source and SQL stage parameters, and isolation of samples from drafts, history and logs. The [desktop](../unify-ui/src/features/BindingSamples.tsx) validates individual files and examples before replacing records. For sensitive drafts each replacement uses an inline preview of that input. The packaged join test verifies that an invalid file preserves the accepted sample without storing a handle or opening the database. Connection and query parameter edits clear the affected input. | Cookie routing and sample replacement after owner loss passed with HAProxy. |
| Preview (AC79) | Each result row, including a total, opens the source records behind it. **Schema**, **Issues** and **Lineage** show nullability and field origins, located problems and join matches. A strip shows the running stage and cancels it. [Diagnostics tests](../unify-server/src/test/java/dev/mars/unify/server/PreviewDiagnosticsTest.java) check the traced records, join counts, capped samples, failures and cancellation on both engines. A packaged browser test previews a joined and an aggregated result by keyboard, with axe rules and 200% zoom. It then cancels a long DuckDB query through a proxy that keeps its server connection open. The query stops, run history shows the destination as not started and the output folder is unchanged. [Component tests](../unify-ui/tests/results.test.tsx) cover sorted rows, capped samples and failures. The packaged keyboard test changes the default of 100 rows to two in **Configure pipeline**, checks stale download protection and verifies the two-row CSV. The original twelve rows still publish on execution. | Live progress and cancellation over separate HTTPS connections passed with HAProxy. |
| Run history and repeat (AC64) | The [packaged tests](API_SMOKE_TESTS.md) verify version pins, fresh overrides, role checks, idempotency, filtering, aggregate counts and retention. In [Runs.tsx](../unify-ui/src/features/Runs.tsx), users can filter by pipeline, status and local submission time and inspect versioned runs with stage and join counts. Operators review the destination and saved defaults before repeating. [History tests](../unify-ui/tests/history.test.tsx) cover time conversion, invalid ranges, clearing filters and role restrictions. | After discarding a submission response, a retry with the same key returned one execution through HAProxy. |
| Look and layout (D16) | The Workbench has the mockup's frame, pages, colours, type, spacing, controls and information buttons. A [packaged browser test](../unify-server/src/test/java/dev/mars/unify/server/PackagedWorkbenchIT.java) opens the mockup and the Workbench together and compares computed styles across the frame, every page, the preview results, help and sign-in, and the main sizes in the frame and Workbench. Stage forms and dialogs were compared by eye. A [theme test](../unify-ui/tests/theme.test.ts) rejects a colour that the mockup does not use. Axe rules and 200% zoom are checked on every page. The Workbench offers Visualize, local bundle inspection, Activity, compatible field and stage reuse, and first-pipeline guidance. | Check the first-time learner workflow during the P07 pilot. Keep suite adoption aligned with the shared baseline. |
| Search and access (AC80) | [Browser tests](API_SMOKE_TESTS.md#workspace-search-and-shortcuts) cover all five roles, a switch to Viewer access, pages, applied bindings, stages, providers, saved definitions and connections. Denied shortcuts leave the draft revision, run history and destination unchanged. [Shortcut tests](../unify-ui/tests/shortcuts.test.tsx) cover modifiers, repeated keys, overlays and reopened dialogs. | Retest when adding shortcuts or roles. |
| First pipeline and preferences (AC81) | [Packaged tests](API_SMOKE_TESTS.md#first-pipeline-and-workspace-preferences) start with an empty namespace and check the disabled action, cancelled and invalid bindings, version pins and the first saved pipeline. Context changes keep the page or reopen unfinished setup. Returning restores the stage, tabs, searches, filters, separate layouts and data browser width. | Bound inputs and unfinished forms last for the current sign-in. Sample records and previews are cleared on a switch. |
| Catalogue and administration | Inspect saved versions and notes, compare recipes, publish a saved SQL stage, review history counts, browse the visible structure and manage namespace grants. The catalogue layout persists on the server. Panel width, filters, selected stage and collapsed groups last through in-session scope switches. | Search and shortcut checks exercise five roles. Structure tests cover Viewer denial and Administrator changes. Recheck access on role changes. |
| Catalogue discovery (FR037, AC58) | [Packaged tests](API_SMOKE_TESTS.md#catalogue-discovery) combine capability, connector, category and text filters on more than 2,500 entries. Counts include every matching page. Category cursors advance independently and a search expands collapsed groups. Cards and list preserve order. Returning to a workspace and namespace restores the connector, search, capability, layout and page. | Scope restoration is in-session. The layout preference also survives sign-in. |
| Structure administration (AC57) | [Packaged tests](API_SMOKE_TESTS.md) cover Administrator and Viewer access, revision conflicts, protected namespaces and last-workspace protection. A saved pipeline survives workspace removal. Removing an empty namespace reselects default for that workspace, including after sign-in. Empty organisation removal preserves the other organisation. | Two deployed JVMs verified immediate revocation and one accepted workspace rename per revision. |
| Training | The [holdings exercise](../README.md#practice-with-holdings) checks a four-column file round trip. The separate [first pipeline course](USER_GUIDE.md#practise-a-first-pipeline) offers orientation, guided practice, a bundled example, checkpoint recovery and a Java preview with five fields. | Run the independent TR004 walkthrough before adding later modules. Defer first-time learner observations to the final P07 pilot. |

### Build and verification

1. Make `mvn clean verify` the standard build. Use `frontend-maven-plugin` to install pinned Node.js and npm locally, run `npm ci` against the committed lockfile and build Vite assets. Select compatible versions in P01. The deployed image needs only the JVM and packaged resources.
2. Avoid a circular build between the UI and the server that packages it. Keep a generated OpenAPI snapshot in `unify-api` for clean builds. Provide a Maven profile that builds the API with Quarkus and refreshes the snapshot without the UI. Generate clients from the snapshot and compare it with the packaged service's contract in the build. Fail on drift or unreviewed breaking changes.
3. Run strict type checks, ESLint, Vitest, React Testing Library and user-event. Require at least 80% branch coverage separately for `src/api` and `src/state`. Exercise HTTP and event streams against local protocol fixtures, including expired identity, interrupted streams and stale responses.
4. Add automated source checks for direct transport outside `src/api`, sensitive data in stores, browser-side pipeline execution and imports from the mockup. Verify the UI artifact contains only intended production assets.
5. Serve the UI under `/ui/` from Quarkus. Test deep-link refresh, sign-in, scoped editing and live jobs with Java Playwright against the packaged application. Run axe-core checks alongside keyboard, focus and zoom scenarios.

### Production equivalents of reference workflows

The filenames below identify behavior to observe. All implementation work takes place in the production modules.

| Mockup responsibility | Production replacement |
| --- | --- |
| `application.js` and `runtime.js` | Move command policy, validation, catalogue rules, draft transitions, SQL semantics, preview, execution and bundle handling to Java. Retain only transient editor and request state in the UI. |
| `bootstrap.js`, `browser.js` and `data.js` | Replace the role picker, local saves, simulated jobs and seeded business state with sign-in, API calls and real run status. Keep file selection and download interaction in the browser. Isolate training fixtures from live namespaces. |
| `presentation.js`, `html.js` and styles | Rebuild reusable components for desktop and laptop use. Preserve keyboard navigation, focus restoration, readable errors, zoom, help, layout preferences and responsive resizing of desktop panels. |
| `tests.js`, `checks.test.js` and `run-pipeline.js` | Translate behavioral cases into Java, API or browser tests by ownership. Keep the offline runner as a migration comparison tool. Production automation uses the API. |

Deliver the UI in workflow order. Start with sign-in, context selection and the first-pipeline guide. Add catalogue and connection management, full-page configuration editors, then stage editing and SQL assistance. Follow with sortable preview rows, issue locations, schema and lineage, version comparison, execution history, grants and read-only bundle inspection.

Keep unsent edits visible until Java accepts them. Ignore stale responses after a context or revision change. Block incompatible edits and context switches during a preview. Show why an action is unavailable and enforce the same behavior for buttons and shortcuts.

**SQL editing decision.** FR047 calls for a local query check. Keep syntax highlighting and immediate text hints in the editor. Send the query and declared inputs to Java for authoritative validation without reading records. This interpretation requires a connection to the service. When disconnected, mark the query as unchecked and retain the edits.

## 6. Delivery sequence and acceptance

Each milestone produces a working increment. The acceptance references below use the functional design's numbering. At each milestone run the cases supported by the delivered operations. Repeat the complete contract suite at P07.

| Milestone | Deliverable | Exit evidence |
| --- | --- | --- |
| **P01 — Boundaries** | Qualify Java 25 and consolidate Maven compiler settings. Build the Quarkus modules and React shell, pin common toolchains, establish the OpenAPI build and test the specialist components in section 5. | A clean Maven build serves the packaged UI and checks the live contract. Both clients read authenticated capabilities. Record the component decisions, embedded library compatibility and representative mockup fixtures. |
| **P02 — Durable configuration** | PostgreSQL migrations, identity, grants, scope, catalogue, drafts and versioning through Java and HTTP. Wire scoped RTK Query data and Zustand preferences. | Two editors encounter a recoverable conflict. Switching context during a request cannot display the previous scope's data. A denied caller sees no hidden entries or counts and changes nothing. Restart restores the draft. AC55–58, AC63, AC71–73. |
| **P03 — First working pipeline** | Deliver the CSV demonstration in section 1 on explicit SQLite, with a real worker, cancellation, history and a staged output file. | Preview creates no file. The saved run reads beyond the preview cap and publishes once. Duplicate submission returns the same run. Browser and Java client agree on rows, counts and outcome. |
| **P04 — Processing parity** | Implement the remaining stages, Calcite SQL, joins, pinned providers and views, lineage and DuckDB. Qualify selection profiles. | Run the same expected-value corpus on both engines. Verify types, ordering, limits, cancellation, aliases and failures. Compare the six-stage, 12-row [holdings example](USER_GUIDE.md#portable-pipeline-configurations) and explain any intentional differences. |
| **P05 — Connectors and exchange** | Complete CSV, JSON, XML, H2/SQLite JDBC and single-response HTTP JSON contracts. Add preview downloads, bundle inspection, import and export. | Verify rollback, safe file replacement, exact output bytes, credential exclusion, name conflicts and all-or-nothing import. AC65–69, AC75–76, AC82. |
| **P06 — Workbench completion** | Complete the editor, catalogue, views, history, administration, contextual help and training. | Pass FR047 and AC77–83 through the packaged UI with Java Playwright. Exercise every role, keyboard-only use, 200% zoom, failure recovery and two concurrent editors. Pass the accessibility, coverage and source checks in section 5. |
| **P07 — Release qualification** | Run multiple instances, rehearse upgrade and recovery, qualify resource budgets and pilot the service with first-time learners (TR009 and the learner sessions in UX01). | Kill a worker before and during publication, cancel from another instance, restore a backup and verify no silent retry. Pass AC71–74 and NFR001–007. |

P01–P03 establish the critical path. After P03 the UI can expand against published operations while processing and connector work continues. Expose only capabilities that have passed their contract tests. Assign estimates after the first workflow measures the actual gap between the Java foundations and the mockup.

## 7. Migration, release and rollback

1. **Protect existing work.** Keep the offline mockup usable throughout migration. Build a Java importer for the mockup's version 1 JSON bundles. Map legacy stage and resource IDs to pinned definitions in the target namespace. Inspect each bundle for unsupported features, missing dependencies, secrets and name collisions. Show a proposed import and require the user to resolve conflicts before a single transaction commits the graph. Never copy browser storage, samples, simulated history or credentials into production.
2. **Prove equivalence.** Test the same cases through the embedded host, generated HTTP client and real browser. Use plain JUnit for the library, `@QuarkusTest` for HTTP behavior and `@QuarkusIntegrationTest` for the packaged service. Compare values, schemas, counts, issues and publication state. Resolve discrepancies against the functional requirements. Use real PostgreSQL, SQLite, DuckDB, files, JDBC databases and protocol-level HTTP fixtures. Use no mocking framework.
3. **Qualify operations.** Package the Quarkus application in JVM mode with matching UI and API in one versioned image. Use SmallRye Health for separate readiness and liveness checks. Gate readiness on migrations, PostgreSQL version, identity keys and installed engines. Measure preview latency, queue wait, throughput, heap, native memory and temporary disk under representative workloads. Set release thresholds from those measurements before the pilot. Alert on prolonged queues, expired leases and unknown destination outcomes.
4. **Pilot safely.** Import into an isolated namespace and reconnect approved destinations. Compare previews and write only to a controlled test destination. Assign a single production writer at cutover. Verify exports, restore procedures, audit history and access revocation before enabling broader use.
5. **Roll back deliberately.** Stop new submissions, drain or reconcile active jobs and record uncertain outcomes. Redeploy the previous compatible UI/API image against a backward-compatible schema. Rehearse database recovery separately. Never replay writes or treat a database restore as reversal of external publication.

**Definition of done.** Every supported operation works through the Java host and the documented API. The production Workbench completes the agreed workflows with the mockup absent from the deployment. A fresh installation, an upgrade and a recovery exercise all pass. Users can migrate their configurations and complete their workflows in production. The original prototype remains intact for reference after cutover.

## 8. Delivery register

Use this register for status and sequencing. The [archived handover](archive/2026-12-21/HANDOVER.md), [UX review](archive/2026-12-21/UX_REVIEW.md), [UX delivery evidence](archive/2026-12-21/UX_IMPLEMENTATION_PLAN.md) and [extraction record](archive/2026-12-21/UI_MODULARISATION_TASKS.md#implementation-record) describe earlier prototype work. The reported 65 Node and 465 desktop browser passes cover the mockup. They do not qualify the production service.

| ID | State | Milestone and next check |
| --- | --- | --- |
| P01 | Verified | On 21 December 2026, `mvn clean verify` passed on JDK 25 across 13 modules. 578 Java tests passed including four packaged tests. The opt-in MySQL demonstration was skipped. All five UI tests passed. Branch coverage reached 85.71% for API code and 100% for state. |
| P02 | Verified | On 21 December 2026, `mvn clean verify` passed on 14 modules. 584 Java tests passed, including nine packaged tests. The opt-in MySQL demonstration was skipped. All eight UI tests passed. Branch coverage reached 94.87% for API code and 100% for state. See the [P02 qualification record](#p02-qualification-record). |
| P03 | Verified | On 21 December 2026, `mvn clean verify` passed across 14 modules on JDK 25. 589 Java tests passed, including ten packaged tests. The opt-in MySQL demonstration was skipped. All nine UI tests passed. Branch coverage reached 91.93% for API code and 100% for state. See the [P03 qualification record](#p03-qualification-record). |
| P04 | Verified on Windows 11, JDK 25 | Both engines passed the [processing corpus](#p04-processing-evidence). The [measured profile](ENGINE_QUALIFICATION.md) records eligible engines and unsupported budgets. |
| P05 | Verified | [Connector and exchange tests](#p05-connector-and-exchange-evidence) cover AC65–69, AC75–76 and AC82. See [database verification](#database-verification) for live transports. |
| P06 | Automated acceptance passed | [Desktop checks](#p06-desktop-workbench-evidence) cover FR047 and AC77–83, five roles, keyboard, axe, 200% zoom, concurrent editing and recovery. The packaged suite includes 26 API smoke scenarios. See [training verification](#training-verification) for the independent TR004 walkthrough. |
| P07 | Stabilisation | See [the review and remaining checks](STABILISATION_REVIEW.md). [Multi-instance recovery, image and rollback checks](#p07-deployment-evidence) passed locally. HAProxy passed locally. Local [resource and monitoring checks](SERVER_QUALIFICATION.md) passed. Complete target-network and release checks in sections 6 and 7. Include TR009 and the first-time learner sessions in UX01 during the final pilot. |
| DOC01 | Review | P01. Recheck the user guide against the installed prototype. Record screen or command changes in the applicable section. |
| DOC02 | Reviewed | Recorded the published driver POM license names and exact versions in [NOTICE](../NOTICE) and [NOTICE.md](../NOTICE.md). Neither integration driver is packaged with the P01 service. Recheck the distribution when adapters are selected. |
| DOC03 | Verified | Before consolidation, a Java 25 JPMS consumer ran the example with the core JAR alone. A separate Java 25 client ran the same example with the merged core and its module-path dependencies, without the server or either engine. The connector links point to runnable tests. |
| DOC04 | Review | P01. Reconcile historical completion claims against code and close discrepancies between functional 0.15 and technical 0.5. The old performance note is archived. |
| QA01 | Optional | P07. Evaluate mutation testing and coverage scripts against the existing suite. |
| QA02 | Verified | At 1100 pixels and 200% zoom, the packaged browser used the keyboard to select a late stage in a 25-stage pipeline, moved it and checked for horizontal page overflow. Component tests also check fixed source and output boundaries. |
| QA03 | Native automation passed | On Windows, Edge used the native dialog for cancellation, wrong and malformed files, a renamed valid file, reopening JSON and reattaching the original CSV after reload. Java checked all 12 accounts and amounts. See [the opt-in command](API_SMOKE_TESTS.md#training-and-native-file-selection). Manual observations remain separate. |
| UX01 | Review | Run the [moderated desktop evaluation](#moderated-desktop-evaluation) against FR047. Schedule first-time learner observations for the final P07 pilot. Record findings separately from automated results. |

**Packaging verification, 23 December 2026.** A clean JDK 25 build of the six modules passed 731 Java tests, including 20 packaged Workbench tests, and 31 UI tests. The optional MySQL demo was skipped. A standalone JPMS client ran with the consolidated library and no engine or server. The [module architecture](TECHNICAL_DESIGN.md#module-architecture) records the migration steps and coverage limitation.

### P07 deployment evidence

**1 January 2027 · Preview history follow-up.** The [revised load tests](SERVER_QUALIFICATION.md#preview-history-and-latency-diagnostics) detect missing history even if every CSV response is correct. Both five-wave checks and the history regression passed. The earlier latency spike did not recur and its cause is still undetermined.

**1 January 2027 · Reference installation.** The [rehearsal](DEPLOYMENT_REHEARSAL.md) verified real Keycloak group mapping, HTTPS affinity and failover, alert retry and resolution, five sustained waves and a populated backup restored to a new PostgreSQL 18.6 database and CSV directory. An HTTP/1.0 readiness probe removed both healthy JVMs. The regression passed with HTTP/1.1 and a Host header. All seven performance limits passed across 1,280 previews and 240 executions. A separate [single-node run](SERVER_QUALIFICATION.md#1-january-2027-single-node-retest) exceeded the preview limit once. It passed five independent waves and the unchanged six-check repeat.

**31 December 2026 · Stabilisation.** The clean six-module build passed 866 Java tests and 57 Workbench tests without failures or skips. The 95 packaged tests included 68 Workbench scenarios with 26 API smoke checks, 12 cluster checks, eight queue transaction tests, one catalogue query test, five role and identity tests and one real Keycloak check. The live and generated contracts matched the published OpenAPI snapshot. The [readiness regressions](API_SMOKE_TESTS.md#multi-instance-recovery-and-readiness) verify read-only mode, missing queue or sequence permissions and successful writes after repair. The local proxy also withdrew and restored a backend after a draft sequence outage.

The [findings](STABILISATION_REVIEW.md) cover transaction-aware input cleanup, HTTP port checks, response cancellation and inaccurate test reporting. Oracle Free, SQL Server Developer, MySQL 8.4 and PostgreSQL 18.6 ran locally. Both migration and both proxy checks passed separately. The [five-wave load check](SERVER_QUALIFICATION.md#30-december-stabilisation-run) completed 1,280 previews and 240 jobs. The initial worst combined preview p95 was 134.17 ms. The [31 December DuckDB check](SERVER_QUALIFICATION.md#31-december-duckdb-startup) reproduced the combined p95 failure at 240.55 ms. Starting the restricted database with its limits in place eliminated the unrestricted startup window. Two five-wave checks then passed all seven limits, with worst combined p95 of 100.12 ms and 88.59 ms. DuckDB alone peaked at 101.35 ms and 92.59 ms. Repeat per-engine measurements on the installation. Two cluster tests cover concurrent preview history and recovery after a database disconnect and worker loss. Three additional PostgreSQL regressions hold row locks past expiry. The worker can no longer obtain late publication rights, acknowledge delivery after losing its lease or renew an expired sensitive queue entry. A newly imported catalogue now uses a full-key lookup per definition. The timed-out API scenario passed in 0.888 seconds on the clean rerun. The corrected aggregate measured 85.17% lines and 72.39% branches across all 362 classes. The reference installation checks followed on 1 January.

The [release review](RELEASE_ACCEPTANCE.md) covers AC71–74 and NFR001–007. The 29 December clean build passed 843 Java and 55 Workbench tests. It verified grant and group changes, signature checks, signing-key rotation, author attribution and log filtering. The Workbench and host enforce the same export permissions. Both engines passed cumulative preview limit checks. Capped SQLite uses in-memory temporary storage and restricted DuckDB recovers after refusing an oversized sort.

The [final package check](API_SMOKE_TESTS.md#release-evidence) passed 35 selected tests, including the real Keycloak service account flow and missing bundle version responses. Valid credentials with a missing grant receive 403. Invalid credentials receive 401. A missing version returns 404.

An earlier 29 December 2026 clean build passed 834 Java and 55 Workbench tests. See [release evidence](API_SMOKE_TESTS.md#release-evidence) for the three optional database skips and separate package checks. The six [packaged cluster tests](API_SMOKE_TESTS.md#multi-instance-recovery-and-readiness) on PostgreSQL 18.6 cover a queue larger than the combined worker pool, remote progress and cancellation, owner loss, explicit repeat, session isolation, grant revocation and concurrent workspace edits. Readiness detects a failed migration and a missing table. Startup verifies both engines and retrieves identity keys.

Worker loss before publication recorded `ABANDONED / NOT_STARTED`. Loss after the file appeared but before completion was acknowledged recorded `ABANDONED / UNKNOWN`. The restored database preserved the submission key without replay. The P06 package at `6aac3f3` read definitions saved by the current build after restoring the backup. This rehearsal used the same V1 schema throughout. The separate [image test](../README.md#package-the-server-image) verified the non-root runtime, Workbench, published contract and authenticated capabilities.

The two opt-in image checks passed separately from the clean build. The [HTTPS scenario](API_SMOKE_TESTS.md#https-proxy-and-owner-loss) used HAProxy 2.8.22, two Java 25 containers and PostgreSQL 18.6. Tests verified session affinity, live preview and execution cancellation, draft recovery, sample replacement, a submission retry with one history record, and removal and readmission of an unready backend. The test used a temporary certificate on the local Docker network.

The [server load report](SERVER_QUALIFICATION.md) records three calibration trials and an independent monitored burst with 256 previews and 48 executions. Both engines rejected oversized inputs and recovered. All seven provisional limits passed. A seventh cluster scenario now verifies [PostgreSQL alerts](../scripts/README.md#check-run-alertssh) for stale work and uncertain writes. These results are separate from the earlier clean build.

The [historical migration rehearsal](API_SMOKE_TESTS.md#historical-store-transfer) verified each version of the pre-consolidation schema in Git. The archived V1 required PostgreSQL 19 on the source. The current application and all new destinations use PostgreSQL 18.6. A five-script source created through the old API preserved pins, audit records, sequence positions, drafts, preferences and terminal history. A failed late insert rolled back all copied data. Unsupported histories require separate assessment.

**Remaining release work.** For any deployment beyond the reference installation, repeat the checks on its network with representative data. Confirm thresholds, polling and notification delivery. Rehearse recovery from its backup before cutover. Use the [AC71–74 and NFR001–007 review](RELEASE_ACCEPTANCE.md) to verify the deployment identity provider, log handling and resource bounds. Conduct the final pilot. Repeat engine measurements if the target hardware or engine versions change.

### Database verification

**P06 Workbench (AC77–83).** On 28 December 2026 the clean six-module JDK 25 build passed 826 Java tests and 55 Workbench tests. All 66 packaged checks passed, including 26 API smoke scenarios. Two additional Java Playwright checks passed against the same package in a separate JUnit run, bringing the total to 828 Java passes and 68 packaged checks. They verified the two-consumer rename and the empty-namespace course rehearsal. PostgreSQL 18.6 ran in both suites. The live and generated OpenAPI documents matched the published snapshot. The optional live Oracle, SQL Server and MySQL tests were skipped because those fixtures were absent. JaCoCo measured 84.18% line and 71.89% branch coverage. It could not match the transformed RunResource, ConnectionResource and DesignResource classes. Workbench branch coverage was 87.91% for API code and 100% for state.

**Earlier live database run**

The P04/P05 clean six-module JDK 25 build finished at 19:09:04 UTC+08:00 on 27 December 2026 with all optional database tests enabled. Both sensitive JDBC scenarios passed in the full suite. Earlier milestone rows above retain their original module and test counts.

| Evidence | Result |
| --- | --- |
| Combined results | 806 Java passes and 48 Workbench passes. No tests skipped. |
| Packaged service | All 43 tests passed, including the 22 [API smoke scenarios](API_SMOKE_TESTS.md). The live and generated schemas matched the published OpenAPI. |
| PostgreSQL | Both suites passed on 18.6. The service applied the single [V1 baseline](../unify-server/src/main/resources/db/migration/V1__configuration.sql). The [transfer guide](STORE_TRANSFER.md) lists the five accepted histories. Unknown checksums are refused. |
| Coverage | Workbench API branches 88.31%, state branches 100%. JaCoCo measured 84.13% lines and 71.69% branches. It could not match the transformed RunResource, ConnectionResource and DesignResource classes. |
| Oracle and SQL Server | Oracle AI Database 26ai Free 23.26.4.0.0 over loopback TCPS and SQL Server 2022 Developer CU10 (16.0.4095.4) over TLS. See the [driver versions and test scope](../README.md#oracle-and-microsoft-sql-server). The Oracle test asserted TCPS from the live session. |
| MySQL 8.4.13 | CSV write, read-back of all 25 values, duplicate-key rollback and cleanup passed. |

**MySQL regression resolved.** The [demo](../unify-core/src/test/java/dev/mars/jtable/integration/CSVToMySQLDemoTest.java) opens its connection before writing. The [test processor](../unify-core/src/test/java/dev/mars/jtable/integration/db/MySQLProcessor.java) passes that authenticated session to the mapping reader and writer. See [how to repeat the checks](../HANDOVER-2026-12-24-171143.md#database-verification).

### Library backlog

The [earlier list](archive/2026-12-21/tasks.md) contains completed and proposed work. Each open source ID below is retained for review. Resolve it against current behavior before scheduling changes. The accepted engine architecture takes precedence over proposals to expand legacy table storage. Close an item with evidence or an explicit supersession reason. L056 and QA01 share the verification stream. Recheck L059 and L077 against the new guide and the aggregate JaCoCo report in `unify-server` before adding work.

#### Architecture and compatibility · P01

- **L005** Implement the Builder pattern for Table creation to improve readability and maintainability
- **L006** Add support for more data types (Date, Time, etc.)
- **L007** Implement a proper exception hierarchy for domain-specific errors
- **L008** Refactor the relationship between Table and TableCore - currently Table is a wrapper around TableCore which creates unnecessary indirection
- **L009** Consolidate duplicate code between Table and TableCore (e.g., originalDoubleStrings map exists in both)
- **L011** Create a consistent strategy for handling data type conversions across the codebase
- **L012** Implement a proper dependency injection mechanism instead of direct instantiation
- **L013** Redesign the mapping framework to be more extensible and support complex transformations
- **L014** Create a unified interface for all data sources (CSV, JSON, XML, JDBC)

#### Code quality · P01

- **L017** Make Table.columns final since it's initialized in the constructor
- **L018** Add null checks in all public methods
- **L019** Improve variable naming (e.g., 'columns' actually stores column types)
- **L020** Add proper JavaDoc comments to all public methods and classes
- **L021** Make CSVUtils methods handle quoted values and commas within fields
- **L022** Implement proper error handling in CSVUtils instead of just printing stack traces
- **L023** Add logging instead of using System.out.println() for debugging
- **L025** Fix inconsistent method naming (e.g., getValue vs getValueAt)
- **L026** Remove unnecessary type casting and use generics properly
- **L027** Fix the inconsistent handling of double values and string representations
- **L028** Standardize error messages and exception handling across the codebase

#### Performance and concurrency · P04

- **L029** Optimize CSV reading for large files by using buffered streams
- **L030** Implement lazy loading for large datasets
- **L031** Add indexing capabilities for faster lookups
- **L032** Optimize memory usage by using primitive collections where appropriate
- **L033** Implement batch processing for large datasets
- **L034** Add support for parallel processing of data
- **L035** Optimize the Row and Cell implementations to reduce memory footprint
- **L036** Implement caching for frequently accessed data
- **L037** Optimize the TableBuilder for better performance with large datasets
- **L038** Evaluate and choose appropriate collection types based on read-write ratios
- **L039** Implement proper sizing strategies for concurrent collections to reduce resizing operations
- **L040** Add batching mechanisms for operations to reduce contention
- **L041** Implement partitioning strategies to reduce contention points
- **L042** Add profiling support to identify bottlenecks in concurrent collection usage
- **L043** Create benchmarks for different collection types with realistic workloads

#### Testing · P07

- **L048** Add tests for handling quoted CSV values
- **L049** Add tests for handling commas within quoted CSV values
- **L050** Add tests for handling newlines within quoted CSV values
- **L051** Add tests for error handling when files cannot be read or written
- **L053** Add integration tests for the adapter implementations
- **L054** Create performance benchmarks to measure improvements
- **L055** Add tests for concurrent access to tables
- **L056** Implement mutation testing to improve test quality

#### Documentation · P01

- **L057** Create a comprehensive README.md with (see source checklist).
- **L058** Add inline documentation for complex algorithms
- **L059** Create user guides with examples
- **L060** Document the CSV format supported by the application
- **L061** Add contribution guidelines
- **L062** Create Javadoc for all public APIs
- **L063** Document the adapter pattern implementation and how to create new adapters
- **L064** Create architecture diagrams showing the relationships between components

#### Features · P04

- **L065** Add support for filtering and querying data
- **L066** Implement sorting capabilities
- **L067** Add support for data validation rules
- **L068** Implement data transformation capabilities
- **L070** Implement data visualization capabilities
- **L071** Add support for database connectivity
- **L072** Implement data export to various formats
- **L073** Add support for schema validation
- **L074** Implement change tracking and auditing
- **L075** Add support for data aggregation and grouping operations

#### Build and delivery · P01

- **L076** Update JUnit to the latest version
- **L077** Add code coverage tools (JaCoCo)
- **L078** Implement static code analysis (Checkstyle, PMD, SpotBugs)
- **L080** Add automated release process
- **L081** Configure dependency management and updates
- **L082** Add performance benchmarking
- **L083** Implement automated API documentation generation
- **L084** Set up containerization for consistent development environments

#### Security · P02

- **L085** Implement input validation to prevent injection attacks
- **L086** Add proper error messages that don't expose implementation details
- **L087** Implement secure file handling
- **L088** Add data sanitization for CSV import/export
- **L089** Implement proper handling of sensitive data
- **L090** Add support for data encryption
- **L091** Implement access control for table operations
- **L092** Add audit logging for security-sensitive operations

### Training backlog

The [holdings exercise](../README.md#practice-with-holdings) and [first pipeline course](../README.md#first-pipeline-course-answer-key) have distinct CSV layouts and answer keys. Modules 1–2 use a simulated Publisher workspace. The course checks the five-column file and runs the prepared mapping through Java. Practice connections, reader registration and version saves are simulated and isolated from regular resources. Watch shows the steps and bundled result. Follow along requires the learner's disk file. Keep the full course sequence below as the target.

#### Course sequence

Start in an isolated training namespace with Publisher access, an empty workspace and no prebuilt data resources. Keep one session across lessons. Let the learner pause, stop or resume without changing their regular workspace. Use the production UI and Java processing path. Keep live destinations inaccessible during training.

| Module | Learner task | Evidence of completion |
| --- | --- | --- |
| 1. Orientation | Inspect the target JSON and raw CSV. Locate the catalogue, connections and pipelines. Explain the connection, reader, binding and output. | Identify the header, a quoted comma and a numeric value. Confirm the workspace is empty. |
| 2. First pipeline | Create **Position files**, register **Files.Holdings** v1, bind **Holdings** as `h` and choose create-new JSON output. Pause and resume. Preview, download, save **Daily holdings** v1 and reopen it. | One connection, one pinned reader and a two-stage pipeline. Verify 12 JSON objects, numeric types and no destination write. Reattach the file when required and reproduce the result. |
| 3. Transformation | Trim account whitespace, uppercase currency codes, convert values and reorder two rules that produce different results. Connect Output to the transformed data and save v2. | Compare raw and transformed values side by side. Verify the final JSON reflects the chosen order and retains all 12 rows. |
| 4. Validation | Diagnose a non-numeric quantity first. Then check required ISIN, minimum units, permitted currencies and required price. Compare fail and skip policies. Park and resume an edit. | Locate each bad record and explain the correction. Keep conversion failures from passing registration. Verify 12 valid rows after correction. |
| 5. Join | Bind instruments by ISIN. Review colliding field names, compare INNER and LEFT joins, then introduce a duplicate instrument. | Identify two unmatched holdings, explain 10 versus 12 output rows and demonstrate a many-to-one violation. Restore the valid lookup. |
| 6. SQL and currency | Query `EnrichedHoldings`, select named columns, calculate units × price and replace a literal threshold with a typed parameter. Join FX rates. Introduce and undo a query error. | Verify a worked conversion, parameter effects and upstream dependencies. Retain both unmatched holdings unless explicitly filtered out. |
| 7. Runs and recovery | Compare stage and final previews, caps, stale results and engine choice. Review the pinned version, target and write mode. Simulate execution under the authorised role, inspect history and repeat with next-day data. | Show how the original configuration can produce a different count and total. A stale preview must not authorise publication. |
| 8. Advanced connectors (optional) | Use JSON, XML, recorded HTTP and JDBC samples, prepared database output, reusable definitions, views, composite keys, wide mappings and more complex SQL. | Declare prerequisites and expected results for each lesson. Clearly identify recorded inputs and simulated writes. |
| 9. Collaboration (optional) | Change scopes and roles, compare versions, recover conflicting edits, save a copy and inspect a bundle transfer. | Preserve both edits. Reject an incomplete import as a whole. Keep all changes inside training. |

Review modules 1–2 with a first-time learner during the final P07 pilot. Preserve the last successful version before each deliberate failure. Group lessons by prerequisites, offer restart and resume, and measure durations in actual sessions.

#### Course fixtures and modes

- Map `Account` to `portfolio` (STRING), `ISIN` to `isin` (STRING), `Quantity` to `units` (INT32), `Price` to `price` (DOUBLE) and `Currency` to `currency` (STRING). The course copy of `holdings.csv` has 12 rows, a quoted comma, visible whitespace and lowercase currency.
- Provide `instruments.csv` with ten unique matches, `instruments-duplicates.csv` with one duplicate and `fx-rates.csv` with six currencies. State the reporting currency, rate direction and unit rate for the reporting currency. Record the two unmatched identifiers.
- Supply invalid, validation-only, corrected and next-day holdings files. Record exact defect positions for non-numeric quantity, missing ISIN, negative quantity, unsupported currency and missing price. The validation-only file corrects the conversion error and uses explicit null settings. Change both quantity and row count for the next day and calculate the total independently.
- Include semicolon-delimited and larger CSV exercises plus equivalent JSON and XML examples. **Watch** labels bundled input and keeps the prepared output in memory. **Follow along** waits for real file selection and explicit download. **Practice** checks equivalent configurations and results, accepts alternative valid paths and offers hints, a solution and retry.

#### Checkpoint recovery

| Checkpoint | Expected state |
| --- | --- |
| CP0 | Empty training workspace |
| CP1 | File connection saved |
| CP2 | Holdings reader registered |
| CP3 | Two-stage CSV-to-JSON pipeline v1 |
| CP4 | Cleaned and validated holdings |
| CP5 | Instrument enrichment with two identified unmatched holdings |
| CP6 | Complete multi-source reporting pipeline |

#### Training verification

**28 December 2026.** The packaged checks exercise CP0 start and restart, CP1 and CP2 resume, CP3 reopen after reload, bad-file recovery, prepared JSON and preservation of the open draft and its sample. The Windows test used the actual file picker for the four-column exercise and passed the separate QA03 cases below. Checkpoints contain version and progress metadata only. Reattach the course CSV after resuming a binding. A separate Publisher rehearsal built and saved the pipeline through normal Workbench controls in an empty namespace. It used Advanced definition to replace the initial SourceRows alias with h and set the five typed fields and query. The saved resources were unique, the JSON matched every course object and the folder contained only the input CSV.

**Open evidence.** On 29 December the empty Publisher namespace was prepared, but the desktop session timed out before any edits. TR004 still needs an independent walkthrough using normal controls in an empty namespace. Record any differences between the guided simulation and an actual saved configuration. Continuous playback through the live editor, alternative practice routes, dependent lesson rechecks and CP4–CP6 remain on the course backlog. These tasks can proceed ahead of the first-time learner sessions.

Run TR001–TR013 against the production Workbench, with TR009 scheduled for the final P07 pilot. For QA03, use the native Windows chooser, cancel once, then try a wrong file, a renamed file and malformed content. Retry with the correct CSV, download and independently open the JSON, compare all 12 records, reload and reattach the source. Record each outcome separately from Playwright simulations.

Verify continuous playback and every checkpoint without duplicate resources. Compare workspace, draft, samples, history and stored data before and after completion, Stop, cancellation and an injected failure. Check active-job protection and cleanup of overlays, listeners, timers and downloads. Block release for hidden prerequisites, a bundled sample presented as a disk read, an obstructed exit, incorrect success feedback or loss of the original work.

- **TR001** Define a small answer key in the README before implementing automation. Include field types, one raw and mapped record, unmatched identifiers, rejected rows, expected row counts and independently worked monetary values. Use one row whose local value and converted value differ.
- **TR002** Package independent course fixtures with the production Workbench. Offer **Get lesson files** and use the same contents for Watch. Keep the prototype read-only.
- **TR003** Verify the disk and bundled examples agree, including quoted fields, headers and record counts. Exercise the same parsing and mapping code for both. Document the comparison in the existing test workflow.
- **TR004** Manually perform the entire first lesson through existing controls in an empty namespace. Record any dependency on seeded data, a preselected connection or a hard-coded stage name.
- **TR005** Describe each step with an ID, prerequisite, visible control, explanation, expected action, success condition, corrective hint and recovery point. Share the same success check between Watch and Follow along.
- **TR006** Locate production controls by stable action and resource identity. Reacquire controls after rendering. Advance on observable results instead of fixed delays.
- **TR007** In Follow along, allow the relevant controls, keyboard focus and native dialogs through the current demo shield. Suspend timeouts while waiting for the learner. Keep Stop and Help accessible. Detect a correct action even if the learner takes another valid route.
- **TR008** Perform a real Follow along run from disk. Cancel the picker once, select an incorrect file once, recover, download the preview and open it independently.
- **TR009 · Deferred to the final P07 pilot.** Have a first-time user attempt the same task without the teaching overlay. Record completion, requests for help, incorrect actions and confusion about saving versus publication. Do not infer usability from automated checks.
- **TR010** Capture checkpoints from successful UI-driven lessons. Test that replay from CP0 and entry from each checkpoint produce equivalent configurations and results. Ignore generated IDs and timestamps when comparing.
- **TR011** Before jumping ahead, list what already exists, why it exists and which files are needed. Offer **Inspect starting configuration**, **Start this lesson** and **Build from scratch**.
- **TR012** Keep progress separate from normal app storage. Store checkpoint ID, lesson position, course version and completion metadata only. Restore packaged training examples or request the learner's files again. Explain any loss of unsaved custom work before restart.
- **TR013** If a prerequisite changes, mark dependent lessons for rechecking. Never silently reset a learner's valid work or substitute a different sample.

### Moderated desktop evaluation

**UX01 remains open.** Defer first-time learner observations to the final P07 pilot alongside TR009. Recruit integration maintainers new to Unify, experienced SQL users and operators. Include keyboard, screen reader and magnification users. Start without guidance or prompts naming the controls. Ask participants to predict outcomes before acting. Compare direct and guided setup on equivalent datasets, alternating the order.

| Task | Success criterion |
| --- | --- |
| Prepare JSON from CSV without writing to a destination | Identify the draft or saved version, produce the right preview and avoid duplicate readers or execution. |
| Reuse a reader in a second workspace | Choose the correct pinned version without registering it again. Explain which settings are shared and when a sample must be reattached. |
| Keep holdings without a matching instrument | Preserve 12 rows, identify both missing names and explain the limits of a sampled join. |
| Change a filter and rename a result | Recognise stale results, inspect downstream SQL changes and preview the intended stage or pipeline version. |
| Correct a bad units value and resume work | Locate the record and field, repair the cause, retain other edits and preserve validation. |
| Recover when another editor saves first | Preserve both changes without overwriting the newer design. |
| Investigate an abandoned append with a different draft open | Identify the original version, target, engine and duplicate risk. Pause for reconciliation when the destination outcome is unknown. |

Repeat with interrupted edits, long pipelines, wide mappings and less common field types. Check focus restoration, shortcut permissions, reduced motion, readable errors, unobstructed controls and 200% zoom at desktop sizes including 1600×1000, 1366×768 and 1100×800. Verify the operator can identify the saved engine and recognise unavailable repeat settings.

Record first clicks, time to useful preview, independent completion, wrong turns, duplicate resources, assistance, lost work and incorrect explanations. Evaluate whether guidance improves first-time completion without slowing repeat edits. Keep observations separate from automated test counts. Treat wrong-target execution, silent data loss, cross-workspace sample exposure and a preview mistaken for a committed write as release blockers.
