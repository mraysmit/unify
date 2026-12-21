# Unify UI mockup handover — 20 December 2026

The [UX implementation plan](UX_IMPLEMENTATION_PLAN.md) tracks the current local changes. The coverage figures below describe the earlier baseline at `77d5095`. They have not been remeasured for these edits.

**20 December update.** The [Workbench](../../../ui-mockup/index.html), [standalone visualizer](../../../ui-mockup/visualizer.html) and Node.js runner now share [the runtime](../../../ui-mockup/js/runtime.js). Keep the [JavaScript folder](../../../ui-mockup/js/) with both pages. See [Portable pipeline configurations](PIPELINE_BUNDLES.md) for the JSON bundle, command line, host adapters and tests. Sample data lives in [js/data.js](../../../ui-mockup/js/data.js) and browser tests in [js/tests.js](../../../ui-mockup/js/tests.js).

**UI modularisation.** The [source review](UI_MODULARISATION_REVIEW.md) maps the pre-extraction code to the [presentation-only UI design](UI_MODULARISATION_DESIGN.md) and [implementation tasks](UI_MODULARISATION_TASKS.md). Both pages now use the same inspection model and renderer. Keep all [offline asset folders](UI_MOCKUP.md) together. The [implementation record](UI_MODULARISATION_TASKS.md#implementation-record) records the completed implementation and verification. The remaining manual check is cancellation and retry in the native Windows file dialog.

The Workbench now checks the current role and operation through [the command policy](../../../ui-mockup/js/application.js). Session storage in the same file validates ownership and keeps editor samples out of saved drafts. The [browser adapters](../../../ui-mockup/js/bootstrap.js) supply storage, clocks, IDs and timers. The guided lessons use the same in-memory storage adapter as the scenario runner.

### Verification and compatibility

Open [the Workbench](../../../ui-mockup/index.html) or [the read-only visualizer](../../../ui-mockup/visualizer.html) directly from disk with the [offline files](UI_MOCKUP.md#offline-files). Page composition lives in [bootstrap](../../../ui-mockup/js/bootstrap.js). The [browser file adapter](../../../ui-mockup/js/browser.js) owns file handles and downloads. [Application commands](../../../ui-mockup/js/application.js) prepare results and [presentation modules](../../../ui-mockup/js/presentation.js) display them.

On 20 December all 65 Node tests and 465 desktop Edge tests passed. An exported pipeline ran through six stages and returned 12 rows. The reopened and re-exported copy produced identical output. Keyboard checks included a 200% CSS zoom run. See the [implementation record](UI_MODULARISATION_TASKS.md#implementation-record) for details.

The Maven reactor passed with 572 tests passing and one optional MySQL test skipped. Java callers can send tabular output to a chosen stream through `TablePresenter.print(table, destination)`. Existing `ITable.printTable()` callers retain console output. The [mapping example](../../../unify-io-common/src/test/java/dev/mars/jtable/io/common/examples/MappingConfigurationDemo.java) runs from the test classpath and uses a temporary file.

Hosts can call `JSONReader.readChecked(dataSource, path, root)` or `XMLReader.readChecked(dataSource, path, root, row)` and catch `FileReadException`. The exception exposes `format()`, `path()` and the underlying cause. Checked XML reads expect scalar child fields and reject document type declarations. Legacy void methods keep their original diagnostic behaviour.

## First pipeline lessons

The [learning plan](DEMO_LEARNING_PLAN.md) stops for review after Modules 1 and 2. Open [index.html](../../../ui-mockup/index.html) locally and choose **Run demo → Build your first pipeline → Follow along**. [Instructions](UI_MOCKUP.md#build-your-first-pipeline) and the [answer key](../../../ui-mockup/demo-data/README.md) cover the file handoff.

| Walkthrough | What to check |
| --- | --- |
| [Start empty](../../images/learning/start.png) | The learner is a simulated Publisher. The Training namespace has no saved resources, draft stages or prior runs. |
| [Open holdings.csv](../../images/learning/file-step.png) | This Watch capture shows where the local chooser lives. Watch uses the bundled copy. Follow along waits for a selection or an explicit sample fallback. |
| [Compare the prepared JSON](../../images/learning/json.png) | The quoted account stays together, units and price are numeric, and the output has 12 objects. |
| [Reopen Daily holdings v1](../../images/learning/reopened.png) | The design has one pinned input, Source and Output stages, a JSON create-new destination and a second successful preview. |

**Implementation.** Both modes use the same 19 topics and 61 actions. The lesson runs one instance of the regular editors with a memory store. The original instance, DOM and tab-only data are suspended until Exit or a failed check restores them. No checkpoint survives Exit. The 23 independent scenarios and 11-scenario What’s new selection still use the original tour runner and its separate reset behaviour.

**Automated evidence.** The documented Edge runner passed 431 tests, up from the 427-test baseline. The four new workflows cover Watch, assisted Follow along, interaction without autoplay and sample fallback with interrupted playback and failure recovery. They include file cancellation and retry, filename, header, size and content errors, comparison of the captured download with the serialized preview, rejecting changed JSON, and restoration of the original draft and CSV text. The existing running-job test also covers training. The browser tests use synthetic files and intercepted download blobs.

The final run of `.\scripts\run-ui-mockup-tests.ps1` passed 66 logic tests and 365 UI workflows. At 1600 × 1000, 1366 × 768, 1100 × 800 and 390 × 844, the layout test checked that the CSV input was in view, clear of the teaching panel and that Exit was visible. This covers the file step only.

When changing the example, compare the physical CSV with `UnifyData.lessonCSV` before running the [existing suite](../../../scripts/README.md#run-ui-mockup-testsps1). For this delivery the two matched after normalising line endings. The page intentionally avoids fetching sibling files over `file://`.

**Review still needed.** Neither Chrome nor Edge exposed its window to Windows accessibility automation in this session. The native chooser and independent inspection of a file saved on disk remain unverified. On a desktop, cancel once, try a different file, select the packaged CSV, download and open the JSON, then select it in **Check downloaded JSON**. Repeat with keyboard only and at high zoom. Have a first-time user try the same task without assistance. Record where they hesitate and whether they can explain the difference between saving and publishing. Revisit the pace and wording before starting Module 3.

## December 17 UX changes

The previous Edge run passed **440 of 440 tests**, including 66 logic tests and 374 UI workflows. The [implementation status](UX_IMPLEMENTATION_PLAN.md#implementation-status--17-december-2026) links the desktop captures. The [follow-up evaluation](UX_IMPLEMENTATION_PLAN.md#follow-up-evaluation) records the equivalent CSV transfers, guided format checks, reloads and keyboard behaviour.

The Workbench updates SQL dependencies while typing and reviews reusable query replacement with Undo. Starting guided setup protects parked stage edits. With several bindings, **Edit input** uses the selected dataset. Escape then Tab exits the SQL editor. On narrow screens run history shows the status and destination for each run without horizontal scrolling.

The Workbench now distinguishes opening samples, stage previews and full previews. Edits invalidate the result for execution and export. Sampling limits apply independently to each input and to the result. The demo SQL reads the preceding visual join. The guided route shares the reader, binding and output editors with direct setup. See [the walk-through](UI_MOCKUP.md#guided-setup).

The browser simulates job execution. Original execution targets live only in the current browser session. Production still needs durable version resolution, server-side permission checks, sample isolation and expiry, cancellation and handling of uncertain writes. Bundle export now follows nested references. Transactional service import remains separate work.

Unify targets desktops and laptops. The [moderated study](UX_REVIEW.md#moderated-evaluation-plan) and desktop trials with screen readers and magnification remain open. Automated browser checks cannot establish unassisted completion or accessibility conformance.

## Work completed at the December 14 baseline

The automated demo now passes, the test suite grew from about 130 tests to 417, and about 750 lines of unreachable code were removed. Every bug fix has a test that was confirmed to fail before the fix.

| Area | Change |
| --- | --- |
| Demo | Inspect on a connection opens its config page, not a dialog. The demo's lookups now pick the first visible match. A Stage settings helper lets it run at narrow widths. |
| Editor | The Stage settings button is back in the stage editor's toolbar; at narrow widths there was no other way to reach stage settings. |
| Saving | Configure pipeline records the version it started from, so a stale save is detected. A rename in Configure pipeline carries through. A failed inline Apply stays unsaved. |
| Status badge | The draft or saved badge updates in place as soon as something changes. |
| Storage | When browser storage fails, the app warns once and the footer reads "Saved for this session". |
| SQL engine | `NOT` binds at the right precedence. Aggregates in `WHERE` are rejected before any rows are filtered. `WHERE` is validated before it runs. A bare `*` outside `SELECT *` or `COUNT(*)` is rejected. |
| Config | Required and default checks treat empty values consistently. Permitted values are converted before the default is checked. XML output rejects control characters. |
| Providers | A missing provider shows an "Unavailable provider" notice instead of failing. Cached samples skip blank parameter rows. |
| CSV | Skipped records are reported. |
| Run history | The person who started a run is recorded at the start. Versions are listed newest first. |
| Permissions | Keyboard shortcuts do nothing when signed out. Permission state is re-applied after every partial redraw. |
| Start-up | A failed start shows an error page (`window.UnifyApp.boot`). The browser panel's width is kept within limits and saved. |
| Dead code | Removed: catalogue handlers that an earlier handler always intercepted, the expand-SQL dialog, the old visual designer, and other unreachable helpers. |

## Tests and coverage

The baseline had 417 passing tests, including 66 logic and 351 UI workflows. The following coverage report applies to that baseline.

| Script | Whole suite | UI tests only | UI tests without the demo test |
| --- | --- | --- | --- |
| App | 100% | 100% | 100% |
| Demo | 100% | 100% | 46.8% |
| SQL engine | 100% | 67.9% | 67.9% |
| Config | 100% | 74.5% | 74.5% |
| CSV | 100% | 71.6% | 71.6% |
| Core | 100% | 17.1% | 17.1% |

The one line never run is the page's own start-up call, `else window.UnifyApp.page = boot();`. It runs only when the page opens without `?tests`, and `boot()` itself is tested. The libraries score lower in the UI-only runs because the logic tests cover the rest of them directly.

Coverage shows what ran, not what the assertions would catch. A mutation check (break small parts of the code on purpose, count how many the suite catches) would measure that. It has not been run.

### Running the tests

- In a browser: open `ui-mockup/index.html?tests`, or add `=logic` or `=ui` to run one group.
- Headless: [scripts/run-ui-mockup-tests.ps1](../../../scripts/run-ui-mockup-tests.ps1) runs Edge at 1600×1000. It takes `logic` or `ui`, `-All`, `-Keep`, `-TimeoutSeconds` and `-Browser`. It exits 0 when all tests pass, 1 when any fail, and 2 when no result comes back.
- The demo was also checked at 1100 px wide, where it passed 417 of 417. The runner has no option for that width.

The coverage figures came from V8 coverage driven through headless Edge. Those scripts were temporary and are not in the repository.

## Documentation review

The two design documents mostly match what is built, but their status sections are out of date. Everything written for outside readers is badly out of date, and `NOTICE` belongs to another project. That review predates the December modularisation updates.

| Document | Verdict | Main problems |
| --- | --- | --- |
| `NOTICE` | Wrong | It is the notice file of another project (PeeGeeQ), listing components Unify doesn't use. |
| `README.md` | Badly out of date | It describes 5 modules; there are 10. Two of its four code examples fail: `CSVUtils` doesn't exist and the `Column` constructor doesn't match. It says Java 23; the build targets 17. It claims XPath, JSON schema, REST and MongoDB support that doesn't exist. |
| `NOTICE.md`, `OPEN_SOURCE_USAGE.md` | Partly accurate | Missing: MySQL Connector/J 8.2.0 (GPLv2 with the Universal FOSS Exception, compile scope in `unify-integration`), DuckDB 1.5.6.0 (MIT) and the PostgreSQL driver 42.7.1 (BSD-2). They list WireMock and MockWebServer, which nothing uses. |
| `docs/tasks.md` | Stale | At least 15 open tasks are done or no longer apply. Part of a chat transcript is pasted in. |
| `docs/Are_there_any_performance_considerations.md` | Obsolete | It is an April 2025 note that names removed classes. |
| `docs/FUNCTIONAL_DESIGN.md` | Mostly aligned | Its "current gaps" section (lines 898–902) predates the new modules and links a deleted file. The code contradicts it on the CSV null token default, built-in engine thresholds, `HH:mm` times, table creation, values put into SQL text, implicit defaults, and the date-time type name. |
| `docs/TECHNICAL_DESIGN.md` | Mostly aligned | Its baseline says no engines exist, but both do. The engine selection inputs, Logback at compile scope, `unify-coverage` leaving out two modules, a missing engine registry and the module diagram all differ from the code. |
| `docs/UI_MOCKUP.md` | Mostly aligned | 9 statements no longer match the mockup, and 7 of this session's changes are not described (listed below). |
| `scripts/README.md` | Partly accurate | 6 of the 8 scripts are undocumented, and the usage it gives for the header scripts is wrong. |
| mapping `README.md` in `unify-io-common` | Accurate | — |

The mockup changes `UI_MOCKUP.md` doesn't describe:

- the Stage settings dialog at 1200 px wide or less
- the "No preview yet" state and the start-up error page
- the one-time storage warning and the "Saved for this session" footer
- skipped CSV records reported in Issues
- `NOT` precedence and the rule that `*` is allowed only in `SELECT *` or `COUNT(*)`
- versions listed newest first
- the demo's `run({ scenarios })` hook, and a full demo run now taking about 90 seconds

## Outstanding work

- [x] Protect malformed JSON from automatic overwrite. The mockup now enters recovery before saving and preserves the original bytes until explicit reset.
- [ ] Update `docs/UI_MOCKUP.md` to match the mockup (see [Documentation review](#documentation-review)).
- [ ] Replace `NOTICE` with Unify's own, and add MySQL Connector/J, DuckDB and the PostgreSQL driver to the licence files.
- [ ] Rewrite `README.md`: 10 modules, examples that compile, Java 17, and how to open and test the mockup.
- [ ] Bring the status sections of `docs/tasks.md`, `docs/FUNCTIONAL_DESIGN.md` and `docs/TECHNICAL_DESIGN.md` up to date. Remove the performance note or mark it obsolete.
- [ ] Optional: run a mutation check of the test suite to measure how much its assertions catch.
- [ ] Optional: add coverage scripts to `scripts/`, and give the test runner a narrow-width pass at 1100 px.

### Decisions needed from the owner

- What goes in `NOTICE`.
- MySQL: Connector/J is GPLv2 with an exception and is a compile dependency, yet the design treats MySQL as unsupported. Should it be kept, moved to an optional dependency, or removed?
- For each contradiction between the code and FUNCTIONAL_DESIGN (null token, engine thresholds, `HH:mm`, table creation, values in SQL text, implicit defaults, date-time type name): change the code or the requirement?
- SQL type errors in the mockup appear only when data reaches them, not when the query is checked. Is that intended?

## Gotchas

- **Click handling order.** Clicks go first to the general handler, then the configuration handler, then the catalogue handler. A catalogue handler for an action an earlier handler already handles never runs; that is how the dead code built up.
- **Line endings.** The working files use LF, while git has `core.autocrlf=true`. Tools that write in Windows text mode turn files into CRLF and make the whole file show as changed.
- **Exact demo messages.** Some tests check the demo's messages word for word, such as "Couldn't find". Changing that wording breaks them.
- **Real storage.** Opening `index.html` without `?tests` uses the browser's real localStorage. The tests pass their own in-memory storage to `window.UnifyApp.start({storage})`.
- **Leftover Edge processes.** Headless Edge runs can be left running if a script stops early. Check for and end leftover `msedge` processes before measuring again.
- **Commits.** The owner manages commits and pushes.
