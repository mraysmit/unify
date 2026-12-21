(function (createBrowser) {
  if (typeof module !== "undefined") module.exports = createBrowser();
  else UnifyModules.define("browser", [], createBrowser);
})(function createBrowser() {
  "use strict";

  return { createFiles, createDriver, createScenarios };

  function createFiles(host, schedule, onDownload) {
    "use strict";
    const selections = new Map();
    let id = 0;
    function release(key) {
      const previous = selections.get(key);
      selections.delete(key);
      previous?.pending?.abort();
    }
    function select(key, file) {
      release(key);
      if (!file) return null;
      const metadata = { key, id: ++id, name: file.name, size: file.size };
      selections.set(key, { file, id, pending: null });
      return metadata;
    }
    function current(selection) {
      const item = selections.get(selection?.key);
      if (!item || item.id !== selection.id) throw Error("Selection expired.");
      return item;
    }
    function reader(selection) {
      const item = current(selection);
      const source = new host.FileReader();
      const port = {
        abort() {
          if (item.pending !== port) return;
          item.pending = null;
          source.abort();
        },
        readAsText(metadata, encoding) {
          if (current(metadata) !== item) throw Error("Selection expired.");
          item.pending?.abort();
          item.pending = port;
          function finish(ok) {
            if (item.pending !== port) return;
            item.pending = null;
            if (ok) {
              port.result = source.result;
              port.onload?.();
            } else port.onerror?.();
          }
          source.onload = () => finish(true);
          source.onerror = () => finish(false);
          try { source.readAsText(item.file, encoding); }
          catch (error) {
            if (item.pending !== port) throw error;
            finish(false);
          }
        },
      };
      return port;
    }
    async function text(selection) {
      const value = await current(selection).file.text();
      current(selection);
      return value;
    }
    function download(name, text, type) {
      if (onDownload?.(name, text, type)) return;
      const link = host.document.createElement("a");
      const url = host.URL.createObjectURL(new host.Blob([text], { type }));
      try {
        link.href = url;
        link.download = name;
        link.style.display = "none";
        host.document.body.appendChild(link);
        link.click();
      } finally {
        link.remove();
        schedule(() => host.URL.revokeObjectURL(url), 1000);
      }
    }
    function dispose() {
      for (const key of selections.keys()) release(key);
    }
    return { select, release, reader, text, download, dispose, isCurrent: file => selections.get(file.key)?.id === file.id };
  }

  function createDriver(ports) {
    "use strict";
    const { demo, STOP, $$, panel, pointer, bubble, $, caption } = ports;
    async function wait(ms) {
      let left = ms * demo.speed;
      do {
        if (demo.stop) throw STOP;
        await new Promise((r) => setTimeout(r, Math.min(40, Math.max(0, left))));
        if (!demo.paused) left -= 40;
      } while (left > 0 || demo.paused);
    }
    // Timeouts count only time that is not paused.
    async function until(test, what, ms = 6000) {
      let waited = 0;
      while (!test()) {
        if (demo.stop) throw STOP;
        if (waited > ms) throw new Error("Timed out waiting for " + what);
        await new Promise((r) => setTimeout(r, 40));
        if (!demo.paused) waited += 40;
      }
    }
    const shown = (e) => !!e && e.isConnected && e.getClientRects().length > 0;
    async function find(target, what) {
      let waited = 0;
      for (;;) {
        if (demo.stop) throw STOP;
        // A selector can match a hidden copy first (the stage settings
        // panel is hidden on narrow screens and shown in a dialog), so take
        // the first match that is shown.
        const e = typeof target === "function" ? target() : $$(target).find(shown);
        if (shown(e)) return e;
        if (waited > 5000) throw new Error("Couldn't find " + (what || target));
        await new Promise((r) => setTimeout(r, 60));
        if (!demo.paused) waited += 60;
      }
    }
    async function point(e) {
      e.scrollIntoView({ block: "nearest", inline: "nearest" });
      await wait(60);
      const r = e.getBoundingClientRect(),
        x = r.left + Math.min(r.width / 2, 36),
        y = r.top + Math.min(r.height / 2, 18),
        duration = Math.max(40, 450 * demo.speed);
      // Keep the action visible, including controls in the lower-left data browser.
      const box = panel().getBoundingClientRect();
      if (x >= box.left - 12 && x <= box.right + 12 && y >= box.top - 12 && y <= box.bottom + 12) {
        panel().classList.toggle("dock-right", x < window.innerWidth / 2);
        panel().classList.toggle("dock-top", y > window.innerHeight / 2);
      }
      pointer().style.transition = `left ${duration}ms ease, top ${duration}ms ease`;
      pointer().classList.toggle("flip", x > window.innerWidth - 320);
      pointer().style.left = x + "px";
      pointer().style.top = y + "px";
      await wait(duration / Math.max(demo.speed, 0.01) + 40);
      e.classList.add("demo-target");
      setTimeout(() => e.classList.remove("demo-target"), Math.max(250, 900 * demo.speed));
    }
    async function click(target, what) {
      const e = await find(target, what);
      bubble("Click: " + (what || e.textContent.trim() || "control"));
      await point(e);
      pointer().classList.remove("clicking");
      void pointer().offsetWidth;
      pointer().classList.add("clicking");
      e.click();
      await wait(380);
    }
    // Shows the text being typed, then fires one input and one change
    // event, as a user finishing a field would.
    async function type(target, text, what) {
      const e = await find(target, what);
      bubble("Type " + (what ? what + ": " : "") + text);
      await point(e);
      e.focus();
      e.value = "";
      for (const ch of String(text)) {
        e.value += ch;
        await wait(35);
      }
      e.dispatchEvent(new Event("input", { bubbles: true }));
      e.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(250);
    }
    // Stage settings sit in a side panel on wide screens and in a dialog
    // on narrow ones (1200 pixels or less). run receives the field id
    // prefix in use, "#panel-" or "#dialog-".
    async function stageSettings(run) {
      const inDialog = !shown($(".inspector"));
      if (inDialog) await click('[data-action="stage-settings"]', "Stage settings");
      await run(inDialog ? "#dialog-" : "#panel-");
      if (inDialog && shown($('.modal [data-action="close-modal"]')))
        await click('.modal [data-action="close-modal"]', "Done");
    }
    async function choose(target, value, what) {
      const e = await find(target, what);
      const label = e.options
        ? [...e.options].find((o) => o.value === value)?.textContent || value
        : value;
      bubble("Choose " + (what ? what + ": " : "") + label);
      await point(e);
      e.value = value;
      e.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(380);
    }
    // The context selectors sit in the header's context menu: open it,
    // then choose.
    async function switchContext(target, value, what) {
      if ($("#context-menu")?.hidden)
        await click(".context-switch", "Context menu");
      await choose(target, value, what);
    }
    async function say(text) {
      caption(text);
      await wait(1100);
    }
    async function reveal(target, text) {
      const el = await find(target, text);
      bubble("");
      await point(el);
      await say(text);
    }

    return { wait, until, shown, find, point, click, type, stageSettings, choose, switchContext, say, reveal };
  }

  function createScenarios(ports) {
    "use strict";
    const { say, click, saved, choose, type, check, $, $$, previewDone, rows, stageSettings, reveal, activeElement, shown, captureDownload, until, bubble, point, find, switchContext } = ports;
    const SCENARIOS = [
      {
        id: "guided",
        title: "Build a CSV-to-JSON pipeline with Guided setup",
        run: async () => {
          await say("Start in Pipelines. Guided setup uses the same editors as the Workbench.");
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          const pipelines = () => saved().definitions.filter(d => d.kind === "Pipeline");
          const before = pipelines().length;
          await click('[data-action="setup-start"]', "Guided setup");
          await click('[data-action="config-new-provider"]', "New reader");
          await choose('[data-config-field="format"]', "CSV", "Source format");
          await say("Load three holdings from the built-in CSV file. Check the records and mapping before registering the reader.");
          await click('[data-action="csv-example"]', "Load example");
          await type("#csv-provider-name", "Files.DemoHoldings", "Catalogue name");
          await click('[data-action="csv-read"]', "Read CSV");
          await click('[data-action="csv-map"]', "Map columns");
          await click('[data-action="csv-preview"]', "Preview mapping");
          check("The checked CSV mapping can be saved", () => !$('[data-action="csv-save"]').disabled);
          await click('[data-action="csv-save"]', "Save provider");
          check("The catalogue offers the new reader directly", () => $(".next-step").textContent.includes("Files.DemoHoldings"));
          await say("Use that exact reader version as the first input. The binding gives it a name in this pipeline.");
          await click('.next-step [data-action="bind-provider"]', "Use as first input");
          await type("#binding-name", "Positions", "Logical dataset name");
          await type("#binding-alias", "pos", "SQL alias");
          await click('[data-action="confirm-binding"]', "Add input to draft");
          check("Read input and Prepare output are a draft", () => $$(".stage-card").length === 2 && pipelines().length === before);
          await say("Pause at Choose result. The reader is saved and the pipeline is still a draft.");
          await click('.setup-bar [data-action="setup-pause"]', "Finish later");
          check("The workspace remembers step four", () => /Paused.*Step 4/.test($(".setup-bar").textContent));
          await click('.setup-bar [data-action="setup-step"]', "Resume setup");
          await say("Pass the input rows straight through to a new JSON file. Review the destination and preview all stages.");
          await click('.setup-bar [data-step="5"]', "Prepare output");
          await click('[data-action="config-save"]', "Apply output to draft");
          check("The review names the pinned input and create-new destination", () =>
            /Positions v1.*output.json.*JSON.*CREATE_NEW/.test($(".setup-bar").textContent));
          await click('.setup-bar [data-action="run-pipeline"]', "Preview full pipeline");
          await previewDone();
          check("All three sample rows are ready before saving", () => rows() === 3 && pipelines().length === before);
          await say("Save the first version now. This stores the configuration without writing a file.");
          await click('.setup-bar [data-action="save-version"]', "Create pipeline v1");
          await type("#save-name", "Daily positions to JSON", "Pipeline name");
          await click('[data-action="confirm-save"]', "Create pipeline v1");
          const design = saved();
          check("Exactly one new pipeline was saved at v1", () =>
            pipelines().length === before + 1 && design.name === "Daily positions to JSON" && design.version === 1);
          check("Resuming kept one reader and one binding", () =>
            design.providers.filter(p => p.name === "Files.DemoHoldings").length === 1 && design.bindings.length === 1);
          check("The saved destination is a new JSON file", () =>
            design.output.format === "JSON" && design.output.mode === "CREATE_NEW" && !$(".setup-bar"));
        },
      },
      {
        id: "preview",
        title: "Preview a pipeline on sample data",
        run: async () => {
          await say("The opening sample shows twelve holdings. Watch what happens when we change an input.");
          check("The preview strip identifies the opening sample", () => /Opening sample.*12 rows/.test($(".preview-strip").textContent));
          check("The pipeline has six stages", () => $$(".stage-card").length === 6);
          await say("Change the query parameter to holdings of at least 100 units.");
          await stageSettings((at) => type(at + "minimum-units", "100", "Minimum units"));
          await reveal(".preview-strip", "The old rows are still visible. Export and execution are unavailable until the result is current.");
          check("Changing a parameter marks the earlier preview", () =>
            /Earlier preview/.test($(".preview-strip").textContent) &&
            $('[data-action="export-csv"]').disabled && $('[data-action="execute-pipeline"]').disabled);
          await say("Preview all six stages to update the counts without publishing any data.");
          await click('[data-action="run-pipeline"]', "Preview pipeline");
          await previewDone();
          check("Ten holdings meet the threshold", () => rows() === 10);
          check("The full preview makes execution review available", () =>
            /Full pipeline/.test($(".preview-strip").textContent) && !$('[data-action="execute-pipeline"]').disabled);
        },
      },
      {
        id: "limits",
        title: "Read capped samples and trace dependencies",
        run: async () => {
          await say("Set a separate limit for each input and for the result table. These settings apply to the namespace.");
          await click('[data-action="config-runtime"]', "Limits");
          await type('[data-config-setting="previewLimit"]', "10", "Preview rows per input");
          await type('[data-config-setting="resultLimit"]', "5", "Final preview rows");
          await click('[data-action="config-save"]', "Save namespace limits");
          await say("Use the stage picker to trace the visual join into the SQL query.");
          await choose("#stage-picker", "join", "Go to stage");
          await click(".stage-summary summary", "Dependencies");
          check("Calculate exposure consumes the join", () => /Calculate exposure/.test($(".stage-summary details").textContent));
          await choose("#stage-picker", "query", "Go to stage");
          check("SQL reads EnrichedHoldings and FxRates", () => /EnrichedHoldings.*FxRates/.test($(".stage-summary").textContent));
          await click('.preview-strip [data-action="preview-stage"]', "Preview stage");
          await previewDone();
          await reveal(".sample-coverage", "Each input gets its own allowance. Two holdings fell outside the sample, so missing matches are provisional.");
          const coverage = $(".sample-coverage").textContent;
          check("The input counts are 10 holdings, 10 instruments and 6 rates", () =>
            /Holdings 10 of 12.*Instruments 10 of 10.*FxRates 6 of 6/.test(coverage));
          check("Only five results are shown and the cap is explained", () =>
            rows() === 5 && /Result capped at 5/.test(coverage) && /provisional/.test(coverage));
          check("A stage sample cannot authorise a draft execution", () => $('[data-action="execute-pipeline"]').disabled);
        },
      },
      {
        id: "recovery",
        title: "Keep and recover a failing validation rule",
        run: async () => {
          await say("Inspect the selected sample record as each validation rule runs. Try a minimum that no holding meets.");
          await choose("#stage-picker", "validate", "Go to stage");
          await click('[data-action="config-section"][data-section="fields"]', "Rules");
          const rule = '[data-config-list="rules"][data-index="3"]';
          const value = rule + '[data-key="value"]';
          await choose(rule + '[data-key="operation"]', "min", "Minimum value");
          await type(value, "1000000", "Minimum units");
          await reveal('.field-sample[data-sample-row="3"]', "The sample flags the minimum next to the units rule. Apply checks the full sample.");
          check("The failing rule is flagged in the sample", () =>
            /below 1000000/.test($('.field-sample.invalid[data-sample-row="3"]').textContent));
          await click('.inline-apply [data-action="config-save"]', "Apply to draft");
          check("Apply identifies the record and field", () => /Record 1, units/.test($(".inline-config .config-error").textContent));
          await click('[data-action="fix-edits"]', "Fix now");
          check("Fix now focuses the failing minimum", () => activeElement() === $(value));
          await say("Leave the invalid rule out of the pipeline and keep the edit to finish later.");
          await click('[data-action="park-edits"]', "Keep draft and leave");
          await click('[data-action="resume-edits"]', "Resume edits");
          check("The exact value is still editable", () => $(value).value === "1000000");
          await say("Correct the minimum and apply it. Preview the validation stage to verify all twelve holdings.");
          await type(value, "0", "Minimum units");
          check("The revised value passes on the selected row", () =>
            $('.field-sample[data-sample-row="3"]').textContent.includes("→") && !$(".field-sample.invalid"));
          await click('.inline-apply [data-action="config-save"]', "Apply to draft");
          check("The corrected rule is applied", () => !$(".inline-config .config-error") && $('.inline-apply [data-action="config-save"]').disabled);
          await click('.preview-strip [data-action="preview-stage"]', "Preview stage");
          await previewDone();
          check("All twelve sample holdings pass", () => rows() === 12 && /Stage preview/.test($(".preview-strip").textContent));
        },
      },
      {
        id: "reader",
        title: "Configure a reader from a sample",
        run: async () => {
          await say("A reader describes how to read a source. Start a new JSON reader from the catalogue.");
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          await click('[data-action="config-new-provider"]', "New reader");
          await choose('[data-config-field="format"]', "JSON", "Source format");
          await type("#provider-name", "Files.DemoRates", "Catalogue name");
          await say("Map two rates. The currency codes have spaces that we can remove before saving.");
          await type('[data-config-field="fileName"]', "rates.json", "Sample filename");
          await type("#config-source-text", '[{"code":" GBP ","rate":1.2},{"code":" EUR ","rate":1.1}]', "Sample records");
          await click('[data-action="config-analyze"]', "Read sample and map fields");
          check("The sample's fields are mapped", () => $$(".config-fields tbody tr").length > 0);
          const trim = '[data-config-column="trim"][data-index="0"]';
          const nullable = '[data-config-column="nullable"][data-index="0"]';
          if ($(nullable).checked) await click(nullable, "Require a currency code");
          await click(trim, "Trim spaces");
          await choose('[data-grid="record"]', "2", "Sample record");
          await choose('[data-grid="filter"]', "changed", "Show fields");
          await reveal('[data-sample-row="0"]', "The second currency code is trimmed. The Changed filter leaves only the edited field.");
          check("The selected record shows the trimmed code", () =>
            /→ EUR$/.test($('[data-sample-row="0"]').textContent) && $("[data-grid-count]").textContent === "1 of 2");
          await say("Review a bulk change to the visible fields, then undo it to keep the original requirement.");
          await click('[data-action="bulk-nullable"]', "Allow nulls in visible fields");
          check("The review lists just one field", () => /1 fields?/.test($(".modal").textContent));
          await click('[data-action="confirm-replacement"]', "Allow nulls");
          check("The visible field now allows nulls", () => $(nullable).checked);
          await click('[data-action="undo-edit"]', "Undo replacement");
          check("Undo restores the requirement and keeps the trim", () => !$(nullable).checked && $(trim).checked);
          await click('[data-action="config-section"][data-section="preview"]', "Preview and errors");
          check("The configured preview passes", () => /Configured preview passed/.test($(".config-main").textContent));
          await say("Save it. The reader carries no connection: each binding chooses one.");
          await click('[data-action="config-save"]', "Register reader");
          const reader = () => saved()?.providers?.find((p) => p.name === "Files.DemoRates");
          check("The reader is in the catalogue", () => !!reader() && /Files\.DemoRates/.test($("#provider-directory").textContent));
          check("The reader names no connection", () =>
            !("defaultConnection" in reader()) && !("connectionId" in reader().sourceConfiguration),
          );
        },
      },
      {
        id: "bind",
        title: "Bind a reader and preview its data",
        run: async () => {
          await say("Catalogue entries become pipeline data only through an explicit binding.");
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          await click('[data-action="provider-detail"][data-id="instruments-reader"]', "Inspect contract");
          await click('[data-action="bind-provider"]', "Add to pipeline");
          await say("The binding names the dataset and its SQL alias, and chooses the connection to read through.");
          await type("#binding-name", "DemoInstruments", "Logical dataset name");
          await type("#binding-alias", "di", "SQL alias");
          await choose("#config-connection", "reference-files", "Connection");
          await click('[data-action="confirm-binding"]', "Add input to draft");
          check("Pipeline data shows the binding with its pinned version", () =>
            /DemoInstruments.*pinned v\d/s.test($("#explorer-items").textContent),
          );
          const original = $("#sql-editor").value;
          async function inspect() {
            if (!shown($(".explorer"))) await click('[data-action="catalog-mobile"]', "Catalogue");
            await click(() => $$('[data-action="source-detail"]').filter(shown).at(-1), "Inspect binding");
          }
          await say("Preview the input by itself. This leaves the existing SQL and Workbench result intact.");
          await inspect();
          await click('.modal [data-action="preview-binding"]', "Preview input");
          check("The input sample contains ten records", () =>
            $$('table[aria-label="Input sample"] tbody tr').length === 10 && $("#sql-editor").value === original);
          await click('.modal [data-action="close-modal"]', "Done");
          await say("Review the proposed replacement. Accept it, then undo to restore the query and its parameter.");
          await inspect();
          await click('.modal [data-action="use-source"]', "Replace SQL");
          check("The review names the query and its parameter count", () => /Calculate exposure.*1 parameters/s.test($(".modal").textContent));
          await click('[data-action="confirm-replacement"]', "Replace");
          check("The new SQL reads the added binding", () => /FROM DemoInstruments/.test($("#sql-editor").value));
          await click('[data-action="undo-edit"]', "Undo replacement");
          check("The original query is back", () => $("#sql-editor").value === original);
          await say("Keep both queries by adding a separate SQL stage. Preview just that stage.");
          await inspect();
          await click('.modal [data-action="add-binding-query"]', "Add SQL stage");
          await click('.preview-strip [data-action="preview-stage"]', "Preview stage");
          await previewDone();
          check("The seventh stage previews ten instruments", () => $$(".stage-card").length === 7 && rows() === 10);
          check("The destination is unchanged", () => /Destination unchanged/.test($(".results-summary").textContent));
        },
      },
      {
        id: "join-sql",
        title: "Join datasets and edit the query",
        run: async () => {
          await say("Select the join stage: its key pairs, join type and output fields are tabs in the stage editor.");
          await click('[data-action="select-stage"][data-id="join"]', "Join instruments");
          check("The join is configured on the workbench", () => !!$(".workbench .inline-config"));
          await click('[data-action="config-section"][data-section="fields"]', "Match keys and fields");
          check("A colliding right-side field gets an editable suggested name", () =>
            $$('[data-config-list="projection"][data-key="name"]').some((input) => input.value === "right_isin"),
          );
          await click(".sample-help summary", "Help me match records");
          await say("An inner join keeps only matching records. Compare its count with a left join on the same keys.");
          const keep = '.sample-help [data-config-setting="joinType"]';
          await choose(keep, "INNER", "Rows to keep");
          check("The inner join would produce ten rows", () => /10 output rows/.test($(".sample-help").textContent));
          await choose(keep, "LEFT", "Rows to keep");
          await reveal(".sample-help .config-grid", "Keeping all holdings gives twelve rows. The two unmatched keys show which instruments need attention.");
          check("The left join retains both unmatched holdings", () => /2 unmatched.*12 output rows/s.test($(".sample-help").textContent));
          await click('.inline-apply [data-action="config-save"]', "Apply to draft");
          await click('.preview-strip [data-action="preview-stage"]', "Preview stage");
          await previewDone();
          check("The two unmatched holdings are reported", () =>
            /2 input records did not match/.test($(".results-card").textContent),
          );
          await click('.preview-strip [data-action="inspect-issues"]', "Issues");
          check("Issues identifies the source of the warning", () => /Join instruments.*2 left records/s.test($("#result-content").textContent));
          await say("In the SQL stage, insert a field from the data browser, then check the query.");
          await click('[data-action="select-stage"][data-id="query"]', "Calculate exposure");
          await click('[data-action="explorer-tab"][data-tab="pipeline"]', "Pipeline data");
          await click('[data-action="insert-field"][data-source="holdings"][data-field="price"]', "price");
          check("The field reference is inserted", () => /h\.price/.test($("#sql-editor").value));
          await click('[data-action="validate-query"]', "Check against sample");
          check("The local checks pass", () => /checks passed/.test($("#query-status").textContent));
          await say("Rename an earlier result: later queries are updated through the parser, and the changes are shown.");
          await click('[data-action="select-stage"][data-id="join"]', "Join instruments");
          await stageSettings(async (at) => {
            await type(at + "stage-output", "CleanHoldings", "Result alias");
            check("The updated query is shown", () => {
              const text = $(".modal").textContent;
              return /Queries updated/.test(text) && /FROM CleanHoldings AS h/.test(text);
            });
            await click('.modal [data-action="close-modal"]', "Done");
          });
        },
      },
      {
        id: "output",
        title: "Prepare output and download a preview sample",
        run: async () => {
          await say("Configure the output on its tabs: choose a format, then review exactly what would be written.");
          await click('[data-action="select-stage"][data-id="output"]', "Publish output");
          await choose('[data-config-setting="format"]', "JSON", "Output format");
          await click('[data-action="review-output"]', "Review output");
          check("The serialized JSON is shown", () => /^\s*\[/.test($(".config-serialized").textContent));
          const runsBefore = saved().runs.length;
          await say("Download the prepared sample. It is named as a preview and changes no destination.");
          const file = await captureDownload(() =>
            click('[data-action="config-download"]', "Download prepared JSON"),
          );
          check("The download is named as a preview sample", () => file.name.startsWith("preview-"));
          check("It holds the prepared records", () => {
            const records = JSON.parse(file.text);
            return Array.isArray(records) && records.length > 0;
          });
          check("No execution was started", () => saved().runs.length === runsBefore);
        },
      },
      {
        id: "discard",
        title: "Save or discard before starting a new pipeline",
        run: async () => {
          await say("Edit the pipeline, then start a new one: Unify asks what to do with the unsaved changes.");
          await stageSettings((at) => type(at + "stage-name", "Calculate exposure (draft)", "Stage name"));
          check("The pipeline shows unsaved changes", () => /Unsaved changes/.test($(".page-heading").textContent));
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          await click('[data-action="new-pipeline"]', "New pipeline");
          check("Unify asks to save or discard", () =>
            /Save or discard your changes/.test($(".modal").textContent),
          );
          await click('[data-action="discard-pipeline-draft"]', "Discard changes");
          check("The new pipeline opens", () => /Configure pipeline/.test($("h1").textContent));
          await click('[data-action="config-back"]', "Back to workspace");
          check("The discarded edit is gone", () => $("#panel-stage-name").value === "Calculate exposure");
        },
      },
      {
        id: "engine",
        title: "Let Unify choose the engine",
        run: async () => {
          await say("Unify can choose SQLite or DuckDB automatically, from use cases measured in testing.");
          await choose("#engine-select", "Automatic", "Execution engine");
          await click('[data-action="run-pipeline"]', "Preview pipeline");
          await previewDone();
          check("SQLite is chosen for this small, join-heavy pipeline", () =>
            /Automatic → SQLite \(SEL-04\)/.test($(".summary-items").textContent),
          );
          await say("Run history records how the engine was chosen.");
          await click('[data-action="navigate"][data-view="runs"]', "Run history");
          await click(".list-table tbody tr", "the latest run");
          check("The run records the matched use case", () =>
            /Automatic: SEL-04/.test($("[data-engine-selection]").textContent),
          );
          await click('[data-action="close-modal"]', "Close");
        },
      },
      {
        id: "execute",
        title: "Execute as a background job",
        run: async () => {
          await say("Executing submits a background job: it is queued, runs, then completes.");
          await click('[data-action="run-pipeline"]', "Preview pipeline");
          await previewDone();
          await click('[data-action="execute-pipeline"]', "Execute");
          await say("Check the version, destination and write mode before submission. The row counts come from the preview.");
          check("The review identifies the saved pipeline, file and mode", () =>
            /Daily holdings enrichment.*v3.*holdings-enriched.csv.*CREATE_NEW/s.test($(".modal").textContent));
          await click('[data-action="confirm-execution"]', "Submit simulation");
          check("The job is submitted and recorded as an execution", () => saved().runs[0].kind === "Execution");
          await click('[data-action="navigate"][data-view="runs"]', "Run history");
          const latest = () => $(".list-table tbody tr")?.textContent;
          check("Run history shows it queued", () => /Execution.*Queued/s.test(latest()));
          await say("A worker picks it up: the run is now Running.");
          await until(() => /Execution.*Running/s.test(latest()), "the job to start running", 20000);
          check("Run history shows it running", () => /Execution.*Running/s.test(latest()));
          await until(() => /Execution.*Completed/s.test(latest()), "the job to complete", 20000);
          check("Run history shows the completed execution", () => /Execution.*Completed/s.test(latest()));
          const original = saved().runs[0];
          await say("Open another design, then repeat the first run from history. The original target must stay pinned.");
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          await click('[data-action="new-pipeline"]', "New pipeline");
          await type("#new-pipeline-name", "Alternate design", "Pipeline name");
          await click('[data-action="config-save"]', "Create pipeline v1");
          check("Another design is open", () => saved().name === "Alternate design");
          await click('[data-action="navigate"][data-view="runs"]', "Run history");
          await click(".list-table tbody tr", "Completed execution");
          await click('[data-action="repeat-run"]', "Repeat original run");
          await say("Check the duplicate-write warning. This repeat is simulated and uses the original design.");
          check("The repeat review names the original job and warns of duplicate records", () =>
            $(".modal").textContent.includes(original.id) && /duplicate records/.test($(".modal").textContent));
          await click('[data-action="confirm-execution"]', "Submit simulation");
          check("The repeat is a new run that names the original", () => saved().runs[0].repeatOf === saved().runs[1].id);
          check("The repeat used the original pipeline", () => saved().runs[0].name === original.name && saved().runs[0].version === original.version);
        },
      },
      {
        id: "connections",
        title: "Validate a connection, then test it",
        run: async () => {
          await click('[data-action="navigate"][data-view="sources"]', "Connections");
          await click('[data-action="new-source"]', "New connection");
          await type("#new-source-name", "Rates API", "Connection name");
          await choose("#new-source-format", "HTTP JSON", "Connector");
          await type("#new-source-location", "https://example.invalid/rates", "Base URL");
          await say("Validate settings checks the syntax without contacting anything.");
          await click('[data-action="config-validate-connection"]', "Validate settings");
          check("Validation runs no live test", () => !$("[data-connection-test]"));
          await say("Testing is a separate, explicit step. This host name does not resolve.");
          await click('[data-action="config-test-connection"]', "Test connection");
          check("An unresolvable host is reported as unreachable", () =>
            /UNREACHABLE/.test($("[data-connection-test]").textContent),
          );
          await type("#new-source-location", "https://rates.example.com/v1", "Base URL");
          await click('[data-action="config-test-connection"]', "Test connection");
          check("By default only the handshake is tested", () =>
            /no request sent/.test($("[data-connection-test]").textContent),
          );
          await click('[data-action="config-test-connection-get"]', "Test with GET request");
          check("A GET is sent only when asked, and its body is not read", () =>
            /body was not read/.test($("[data-connection-test]").textContent),
          );
        },
      },
      {
        id: "catalogue",
        title: "Find a provider in the catalogue",
        run: async () => {
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          await say("Providers are grouped by category. Switch to the compact list and search.");
          await click('[data-action="catalogue-mode"][data-mode="list"]', "List view");
          await type("#provider-search", "Holdings", "Search providers");
          check("Search finds the holdings reader", () => /Files\.Holdings/.test($("#provider-directory").textContent));
        },
      },
      {
        id: "roles",
        title: "What each role can do",
        run: async () => {
          await say("Switch roles to see what each may do. A Viewer can only look.");
          await choose("#role-select", "Viewer", "Role");
          check("A Viewer cannot preview or execute", () =>
            $('[data-action="run-pipeline"]').disabled && $('[data-action="execute-pipeline"]').disabled,
          );
          check("A Viewer cannot save a version", () => $('[data-action="save-version"]').disabled);
          check("A notice says what is not available", () => /Not available/.test($("[data-role-notice]").textContent));
          await say("An Operator runs pipelines but does not edit or preview them.");
          await choose("#role-select", "Operator", "Role");
          check("An Operator can execute but not preview", () =>
            !$('[data-action="execute-pipeline"]').disabled && $('[data-action="run-pipeline"]').disabled,
          );
          check("An Operator cannot edit: Save version and Add stage are unavailable and the stage editor is read-only", () => {
            const fields = $$(".editor-card input, .editor-card select, .editor-card textarea");
            return ['save-version', 'add-stage'].every((a) => $(`[data-action="${a}"]`).disabled) &&
              fields.length > 0 && fields.every((el) => el.disabled);
          });
          await say("An Operator can review a saved version directly from Pipelines. No draft preview is needed.");
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          await click('[data-action="run-saved"][data-id="daily-holdings"]', "Run saved version");
          check("The Operator sees the saved version and no borrowed counts", () =>
            /Saved v3.*Sample counts unavailable/s.test($(".modal").textContent));
          await click('.modal [data-action="close-modal"]', "Cancel");
          await click('[data-action="navigate"][data-view="workspace"]', "Workbench");
          await say("An Editor builds and previews, but does not execute.");
          await choose("#role-select", "Editor", "Role");
          check("An Editor can preview but not execute", () =>
            !$('[data-action="run-pipeline"]').disabled && $('[data-action="execute-pipeline"]').disabled,
          );
          await say("A Publisher also registers providers and imports bundles, but does not execute.");
          await choose("#role-select", "Publisher", "Role");
          check("A Publisher can preview but not execute", () =>
            !$('[data-action="run-pipeline"]').disabled && $('[data-action="execute-pipeline"]').disabled,
          );
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          check("A Publisher can register a new source provider", () => !$('[data-action="config-new-provider"]').disabled);
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          check("A Publisher can import a bundle", () => !$('[data-action="import-bundle"]').disabled);
          await click('[data-action="navigate"][data-view="workspace"]', "Workbench");
          await choose("#role-select", "Administrator", "Role");
          await click('[data-action="run-pipeline"]', "Preview pipeline");
          await previewDone();
          check("An Administrator can do both", () =>
            !$('[data-action="run-pipeline"]').disabled && !$('[data-action="execute-pipeline"]').disabled,
          );
        },
      },
      {
        id: "bundle",
        title: "Export a bundle and import it under new names",
        run: async () => {
          await say("Export a bundle with the pipeline, its direct readers and their connections.");
          await click('[data-action="versions"]', "Versions");
          const { text } = await captureDownload(() =>
            click('[data-action="export-design"]', "Export configuration"),
          );
          check("The bundle holds the pipeline and its providers", () => {
            const bundle = JSON.parse(text);
            return bundle.resources.some((r) => r.kind === "Pipeline") && bundle.resources.some((r) => r.kind === "Provider");
          });
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          async function loadBundle(contents) {
            bubble("Import bundle");
            await point(await find('[data-action="import-bundle"]', "Import bundle"));
            const input = $("input#bundle-file");
            Object.defineProperty(input, "files", {
              configurable: true,
              value: [new File([contents], "unify-bundle.json", { type: "application/json" })],
            });
            input.dispatchEvent(new Event("change", { bubbles: true }));
            await find("[data-bundle-rename]", "the bundle review");
          }
          const incomplete = JSON.parse(text);
          incomplete.resources = incomplete.resources.filter(r => r.kind !== "Provider");
          const count = saved().definitions.length;
          await say("Try a copy with the readers missing. The review lists broken references alongside name conflicts.");
          await loadBundle(JSON.stringify(incomplete));
          check("Unresolved inputs block the whole import", () =>
            /missing reader/.test($(".modal").textContent) && $('[data-action="confirm-bundle-import"]').disabled &&
            saved().definitions.length === count);
          await click('.modal [data-action="close-modal"]', "Cancel");
          await say("Open the complete bundle. Only the duplicate names need attention now.");
          await loadBundle(text);
          check("Every clashing name is listed", () => $$("[data-bundle-rename]").length === JSON.parse(text).resources.length);
          await say("Give each clashing resource a new name, then import.");
          for (const field of $$("[data-bundle-rename]"))
            await type(() => field, field.dataset.bundleRename.split(":").slice(1).join(":") + " (copy)", "New name");
          await click('[data-action="confirm-bundle-import"]', "Import with new names");
          check("The pipeline is imported under its new name", () =>
            saved().definitions.some((d) => d.kind === "Pipeline" && / \(copy\)$/.test(d.name)),
          );
        },
      },
      {
        id: "namespaces",
        title: "Namespaces keep resources apart",
        run: async () => {
          await say("Resources belong to a namespace. Create a new, empty one.");
          await click('[data-action="manage-structure"][data-kind="organisations"]', "Organisation structure");
          await click('[data-action="manage-structure"][data-kind="namespaces"]', "Namespaces");
          await click('[data-action="structure-new"]', "New namespace");
          await type("#structure-name", "Sandbox", "Name");
          await click('[data-action="structure-save"]', "Save namespace");
          const namespace = (name) =>
            [...$("#scope-namespace").options].find((o) => o.textContent === name)?.value;
          check("The namespace is created", () => !!namespace("Sandbox"));
          await say("Switch to it: its catalogue and connections are empty.");
          await switchContext("#scope-namespace", namespace("Sandbox"), "Namespace");
          check("The header shows the new context", () =>
            /Sandbox/.test($(".context-switch").textContent),
          );
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          check("Its catalogue is empty", () =>
            /No catalogue entries in this namespace/.test($("#provider-directory").textContent),
          );
          await click('[data-action="navigate"][data-view="sources"]', "Connections");
          check("It has no connections", () => /^0 /.test($(".section-toolbar .secondary").textContent));
          await say("Switch back to default: its resources are untouched.");
          await switchContext("#scope-namespace", namespace("default"), "Namespace");
          await click('[data-action="navigate"][data-view="providers"]', "Catalogue");
          check("The default namespace keeps its catalogue", () =>
            /Files\.Holdings/.test($("#provider-directory").textContent),
          );
        },
      },
      {
        id: "workspaces",
        title: "Two design workspaces, one conflict",
        run: async () => {
          await say("Design workspaces are separate editing sessions over the same namespace. Create a second one.");
          await click('[data-action="manage-structure"][data-kind="organisations"]', "Organisation structure");
          await click('.management-nav [data-action="manage-structure"][data-kind="workspaces"]', "Design workspaces");
          await click('[data-action="structure-new"]', "New design workspace");
          await type("#structure-name", "Review", "Name");
          await click('[data-action="structure-save"]', "Save design workspace");
          const workspace = (name) =>
            [...$("#scope-workspace").options].find((o) => o.textContent === name)?.value;
          const first = $("#scope-workspace").value;
          check("The second design workspace exists", () => !!workspace("Review"));
          await say("Open the pipeline in Review and edit it, without saving.");
          await switchContext("#scope-workspace", workspace("Review"), "Design workspace");
          await click('[data-action="navigate"][data-view="workspace"]', "Workbench");
          await stageSettings((at) => type(at + "stage-name", "Calculate exposure (review)", "Stage name"));
          await say("Meanwhile, the first workspace saves a new version.");
          await switchContext("#scope-workspace", first, "Design workspace");
          await click('[data-action="navigate"][data-view="workspace"]', "Workbench");
          await stageSettings((at) => type(at + "stage-name", "Calculate exposure (first)", "Stage name"));
          await click('[data-action="save-version"]', "Save version");
          await click('[data-action="confirm-save"]', "Save the new version");
          await say("Back in Review, saving the stale draft is refused instead of overwriting the new version.");
          await switchContext("#scope-workspace", workspace("Review"), "Design workspace");
          await click('[data-action="navigate"][data-view="workspace"]', "Workbench");
          await click('[data-action="save-version"]', "Save version");
          await click('[data-action="confirm-save"]', "Save the new version");
          check("The stale save is refused with a conflict", () =>
            /newer revision/.test($("#modal-error").textContent),
          );
          await say("Compare the changed stages and save the local draft as a separate pipeline to keep both edits.");
          check("The comparison identifies the changed stage", () =>
            /Differences from the latest.*Calculate exposure \(review\)/s.test($(".modal").textContent));
          await type("#save-name", "Exposure review copy", "New pipeline name");
          await click('[data-action="save-copy"]', "Create separate pipeline v1");
          check("The copy retains the local edit at v1", () =>
            saved().version === 1 && saved().stages.some(s => s.name === "Calculate exposure (review)"));
          check("The other workspace's version is intact", () =>
            saved().definitions.some(d => d.kind === "Pipeline" && d.version === 4 && d.content?.includes("Calculate exposure (first)")));
        },
      },
      {
        id: "browser-groups",
        title: "Collapse data browser categories",
        run: async () => {
          const files = () => $('#explorer-items details[data-browser-group="Files"]');
          await say("In production a category can hold hundreds of entries. Collapse Files: its count stays, its entries go.");
          await click(() => files()?.querySelector("summary"), "Files category");
          await until(() => !files().querySelector(".provider-tree-item"), "Files to collapse");
          check("A collapsed category shows its count but no entries", () =>
            !files().open && /Files\s*\d+/.test(files().querySelector("summary").textContent),
          );
          await say("A search opens every category with matches.");
          await type("#source-search", "Holdings", "Search data browser");
          check("Searching opens the collapsed category", () => files().open && /Holdings/.test(files().textContent));
          await say("Clearing the search restores what you collapsed.");
          await type("#source-search", "", "Search data browser");
          check("The category is collapsed again", () => !files().open);
          await click(() => files()?.querySelector("summary"), "Files category");
          await until(() => files().querySelector(".provider-tree-item"), "Files to expand");
        },
      },
      {
        id: "connections-list",
        title: "See connections as a list",
        run: async () => {
          await click('[data-action="navigate"][data-view="sources"]', "Connections");
          await say("Switch to the list view: one row per connection, with its endpoint and credential reference.");
          await click('[data-action="connection-mode"][data-mode="list"]', "List view");
          check("The connections show as a table", () => !!$('table[aria-label="Connections"]'));
          await type("#sources-filter", "rates", "Search connections");
          check("The search filters the rows", () => $$('table[aria-label="Connections"] tbody tr').length === 1);
          await click('table[aria-label="Connections"] [data-action="connection-detail"]', "Inspect");
          check("Inspect opens the connection", () => $("#new-source-name")?.value === "Rates service");
          await click('[data-action="navigate"][data-view="sources"]', "Connections");
          await type("#sources-filter", "", "Search connections");
          await click('[data-action="connection-mode"][data-mode="cards"]', "Cards view");
          check("Cards are back", () => !!$(".connection-card"));
        },
      },
      {
        id: "structure-tree",
        title: "Browse the organisation structure as a tree",
        run: async () => {
          await say("Organisation structure shows each organisation with its namespaces and design workspaces.");
          await click('[data-action="manage-structure"][data-kind="organisations"]', "Organisation structure");
          check("The organisations show as a tree", () => !!$('ul.structure-tree[role="tree"]'));
          check("Each workspace shows the namespace it has selected", () =>
            /Selected namespace: default/.test($(".structure-tree").textContent),
          );
          await say("Collapse the Namespaces branch, then expand it again.");
          const branch = () => $('[data-action="structure-tree-toggle"][data-key^="ns:"]');
          await click(branch, "Collapse Namespaces");
          check("The branch hides its namespaces", () =>
            branch().getAttribute("aria-expanded") === "false" &&
            !$('[data-action="structure-open"][data-kind="namespaces"]'),
          );
          await click(branch, "Expand Namespaces");
          check("The namespaces are back", () => !!$('[data-action="structure-open"][data-kind="namespaces"]'));
        },
      },
      {
        id: "pipelines-page",
        title: "Find and open a saved pipeline",
        run: async () => {
          await say("Pipelines lists every saved pipeline, marks the one open in the workbench, and shows its flow, engine and last run.");
          await click('[data-action="navigate"][data-view="pipelines"]', "Pipelines");
          const open = () =>
            $$('table[aria-label="Saved pipelines"] tbody tr').find((r) => /Open in workbench/.test(r.textContent));
          check("The open pipeline is marked", () => !!open());
          check("Each row shows its flow", () => /stages →/.test(open().textContent));
          await click(() => open().querySelector('[data-action="open-pipeline"]'), "Open");
          check("Open goes to the workbench", () => /Design workspace/.test($(".global-header").textContent));
        },
      },
      {
        id: "help",
        title: "Get help on a screen or an action",
        run: async () => {
          await say("Every screen and major action has an info icon. Click one for what it does and how to use it.");
          await click('.page-heading [data-help="screen-workspace"]', "Workbench help");
          check("The screen help opens", () => /Workbench/.test($("#help-popover").textContent));
          await click('#help-popover [data-action="close-help"]', "Close help");
          await click('[data-action="show-help"][data-help="execute-pipeline"]', "Execute help");
          check("The action help explains Execute", () =>
            /Queued, Running and Publishing/.test($("#help-popover").textContent),
          );
          check("Opening help does not run the action", () => !$(".progress-strip"));
          await click('#help-popover [data-action="close-help"]', "Close help");
          check("The help closes", () => !$("#help-popover"));
        },
      },
      {
        id: "signin",
        title: "Sign out and sign in",
        run: async () => {
          await say("Unify signs people in through their identity provider. Here it is simulated.");
          await click('[data-action="sign-out"]', "Sign out");
          check("Signing out shows the sign-in page", () => /Sign in to Unify/.test($("h1").textContent));
          await type("#sign-in-name", "Jane Doe", "Display name");
          await choose("#sign-in-role", "Operator", "Role");
          await click('[data-action="sign-in"]', "Sign in");
          check("Jane Doe is signed in as an Operator", () =>
            /Jane Doe/.test($("[data-session-user]").textContent) && $("#role-select").value === "Operator",
          );
        },
      },
    ];

    // ---- Panel and runner.

    return { SCENARIOS };
  }
});
