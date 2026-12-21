# Unify learning journey and automated demo implementation plan

**18 December 2026 · Modules 1 and 2 implemented · Awaiting walkthrough and usability review**

See the [walkthrough with screenshots and test results](HANDOVER.md#first-pipeline-lessons). The [first CSV and answer key](../../../ui-mockup/demo-data/README.md) are available. Later lesson files, Practice, durable checkpoints and Modules 3–9 remain on the backlog.

Both learning modes use the same 61 actions across the 19 steps below. Follow along accepts the specified example values, offers step assistance and pauses for file selection and download. Its optional JSON comparison checks all 12 objects. The lesson uses a separate playback loop so it can wait indefinitely for input while keeping the existing tour controls independent.

## Outcome and first review

A first-time user should be able to start with an empty training workspace, open a real CSV file from disk, build a two-stage pipeline, inspect a downloaded JSON sample and reopen the saved design. They should be able to explain where the data came from, why the reader and binding are separate, and what saving the pipeline did.

**First delivery for review** — Modules 1 and 2, with both Watch and Follow along working end to end. Stop there for a walkthrough before expanding the curriculum. The decisive test is whether someone can repeat the task without the guide.

### Proposed decisions for the reviewer

| Decision | Recommended starting point |
| --- | --- |
| First experience | Offer **Build your first pipeline** prominently in Run demo. Leave the ordinary Workbench and existing designs unchanged. |
| Interaction | Recommend **Follow along** for learning. Keep **Watch** for presentations and unattended playback. Add **Practice** once the first journey works. |
| Starting state | Provide a signed-in Publisher, an organisation, an empty training namespace and a design workspace. The learner creates every data resource. |
| First output | Download a real local file named `preview-holdings.json` on an explicit user click. Treat execution and publication as simulations throughout. |
| Progress | Continue in one isolated training session. Offer explicit resume from a completed checkpoint and request source files again when needed. |
| Existing demo | Retain the 23 independent scenarios as a product tour and regression suite during migration. Move advanced topics out of the beginner path. |

## 1. Starting point and design constraints

The [independent product tour](UI_MOCKUP.md#independent-product-tour) recreates the app and its in-memory store for every scenario. The guided scenario loads three embedded records. The next scenario opens a six-stage design with twelve holdings. The learner cannot see how one became the other. The tour also blocks interaction outside its panel and captures downloads.

Use the existing editors, preview engine, file input, demo pointer and checks. Keep direct opening of [index.html](../../../ui-mockup/index.html) working without a server or a build step. Separate three uses of these components.

| Experience | Starting point | How it proceeds | What counts as success |
| --- | --- | --- | --- |
| Learn | Empty workspace or a disclosed checkpoint | One continuous course with explanations, user actions and recovery | The learner can produce and explain the expected result. |
| Product tour | A named example with its prerequisites shown | Selected independent feature demonstrations | The viewer sees the feature and its consequence. |
| Regression tests | Controlled in-memory state | Automated assertions, isolated scenarios and full course replay | Correct results, no state leakage and deterministic failures. |

The [functional design](../../FUNCTIONAL_DESIGN.md) remains the reference for configuration, preview, CSV handling, SQL, workspace ownership, run history, samples and permissions. In particular, preserve FR012–014, FR032, FR037, FR039–041 and FR045–046. Record any proposed functional change separately.

## 2. The story and the files

An investment administrator receives daily portfolio holdings. First, deliver those records as JSON. Later, the reporting team requests cleaned values, instrument descriptions and market values in a common currency. Each new requirement explains why the next stage is needed.

### Demonstration data to create

Add `ui-mockup/demo-data/` with synthetic records and a README describing each file, its columns, deliberate defects, expected results and how to obtain a fresh copy. Keep the same identifiers and amounts across formats. Leave the unrelated CSVs at the repository root alone.

| File | Proposed contract and expected result |
| --- | --- |
| `holdings.csv` | 12 data records with Account, ISIN, Quantity, Price and Currency. Include one quoted comma, visible whitespace and a lowercase currency. All rows must convert successfully. |
| `instruments.csv` | 10 unique matching ISINs, one per matched holding. Document the two missing identifiers. INNER yields 10 rows and LEFT yields 12. |
| `fx-rates.csv` | Six unique currency codes covering every normalised holding. Define the reporting currency and the direction of each rate. Include a rate of 1 for the reporting currency. |
| `holdings-invalid.csv` | One non-numeric quantity plus distinct rows with missing ISIN, negative quantity, unsupported currency and missing price. Record the precise source positions. |
| `holdings-validation.csv` | Same defects after fixing the non-numeric quantity. Configure missing values explicitly so the business rules can inspect them. |
| `holdings-corrected.csv` | All 12 records pass conversion and validation. |
| `holdings-next-day.csv` | Same contract with a changed quantity, a different record count and an independently calculated expected total. |
| `instruments-duplicates.csv` | One matching ISIN duplicated. Demonstrate the many-to-one violation and the risk of double counting. |
| `holdings-semicolon.csv`, `holdings-large.csv` | Equivalent semicolon-separated input and a larger sample within the mockup's file and record limits. |
| `instruments.json`, `holdings.xml` | Equivalent examples for later connector lessons. |

- [ ] Define a small answer key in the README before implementing automation. Include field types, one raw and mapped record, unmatched identifiers, rejected rows, expected row counts and independently worked monetary values. Use one row whose local value and converted value differ.
- [ ] Distribute the physical files with the mockup. Offer **Get lesson files** using the packaged examples. Watch uses equivalent bundled contents in [js/data.js](../../../ui-mockup/js/data.js) and identifies them as samples. Avoid a runtime dependency on fetching neighbouring files over `file://`.
- [ ] Verify the disk and bundled examples agree, including quoted fields, headers and record counts. Exercise the same parsing and mapping code for both. Document the comparison in the existing test workflow.

### File handling by mode

| Mode | Input | Output |
| --- | --- | --- |
| Watch | Identify the supplied filename and show its contents. Feed the bundled sample into the normal reader path. Never claim to have opened a local file. | Display the prepared JSON and capture the download in memory. |
| Follow along | Pause at **Choose file**. The learner opens the native chooser and selects the physical CSV. Wait for the actual file read and successful checks. | Let the learner click **Download prepared file**, open the downloaded preview and compare a record with the CSV. |
| Practice | Provide the task and expected contract. Accept an equivalent valid configuration. | Check the resulting records and configuration. Offer hints and a worked solution. |

Cancellation stays at the same step. A wrong file, invalid header, oversized file or read error explains what to correct and preserves the last valid state. Offer **Use sample instead** and show the change of source. Track native file completion separately from sample fallback. A synthetic file event cannot establish that a person used the operating system chooser.

When changing from one named CSV to another, teach the learner to update the binding's file parameter and reload the matching sample. If the current editor blocks that sequence, reproduce it first and resolve it through the binding controls. Preserve the filename, connection and parameter checks.

## 3. First delivery sequence

Each block below is a separate implementation task. Complete and verify A–E in order. Keep changes in the existing mockup, tests, documentation and proposed training data directory.

### A. Establish the baseline and data contract

- [x] Run the documented full suite and record the baseline. Inventory the scenario IDs, the current What’s new selection and demo lifecycle tests. The last recorded run had 66 logic tests and 361 UI workflows.
- [x] Create the first `holdings.csv`, its bundled equivalent and the answer key. Defer the other fixtures until their corresponding modules.
- [ ] Manually perform the entire first lesson through existing controls in an empty namespace. Record any dependency on seeded data, a preselected connection or a hard-coded stage name.

**Exit check** — A manual first pipeline can be built without borrowing resources from the default demonstration design. The input and expected JSON are reproducible.

### B. Isolate training and maintain continuity

- [x] In [index.html](../../../ui-mockup/index.html), reuse `emptyNamespaceData`, `emptySession` and `emptyDesign` to start a dedicated training instance. Verify zero providers, connections, definitions, bindings, stages, runs and saved pipelines.
- [x] Keep one app instance and one training store across consecutive lessons. Retain per-scenario reset for the product tour and existing `UnifyDemo.run` tests. Resolve resources from the learner's selections or created IDs.
- [x] Preserve the original app's context, unsaved edits and tab-only samples. Investigate the current stop/restart path first. Keep a suspended session or a memory-only restore mechanism if restarting would discard samples. Retain the active-job guard.
- [x] Exercise completion, Stop, cancellation and unexpected failures. Release listeners, timers, temporary download handling and overlays. Return to the original work without publishing training resources or replacing user drafts.

**Exit check** — A connection created in lesson 2.1 remains selectable in 2.9. Exiting midway restores the original workspace, draft and sample. Starting again from scratch creates no duplicates.

### C. Build the teaching controls and file handoff

- [ ] Describe each step with an ID, prerequisite, visible control, explanation, expected action, success condition, corrective hint and recovery point. Share the same success check between Watch and Follow along.
- [ ] Adapt the existing `find`, `point`, `click`, `type`, `choose`, `say` and `check` helpers. Locate controls by stable action and resource identity. Reacquire controls after rendering. Advance on observable results instead of fixed delays.
- [ ] In Follow along, allow the relevant controls, keyboard focus and native dialogs through the current demo shield. Suspend timeouts while waiting for the learner. Keep Stop and Help accessible. Detect a correct action even if the learner takes another valid route.
- [x] Provide **Previous**, **Next**, **Show me**, **Hint** and **Exit**. Previous revisits the explanation without repeating saves. Show me performs only the pending safe action. Require the learner to select a local file and initiate a real download.
- [x] Keep the active control visible. Move the panel away from it, announce progress and errors, support keyboard navigation and respect reduced motion. Keep detailed check logs available separately from narration.

**Exit check** — A learner can pause, cancel file selection, retry, go back and resume. Repeated clicks do not create additional resources or advance twice.

### D. Implement the opening lessons through real controls

Use Guided setup first. Explain the direct route as a short alternative after the learner finishes. The following names serve as consistent examples, not required answers in Practice.

| Step | Action and teaching point | Observable result |
| --- | --- | --- |
| 1.1 | Show the assignment, the example holdings and one target JSON object. | The learner knows what to produce and how to verify it. |
| 1.2 | Open the empty training workspace and inspect Catalogue, Connections and Pipelines. | No prebuilt resources or preview rows appear. |
| 1.3 | Introduce connection, reader, binding, pipeline and output in plain language. | The learner can distinguish how data is located, interpreted and used. |
| 1.4 | Locate the physical lesson files and inspect the first CSV records. | The learner identifies a header, a quoted comma and a numeric field. |
| 2.1 | Create and save a file connection named **Position files**. Explain the configured location and local browser sample selection. | One connection exists. Saving it grants no automatic access to disk. |
| 2.2 | Start Guided setup and choose **New reader → CSV**. | The CSV editor opens with no imported records. |
| 2.3 | Choose `holdings.csv` from disk in Follow along. | The filename and selected contents appear after `csvLoadFile` completes. |
| 2.4 | Inspect UTF-8, comma delimiter, double quotes and header handling. Explain why the quoted comma must stay inside one value. | The example record parses into five fields. |
| 2.5 | Select the header and data range. | Twelve data records remain. The header is excluded. |
| 2.6 | Map Account to portfolio, ISIN to isin, Quantity to units, Price to price and Currency to currency. Use STRING, INT32 and DOUBLE as appropriate. | Identifiers stay textual. Quantity and price become numbers. |
| 2.7 | Preview the mapped records. Compare the selected record with the raw row. | Twelve rows pass. The example values match the answer key. |
| 2.8 | Register **Files.Holdings** and inspect the saved version. | Exactly one reader exists at v1. No pipeline has been saved. |
| 2.9 | Choose **Use as first input**. Explain the single open draft and where the pipeline name will be saved. | The binding editor refers to the new reader. |
| 2.10 | Choose **Position files**, file `holdings.csv`, dataset **Holdings** and alias **h**. Add the binding. | A Source and Output draft appears. Try Finish later and Resume once. |
| 2.11 | Choose the direct input result, JSON, `holdings.json` and create-new mode. Apply to the draft. | The review names the correct input, output and mode. |
| 2.12 | Preview the entire pipeline and inspect the prepared output. | Twelve JSON objects appear. There is no destination write. |
| 2.13 | Download and open `preview-holdings.json` in Follow along. Compare one object and the total count. | The actual downloaded sample matches the preview, including numeric types. |
| 2.14 | Save **Daily holdings** as v1. Explain what the version includes. | One pipeline exists with one pinned input and two stages. |
| 2.15 | Reopen the saved design from Pipelines. Demonstrate when a file must be supplied again. | The same configuration reproduces the twelve rows. |

**Example teaching card** — “The Account value contains a comma inside quotes. Choose comma as the delimiter and double quote as the quote character. Read the CSV and check that the account stays in one column. If the row splits into six fields, inspect the quote setting.”

### E. Verify and present the first milestone

- [x] Demonstrate Watch from a blank start, including a pause and resume. Show the two-stage design and captured JSON.
- [ ] Perform a real Follow along run from disk. Cancel the picker once, select an incorrect file once, recover, download the preview and open it independently.
- [ ] Have a first-time user attempt the same task without the teaching overlay. Record completion, requests for help, incorrect actions and confusion about saving versus publication. Do not infer usability from automated checks.
- [x] Present the walkthrough, test results, screenshots, known issues and proposed refinements for review. Resolve blockers before extending the course.

## 4. Subsequent implementation backlog

Continue the same pipeline through Modules 3–7. Preserve the last successful version before deliberate failures. Make Modules 8 and 9 optional and disclose all starting resources.

| Order | Work to implement | Completion evidence |
| --- | --- | --- |
| F · Module 3 | Add a Transform stage. Trim account whitespace, uppercase currency codes, demonstrate conversion and reorder two rules whose order changes a sample value. Reconnect Output to the transformed result. Save v2. | Show the raw and transformed values side by side, verify the final JSON reflects the edits and retain all 12 rows. |
| G · Module 4 | Load invalid holdings. Diagnose conversion first, then use the parseable validation sample. Add required ISIN, minimum units, allowed currencies and required price rules. Compare fail and skip where supported. Park an edit, resume, correct it and load the corrected data. | Explain each rejected row. CSV mapping errors still block reader registration. The corrected preview returns 12 valid rows. |
| H · Module 5 | Open `instruments.csv`, create the second reader and binding, join on ISIN, inspect collision names and compare INNER with LEFT. Use the duplicate fixture to test many-to-one uniqueness. Restore valid data. | Identify both unmatched holdings, explain the 10 versus 12 row difference and demonstrate the duplicate-key failure. |
| I · Module 6 | Start with `SELECT * FROM EnrichedHoldings`. Progress to named columns, `units * price`, a literal threshold and then a typed parameter. Add `fx-rates.csv` and calculate reporting-currency value. Include a query error and reversible replacement. | Verify a worked conversion, the effect of the parameter and the dependency on the preceding Join. Keep the two unmatched holdings visible when no filter excludes them. |
| J · Module 7 | Compare stage and full previews, caps, stale results and engine selection. Review version, target and mode. Switch to an authorised training role for simulated execution. Inspect history, repeat a pinned run, then use the next-day file. | A stale preview cannot authorise execution. The repeat targets the original configuration. The next-day count and total change without rebuilding the pipeline. |
| K · Learning Centre and Practice | Add grouped lessons, progress, resume, restart, prerequisites, sample files and mode selection. Add independent tasks for semicolon parsing, mapping, validation, joins, filtering, output and versioning. | Assess configuration and results rather than click order. Show each unmet requirement, a hint, a solution and retry. Estimate duration only after timing actual runs. |
| L · Module 8 | Offer JSON, XML, recorded HTTP and JDBC samples, JDBC output preparation, reusable definitions, published views, composite keys, wide mappings and more complex SQL. | Each lesson declares its starting configuration and expected output. Clearly label recorded samples and simulated writes. |
| M · Module 9 | Teach organisations, namespaces, roles, workspace conflicts, comparison, safe copies, bundle export and import review. | Two edits survive a conflict. An incomplete bundle imports nothing. Training changes stay isolated. |

### Checkpoints and jumping ahead

| Checkpoint | Resource state |
| --- | --- |
| CP0 | Empty training workspace |
| CP1 | File connection saved |
| CP2 | Holdings reader registered |
| CP3 | Working two-stage CSV-to-JSON pipeline v1 |
| CP4 | Cleaned and validated holdings |
| CP5 | Instrument enrichment with two known unmatched rows |
| CP6 | Complete multi-source reporting pipeline |

- [ ] Capture checkpoints from successful UI-driven lessons. Test that replay from CP0 and entry from each checkpoint produce equivalent configurations and results. Ignore generated IDs and timestamps when comparing.
- [ ] Before jumping ahead, list what already exists, why it exists and which files are needed. Offer **Inspect starting configuration**, **Start this lesson** and **Build from scratch**.
- [ ] Keep progress separate from normal app storage. Store checkpoint ID, lesson position, course version and completion metadata only. Restore packaged training examples or request the learner's files again. Explain any loss of unsaved custom work before restart.
- [ ] If a prerequisite changes, mark dependent lessons for rechecking. Never silently reset a learner's valid work or substitute a different sample.

## 5. Verification and release checklist

Use the [existing PowerShell runner](../../../scripts/README.md#run-ui-mockup-testsps1) from the repository root. Extend [js/tests.js](../../../ui-mockup/js/tests.js) and reuse the existing demo helpers. Run the relevant group during development and the entire suite at each delivery milestone.

~~~powershell
.\scripts\run-ui-mockup-tests.ps1 logic
.\scripts\run-ui-mockup-tests.ps1 ui
.\scripts\run-ui-mockup-tests.ps1
~~~

| Check | Evidence required |
| --- | --- |
| Regression | Existing tour, normal Workbench, permissions, draft recovery, pause, resume, Stop and active-job guard still work. Record new totals and failures. |
| Course continuity | Run the first journey and later the entire course in order without a reset. Verify each checkpoint and the absence of duplicate readers, bindings and versions. |
| Real files | Record the manual chooser and download checks separately from automated FileReader tests. Include cancellation, wrong file, changed filename, malformed content and a reload requiring reattachment. |
| Isolation | Compare the original app before and after completion, Stop and injected failure. Check the active workspace, draft, original sample, history and stored data. Verify uploaded content never enters training progress or check logs. |
| Accessibility | Check keyboard-only operation, focus restoration, reduced motion, high zoom and overlay placement at 1600×1000, 1366×768, 1100×800 and 390×844. Verify that the panel does not cover the active control or its error. |
| Handover | Update [UI_MOCKUP.md](UI_MOCKUP.md), [HANDOVER.md](HANDOVER.md) and the lesson file README. Include sample results, screenshots and any outstanding user observations. |

**Release blockers** include a hidden prerequisite in the first journey, a sample passed off as a disk read, loss of original work, an incorrect execution target, a blocked exit or a lesson that reports success with the wrong output.

## Next review

Use the [manual review checklist](HANDOVER.md#first-pipeline-lessons) for the real filesystem round trip and first-time-user observation. The automated tests exercise the ordinary controls with a synthetic file input and capture the download. They cannot demonstrate that a person opened the operating system chooser. Review these findings before starting Module 3.
