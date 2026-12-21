# Unify presentation boundary review

**20 December 2026 · Working tree based on `83435c3`**

[Design](UI_MODULARISATION_DESIGN.md) · [Task plan](UI_MODULARISATION_TASKS.md)

## Scope and evidence

The review asks which code owns a decision, which code performs an effect, and which code should only display the result. It includes modified and untracked source files, particularly the new portable runtime, CLI and standalone viewer. The counts and line numbers describe the working files **before M01**. Use the named functions and [implementation record](UI_MODULARISATION_TASKS.md#implementation-record) to find code after extraction.

| Source set | Files | Physical lines |
| --- | ---: | ---: |
| Browser, runtime, CLI, fixtures, JavaScript tests and package metadata | 13 | 32,609 |
| Java main sources including descriptors | 162 | 21,582 |
| Java tests | 63 | 13,620 |
| PowerShell and shell scripts | 8 | 1,700 |
| Maven descriptors, logging configuration and connection properties | 14 | 911 |
| **Total** | **260** | **70,421** |

The automated pass inspected every line in the source set for UI dependencies, shared state, runtime calls and effects. It parsed JavaScript, including inline scripts, and traced calls from renderers and handlers. Manual inspection focused on those paths, state transitions, external interfaces and relevant tests. The inventory measures review scope. Manual verification of every line and measurement of test coverage were outside that pass. Generated output, installed dependencies, IDE files, screenshots, documentation, databases and CSV data are outside the source count.

To reproduce the inventory, use `git ls-files -co --exclude-standard`, select extensions `.java`, `.xml`, `.properties`, `.js`, `.html`, `.css`, `.json`, `.ps1` and `.sh`, and count physical lines including comments and blanks. Count the final line once if it has no newline. In the Workbench app script, 945 lines contain `state` or `scopeModel` property or index access. There are 43 lines containing `persist()`, including the declaration. These are textual indicators of coupling. A helper invoked indirectly by a renderer can still perform work without matching either pattern.

**Observed baseline.** Node 24.11.1 passed all nine runtime tests. The desktop Edge run passed 68 logic tests and 387 UI workflows, 455 total with zero failures. See [commands and completion checks](UI_MODULARISATION_TASKS.md#verification). These runs do not establish production integration, real destination writes, native chooser behaviour or screen-reader conformance. No Java tests were run for this documentation change.

## Highest-priority findings

| Finding and concrete path | Consequence | Required change |
| --- | --- | --- |
| **Rendering can edit or evaluate.** `render → workspace → editor → inlineEditor → openConfiguration` assigns `state.configEditor`. `configSafeInput` sets an error while rendering. `refreshGrid` maps, validates and transforms. `joinHelp` runs a join and indexes keys. `catalogueModal` evaluates an earlier stage. | Repainting can replace state, consume budgets or produce fresh errors. Snapshot testing the HTML alone misses this. | M08, M09, M11. Prepare editors and diagnostics on commands. Render the same frozen model twice with zero evaluator calls. |
| **The event route influences policy.** Clicks check permissions and preview activity at 8259–8291. Enter on a row calls `dispatch` directly at 8583–8588. Shortcuts and field handlers implement other subsets. `config-save` defaults to edit even when the editor can register a provider or publish a view. | Equivalent intents can reach different checks. A disabled control does not protect a direct command or delayed confirmation. | M04. Resolve semantic operations and check current authority at the command boundary. Test role changes during review. |
| **Read completion can target newer state.** `readBundleFile` checks only `stopped` before using the then-active namespace. Configuration file success checks editor identity, failure lacks that check. CSV also checks a read counter. | A late result could overwrite later input or import into another context. The existing stopped-app test covers one case. | M05, M10, M13. Exercise inverted completion order, scope and role changes, stop, invalid replacement and error callbacks. |
| **Versioned contracts have multiple lookup paths.** `hydrateBinding` falls back to current providers by ID when no snapshot exists. `providerAt` searches current and previous revisions. Evaluation uses the latter. | A legacy binding can display a different contract from the one it executes. | M06. Test a pin to v1 with v2 current, both with and without a stored snapshot. Display an unavailable pin explicitly. |
| **Persistence and display share object graphs.** `captureScopedState` strips an exclusion list from editors. Pipeline editors hold hydrated bindings including fixture rows. `bindingRecord` retains snapshots that bundle traversal subsequently strips. | A new nested field can enter the browser document accidentally. Applying the bundle rules to every local record could also break restoration. | M05, M13. Give storage and export their own encoders. Assert excluded data recursively and preserve supported local recovery fields. |
| **Plan interpretation varies by caller.** Workbench `reads` and `queryInputNames` tolerate invalid SQL and use placeholder values. Runtime `inputs` supplies typed parameters. `checkExecutionTarget`, `checkPlan` and the evaluator each validate parts of the graph. | Simply selecting the strictest implementation would break editing and incomplete previews. The editor, inspector and runner can disagree. | M07. Share traversal and normalization, specify tolerant inspection and strict execution separately. |
| **Viewer has business and file dependencies.** Its renderer calls `parse`, `inputs` and `defaultOperationSettings`. The module also installs a file listener on load. | Even the embedded renderer requires a runtime and a page. An independent test cannot supply a simple diagram model. | M03. Split inspection, file selection, rendering and compatibility wrapper. |
| **History recovery and training depend on lifecycle order.** Startup abandons jobs by iterating only `state.runs`. A tour stops and restarts the page. A lesson swaps DOM roots and later restores them. Tour capture patches browser globals. | Inactive namespaces can retain unfinished jobs. A shared singleton or leaked callback can alter the original page. | M09, M14. Reconcile every namespace once and isolate drivers, timers and downloads per instance. |

The consequences above are risks inferred from control flow unless an existing test is identified. They are not claims that a user has already encountered a failure.

## Workbench source map

All ranges below are inclusive in [index.html](../../../ui-mockup/index.html). They partition the page so that mixed sections can be split by responsibility instead of being moved intact. The task IDs refer to the [implementation plan](UI_MODULARISATION_TASKS.md).

| Lines | Existing responsibility and destination | Tasks |
| --- | --- | --- |
| 1–17 | Metadata and visualizer stylesheet. Correct the obsolete embedded-assets comment when changing the loader. | M02 |
| 18–4571 | Workbench styles, component states, layout, dialogs, teaching controls and reduced motion. Extract in cascade order. Preserve focus styles and contrast. | M02, M15 |
| 4572–4588 | Skip link, app, overlay, live feedback, footer, no-script fallback and shared script order. Keep the shells small and local. | M02 |
| 4589–4884 | Storage key, time-based IDs and help catalogue. Move IDs to a port, key to storage and copy to presentation. | M02, M05 |
| 4885–5009 | Storage selection, listener lifetime, simulated roles and permission decoration, browser globals. Split policy, wiring and accessible disabled-state rendering. | M02, M04 |
| 5010–5117 | Icons, buttons, badges, scope keys, preferences and runtime maps. Distinguish presentational width from execution settings. | M02, M05 |
| 5118–5277 | Structure IDs, empty records, migration, active owner and session lookup. Split `sessionRecord` into a read and explicit initialization. | M05 |
| 5278–5470 | Editor sanitization, capture, recovery, resource counts, draft checks and initial designs. Use storage records and pure selectors. | M05, M06 |
| 5471–5681 | Restore and switch scope, draft ownership, tab samples and opening evaluation. Prepare the next context before replacing the old one. | M05, M09 |
| 5682–5808 | Stored JSON, training override, composite state, evaluator injection and fixture seeding. Bootstrap independent sessions. | M02, M05, M07 |
| 5809–5928 | Design snapshot, opening sample, eligibility, invalidation and storage fallback. Separate preview facts, presentation labels and persistence. | M05, M09 |
| 5929–6056 | Shell, sign-in, full redraw, undo availability, save comparison. Project change lists before formatting the review. | M04, M08, M15 |
| 6057–6130 | Stage dependencies, summaries, strip and SQL highlighting. Resolve inputs headlessly. Keep caret, scrolling and highlighting local. | M07, M08 |
| 6131–6269 | Inline initialization, merge, Apply, tabs and inspector. Initialize outside rendering. Failed Apply retains dirty fields. | M08, M11 |
| 6270–6455 | Inspector, sorting, rows, issues, schema, lineage and activity. Preserve the CSV order selected by the user and row details. | M08, M09 |
| 6456–6534 | Library cards, run summaries, progress and modal lifetime. Project versions and progress. Keep focus handling local. | M06, M09 |
| 6535–6866 | Dialog builder, version history, commands, bundle review, definition fallback, toasts and partial redraw. Use individual models, including the viewer. | M03, M06, M08, M13 |
| 6867–6986 | Navigation, dirty flags, main SQL synchronization and token-based result rename. Put graph transitions in the draft application. | M07, M08 |
| 6987–7072 | Illustrative engine profile, workload detection, badges, timers and replay map. Split simulated policy, scheduling and display. | M09 |
| 7073–7184 | Saved target selection, validation, connection fingerprint, repeat and queued job transitions. Retain the reviewed target in memory. | M09 |
| 7185–7261 | Pack, conflict check, relocation, direct array writes and asynchronous file read. Separate file adapter and import transaction. | M10, M13 |
| 7262–7446 | Run records, preview progression, cancellation, Blob creation and URL revocation. Separate scheduler, history and download port. | M09, M10 |
| 7447–7608 | Relinking, direct template, guide transitions, pause and resume, SQL replacement. Persist safe checkpoints and use revision-bound review data. | M08, M11 |
| 7609–7796 | Action routing, parked edits, Undo, pending Apply, navigation, sorting, preview and inspection. Replace nested dispatch and stored nodes with commands. | M04, M08, M09 |
| 7797–8008 | Save dialog, SQL insert/reset/validate/format, stage creation, movement and removal. Keep only text-selection mechanics in the editor. | M07, M08 |
| 8009–8161 | Stale saves, copy, execution confirmation, preview CSV and portable import/export. Delegate each to its use case. | M08, M09, M13 |
| 8162–8292 | Context menu, help, sign-in/out and click guards. Keep positioning and event translation in presentation. | M04 |
| 8293–8504 | Input, change, scope switch, file selection, grids, role switch, parameter conversion and result rename. Route through the same policies. | M04, M08, M10, M11 |
| 8505–8625 | Shortcuts, row activation, modal Tab handling, SQL editor exit and unload warning. Preserve focus behaviour and project dirty state. | M04, M15 |
| 8626–8738 | Hydrated bindings, record conversion, pinned lookup, dependency counts and pipeline visibility. Separate resource resolution from display decoration. | M06 |
| 8739–8955 | Explorer, connections, provider and source details and stage-result inspection. Obtain prior-stage contracts before rendering. | M06, M09 |
| 8956–9091 | Definition lookup, query construction, binding preview, catalogue actions and command search. Use version-aware queries and commands. | M06, M07, M09 |
| 9092–9185 | CSV defaults, example/sample initialization, parsing, record selection and mapping reconciliation. Call the CSV runtime from an editor session. | M10 |
| 9186–9302 | CSV table, step and mapping views. Render prepared rows and availability. | M10 |
| 9303–9424 | CSV field changes, encoding, invalidation, file sequencing and lesson callbacks. Isolate file adapter and training checks. | M10, M14 |
| 9425–9611 | CSV actions, preview, export and create-only provider save. Check preview validity again on commit. | M10, M12 |
| 9612–9702 | Result caps, skipped issues, source coverage, editor data selection and defaults. Keep limits and resolution headless. | M07, M09, M11 |
| 9703–10149 | Editor construction by kind, fixture fallbacks, legacy keys, SQL input detection and unique names. Factor per-kind initializers. | M07, M11 |
| 10150–10236 | Field, select, parameter and table helpers. Supply resolved options and safe labels. | M11 |
| 10237–10324 | Input errors, grid baseline, sample transformation, filters and bulk-nullability review. Use stable field IDs and prepared cell reports. | M11 |
| 10325–10426 | Value lists, mapping/rule grids and join diagnostics. Separate key counts and generated-row calculations from formatting. | M11 |
| 10427–10702 | Settings, destination, pipeline, preview and configuration workspace. Supply section model, save operation and issue list explicitly. | M04, M11 |
| 10703–10895 | Allowed-value parsing, input ranges, field inference, connection validation and temporary bindings. Reuse runtime rules. | M07, M11 |
| 10896–11069 | Configuration preview branches and settings checks. Return typed outcomes for each editor kind. | M09, M11 |
| 11070–11228 | Definition snapshots, stale guards, sample, connection, binding and runtime changes. Separate resource commits from draft changes. | M12 |
| 11229–11413 | Provider revisions and sample attachment, output settings, creation of v1 versus editing an existing draft. | M08, M12 |
| 11414–11591 | Stage application, query replacement/Undo, structured definitions and published views. Commit related changes together. | M08, M12 |
| 11592–11836 | Open and discard, editor routes, section changes, preview, simulated connection tests. Separate local settings validation from testing. | M04, M11, M12 |
| 11837–11984 | Examples, nested connection editor, parameters, pairs, row operations, mapping, download and save. | M10, M11, M12 |
| 11985–12268 | Field events, reusable queries, format defaults and reference updates. Translate events, then update sessions without DOM access. | M08, M11 |
| 12269–12449 | Configuration file selection, reload binding and sample record construction, editor and display. Scope all reads to their owner. | M10 |
| 12450–12623 | Candidate sample preview, commit, schema pins, pipeline snapshot fallback and cache matching. Preserve previous sample on rejection. | M06, M07, M10 |
| 12624–12762 | Scope controls, saved pipelines, open/continue and management navigation. Project available operations and labels. | M05, M06, M08 |
| 12763–12910 | Deletion rules, hierarchy, tree, forms and confirmation. Move eligibility checks out of the views. | M06 |
| 12911–13127 | Creation, renaming, ownership, discard, deletion, runtime cleanup and fallback selection. Revalidate at confirmation. | M05, M06 |
| 13128–13336 | Structure actions, grouped catalogue, paging, directory and mode preferences. Split queries from layout. | M06, M15 |
| 13337–13459 | Toggle handlers, width, pointer and keyboard resizing, lazy rendering. Retain layout locally and emit preference changes. | M05, M15 |
| 13460–13556 | Job recovery, persistence, lifecycle, root swaps, lesson loading, fatal startup/reset and test boot. | M02, M05, M09, M14 |
| 13557–13753 | Demo store, wait, pointer, narrative, job timings, download interception and control driver. | M14 |
| 13754–14435 | Independent tour definitions and assertions. Separate scenario data and behavioural checks from DOM selectors. | M14 |
| 14436–14605 | Demo results, panel and isolated instance runner. Preserve restoration on every exit. | M14 |
| 14606–14744 | Holdings checks and lesson steps. Keep one sequence shared by Watch and Follow along. | M14 |
| 14745–14971 | Lesson session, store inspection, focus, pointer, UI, stepping and assistance. Replace storage-layout reads with public progress facts. | M14 |
| 14972–15117 | Bundled example, file comparisons, input guards, training bootstrap, query options and closing markup. | M14, M15 |

## Other browser and runtime files

All paths in this table are relative to [ui-mockup](../../../ui-mockup/).

| File and inclusive lines | Retain, separate or verify | Tasks |
| --- | --- | --- |
| `runtime/engine.js` 1–476 | Extract HTML escaping to presentation with a compatibility export. Preserve row metadata, comparison, legacy SQL helpers and preview CSV behaviour. | M02, M07 |
| `runtime/engine.js` 477–812 | CSV parsing, row selection, mapping and conversion. Keep as a headless codec. | M07, M10 |
| `runtime/engine.js` 813–1985 | Schema, typed conversion, JSON and XML parsing, requests, budgets, transformations, validation, joins and serialization. Split by operation with shared row semantics. | M07 |
| `runtime/engine.js` 1986–3017 | SQL tokenizer, parser, evaluator, joins, grouping and output. Preserve parser and execution tests before separating files. | M07 |
| `runtime/evaluator.js` 1–162 | Operation settings, sample keys, connection compatibility, join defaults, context and fixture-specific stage mutation. Move fixture normalization to loading. | M07 |
| `runtime/evaluator.js` 163–510 | Sampling, view recursion, provider resolution, records and diagnostics. Separate host-supplied input from sample lookup. | M07, M10 |
| `runtime/evaluator.js` 511–702 | Earlier stages, SQL, output mapping, serialization and exports. Replace identity checks against live state and implicit mode from `read`. | M07, M09 |
| `runtime/pipeline.js` 1–155 | Reference walking, packing, credential checks, validation, legacy decoding and relocation. `problems` uses a walker that writes IDs and deletes binding fields. Keep callers' objects intact. | M03, M13 |
| `runtime/pipeline.js` 156–243 | Dependency resolution, runnable-plan checks, host evaluation, report and exports. Preserve published entry points and writer ordering. | M07, M13 |
| `runtime/visualizer.js` 1–65 and 66–82 | Split formatted fields and markup from resource inspection, file reads, selection races and browser globals. | M03 |
| `visualizer.html` 1–24 and `runtime/visualizer.css` 1–39 | Preserve read-only local picker, status and native disclosure controls. Remove unnecessary execution wiring as modules split. | M03 |
| `data.js` 1–684 | Seeds, stage definitions, catalogue, connections, bindings and lesson files. Expose through an explicit fixture provider. | M05, M07, M14 |
| `run-pipeline.js` 1–55 | Keep option parsing, demo input, `wx` output, stdout/stderr and exit codes at the host boundary. | M07, M13 |
| `package.json` 1–11 and `package-lock.json` 1–22 | Preserve CommonJS main and locked XML parser. Expand test discovery when adding headless suites outside `runtime/`. | M01 |
| `runtime/pipeline.test.js` 1–179 | Keep the nine real runtime and CLI cases, including full input beyond caps and no publication on failure. | M01, M07, M13 |
| `tests.js` 1–357, 358–2728, 2729–12434 | Runner and browser result marker, engine logic, then UI workflows. Keep test entry points, fixture cleanup and integration coverage while moving appropriate logic cases headlessly. | M01, M15 |

## Java and tooling boundaries

The root [POM](../../../pom.xml) lists ten modules. No Java module imports the Workbench or supplies its current browser session. The following counts include each module's POM, sources, tests and resources in the inventory. Keep Java behaviour independent of this browser split.

| Area | Files / lines | Implication |
| --- | ---: | --- |
| `unify-core` | 46 / 9,001 | Table and schema rules stay in the library. `ITable.printTable` (96), `TableCore` (445–460) and `OptimizedTableCore` (527–542) expose console presentation. Preserve callers during J01. |
| `unify-definitions` | 14 / 901 | `DefinitionStore.revise` takes a base version. Keep the equivalent stale-edit test at the application boundary. The interface alone supplies no browser persistence. |
| `unify-host` | 5 / 333 | `HostContext` and `AccessPolicy.guard` define scope and decisions. The local action labels are not a service authorization contract. |
| `unify-pipeline` | 17 / 2,025 | `EngineSelector` considers installed versions, estimates, budgets and configured choices. Keep the browser heuristic illustrative. |
| `unify-engine-sqlite`, `unify-engine-duckdb` | 4 / 493 and 4 / 298 | Java engine implementations and tests stay behind the engine API. The Node runner uses neither engine. |
| `unify-io-common` | 55 / 5,705 | Engine, stream, mapping and adapter boundaries remain headless. `MappingConfigurationDemo` prints a console presentation inside a library package. See J01. |
| `unify-io-files` | 59 / 9,870 | Preserve protocol and file tests. Legacy `JSONReader` 118–122 and `XMLReader` 115–117, 179–183 print errors and return. See J02. |
| `unify-integration` | 31 / 7,169 | Executable examples, configuration and integration tests are host concerns. Keep orchestration and connection details out of browser components. |
| `unify-coverage` | 3 / 143 | Java coverage aggregation cannot measure browser dependency boundaries. |
| Root POM and scripts | 9 / 1,874 | Build, header and hook utilities need no UI change. [Desktop runner](../../../scripts/run-ui-mockup-tests.ps1) depends on the local page, query flags, real time, result marker and exit codes. Preserve these. |
