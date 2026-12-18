# Unify UX implementation plan

Updated 18 December 2026 · Implementation and evaluation for the [HTML mockup](../ui-mockup/index.html) · Based on the [usability review](UX_REVIEW.md)

## Desktop review · 18 December 2026

This pass followed the Operator workflow for choosing a saved version while a different draft was open, then the maintainer workflow for tracing a failed preview. The checks used the local sample engine and simulated execution in Edge.

**446 of 446 passed** with `.\scripts\run-ui-mockup-tests.ps1 -Desktop` in Edge, comprising 66 logic tests and 380 UI workflows. This pass added seven workflows and excluded one earlier small-screen test. The screenshots below are separate inspections of the rendered prototype.

| Plan item | What went wrong | Verified behaviour |
| --- | --- | --- |
| 1.3 · Saved execution | The Pipelines row could describe draft settings while the action submitted the saved version. An incomplete saved query could inherit SQL from the open design. | With a SQLite draft targeting JSON, the row and [Operator review](ux-review/operator-review-1100x800.png) both identified saved v3, DuckDB, ValidatedExposure and the CSV destination. Submitting kept the draft intact. Missing SQL blocked submission. |
| 1.2 and 1.3 · Draft execution | A preview without an output could enable execution. Review omitted the writer input and sampling limits. | Execution requires a current full preview with output. With limits of 10 per source and 4 for the result, review named the input dataset, showed 10 of 12 holdings and reported the 4-row cap. Ctrl+Enter left the dialog and underlying preview alone. |
| 1.3 · Abandoned runs | Older records could suggest a repeat when the original settings were unavailable and display stage progress they never recorded. | DEMO-1037 shows an unknown destination outcome, unavailable result count and duplicate-write warning. Exact repeat is disabled. Reviewing the current design is a separate action. At 1100×800 the warning and both actions fit in the dialog without scrolling. |
| 1.4 · Stage order | Moving a query before its input could silently break the pipeline. | Moving Calculate exposure before Join instruments opens a [warning naming EnrichedHoldings](ux-review/stage-order-1366x768.png). Keep order cancels the move. Move anyway allows a deliberate edit without rewriting the SQL. Independent stages can still move directly. |
| 1.2 and 2.2 · Recovery | A failed preview could leave an earlier result label or misleading stage progress. | After a successful preview, querying MissingData read 22 source records. [Run detail](ux-review/failed-preview-1600x1000.png) showed three completed stages, Calculate exposure failed, two stages unstarted and no result count. The issue link returned focus to the SQL editor. |

**Decision.** Keep deliberate reordering available behind the warning. Keep the Operator's engine read-only. The next [moderated tasks](UX_REVIEW.md#moderated-evaluation-plan) should check whether Operators can predict which version will run and explain how to investigate an unknown write before retrying. These browser checks do not establish unassisted completion, screen reader or magnifier usability, or live publication behaviour.

## Implementation status · 17 December 2026

**Target platforms.** Design and evaluate Unify for desktops and laptops. Earlier phone captures are historical evidence. Mobile layouts and phone testing are outside the project scope.

The full Edge run of `.\scripts\run-ui-mockup-tests.ps1` passed **440 of 440 tests** on 17 December, comprising 66 logic tests and 374 UI workflows. The follow-up added 13 workflows to the initial 427-test implementation. All four reproduced defects have passing regression cases. The [evaluation results](#follow-up-evaluation) distinguish browser checks from outstanding participant and accessibility tests.

Compare the [original captures](UX_REVIEW.md#workbench-evidence) with the updated Workbench at [1100×800](ux-review/updated-workbench-1100x800.png), [1366×768](ux-review/updated-workbench-1366x768.png) and [1600×1000](ux-review/updated-workbench-1600x1000.png).

| Area | Available in the mockup | Further evaluation |
| --- | --- | --- |
| Preview and execution | Scoped preview status, per-source and result limits, reviewed execution, session-bound repeats and storage recovery | Check whether operators can identify the target and duplicate-write risk without help. |
| Direct editing | Reader handoff, foreground shortcuts, input preview, SQL replacement review, Undo and recoverable stage edits | Observe keyboard-only editing, magnification and error recovery across the full set of editors. |
| Guided setup | Optional six-step path, pinned inputs, an input selector and reload at every step. A first binding creates a draft. Only an explicit save creates v1. | Observe first-time completion, recovery and understanding of what was saved. |
| Join and mapping | Sample match diagnostics, rule traces, filtered field mappings and reviewed bulk nullability | Inspect the less common type combinations and long configurations with maintainers. |
| Scale and handover | Stage picker, consumer names, pipeline change comparison, conflict copy and direct bundle dependency review | Cross-service replay, complete dependency closure and transactional import remain production work. |

The numbered plan below retains the original acceptance criteria. Automated workflows establish behavior in the local prototype. The moderated study is still needed to measure completion, assistance and error rates. See the [mockup guide](UI_MOCKUP.md#guided-setup) for the current paths.

### Follow-up evaluation

All checks below used the local sample engine. The permanent regression cases run in [the Edge suite](../ui-mockup/tests.js). Browser keyboard and accessibility-tree observations were separate checks using a fresh Edge profile.

| Review item | Check and observed outcome |
| --- | --- |
| 1.4 · SQL dependencies | Changed the query to read Instruments, entered incomplete SQL and restored the original. **Reads** reported Instruments, unresolved SQL, then EnrichedHoldings and FxRates. Focus stayed in the editor. |
| 1.5 · Query replacement | Changed the filter from `>=` to `>` and set minimum units to 23. Cancelling a reusable query kept the edit. Applying the replacement and using Undo restored the filter and 23. |
| 2.2 · Recovery | Set a validation minimum that rejected the sample and parked the edit. Starting setup offered a choice. Cancel, reload and Resume recovered the value. Explicit discard allowed a new setup. |
| 3.1 · Equivalent transfers | From separate empty namespaces, both routes registered one reader, created one connection in the binding editor and prepared the same two JSON records, Alpha 8 and Bravo 2. Each had one pipeline, one binding and one preview with no execution. Direct creation saved the template as v1 and the JSON change as v2. Guided creation saved JSON as v1. |
| 3.1 · Interruptions | Paused and reloaded at each of the six steps in one JSON journey. Reader name, dataset name and output filename survived. Only one reader, binding and pipeline v1 resulted. Uploaded samples still require reloading. |
| 3.2 · Other formats | Parsed or inspected the prepared sample, ran a full preview and saved v1. JSON to XML produced 10 rows, XML to CSV 2, recorded JDBC to JSON 12, recorded HTTP JSON to a JDBC append plan 6, and a published view to JSON 12. All destinations stayed unchanged. This covers each format in at least one route. |
| 3.2 · Multiple inputs | Bound the same reader twice under distinct names. Edit input opened the second binding. Selecting the first, pausing and reloading retained that choice through output review. |
| 2.3 and 4.2 · Keyboard | Browser keystrokes moved forward from SQL with Escape then Tab and backward with Shift+Tab. Enter opened a run and Escape returned focus to its row. In a 100-column mapping, Enter moved Code99 to position 99, focus followed the field and Tab reached its other ordering control. Escape returned focus from bulk review to its trigger. |
| 2.3 · Reflow and accessible names | Checked the Workbench at 1600×1000, 1366×768, 1100×800, 390×844, 683×384 and 320×256. On the three narrower sizes, checked mapping, run history and run detail for page overflow. The export label, reader steps and run outcomes now fit. Large data grids still scroll internally. Edge exposed names for the inspected buttons, tabs, links, text fields, number fields, checkboxes and selectors on the sampled screens. |

**Decision.** Keep both routes available. The scripted comparison establishes matching output and different save points. It cannot establish which route people find easier. The [moderated tasks](UX_REVIEW.md#moderated-evaluation-plan) remain open. Record the participant role, route order, first action, time to useful preview, wrong turns, assistance, duplicate resources and predicted versus actual destination outcome for each attempt. Include keyboard and magnification users and an Operator investigating an unknown append. No participant sessions, physical phone, screen reader or actual magnifier trials were performed. Reduced CSS viewports tested reflow. Accessibility conformance and live connector compatibility remain unverified.

## Delivery strategy

Keep the Workbench as the main editor. Make its results and actions trustworthy, simplify the existing route to a first pipeline, then add optional guidance to that same route. Measure whether guidance helps people finish the task. Preserve direct editing for repeat work.

The first release should let someone answer three questions confidently. **What produced these rows? What will my change affect? What will run if I continue?**

| Milestone | Deliverable | Review findings | Depends on |
| --- | --- | --- | --- |
| 1. Reliable previews and actions | Correct sample scope, dependencies, execution targets and recovery | 01–05, 10 | Existing mockup |
| 2. Direct setup and editing | One reader entry point, clear save targets, visible results and recoverable errors | 06–10 | 1 for final integration |
| 3. Optional pipeline setup | A complete CSV-to-JSON journey, then other supported sources and outputs | 06, 07, 09, 10 | 2 and a measured baseline |
| 4. Joins and field mapping | Guided matching, rule feedback and safe bulk changes | 03, 04, 09, 11 | 1 and 2. Can proceed independently of 3 |
| 5. Larger designs and handover | Dependency comparisons, conflict recovery, import review and final evaluation | 02, 07, 08, 11 | 1–4 for final evaluation |

Each numbered item below is a separately reviewable change. Keep the embedded application, existing tests and demo throughout. There is no framework migration or production service implementation in this plan. Treat simulated behaviour as simulated in every screen and test.

## 1. Reliable previews and actions

### 1.1 Protect saved work before changing stored state

* Reproduce the [malformed-storage issue](HANDOVER.md#outstanding-work) with an in-memory test store. Distinguish a missing entry, unavailable storage, malformed JSON and an inconsistent design. Route damaged data to the existing startup recovery screen before any save.
* Exercise opening a previously saved design, including old version references and workspace drafts. Give new state fields explicit defaults and preserve existing user designs. Introduce migrations only where needed.
* **Done when** startup and reload preserve damaged data byte for byte until an explicit reset. Valid old designs reopen, and blocked browser storage still allows session-only work with a warning.

### 1.2 Identify exactly what a preview represents

* In `beginRun`, record the workspace, namespace, pipeline, draft revision, stage or full scope, settings and sample revision for the result. Keep rows and samples in memory. Do not use the saved version alone to determine freshness.
* Centralise invalidation across SQL typing, pending stage edits, applied bindings, parameters, output settings, engine, limits, sample changes, opening a design and switching context. Sorting, expanding a panel or reading help must leave a valid result current.
* Make opening/demo results and stage previews visibly distinct from full previews. Keep an older result available for comparison with **Earlier preview** and **Preview again**. A stale result cannot supply current export or execution counts. Check this in action handlers as well as buttons.
* **Done when** preview → change SQL → export or execute cannot reuse the earlier success. Failed, cancelled and stage-only previews cannot establish a successful full run. Switching contexts cannot expose another workspace's rows.

### 1.3 Separate execution of a saved version from previewing a draft

* Add a review screen with the exact pipeline, version or draft identity, namespace, engine, destination and publication mode. Capture that target when the action starts. Recheck it at submission. Keep execution separate from saving and previewing.
* For Workbench draft execution, require a current successful full preview including output preparation. Give the Operator a separate **Run saved version** path from Pipelines. Validate the selected saved configuration without requiring preview rights. If the mockup lacks reliable counts, show **Unavailable** instead of borrowing counts from another preview.
* Stop the current `repeat-run` behaviour first. Only enable **Repeat original run** when the original pinned configuration and recorded settings can be resolved. For older or illustrative records, explain what is unavailable. Offer **Review current design** separately. Show duplicate risk for committed or unknown outcomes. Never retry automatically.
* **Done when** opening B and inspecting A cannot submit B as a repeat of A. An Operator can review a saved version without a preview or edit grant. Viewer, Editor and Publisher permissions remain consistent with [FR045](FUNCTIONAL_DESIGN.md#fr045-roles-and-permissions). Cover changes made while a review is open.

### 1.4 Correct sampling and dependency displays

* Implement [FR013](FUNCTIONAL_DESIGN.md#fr013-preview-and-validation) in both `sourcePreviewBudget` and the separate CSV path in `bindingTable`. Give each source its own cap and the result a separate cap. Preserve overall input, payload, time and generated-row budgets. Count cached reads once. For legacy designs, initialise both caps from the old preview limit and document the change.
* Report rows read, capped or exhausted per input. Carry uncertainty into every dependent sample. Do not claim a key is unique or absent across the source if evidence is incomplete.
* Resolve dependencies from real bindings, join sides and parsed SQL. Reuse this information for the stage strip, configuration table, move/remove checks and output review. If SQL cannot be parsed, mark dependencies unresolved. Make **Final result** the single selection feeding Output.
* Change the introductory query in [data.js](../ui-mockup/data.js) to consume the preceding instrument join, then join FX rates. Keep a separate branch example. Verify the published view, saved examples and demo still use the intended contracts. Leave existing saved SQL untouched.
* **Done when** a limit of 10 with sufficient overall budget reads 10 holdings, 10 instruments and 6 rates. The uncapped example still keeps 12 holdings with 2 unmatched instruments. Changing a projected field in the preceding Join affects the consuming SQL or produces a precise dependency error. Output review and preview agree on the dataset.

### 1.5 Make replacement explicit and reversible

* Split input preview, field insertion, adding a SQL stage and replacing an existing query. Name the affected stage and show changes to inputs and parameters. Protect reader format switches, loading a reusable configuration and template changes with the same review pattern where they discard work.
* Keep an in-session Undo for affected configuration, including mappings, SQL and parameters. Never persist sample content as part of Undo. Revalidate after restoration.
* **Done when** Cancel changes nothing and Undo restores the whole affected edit. Querying a binding from a non-SQL stage cannot silently overwrite another stage.

**Milestone check** · Demonstrate stale preview, wrong-run prevention, a capped three-source join, a changed dependency and a cancelled replacement. Update the corresponding role, execution and demo tests as behaviour changes.

## 2. Direct setup and editing

### 2.1 Connect the existing screens

* Put one **New reader** chooser in the empty Workbench, Catalogue and Add input flow. Route CSV to its existing editor and the other four formats to the general editor. Keep **Use existing reader or view** and **Import bundle** available according to role.
* Save a reader once, retain its exact version and offer **Use as first input** or **Add to this pipeline**. Carry the selected item into binding setup. Show the dataset name, short alias and resulting SQL reference together. After binding, offer **Create pipeline from this input** where appropriate.
* Preserve the caller, focused control, filters and draft when opening a nested connection editor. Registering a reader, adding a binding and saving a pipeline remain distinct decisions. Label CSV copy behaviour explicitly.
* **Done when** a Publisher can create a CSV reader, bind it and reach a first preview without rediscovering it. An Editor can reuse an existing reader. A blocked user sees the missing prerequisite and a permitted next action.

### 2.2 Clarify save scope and recovery

* Use **Apply to draft**, **Create pipeline v1**, **Save version**, **Create revision** and **Save connection** consistently. Show the workspace, destination namespace and whether others will be affected. Move shared limits out of the stage-only context and retain a link from the inspector.
* Make Ctrl+S act on the foreground editor or explain why it cannot save. Keep Ctrl+Enter local to the Workbench. Name Back destinations and distinguish leaving from discarding. Store unfinished edits separately from the last valid applied configuration.
* Link error summaries to the relevant step, field or rule. Preserve user input, focus and scroll on failure. Allow **Fix now**, **Keep draft and leave** and **Revert changes**. On resume, request missing samples without removing mappings.
* **Done when** a failed Apply can be recovered after a workspace switch or reload, no invalid configuration is executed, and Ctrl+S in a reader never opens the pipeline Save version dialog.

### 2.3 Put feedback beside the work

* Implement the [proposed Workbench layout](UX_REVIEW.md#proposed-desktop-layout). Separate the height of the inspector from the editor/results column. Keep the preview outcome and Issues link visible when results are collapsed. Move **Preview stage** and **Check SQL** to the relevant toolbar. Distinguish static checks from evaluation against samples.
* Shorten repeated header information, retain the namespace, collapse navigation earlier and expose all stages through a selector. Automatically reveal the selected stage. Keep expanded SQL editing and the existing resizable browser.
* Use field-specific accessible names, visible reasons for unavailable actions, keyboard navigation and focus restoration. Remove holdings-specific error text from generic screens. Distinguish **Export table as CSV**, **Download prepared file**, **Export configuration** and **Execute**.
* **Done when** at 1366×768 and 1100×800 the last outcome, Issues and stage preview can be reached without page scrolling. At 1600×1000 the layout uses available space. At high desktop zoom, account controls no longer overlap the title and run outcomes are readable. Verify keyboard-only editing and dismissal of dialogs.

**Milestone check** · Measure the improved direct route before introducing guidance. Capture an empty namespace, reader creation, mapping error, binding, SQL preview, output review and run history. Use equivalent tasks for the guided route.

## 3. Optional pipeline setup

### 3.1 Ship one complete guided journey first

Start with a new CSV reader or an existing compatible reader and prepare JSON output. Offer **Guided setup** in the empty Workbench and on Pipelines. Keep **Direct setup** and **Copy current pipeline** available when applicable. Preserve the existing save-or-discard decision before replacing an open draft.

| Step | Reuse | Outcome |
| --- | --- | --- |
| Choose data | Catalogue search and unified reader chooser | Existing version selected or new reader started |
| Review reader | Contract inspector, CSV source, records and mapping | Explicitly registered reader or confirmed existing version |
| Add input | Binding and nested connection editors | A named, pinned input in the workspace |
| Choose result | Source and Output template, stage editor | Direct transfer by default, optional preparation stages |
| Prepare output | Writer settings and output mapping | JSON sample prepared, create-new mode by default |
| Review and save | Full preview, diagnostics and version dialog | One explicit **Create pipeline v1** or **Return to draft** |

The first binding allows a draft to be assembled. Defer creation of the saved pipeline until the final action. The current new-pipeline save creates v1 immediately, so separate draft construction from version creation and share those operations with direct setup. Preserve the one-open-pipeline rule.

Store only progress and return location alongside the existing workspace and namespace draft. Calculate step completion from the current configuration. Reuse the same editor state, validation, permission checks and previews. Include **Previous**, **Finish later**, **Continue in Workbench** and Edit links from the review. Going back must never repeat a resource save.

**Done when** finishing, leaving and resuming at every step produces at most one intended reader, connection, binding and pipeline version. An explicit resource save survives exit. Samples stay out of storage. An early exit before a binding exists returns to input setup. Changing an upstream choice flags affected steps and preserves unrelated work.

### 3.2 Extend after testing the first journey

Add JSON, XML, JDBC and HTTP JSON readers, published views, additional inputs and CSV, XML and JDBC output. Skip irrelevant steps. A view uses its declared dependencies. Recorded JDBC and HTTP samples must remain clearly labelled. Distinguish endpoint validation from testing. Route imports through the existing bundle workflow.

**Decision point** · Compare guided and direct routes using the evaluation below. If guidance adds steps without reducing errors or improving completion, simplify the handoffs first. Retain quick access to direct editing regardless of the result.

## 4. Joins and field mapping

### 4.1 Add optional help inside the Join stage

Use the existing join configuration and sample engine. Show key names and types, nulls, duplicates and sample records side by side. Translate row-retention choices to INNER, LEFT, RIGHT and FULL. Show which side must be unique and how composite keys combine. Display record counts before and after, provisional results for capped sources and suggested collision names.

**Done when** a maintainer can retain all 12 sample holdings, inspect both missing instruments and explain the relationship. Include duplicate keys, nulls, incompatible types, a composite key and a capped sample in tests. Switching to direct editing preserves the exact same join.

### 4.2 Improve field and rule editing

Freeze field identifiers and headings, filter changed or failing rows, show before/after values and a selected record after each ordered rule. Explain absent, null and empty values. Add type-appropriate constraints, a permitted-values list with optional JSON entry and labelled ordering controls. Introduce bulk edits with review, exceptions and Undo only after single-row editing is reliable.

**Done when** an invalid value links to its field, reordering rules visibly changes the sample where expected, and reversing a bulk change restores individual overrides. Test a 100-column mapping, including keyboard-only operation.

## 5. Larger designs and handover

### 5.1 Make reuse and changes inspectable

Show the selected version, whether configuration is copied or referenced, affected consumers and changes from the previous version. On a stale save, preserve local changes and offer comparison or copy before reopening. Group bundle conflicts and unresolved references in one review. Do not claim a complete dependency export when only direct references are available.

**Done when** a 25-stage design with long names remains navigable, changing a result identifies downstream consumers, a concurrent save loses neither user's work, and a conflicting bundle cannot be partially imported.

### 5.2 Separate prototype delivery from service requirements

| Mockup deliverable | Production follow-through |
| --- | --- |
| Explicit run target, status and unavailable-replay explanation | Reconstruct pinned versions and settings from durable history, resolve runtime values again and enforce authorisation server-side. See FR039 and FR045. |
| Simulated job review and honest cancellation states | Implement job cancellation, progress and uncertain publication outcomes through the service. See FR024, FR042 and FR046. |
| Recoverable local drafts and temporary samples | Enforce revision conflicts, scope, sample isolation and expiry in the service. See FR037 and FR041. |
| Bundle manifest and conflict review | Verify exact transitive dependencies and atomic import. See FR012. |
| Clearly identified sample checks and prepared output | Verify live connector behaviour, engine validation and actual publication independently. See FR013, FR032 and FR040. |

Track these boundaries in [UI_MOCKUP.md](UI_MOCKUP.md) and [HANDOVER.md](HANDOVER.md). Record any proposed change to the functional contract separately from implementation status.

## Verification and release decisions

Use [the existing test workflow](../scripts/README.md#run-ui-mockup-testsps1) from the repository root. The review baseline was 66 logic and 351 UI tests. Add tests for each changed behaviour, updating old expectations deliberately. Keep the embedded demo scenarios and help text aligned with controls and permission changes.

~~~powershell
.\scripts\run-ui-mockup-tests.ps1 logic
.\scripts\run-ui-mockup-tests.ps1 ui -Desktop
.\scripts\run-ui-mockup-tests.ps1 -Desktop
~~~

Run the relevant group while developing and the complete desktop suite before each milestone. Inspect the rendered screens separately. The runner starts at 1600×1000. Passing tests alone cannot verify clipping, focus order or discoverability.

| Checkpoint | Evidence for the next decision |
| --- | --- |
| Before implementation | Preserve the [review captures](UX_REVIEW.md#workbench-evidence) and reproduce the five P0 cases against the current mockup. |
| After milestone 2 | Observe first-time and experienced maintainers using direct setup. Include an Operator investigating an unknown append outcome. Record first clicks, time to useful preview, backtracking, help requests and misunderstandings. |
| After milestone 3.1 | Compare equivalent CSV tasks with and without guidance. Alternate task order. Check completion without help, duplicate resources, ability to resume and whether users can explain what was saved. |
| After milestones 4 and 5 | Repeat the [review tasks](UX_REVIEW.md#moderated-evaluation-plan), including keyboard and magnification users, larger designs and interrupted edits. Compare against the earlier direct path. |

Treat wrong-target execution, silent loss of saved work, cross-workspace sample exposure and a preview mistaken for a committed write as blocking findings. Use observed completion and error patterns to prioritise the next iteration. Record usability observations separately from automated test results.

## Where to start in the code

| Work | Main areas in index.html | Related tests in tests.js |
| --- | --- | --- |
| Stored state and recovery | [Draft capture](../ui-mockup/index.html#L8056), [startup read](../ui-mockup/index.html#L8418), [recovery](../ui-mockup/index.html#L16095) | [Startup recovery](../ui-mockup/tests.js#L11160), [draft restore](../ui-mockup/tests.js#L7079) |
| Preview and execution | [Edit tracking](../ui-mockup/index.html#L9377), [submission](../ui-mockup/index.html#L9563), [preview](../ui-mockup/index.html#L9731) | [Jobs](../ui-mockup/tests.js#L5812), [Operator](../ui-mockup/tests.js#L5988) |
| Sampling and stage inputs | [Limits](../ui-mockup/index.html#L11717), [bindings](../ui-mockup/index.html#L11865), [stages](../ui-mockup/index.html#L12192), [wiring](../ui-mockup/index.html#L13223) | [Limits](../ui-mockup/tests.js#L9819), [pipeline wiring](../ui-mockup/tests.js#L10633) |
| Direct and guided setup | [CSV editor](../ui-mockup/index.html#L11220), [configuration](../ui-mockup/index.html#L12467), [save behaviour](../ui-mockup/index.html#L13772), [actions](../ui-mockup/index.html#L14225) | [First pipeline](../ui-mockup/tests.js#L5563), [failed Apply](../ui-mockup/tests.js#L11068) |
| Workbench, joins and mappings | [Workbench](../ui-mockup/index.html#L8660), [results](../ui-mockup/index.html#L8922), [field and rule grids](../ui-mockup/index.html#L13034) | [Joined rows](../ui-mockup/tests.js#L3382), [rules](../ui-mockup/tests.js#L3884), [shortcuts](../ui-mockup/tests.js#L6519) |

Source links use the reviewed working copy. Use the named functions and test descriptions to locate them after edits shift line numbers.
