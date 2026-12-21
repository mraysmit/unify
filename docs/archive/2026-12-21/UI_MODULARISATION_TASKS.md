# Unify UI modularisation tasks

**Offline mockup implementation record · 20 December 2026**

For the Quarkus server, Java API and React Workbench, use the [production modularisation plan](PRODUCTION_MODULARISATION_PLAN.md). The milestones below cover the offline prototype.

[Design and boundaries](UI_MODULARISATION_DESIGN.md) · [Findings and source ranges](UI_MODULARISATION_REVIEW.md)

The first milestone is a standalone viewer that consumes a prepared model and cannot run a pipeline. The final milestone applies that same separation to every desktop workflow. Each task lists its prerequisites, the change to make and evidence required to close it.

## Implementation order

Follow the numbered sequence within each milestone. Finish its verification before starting the next milestone.

| Milestone | Implementation sequence | Exit check |
| --- | --- | --- |
| 1. First presentation-only workflow | M01 characterize behaviour and check dependencies → M02 extract page composition and display primitives → M03 separate inspection from visualizer rendering | Both pages work offline. Rendering needs only a model. The standalone controller has no execution or write capability. |
| 2. Shared application services | M04 command authorization → M05 storage and session state → M06 catalogue and ownership → M07 runtime isolation | Exercise these decisions in Node without a DOM. |
| 3. Workbench workflows | M08 drafts and versions → M09 preview and jobs → M10 files and samples → M11 editors and grids → M12 saves and publication → M13 portable bundles | Direct, guided and keyboard paths use the same commands and preserve stored data and bundle compatibility. |
| 4. Finish migration | M14 tours and lessons → M15 remove legacy paths and run acceptance checks | No dependency exceptions remain. All desktop, CLI and runtime checks pass. |

J01 and J02 are independent Java follow-ups. Keep them outside this UI sequence.

### Strict test-driven development

1. **Characterize** the existing observable behaviour. Run the characterization tests on the unchanged implementation.
2. **Red** — add a focused test for the next missing behaviour or boundary. Run it and confirm the intended failure. Fix a broken test setup before proceeding.
3. **Green** — make the smallest production change that satisfies the test. Rerun the same test and the related regression tests.
4. **Refactor** while green. Remove duplication and rerun the checks. Record the failure and passing evidence before moving on. For a pure move, keep the behaviour tests passing and use a failing dependency or composition test to specify the new boundary.

## Delivery rules

- Keep the Workbench, independent viewer, CLI and test entry points operational between changes. Move one behaviour at a time. Keep a thin adapter for an old entry point while migrating callers and remove the superseded implementation in the same change.
- Start with a characterization test for existing behaviour. For each newly identified failure, demonstrate it with a failing regression test before correcting it. Record intentional behaviour changes separately from mechanical extraction.
- Give each command one implementation. During migration the old page may delegate to new application code. New modules cannot import the legacy page or use its mutable state. Keep a named list of remaining legacy dependencies, reduce it on each migration and end with zero.
- Before marking an item complete, record the changed paths, tests added, results and any outstanding manual checks. Existing browser test references below are starting points in [js/tests.js](../../../ui-mockup/js/tests.js). Keep behavioural assertions when test locations or asset names change.

## Implementation record

The source review and test line references use the pre-extraction snapshot. Find the current tests by name. Paths here are relative to [ui-mockup](../../../ui-mockup/). The 18 application services now share [js/application.js](../../../ui-mockup/js/application.js). The table identifies them by their exported names. All project scripts now live in [js/](../../../ui-mockup/js/). The [Node suite](../../../ui-mockup/js/checks.test.js) groups the checks by topic, including pipeline and CLI tests.

| Task | Red | Green and regression evidence |
| --- | --- | --- |
| M01 | The old npm command skipped contract tests. Negative dependency fixtures initially passed through unchecked, including an undeclared evaluator helper. | `package.json` now uses Node discovery. `Boundaries` checks dependencies and free variables using test-only parsers. All 16 Node tests passed. Edge passed 456 desktop tests including the added public lifecycle case in `js/tests.js`. Existing migration, two-workspace recovery, saved pipeline, sample exclusion and nested pinned-view fixtures remain in the suite. |
| M02 | `Composition` failed on both asset lists, missing factories and unavailable standalone controls. Two Edge layout fixtures still cloned the removed inline style. | `UnifyModules`, `startPage`, `createControls`, `presentation/workbench.css` and `js/html.js` now supply the page and display primitives. Layout fixtures await the real linked styles. All 20 Node and 456 desktop tests passed. Normal offline startup showed 12 rows and responded to Ctrl+S and Escape. |
| M03 | The standalone page exposed `UnifyPipeline.run` and `createEvaluator` and omitted inherited settings. The new inspection tests failed before extraction. Clearing the selection while reading could leave a stale error. | `createBundle`, `inspectBundle`, `createViewer`, `createRenderer` and the viewer setup in `js/bootstrap.js` now separate parsing, selection and rendering. `Inspection` and composition tests verify frozen models and late completions. Final run passed 28 Node and 456 desktop tests (68 logic and 388 workflows). |
| M04 | The original 456 desktop cases passed. Five new failures showed Ctrl+S publishing a reader and view after downgrade, Enter bypassing the role check, stale SQL replacement and delayed automatic import. Headless checks also exposed missing review and role validation. | `commands`, `index.html`, `Commands`, `Composition` and `js/tests.js` now exercise the action inventory, current permissions, field and keyboard routes, and plain review data. Restored the Operator's read-only sample selector after the regression suite caught it. All 34 Node and 462 desktop cases passed (68 logic and 394 workflows). Manual desktop checks below remain open. |
| M05 | Edge exposed stored sample rows in pipeline editor bindings, startup accepting a draft from another namespace and a suspended timer clearing lesson feedback. Node tests found older inactive editor samples and missing nested ownership checks. | `session`, `createPorts`, `startPage` and `index.html` separate storage, context activation, transient editor state and operation lifetimes. `Session`, `Boundaries`, `Composition` and `js/tests.js` cover persistence, cancellation, isolation and wiring. All 43 Node and 465 desktop tests passed (68 logic and 397 workflows). Ordinary offline startup showed 12 rows without loading tests. Native chooser and wider manual checks below remain open. |
| M06 | Missing binding snapshots could resolve to the newest provider. Deletion could use a review that predated an edit. | `createCatalogue` and `createHierarchy` now resolve pins, filter before paging and recheck deletion. See `Catalogue` and the desktop hierarchy cases. |
| M07 | A reader selected execution implicitly. A cancelled operation could continue. The first split lost XML defaults and legacy view stages. The parity test also exposed physical versus logical source ordinals. | `js/runtime.js` and `createEvaluation` separate operation snapshots and modes. `Evaluation` verifies parity of values, columns, lineage, serialized output and issues, independent caps and caches, clock injection and cancellation before publication. |
| M08 | There was no headless SQL selection command. | `createDrafts`, `createActions` and `createWorkspaces` own stage edits, guided drafts and version transitions. `Drafts` covers caret placement and reference renaming. The desktop suite covers conflicts, Save copy, Undo and pending edits. |
| M09 | Inactive jobs survived reload. Delivering a start callback after completion changed a terminal job to Running. | `createJobs` and `createPreviews` separate the preview and simulation lifecycles. `Jobs` covers recovery, publication uncertainty and late callbacks across a scope change. |
| M10 | File reads lacked a testable cancellation boundary. Initial wiring passed a function in place of the file adapter. | `createFiles`, `createSamples` and `startViewer` isolate selections. Candidate samples are validated on a snapshot. `Files` covers encoding, supersession and URL cleanup. Edge covers reload and stale reads. |
| M11 | Grid diagnostics and bulk review depended on table elements. Tree rendering also initialized expansion state. | `createEditors` and `createDiagnostics` prepare editor and grid states. `Diagnostics`, `Render` and `Sections` cover stable field IDs, frozen hierarchy state and repeated rendering of all 33 configuration sections without an evaluator. |
| M12 | Stale publication could only be checked through the UI. | `createPublication` dispatches explicit handlers. It prepares the query and view before committing them together. `Publication` rejects stale changes before preview or publication. Desktop cases cover editor validation, pins and draft-only changes. |
| M13 | Traversal attempted to write a frozen binding. | `createBundle` separates visiting from rewriting. `createBundles` stages imports. `References`, `Pipeline` and the offline round trip below cover graph and execution behaviour. |
| M14 | Global download interception affected other links. A moved selector and the bundled sample label failed during extraction. | `createTraining`, `createDriver`, `createScenarios`, `createLesson` and `createDemo` use per-instance capture and public progress. `Training` covers failure cleanup. The existing download assertion in `js/tests.js` now requires the native anchor method to remain unchanged during capture. |
| M15 | Inline code failed the external-script check. The first composition passed a callback in place of the saved document and broke reload. | `createPage` composes application and presentation factories. The factories in `js/presentation.js` render prepared data. `Boundaries` rejects inline scripts with no legacy exceptions. Both offline pages and the full desktop suite passed. |
| J01 | Captured both implementations’ exact tabs, column order and line breaks before extraction. The destination test failed to compile without the presenter. | `TableTest` checks `TablePresenter.print` and both existing `printTable()` entry points. `MappingConfigurationDemoTest` executes the isolated example in the test source set. |
| J02 | Missing and malformed files were reported to standard error. The checked API tests failed to compile against the old readers. | `JSONReaderTest` and `XMLReaderTest` exercise legacy diagnostics and `readChecked` with real files. `FileReadException` carries the path, format and cause. The original void methods keep the compatibility behaviour. |

**Final automated evidence, 20 December 2026.** All 65 Node tests and 465 desktop Edge cases passed, including 68 logic and 397 UI cases. These totals include the original 9 Node and 455 desktop tests. The full Maven reactor passed with 572 tests passing and one opt-in MySQL integration test skipped in both baseline and final runs. The opt-in property `test.mysql.enabled` was unset.

An isolated offline Edge profile loaded both pages from disk, retained invalid storage until explicit reset and displayed distinct saved and draft SQL. Keyboard checks covered sign-in, context selection, SQL editing, Escape then Tab, a failed preview and Issues, a valid preview, save, focus containment and return, live status, scroll position and expanding a bundle step. Sizes were 1600×1000 and 1366×768, with a separate 200% CSS zoom pass at 1600×1000.

The automated chooser returned an empty selection, retried with `demo-data/holdings.csv` and saved `preview-holdings.json`. The 12 records matched the displayed bytes and the lesson comparison passed. Exit restored the original editor element, SQL and progress snapshot. Computer Use was not approved to control Edge, so native Windows dialog interaction remains unverified.

The CLI ran a real Workbench download with demo inputs. The runtime reported six stages and 12 output rows. Missing input created no output, an existing output was preserved and an imported, reopened and re-exported copy produced identical serialized output.

## 1. Establish the boundary

### M01 · Capture behaviour and enforce dependencies

- [x] **Start here.** Save representative fixture expectations for legacy storage, a current multi-workspace session, incomplete draft, saved pipeline, pinned view and exported bundle. Use synthetic records. Capture sample exclusions, error outcomes, public globals and lifecycle methods.
- [x] Use Node test discovery so the full suite in `js/checks.test.js` runs. Add checks for forbidden dependencies, global lookups, registration cycles and indirect runtime access from presentation. Cover inline scripts and new files. Allow browser globals only in their designated wrappers, DOM code and adapters.
- [x] **Verify** that negative fixtures fail for a renderer using a runtime helper, a storage lookup through an alias and an application handler accessing a DOM node. Headless modules load in Node without browser shims. Preserve the browser test marker, groups and `-Desktop` selection.

### M02 · Extract page composition and display primitives

- [x] **After M01.** Move styles in original cascade order, help, icons, escaping and shared controls out of [index.html](../../../ui-mockup/index.html). Establish ordered classic scripts and instance factories. Keep private state per application. Retain `start`, `boot`, `page`, `help`, options, lifecycle methods and test boot.
- [x] Migrate the asset assertions at 2824–2851 with the split. Check the exact expected local dependencies of **both** pages, missing files, load order, no remote dependencies and loading of tests only on request. Preserve the initial 12 rows and 10 rows after the existing parameter change.
- [x] **Verify** ordinary startup and test startup from disk, two independent stores, stop/start without duplicate handlers, page focus, help and live feedback. Keep the previous layout and accessible labels.

### M03 · Deliver the visualizer first

- [x] **After M02.** Create a headless bundle inspection query and a standalone file controller. Supply a plain model with ordered stages, input names, pins, settings, unresolved inputs and effective defaults. Implement one model-only renderer for the page and the Workbench dialog. Keep `UnifyVisualizer.render(input)` as a compatibility facade.
- [x] Remove file listener registration from the renderer. Wire only the required read capabilities in the viewer. As the runtime splits, remove script dependencies required only for execution.
- [x] **Verify** 6328–6372 plus standalone page tests for malformed files, missing pipelines, two files completing out of order, invalid SQL, hostile text, keyboard expansion and empty settings. Render the same frozen model twice without access to a parser, writer, repository or evaluator. Opening the dialog leaves the stored draft byte-for-byte unchanged.

## 2. Separate commands, state and runtime

### M04 · Unify authorization and event routes

The [command inventory](../../../ui-mockup/js/application.js) lists fixed grants, editor-dependent saves and sections, operations that apply pending stage changes, and confirmations that need a current review. [Workbench event routes](../../../ui-mockup/index.html) use these decisions as follows.

| Route | Decision |
| --- | --- |
| Toolbar, generated controls, palette results, guided setup and row Enter | Dispatch the named action and plain arguments. A palette result uses the same action as its page or resource. |
| Ctrl/Cmd+K, Ctrl/Cmd+Enter and Ctrl/Cmd+S | Open the palette, preview the stage, or use the current editor's submit action or Save version. |
| Input, change, file selection and SQL indentation | Resolve the field to scope, role, filter, selection, import, sample or edit. File completion checks the submitting owner and current permission. |
| Replacement, discard, save, import and execution dialogs | Match the review ID, operation, principal, workspace, namespace and revision before committing. |
| Display only | Focus, Tab containment, Escape, popover placement, scroll and pointer movement stay local. Help, search, sorting, expansion and layout preferences need read access. |

- [x] **After M02.** Inventory all actions including generated buttons, palette entries, shortcuts, row Enter, field changes, guide controls and confirmation callbacks. Classify each as a local display event or a named command. Resolve generic Save and section changes to the operation they perform. Remove the default-to-edit fallback for unknown commands.
- [x] Use one policy for enabled states and execution. Recheck sign-in, role, owner, active preview and pending edits before mutation. Replace modal nodes and callbacks with IDs, expected revisions and plain command arguments.
- [x] **Verify** 6441–6543 and 7087–7158. Exercise the five roles and signed-out state by click, keyboard and direct command. Downgrade a Publisher before saving a provider, confirming an import and publishing a view. Denials leave state and storage unchanged. Partial redraws restore disabled states and reasons.

### M05 · Separate the session, storage and transient data

- [x] **After M04.** Create explicit namespace, workspace-context, editor and operation stores. Separate lookup from creation. Encapsulate legacy migration, active-owner validation, serialization, session-only fallback, explicit reset and unload handling. Capture scoped drafts before switching and validate the destination before changing active IDs.
- [x] Introduce browser and memory storage adapters plus clock, ID and scheduler ports. Define operation identity and cancellation across replacement, scope changes, suspend and stop. Make per-instance cleanup repeatable.
- [x] **Verify** 5110–5383, 5919, 7606–7879 and 8667. Round-trip old and current documents. Reject corrupt ownership without overwriting data. Cover denied reads, quota failure, recovery, explicit reset, signed-out reload and isolated workspaces. Recursively check nested editors, paused setup and parked edits for sample sentinels, rows, file handles and preview artifacts.

### M06 · Extract catalogue and ownership rules

- [x] **After M05.** Centralize pinned provider and definition resolution, catalogue visibility, usage counts, bounded search and paging. Map hydrated bindings to storage records and display summaries separately. Preserve the unavailable-provider explanation.
- [x] Move hierarchy creation, rename, delete, discard and fallback selection to application commands. Revalidate deletion after confirmation and clean affected transient state. Keep filtering controls, tree expansion and list/card rendering in presentation.
- [x] **Verify** 5384–5634, 6623–6769 and 7180–7220. Exercise overwritten and missing pins, a result beyond the current page, case-insensitive duplicates, default namespace protection, pending drafts created during review and cross-organisation rejection.

### M07 · Isolate evaluation from Workbench state

- [x] **After M03 and M05.** Split row/value operations, CSV, configured formats, transformations, SQL and plan traversal behind the current runtime exports. Preserve legacy helpers used by tests. Normalize fixture and legacy defaults once on owned input. Share dependency analysis with explicit editing, inspection and execution outcomes.
- [x] Supply an operation snapshot, mode, pinned resolvers, clock, parser and input source to evaluation. Remove reads of live editor state, implicit mode selection by presence of a reader and stage-array identity checks. Keep all budget and cycle tracking per operation.
- [x] **Verify** [runtime tests](../../../ui-mockup/js/checks.test.js) and 358–2728. Compare identical uncapped fixtures through preview and Node execution, including lineage, columns, values, output and issues. Test deliberately capped inputs and results independently, typed parameter errors, nested views, repeated stages, cancellation between steps, invalid budgets and no partial publication. Run two evaluations against different snapshots without sharing caches.

## 3. Migrate Workbench workflows

### M08 · Move draft changes and versioning behind commands

- [x] **After M06 and M07.** Extract create/open/continue, Apply, discard, park/resume, save, save-copy, stage edits, dependency-aware move/remove, result rename, SQL replacement, Undo and guided setup. Keep one canonical stage SQL value internally and translate legacy fields at the boundary.
- [x] Guard stale versions and pending edits consistently across inline, full-page, keyboard and guided routes. Separate review generation from commit. Pass selection positions for SQL insertion and return the requested caret position.
- [x] **Verify** 5500, 5635–5860, 5949, 6060, 6918–6966 and 10755. Check failed Apply preserves edits, stale saves retain the newer version, Save copy preserves the original, rename leaves literals and aliases intact, and reload at each guide step creates no duplicate resources.

### M09 · Extract previews, simulated execution and history

- [x] **After M08.** Move opening sample, binding inspection, earlier-stage schema, stage/full preview, invalidation, caps, skipped issues and sorted preview export into use cases. Distinguish review of the draft, a saved definition and a repeat target. Revalidate at confirmation.
- [x] Move illustrative engine selection, job scheduling, progress, cancellation, replay, retention and restart recovery out of page code. Associate work with the submitting scope and principal. Keep the memory-only repeat target separate from persisted history.
- [x] **Verify** 5979, 6110–6291, 6865, 6967–7031, 8279 and 8951. Advance a controllable clock through cancellation, late completion, sign-out, namespace switch and restart during publication. Check one terminal entry, no duplicate submissions, abandoned inactive jobs, unknown publication outcome, 40-entry retention and no writer access during previews or simulations.

### M10 · Isolate file handling, CSV and samples

- [x] **After M07.** Implement selected-file and download ports with encoding, size metadata, read cancellation, failures and object URL cleanup. Use selection IDs for CSV, configured samples, import, viewer and lessons. Preserve the existing sample size rules and filename checks.
- [x] Extract CSV parsing options, row selection, mappings, preview validity and sample replacement. Scope caches by workspace, namespace, provider version, connection and parameter values with the existing reader-level fallback rules. Validate a candidate without replacing a good sample until accepted.
- [x] **Verify** 5300, 5844, 9308–9541 and 10444–10522. Test A then B resolving B then A, an old error after success, paste while reading, scope switch, stop and encoding changes. Check rejected rows, invalid preview save, reattachment after reload, unchanged reader definition and exact downloaded bytes.

### M11 · Split configuration editors and grid diagnostics

- [x] **After M08 and M10.** Build per-kind initializers and edit transitions for the editor kinds listed in the [design](UI_MODULARISATION_DESIGN.md#workbench-configuration-and-catalogue). Share them across inline and full-page views. Preserve nested return-to editors, section focus, field order and incomplete input.
- [x] Calculate field suggestions, sample comparisons, sequential rule effects, typed defaults, join counts, collision suggestions and provisional coverage on relevant changes. Pass prepared cell states and issues to the grid. Use field IDs for bulk review and Undo.
- [x] **Verify** repeated rendering of every section performs zero model writes and zero engine calls. Test filtering then bulk change, hidden/excluded fields, failed earlier rule, missing input, duplicate keys, capped joins, reusable query replacement and switching back from a nested connection editor.

### M12 · Separate validation, Apply, save and publication

- [x] **After M09 and M11.** Replace the `saveConfiguration` branch chain with explicit handlers. Distinguish local settings validation from simulated connection test, applying draft values from creating v1, and revising a reader from creating a new CSV provider. Retain namespace settings versus pipeline overrides.
- [x] Stage dependent updates together, including published query and view, schema pins, prior revisions and sample attachment. Check versions, connection identity, current preview and permission at commit.
- [x] **Verify** 2853, 3166, 3731, 5949, 6308 and 11241. Test every kind for success and invalid input. Reject stale changes without a partial catalogue update. Reopen pinned earlier versions and verify draft-only changes stay unpublished.

### M13 · Complete portable import and export

- [x] **After M06, M07 and M10.** Separate read-only graph traversal from rewriting. Centralize packing, legacy decoding, problem collection, conflict review, relocation and staged import. Revalidate the originating scope, current role, graph and names before commit. Preserve automatic import of valid conflict-free files.
- [x] **Verify** 6350–6439, 8137–8151, 8468 and 9261–9308 plus Node round trips. Cover two pins to one reader, nested views, cycles, duplicate names after rename, missing dependencies, embedded credentials, late reads and malformed files. Failures leave every collection unchanged. Re-export the imported copy and compare execution results, with fresh IDs allowed.

## 4. Remove remaining coupling

### M14 · Separate training behaviour from presentation

- [x] **After M09, M10, M12 and M13.** Extract tour definitions, lesson progression, file checks and an isolated control driver. Use a scoped capture port instead of patching browser prototypes. Replace direct reads of the storage document with public progress queries. Keep pointer, rail, focus and keyboard guidance in presentation.
- [x] **Verify** 6544–6622, 7259–7571 and 12314–12429. Preserve all scenario checks, Watch and Follow along, pause, retry, fallback, real download intent and JSON comparison. Test failure and Exit restoration, exact original editor and sample, independent tour restart, active-job refusal and zero surviving lesson effects.

### M15 · Retire legacy paths and prove the boundary

- [x] **After M01–M14.** Remove superseded handlers, inline business code, global service lookups and transitional dependency allowances. Ensure shell, dialogs, results, catalogue, hierarchy, editors, viewer and teaching controls all render from prepared models. Keep compatibility facades thin.
- [x] Run the verification below. Update [UI usage](UI_MOCKUP.md), [bundle instructions](PIPELINE_BUNDLES.md), [handover](HANDOVER.md) and [runner notes](../../../scripts/README.md) with the final asset list, offline entry points and observed evidence. Correct outdated direct-dependency export copy at the former `index.html` line 6728.
- [x] **Close only with evidence** that render and redraw are side-effect free outside the DOM, commands work headlessly, both offline pages load without external assets, and the full browser and Node workflows still pass.

## Verification

Run from the repository root. Install the locked XML and test dependencies after checkout or a lockfile change.

```powershell
npm ci --prefix ui-mockup --ignore-scripts
npm test --prefix ui-mockup
.\scripts\run-ui-mockup-tests.ps1 -Desktop
```

The 20 December starting point is **9 Node tests and 455 desktop browser tests**. Track each migrated assertion even if suite counts change. Record new tests separately. Run focused tests while editing and both full suites before completing each milestone.

- [x] Open both pages from disk outside test mode. Check ordinary startup, invalid-storage recovery and a saved-versus-draft visualizer comparison.
- [x] At desktop and laptop sizes, use only the keyboard to sign in, select a scope, edit SQL, leave with Escape then Tab, preview, review errors, save and inspect a bundle. At 200% CSS zoom check visible focus, reachable Save, modal containment, focus return, announcements and scroll position.
- [ ] Cancel and retry the native Windows file dialog. The automated Edge chooser covered an empty selection and retry.
- [x] Load the packaged holdings CSV, download JSON, inspect the saved file and compare it through the lesson. Check that the original draft and tab data return after Exit.
- [x] Run a Workbench-exported bundle through the CLI with demo inputs. Check six stages through the runtime report, 12 result rows, no writes on failed evaluation and refusal to overwrite an existing output. Import, reopen and export again.

## Separate Java compatibility work

These items follow from the repository review. They are independent of M01–M15.

- [x] **J01 · Console output.** Characterize `ITable.printTable()` and both implementations with the existing `TableTest` callers. Extract shared formatting to a presenter accepting an output destination, preserve the public method through delegation and isolate `MappingConfigurationDemo` as an executable example. Verify output order and existing API compatibility.
- [x] **J02 · Reader errors.** Characterize legacy JSON and XML failure behaviour with real malformed and missing files. Provide a structured error path for hosts, keep any required legacy behaviour in a compatibility adapter and let the caller choose how to display the failure. Verify no successful result is reported for failed reads on the new path. Run the affected Maven tests and integration callers before changing the default.
