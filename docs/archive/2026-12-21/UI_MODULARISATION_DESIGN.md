# Presentation-only components for Unify

**Design in implementation · 20 December 2026**

[Source review](UI_MODULARISATION_REVIEW.md) · [Implementation tasks](UI_MODULARISATION_TASKS.md) · [Current Workbench](UI_MOCKUP.md) · [Portable bundles](PIPELINE_BUNDLES.md)

## Decision

Give every screen two inputs, a read-only view model and a way to emit user intent. Rendering the same model twice must produce the same content without changing the design, evaluating a stage, reading a file, writing storage or scheduling work. An application command must still be correct when called without a screen.

Today a redraw can create an editor, read a sample, parse SQL or execute a join. Moving those functions to separate script files would preserve that behaviour. **Move ownership of decisions and effects first.** Start with the standalone visualizer and reuse its renderer inside the Workbench. Then migrate one workflow at a time behind the same boundary.

This phase covers the local Workbench, both visualizer entry points, guided setup, tours, lessons and their shared JavaScript runtime. Keep desktop and laptop workflows, offline opening from `file://`, the synchronous Node host API, CLI and current data formats. Keep the existing DOM and CSS wherever possible. No framework, server, database or front-end build step is needed for this phase.

The [production modularisation plan](PRODUCTION_MODULARISATION_PLAN.md) covers the Quarkus service, Java API and React Workbench. The local application simulates capabilities that the service will own. In production the server applies identity, permissions, validation, version checks, engine selection, jobs and publication through the Java host. See [ADR-004 and the production UI](../../TECHNICAL_DESIGN.md#user-interface).

## Implementation order

Use the [task sequence and strict TDD cycle](UI_MODULARISATION_TASKS.md#implementation-order) for every change. The [implementation record](UI_MODULARISATION_TASKS.md#implementation-record) tracks observed failures and regression results.

1. **M01–M03** — characterize existing behaviour, enforce dependencies, separate page composition, then deliver the standalone and embedded visualizer through one model-only renderer.
2. **M04–M07** — unify command authorization, separate sessions from storage, extract catalogue and ownership decisions, then isolate evaluation from the Workbench.
3. **M08–M13** — migrate drafts and versions, previews and jobs, files and samples, editors and grids, validation and publication, then portable import and export.
4. **M14–M15** — isolate training, remove the remaining legacy dependencies and verify all desktop workflows.

## Module boundaries

Proposed paths are relative to `ui-mockup/`. All JavaScript lives in [js/](../../../ui-mockup/js/). Each module has a narrow public interface. The Workbench and viewer use the same scripts, with the Workbench also loading `js/data.js`. The Node checks, including the runtime and CLI cases, live in `js/checks.test.js`. Keep Node-only dependencies out of the offline pages.

| Location | Responsibility | Permitted dependencies |
| --- | --- | --- |
| `contracts/` | Plain command, outcome and view-model shapes, error codes, stable identifiers | Plain data and constants |
| `js/html.js` | Pure HTML escaping shared by the presentation layer and the legacy compatibility export | JavaScript built-ins only |
| `js/presentation.js` | Shell, components, forms, dialogs, accessible feedback, help, CSS, icons, display formatting, event translation | Contracts, shared escaping and other presentation helpers |
| `js/application.js` | Per-instance session, commands, use cases, capability queries, projections, operation lifetimes and port definitions | Contracts, domain, public runtime interfaces and injected ports |
| `domain/` | Pure workspace ownership, role policy for the simulation, revision rules, draft transitions, preview eligibility and job state transitions | Contracts and pure runtime operations |
| `js/runtime.js` | Record and value rules, formats, mapping, SQL, graph traversal, bundle validation, evaluation, output preparation | Its own lower-level modules and explicit host inputs |
| `js/browser.js` | Storage, selected files, encoding, download URLs, clock, timers, IDs and XML parser binding | Port contracts and browser APIs |
| `js/data.js` and local adapters | Fixtures from `js/data.js`, in-memory session samples, simulated connection probes and job scheduling | Port contracts, fixture data and supplied clock/scheduler |
| `js/bootstrap.js` | Workbench, viewer and training entry points, dependency wiring, lifecycle, public compatibility facades | Concrete implementations needed by that entry point |
| Training in `js/bootstrap.js` and `js/browser.js` | Scenario definitions, checks, progress, isolated session control and a separate DOM driver | Application contracts, training ports and the public screen interactions |
| `js/run-pipeline.js` | CLI options, explicit input paths, new-file output, diagnostics and exit codes | Public runtime, Node file APIs and opt-in demo data |

Keep the lesson view in `js/presentation.js` separate from the driver in `js/browser.js` that exercises the real UI. The driver can locate and operate controls, but cannot modify a session directly. The production application must work without the driver.

```text
                         bootstrap (creates one instance)
                              /                  \
        presentation  -- intent -->  application  -->  domain
                      <-- model ---       |   \          |
                                          |    +----> runtime <---- Node host
                                     injected ports
                                          |
                                browser / local adapters
```

Arrows describe calls and data flow. Source dependencies point inward. Bootstrap supplies implementations and subscribes the renderer. The application never imports a renderer or a concrete browser adapter. The standalone viewer receives only a chosen-file reader and an inspection use case. Neither its renderer nor its controller receives a writer, sample repository, job service or Workbench store.

### Loading and compatibility

Use ordered local classic scripts with private closures and explicit factory parameters, plus CommonJS exports for headless code. Keep module registration in thin wrappers. Use a single registry for factory definitions, with duplicate and missing dependency checks at startup. Only the composition code resolves factories. Components never look up services through that registry, `window` or a shared context object. Test that two instances have independent state, subscriptions, caches and timers.

Keep `UnifyApp.start(options)`, `boot`, `page`, `help`, the instance lifecycle, `UnifyDemo`, `UnifyVisualizer.render(input)`, `UnifyPipeline` and existing engine globals available to existing callers through compatibility wrappers. For example, the public visualizer wrapper can inspect a bundle before calling `renderInspection(model)`. The new renderer accepts prepared data only. Keep the package entry point and exported runtime functions usable via `require("./ui-mockup")`. Migrate tests of the local asset list in the same change as any script or style split. Preserve their checks for a complete set of local assets, correct ordering and offline operation.

## The screen contract

| The screen may | The application or runtime owns |
| --- | --- |
| Read a field, checked state, selection or key, report a stable item ID, manage focus and announce results | Parse and convert values, validate business rules, select defaults, reconcile dependent fields and authorize the action |
| Show a disabled button, a reason and accessible errors supplied by a model | Decide whether the action is available and check it again at execution |
| Track hover, caret, scroll, open help and drag position. Render a filtered list of prepared entries | Determine catalogue visibility, resolve pinned versions, persist preferences, determine which rows a bulk change may affect |
| Escape text, present numbers and dates, highlight SQL text, render progress and show the chosen filename | Parse or rewrite SQL, infer dependencies, read bytes, compare samples, advance jobs and generate downloads |
| Display an earlier preview, coverage, current counts and the requested sort order | Determine freshness, cap results, maintain row identity, project lineage and prepare CSV in the displayed order |

Pass detached data to the view. Do not pass the full store, live domain objects, raw evaluation contexts, repositories, callbacks that commit mutations, or arbitrary service locators. Render text with `textContent` or context-appropriate escaping at the final HTML boundary. Keep structured issue data separate from presentation copy. Render only the values needed by the current screen, including sample cells where the user explicitly previews data. Avoid copying entire input tables on every keystroke.

### Proposed interfaces

| Boundary | Contract | Lifetime |
| --- | --- | --- |
| Application instance | `createSession(ports, initialDocument)` returns `dispatch(intent)`, `subscribe(listener)`, `suspend()`, `resume()` and `stop()` | One instance per Workbench or training session. A subscriber receives the current model immediately and an unsubscribe function on registration |
| User command | `dispatch` returns an accepted, rejected or review-required outcome. Accepted deferred work includes an operation ID | Synchronous decisions keep keyboard and form behaviour predictable. Deferred results enter through private completion handlers |
| Screen | `mount(root, emit)` returns `render(model)` and `dispose()` | Owns DOM listeners only. Bootstrap connects the subscription and disposes it with the screen |
| Inspection | `inspectBundle(input)` returns ordered inspection data or structured issues. `renderInspection(model)` returns escaped markup | No session dependency. The viewer controller owns the current selection |
| Browser document | `load()`, `save(document)` and `reset()` report missing, unavailable, invalid or successful storage outcomes as applicable | One adapter per instance. Only a confirmed reset may replace invalid data |
| Files | `read(selectionId, encoding, signal)` resolves to text. `download(artifact)` receives filename, media type and prepared content | Selection IDs are local to one instance. Release on completion or cancellation. Dispose pending download URLs on stop |
| Time and identity | `now()`, `elapsed()`, `schedule(delay, callback)` returning a cancellation function, and `nextId(kind)` | Supply wall time, monotonic duration, a scheduler and IDs without sharing timers across sessions |

### Example interaction

These are proposed internal messages. They do not change bundle JSON or prescribe a REST schema.

```js
// The button and the keyboard shortcut both emit this intent.
const intent = { type: "PreviewRequested", scope: "stage", stageId: "query" }

// A projection for the toolbar after an edit.
const toolbar = {
  status: "earlier-preview",
  preview: { scope: "stage", dataset: "PortfolioExposure", rows: 12 },
  actions: {
    preview: { enabled: true },
    exportCsv: { enabled: false, reason: "preview-stale" },
    execute: { enabled: false, reason: "full-preview-required" }
  },
  issues: []
}
```

1. A presentation handler translates a DOM event to a plain intent. It can prevent the browser shortcut or restore focus. It never forwards a node, event or form selector. A browser file adapter retains the selected `File` and emits an opaque selection ID with name and size.
2. The application derives the principal, active scope and revision from its own session. It validates the command, verifies current permissions and busy state, and applies the same pending-edit policy for toolbar, shortcut, command palette, guide and automation. Unknown commands fail closed.
3. A command either returns a rejection with a code and optional field/stage ID, requests a review with a short-lived ID, or commits a transition. Review state stores data and expected revisions. Confirmation resolves the ID and rechecks the decision. No DOM nodes, `apply()` closures or mutable editor references survive in a pending command.
4. For a preview, first reconcile pending edits. If Apply fails, keep the invalid edit and identify its field. Start no preview. Otherwise capture a normalized design and run context. Emit progress through the application session. Check the operation ID on completion, failure and cancellation.
5. Publish the next model and transient feedback. The view can update only the status, grid or modal without disturbing a focused SQL editor. Renderers and projections never initiate commands. A projection reads prepared facts without starting I/O, creating missing sessions or calling the evaluator.

Use the same capability function to derive the model and guard commands. A denial leaves the design, catalogue, history and storage unchanged. Map a generic save control to the actual operation before checking policy. Registering a provider or publishing a view needs publish permission even when the editor was opened earlier. Keep the [five simulated roles](UI_MOCKUP.md#roles-in-the-prototype), the preview cancellation rule and signed-out shortcut behaviour.

## State and data lifetime

| Owner | Contents | Lifetime and persistence |
| --- | --- | --- |
| Session and structure | Simulated identity, organisations, namespace and workspace ownership, active IDs | Existing browser document. Preserve an explicitly signed-out session |
| Namespace repository | Connections, providers and prior revisions, definitions, snapshots, settings and run summaries | Shared by workspaces in the namespace. Resolve pins by ID and version |
| Workspace context | Draft, saved base, dirty flag, parked and unapplied edits, setup progress, sanitized editor and preferences | Key by workspace and namespace after validating organisation ownership. Save a version only on explicit user action or existing create-v1 flow |
| Operation state | Sample text, decoded rows, selected files, editor samples, preview values, replay targets, operation IDs, caches and timers | Memory only. Partition by instance and scope. Release on discard, deletion or stop as appropriate |
| Component state | Focus, scroll, keyboard mode, current pointer, temporary layout measurements | DOM lifetime. Persist only explicitly supported preferences through a command |
| Portable document | Version 1 resource graph, pinned references, settings and design | Independent of browser storage. No samples, history, raw file handles or credentials |

### Persistence and concurrency

- Preserve `unify-ui-prototype-v1`, nested `structure.formatVersion === 2`, legacy migration and the root fields still read by old code and tests. Use a single encoder and decoder. Build saved records from permitted fields, including nested return editors, guided pauses, parked stages and bindings. Keep fixture references separate from fixture rows. A storage snapshot, a portable bundle and a view model are different projections.
- Load and validate before writing. A denied read must never overwrite unseen data. Invalid JSON or invalid ownership leaves the original untouched until an explicit reset confirmation. Keep changes in memory on write failure, warn once per failure period and report session-only saves accurately. Never claim a durable commit after a storage error.
- Construct and validate a candidate state before replacing the live one. Compare expected pipeline, provider and definition versions and connection fingerprints at commit. A stale edit remains recoverable. Preserve save-as-copy and the old revision. A view and its query, or all resources in a bundle, become visible together. This is an in-memory guarantee for one instance. Local storage provides no multi-client transaction.
- Capture instance, owner scope, operation ID and relevant editor or design revision at the start of deferred work. Superseded reads, late errors, stopped instances and obsolete confirmations cannot modify the current session. Cancel or invalidate reads on replacement, manual edits and scope changes. Background simulation jobs remain attached to the submitting namespace and principal across navigation. Preserve focus, scroll, drafts and tab-only data when suspending for training.

## Workflow decisions

### Workbench, configuration and catalogue

Use one editor session per active edit with kind, stable ID, base version, values, dirty state and issues. Opening or selecting a stage initializes it explicitly. Inline, full-page and guided routes share the same commands. Keep unapplied edits separate from the pipeline draft and saved revision. Reconcile concurrent SQL-tab edits against the inline base, apply a valid replacement only after review, and scope Undo to the correct revision.

Split editor behaviours by reader, binding, connection, schema, mapping, transform, validation, join, query, source stage, output, pipeline and limits. Share field operations and typed conversions. Use the existing runtime for sample comparisons, sequential transformation effects, cardinality and join diagnostics. Compute those facts on relevant edit or sample selection, then render them. Bulk edits carry selected field IDs and a revision. Recheck which are included and eligible. DOM visibility is never the authority for mutation.

Keep one dependency resolver with two explicit modes. Editing can report unresolved SQL while typing. Execution requires valid typed parameters, declared inputs and available earlier results. Preserve token-aware result renaming, aliases, left and right join inputs and final-result references. Normalize legacy top-level SQL and fixture defaults once when creating a draft or loading a saved version. Never borrow SQL from another open design.

### Runtime, previews and jobs

Replace `createEvaluator(state, ...)` internally with an operation-specific design, explicit mode, pinned resolvers, settings, input provider, parser and clock. Keep a compatibility adapter while callers migrate. Each operation owns its caches, cycle detection, deadline, generated and input counts, rejection budget and diagnostics. Move fixture-specific seeding and sample cache lookup out of the generic evaluator. Keep symbol-keyed lineage and own-property row access throughout evaluation. JSON cloning a row loses metadata.

| Operation | Inputs and side effects | Qualification |
| --- | --- | --- |
| Opening sample | Prepared on open, can fail without breaking startup, no run entry | Never qualifies a draft for execution |
| Stage or full preview | Apply per-input caps separately from the result cap. Record coverage and rejected records. Prepare output without a writer | Current successful preview permits preview CSV. Editable execution additionally requires a full preview and final Output. Respect permissions |
| Saved or repeated simulation | Resolve the exact reviewed target. Validate pins, connections and namespace again. Keep replay data in memory and persist only summaries | Operators use a saved design. Repeat requires the original target. No external destination is written |
| Node execution | Validate a complete runnable plan, read explicit host inputs, enforce budgets, prepare the full result and invoke an optional writer once after success | Ignore preview truncation. Require a writer for JDBC. The CLI creates new files only |

Invalidate eligibility on relevant edits, sample replacement, scope changes and dirty inline work. Retain earlier diagnostics as earlier. Save may advance a version without changing the evaluated design. Preserve that case. Keep the simulated selection profile clearly labelled. It cannot establish which Java engine would be selected.

Cancel a local preview once, release its timer and reject late completions. Keep queued, loading, publishing and completed job transitions separate. On restart, reconcile unfinished jobs across namespaces without retrying them. Show an unknown destination outcome for interrupted publication. Retain the current 40-entry history limit per namespace. Stopping releases listeners, timers, subscriptions, file reads and object URLs.

### Bundles and visualizer

Keep structural validation separate from runnable-plan checks so incomplete designs can still be inspected where supported. Decode to an owned copy, validate resource kinds, IDs, versions and cycles, index references and prepare an inspection model. Supply ordered stages, input names or unresolved markers, destination, effective defaults and referenced settings. Both views render this same projection. The renderer never parses JSON, resolves a reference or chooses a default policy.

Use the existing structural reference walker for export and relocation. Separate traversal from rewriting so diagnostics cannot alter an input object. Preserve nested view preparations, multiple revisions of a reader and legacy prototype decoding. On import, validate names and references again after renaming, stage all relocated records, then commit once to the originating namespace. Bundle metadata never authorizes host file or network access. Preserve existing credential checks and the documented review of free text before sharing.

### Tours and lessons

Independent scenarios restart isolated applications with fresh memory stores. Lessons suspend and restore the exact active instance. Keep both behaviours. Drive existing controls, observe public outcomes, validate the lesson CSV and compare downloaded JSON through training services. A scoped download adapter can capture an artifact without changing browser prototypes. Exit, exception and cancellation must dispose of the training session and restore the original page. Do not start training over an active preview or job.

## Enforcement and completion

1. Check module dependencies, registered factory parameters and ambient global usage in automated tests. A presentation module must fail the check if it reaches a runtime, repository, policy, file, timer for business work or browser storage, including through a helper. A headless module must fail for a DOM dependency. Use negative fixtures that demonstrate the checks actually reject violations.
2. Run the application in Node with purpose-built in-memory storage, a controllable scheduler and real runtime functions. Verify outcomes, ordering and cleanup. Run component tests with frozen models and captured intents, including repeated render, keyboard operation, focus and errors.
3. Keep browser workflows and end-to-end bundle round trips as independent evidence. Compare stage counts, values, issue locations, serialized output and publication calls. Check keyboard-only operation and 200% desktop zoom. Keep the current working tree runnable at each migration step.
4. Finish when the [task plan](UI_MODULARISATION_TASKS.md) has evidence for every UI workflow, the old implementation paths are removed and the dependency checks have no transitional exceptions. Java console concerns in the [review](UI_MODULARISATION_REVIEW.md) have separate compatibility work and do not block local UI extraction.
