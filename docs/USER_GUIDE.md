© Mark Andrew Ray-Smith Cityline Ltd 2025

# Unify user guide

**Production Workbench and offline reference · Updated 27 December 2026**

Start with the [production Workbench](../README.md#production-workbench). The Java service runs typed stages on SQLite or DuckDB. See [Connectors and exchange](../README.md#connectors-and-exchange) for source formats, deployment settings, prepared downloads and moving versions between namespaces.

## Find a provider or view

In **Catalogue**, combine **Read**, **Write** or **Views** with the **Connector** list and **Find providers or views**. Choose **JDBC** to include H2, SQLite, Oracle and SQL Server. Choose **All** under Connector to include published views, which have no connector.

Each category shows its total and pages of up to 50 entries. **Next** and **Previous** move just that category. Search checks names and descriptions across all pages and opens matching categories. Clear the search to restore the collapsed groups. Changing a filter or the search starts each category at its first page.

Switching between **Cards** and **List** keeps your current pages. During the same session, returning to a workspace and namespace restores its filters, search, pages and collapsed categories. The Workbench data browser has its own search.

## Build a first pipeline

1. In the empty **Workbench**, choose **New connection**. For a CSV file, name the connection and enter its base directory inside the namespace’s data directory. Save the connection.
2. Choose **New reader**, name the CSV reader and choose **Create reader**. A Publisher or Administrator can register a reader. An Editor can use an existing one.
3. In **Catalogue**, choose **Bind input** on the reader. Select the saved connection for **SourceRows**, enter the file name relative to the base directory and confirm with **Bind input**. Registration alone leaves **New pipeline** disabled.
4. Choose **New pipeline** in the Workbench or Pipelines. Enter the pipeline name and choose **Apply to draft**. The source and output stages are ready to configure. Check the source fields and output query against your file. The initial example expects `id` and `name` columns.
5. Paste sample records in **Sample data**, choose **Preview pipeline** and inspect the output. Choose **Save version** to retain the reader and connection versions with the pipeline.

Use the header to change namespace or design workspace. The page stays open unless an unfinished configuration needs to reopen. During this sign-in, each combination keeps its bound input, tab selections, stage, data browser width, searches and catalogue and connection layouts. Switching clears sample records and preview results. Load a new sample before previewing again.

## Production desktop shortcuts

After signing in, press **Ctrl+K** to search the current namespace. Choose a page to navigate there or a binding or stage to select it in the open draft. Selecting a saved provider, pipeline, view or connection opens its details and keeps your catalogue filters. Choose **More results** to load another page of saved matches.

**Escape** closes search even when the field contains text. It also closes a menu, help popup or dialog. Use the arrow keys to move between tabs. The notice under the header identifies restricted actions and the roles that grant them. **Ctrl+Enter** and **Ctrl+S** require Editor, Publisher or Administrator access. They do nothing while a dialog, help popup or context menu is open.

1. In **Catalogue**, choose **Start pipeline** on a reader and enter a name. In the Workbench, choose **Use typed stages** or adjust the fields of an existing typed pipeline. The plus button in the **Data browser** binds a second reader.
2. Select a source or stage, then **Add stage**. Edit [its fields and rules](../README.md#production-workbench), or open the **SQL** tab to see and edit the statement. For a join, check the inputs, key pairs and suggested result names. **Review rename** shows changes to dependent SQL before you accept. **Check plan** validates the whole recipe without reading data.
3. Choose a connection for each source and for the output, or keep **Deployment default**. **New connection for …** opens a full-page editor and returns with the new connection selected. Your unapplied edits are kept. Then enter the file, table, source query or path to use there. See [named connections](../README.md#connectors-and-exchange) for the settings of each type.
4. In **Sample data**, paste samples, load a file or use the example. **Ctrl+Enter** previews the selected stage. Pending edits are applied first. If they fail a check, they stay in the editor with the reason. **Preview pipeline** runs the final result. A strip shows the current stage while it runs, and **Cancel** stops it. See [Preview results](#preview-results) for what each tab shows.
5. **Ctrl+S** opens **Save version**, with an optional note. Choose **Save this version** or press **Enter** in the note field to confirm. Saving checks the sample again. **Versions** lists saved versions to inspect and compare. A Publisher can publish a saved SQL stage as a view there. Operators run a saved version from **Pipelines** and follow it in **Run history**.
6. Run an isolated [holdings lesson](../README.md#practice-with-holdings) to practise downloading and checking preview files.

### Practise a first pipeline

In **Holdings lesson**, choose **First pipeline course**. This uses a separate five-column CSV. **Watch course** uses a bundled sample. To follow along, choose **Download course CSV** and **Start this lesson**. Create **Position files** with base directory `positions`, register the CSV reader **Holdings** in **Files**, then choose the downloaded file and bind it as `h`. Name the pipeline **Daily holdings** and select **JSON**. Preview and download the result. Reopen it with **Check course JSON** before you save and reopen the practice version.

The course simulates a Publisher workspace. Saving records a practice checkpoint in this tab. It leaves your regular draft, files and history alone. **Pause lesson** and **Stop lesson** keep only the last completed checkpoint. Reattach your CSV when prompted. **Inspect starting configuration** shows what is available. **Build from scratch** resets the course after confirmation. Signing out clears progress.

### Choose source and output settings

For CSV, use **Skip blank records** to ignore empty records. Each header still needs a name. For a database, **First result row** and **Last result row** are inclusive and start at one, excluding the sample header. Leave the last row blank to continue to the end. For JSON output, choose **Compact** or **Indented** under **JSON formatting**. Preview again to inspect your changes.

### Inspect and reuse settings

Editors, Publishers and Administrators can choose **Export bundle**. Viewers and Operators can inspect the saved definition. Import requires Publisher or Administrator access.

**Visualize** shows the current pipeline's fields and stage dependencies. In **Pipelines**, **View bundle** opens a local export up to 2 MiB without uploading it. Check the root and version dependencies before deciding whether to import it.

To copy fields, select the receiving source in the Workbench. To copy stage settings, select a stage with the same kind and inputs. In **Definition library**, choose the saved pipeline and inspect its version. Choose **Reuse fields** or **Reuse settings** for the source you want. The editor checks the plan and retains your names, reader versions and connections. Preview and save the edited pipeline when ready.

### Manage organisation structure

Open **Organisation structure** and choose **Open** on the row for the workspace and namespace you want to use. Check the organisation in the same row. The current selection appears in the header.

Organisation administrators can create an organisation, namespace or workspace. For a new organisation, enter the identity group that will administer it. It starts with a **default** namespace and a **Design** workspace. Access depends on group membership. Namespace administrators can manage their own namespace.

Under **Current selection**, choose **Edit** to change a name or description. If someone else changed the item, choose **Reload details** to replace your edits with the latest version. Review it before saving again.

Choose **Remove** and review the named item before confirming.

- Save or discard outstanding drafts in every namespace before removing a workspace. Saved readers, connections and pipelines remain available in their namespaces. Keep at least one workspace per organisation.
- Remove only empty namespaces. Workspaces using one return to **default**, keeping their existing default layout. You can describe **default**, but its name is fixed and it cannot be removed.
- Removing an empty organisation also removes its namespaces, workspaces and grants. At least one organisation must remain.

### Reuse a published SQL view

1. As a Publisher, open **Pipelines**, choose **View** on the producer and inspect the saved version. Under the SQL stage, enter a new view name or select an existing view. The publish button shows the next version for an existing view. Publishing creates that version even when you use the same saved SQL again.
2. Open the consuming pipeline with matching typed readers and earlier stages. In **Catalogue**, inspect the view, choose **Inspect v1** or another version, then choose **Use view** for that version. When several inputs match, choose the alias to replace before selecting **Use view**. The other inputs stay in place. If the inputs are incompatible, the Workbench keeps the original pipeline.
3. Preview the result and save when ready. To upgrade later, repeat the selection with a newer version. Existing saved versions keep their original pins.

**Pipelines** shows the saved inputs, stage count including the source, output format and engine. **Last run** opens the latest retained preview or execution, which may refer to an earlier version. **Configure** opens the pipeline settings.

### SQL contracts and run values

Under **Stage settings**, change **Stage name** to label a source or stage in the flow. The **Result alias** is the identifier used in SQL. Changing the stage name leaves the alias and SQL alone.

On the **Parameters** tab of a SQL stage, declare a name and type for each `?` in statement order. Give each parameter a unique name within that stage. Set saved values in **Stage settings**. Choose **Use result as expected schema** to check the order, names, types and nullability of columns even if a query returns no rows. **Clear expected schema** returns to inferring fields from the SQL.

Choose **Run saved version** to review defaults or change individual values in **Run parameters**. The label gives the stage or source alias, parameter name and type. Select **Null** to bind SQL null. Choose **Run now** to submit values for this execution. The saved version and exported bundle keep their defaults. Pipelines without parameters run immediately.

Select **Sensitive** when declaring a SQL or JDBC query parameter to clear its default. Enter a fresh value in the masked field each time you preview, save, run or repeat. Sensitive fields require a nonempty value. Use connection settings for passwords and access tokens. With sensitive parameters, use inline sample records. The preview shows the schema and counts and withholds row details and downloads. The saved version keeps only the declaration.

### Inspect and repeat a run

Open **Run history** and filter by pipeline, status or local submission time. **Submitted from** includes the time you enter. **Submitted before** excludes it. Choose **Apply filters** to start at the newest match or **Clear filters** to see all runs.

Open **Inspect run** to check the pipeline version, destination, record counts and join matches. For a completed, failed, cancelled or abandoned execution, an Operator can choose **Repeat original run**. Review the original pipeline version and write mode. If the earlier destination outcome is unknown, check the destination first.

Repeating reads current source data. The parameter fields start with the saved defaults. Enter fresh values and choose **Submit repeat** to create a separate execution. If delivery was uncertain, **Retry submission** reuses the same key. Re-enter the same sensitive values. If the service cannot verify the retry, check history before starting a new run.

### Database and HTTP sources

For [Oracle or Microsoft SQL Server](../README.md#oracle-and-microsoft-sql-server), choose the matching database type, enter the approved JDBC URL and credential reference, and test the connection. Select this connection on each source or output. Use the exact case of the table and field names. You can qualify a table with a schema, for example `Finance.Report`. Outputs append to existing tables.

For a named H2, SQLite, Oracle or SQL Server source, choose **Source query** under **Source type** to filter records at the database. Enter a query such as `SELECT id, name FROM prices WHERE id > ? ORDER BY id`. Choose **Add parameter**, select **INT32** and enter the lower bound. Enter parameters in the same order as the question marks. The pipeline saves ordinary defaults. For a **Sensitive** parameter it saves only the name, type and sensitive flag. Use a sample of the expected results for preview. Only a live run executes the query.

For an HTTP connection, select **Request headers** by name. The server supplies their values from [namespace settings](../README.md#connectors-and-exchange). **Test with GET request** sends the selected headers. Put authentication details in a credential reference.

### Preview results

For multiple inputs, open **Sample data** and expand **Samples by binding**. Paste records, load a file or use an example for each input. For CSV, set the input encoding to match your file. Choices are UTF-8 (default), ISO-8859-1, windows-1252, UTF-16LE and UTF-16BE. Choose the output encoding separately. **Download preview CSV** uses that encoding. If a character cannot be written, choose a compatible encoding and preview again. A file or example must pass the pinned reader's checks before it replaces the previous records. Changing the source connection or its query parameters clears the affected input. The other inputs keep their records.

If the pipeline has sensitive parameters, loading a file or example opens a masked **Preview** prompt. Enter fresh values to check that input against its reader. You can load inputs in any order. Cancelling or choosing an invalid file keeps the previous records. Choose **Preview pipeline** and enter fresh values again to check the combined result.

Supply CSV with a header for database query results, and JSON for HTTP. Preview reads these records without contacting the live endpoint. If a session expires or the service restarts, reload the samples. The saved draft remains available.

In **Configure pipeline**, set **Preview rows per input** to a whole number from 1 to 1,000. The default is 100. Leave **Final preview rows** blank to follow the input limit, or enter a separate limit for the displayed and downloaded result. For example, set eight rows per input and two final rows to inspect just the first two results of a join. A source cap can change matches and totals.

The limits apply to the open editor's stage and pipeline previews. They are separate from the saved definition and full-run budgets. A preview reads sample records only and never writes to a destination. After an edit, the last result stays in view marked **Earlier preview**, and its download is off until you preview again.

| Tab | What it shows |
| --- | --- |
| **Results** | The rows. Sort by column, or select a row to see its values and the source records behind it. A total lists the records that it adds up. The download keeps the original order. |
| **Sample data** | The records that the preview reads. |
| **Schema** | Each field's type, whether it can be empty, and the source field or expression behind it. |
| **Issues** | What needs attention, such as records without a match, a repeated key or a value that fails a rule. Each issue names its stage and source records. **Go to …** opens that stage. |
| **Lineage** | The sources, how many of their records contributed, and how each join matched. |
| **Activity** | Progress and record counts for the latest preview. A cancellation or failure appears here too. |

Record numbers count from 1 and leave out the header. If a source has more records than the preview read, the page says **Source sample capped**. A missing match can then still exist in the full source, and totals can change.

## Offline Workbench reference

The remaining chapters describe the [offline prototype](../ui-mockup/index.html) version 1.4.0 and its [Node.js runner](#run-outside-the-editor). The browser demonstration simulates execution. The prototype is retained for reference only.

**Contents**

- [Offline files](#offline-files) · [JavaScript files](#javascript-files) · [Automated demo](#automated-demo) · [Ownership and design sessions](#ownership-and-design-sessions)
- [Catalogue at scale](#catalogue-at-scale) · [Guided setup](#guided-setup) · [Configuration review](#configuration-review) · [Screens in detail](#screens-in-detail)
- [Processing rules](#processing-rules) · [Preview behavior and boundaries](#preview-behavior-and-boundaries) · [FINBOURNE Luminesce references](#finbourne-luminesce-references) · [Portable pipeline configurations](#portable-pipeline-configurations)
- [Troubleshooting](#troubleshooting) · [Verification](#verification)

The mockup lives in the top-level [ui-mockup/](../ui-mockup/) folder. Open [index.html](../ui-mockup/index.html) directly in a browser. The Workbench and standalone [visualizer](../ui-mockup/visualizer.html) share [the JavaScript files](../ui-mockup/js/).

## Offline files

Keep both HTML pages together with [js/](../ui-mockup/js/), [presentation/workbench.css](../ui-mockup/presentation/workbench.css), [runtime/visualizer.css](../ui-mockup/runtime/visualizer.css) and the [demo-data folder](../ui-mockup/demo-data/). The mockup works offline without a build step, server or database.

The script tags in each HTML file list its required assets in load order. The [composition tests](../ui-mockup/js/checks.test.js) verify these lists and both stylesheets. Both pages start through [bootstrap.js](../ui-mockup/js/bootstrap.js). The script’s `data-page` attribute selects the Workbench or read-only viewer. Both use [runtime.js](../ui-mockup/js/runtime.js). Only the Workbench initializes the evaluator and pipeline runner. Include `package.json` and `package-lock.json` for local development and CLI verification.

See [Portable pipeline configurations](USER_GUIDE.md#portable-pipeline-configurations) for saving, inspecting, editing and running the same file from a separate process.

## JavaScript files

| File | What to look for |
| --- | --- |
| [bootstrap.js](../ui-mockup/js/bootstrap.js) | Page startup and connections between modules |
| [application.js](../ui-mockup/js/application.js) | Commands, session state, editing and preview workflows |
| [presentation.js](../ui-mockup/js/presentation.js) | Forms, dialogs, layout, help and the inspection view |
| [browser.js](../ui-mockup/js/browser.js) | File selection, downloads and guided demo actions |
| [runtime.js](../ui-mockup/js/runtime.js) | Parsers, transformations, SQL evaluation and pipeline execution |
| [html.js](../ui-mockup/js/html.js) | HTML escaping |
| [data.js](../ui-mockup/js/data.js) | Sample data and initial pipeline definitions |
| [run-pipeline.js](../ui-mockup/js/run-pipeline.js) | Command-line options and file handling |
| [tests.js](../ui-mockup/js/tests.js) | Browser logic and desktop workflow tests |
| [checks.test.js](../ui-mockup/js/checks.test.js) | Node, CLI and module boundary tests |

## Automated demo

### Build your first pipeline

Open **Run demo** in the sidebar. The first card starts a continuous lesson in an empty Training namespace. You are signed in as a simulated Publisher. Your original session stays in memory. Wait for any running preview or execution to finish before starting.

1. Choose **Get lesson files** to download [holdings.csv](../ui-mockup/demo-data/holdings.csv), or use that file in the packaged folder. Open it in a text editor and find the quoted account in the first data record.
2. Choose **Follow along**. Click the highlighted controls, enter the suggested values and use **Next** to confirm fields and reading steps. You’ll create **Position files** and use Guided setup to build a CSV reader.
3. At step 2.3 click **Choose file** and select the unchanged `holdings.csv`. Cancelling leaves the lesson at the same step. If the filename or contents are wrong, choose the original again. **Use sample instead** switches to the labelled bundled copy.
4. Map the five columns and check that all 12 rows pass. Save **Files.Holdings**, bind it as **Holdings** with alias **h**, and prepare JSON in create-new mode. Preview the full pipeline.
5. At step 2.13 click **Download prepared JSON**. Open `preview-holdings.json` in a text editor and compare it with the [answer key](../ui-mockup/demo-data/README.md). **Check downloaded JSON** optionally reads your copy and compares every object with the preview locally.
6. Save **Daily holdings** v1, reopen it from Pipelines and repeat the preview. Exit returns to your original session. Training resources are temporary. The mockup never writes to the configured output destination. Files you downloaded remain on your computer.

**Hint** explains the current action. **Show me** performs one safe action. **Play** can handle the intervening actions up to file selection, download or the end. **Take over** returns control to you. **Previous** reviews instructions without repeating changes. Use **Pause** and **Resume** to take a break in this tab. **Exit** ends training and discards its draft. Reloading also ends the lesson.

**Watch** builds the same pipeline from scratch with the bundled CSV. During Watch and assisted playback, the pointer shows a short instruction beside each control, such as “Open Catalogue” or “Check 12 mapped records”. The lesson panel explains why the step matters. Watch captures the prepared JSON in memory. Choose the speed before starting. For a direct launch, append `?learn=follow` or `?learn=watch` to the local page URL. [See the walkthrough and checks](#lesson-walkthrough).

### Lesson walkthrough

| Walkthrough | What to check |
| --- | --- |
| [Start empty](images/learning/start.png) | The learner is a simulated Publisher. The Training namespace has no saved resources, draft stages or prior runs. |
| [Open holdings.csv](images/learning/file-step.png) | This Watch capture shows where the local chooser lives. Watch uses the bundled copy. Follow along waits for a selection or an explicit sample fallback. |
| [Compare the prepared JSON](images/learning/json.png) | The quoted account stays together, units and price are numeric, and the output has 12 objects. |
| [Reopen Daily holdings v1](images/learning/reopened.png) | The design has one pinned input, Source and Output stages, a JSON create-new destination and a second successful preview. |

[Pointer and narration](images/learning/pointer.png) · [Manual follow-up](IMPLEMENTATION_PLAN.md#8-delivery-register)

### Independent product tour

Open **Run demo** at the bottom of the sidebar. Select **What’s new** for an 11-scenario tour of the updated workflows, choose a speed and press **Run**. The tour starts by taking three CSV holdings through to a saved JSON pipeline. For that journey alone, select **None**, tick **Build a CSV-to-JSON pipeline with Guided setup** and press **Run**.

All 23 scenarios are selected when the panel first opens. Choose Slow, Normal or Fast for a walkthrough, or Instant for automated checks.

- A visible pointer moves to each control and clicks, types or chooses.
- The pointer labels each action. The panel shows the current scenario, progress, narration and recent checks. It moves away from controls the demo is using.
- Pause and Stop work at any time, and timeouts don't count paused time.
- **All** and **None** change the selection. You can minimise the panel during playback or close it once playback stops.
- When the run ends, the panel shows how many checks passed.

| Scenario | Shows |
| --- | --- |
| Build a CSV-to-JSON pipeline with Guided setup | Register an example CSV reader, bind the pinned version, pause, resume, preview three rows and save exactly one pipeline v1. |
| Preview a pipeline on sample data | See why editing a parameter marks a preview as earlier and blocks export and execution. Run a full preview to update it. |
| Read capped samples and trace dependencies | Set limits of ten rows per input and five for the result. Use the stage picker and Dependencies to trace the join into SQL, then inspect the coverage warning. |
| Keep and recover a failing validation rule | Find the failing field, keep unapplied edits, resume, correct the minimum and preview the stage. |
| Configure a reader from a sample | Compare currency codes before and after trimming, filter changed mappings, review and undo a bulk nullability change and register a JSON reader. |
| Bind a reader and preview its data | Inspect a bound sample independently, review and undo SQL replacement, then add a separate query stage. |
| Join datasets and edit the query | Compare ten inner-join rows with twelve left-join rows, inspect the two unmatched instruments, check SQL against the sample and see how renaming the join result updates the query. |
| Prepare output and download a preview sample | JSON output, its serialized preview, and the `preview-` download, with no execution started |
| Save or discard before starting a new pipeline | The save-or-discard prompt, and discarding unsaved changes |
| Let Unify choose the engine | Automatic engine selection, its use case, and how a run records it |
| Execute as a background job | Review the version, destination and mode, follow a simulated job through its states, open another pipeline and verify that a repeat still targets the original job. |
| Validate a connection, then test it | Settings validation kept separate from an explicit, simulated live test |
| Find a provider in the catalogue | The compact list view and catalogue search |
| What each role can do | Switch between all five roles. Review a saved version as an Operator without using draft preview counts. |
| Export a bundle and import it under new names | Inspect missing reader references that block import, then resolve naming conflicts in the complete bundle. |
| Namespaces keep resources apart | A new namespace with an empty catalogue and no connections, while default keeps its resources |
| Two design workspaces, one conflict | Compare a stale draft with the newer revision, save the local work as a separate v1 and verify both designs survived. |
| Collapse data browser categories | Collapsing a category, a search opening it, and the collapse returning when the search is cleared |
| See connections as a list | The Connections list view, its search, and Inspect from a row |
| Browse the organisation structure as a tree | Organisations with their Namespaces and Design workspaces branches, collapsing and expanding a branch |
| Find and open a saved pipeline | The Pipelines table, the pipeline open in the workbench, its flow, and Open |
| Get help on a screen or an action | The info popups for a screen and for an action, and that opening one does not run the action |
| Sign out and sign in | The simulated identity-provider sign-in |

Each scenario starts from fresh sample data in an in-memory store. While it runs, a transparent layer blocks clicks and keys outside the panel.
- **Before the demo:** if one of your executions is still queued or running, the demo doesn't start, and asks you to wait for it to finish. Otherwise the app saves your current work.
- **After the demo:** the app reopens from that saved state, on the page you had open, as after a reload. Anything not yet saved, such as an uploaded sample, is cleared. Downloads during the demo are captured, not saved. The demo publishes its results as JSON on the results element (`data-results`), and the test suite runs every scenario at Instant speed and requires every check to pass.

## Ownership and design sessions

The ownership hierarchy is **Organisation → Namespace → resources**. A **design workspace** is an organisation-owned configuration session that references namespaces and holds working drafts. It is separate from resource ownership:

```text
Organisation
├── Namespaces
│   ├── default
│   │   └── Catalogue, connections, definitions, pipelines, settings, runs
│   └── Other namespaces, each with its own resources
└── Design workspaces
    └── Editing sessions referencing the organisation's namespace resources
```

The header shows the current context as `Organisation / Namespace / Design workspace`. Clicking it opens a menu with the Organisation, Namespace and Design workspace selectors and **Manage structure**; Escape or a click outside closes it. The menu is disabled while a preview runs or structure editing is open. On narrow screens the header shows only the menu icon.

**Manage structure** opens full-page management for organisations, namespaces, and design workspaces, including create, rename, descriptions, selection, and guarded deletion. The Organisations panel is a tree: each organisation has a **Namespaces** branch and a **Design workspaces** branch, each with a count, and every organisation and branch can be collapsed. A namespace row shows its resource counts and how many workspaces reference it; a workspace row shows its selected namespace; the current organisation, namespace and workspace are marked Current. Selecting an item in another organisation switches to that organisation first. Names must be unique within their parent organisation; organisation names are unique in this local prototype.

Each organisation starts with a protected **default** namespace and an empty design workspace. Existing mockup configuration migrates into the initial organisation's default namespace and Demo workspace session. Additional organisations and namespaces start empty. Catalogue, connections, definitions, saved pipelines, execution settings, and run history follow the selected namespace. Design workspaces in the same organisation can reference the same namespace resources and keep separate drafts, including a separate context for each namespace they edit. Switching namespace does not transfer ownership or copy resources.

Draft configuration is retained when switching context and recovered after reload. Saving a reader, connection, or reusable definition writes that resource to the selected namespace; applying pipeline binding, stage, and output settings changes the session draft. **Save version** publishes that pipeline draft to the namespace. A stale session cannot overwrite a resource revised in another session without reopening its latest configuration. Uploaded samples stay in the current tab and editing session; after reload they must be supplied again. Built-in examples remain available from js/data.js.

Deleting a design workspace removes its session, leaving namespace resources intact. Pending drafts must first be saved or explicitly discarded. Namespaces containing resources or pending configuration cannot be deleted, and default cannot be deleted or renamed. Removing an empty namespace returns sessions referencing it to default. Organisations can be removed only when their namespaces contain no resources or pending drafts; their empty namespaces and sessions are then removed. At least one organisation and one design workspace per organisation remain.

Switching context:

- The current page stays open (Workbench, Catalogue, Pipelines, Connections, Definition library, Run history or structure management). If the target session has an open full-page editor draft, that editor reopens instead.
- Choosing another organisation selects its first design workspace, in that workspace's last namespace or default.
- The first time a session opens a namespace, its draft starts from the namespace's first saved pipeline, or empty.
- The selected stage's preview is recalculated.
- The engine choice (DuckDB by default), Minimum units, selected stage, tabs, searches, filters and catalogue layout are kept per design workspace and namespace.

These are local configuration boundaries in a mockup. They do not implement authentication or tenant authorization.

## Catalogue at scale

**Cards** retains the existing entry view; **List** adds compact rows with kind, connector, schema, availability, Configure, and Inspect. Categories are the prefix of each entry's `Category.Name` (the sample data has Files, Outputs, Reference, Views and Warehouse) and are collapsible within the selected namespace's catalogue. The prefix in `Files.Holdings` is a category, separate from the owning namespace `default`.

Each expanded category displays up to 50 entries per page, with stable name ordering, counts, Previous, and Next. Search covers all matching entries across every category and page, including collapsed categories; matching categories expand during search. Capability and connector filters narrow the results. View mode, filters, page selection, and collapsed panels are retained per design workspace and namespace. This bounds rendered entries per category; production-scale server search and pagination are outside this local mockup.

## Guided setup

Choose **Guided setup** from Pipelines or an empty Workbench. You can reuse an existing reader as an Editor. Creating a new one requires publishing rights. For a first CSV transfer, choose **New reader → CSV**, select the records, map the columns and preview before registering the reader. Choose **Use as first input** on the saved reader, select a compatible connection and add the binding.

The first input creates an unsaved Source and Output draft. Use **Prepare output** to check the default JSON destination and create-new mode. Apply the settings, preview the full pipeline and choose **Create pipeline v1**. Give it a unique name. Going back to review a step does not create another resource.

Choose **Add another input** to bind a second reader or view. The **Input** selector defaults to the last binding you saved. Choose a dataset and **Edit input** to change that binding. This selection survives **Finish later** and reload. To change the dataset sent to the writer, use **Edit result**.

**Finish later** keeps the setup in this workspace and namespace. Reopen the workspace and choose **Resume setup**. Reload any requested sample from its original file. Readers and connections already saved remain in the namespace. **Continue in Workbench** hides the guide and keeps the same draft. Direct creation through **New pipeline** still saves v1 from the chosen template.

## Configuration review

**SQL** updates the **Reads** list while you type. An incomplete query shows **Unresolved SQL**. In **Inputs and result**, selecting a reusable query opens a replacement review. Cancel keeps the current SQL and parameters. After replacing, **Undo replacement** is available before the next edit, including immediately after applying the query to the draft. Tab indents SQL. Use Escape then Tab to move forward out of the editor, or Shift+Tab to move back.

**Parked edits** are separate from the applied draft. If starting guided setup would replace them, choose **Resume edits** to correct them or **Cancel** to keep them for later. **Discard unapplied edits** removes only the parked work. Any changes already applied to the draft still have their own save or discard decision.

On narrow screens **Run history** shows each run’s status and destination below its name. Press Enter on the focused run to inspect it, then Escape to return to the row.

**Join help** lives on the Join stage’s Match keys and fields tab. Expand **Help me match records** to choose row retention, inspect key types and see example misses. The sample uses the direct editor’s join type, key pairs and relationship. Capped samples give provisional evidence.

**Field mappings** show the selected record before and after conversion. Filter to changed fields, included fields or errors on the selected record. Bulk nullable changes affect visible, included fields only. Review the affected names and use Undo before the next edit. Rule grids show the selected record in rule order. The complete configured preview still checks the other sampled rows.

**Pipeline stages are configured on the workbench.** Selecting a stage shows its configuration as tabs in the stage editor; there is no separate Configure stage screen. Edits are held until they are applied:
- A bar under the editor shows **Unapplied changes** with **Apply** and **Revert**.
- Unapplied changes are also applied automatically before Preview stage, Preview pipeline, Execute, Save version (including Ctrl+Enter and Ctrl+S), selecting another stage, adding, moving or removing a stage, Review output, export, and leaving the workbench.
- Creating a connection from a stage tab (a binding's or the output's connection) opens the full-page connection editor; saving or leaving it returns to the stage tab with the unapplied edits kept and the new connection selected.
- Applying runs the same checks as saving a configuration. If they fail, nothing changes, the edits are kept and the error is shown in the editor. **Fix now** focuses the editor. **Keep draft and leave** parks the unapplied edits separately so you can resume them after a reload. Reverting returns to the last applied settings.
- Applied changes are part of the pipeline draft until **Save version**.

**Everything else opens in a full-page workspace:** readers, connections, definitions, new input bindings, writer output configuration, the pipeline (inputs and final result) and execution settings. Its steps retain edits while users move between settings, fields/rules, and preview diagnostics. Contract inspection and small confirmations remain dialogs.

| Workflow           | Where to start                                                            | Working behavior                                                                                                                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CSV reader         | Catalogue → New reader → CSV or New CSV provider                              | FileReader upload or pasted text; delimiter, quote and encoding; header and record selection; quoted multiline records; ordered, selected, renamed and typed columns; trim and null rules; located errors. Delimiter: comma, semicolon, tab or pipe. Quote: double, single or none. Encoding: UTF-8 or windows-1252, applied when a file is read. Blank data records raise an error or are skipped. Source columns match by header name or position. Each column has allow-null, trim and empty-to-null; there are no defaults or value constraints. Save provider is enabled only after a successful preview, and always creates a new provider (an existing one opens as "…Copy"). |
| JSON reader        | Catalogue → New reader → JSON                                    | Root array or one object member, file/paste/example sample, record range, saved schema, scalar type inference and field mapping. Duplicate members fail; selected nested objects/arrays fail.                                                                                                    |
| XML reader         | New reader → XML                                                 | Root and row local names, namespace URI, scalar child mapping, nil values, record range and conversion. Malformed XML, DTDs and selected nested/repeated children fail.                                                                                                                          |
| JDBC reader        | New reader → JDBC                                                | Connection reference, table/schema or source-native read-only SELECT, typed positional parameters, supplied JSON result sample and output mapping. Changing parameters requires a matching recorded result.                                                                                      |
| HTTP JSON reader   | New reader → HTTP JSON                                           | GET endpoint, query parameters, permitted headers, credential reference, timeouts, recorded response status/content type/body and member selection. Preview shows the prepared request and maps the supplied response. |
| All non-CSV readers | Same as above                                                             | Every JSON, XML, JDBC and HTTP JSON reader has a first/last record range and "Use saved output schema". Saving requires a unique `Category.Name` and a compatible connection. JSON and XML also need a source filename. |
| Connections        | Connections → New connection / connection card                            | File directories, H2/SQLite JDBC URLs or HTTP endpoints, credential references and connector settings. **Validate settings** checks syntax without contacting anything; **Test connection** is a separate, explicit check (FR040), simulated here: files report a readable directory, JDBC an opened connection, HTTP a TLS handshake by default or a GET whose body is not read when chosen explicitly, and `.invalid` hosts are unreachable. Test results are shown, never stored. A provider, binding or JDBC output editor can create a connection and return to its retained settings. JDBC product is SQLite or H2, and the URL must start with `jdbc:sqlite:` or `jdbc:h2:`. HTTP connections have connect and read timeouts. Credentials embedded in a URL are rejected. Names are unique, ignoring case. An HTTP reader takes the saved connection's base URL as its endpoint. |
| Input bindings     | Source stage → Input, Binding settings and Fields tabs; Provider contract → Add to pipeline (new binding); Pipeline data → input → Inspect binding → Edit binding | Unique dataset/alias, compatible connection, typed parameter values, saved schema and optional field mapping. Save or Apply validates the contract; preview checks the available records. On the Source stage, the Input tab chooses which binding the stage reads; it is locked while the binding has unapplied changes. Applying updates the binding for every stage that reads it. |
| Schemas            | Definition library → New definition → Schema                              | Structured names, logical types, nullability, missing-value defaults, numeric/text bounds and permitted values. Duplicate/invalid fields block save. Author independently, or select data to infer fields and validate sample records. |
| Field mappings     | New definition → Field mapping                                            | Select a real input; include, rename, reorder, convert and constrain its fields. Save and reopen the mapping; apply it to output through Load saved output mapping. In schemas and mappings each field has trim, empty-to-null, a default used only when the field is missing, min/max, minimum and maximum length, and permitted values as a JSON array. |
| Other definitions  | Definition library → New definition                                       | Six types: Schema, Field mapping, Transformation rules, Validation rules, Join and SQL query. Names are unique within a type, ignoring case. |
| Transformations    | Transform stage → Input and settings, Rules tabs                          | Actual selected input and named result, ordered trim/case/conversion/empty-to-null rules, add/remove/reorder and record errors. Save reusable rules in the Definition library and load them into a stage. Operations: trim ordinary spaces, uppercase ASCII, lowercase ASCII, convert logical type (with nullability), empty text to null. |
| Validation         | Validation stage → Input and settings, Rules tabs                         | Required fields, numeric bounds, text length and permitted values on actual input records. Fail or skip according to the operation's rejection budget. Operations: required/non-null, minimum and maximum value, minimum and maximum text length, permitted values (JSON array). |
| Joins              | Join stage → Inputs and settings, Match keys and fields tabs              | Arbitrary declared inputs and earlier results, composite key pairs, INNER/LEFT/RIGHT/FULL, relationship assertions, selected output fields/aliases and matched/unmatched/generated counts. No fixed ISIN-only join. Expected relationship: many-to-many, many-to-one, one-to-many or one-to-one. Output fields can be included or renamed. Joins and SQL stages can also load a saved definition ("Load reusable configuration"). |
| SQL and views      | SQL stage → SQL, Inputs and result, Parameters tabs; query definition → Publish as view | Declared inputs, SQL, typed parameters, optional expected schema, actual sample results and errors. On a stage, the SQL is edited on the SQL tab, declared inputs and a reusable query on Inputs and result, and parameters and the expected result schema on Parameters. Save queries and expose read-only catalogue views. Existing bindings retain their captured contracts. "Expose as a read-only catalogue view" publishes on save. The view name must be a `Category.Name` that no reader or writer uses. |
| Pipelines          | Pipelines → New pipeline; workbench → Configure pipeline                  | Full-page creation from the current configuration or source/output boundaries only; source bindings, stage inputs, named results and final result. Add any number of stages in the workbench and configure each individually. Earlier-result scope is enforced; invalid wiring fails explicitly. New pipeline is disabled until the session has an input binding. It starts from a copy of the current pipeline or from source and output only. Creating it also saves the previous design to the Definition library. |
| Output             | Output stage → Destination and format, Field mapping tabs; writer → Configure output | Choose a prepared dataset, apply ordered field mapping and prepare real CSV/JSON/XML. CSV has separator/quote/header/null/line-ending settings; XML has element and namespace settings. JSON has a pretty-print option. File outputs create new (fail if it exists) or replace the complete file. Encoding is UTF-8 only, and the record separator is LF or CRLF. "Load saved output mapping" applies a Field mapping definition. Download the prepared file from this workspace's preview. Its name starts with `preview-` because it holds only the preview sample (FR013). The workbench's Export preview and Review output download the current result as `unify-preview.csv` (CSV with `\N` for null, whatever the output format). The CSV reader downloads its mapped preview as `mapped-preview.csv`. |
| JDBC output        | Output format → JDBC                                                      | APPEND only, compatible JDBC connection, existing table/schema, supplied destination column metadata, generated/default flags and required/type/null checks. Preview prepares a parameterized transactional append plan.                                                                         |
| Execution settings | Workbench → Limits | Per-input and result sample limits, overall record and payload budgets, deadline and rejection policy are shared in the namespace. |
| Engine selection   | Workbench → engine selector                                               | **Automatic**, SQLite or DuckDB (FR031, ADR-003). Automatic applies an illustrative selection profile (the product's profile is derived from detailed use-case testing): the pipeline's shape class and its bound record count select a use case, shown in the results summary and recorded with each run. An explicit choice is recorded as explicit. The illustrative profile has four use cases: SCAN/SORT up to 50,000 records → SQLite, above that → DuckDB; JOIN/AGGREGATE/JOIN_AGGREGATE/MULTI_JOIN up to 10,000 → SQLite, above that → DuckDB. The shape comes from stage kinds and SQL keywords. The record count is the sum of the bound inputs' sample rows, so with sample-sized data automatic selection chooses SQLite. |
| Executions and runs | Workbench → Execute (simulated), Pipelines → Run saved version | Review the target, engine and destination before submission. The simulated job moves from Queued to Running to Completed. Only preview can be cancelled. Reloading during execution marks the job Abandoned. |
| Sign-in and roles  | Header → Role; Sign out                                                   | Simulated sign-in (FR044) and roles (FR045). The header shows the signed-in user and a role switcher: Viewer, Editor, Publisher, Operator or Administrator (the default). Actions the role cannot use are disabled with a tooltip naming the roles that can; every role except Administrator sees a notice listing what it cannot do, and read-only roles see non-editable fields; a denied attempt, including Ctrl+Enter or Ctrl+S, changes nothing and explains why. Sign out shows a simulated identity-provider sign-in where a name and role are chosen; runs record the signed-in principal. In the product, roles come from identity-provider groups, not a switcher. |
| Bundles | Versions → Export configuration, Pipelines → Import bundle | Export includes the pipeline, pinned dependencies, connections and execution settings. Resolve every name conflict before import. Unify assigns new IDs and updates the references. |

The workbench initially contains 12 holdings, 10 instruments and six currency rates. Two holdings have no instrument match. These are examples, not hidden substitutes for configured input. Changing the source to Instruments and previewing the holdings normalization now reports missing fields.

Catalogue describes reusable reader/writer operations and read-only views. **Pipeline data** contains the operation's explicit bindings and earlier stage results. **Connections** holds endpoints and credential references; creating a connection neither registers a provider nor adds a binding. The **Definition library** stores reusable configuration. Use each object's Configure/Edit action to maintain it; the contract inspector is read-only.

Provider, connection and definition configurations are saved in this browser under their owning namespace. Pipeline binding/stage/output edits recover as unpublished session drafts after reload; **Save version** updates the reusable saved pipeline. Creating a new pipeline saves its initial configuration. Uploaded/pasted business records remain in the current tab and are excluded from saved/exported configuration. The built-in examples are in js/data.js. CSV configurations retain the earlier save-under-a-new-name behavior; other configured readers can be reopened and updated under their catalogue name. Existing bindings keep their captured provider contract.

After a page reload, open **Pipeline data → input → Reload sample**, load the matching file or paste its records, preview, and choose **Use sample**. The full-page workflow uses that binding's captured reader settings and parameter values, including an older reader contract. It keeps samples separate for different connections and parameters. Failed validation or leaving without Use sample retains the last accepted records. Reload sample does not create a provider or alter saved configuration. The reader contract inspector also offers Reload sample. Required invocation values can be entered there before validation; incomplete values display form errors. An existing sample is prefilled only when its connection and parameter values match.

**Save version** refreshes the reusable pipeline definition with its current stages, bindings, queries, and output settings. Full-pipeline previews retain the prepared output mapping. Opening a saved pipeline restores that pipeline’s identity and configuration, so saving it preserves other pipeline definitions. SQL editing, formatting, reset, and parameter-value controls apply to the selected SQL stage. Editor, pipeline, and reloaded previews use the same stage-local parameter values.

## Screens in detail

### Workbench

- **Page header.** Limits, Versions, Save version, engine selection, Preview pipeline and execution. Draft execution requires a successful full preview of the current design through the final Output stage. Review shows the dataset feeding the writer, destination, publication mode and any sampling limits reached. The engine is read-only for an Operator.
- **Empty namespace.** A namespace without a pipeline shows New connection, New reader and Browse catalogue, plus its bound inputs. New pipeline is disabled until an input binding exists.
- **Pipeline stages.**
  - Configure pipeline (full page) and Add stage. Selecting a stage card shows it in the stage editor and Stage settings. The stage selector reaches stages beyond the visible strip. The read summary and Dependencies show the inputs and consumers of the selected result. The sample SQL reads EnrichedHoldings and FxRates.
  - Add stage offers SQL query, Transform, Join or Validation. The new stage is inserted after the selected one, never after Output, and takes the previous stage's result as its input.
  - Source stays first and Output last. Moving a stage before a dataset it reads opens **Review stage order**. Choose **Keep order** to cancel or **Move anyway** to continue and repair the dependency manually.
  - Remove stage identifies affected consumers and flags unresolved SQL before confirmation. Source and Output cannot be removed.
  - Renaming a stage's result updates later stages that use it. Renaming it in Stage settings also replaces the old name in the sample query text.
  - While a preview runs, design changes are blocked until it finishes or is cancelled, and the organisation, namespace and workspace cannot be switched.
- **Stage editor.** The selected stage's configuration, as tabs:

  | Stage | Tabs |
  | --- | --- |
  | Source | **Input** (the binding the stage reads, with a summary) · **Binding settings** (dataset name, SQL alias, connection, parameters, schema) · **Fields** (the binding's field selection and mapping) |
  | SQL query | **SQL** (highlighted editor with line numbers, Format SQL, which removes trailing spaces, and Restore sample SQL) · **Inputs and result** (declared inputs, Load reusable configuration) · **Parameters** (typed parameters and the expected result schema) |
  | Transform, Validation | **Input and settings** (input data, Load reusable configuration) · **Rules** (ordered rules: add, remove, reorder) |
  | Join | **Inputs and settings** (left and right inputs, join type, expected relationship) · **Match keys and fields** (key pairs and output fields) |
  | Output | **Destination and format** · **Field mapping**. Review output opens the full-page output preview. |

  - Stage name and result alias are not on the tabs; they are edited in Stage settings.
  - The Apply bar under the tabs is described under Configuration review. Its state updates as you type.
  - **Expand editor** enlarges the editor in place by hiding the data browser and Stage settings; **Restore layout** brings them back.
- **Stage settings.**
  - The stage's kind, its position ("Stage 4 of 6") and version.
  - **This stage:** Stage name; Result alias, with a hint naming how later stages read it (not editable on Output); and on SQL stages, Minimum units when the stage declares that INT32 parameter, otherwise the declared parameter names or "None declared".
  - **Position in pipeline:** Move earlier and Move later. A move that would break the Source-first, Output-last order is disabled, and its tooltip says why.
  - **Preview stage** in the editor resolves the selected stage and its dependencies. **Check against sample** evaluates the SQL locally. **Preview pipeline** runs every stage. The preview strip keeps the outcome and Issues link near the editor.
  - **Remove stage**, disabled with a reason for Source and Output.
  - **Pipeline preview settings**, shaded and marked as applying to every stage: the source limit (records per input) and invalid-record policy, read-only, with **Change execution settings**.
  - Below 1200 pixels wide the Stage settings column is hidden.
- **Data browser.**
  - Catalogue tab: a compact list grouped by category. Each category is collapsible and shows its entry count; a collapsed category renders none of its entries. Collapsed categories are remembered per design workspace and namespace. A search opens every category with matches, and clearing it restores the remembered collapse.
  - Pipeline data tab: bound inputs with their pinned provider version and SQL alias. Clicking a field inserts `alias.field` into the query.
  - Inspect a binding to **Preview input**, **Add SQL stage** or **Replace SQL**. Previewing the binding leaves the Workbench result alone. Review replacements before accepting them. Undo restores SQL, inputs and parameters until another edit.
  - Earlier stage results in scope, with Inspect and Insert query.
  - **Width.** The button beside Open catalogue switches between the layout's standard width for the screen size (226 pixels on most screens) and a wide one (420 pixels). Dragging the right edge sets any width from 200 to 640 pixels; with the edge focused, the arrow keys change it by 20 pixels (80 with Shift), and Home and End go to the limits. Double-clicking the edge restores the standard width. The width is remembered. The data browser opened as a dialog from Catalogue is not resizable.
- **Results.**
  - A summary showing status, result name, engine and "Destination unchanged". Messages appear for unmatched join records and sample limits.
  - Tabs:
    - Results: sortable; click a row for its values and source-record lineage.
    - Schema: type, nullability and origin.
    - Issues.
    - Lineage: contributing records per source.
    - Activity: an illustrative log.
  - Check against sample runs the local checks. While a preview runs, a progress strip shows stage n of m with Cancel.
- **Save version.** Name (required) and a version note.
- **Versions.** Lists current, local and illustrative versions. **Export configuration** writes the design and directly linked readers and connections. Check published view dependencies separately. On a stale save, compare changed stages with the latest version and give the draft another name to save a separate v1.

### Catalogue and contracts

- **Filters.** All, Read, Write or Views, plus a Connector filter (CSV, JSON, XML, JDBC, HTTP JSON).
- **Cards.** Each card shows availability, kind, capability, version, parameter count and schema summary, with Configure (by kind) and Inspect contract. Entries marked Not configured can be inspected but not added.
- **Contract inspector.** A version selector covering every saved version, and the tabs Overview, Parameters, Columns, Dependencies and Usage. It offers Open CSV mapping, Reload sample, and Add to pipeline or Configure output.

### Definition library

- Type filters, search, and cards showing each definition's version and reference count.
- Inspect shows the identifier and content, with Create revision. SQL queries also offer Open in workbench and Publish as view.

### Pipelines page

- The subtitle names the namespace and says what the design workspace has open, for example "Demo workspace has “Daily holdings enrichment” open in the workbench, with unsaved changes."
- **Saved pipelines** is one table: Name, Version, Flow (inputs → stages → output format), Engine, Last run and Actions.
  - The open pipeline is marked "Open in workbench", or "Open in workbench · unsaved".
  - Flow and Engine describe the saved version. **Run saved version** excludes unsaved changes. Operators can review it without preview access. Missing SQL blocks submission and draft counts never appear in this review.
  - Imported, migrated and snapshot pipelines carry a badge instead of their origin note.
  - Last run links to the latest run of that pipeline, or shows "Never run". Runs record the pipeline's identifier; older runs are matched by name.
- **Open** loads the pipeline into the workbench. **Configure** opens its full-page configuration; on the open pipeline it edits the current design, unsaved changes included. If the workbench has unsaved changes for a different pipeline, both ask to save or discard first, and either choice continues to the requested pipeline.
- **Export bundle** is offered on the open pipeline's row.
- Import bundle and New pipeline. When New pipeline is unavailable, a note says it needs an input binding.

### Connections

- **Cards** or **List**, remembered per design workspace and namespace. The list has one row per connection: name and description, connector, endpoint, credential reference and Inspect. Search filters either view.

### Run history

- Summary counts: all runs, queued or running, completed, failed or abandoned, cancelled.
- Columns: operation, kind, status, engine, result rows, started, submitted by, destination. Only the latest 40 runs are kept.
- Previews are recorded as completed, failed or cancelled runs.
- Run detail shows the recorded version, scope, engine, destination outcome and elapsed time. Execution counts are labelled as sample data. Missing counts display **Unavailable**.
- After a preview failure, inspect the completed, failed and unstarted stages in run detail. For older runs without this information, the dialog explains what was recorded. In the Workbench, use the link in **Issues** to return to the failing stage.
- An abandoned run's destination is **Unknown** if it was publishing, otherwise **Not started**. Check the destination before another append to avoid duplicating a write that may already have succeeded.
- **Repeat original run** requires the original target retained in this browser session. Reloading clears that target. The review names the original job and warns about a possible duplicate write. Execution and publication are simulated.

### Roles in the prototype

| Role          | Can                                                             |
| ------------- | --------------------------------------------------------------- |
| Viewer        | Discover and inspect                                            |
| Editor        | Also edit, preview, export and test connections                 |
| Publisher     | Also register providers, publish views and import bundles       |
| Operator      | Discover, inspect, execute and repeat runs (no preview)         |
| Administrator | Everything, including organisations, namespaces and workspaces  |

The sign-in page defaults to "Demo User" with the Editor role. The recorded principal is derived from the display name.

The Workbench checks the current role again when you act. If you switch from Publisher to Editor while configuring a reader or publishing a view, Save and Ctrl+S cannot publish it. An Editor can still save a query with the catalogue view option cleared. Switching roles closes an import review. Select the bundle again to start a new review with a permitted role.

### Info popups

- Every screen title, the context menu, the role switcher, the execution engine, the data browser, the Cards/List switches, Stage settings and its pipeline preview settings, the Pipelines Actions column, the organisation tree and about 30 major actions have an ⓘ icon.
- Clicking it opens a popup with a title, an explanation, numbered steps where useful, and a note on conditions or roles. Escape, ✕ or a click outside closes it, and it closes when the page changes.
- Popups work for every role, including on actions the role cannot use, and opening one never runs the action.
- The [presentation controls](../ui-mockup/js/presentation.js) own the help text. `window.UnifyApp.help` exposes it.

### Other

- The Prototype guide dialog and the sidebar's Organisation structure entry.
- Escape closes an open info popup first, then the context menu, then any dialog.
- Structure names are 1–100 characters.

## Processing rules

### Configuration

- Any change clears the last configuration preview ("Settings changed; run the configured preview again").
- Saving a reader, definition or output, and applying a stage's changes, runs the preview first and is blocked while it reports errors. A blocked Apply keeps the edits and shows the error in the stage editor.
- Changing a reader's source format resets its settings, sample and fields. Changing a definition's type opens a fresh editor of that type.
- File readers (CSV, JSON, XML) accept any file connection (CSV, JSON or XML connector).

### Logical types

- STRING, INT32 (whole numbers in the 32-bit range), DOUBLE (finite), BOOLEAN (`true` or `false`, ignoring case).
- DATE `YYYY-MM-DD` (a real calendar date, leap years included), TIME `HH:mm:ss` with optional fractional seconds, DATETIME `YYYY-MM-DDTHH:mm:ss` without a time zone.
- Column names are simple identifiers. Internal names such as `_lineage` are reserved.
- Numeric bounds apply only to numeric columns. Minimum must not exceed maximum, and the same holds for lengths.
- A default must itself satisfy the column's type and rules.
- Inference from JSON samples:
  - all booleans → BOOLEAN;
  - all whole numbers in range → INT32;
  - other numbers → DOUBLE;
  - anything else → STRING.

  A column is nullable when any sampled value is null or missing. XML values are text, so they infer STRING.
- Parameter names must be simple and unique. A required parameter needs a value.

### Readers

- **CSV.** At most 128 source columns and 1,000 records. Delimiter and quote must be different single characters. The header must come before the first data record, and the selected range must lie inside the sample.
  - A leading byte-order mark is ignored.
  - A quote must start a field, and no text may follow a closing quote.
  - Header names must be nonempty and unique; otherwise choose headerless input and map by position.
  - Every selected record must have the header's field count.
  - Output names default to the header names, with other characters replaced by `_`. New columns default to STRING, not nullable.
  - Any mapping error blocks saving; the skip policy does not apply in the CSV reader.
- **JSON.** The array is at the root or under one member. Each entry must be an object, and duplicate members fail.
- **XML.**
  - Root and row names must match the configured local names and namespace URI.
  - Children in another namespace appear as `{uri}name`.
  - `xsi:nil` of `true` or `1` means null; a nil element with content fails.
  - Mixed text, nested children and repeated children fail.
- **JDBC.**
  - The source query must be one read-only SELECT. Write, DDL, ATTACH, PRAGMA, COPY, INSTALL, LOAD and MERGE keywords, and multiple statements, are rejected.
  - Each `?` needs one declared parameter.
  - A table read needs a simple table name.
  - The recorded result is supplied as a JSON array.
- **HTTP JSON.**
  - Only HTTP or HTTPS. HTTPS is required for anything other than `localhost`, `127.0.0.1` or `[::1]`.
  - Credentials in the URL, and Authorization, Proxy-Authorization or Cookie headers, are rejected; use a credential reference.
  - Header names and values are validated, and timeouts must be positive.
  - The recorded status must be 2xx, the content type must be JSON, and a successful response must have a body.

### Bindings during preview

- Each binding is read once per preview and reused by every stage that uses it.
- The binding's input schema is applied first, then its field mapping.
- A reader's sample must match the binding's connection and filename. A JDBC or HTTP sample must also match its query parameters; otherwise preview asks for a matching sample through Reload sample.
- The built-in example inputs (Holdings, Instruments, FxRates) preview only with their declared connection and default parameter values.
- A view binding runs the view's captured query over its captured inputs and preparation stages, then applies its result schema.

### Transformations, validation and diagnostics

- Trim and case operations require a STRING field. Empty-to-null makes the column nullable, and convert sets the column's type and nullability.
- Validation rules apply to the existing columns. A permitted-values rule needs at least one value.
- Each step keeps its first 100 issues. The rejection budget is shared across all stages of a preview.
- A stage's error is reported with the stage name. Stage inputs that form a cycle fail.

### Joins

- At least one key pair is required.
- The relationship check fails when the key is not unique on the left (one-to-one, one-to-many) or on the right (one-to-one, many-to-one).
- Output order: left records in order, each followed by its matches. RIGHT and FULL joins then append unmatched right records.
- The default projection includes every field. A right-side name that collides is prefixed `right_`.
- Counts shown: left, right, matched left, matched right, unmatched left, unmatched right, generated.

### Local SQL details

- Also supported:
  - AND, OR, NOT, IS [NOT] NULL, `||` concatenation, TRUE and FALSE;
  - `--` and `/* */` comments, and double-quoted identifiers;
  - the CAST type aliases INTEGER/INT, REAL, VARCHAR/TEXT and BOOL.
- `*` and `alias.*` expand to every column. SQL joins accept any boolean ON condition, and the record order follows the visual join rules.
- HAVING and ORDER BY can refer to output aliases. Aggregates are not allowed in WHERE, JOIN conditions or GROUP BY.
- Not supported: IN, BETWEEN, LIKE, OFFSET, NULLS FIRST/LAST.
- Typing is strict:
  - comparisons need matching types (use CAST);
  - arithmetic needs numbers;
  - NOT, AND and OR need BOOLEAN.
- Division always returns DOUBLE (5 / 2 = 2.5). Division by zero and non-finite results are errors.
- Computed columns need an AS alias. Duplicate output names and nested aggregates are rejected.
- Null sorts first ascending and last descending.
- COUNT of no rows is 0. SUM, AVG, MIN and MAX of no rows are null.
- TRIM removes spaces, LOWER and UPPER change ASCII letters only, and LENGTH counts code points.
- Results shown in the workbench are capped at the preview record limit.

### Output serialization

- **CSV.** Every non-null value is quoted, and the header is optional.
- **JSON.** Native scalars, with nulls kept.
- **XML.**
  - Writes `xsi:nil="true"` for null.
  - Root, row and column names must be valid element names.
  - The namespace URI is written as the default namespace.
- **JDBC.** Before the plan is prepared, the output is checked for:
  - destination columns that don't exist, and type mismatches;
  - mapped generated columns;
  - each record's conversion and constraints;
  - required columns that are not mapped and have no generated value or default.

  It also needs a JDBC connection and destination columns. The prepared plan is one parameterized INSERT in a single transaction.

## Preview behavior and boundaries

- PostgreSQL 18, Apache Calcite, SQLite, DuckDB and external connectors are **not connected**. This implements the local configuration and sample-processing UX. The technical-design draft remains unchanged pending functional-design approval.
- CSV, JSON and XML previews parse supplied records. JDBC and HTTP previews use explicitly supplied result/response samples; settings validation never claims a live connection or request succeeded. No JDBC query, HTTP request or external publication is executed.
- Mapping, ordered transformations, validation, joins and the documented local SQL subset run against selected tables. Stage preview resolves its required earlier stages; pipeline preview executes the configured sequence. Cancellation is available between processing steps. Browser JavaScript work is cooperative and does not provide driver/native-engine cancellation guarantees.
- Local SQL supports SELECT projections/aliases, arithmetic and comparisons, CASE/CAST, TRIM/LOWER/UPPER/LENGTH/COALESCE/NULLIF, typed positional parameters, joins, WHERE, GROUP BY/HAVING, COUNT/SUM/AVG/MIN/MAX, DISTINCT, ORDER BY and LIMIT. Unsupported syntax/functions, unknown fields and writes fail. Aggregate expressions reject ungrouped fields, including fields inside arithmetic, functions, casts, and CASE expressions. Subqueries, WITH, UNION, the complete portable profile and backend compatibility require Calcite and actual engine integration. The engine selector, including its automatic mode, demonstrates selection and recording only; it is not a performance comparison.
- Defaults are 100 sampled records per source, 100 result records, a 10,000-record source budget, 10,000 generated rows, 1 MiB working payload and a ten-second local deadline. For existing designs without a result limit, the original preview limit supplies both values. Configurable previews support up to 1,000 sampled records. Result and source qualifications identify sampling; rows outside the sample are not validated. Uploaded samples have a separate 1 MiB cap; JSON/XML accept at most 1,000 sample records. These are prototype limits, not product capacity claims.
- Expected query result schemas are retained by reusable queries and views. Views enforce their captured result contract, including after the schema is revised; binding-specific field mappings then apply to the view result.
- The generated-record budget is cumulative across visual and SQL joins in one operation. Matched and unmatched outer-join rows consume the budget during generation, before filtering, grouping, or LIMIT. Source records have their own separate budget.
- Join keys require matching logical types; add an explicit conversion when needed. Null keys do not match. Projections require unique output names. Aggregate rows show contributor counts instead of an invented single-record origin.
- File output downloads contain actual mapped and serialized preview values. The unquoted configured CSV null token (default \N) represents null; literal values are quoted. Null tokens containing a separator, quote character, or line break are rejected. JDBC preparation checks supplied destination metadata, but real metadata discovery, transactions, precision and database constraints require backend tests. Prepared output never commits to a destination.
- Browser localStorage holds configuration and local history, not PostgreSQL-backed durability. Supplied history/log timestamps are illustrative; new elapsed times measure local preview work. Availability is example host metadata rather than implemented authorization. Do not enter real credentials; use reference names. Malformed stored JSON opens recovery before any save. Unavailable storage allows session-only editing.

Ctrl+K opens workspace search. In the Workbench, Ctrl+Enter previews the selected stage and Ctrl+S opens Save version. In a full-page configuration editor Ctrl+S uses its primary action. Escape closes a popup, menu or dialog.

## FINBOURNE Luminesce references

The workflow takes inspiration from public official documentation, with original Unify styling and inline icons. No product logos, screenshots, or assets are copied.

- [Luminesce query designer](https://support.lusid.com/docs/how-do-i-use-the-luminesce-query-designer): catalogue discovery, SQL and visual editing, output columns, join configuration, and reusable views.
- [Portfolio valuation walkthrough](https://support.lusid.com/docs/getting-started-with-luminesce-retrieving-a-portfolio-valuation): source-field inspection, execution progress, results, export, and history.
- [Custom views](https://support.lusid.com/docs/creating-custom-views-sysadminsetupview): reusable query definitions.
- [Luminesce overview](https://support.lusid.com/docs/luminesce-and-lumipy) and [platform architecture](https://support.lusid.com/docs/understanding-the-luminesce-platform-architecture): providers expose operations against data sources.
- [Provider registration](https://support.lusid.com/docs/sysregistration) and [parameter/field metadata](https://support.lusid.com/docs/sysfield): catalogue discovery and provider contracts.
- [Provider types](https://support.lusid.com/docs/what-are-a-data-provider-and-a-direct-provider): known result schemas and schemas determined by the requested resource.
- [Trino concepts](https://trino.io/docs/current/overview/concepts.html#catalog) and [Calcite adapters](https://calcite.apache.org/docs/adapter.html#schema-adapters): distinguish connector settings, namespaces, and queryable objects.

The reference screenshots could not be loaded; the inspiration is based on the documented workflows, not a verified visual reproduction.

## Portable pipeline configurations

The Workbench, Node.js runner and read-only visualizer share one versioned JSON bundle. The browser uses local files. Only the standalone runner requires Node.js.

Keep the [offline assets](USER_GUIDE.md#offline-files) with the pages. The two views share an [inspection query](../ui-mockup/js/application.js) and a [renderer](../ui-mockup/js/presentation.js). The standalone page uses the shared runtime file and initializes only the engine and document parser. It leaves the evaluator and pipeline runner inactive. Its execution limits include the effective defaults for omitted settings. Incomplete SQL is labelled **Unresolved inputs** so a draft can still be inspected.

### Save, inspect and edit

1. Open the [Workbench](../ui-mockup/index.html). Apply pending stage edits, then choose **Versions → Export configuration**. The download is `unify-bundle.json`. **Save version** also keeps a revision in the current browser.
2. Choose **Visualize** to inspect the current design or **Pipelines → View** to inspect a saved version. To review a file independently, open the [visualizer](../ui-mockup/visualizer.html) and choose the JSON file. Tab to a step and press Enter or Space to expand its settings. This page has no editor, storage, input reader or execution action.
3. For reuse, choose **Pipelines → Import bundle** as a Publisher or Administrator. Resolve any name conflicts, then **Open** the imported copy. Edit its stages and **Save version**. Export again to create a new portable file. Reattach local data for browser previews.

Each bundle has `bundleVersion: 1` and a `resources` array. Each resource has a kind, ID, name, content and, where applicable, version. The pipeline stores ordered stages, bindings, mappings, SQL and parameter values, destination, engine preference and operation limits. Export follows reader and writer references, view inputs and preparation stages, schemas, reusable queries, catalogue dependencies and connections. Import assigns fresh IDs and updates references, including nested ones. Distinct pinned versions get separate resources.

Samples, preview data, run history and credentials do not belong in the document. Use credential references. The exporter rejects common embedded credential fields. Review free text, SQL and parameter values before sharing a file.

### Run outside the editor

From the repository root, use Node.js 24 and install the locked XML and test dependencies. Export the initial Daily holdings enrichment design and use its actual download path.

```powershell
npm ci --prefix ui-mockup --ignore-scripts
$bundle = Join-Path $HOME 'Downloads/unify-bundle.json'
node ui-mockup/js/run-pipeline.js $bundle --demo --output example.csv
```

The example reads 12 holdings, 10 instruments and six rates. It produces 12 output rows. To supply real data, replace `--demo` with explicit dataset assignments.

```powershell
node ui-mockup/js/run-pipeline.js $bundle --input Holdings=holdings.csv --input Instruments=instruments.json --input FxRates=rates.json --output result.csv
```

The supplied CSV needs headers matching the configured reader. For the initial design use `portfolio,isin,currency,units,price`. Instruments and rates are JSON arrays of records. For a configured reader, supply the original CSV, JSON or XML text as defined by its mapping. HTTP JSON and JDBC readers accept host-supplied response bodies and result records. For a view, supply its underlying inputs. Use the host API below when nested readers need different data for the same dataset name.

Use `--pipeline ID` for a bundle with multiple pipelines. Without `--output`, the runner prints the prepared output to stdout. Diagnostics go to stderr. The CLI creates new files only. An existing output, a missing input, or an invalid configuration produces a nonzero exit. File paths and URLs in the bundle never grant access to local files or network endpoints.

### Embed the middleware

The [runtime](../ui-mockup/js/runtime.js) exposes `parse`, `serialize` and `run` as a CommonJS module and as `UnifyPipeline` in the Workbench. The host supplies synchronous adapters. An optional `now` function returns milliseconds. An optional `signal` with an `aborted` flag is checked during evaluation and before publication. The host controls cancellation during its own synchronous reads and writes. Only grant access to authorized connections and destinations. Resolve credential references in the host.

```js
const { run } = require("./ui-mockup");

function execute(bundle, host) {
  return run(bundle, {
    read({ binding, provider, connection }) {
      return host.readText(connection, provider, binding.parameters);
    },
    write(report, connection) {
      host.publish(connection, report.destination, report.columns, report.rows, report.text);
    }
  });
}
```

The reader returns a string. Publication runs once after successful evaluation. For a JDBC destination, supply a writer and use the validated rows and column metadata for parameterized writes. The JDBC text describes the prepared operation. The host owns transactions, rollback, credentials and external I/O. File output returns serialized CSV, JSON or XML even without a writer.

The report includes stage row counts, total inputs, rejected records, issues and output. The shared in-memory evaluator runs Source, Transform, Join, SQL query, Validation and Output stages with the Workbench SQL subset. It enforces input, generated-row, payload and deadline budgets. Preview row caps apply only to previews. The engine preference is retained for other hosts. This runner does not launch SQLite or DuckDB. The Workbench's **Run saved version** action remains a simulation.

## Troubleshooting

- If a page is blank, restore the complete offline folder and reload it. Check the relative script and stylesheet paths.
- If an imported preview is empty, reattach the local sample for the pinned binding in the active workspace.
- If the CLI reports an existing destination, choose a new output filename. Keep the original file until you have compared the outputs.
- If a saved version differs from the editor, check the selected namespace and review pending stage edits before saving a copy.

## Verification

The tests run in the browser from the same folder. Open **index.html** with `?tests` added to its address:

| Address                       | Runs                                                             |
| ----------------------------- | ---------------------------------------------------------------- |
| `ui-mockup/index.html?tests`       | every test                                                       |
| `ui-mockup/index.html?tests=logic` | logic tests for the shared parsing, SQL, join and output libraries |
| `ui-mockup/index.html?tests=ui`    | UI workflow tests only                                           |

A results panel beside the app lists each test as it runs, with the failure message for any that fail; its buttons re-run all tests or either group. In test mode the app is not started on its own. Each UI workflow test starts the real app on the page, drives it, and stops it again, so the workflows can be watched as they run. Every start uses a fresh in-memory store, so configuration saved in the browser is never read or changed by the tests.

To run the same tests from a terminal without opening a browser window, use the optional PowerShell runner in **scripts/** (it is not part of the mockup folder):

```powershell
.\scripts\run-ui-mockup-tests.ps1          # all tests; also: logic | ui, -All, -Keep, -TimeoutSeconds
```

It opens `index.html?tests` in headless Microsoft Edge (or Google Chrome) with a throwaway profile under `%TEMP%\unify-mockup-tests`, reads the result line the page writes to the browser log, prints a summary per group with any failure messages, and exits with 0 when everything passes, 1 when a test fails and 2 when the run could not complete. Tests run on real time; a full run takes about half a minute.

The suite exercises parsing, conversion, mapping, schema constraints, ordered rules, composite joins, SQL, serialization, budgets and full-page DOM workflows. It also checks direct file opening with the local runtime libraries, save/reopen, parameter binding, missing-source failures, recorded JDBC/HTTP samples, JDBC APPEND requirements and the 100-record preview regression. Regression coverage also checks sample reloads for all five reader formats, retained mappings, stage-specific SQL editing, reusable pipeline snapshots, grouped expressions, custom CSV null tokens, pipeline identity isolation, per-stage parameters, captured view schemas, required sample parameters, and cumulative join generation. Tests for the design 0.14 additions cover automatic and explicit engine selection and their run records, background executions from queued to completed (the running state is not asserted), repeating a run, abandonment after a restart, the seeded abandoned run, connection settings validation kept separate from simulated live tests, bundle export and conflict-checked import with renaming, and stage progress. Role tests check what each of the five roles can and cannot use, that denied actions and shortcuts change nothing, and that sign-out, sign-in, the recorded principal and the chosen role persist across a reload.

Stage configuration tests cover the tabs of each stage kind on the workbench: the Source stage's binding tabs and its locked picker; Apply, Revert, and automatic apply when another stage is selected or Ctrl+Enter previews; a refused Apply that keeps its edits and shows the error (undeclared query input, JDBC destination columns, CSV null token); a connection created from the output tab returning to it; Review output; Expand in place; and read-only tabs for an Operator. Workbench and navigation tests cover collapsible data browser categories, the Connections list view, the organisation tree, the header context menu, the Pipelines table with its save-or-discard prompt, and the info popups for every role.

Structure checks cover legacy migration, empty namespaces, resource isolation, organisation ownership validation, shared namespace resources with separate session drafts, draft recovery without persisted business records, deletion and discard behavior, stale revision conflicts, first-pipeline creation, scoped settings, and catalogue paging/search over 1,200 entries.

Browser checks live in **ui-mockup/js/tests.js**. Run `npm test --prefix ui-mockup` after installing the locked dependencies to exercise the module boundaries, local assets, runtime and CLI. See the [implementation plan](archive/2026-12-21/UI_MODULARISATION_TASKS.md#verification) for the desktop checks. On 20 December, 65 Node tests and 465 desktop Edge cases passed. A separate offline check compared the lesson download and verified that Exit restored the original editor. The local simulation cannot establish real transport, Calcite plans, database execution or destination writes.
