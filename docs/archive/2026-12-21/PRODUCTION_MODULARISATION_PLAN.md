# Unify production modularisation plan

**Proposed delivery plan · 21 December 2026**

## 1. What we will build

Build **one Java server, a separately testable Java API layer and a production web Workbench**. Java owns every decision that affects data, permissions or saved state. The Workbench helps users express intent and understand the result. An external client can perform the same operations through the published API.

Deploy one Quarkus application. Package the Java API as a separate Maven module so HTTP resources, processing and presentation can change independently. Serve the compiled UI from the same origin. Retain an embedded Java entry point for applications that already use Unify.

**First demonstration.** An editor signs in, opens a workspace, configures a CSV reader, previews a sample, saves a pipeline version and signs out. An operator signs in, runs that version against a configured server input and sees the committed output and counts in history. A Java client repeats the workflow without a browser. This proves the boundary between all three layers before we migrate the full Workbench.

Use a 12-row file and a five-row preview limit for this demonstration. The preview must show five rows, identify the limit and leave the destination untouched. The saved run must publish all 12 valid rows. An editor without Operator rights must be denied execution even when calling the API directly.

### Where we start

The [Maven reactor](../../../pom.xml) already contains useful Java components. The [offline mockup](../../../ui-mockup/index.html) shows the workflows. Neither is the complete service.

| Existing asset | Reuse | Work still required |
| --- | --- | --- |
| `unify-core`, `unify-io-common`, `unify-io-files` | Schema and value rules, record batches, streams, engine contracts and CSV source/sink | Complete strict connector contracts, limits, diagnostics and safe publication |
| `unify-engine-sqlite`, `unify-engine-duckdb`, `unify-pipeline` | Engine implementations and selection logic | Compile and execute full pipelines, qualify both engines and measure automatic selection |
| `unify-definitions`, `unify-host` | IDs, versions, catalogue queries, store interfaces, typed results, `HostContext` and `AccessPolicy` | Implement durable storage and the full Java use-case API |
| `ui-mockup/js/` | Screen design, vocabulary, fixtures and behavioral tests | Replace browser processing, local persistence, role selection and simulated runs with service calls |

Use [Functional Design 0.15](../../FUNCTIONAL_DESIGN.md) for observable behavior, including FR047 and AC77–AC83. Use [Technical Design 0.4](../../TECHNICAL_DESIGN.md) for the underlying architecture, especially ADR-001 through ADR-005. It targets an earlier functional draft. Where they differ, follow the newer functional behavior and record the discrepancy in the relevant acceptance test.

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
        |                  unify-host <----- job workers   |
        |            Java use cases and policy             |
        |                 /           \                    |
        |       definitions           pipeline + SQL       |
        |       store adapter         core + I/O + engines |
        +-------------|----------------------|-------------+
                      |                      |
                PostgreSQL 19        Files, JDBC, HTTP
```

An embedding Java application calls `unify-host` directly with its own principal and policy. The web service and workers use that same entry point. The following are compile-time boundaries as well as team responsibilities.

| Layer | Modules and responsibilities | Boundary to enforce in the build |
| --- | --- | --- |
| **Java processing server** | `unify-host` coordinates use cases. `unify-pipeline` resolves bindings, compiles stages and runs previews and executions. New `unify-sql` handles Calcite planning. Existing core, connector and engine modules implement the data path. | Processing runs headlessly. No HTTP, UI or server framework dependencies in the library. |
| **Java API** | New `unify-api` uses Quarkus REST and Jakarta REST resources to map authenticated requests to host commands and queries. It owns versioned request/response types, request validation, HTTP status mapping, event streams and OpenAPI. | API handlers depend on host contracts. They cannot call engine drivers, connectors or database repositories directly. |
| **Production UI** | New `unify-ui` owns screens, navigation, input buffers, accessibility, presentation and a client built on generated OpenAPI types. | Only the published HTTP contract crosses into the browser. No imports from `ui-mockup`, engine code, connector credentials or direct database access. |
| **Assembly and infrastructure** | New `unify-server` is the Quarkus application. It uses CDI to wire the API, identity, policy, workers, health checks and static assets. New `unify-store-postgres` implements persistence and migrations. | Only assembly selects concrete adapters. The API and server ship together in one container. |

**Backend decision.** Use Quarkus for the server and HTTP API. Manage extension versions through the Quarkus platform BOM and package the application in `unify-server`. Keep Quarkus dependencies out of `unify-host` and the processing library so embedded clients can run without starting the service. Run blocking JDBC and file operations off the HTTP event loop. Keep long executions in the bounded job pool.

**Frontend decision (D16).** Adopt the engineering approach of the sister project's `peegeeq-cache/peegee-cache-management-ui`. Build `unify-ui` with React, strict TypeScript, Vite, React Router and Ant Design. The [Unify mockup](UI_MOCKUP.md) defines the workflows and visual design. Section 5 sets out the state, transport, build and test decisions. Unify builds independently of the sister repository.

**First release scope.** Support the file, database and HTTP connectors listed in P05. External schedulers may submit work through the API. Defer a built-in scheduler, independently deployed processing services and additional connectors. Keep the existing Java library usable throughout the transition.

### Shared production baseline · 1

Unify, Unify Query Studio and annper share this target. Each product builds, deploys and owns its data independently. Compare the build manifests and acceptance evidence before claiming implementation parity.

| Area | Common decision |
| --- | --- |
| Architecture | One modular Java application per product. A headless Java core owns rules, policy and transactions. A separate Java HTTP API calls public use cases. The browser handles interaction and presentation. Only the composition root selects concrete adapters. Workers call the same use cases. |
| Java and hosting | Java 25, Maven multi-module build, Quarkus in JVM mode, CDI for wiring, Quarkus REST with Jackson, Quarkus OIDC and SmallRye Health. Keep framework dependencies outside domain logic. |
| Persistence | JDBC behind adapters. Use Flyway for application-owned relational schemas where supported. Keep product data, databases and migration histories independent. |
| API and identity | Same-origin HTTPS under `/api/v1`, SmallRye OpenAPI 3.1, generated TypeScript types, scoped authorization, revision checks, idempotent commands, correlation IDs and structured problems. Use OpenID Connect with the product's approved browser session model. Use authenticated server-sent events for live job progress where required. |
| Browser | React, strict TypeScript, Vite, React Router, Ant Design and its icons. Use Recharts for charts. RTK Query owns cacheable server metadata, Zustand owns shared transient UI state and React owns local edit buffers. Durable state belongs to Java. |
| Client boundary | Generate types with `openapi-typescript`. Centralize Fetch and stream handling in the API client. Validate incoming payloads with Zod. Exclude tokens, credentials and business rows from shared stores, logs and persistent browser storage. |
| Build | Maven installs pinned Node.js and npm with `frontend-maven-plugin`, runs `npm ci`, generates types, checks the contract, runs strict type checking and ESLint, tests and packages Vite assets. Ship the UI with Quarkus. No Node.js runtime in production. |
| Verification | JUnit and Quarkus tests, real databases and protocol fixtures, Vitest, React Testing Library, Java Playwright and axe-core. Verify desktop keyboard use and 200% zoom. Use no mocking framework. Require at least 80% branch coverage separately for frontend API and state code and retain stricter existing gates. |

Start qualification with Query Studio's Quarkus 4.0.1 BOM and the PeeGeeQ Cache frontend toolchain as reference points. Pin the same tested versions in each product's Maven configuration and npm lockfile. Compare resolved versions at release time. Record any exception with its reason, owner, evidence and review date. Preserve product-specific workflows, themes and provider contracts.

### Adoption across the three projects

| Product | Starting point on 21 December 2026 | Next evidence required |
| --- | --- | --- |
| Unify | Maven declares Java 23 properties and compiler source/target 17. The Java library and offline Workbench exist. The production host, HTTP API and React UI are planned. | P01 must qualify Java 25, replace the conflicting settings with one compiler release, verify library consumer compatibility and package the first Quarkus and React workflow. Keep PostgreSQL 19, SQLite, DuckDB and Calcite in their assigned roles. |
| Unify Query Studio | Java 25 and Quarkus already run behind the two designer themes. The browser still uses native JavaScript modules. | Migrate the shared File menu first. Preserve both themes and the existing coverage requirements. Verify save and reopen after a lost response through Java, HTTP and the packaged UI. |
| annper | The working plan is at Phase 0. The prototype and Node/SQLite experiment are separate from the production build. | Qualify the common stack at Gate C for both Workspace and Studio. Keep the approved server-side OIDC session and provider-neutral architecture. Record D-001 and D-008 through the controlled decision process. |

Keep each product's identity contract explicit. Unify validates bearer tokens, Query Studio supports its existing browser and bearer identities, and annper keeps identity tokens on the server. Share OIDC integration conventions while testing each product's session, expiry and permission rules.

Run [the alignment check](../../../scripts/test-production-stack.ps1) from a checkout with the three repositories side by side. It compares this baseline with the two sibling plans and reports declared build gaps. Use `-RequireManifests` to make missing or divergent tracked dependencies fail the check. Require a clean build, resolved dependency comparison and the product-specific journeys before declaring implementation parity.

## 3. Java server and processing

### Configuration and persistence

- Store organisations, namespaces, workspaces, drafts, immutable definition versions, dependency pins, connections, grants, audit events and runs in PostgreSQL 19. Give each mutable resource a revision. Check and update that revision in the same transaction.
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

Generate the authoritative OpenAPI 3.1 document from the assembled Quarkus REST resources with SmallRye OpenAPI. Publish it as a build artifact. Generate TypeScript operation and schema types with `openapi-typescript` and a Java acceptance client from the same contract. The UI wraps the generated types in a small transport layer that handles identity, cancellation, errors and streams. Return the API version and a correlation ID with every response.

The proposed routes below are relative to `/api/v1/orgs/{org}/namespaces/{ns}`. Organisation and workspace administration sit under `/api/v1/orgs`. Workspace IDs appear on design requests and must belong to the organisation.

| Operation | Proposed HTTP contract | Observable result |
| --- | --- | --- |
| Discover | `GET /capabilities`, `GET /catalogue`, `GET /definitions` | Allowed actions, qualified connectors and engines, filtered totals and stable cursor pages |
| Edit | `GET` and `PUT /workspaces/{ws}/drafts/{id}` | Restorable draft, current revision and located issues |
| Configure | `POST /connections/{id}/tests`, `POST /workspaces/{ws}/samples` | Bounded connection check or transient sample handle |
| Check and preview | `POST /queries/validate`, `POST /workspaces/{ws}/previews` | Query diagnostics without reading data, or a bounded preview with stage results and a download handle |
| Save and publish | `POST /definitions/{id}/versions`, `POST /views` | Immutable version and exact dependency references |
| Execute | `POST /executions` | `202 Accepted`, durable run ID and status URL. A repeated submission key with the same request returns the original run. |
| Monitor | `GET /runs/{id}`, `GET /runs/{id}/events`, `POST /runs/{id}/cancel` | Authoritative snapshot, server-sent progress events and cancellation status |
| Exchange | `POST /bundles/inspect`, `POST /bundles/import`, `GET /definitions/{id}/versions/{version}/bundle` | Read-only inspection, atomic import with reviewed renames, or portable export |

Complete the contract with structure, grants, providers, bindings, settings, history search, repeat, preview progress, cancellation and downloads. Previews remain request-bound. Use a request ID known before submission so the UI can follow or cancel a long preview. On stream interruption read the latest snapshot before reconnecting.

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

### Build and verification

1. Make `mvn clean verify` the standard build. Use `frontend-maven-plugin` to install pinned Node.js and npm locally, run `npm ci` against the committed lockfile and build Vite assets. Select compatible versions in P01. The deployed image needs only the JVM and packaged resources.
2. Avoid a circular build between the UI and the server that packages it. Keep a generated OpenAPI snapshot in `unify-api` for clean builds. Provide a Maven profile that builds the API with Quarkus and refreshes the snapshot without the UI. Generate clients from the snapshot and compare it with the packaged service's contract in the build. Fail on drift or unreviewed breaking changes.
3. Run strict type checks, ESLint, Vitest, React Testing Library and user-event. Require at least 80% branch coverage separately for `src/api` and `src/state`. Exercise HTTP and event streams against local protocol fixtures, including expired identity, interrupted streams and stale responses.
4. Add automated source checks for direct transport outside `src/api`, sensitive data in stores, browser-side pipeline execution and imports from the mockup. Verify the UI artifact contains only intended production assets.
5. Serve the UI under `/ui/` from Quarkus. Test deep-link refresh, sign-in, scoped editing and live jobs with Java Playwright against the packaged application. Run axe-core checks alongside keyboard, focus and zoom scenarios.

### Migration from the mockup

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
| **P04 — Processing parity** | Implement the remaining stages, Calcite SQL, joins, pinned providers and views, lineage and DuckDB. Qualify selection profiles. | Run the same expected-value corpus on both engines. Verify types, ordering, limits, cancellation, aliases and failures. Compare the six-stage, 12-row [holdings example](PIPELINE_BUNDLES.md) and explain any intentional differences. |
| **P05 — Connectors and exchange** | Complete CSV, JSON, XML, H2/SQLite JDBC and single-response HTTP JSON contracts. Add preview downloads, bundle inspection, import and export. | Verify rollback, safe file replacement, exact output bytes, credential exclusion, name conflicts and all-or-nothing import. AC65–69, AC75–76, AC82. |
| **P06 — Workbench completion** | Complete the editor, catalogue, views, history, administration, contextual help and training. | Pass FR047 and AC77–83 through the packaged UI with Java Playwright. Exercise every role, keyboard-only use, 200% zoom, failure recovery and two concurrent editors. Pass the accessibility, coverage and source checks in section 5. |
| **P07 — Release qualification** | Run multiple instances, rehearse upgrade and recovery, qualify resource budgets and pilot the service. | Kill a worker before and during publication, cancel from another instance, restore a backup and verify no silent retry. Pass AC71–74 and NFR001–007. |

P01–P03 establish the critical path. After P03 the UI can expand against published operations while processing and connector work continues. Expose only capabilities that have passed their contract tests. Assign estimates after the first workflow measures the actual gap between the Java foundations and the mockup.

## 7. Migration, release and rollback

1. **Protect existing work.** Keep the offline mockup usable throughout migration. Build a Java importer for the mockup's version 1 JSON bundles. Map legacy stage and resource IDs to pinned definitions in the target namespace. Inspect each bundle for unsupported features, missing dependencies, secrets and name collisions. Show a proposed import and require the user to resolve conflicts before a single transaction commits the graph. Never copy browser storage, samples, simulated history or credentials into production.
2. **Prove equivalence.** Test the same cases through the embedded host, generated HTTP client and real browser. Use plain JUnit for the library, `@QuarkusTest` for HTTP behavior and `@QuarkusIntegrationTest` for the packaged service. Compare values, schemas, counts, issues and publication state. Resolve discrepancies against the functional requirements. Use real PostgreSQL, SQLite, DuckDB, files, JDBC databases and protocol-level HTTP fixtures. Use no mocking framework.
3. **Qualify operations.** Package the Quarkus application in JVM mode with matching UI and API in one versioned image. Use SmallRye Health for separate readiness and liveness checks. Gate readiness on migrations, PostgreSQL version, identity keys and installed engines. Measure preview latency, queue wait, throughput, heap, native memory and temporary disk under representative workloads. Set release thresholds from those measurements before the pilot. Alert on prolonged queues, expired leases and unknown destination outcomes.
4. **Pilot safely.** Import into an isolated namespace and reconnect approved destinations. Compare previews and write only to a controlled test destination. Assign a single production writer at cutover. Verify exports, restore procedures, audit history and access revocation before enabling broader use.
5. **Roll back deliberately.** Stop new submissions, drain or reconcile active jobs and record uncertain outcomes. Redeploy the previous compatible UI/API image against a backward-compatible schema. Rehearse database recovery separately. Never replay writes or treat a database restore as reversal of external publication.

**Definition of done.** Every supported operation works through the Java host and the documented API. The production Workbench completes the agreed workflows with the mockup absent from the deployment. A fresh installation, an upgrade and a recovery exercise all pass. Retire the prototype as a required tool only after users can migrate their configurations and complete those workflows in production.
