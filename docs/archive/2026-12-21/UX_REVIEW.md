# Unify configuration and Workbench usability review

17 December 2026 · HTML prototype 1.4.0 · Design review

The findings below describe the original prototype. The [18 December desktop review](UX_IMPLEMENTATION_PLAN.md#desktop-review--18-december-2026) records the fixes, screenshots and remaining evaluation work.

## Decision

**Keep the Workbench as the main editor. Add an optional, resumable “Create a pipeline” assistant. First fix the places where the interface can mislead an experienced user about what will run, what was saved and which data is being shown.** A setup assistant would otherwise guide people straight into those problems.

The strongest part of Unify is the ability to inspect one stage, work on a real sample and trace a result back to source records. The weakest part is crossing from one configuration to another. A person who knows the file they have and the result they want must first understand readers, connections, bindings, datasets, aliases, stages, versions and namespaces. The interface explains many of these concepts individually. It rarely shows where the person is in the larger task.

Consider two users. A maintainer changing the minimum units on an existing SQL stage can see the query, its value and the selected stage together on a large display. A maintainer bringing in a CSV file for the first time can choose **New reader**, fail to find CSV, eventually configure it elsewhere, save it successfully and still have no pipeline input. The first user needs immediate feedback. The second needs continuity across screens.

| User goal | Assessment | Most useful change |
| --- | --- | --- |
| Build the first pipeline in an empty namespace | Difficult to discover without instruction | Start from the intended task and show prerequisites in order |
| Use an existing reader or view | Good contract inspection, indirect route to use | Put **Use as input** beside **Inspect contract**, keeping version review |
| Change an existing stage | Good direct editing, inconsistent commit behaviour | Keep tabs, label the scope of changes and show the current result beside the edit |
| Understand a multi-input pipeline | Easy to read the order, hard to verify dependencies | Show actual inputs, consumers and the path to output |
| Map, transform and validate many columns | Powerful, demanding to scan and correct | Show affected values, errors and changes at the field or rule |
| Explain a result to someone else | Strong underlying evidence, poor visibility | Bring sample coverage, issues and lineage into the working area |
| Publish, repeat or recover a run | Potentially misleading even for experts | Bind actions to an explicit version, preview scope and destination outcome |

**Reading guide** · [Priorities](#priorities) · [Workbench evidence](#workbench-evidence) · [Configuration walkthrough](#configuration-walkthrough) · [Guided setup](#guided-setup) · [Delivery and evaluation](#delivery-and-evaluation) · [Evidence and limits](#evidence-and-limits)

## Priorities

These are design priorities based on consequences and recovery effort. Frequency has not been measured. **P0** means resolve before relying on the interaction for real operations. **P1** means address in the next usability iteration. **P2** covers efficiency and scale. All execution and destination effects discussed here are simulated in the prototype.

| ID | Priority | Current behaviour and consequence | Acceptance check |
| --- | --- | --- | --- |
| 01 | P0 | Any successful result can enable Execute, including the automatic opening preview or an earlier stage. An edit can leave the old rows and counts available. | Change SQL after preview. The old result is visibly historical, cannot qualify the change for execution and cannot be exported as current. |
| 02 | P0 | **Repeat run** uses the design currently open. Someone investigating an abandoned run could submit a different pipeline. | Open B, inspect a run of A. A repeat explicitly identifies A and its recorded versions or says why replay is unavailable. |
| 03 | P0 | The flow implies adjacent stages feed each other, while SQL can bypass the preceding join. Two editable controls can also disagree over what reaches Output. | From the stage strip and configuration table, identify the same dependencies and final dataset that preview actually uses. |
| 04 | P0 | The inspector promises a limit per input. The mockup spends one shared sample allowance. A later source can appear to have no matches. | At a limit of 10 on the sample design, show the actual number read from all three inputs and flag incomplete match evidence. |
| 05 | P0 | **Insert query** can overwrite SQL, declared inputs and parameters. Changing reader format clears work without a review. | Existing work survives Cancel and can be restored after accepting a replacement. |
| 06 | P1 | First-time creation depends on a binding that can be difficult to discover. CSV has its own entrance. | From an empty namespace, find CSV, register it once, use it and preview a first pipeline without searching for the newly saved reader. |
| 07 | P1 | **Save configuration**, **Apply** and Ctrl+S can affect different things. A namespace setting is reached through a single stage. | Before confirming, a user can name the affected object, who will see the change and whether a version will be created. |
| 08 | P1 | Results, warnings and stage preview are far apart on desktop. At intermediate widths stages disappear beyond the visible strip. | The latest outcome and a direct route to issues are visible without page scrolling at 1366×768 and 1100×800. |
| 09 | P1 | Errors are frequently separated from the field to repair. A failed automatic Apply can block navigation. | From an error, reach the exact field, preserve other edits and either correct it or leave with a recoverable draft. |
| 10 | P1 | Permissions and sample availability can prevent progress after setup. | A user sees what is missing, who can resolve it and a valid next action in their current role. |
| 11 | P2 | Long mappings, many stages, version reviews and bundle imports require extensive manual comparison. | Find changed fields, affected consumers and unresolved dependencies without opening each item separately. |

## Workbench evidence

### What the opening screen teaches

The selected blue stage, consistent cards, aligned SQL line numbers, coloured syntax and strong **Preview pipeline** action make a good starting point for a developer. The separate Catalogue and Pipeline data tabs express a useful distinction between available and already usable data. Keep the resizable browser, expanded editor, keyboard shortcuts, in-context help and runnable demo. They reward learning.

The screen spends much of its height on identification and setup. A copyright and version strip precedes the application header. The organisation, namespace and workspace compete with a breadcrumb, user, role, search and prototype status. Identity repeats in the sidebar. The page heading then has another row of controls and a generic description. The version badge and Execute wrap away from the items they qualify. The information icons are useful but appear almost as frequently as the actions themselves.

| Edge render | Visible evidence | Recommended adjustment |
| --- | --- | --- |
| 1600 × 1000 | All six stages fit. Execute wraps to a second row. **Preview this stage** is partly cut off at the bottom. Results are out of sight. | Keep pipeline identity and state together. Place stage preview in the editor toolbar. Move build information to the guide or footer. |
| 1366 × 1800, tall capture | The SQL editor footer is near y=750. A large blank area extends to the bottom of the inspector. Results start near y=1,350 and the two unmatched inputs are reported around y=1,460. | Let editor and results share the central column independently of inspector height. Collapse secondary inspector sections. |
| 1100 × 800 | The Stage settings button provides a useful fallback. Search is clipped at the right, Validation is partial, Output is offscreen and stage names are truncated. | Collapse the sidebar earlier, keep search reachable, show stage position and a labelled all-stages menu. Scroll the selected card into view. |
| 390 × 1000, stress check | Sign out overlaps the title and actions extend beyond the viewport. | Prioritise viewing run outcomes and issues on small displays. If full editing is supported, stack the panels and put account actions in a menu. |

At 1100 pixels the stage strip cuts through Validation, and the search control reaches beyond the header.

The long capture establishes the vertical relationship of editor and results. It is not a measurement of a 768-pixel-high browser. The screenshots hide native scrollbars. Content outside the viewport may be reachable by scrolling.

### Proposed desktop layout

Keep one primary action for the pipeline and another inside the selected stage. Align the results with the editable area. Make the inspector independently collapsible. A single-line outcome should remain visible even when the table is collapsed.

~~~text
Default organisation / default     Demo workspace           Search     Demo User
Daily holdings enrichment   Draft based on v3      Save version    Preview pipeline
Inputs 3    Stages 6    Output CSV                 Review changes    Run options

Pipeline data      1 Load   2 Normalize   3 Join   [4 Calculate]   5 Validate   6 Output
                   Reads NormalizedHoldings, Instruments, FxRates     Show dependencies
Holdings           SQL   Inputs   Parameters (1)      Check SQL    Preview stage   Settings
Instruments        ┌────────────────────────────────────────────────────────────────────┐
FxRates            │ SQL editor                                │ Stage settings          │
                   ├───────────────────────────────────────────┤ Result alias            │
Earlier results    │ Stage 4 · 12 rows · 2 unmatched · Inspect │ Minimum units           │
RawHoldings        │ Rows   Schema   Issues (1)   Lineage      │ More settings           │
NormalizedHoldings │ Result table                              │                         │
EnrichedHoldings   └───────────────────────────────────────────┴─────────────────────────┘
~~~

This example represents the current sample query. A compact **Stage 4 of 6** selector can replace the long strip at smaller widths. When the SQL tab is active, favour **Pipeline data** by default on first use and preserve the user's subsequent choice. Keep an obvious **Add input** route to the Catalogue. An expert should still be able to expand SQL, run Ctrl+Enter and inspect warnings without restoring the entire layout.

## Configuration walkthrough

### 1. Getting from an empty namespace to a usable input

The [first-pipeline workflow test](../../../ui-mockup/js/tests.js#L5563) demonstrates that the sequence works. It already knows the necessary route. A newcomer has to discover it.

| Point in the journey | What the interface asks the user to infer | Better handoff |
| --- | --- | --- |
| Empty Workbench | **New pipeline** is disabled. Guidance names a connection, reader and binding. The person may only know “I have a CSV.” | Offer **Set up my first pipeline**, **Use a catalogue entry** and **Import bundle** where permitted. Keep the binding prerequisite for actual creation. |
| New reader | [New reader](../../../ui-mockup/index.html#L8414) opens the [general format list](../../../ui-mockup/index.html#L13091), which excludes CSV. The Catalogue offers a separate **New CSV provider**. | One **New reader** chooser with CSV, JSON, XML, JDBC and HTTP JSON. Route CSV to its existing editor. |
| Save reader | [CSV](../../../ui-mockup/index.html#L11706) and [other readers](../../../ui-mockup/index.html#L13965) return to the Catalogue. Success means a reusable capability exists. The input still needs to be added. | Keep the saved reader selected. Show **Use Files.Holdings v1 as input** and **Done**. Show the destination workspace and offer to resume setup. |
| Inspect contract | **Add to pipeline** is in the [contract dialog](../../../ui-mockup/index.html#L10949), even before a pipeline exists. | Say **Use as first input** when there is no pipeline. Preserve the explicit version and capability check. |
| Save binding | [Save binding](../../../ui-mockup/index.html#L13843) adds a dataset to a draft. The user is told to save the pipeline, which may not yet exist. | Say **Add input to draft** or **Use input and continue**. Show the next action, **Create pipeline from FirstInput**. |
| New pipeline | The user can copy the current design or start with Source and Output. The latter can still have other bound inputs available. | Show included inputs, selected source, output and inherited settings before creation. Default to a minimal design for a first build. |

Use one short example throughout the journey. **Files.Holdings v1** describes how to read a file. **Position files** identifies where to look. **Holdings** is the name given to this input in the pipeline. **h** is a short SQL reference. **NormalizedHoldings** is the result of a later step. Show the resulting `FROM Holdings AS h` beside the editable names. Plain-language labels can coexist with “provider”, “binding” and “alias” in help and advanced details.

### 2. Readers, connections and samples

**CSV is the best existing setup pattern.** [Source → Records → Map and preview](../../../ui-mockup/index.html#L11400) gives users a concrete object to inspect at each step. The example, file and paste options make experimentation inexpensive. The unquoted null token explanation is particularly useful. Keep the successful-preview condition for saving. Show the reason beside the disabled Save button and link to the step that needs work.

The remaining friction is consistency. Opening an existing [CSV reader starts a copy](../../../ui-mockup/index.html#L11220), while editing a [general reader can create a revision](../../../ui-mockup/index.html#L13917). The difference can create duplicate resources. Label the CSV action **Create copy** until revisions are supported. Show the proposed name, version and existing consumers before confirmation. Validate the category-qualified name as soon as the user leaves the field, before they work through mapping.

| Configuration | Keep | Improve |
| --- | --- | --- |
| JSON | Example, root array or member, range and inference | Show a small data tree, point at the selected array and mark nested fields the reader cannot map. Show why a large integer became text. |
| XML | Explicit row element and namespace support | Suggest the repeating element from the sample. Show a matching row count, a short fragment and where the namespace comes from. |
| JDBC | Table or read-only query, typed parameters, recorded results | Show table fields only in table mode. Pair each placeholder with its value and recorded result. Make “Sample supplied by you” visible beside the result. |
| HTTP JSON | Prepared request, headers and recorded response | Visually separate connection defaults, request settings and simulated response. Show where the effective endpoint, timeout and credential reference come from. |
| Connection | Local validation and explicit endpoint testing are separate. Creating a connection from a binding returns with it selected. | Consolidate the two local validation buttons. Explain why any compatible file connection can serve CSV, JSON or XML. Label credential references consistently with the intended product rule. |

The [general form](../../../ui-mockup/index.html#L13086) exposes **Read sample and map fields** and a footer **Continue to fields**. Both can cause the sample to be read. Selecting **Preview and errors** already runs a preview, then shows **Run configured preview**. Use one primary action per step, name the next result and change the button to **Run again** when it has already happened. Show completed, incomplete and needs-review steps alongside the current position.

When the [format changes](../../../ui-mockup/index.html#L14731), the reader discards settings, sample, mappings and parameters. Before clearing non-empty work, show what will be reset and allow cancellation. Preserve a temporary, session-only copy for Undo. On reopening an editor, distinguish “Your mapping was restored” from “Supply a sample again”. Put **Reload sample** next to the affected input and retain the last accepted sample if replacement fails.

### 3. Making the flow tell the truth

**The sample itself teaches a misleading dependency.** The [stage list](../../../ui-mockup/js/data.js#L122) shows Normalize fields → Join instruments → Calculate exposure. The SQL stage's input property says `EnrichedHoldings`. The [actual SQL](../../../ui-mockup/js/data.js#L6) starts from `NormalizedHoldings` and joins Instruments and FxRates itself. The [SQL stage evaluator](../../../ui-mockup/index.html#L12247) follows the SQL. Changing the visual Join's output fields can therefore leave Calculate exposure unchanged. An apparently successful edit could have no effect on the final result.

For the introductory example, make Calculate exposure read the preceding join result and add FX rates, or remove the redundant join. Use a separate advanced example to teach branches. Keep the strip as an ordered list, with a **Show dependencies** option. Selecting a card should highlight its actual inputs and consumers, name its result and flag any result unused by the path to output. An unused result can still run and fail during a full preview. Explain both facts.

The [Configure pipeline table](../../../ui-mockup/index.html#L13223) shows one Input per stage. That is adequate for a transform. A Join also has a right input and SQL can read several datasets. The Output row is editable alongside **Final result**, and [saving sets Output's input from Final result](../../../ui-mockup/index.html#L13994). A change to the row can appear to be accepted and then be superseded.

* Make **Final result** the single editable selection and mirror it on Output. Explain exactly which dataset the writer receives.
* Show both sides of a join and the resolved SQL dependencies. Link to the relevant stage tab for changes. Avoid offering a selector that cannot change the query.
* Before moving or removing a stage, list affected consumers and suggest a replacement input. Retain the existing result-rename review, which shows affected SQL.
* Rename this page **Pipeline inputs and results** if its scope stays as implemented. Its [validation skips Output](../../../ui-mockup/index.html#L13671). Say “Inputs and stages checked. Review output separately.”

### 4. Mapping and rule authoring

The [field grid](../../../ui-mockup/index.html#L13034) brings inclusion, source, target, type, nullability, trim, empty-to-null, constraints and ordering into one place. The [rules grid](../../../ui-mockup/index.html#L13051) supports useful ordered changes. Keeping the table is important for comparing fields. The hard task is predicting the combined effect of the controls on actual data.

1. **Keep identity in view.** Freeze the field name and column headings. Show a sample input and converted value beside the type. Let a user filter to changed, missing, excluded or failing fields. Summarise hidden value rules on each row.
2. **Teach value semantics with one example.** For a nullable text field with trim and empty-to-null enabled and a missing default of “Unknown”, show that an absent field can receive the default, explicit null stays null and an empty string becomes null. Explain when a later required rule will reject it.
3. **Make rule order observable.** Show the value after each rule for a selected sample record. For example, trimming spaces before testing an empty string can change the outcome. Let the user reorder with labelled up and down controls and undo removal.
4. **Fit the control to the rule.** Offer a list editor for permitted values, retaining JSON entry for bulk use. Show numeric bounds for numbers and length limits for text. Explain row rejection separately from invalid configuration. A missing column needs a mapping fix.
5. **Reduce repetitive changes.** Allow selecting multiple columns to apply trim, type or null handling. Preview the affected columns and exceptions before applying. Preserve individual overrides and provide Undo.

When a user loads a saved mapping or reusable rule, show the version and whether it will be copied or referenced. The [schema picker](../../../ui-mockup/index.html#L12968) and [reusable configuration picker](../../../ui-mockup/index.html#L13180) emphasise names. A maintainer needs to know whether editing a loaded rule will affect a shared definition. Give **Use this version**, **Copy into stage** and **Create revision** distinct meanings wherever those operations are supported.

### 5. Joins and SQL

**Joins merit optional assistance.** [Inputs and settings](../../../ui-mockup/index.html#L13191) asks for a join type and expected relationship before the user has inspected key quality. [Match keys and fields](../../../ui-mockup/index.html#L13072) separates key selection from those decisions. The null-key explanation and editable name-collision suggestions are good. The key selectors show names, leaving the user to work out type compatibility.

Offer **Help me match these datasets**. Show a pair of actual sample records and the type of each candidate key. Ask “Which rows should remain?” and translate the choice into the SQL term, for example “Keep all holdings, even without an instrument · LEFT”. Ask “Can one holding match more than one instrument?” Show which side must be unique for many-to-one, count duplicate and null keys, and show sample matches before selecting output fields. Make composite keys explicit with **AND**. Let users inspect a duplicate, an unmatched record and a collision before applying.

For the supplied data, the explanation should be as concrete as “12 holdings, 10 matched, 2 without an instrument. LEFT keeps all 12.” Only show those figures for the relevant inputs and current sample. If capped, say “No match in this sample” and avoid claiming that an unmatched key is absent from the complete source.

**SQL should stay a direct editor.** Put **Check SQL** and **Preview stage** together on its toolbar. Today Check query is a shield icon in the [results area](../../../ui-mockup/index.html#L8939). Its [handler invokes the configured stage](../../../ui-mockup/index.html#L10090), which resolves inputs and evaluates sample data, despite help describing a check without running it. Separate syntax and reference checks from sample evaluation, or label the current action **Check against sample**. Hide SQL-specific actions on unrelated stages.

The SQL tab, Inputs and result tab, Parameters tab and Stage settings divide one question across four places. Add a compact line such as “3 datasets · 1 parameter · minimumUnits = 0 · result PortfolioExposure”. Link each item to its editor. Flag undeclared inputs and missing parameter values by the offending token. Keep the declaration explicit when suggesting a fix.

**Protect existing work.** Clicking a field inserts a reference, while [Query binding](../../../ui-mockup/index.html#L11082) or [Insert query](../../../ui-mockup/index.html#L11134) can replace the entire query, narrow the input list and clear parameters. A binding action can target the first SQL stage when another kind of stage is selected. Lead with **Preview this input**. Offer **Insert field at cursor**, **Add SQL stage** and **Replace SQL in Calculate exposure** separately. For replacement, show the affected query and parameters with Cancel and Undo.

### 6. Save, leave and return

The model intentionally separates session work, shared resources and immutable pipeline versions. The visible verbs should express that model. This is more important than adding another confirmation dialog.

| Current behaviour | Proposed action or status | Consequence to show |
| --- | --- | --- |
| [Inline Apply](../../../ui-mockup/index.html#L8823), also triggered by [navigation and preview](../../../ui-mockup/index.html#L9860) | **Apply to draft** · **Revert tab changes** | Changes enter this workspace's pipeline draft after validation. |
| [SQL typing](../../../ui-mockup/index.html#L10469) updates the draft immediately | **Draft changed · preview out of date** | The old preview is retained for comparison only. Make the difference from pending tab edits visible. |
| Save binding or apply output | **Add input to draft** · **Apply output to draft** | Name the affected pipeline. Indicate when a new version is still needed. |
| [Save configuration on a pipeline](../../../ui-mockup/index.html#L14008) | **Create pipeline v1** for a new design, **Apply to draft** for an existing one | Creation adds a namespace resource. Editing the existing design leaves it pending Save version. |
| Save a reader, connection or definition | **Register reader** · **Save connection** · **Create revision** | Show the namespace, new version where applicable and existing consumers. |
| [Change execution settings](../../../ui-mockup/index.html#L8903) from Stage settings | **Edit namespace limits** | [Operation settings are shared](../../../ui-mockup/index.html#L7825) across workspaces in the namespace. Show the scope before editing, especially for rejection policy. |
| Save version | **Save pipeline v4 to default** | Show changes since v3 and the last preview status. Saving does not publish business data. |

The [Ctrl+S handler](../../../ui-mockup/index.html#L10682) can open the pipeline version dialog from a full-page reader or definition editor when a pipeline exists. With no pipeline it asks the user to create one. Scope the shortcut to the foreground editor or give a precise local explanation. A user trying to save a schema should never have to dismiss a pipeline dialog.

The current [Back to workspace](../../../ui-mockup/index.html#L14388) can return to a parent editor or to the Workbench, even when the user started in the Catalogue. Use **Back to binding**, **Back to Catalogue** or **Back to Workbench** as appropriate. Distinguish Previous step, Close and Discard. Restore the originating filter, selection, scroll and keyboard focus. When validation blocks leaving, preserve edits and offer **Fix now**, **Keep draft and leave** or **Revert changes**. A partial draft must remain separate from the active pipeline.

The existing [conflict checks](../../../ui-mockup/index.html#L13772) and [separate draft contexts](../../../ui-mockup/index.html#L8056) are worth retaining. A conflict should show the base version, new version, who changed it if known, and a way to compare or copy local edits before reopening. A list of pinned versions alone cannot help someone recover their work. The [handover's damaged-storage warning](HANDOVER.md#outstanding-work) is also relevant. Preserve malformed stored data and offer recovery before startup persistence replaces it.

### 7. Preview, output and operating a run

**A result needs a scope and a time.** On opening the demo the app [previews the first SQL stage](../../../ui-mockup/index.html#L8540). The Workbench [enables Execute using result success](../../../ui-mockup/index.html#L8662). [Editing SQL marks the design dirty](../../../ui-mockup/index.html#L9377) without clearing that result. [Execution](../../../ui-mockup/index.html#L9563) then takes its counts from the displayed result. A user can therefore see a changed query, a successful-looking result and an enabled execution command at once.

Show a permanent result header identifying **stage or full pipeline**, dataset, draft or version, sample age, source coverage and destination outcome. After an edit, switch to “Earlier preview · SQL changed · Preview again”. Keep rows for comparison, clearly marked. On a fresh full preview include Output preparation. For an author using the prototype's preview prerequisite, only evidence matching the design being run should satisfy that prerequisite.

**Do not strand the Operator.** An [Operator can execute but cannot preview](../../../ui-mockup/js/tests.js#L5988). [Opening another saved pipeline](../../../ui-mockup/index.html#L15296) clears the result. Requiring that user to personally preview would make the workflow impossible. Provide a version-specific review and execution path with service-side checks. If an author preview is required by product policy, expose its status and owner without sharing sample rows. Never rely on another person's browser state. FR047 does not require adding an approval process.

**Resolve the sample limit discrepancy.** The inspector says “records per input”. The [settings editor](../../../ui-mockup/index.html#L13113) and [budget calculation](../../../ui-mockup/index.html#L11834) use a shared allowance. In a full preview with a limit of 10, the holdings read can consume all 10 before Instruments or FxRates are read. This can make a working join look broken. Follow [FR013](../../FUNCTIONAL_DESIGN.md#fr013-preview-and-validation) with separate input and final limits inside overall budgets. Until then, show the actual shared limit, records read per source and “sample budget exhausted” separately from “zero records found”.

**Separate the four output actions.**

| Action | What the user should be told |
| --- | --- |
| Export table as CSV | Downloads the displayed sample, regardless of the eventual output format. Include dataset and preview status in the filename. |
| Download prepared XML, JSON or CSV | Uses the [writer's actual settings](../../../ui-mockup/index.html#L13268) on sample rows. For JDBC show the prepared columns and append plan. |
| Export configuration bundle | Transfers design information. Show included versions, missing references and rename conflicts. The [prototype export](../../../ui-mockup/index.html#L9590) selects directly bound providers and connections. Avoid implying it verifies the full dependency set described by FR012. |
| Execute | Review the selected design, namespace, effective engine choice, destination, mode, validation policy and any sampling caveats. Preserve explicit replacement and append warnings. |

Keep the destination unchanged message, sortable rows, schema origins and row lineage. Route a warning directly to affected rows and the responsible stage. The [Issues fallback](../../../ui-mockup/index.html#L8990) can name SQL query when no stage is supplied, [empty results](../../../ui-mockup/index.html#L8985) suggest lowering minimum units and [run detail](../../../ui-mockup/index.html#L9260) says Holdings read for unrelated pipelines. Derive these labels from the operation. A generic “Input records” is safer when the source is unknown.

**Run history must identify what will happen next.** The [repeat handler](../../../ui-mockup/index.html#L10269) passes only the old run ID to a submission using the current Workbench. Rename this prototype action **Run current design** and show its differences, or disable it until [FR039 replay](../../FUNCTIONAL_DESIGN.md#fr039-operation-run-history) is supported. For a true repeat, show the recorded version, target and outcome, request any required runtime values again, and flag duplicate risk for committed or unknown writes. Do not automatically retry. Distinguish cancellation of previews from the intended background job cancellation in FR046.

### 8. Navigation, roles and accessibility

* **Scope.** Keep the active namespace legible when the header compresses. Shorten the organisation or workspace first and reveal the full path on focus. Replace the repeated identity blocks with a compact distinction between “Saving to default” and “Editing in Demo workspace”. On a context change, announce which draft has reopened and which samples need reloading. Keep the organisation tree, protected default namespace and explanations for unavailable deletion.
* **Discovery.** The same pipeline appears in Pipelines, the Definition library and the Workbench. Give each a distinct purpose. Use Pipelines for opening or managing designs, the library for reuse and revisions, and the Workbench for the current draft. In search results show type, namespace, version and the action that will follow. Preserve the existing category counts, collapse state, filters, compact list and search.
* **Permissions.** Disabled controls and role notices are useful. [Permission explanations](../../../ui-mockup/index.html#L7734) often depend on the disabled button's title. Make the reason and alternative reachable by keyboard beside the action. An Editor who cannot register a reader should be able to choose an existing one. A Viewer should see **Inspect**. An Operator should land on version and run details. Avoid presenting a role change as the production remedy.
* **Errors.** Keep the alert summary and add links to the relevant step, field and rule. For example, “Row 7 · units · expected a whole number. Review conversion” should open the mapping with the record selected. Keep sensitive record values out of notifications and history. Explain whether the error blocks applying, saving, previewing or running.
* **Keyboard and assistive technology.** Preserve dialog focus handling, Escape, keyboard resizing and Enter on result rows. [Mapping controls](../../../ui-mockup/index.html#L13041) include repeated checkboxes and selects without individual labels. Provide names such as “Allow null for units”, “Right key 2” and “Move price earlier”. Restore focus to the same control after a redraw or the newly added row. Give related tabs consistent keyboard behaviour and announce preview completion, stale results and blocking errors. Check shortcuts within dialogs and full-page editors.
* **Readability.** Keep the stage selection outline and icon-plus-text status. Increase the prominence of the muted hints that determine correctness, especially version, limits and sample origin. Retain detail on demand for secondary controls. Measure contrast on actual states and test zoom and screen readers before making any accessibility conformance claim.

## Guided setup

### Where guidance pays for itself

| Task | Recommendation | Reason |
| --- | --- | --- |
| First pipeline, new source or reusable input | **Build first. Optional end-to-end assistant** | Spans independent resources and several different save operations. |
| Match two datasets | **Offer a short in-stage assistant** | The user's choice changes which records survive or multiply. A sample can explain the choice. |
| CSV and other readers | **Reuse their existing steps** | They already support sample, configuration and preview. Standardise progress and the handoff. |
| Publish a view, replace a file, append or repeat | **Use a compact review before commitment** | Users need a precise impact summary. Re-entering settings adds little. |
| Schema, mapping, ordered rules, SQL, limits and routine edits | **Keep direct editors** | Frequent changes need rapid comparison, keyboard access, Apply and Undo. |
| Import bundle with conflicts | **Show a conditional review only when needed** | Resolve conflicts together, show remapped references and import atomically. |

### Proposed first-pipeline assistant

Place **Set up a pipeline** in the empty Workbench and alongside New pipeline in Pipelines. With an existing design, retain the current save-or-discard protections. Offer **Guided setup**, **Copy current** and **Open advanced setup**. Opening setup can collect prerequisites before creating the pipeline. Actual creation still requires an explicit input.

| Step | Question and controls | What happens on Continue |
| --- | --- | --- |
| 1 · Choose data | “What do you want to use?” Search available readers and views, create a reader if permitted, or open bundle import. Show the namespace and workspace. | Existing entries go to contract review. New readers use the existing format-specific screens. A bundle follows its own import path. |
| 2 · Review the reader | Confirm version, parameters and columns. For a new reader, collect a sample, map fields and preview. | Register a new reader only after an explicit **Save reader to default**. Show its version and resume setup. Skip registration for existing resources. |
| 3 · Add the input | Choose a compatible connection when required, values, dataset name and optional schema. Suggest an unused alias. Allow creating a connection in place. | Show the exact pinned version and SQL reference. Add the binding to the draft without reading the endpoint. Offer **Add another input**. |
| 4 · Choose the result | Start with a direct transfer. Offer optional transformations, validation, joins and SQL via the existing stage editor. | Show the actual dataset reaching Output. Do not insert an unnecessary processing stage. |
| 5 · Prepare output | Select format, destination, publication mode and mapping. Default file creation to fail if the file exists. Offer **Finish in Workbench**. | Validate the selected destination settings and prepare the sample where available. Keep unresolved output clearly pending. |
| 6 · Review and save | Show the pipeline name, owner, inputs, versions, dependencies, sample coverage, rejected rows, output and warnings. Offer **Preview pipeline** and direct Edit links. | **Create pipeline v1** or **Return to draft**. Keep execution a separate decision. List resources already saved. |

**Example handoff after step 2**

> **Files.Holdings v1 is saved in default.**
>
> You can reuse this reader in other pipelines. It has not yet been added to this one.
>
> **Use as input** · Inspect columns · Finish later

**Behaviour that makes the assistant optional**

1. Use the same draft, permission checks, validation and preview logic as the Workbench. The assistant tracks progress and where to return. It should never maintain a second divergent pipeline.
2. Allow Previous, resume, direct navigation to completed steps and **Continue in Workbench**. Keep edits when returning from a nested connection or reader. Recheck dependent steps after a change and preserve unrelated valid choices.
3. On exit, distinguish saved namespace resources from the unfinished draft. A reader or connection explicitly saved earlier remains available. Never silently remove a shared resource or re-register it on resume.
4. Persist non-sensitive progress per workspace and namespace. After a restart request fresh sample data where needed. A failed replacement sample leaves the last accepted sample intact for that session.
5. Skip inapplicable steps. A published view uses its declared dependencies. An Editor can reuse a reader. When no usable reader exists, say that a Publisher or Administrator must register one and allow the user to return later.
6. Do not require a tutorial before editing. Keep the demo for exploration, and offer a single relevant scenario or help topic at the point of difficulty.

## Delivery and evaluation

### Recommended order

1. **Make current actions reliable.** Address 01–05. Add regression cases for stale results, direct query replacement, conflicting final-result choices, multi-source limits and repeat with another pipeline open. Ensure a real execution could never be confused with a demonstration.
2. **Improve the existing route.** Unify the reader chooser, add **Use as input** after saving, name the save target, surface preview status and bring errors back to fields. Fix the laptop-width layout and keyboard regressions in this pass. These improvements benefit every user and form a baseline for testing the assistant.
3. **Prototype the assistant with the same editors.** Start with an empty namespace, a reusable reader and a CSV sample. Exercise early exit, missing privileges, a lost sample and a failed validation. Add guided joins after observing where people struggle with key selection and row retention.
4. **Scale up.** Test long stage names, 25 stages, 100-column mappings, large catalogues, reused versions and conflicting revisions. Prioritise bulk editing and comparisons based on observed effort.

### Moderated evaluation plan

Recruit integration maintainers who are new to Unify, experienced SQL users and operators. Include people who rely on keyboard navigation or magnification. First observe without the demo or instructions that name the controls. Compare the improved direct path and the assistant using equivalent datasets, alternating the order. Record whether participants can predict the outcome before they click.

| Task prompt | Observe | Success criterion |
| --- | --- | --- |
| “Bring in this CSV and prepare a JSON file. Leave the destination untouched.” | First click, time to first valid preview, backtracking, duplicate readers | A saved or clearly identified draft, correct JSON sample and no execution |
| “Use an existing reader in another workspace and explain what will be shared.” | Connection choice, binding, version and reload behaviour | Correct version and input, no re-registration, correct explanation of samples versus settings |
| “Keep every holding, including those with no instrument. Explain the missing names.” | Join type, relationship, path to SQL and warning discovery | Identifies the two unmatched sample records, preserves 12 holdings and recognises limits of the sample |
| “Change the filter and tell me whether these results include the change.” | Recognition of stale rows and stage versus pipeline preview | Re-previews the right scope and identifies the dataset and version |
| “Fix a bad units value, then return to your previous task.” | Whether the error identifies the record, field and remedy | Fixes the cause without losing other edits or weakening validation unintentionally |
| “Another workspace saved first. Preserve your changes.” | Conflict comprehension and recovery | Retains both versions of the work without overwriting the newer design |
| “Investigate an abandoned append while another pipeline is open.” | Whether the operator checks version, target and duplicate risk | Correctly identifies the original and pauses when the destination outcome is unknown |

Compare unassisted completion, wrong turns, lost changes, time to first useful preview, help requests and inaccurate explanations. Treat any wrong-target execution, silent loss of work or mistaken belief that a preview committed data as a release concern. Retain guided setup if it improves first-time completion without slowing repeat edits. These are proposed evaluation criteria, not measured outcomes.

## Evidence and limits

The review used the current working copy, including the Organisation sidebar section. The project documents were consulted before the assessment.

* [Functional design](../../FUNCTIONAL_DESIGN.md#user-workflows) supplies user goals, UC02–UC13 and the behavioural requirements, especially [FR047](../../FUNCTIONAL_DESIGN.md#fr047-configuration-user-interface) and AC63–AC83.
* [Technical design](../../TECHNICAL_DESIGN.md#ownership-design-workspaces-and-drafts) describes ownership, dependency resolution, samples and [run reconstruction](../../TECHNICAL_DESIGN.md#run-history). These contracts informed recommendations for the future service.
* [UI mockup guide](UI_MOCKUP.md#configuration-review) describes the intended screen journeys. The [handover](HANDOVER.md#documentation-review) flags documentation drift. Where descriptions disagree, current screen markup, event handlers and tests establish prototype behaviour.
* [Task history](tasks.md) and the [older performance and JDBC notes](Are_there_any_performance_considerations.md) provide implementation history. They were not used as current interface requirements.

**Visual evidence** comes from four isolated headless Edge renders of the opening Workbench. Direct native Edge window capture failed, so other screens and interactions were assessed by tracing the [application](../../../ui-mockup/index.html#L7346), [example data](../../../ui-mockup/js/data.js), [automated demo scenarios](../../../ui-mockup/index.html#L16323) and [workflow tests](../../../ui-mockup/js/tests.js). The repository's [test runner](../../../scripts/run-ui-mockup-tests.ps1) passed 66 logic and 351 UI tests, 417 in total. They demonstrate that scripted paths work under their assertions. They do not measure discoverability, comprehension or visual usability.

This is an expert inspection. There were no participant sessions, live connector tests, production writes, screen-reader trials or formal accessibility audit. Recommendations about likely confusion and relative difficulty are hypotheses for the evaluation above. The review does not change the application.
