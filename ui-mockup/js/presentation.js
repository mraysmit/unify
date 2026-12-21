(function (createPresentation) {
  if (typeof module !== "undefined") module.exports = createPresentation();
  else UnifyModules.define("presentation", [], createPresentation);
})(function createPresentation() {
  "use strict";

  return {
    createControls, createRenderer, createForms, createResults, createCatalogue,
    createShell, createDialogs, createLayout, createLesson,
  };

  function createControls(E) {
    "use strict";
    // Help for screens and major actions, shown in a popover from an
    // info icon. A button whose action has an entry here gets its icon
    // automatically; "screen-…" and the other non-action keys are
    // placed by hand.
    const HELP = {
      "screen-workspace": {
        title: "Workbench",
        text: "Build, preview and save the one pipeline open in this design workspace. The data browser is on the left, the pipeline's stages run across the top, the selected stage's editor and settings are in the middle, and the preview results are below.",
        steps: [
          "Bind inputs: find a reader in the data browser's Catalogue tab, inspect its contract and add it to the pipeline.",
          "Add stages (SQL query, Transform, Join or Validation). Select a stage to configure it on the tabs in its editor; Apply, or simply preview, to use the changes.",
          "Preview pipeline to run every stage on sample rows and check the results.",
          "Save version to keep the design in the namespace.",
          "Execute to submit it as a (simulated) background job.",
        ],
        note: "Previews read sample data only and never write to the destination.",
      },
      "screen-providers": {
        title: "Catalogue",
        text: "The readers, writers and published views owned by the current namespace. Entries are grouped into categories by the prefix of their Category.Name (for example Files.Holdings is in Files). Each category shows up to 50 entries per page and can be collapsed.",
        steps: [
          "Filter by capability (All, Read, Write, Views) or connector, or search by name.",
          "Inspect contract to see an entry's parameters, columns, dependencies and versions.",
          "Configure an entry to change it; saving creates a new version.",
        ],
        note: "Entries marked Not configured can be inspected but not added to a pipeline.",
      },
      "screen-catalog": {
        title: "Definition library",
        text: "Reusable definitions owned by the namespace: schemas, field mappings, transformation rules, validation rules, joins, SQL queries and saved pipelines. Each card shows its version and how many saved definitions reference it.",
        steps: [
          "Filter by type or search.",
          "Inspect a definition to see its identifier and content.",
          "Create revision to change it: a revision is a new version, so anything pinned to the old version keeps using it.",
        ],
      },
      "screen-pipelines": {
        title: "Pipelines",
        text: "The pipelines saved in this namespace. The workbench holds one pipeline at a time for each design workspace; the list marks the one that is open and whether it has unsaved changes.",
        steps: [
          "Open loads a pipeline into the workbench. If the open pipeline has unsaved changes you are asked to save or discard them first.",
          "Configure opens the pipeline's full-page configuration: inputs, stages, final result, output and engine.",
          "Last run shows the latest preview or execution; click it for the run's details.",
          "Import bundle and Export bundle move a pipeline, with its providers and connections, between namespaces.",
        ],
      },
      "screen-runs": {
        title: "Run history",
        text: "Every preview and execution in this namespace, newest first. Only the latest 40 runs are kept.",
        steps: [
          "Click a run for its input and result counts, destination outcome, engine selection and stage progress.",
          "Repeat original run opens a review while the original target is still available in this tab. Check an unknown destination outcome before considering another write.",
        ],
        note: "A job still queued or running when the app stopped is marked Abandoned and is never restarted. Its destination is Unknown if it was publishing, otherwise Not started.",
      },
      "screen-sources": {
        title: "Connections",
        text: "Endpoint settings and credential references, kept separate from readers and writers. A reader names no connection: each pipeline input binding chooses the connection to read through.",
        steps: [
          "New connection: choose JDBC (SQLite or H2) or HTTP, enter the endpoint and a credential reference.",
          "Inspect a connection to see its settings.",
          "Switch between Cards and List with the view buttons.",
        ],
        note: "No live systems are connected in this prototype. Credentials are never stored: a credential reference names a secret held elsewhere.",
      },
      "screen-hierarchy": {
        title: "Organisation structure",
        text: "Organisations contain namespaces and design workspaces. A namespace owns resources: catalogue entries, connections, definitions, pipelines, execution settings and run history. A design workspace is an editing session owned by the organisation; it selects a namespace and holds unsaved drafts for it.",
        steps: [
          "Organisations shows the structure as a tree; Namespaces and Design workspaces list each kind.",
          "Open switches to a structure, Edit renames or describes it, Delete removes an empty one.",
        ],
        note: "Managing the structure needs the Administrator role.",
      },
      "screen-configuration": {
        title: "Configuration",
        text: "A full-page editor for one reader, writer, definition or pipeline. Pipeline stages are configured in the workbench's stage editor. The sections down the left are the steps; work through them in order.",
        steps: [
          "Fill in each section; required fields are checked when you save.",
          "Preview or validate to check the configuration against sample data.",
          "Save to keep it. Back returns without saving.",
        ],
      },
      "screen-csv": {
        title: "CSV mapping",
        text: "Configure a CSV reader from a sample file, in steps: source, format, columns, preview and save.",
        steps: [
          "Read CSV: choose a sample file.",
          "Set the delimiter (comma, semicolon, tab or pipe), quote, encoding and whether blank records are skipped.",
          "Map columns by header name or position, with allow-null, trim and empty-to-null for each.",
          "Preview mapping, then Save provider.",
        ],
        note: "Save provider is enabled only after a successful preview, and always creates a new provider.",
      },
      context: {
        title: "Organisation, namespace and design workspace",
        text: "The context decides what every page shows. The organisation contains everything. The namespace owns the resources you see and save. The design workspace is your editing session: it keeps its own unsaved drafts for each namespace, so switching never loses work.",
        note: "Switching is unavailable while a preview runs or a structure form is open.",
      },
      role: {
        title: "Role (simulated)",
        text: "Your role decides which actions are available. Viewer: discover and inspect. Editor: also edit, preview, export and test connections. Publisher: also register providers, publish views and import bundles. Operator: discover, inspect, execute and repeat runs, but not preview. Administrator: everything, including organisations, namespaces and workspaces.",
        note: "In the product your identity-provider groups grant the role; here you can switch it to try each one.",
      },
      engine: {
        title: "Execution engine",
        text: "Where the pipeline's SQL runs: SQLite, DuckDB, or Automatic. Automatic picks by the pipeline's shape and size: scans and sorts up to 50,000 records use SQLite, joins and aggregates up to 10,000 records use SQLite, and anything larger uses DuckDB.",
        note: "The choice is saved with the pipeline. With sample-sized data, Automatic chooses SQLite.",
      },
      "stage-settings": {
        title: "Stage settings",
        text: "Settings for the stage selected in the pipeline flow. Select another stage card to change which stage this panel edits.",
        steps: [
          "Stage name: shown in the pipeline flow, progress and run history. It must be unique in the pipeline.",
          "Result alias: the name later stages use to read this stage's result, for example FROM enriched. Renaming it updates later queries that use it.",
          "Parameters: values bound into this SQL stage's query. Declare parameters on the stage editor's Parameters tab.",
          "Move earlier or later changes the stage's position. Source always stays first and Output last.",
          "Preview this stage runs only this stage on the sample data, calculating the earlier stages it reads from.",
        ],
        note: "Changes are unsaved until you use Save version.",
      },
      "preview-settings": {
        title: "Pipeline preview settings",
        text: "These settings belong to the whole pipeline, not to the selected stage. They apply to every stage and to Preview pipeline.",
        steps: [
          "Source limit: the number of records each input reads during a preview.",
          "Invalid records: fail the operation on the first invalid record, or skip up to a set number of invalid records.",
          "Change them with Change execution settings.",
        ],
      },
      "data-browser": {
        title: "Data browser",
        text: "Find data to use in the pipeline.",
        steps: [
          "Catalogue tab: catalogue entries grouped by category. Click a category heading to collapse or expand it; a search opens every category with matches.",
          "Pipeline data tab: the pipeline's bound inputs, with their pinned version and SQL alias, and the results of earlier stages.",
          "Click a field to insert alias.field into the SQL editor.",
          "Widen the browser with the button beside Open catalogue, or drag its right edge (or focus the edge and use the arrow keys). Double-click the edge to return to the standard width. The width is remembered.",
        ],
      },
      "catalogue-view": {
        title: "Cards or List",
        text: "Cards show each entry's description, capability, version and schema summary. List shows the same entries as a compact table, which fits more on screen.",
        note: "Your choice is remembered.",
      },
      "connection-view": {
        title: "Cards or List",
        text: "Cards show each connection's description, endpoint and credential reference. List shows them as a compact table with an Inspect action on each row.",
        note: "Your choice is remembered.",
      },
      "pipeline-actions": {
        title: "Pipeline actions",
        text: "Open loads the pipeline into the workbench, replacing the pipeline open there; unsaved changes are saved or discarded first. Configure opens the full-page configuration; on the open pipeline it edits the workbench's current design. Export bundle (on the open pipeline) downloads it with its providers and connections.",
      },
      "structure-tree": {
        title: "Structure tree",
        text: "Each organisation has two branches: its namespaces and its design workspaces. A workspace is not inside a namespace; it shows the namespace it has selected, and each namespace shows how many workspaces reference it. Click an arrow to collapse or expand a branch.",
        steps: [
          "Open switches to that organisation, namespace or workspace.",
          "Edit changes its name or description.",
          "Discard drafts throws away a workspace's unsaved changes.",
          "Delete is available only when the structure is empty; otherwise the reason is shown.",
        ],
      },
      versions: {
        title: "Versions",
        text: "Lists the pipeline's current version, the versions saved in this session and earlier versions. Each saved version is kept; runs record the version they used.",
        note: "Older versions can be viewed but not opened in this prototype. Export current design downloads a bundle.",
      },
      "save-version": {
        title: "Save version",
        text: "Saves the open pipeline to the namespace as a new version, with a name and an optional note.",
        note: "If another design workspace saved a newer version first, your save is refused rather than overwriting it. Earlier runs keep the version they used.",
      },
      "run-pipeline": {
        title: "Preview pipeline",
        text: "Runs every stage on sample rows, up to each stage's preview limit, and shows the final result with its schema, issues and lineage. A progress strip shows the stage being run, with Cancel.",
        note: "A preview never writes to the destination. A successful preview enables Execute.",
      },
      "execute-pipeline": {
        title: "Execute (simulated)",
        text: "Submits the pipeline as a background job. It passes through Queued, Running and Publishing to Completed, and is recorded in Run history.",
        steps: [
          "Preview the entire draft after editing. Operators can review a saved pipeline directly without previewing.",
          "Execute; the job takes its record counts from that preview.",
          "Follow its status in Run history.",
        ],
        note: "Executions cannot be cancelled. Needs the Operator or Administrator role.",
      },
      "add-stage": {
        title: "Add stage",
        text: "Adds a SQL query, Transform, Join or Validation stage after the selected stage. The new stage takes the previous stage's result as its input.",
        note: "A stage is never added after Output. Source stays first and Output last.",
      },
      "validate-query": {
        title: "Check query",
        text: "Checks the SQL without running it: that it parses, that the datasets and fields it names exist, and that joins use equality key pairs.",
      },
      "new-pipeline": {
        title: "New pipeline",
        text: "Starts a new pipeline in this design workspace, from a copy of the current pipeline or from just its source and output.",
        note: "Needs an input binding first. If the open pipeline has unsaved changes you are asked to save or discard them.",
      },
      "import-bundle": {
        title: "Import bundle",
        text: "Imports a configuration bundle (a JSON file made by Export) into this namespace: a pipeline with its providers and connections.",
        note: "Names that already exist must be given new names before anything is imported. Needs the Publisher or Administrator role.",
      },
      "export-design": {
        title: "Export bundle",
        text: "Downloads unify-bundle.json: the open pipeline with the providers and connections its inputs use, ready to import into another namespace.",
      },
      "register-provider": {
        title: "New CSV provider",
        text: "Configures a CSV reader from a sample file in the CSV mapping workspace.",
      },
      "config-new-provider": {
        title: "New source provider",
        text: "Configures a JSON, XML, JDBC or HTTP JSON reader. Read a sample, map its fields to typed columns, preview, then save it to the catalogue.",
        note: "The name must be a unique Category.Name. A reader names no connection: bindings choose one. Needs the Publisher or Administrator role.",
      },
      "new-definition": {
        title: "New definition",
        text: "Creates a reusable Schema, Field mapping, Transformation rules, Validation rules, Join or SQL query.",
        note: "Names are unique within each type, ignoring case.",
      },
      "new-source": {
        title: "New connection",
        text: "Creates a JDBC or HTTP connection: the endpoint and a credential reference.",
        steps: [
          "JDBC: choose SQLite or H2; the URL must start with jdbc:sqlite: or jdbc:h2:.",
          "HTTP: enter the base URL and the connect and read timeouts.",
          "Give a credential reference; credentials inside the URL are rejected.",
        ],
        note: "Connection names are unique, ignoring case.",
      },
      "config-validate-connection": {
        title: "Validate settings",
        text: "Checks the connection's settings (product, URL form, timeouts and credential reference) without contacting the endpoint.",
      },
      "confirm-source": {
        title: "Save connection",
        text: "Saves the connection to the namespace. When you came from a reader or output editor, you return to it with the connection selected.",
      },
      "config-analyze": {
        title: "Read sample and map fields",
        text: "Reads the sample and proposes a typed column for each field it finds. Integers outside the 32-bit range are read as text.",
      },
      "config-preview": {
        title: "Preview or validate",
        text: "Runs the configuration against sample data and shows the resulting records, counts and any errors, without saving.",
      },
      "csv-read": {
        title: "Read CSV",
        text: "Reads the chosen sample file with the current format settings and shows its first records.",
      },
      "csv-map": {
        title: "Map columns",
        text: "Matches source columns to output columns by header name or position and sets each column's type and null handling.",
      },
      "csv-preview": {
        title: "Preview mapping",
        text: "Applies the mapping to the sample and shows the mapped records and any errors. A successful preview enables Save provider.",
      },
      "csv-save": {
        title: "Save provider",
        text: "Saves the CSV reader to the catalogue as a new provider.",
        note: "Always creates a new provider; an existing one opens as a copy.",
      },
      "structure-new": {
        title: "New structure",
        text: "Creates an organisation, a namespace in the current organisation, or a design workspace in the current organisation.",
        note: "Names are unique, ignoring case. Needs the Administrator role.",
      },
      "repeat-run": {
        title: "Repeat run",
        text: "Review the original configuration and destination before submitting another simulated execution. An exact repeat is available only while this tab retains the original target.",
      },
      "sign-in": {
        title: "Sign in (simulated)",
        text: "In the product you sign in through your organisation's identity provider, and its groups grant your role. Here you choose a display name and a role.",
        note: "No password is entered and no token is saved.",
      },
    };
    const paths = {
      grid: "M3 3h6v6H3z M15 3h6v6h-6z M3 15h6v6H3z M15 15h6v6h-6z",
      workflow: "M4 4h5v5H4z M15 15h5v5h-5z M6.5 9v8h8.5 M9 6.5h8v8.5",
      database:
        "M20 6c0 2.2-16 2.2-16 0s16-2.2 16 0v12c0 2.7-16 2.7-16 0V6 M4 12c0 2.7 16 2.7 16 0",
      library: "M4 4h4v16H4z M11 4h3v16h-3z M17 5l3-1 4 15-3 1z",
      clock: "M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9 M12 7v5l3 2",
      search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0 M15 15l6 6",
      chevron: "m9 5 7 7-7 7",
      down: "m6 9 6 6 6-6",
      plus: "M12 5v14 M5 12h14",
      close: "m6 6 12 12 M18 6 6 18",
      arrowUp: "M12 19V5 m-6 6 6-6 6 6",
      arrowDown: "M12 5v14 m-6-6 6 6 6-6",
      trash: "M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6",
      file: "M6 3h8l4 4v14H6z M14 3v5h5 M9 12h6 M9 16h6",
      braces: "M9 3H7v7l-3 2 3 2v7h2 M15 3h2v7l3 2-3 2v7h-2",
      globe:
        "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M3 12h18 M12 3c5 5 5 13 0 18-5-5-5-13 0-18",
      table: "M3 4h18v16H3z M3 10h18 M9 10v10 M15 10v10",
      code: "m8 7-5 5 5 5 M16 7l5 5-5 5 M14 4l-4 16",
      sliders: "M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6",
      menu: "M4 6h16 M4 12h16 M4 18h16",
      join: "M8 4H3v6h5z M21 14h-5v6h5z M8 7h4v10h4 M12 12h6V4",
      shield: "m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z m-4 9 3 3 5-6",
      upload: "M12 16V3 m-5 5 5-5 5 5 M4 15v6h16v-6",
      play: "m8 4 13 8-13 8z",
      save: "M4 3h13l4 4v14H3V3z M7 3v6h9V3 M7 21v-8h10v8",
      check: "m5 12 4 4L20 5",
      circleCheck: "M21 11a9 9 0 1 1-5-8 M8 11l4 4 9-10",
      warning: "m12 3 10 18H2z M12 9v5 M12 17v1",
      info: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 11v6 M12 7v1",
      download: "M12 3v13 m-5-5 5 5 5-5 M4 17v4h16v-4",
      columns: "M3 4h18v16H3z M9 4v16 M15 4v16",
      history: "M3 4v6h6 M4 9a8 8 0 1 1 0 6 M12 7v5l4 2",
      help: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M9 8a3 3 0 0 1 6 1c0 2-3 2-3 5 M12 17v1",
      expand: "M8 3H3v5 M16 3h5v5 M21 16v5h-5 M3 16v5h5",
      widen: "M3 4h18v16H3z M9 4v16 M13 12h5 m-2-2 2 2-2 2",
      narrow: "M3 4h18v16H3z M9 4v16 M18 12h-5 m2-2-2 2 2 2",
      sort: "M8 4v16 m-4-4 4 4 4-4 M16 20V4 m-4 4 4-4 4 4",
      stop: "M5 5h14v14H5z",
      refresh:
        "M20 4v6h-6 M4 20v-6h6 M5 8a8 8 0 0 1 13-3l2 5 M4 14l2 5a8 8 0 0 0 13-3",
      folder: "M3 6h7l2 2h9v12H3z M3 6V3h7l2 3",
      link: "m9 15 6-6 M7 17l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0 M17 7l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0",
      copy: "M8 8h13v13H8z M16 8V3H3v13h5",
      more: "M5 12h.01 M12 12h.01 M19 12h.01",
      eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    };
    const icon = (name, cls = "") =>
      `<svg class='icon ${cls}' viewBox='0 0 24 24' aria-hidden='true'><path d='${paths[name] || paths.file}'/></svg>`;
    const helpTip = (key) =>
      HELP[key]
        ? `<button type='button' class='help-tip' data-action='show-help' data-help='${key}' aria-label='About ${E(HELP[key].title)}' aria-haspopup='dialog' title='About ${E(HELP[key].title)}'><svg class='icon' viewBox='0 0 24 24' aria-hidden='true'><path d='${paths.info}'/></svg></button>`
        : "";
    const button = (action, label, glyph, cls = "", attrs = "") =>
      `<button class='btn ${cls}' data-action='${action}' ${attrs}>${glyph ? icon(glyph) : ""}<span>${label}</span></button>${helpTip(action)}`;
    const tiny = (action, label, glyph, attrs = "") =>
      `<button class='icon-btn' data-action='${action}' aria-label='${E(label)}' title='${E(label)}' ${attrs}>${icon(glyph)}</button>`;
    const badge = (text, color = "") =>
      `<span class='badge ${color}'>${E(text)}</span>`;
    return { help: HELP, icon, helpTip, button, tiny, badge };
  }

  function createRenderer(E) {
    "use strict";
    function fields(value) {
      if (value == null) return "—";
      if (typeof value === "boolean") return value ? "Yes" : "No";
      if (typeof value !== "object") return E(value === "" ? "(empty)" : value);
      if (Array.isArray(value)) {
        if (!value.length) return "None";
        if (value.every(item => typeof item !== "object")) return value.map(fields).join(", ");
        return '<ol>' + value.map(item => '<li>' + fields(item) + '</li>').join("") + '</ol>';
      }
      const pairs = Object.entries(value);
      if (!pairs.length) return "None";
      return '<dl>' + pairs.map(([key, item]) => {
        const label = key.replace(/([a-z])([A-Z])/g, "$1 $2");
        const detail = ["sql", "sqlSnapshot", "query"].includes(key) && typeof item === "string"
          ? '<pre class="uv-sql">' + E(item) + '</pre>' : fields(item);
        return '<dt>' + E(label) + '</dt><dd>' + detail + '</dd>';
      }).join("") + '</dl>';
    }
    return function renderInspection({ pipelines, references }) {
      function item(label, title, description, body) {
        return `<details><summary><span class="uv-label">${E(label)}</span>
        <span><strong>${E(title)}</strong><small>${E(description)}</small></span></summary>${body}</details>`;
      }
      function pipeline(r) {
        const { stages, engine, output, settings } = r;
        const inputs = r.inputs.map(b => item(b.format, b.name,
          [b.reader + " v" + b.version, b.connection].filter(Boolean).join(" · "), fields(b.settings)));
        const flow = stages.map((s, i) => {
          const reads = s.inputs === null ? "Unresolved inputs" : s.inputs.join(" + ");
          const detail = (s.sql ? '<pre class="uv-sql">' + E(s.sql) + '</pre>' : "") + fields(s.settings);
          return item(String(i+1).padStart(2,"0") + "   " + s.kind, s.name,
            (reads || "Unbound") + " → " + (s.destination || "Unassigned"), detail);
        });
        return `<article class="uv"><header><div><small>${r.version ? "VERSION " + E(r.version) : "DRAFT"}</small>
        <h2>${E(r.name)}</h2></div><span>${E(engine)} · ${stages.length} stages</span></header>
        <h3>Bound inputs</h3>${inputs.join("") || "No inputs"}
        <h3>Processing order</h3><div class="uv-flow">${flow.join("")}</div>
        <h3>Destination and settings</h3>
        ${item(output?.format || "Output", r.destination || "Unassigned",
            [r.connection, output?.mode].filter(Boolean).join(" · "), fields(output))}
        ${item("Runtime", "Execution limits", settings.policy === "skip" ?
            "Skip up to " + settings.maxRejected + " invalid records" : "Fail on invalid records",
            fields(settings))}</article>`;
      }
      return pipelines.map(pipeline).join("") + '<section class="uv"><h3>Referenced resources</h3>' +
        references.map(r => item(r.kind, r.name,
          [r.format, r.version && "v" + r.version].filter(Boolean).join(" · "),
          fields(r.settings))).join("") + '</section>';
    };
  }

  function createForms(ports) {
    "use strict";
    const {
      state, E, metadata, button, options, icon, heading,
      editorDataChoices, compatibleConnection, types, tiny, activeNamespace, activeDesignWorkspace, sampleBinding
    } = ports;
    function csvRawTable(records, columns, selected = false) {
      if (!records?.length)
        return `<div class='empty-state'><p>No records in this selection.</p></div>`;
      const e = state.csvEditor,
        width = Math.max(...records.map((r) => r.cells.length));
      return `<div class='csv-table-scroll'><table aria-label='${selected ? "Selected CSV records" : "Parsed CSV records"}'><thead><tr><th>Source record</th>${Array.from({ length: width }, (_, i) => `<th>${E(columns?.[i]?.name || "Column " + (i + 1))}</th>`).join("")}</tr></thead><tbody>${records
        .slice(0, 50)
        .map(
          (record) =>
            `<tr class='${e.options.hasHeader && record.ordinal === Number(e.options.headerRecord) ? "csv-header-record" : selected || (record.ordinal >= Number(e.options.firstRecord) && (e.options.lastRecord === "" || record.ordinal <= Number(e.options.lastRecord))) ? "csv-data-record" : "csv-excluded-record"}'><td>${record.ordinal}${e.options.hasHeader && record.ordinal === Number(e.options.headerRecord) ? " · header" : ""}</td>${Array.from({ length: width }, (_, i) => `<td><span class='csv-cell-text'>${record.cells[i] ? E(record.cells[i].value) : "—"}</span></td>`).join("")}</tr>`,
        )
        .join(
          "",
        )}</tbody></table></div><div class='table-footer'>Showing ${Math.min(records.length, 50)} of ${records.length} records. Record numbers include the header; quoted line breaks stay inside one record.</div>`;
    }
    function csvOutputTable(result) {
      if (!result)
        return `<div class='empty-state'><h3>Preview the mapping</h3><p>Set output columns and types, then preview to see the mapped values.</p></div>`;
      return `<div class='csv-table-scroll'><table aria-label='Mapped CSV preview'><thead><tr><th>Source record</th>${result.columns.map((c) => `<th>${E(c.name)}<small class='csv-type-label'>${E(c.type)}</small></th>`).join("")}</tr></thead><tbody>${
        result.rows
          .slice(0, 50)
          .map(
            (row) =>
              `<tr><td>${Object.values(row[metadata.LINEAGE])[0]}</td>${result.columns.map((c) => `<td>${row[c.name] === null ? `<span class='null-value'>NULL</span>` : E(row[c.name])}</td>`).join("")}</tr>`,
          )
          .join("") ||
        `<tr><td colspan='${result.columns.length + 1}'>No valid mapped records.</td></tr>`
      }</tbody></table></div><div class='table-footer'>${result.rows.length} valid records · ${result.invalidRecords} invalid records · ${result.columns.length} output columns</div>`;
    }
    function csvSourcePage() {
      const e = state.csvEditor;
      return `<section class='card csv-section'><div class='csv-section-heading'><div><h2>Load a CSV sample</h2><p>Choose a local file or paste CSV text. This does not contact a server.</p></div>${button("csv-example", "Load example", "file")}</div>
<div class='csv-source-grid'><div><label class='form-label'>Local CSV file<input id='csv-file' type='file' accept='.csv,.txt,text/csv,text/plain'></label><p class='input-hint'>Up to 1 MiB and 1,000 CSV records. ${options.training && e.loadedFile ? "Loaded " + E(e.fileName) + " for this lesson." : "Selected files stay in this tab."}</p>
<label class='form-label'>Source filename<input id='csv-file-name' data-csv-field='fileName' value='${E(e.fileName)}' placeholder='positions.csv'></label>
<label class='form-label'>Catalogue name<input id='csv-provider-name' data-csv-field='name' value='${E(e.name)}' placeholder='Files.MyHoldings'></label>
<label class='form-label'>Description<textarea id='csv-description' data-csv-field='description' rows='2'>${E(e.description)}</textarea></label></div>
<label class='form-label'>CSV text<textarea id='csv-source-text' data-csv-field='text' class='mono csv-source-text' rows='12' spellcheck='false' maxlength='1048576' placeholder='Account,Quantity,Price&#10;Growth Fund,250,18.75'>${E(e.text)}</textarea></label></div>
<div class='csv-format-grid'><label class='form-label'>Delimiter<select id='csv-delimiter' data-csv-option='delimiter'>${[
        [",", "Comma"],
        [";", "Semicolon"],
        ["\t", "Tab"],
        ["|", "Pipe"],
      ]
        .map(
          ([value, label]) =>
            `<option value='${E(value)}' ${value === e.options.delimiter ? "selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label>
<label class='form-label'>Quote character<select id='csv-quote' data-csv-option='quote'>${[
        ['"', "Double quote"],
        ["'", "Single quote"],
        ["", "No quoting"],
      ]
        .map(
          ([value, label]) =>
            `<option value='${E(value)}' ${value === e.options.quote ? "selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label>
<label class='form-label'>File encoding<select id='csv-encoding' data-csv-option='encoding'><option ${e.options.encoding === "UTF-8" ? "selected" : ""}>UTF-8</option><option ${e.options.encoding === "windows-1252" ? "selected" : ""}>windows-1252</option></select><span class='input-hint'>Used when reading a selected file.</span></label></div>
<div class='csv-step-footer'>${button("csv-read", "Read CSV", "table", "primary")}</div></section>`;
    }
    function csvRowsPage() {
      const e = state.csvEditor,
        o = e.options;
      return `<section class='card csv-section'><div class='csv-section-heading'><div><h2>Select the data records</h2><p>Choose the header and the first and last data records. Excluded records are shaded below.</p></div></div>
<div class='csv-row-options'><label class='csv-check'><input type='checkbox' id='csv-has-header' data-csv-option='hasHeader' ${o.hasHeader ? "checked" : ""}> CSV contains a header</label>
<label class='form-label'>Header record<input type='number' min='1' id='csv-header-record' data-csv-option='headerRecord' value='${E(o.headerRecord)}' ${!o.hasHeader ? "disabled" : ""}></label>
<label class='form-label'>First data record<input type='number' min='1' id='csv-first-record' data-csv-option='firstRecord' value='${E(o.firstRecord)}'></label>
<label class='form-label'>Last data record<input type='number' min='1' id='csv-last-record' data-csv-option='lastRecord' value='${E(o.lastRecord)}' placeholder='End of sample'></label>
<label class='form-label'>Blank data records<select id='csv-blank-records' data-csv-option='blankRecords'><option value='error' ${o.blankRecords !== "skip" ? "selected" : ""}>Report an error</option><option value='skip' ${o.blankRecords === "skip" ? "selected" : ""}>Skip blank records</option></select></label></div>
${e.selection ? `<div class='csv-selection-summary'>${e.selection.rows.length} selected data records · ${e.selection.columns.length} source columns · ${e.selection.skippedBlank} blank records explicitly skipped</div>` : ""}
${csvRawTable(e.records, e.selection?.columns)}<div class='csv-step-footer'>${button("csv-step", "Back to source", null, "", "data-step='1'")}${button("csv-map", "Map columns", "columns", "primary")}</div></section>`;
    }
    function csvMappingGrid() {
      const e = state.csvEditor;
      return `<div class='csv-table-scroll'><table class='csv-mapping-table' aria-label='CSV column mapping'><thead><tr><th>Include</th><th>Source column</th><th>Output column</th><th>Logical type</th><th>Allow null</th><th>Trim spaces</th><th>Empty to null</th><th>Order</th></tr></thead><tbody>${e.mappings
        .map(
          (
            m,
            index,
          ) => `<tr class='${m.include ? "" : "csv-mapping-excluded"}'><td><input type='checkbox' aria-label='Include mapping ${index + 1}' data-csv-map='include' data-index='${index}' ${m.include ? "checked" : ""}></td>
<td><select aria-label='Source column ${index + 1}' data-csv-map='sourceIndex' data-index='${index}' ${!m.include ? "disabled" : ""}>${e.options.matchBy === "name" && !e.selection.columns.some((c) => c.name === m.sourceName) ? `<option value='' selected disabled>Missing: ${E(m.sourceName)}</option>` : ""}${e.selection.columns.map((c) => `<option value='${c.index}' ${(e.options.matchBy === "name" ? c.name === m.sourceName : c.index === m.sourceIndex) ? "selected" : ""}>${c.index + 1}: ${E(c.name)}</option>`).join("")}</select></td>
<td><input aria-label='Output column ${index + 1}' data-csv-map='outputName' data-index='${index}' value='${E(m.outputName)}' ${!m.include ? "disabled" : ""}></td>
<td><select aria-label='Logical type ${index + 1}' data-csv-map='type' data-index='${index}' ${!m.include ? "disabled" : ""}>${["STRING", "INT32", "DOUBLE", "BOOLEAN", "DATE", "TIME", "DATETIME"].map((type) => `<option ${type === m.type ? "selected" : ""}>${type}</option>`).join("")}</select></td>
${["nullable", "trim", "emptyAsNull"].map((key, k) => `<td><input type='checkbox' aria-label='${["Allow null", "Trim spaces", "Empty to null"][k]} ${index + 1}' data-csv-map='${key}' data-index='${index}' ${m[key] ? "checked" : ""} ${!m.include ? "disabled" : ""}></td>`).join("")}
<td><div class='csv-order-buttons'>${button("csv-move", "Earlier", null, "small", `data-index='${index}' data-direction='-1' ${index === 0 ? "disabled" : ""}`)}${button("csv-move", "Later", null, "small", `data-index='${index}' data-direction='1' ${index === e.mappings.length - 1 ? "disabled" : ""}`)}</div></td></tr>`,
        )
        .join("")}</tbody></table></div>`;
    }
    function csvMapPage() {
      const e = state.csvEditor;
      return `<section class='card csv-section'><div class='csv-section-heading'><div><h2>Map source columns to output columns</h2><p>Select, rename, reorder, and convert columns. Source values stay unchanged unless a rule is selected.</p></div>${button("csv-add-column", "Add output column", "plus")}</div>
<div class='csv-map-settings'><label class='form-label'>Match source columns<select id='csv-match-by' data-csv-option='matchBy'><option value='name' ${e.options.matchBy === "name" ? "selected" : ""} ${!e.options.hasHeader ? "disabled" : ""}>By header name</option><option value='position' ${e.options.matchBy === "position" ? "selected" : ""}>By position</option></select></label>
<label class='form-label'>Unquoted null token<input id='csv-null-token' data-csv-option='nullToken' value='${E(e.options.nullToken)}' placeholder='None'><span class='input-hint'>A quoted token remains text. Empty fields remain empty unless “Empty to null” is selected.</span></label></div>
${csvMappingGrid()}<div class='csv-step-footer'><span id='csv-preview-state' class='secondary'>${e.preview ? "Preview matches the current mapping." : "Preview the mapping to validate values."}</span>${button("csv-preview", "Preview mapping", "play", "primary")}</div></section>
<div class='csv-preview-pair'><section class='card csv-preview-panel'><div class='csv-section-heading'><div><h2>Selected source records</h2><p>Values before conversion and mapping.</p></div></div>${csvRawTable(e.selection.rows, e.selection.columns, true)}</section>
<section class='card csv-preview-panel'><div class='csv-section-heading'><div><h2>Mapped output</h2><p>${e.preview?.ok ? "The selected records pass the mapping checks." : e.preview ? "Fix the errors below before saving." : "Run Preview mapping to inspect the result."}</p></div>${button("csv-export", "Download CSV", "download", "small", e.preview?.ok ? "" : "disabled")}</div>${csvOutputTable(e.preview)}</section></div>
${e.preview?.issues.length ? `<section class='card csv-diagnostics' aria-label='CSV mapping errors'><h2>Mapping errors</h2><p>Invalid records are excluded from this preview. Saving is blocked until these errors are corrected.</p>${e.preview.issues.map((issue) => `<div class='issue-row error'>${icon("warning")}<p>${E(issue.message)}</p></div>`).join("")}</section>` : ""}`;
    }
    function csvWorkspace() {
      const e = state.csvEditor;
      return `${heading("Configure CSV provider", "Load a sample, choose records, and define the output table.", button("csv-catalogue", "Back to catalogue", "library") + button("csv-save", "Save provider", "save", "primary", e.preview?.ok ? "" : "disabled"))}
<div class='csv-workspace'><nav class='csv-step-nav' aria-label='CSV configuration steps'>${[
        [1, "Source", "Load a file or paste CSV"],
        [2, "Records", "Choose headers and data rows"],
        [3, "Map and preview", "Define the output columns"],
      ]
        .map(
          ([step, title, description]) =>
            `<button data-action='csv-step' data-step='${step}' class='csv-step ${e.step === step ? "active" : ""}' ${step === e.step ? "aria-current='step'" : ""}><span class='csv-step-number'>${step}</span><span><strong>${title}</strong><small>${description}</small></span></button>`,
        )
        .join(
          "",
        )}<div class='csv-sample-note'>CSV samples stay in this tab. Saved providers retain parsing and mapping settings.</div></nav>
<div class='csv-main'>${e.error ? `<div class='csv-error' role='alert'>${icon("warning")}<span>${E(e.error)}</span></div>` : ""}${e.step === 1 ? csvSourcePage() : e.step === 2 ? csvRowsPage() : csvMapPage()}</div></div>`;
    }
    function configInput(label, key, value, options = {}) {
      return `<label class='form-label'>${E(label)}<input ${options.id ? `id='${E(options.id)}'` : ""} data-config-${options.top ? "field" : "setting"}='${E(key)}' type='${options.type || "text"}' value='${E(value ?? "")}' ${options.min !== undefined ? `min='${options.min}'` : ""}></label>`;
    }
    function configSelect(
      label,
      key,
      value,
      options,
      top = false,
      id = "",
    ) {
      return `<label class='form-label'>${E(label)}<select ${id ? `id='${id}'` : ""} data-config-${top ? "field" : "setting"}='${key}'>${options
        .map((option) => {
          const [v, text] = Array.isArray(option)
            ? option
            : [option, option];
          return `<option value='${E(v)}' ${String(v) === String(value) ? "selected" : ""}>${E(text)}</option>`;
        })
        .join("")}</select></label>`;
    }
    function configArea(label, key, value, top = false, rows = 7, id = "") {
      return `<label class='form-label'>${E(label)}<textarea ${id ? `id='${id}'` : ""} data-config-${top ? "field" : "setting"}='${key}' rows='${rows}' class='mono' spellcheck='false'>${E(value || "")}</textarea></label>`;
    }
    function configCheck(label, key, value, top = false) {
      return `<label class='config-check'><input type='checkbox' data-config-${top ? "field" : "setting"}='${key}' ${value ? "checked" : ""}>${E(label)}</label>`;
    }
    function configDataSelect(label, key, value, top = true) {
      const choices = editorDataChoices(),
        options = choices.length
          ? choices.map((c) => [c.name, c.label])
          : [["", "No declared data"]];
      if (state.configEditor.kind === "schema")
        options.unshift(["", "Validate definition without sample data"]);
      return configSelect(label, key, value, options, top);
    }
    function configSchemaSelect(label, key, value) {
      return configSelect(label, key, value, [
        ["", "No saved schema"],
        ...state.definitions
          .filter((d) => d.kind === "Schema")
          .map((d) => [d.id, d.name]),
      ]);
    }
    function configConnectionSelect(format, value) {
      return configSelect(
        "Connection",
        "connectionId",
        value,
        [
          ["", "Select connection settings"],
          ...state.connections
            .filter((c) => compatibleConnection(c, format))
            .map((c) => [c.id, c.name]),
        ],
        true,
        "config-connection",
      );
    }
    function configParameterGrid(parameters, editable = true) {
      return `<div class='config-scroll'><table aria-label='Typed parameters'><thead><tr><th>Name</th><th>Type</th><th>Required</th><th>Preview / binding value</th>${editable ? "<th></th>" : ""}</tr></thead><tbody>${parameters.map((p, i) => `<tr><td><input data-config-list='parameters' data-index='${i}' data-key='name' value='${E(p.name)}' ${!editable ? "readonly" : ""}></td><td><select data-config-list='parameters' data-index='${i}' data-key='type' ${!editable ? "disabled" : ""}>${types.map((t) => `<option ${t === p.type ? "selected" : ""}>${t}</option>`).join("")}</select></td><td><input type='checkbox' data-config-list='parameters' data-index='${i}' data-key='required' ${p.required ? "checked" : ""} ${!editable ? "disabled" : ""}></td><td><input id='binding-param-${i}' data-config-list='parameters' data-index='${i}' data-key='value' value='${E(p.value ?? "")}'></td>${editable ? `<td>${tiny("config-remove-row", "Remove parameter", "close", `data-list='parameters' data-index='${i}'`)}</td>` : ""}</tr>`).join("")}</tbody></table></div>${editable ? button("config-add-param", "Add parameter", "plus", "small") : ""}`;
    }
    function configPairGrid(list, label) {
      const rows = state.configEditor.settings[list];
      return `<div class='config-section-title'><h3>${E(label)}</h3>${button("config-add-pair", "Add", "plus", "small", `data-list='${list}'`)}</div><div class='config-scroll'><table><thead><tr><th>Name</th><th>Value</th><th></th></tr></thead><tbody>${rows.map((p, i) => `<tr><td><input data-config-pair='${list}' data-index='${i}' data-key='name' value='${E(p.name)}'></td><td><input data-config-pair='${list}' data-index='${i}' data-key='value' value='${E(p.value)}'></td><td>${tiny("config-remove-pair", "Remove", "close", `data-list='${list}' data-index='${i}'`)}</td></tr>`).join("")}</tbody></table></div>`;
    }
    function configValue(value) {
      if (value === null) return '<span class="null-value">NULL</span>';
      if (value === undefined)
        return '<span class="null-value">MISSING</span>';
      if (typeof value === "object")
        return E(value.unsupported || "[Nested value]");
      return E(value);
    }
    function configurationTable(table, label = "Configured preview") {
      if (!table)
        return `<div class='empty-state'><p>Run preview to inspect configured results.</p></div>`;
      return `<div class='config-scroll'><table aria-label='${E(label)}'><thead><tr><th>Record</th>${table.columns.map((c) => `<th>${E(c.name)}<small>${E(c.type)}</small></th>`).join("")}</tr></thead><tbody>${
        table.rows
          .slice(0, 100)
          .map(
            (row, i) =>
              `<tr><td>${i + 1}</td>${table.columns.map((c) => `<td class='config-value'>${configValue(row[c.name])}</td>`).join("")}</tr>`,
          )
          .join("") ||
        `<tr><td colspan='${table.columns.length + 1}'>No records.</td></tr>`
      }</tbody></table></div><p class='config-table-note'>${table.rows.length} sampled result records · ${table.columns.length} columns${table.rejected ? " · " + table.rejected + " rejected" : ""}${table.rows.length > 100 ? " · showing first 100 here" : ""}</p>`;
    }
    function gridToolbar(e, table, mapping) {
      const options = ports.prepared.options;
      return `<div class="field-tools">
      ${table?.rows.length ? `<label>Sample record <input type="number" min="1" max="${table.rows.length}" value="${options.record}" data-grid="record"> of ${table.rows.length}</label>` : "Load a sample to compare values."}
      ${mapping ? `<label>Show <select data-grid="filter">${[["all","All fields"],["changed","Changed"],["invalid","Sample errors"],["included","Included"]].map(([value,label]) =>
          `<option value="${value}" ${options.filter === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <span data-grid-count role="status"></span>${button("bulk-nullable","Allow nulls in visible fields…",null,"small")}` : ""}
    </div>
    <p class="config-table-note">Absent means the field is missing. Null is an explicit missing value. Empty text has zero characters.</p>`;
    }
    function valuesList(value, index, kind) {
      let values;
      try { values = JSON.parse(value || "[]"); } catch (_) { return ""; }
      if (!Array.isArray(values) || values.some(v => typeof v !== "string" || /[\r\n]/.test(v))) return "";
      return `<label>Permitted text values, one per line<textarea data-values="${kind}" data-index="${index}">${E(values.join("\n"))}</textarea></label>`;
    }
    function configFieldGrid(fields, destination = false) {
      const e = state.configEditor,
        sourceColumns = destination ? [] : ports.prepared.table?.columns || [],
        schema = e.kind === "schema";
      const mapping = !schema && !destination;
      return `${mapping ? gridToolbar(e,ports.prepared.table,true) : ""}<div class='config-scroll'><table class='config-fields' aria-label='${destination ? "Destination columns" : schema ? "Schema columns" : "Field mappings"}'><thead><tr>${!schema && !destination ? "<th>Include</th><th class='pinned'>Source field</th>" : ""}<th>${destination ? "Destination column" : "Output column"}</th>${mapping ? "<th>Sample change</th>" : ""}<th>Type</th><th>Nullable</th>${destination ? "<th>Generated</th><th>Has default</th>" : "<th>Trim</th><th>Empty to null</th><th>Default / constraints</th>"}<th>Order</th></tr></thead><tbody>${fields
        .map(
          (field, i) => `<tr>
${!schema && !destination ? `<td><input type='checkbox' data-config-column='include' data-index='${i}' ${field.include !== false ? "checked" : ""}></td><td class='pinned'><select data-config-column='source' data-index='${i}'>${!sourceColumns.some((c) => c.name === field.source) ? `<option value='${E(field.source || "")}' selected>Missing: ${E(field.source || "select field")}</option>` : ""}${sourceColumns.map((c) => `<option value='${E(c.name)}' ${c.name === field.source ? "selected" : ""}>${E(c.name)}${c.nested ? " (nested)" : ""}</option>`).join("")}</select></td>` : ""}
<td><input aria-label='Column name ${i + 1}' data-config-column='name' data-destination='${destination}' data-index='${i}' value='${E(field.name)}'></td>${mapping ? `<td class="field-sample" data-sample-row="${i}"></td>` : ""}<td><select data-config-column='type' data-destination='${destination}' data-index='${i}'>${types.map((type) => `<option ${type === field.type ? "selected" : ""}>${type}</option>`).join("")}</select></td>
<td><input type='checkbox' data-config-column='nullable' data-destination='${destination}' data-index='${i}' ${field.nullable ? "checked" : ""}></td>
${destination ? ["generated", "hasDefault"].map((key) => `<td><input type='checkbox' data-config-column='${key}' data-destination='true' data-index='${i}' ${field[key] ? "checked" : ""}></td>`).join("") : `<td><input type='checkbox' data-config-column='trim' data-index='${i}' ${field.trim ? "checked" : ""}></td><td><input type='checkbox' data-config-column='emptyAsNull' data-index='${i}' ${field.emptyAsNull ? "checked" : ""}></td><td><details><summary>Value rules</summary><div class='config-field-rules'><label><input type='checkbox' data-config-column='defaultEnabled' data-index='${i}' ${field.defaultEnabled ? "checked" : ""}>Default only when missing</label><input aria-label='Missing default ${i + 1}' data-config-column='defaultValue' data-index='${i}' value='${E(field.defaultValue ?? "")}' placeholder='Default value'>${["min", "max", "minLength", "maxLength"].filter(key => field[key] != null || (field.type === "STRING" ? key.endsWith("Length") : !key.endsWith("Length") && !["DATE","BOOLEAN","TIMESTAMP"].includes(field.type))).map((key) => `<label>${E(key)}<input type='number' data-config-column='${key}' data-index='${i}' value='${E(field[key] ?? "")}'></label>`).join("")}${valuesList(field.allowedText ?? JSON.stringify(field.allowed || []), i, "fields")}<label>Permitted values (JSON array)<input data-config-column='allowedText' data-index='${i}' value='${E(field.allowedText ?? JSON.stringify(field.allowed || []))}'></label></div></details></td>`}
<td><div class='config-row-actions'>${tiny("config-move-row", "Move earlier", "history", `data-list='${destination ? "destinationColumns" : "fields"}' data-index='${i}' data-direction='-1' ${i === 0 ? "disabled" : ""}`)}${tiny("config-move-row", "Move later", "down", `data-list='${destination ? "destinationColumns" : "fields"}' data-index='${i}' data-direction='1' ${i === fields.length - 1 ? "disabled" : ""}`)}${tiny("config-remove-row", "Remove column", "close", `data-list='${destination ? "destinationColumns" : "fields"}' data-index='${i}'`)}</div></td></tr>`,
        )
        .join(
          "",
        )}</tbody></table></div>${button("config-add-field", destination ? "Add destination column" : "Add output column", "plus", "small", `data-list='${destination ? "destinationColumns" : "fields"}'`)}`;
    }
    function configRuleGrid(validation = false) {
      const e = state.configEditor,
        table = ports.prepared.table, columns = table?.columns || [];
      const operations = validation
        ? [
            ["required", "Required / non-null"],
            ["min", "Minimum value"],
            ["max", "Maximum value"],
            ["minLength", "Minimum text length"],
            ["maxLength", "Maximum text length"],
            ["allowed", "Permitted values (JSON array)"],
          ]
        : [
            ["trim", "Trim ordinary spaces"],
            ["upper", "Uppercase ASCII"],
            ["lower", "Lowercase ASCII"],
            ["convert", "Convert logical type"],
            ["emptyAsNull", "Empty text to null"],
          ];
      return `${gridToolbar(e,table,false)}<div class='config-scroll'><table aria-label='${validation ? "Validation rules" : "Transformation rules"}'><thead><tr><th class='pinned'>Field</th><th>Operation</th><th>${validation ? "Value" : "Target type / nullable"}</th><th>After rule</th><th>Order</th></tr></thead><tbody>${e.rules.map((rule, i) => `<tr><td class='pinned'><select data-config-list='rules' data-index='${i}' data-key='field'>${!columns.some((c) => c.name === rule.field) ? `<option value='${E(rule.field)}'>Missing: ${E(rule.field)}</option>` : ""}${columns.map((c) => `<option ${c.name === rule.field ? "selected" : ""}>${E(c.name)}</option>`).join("")}</select></td><td><select data-config-list='rules' data-index='${i}' data-key='operation'>${operations.map(([value, label]) => `<option value='${value}' ${value === rule.operation ? "selected" : ""}>${label}</option>`).join("")}</select></td><td>${validation ? `${rule.operation === "allowed" ? valuesList(rule.value, i, "rules") : ""}<input data-config-list='rules' data-index='${i}' data-key='value' value='${E(rule.value ?? "")}' ${rule.operation === "required" ? "disabled" : ""}>` : `<select data-config-list='rules' data-index='${i}' data-key='type' ${rule.operation !== "convert" ? "disabled" : ""}>${types.map((t) => `<option ${t === rule.type ? "selected" : ""}>${t}</option>`).join("")}</select><label><input type='checkbox' data-config-list='rules' data-index='${i}' data-key='nullable' ${rule.nullable ? "checked" : ""} ${rule.operation !== "convert" ? "disabled" : ""}>Nullable</label>`}</td><td class="field-sample" data-sample-row="${i}"></td><td>${tiny("config-move-row", "Move rule earlier", "history", `data-list='rules' data-index='${i}' data-direction='-1' ${i === 0 ? "disabled" : ""}`)}${tiny("config-move-row", "Move rule later", "down", `data-list='rules' data-index='${i}' data-direction='1' ${i === e.rules.length - 1 ? "disabled" : ""}`)}${tiny("config-remove-row", "Remove rule", "close", `data-list='rules' data-index='${i}'`)}</td></tr>`).join("")}</tbody></table></div>${button("config-add-rule", "Add rule", "plus")}`;
    }
    function joinHelp(e, left, right) {
      const choices = [
        ["INNER", "Matching records only"], ["LEFT", "Keep every left record"],
        ["RIGHT", "Keep every right record"], ["FULL", "Keep both sides"],
      ];
      const hints = {
        "many-to-one": "Right keys must be unique.",
        "one-to-many": "Left keys must be unique.",
        "one-to-one": "Both sides must have unique keys.",
        "many-to-many": "Repeated keys can multiply output rows.",
      };
      const { outcome, sides } = ports.prepared.join;
      const summary = (table, side) => {
        const { names, nulls, duplicate, missing } = sides[side];
        return `<div><strong>${side === "left" ? "Left" : "Right"} · ${table.rows.length} rows</strong>
        <p>${names.map(E).join(" + ")}</p>${nulls} null keys · ${duplicate} duplicate groups
        <p>${missing.length} unmatched ${missing.slice(0, 3).map(E).join(", ")}</p></div>`;
      };
      return `<details class="sample-help" ${e.showJoinHelp ? "open" : ""}><summary>Help me match records</summary>
      <label>Rows to keep <select data-config-setting="joinType">${choices.map(([type, text]) =>
          `<option value="${type}" ${type === e.settings.joinType ? "selected" : ""}>${text} (${type})</option>`).join("")}</select></label>
      <p>All key pairs must match together. ${E(hints[e.settings.cardinality] || "")}</p>
      <div class="config-grid">${summary(left,"left")}${summary(right,"right")}</div>
      <strong>Sample · ${E(outcome)}</strong>
      ${[...(left.qualifications || []), ...(right.qualifications || [])].some(q => /cap|limit/i.test(q)) ? "<p>Provisional counts. The sample is capped.</p>" : ""}
    </details>`;
    }
    function configJoinFields() {
      const e = state.configEditor;
      const { left, right, error } = ports.prepared;
      if (error) return `<div class='config-error'>` + E(error) + "</div>";
      // ensureConfigurationFields has set the projection.
      const select = (side, value, index) =>
        `<select data-config-list='keys' data-index='${index}' data-key='${side}'>${(side === "left" ? left : right).columns.map((c) => `<option ${c.name === value ? "selected" : ""}>${E(c.name)}</option>`).join("")}</select>`;
      return `${joinHelp(e, left, right)}<h2>Match fields</h2><p>Each key pair compares the same logical type. Null keys do not match.</p><div class='config-scroll'><table aria-label='Join key pairs'><thead><tr><th>Left field</th><th>Right field</th><th></th></tr></thead><tbody>${e.keys.map((key, i) => `<tr><td>${select("left", key.left, i)}</td><td>${select("right", key.right, i)}</td><td>${tiny("config-remove-row", "Remove key pair", "close", `data-list='keys' data-index='${i}'`)}</td></tr>`).join("")}</tbody></table></div>${button("config-add-key", "Add key pair", "plus")}<h2>Output fields</h2><div class='config-scroll'><table aria-label='Join projection'><thead><tr><th>Include</th><th>Input</th><th>Field</th><th>Output name</th></tr></thead><tbody>${e.projection.map((field, i) => `<tr><td><input type='checkbox' data-config-list='projection' data-index='${i}' data-key='include' ${field.include !== false ? "checked" : ""}></td><td>${E(field.side)}</td><td>${E(field.field)}</td><td><input data-config-list='projection' data-index='${i}' data-key='name' value='${E(field.name)}'></td></tr>`).join("")}</tbody></table></div>`;
    }
    function configurationSettings() {
      if (state.configEditor.kind === "sample") return sampleSettings();
      const e = state.configEditor,
        s = e.settings;
      if (e.kind === "provider")
        return `<div class='config-grid'>${configSelect("Source format", "format", e.format, ["CSV", "JSON", "XML", "JDBC", "HTTP JSON"], true)}${configInput("Catalogue name", "name", e.name, { top: true, id: "provider-name" })}${configInput("Source/result filename", "fileName", e.fileName, { top: true })}${configInput("Description", "description", e.description, { top: true })}</div>
${
    e.format === "JSON"
      ? configInput("Array member (blank for root array)", "member", s.member)
      : e.format === "XML"
  ? `<div class='config-grid'>${configInput("Root element local name", "rootName", s.rootName)}${configInput("Repeated row element", "rowName", s.rowName)}${configInput("Namespace URI", "namespaceURI", s.namespaceURI)}</div>`
  : e.format === "JDBC"
    ? `<div class='config-grid'>${configSelect(
        "Read mode",
        "readMode",
        s.readMode,
        [
          ["table", "Existing table"],
          ["query", "Read-only source query"],
        ],
      )}${configInput("Source schema", "schema", s.schema)}${configInput("Source table", "table", s.table)}</div>${s.readMode === "query" ? configArea("Source-native SELECT query", "query", s.query) + configParameterGrid(e.parameters) : ""}<div class='notice'>${icon("info")}Preview maps the JDBC result sample supplied below. It does not run this query or test a database connection.</div>`
    : `<div class='config-grid'>${configInput("GET endpoint", "endpoint", s.endpoint)}${configInput("Credential reference", "credentialRef", s.credentialRef)}${configInput("Connect timeout (ms)", "connectTimeout", s.connectTimeout, { type: "number", min: 1 })}${configInput("Read timeout (ms)", "readTimeout", s.readTimeout, { type: "number", min: 1 })}${configInput("Recorded response status", "status", s.status, { type: "number" })}${configInput("Recorded response content type", "contentType", s.contentType)}${configInput("Response array member", "member", s.member)}</div>${configPairGrid("queryParams", "GET query parameters")}${configPairGrid("headers", "Permitted headers")}<div class='notice'>${icon("info")}The request is validated locally. Preview uses the supplied HTTP response; no live request is sent.</div>`
  }
<div class='config-section-title'><h2>${e.format === "JDBC" ? "Result sample" : e.format === "HTTP JSON" ? "Response body sample" : "Source sample"}</h2>${button("config-example", "Load example", "file")}</div><label class='form-label'>Load sample file<input id='config-sample-file' type='file' accept='.json,.xml,.txt,application/json,application/xml,text/plain'></label>${configArea("Paste sample data", "raw", e.raw, true, 10, "config-source-text")}<div class='config-grid'>${configInput("First data record", "firstRecord", s.firstRecord, { type: "number", min: 1 })}${configInput("Last data record (blank for all)", "lastRecord", s.lastRecord, { type: "number", min: 1 })}${configSchemaSelect("Use saved output schema", "schemaId", s.schemaId || "")}</div>${button("config-analyze", "Read sample and map fields", "table", "primary")}`;
      if (e.kind === "connection")
        return `<div class='config-grid'>${configInput("Connection name", "name", e.name, { top: true, id: "new-source-name" })}${configSelect("Connector", "connector", s.connector, ["CSV", "JSON", "XML", "JDBC", "HTTP JSON"], false, "new-source-format")}${configInput(s.connector === "JDBC" ? "JDBC URL" : s.connector === "HTTP JSON" ? "Base URL" : "Base directory", "location", s.location, { id: "new-source-location" })}${configInput("Credential reference", "credentialRef", s.credentialRef, { id: "connection-credential" })}${s.connector === "JDBC" ? configSelect("JDBC product", "driver", s.driver, ["SQLite", "H2"]) : ""}${s.connector === "HTTP JSON" ? configInput("Connect timeout (ms)", "connectTimeout", s.connectTimeout, { type: "number", min: 1 }) + configInput("Read timeout (ms)", "readTimeout", s.readTimeout, { type: "number", min: 1 }) : ""}${configInput("Description", "description", e.description, { top: true, id: "new-source-description" })}</div><div class='notice'>${icon("info")}Validate settings checks required fields and syntax without contacting anything. Test connection is a separate, explicit check of the endpoint; in this mockup it is simulated and nothing is contacted.</div>${button("config-validate-connection", "Validate settings", "shield", "primary")}${button("config-test-connection", s.connector === "HTTP JSON" ? "Test connection (handshake)" : "Test connection", "link")}${s.connector === "HTTP JSON" ? button("config-test-connection-get", "Test with GET request", "link") : ""}${e.test ? `<div class='notice ${e.test.outcome === "REACHABLE" ? "" : "amber"}' data-connection-test>${icon(e.test.outcome === "REACHABLE" ? "circleCheck" : "warning")}Live test (simulated): <strong>${E(e.test.outcome)}</strong> · ${E(e.test.detail)}. Not stored, and not required before execution.</div>` : ""}`;
      if (e.kind === "runtime")
        return `<div class='config-grid'>${configInput("Preview rows per input", "previewLimit", s.previewLimit, { type: "number", min: 1 })}${configInput("Final preview rows", "resultLimit", s.resultLimit ?? s.previewLimit, { type: "number", min: 1 })}${configInput("Total source-record budget", "maxInputRecords", s.maxInputRecords, { type: "number", min: 1 })}${configInput("Generated-record budget", "maxGeneratedRows", s.maxGeneratedRows, { type: "number", min: 1 })}${configInput("Working payload budget (bytes)", "maxPayloadBytes", s.maxPayloadBytes, { type: "number", min: 1 })}${configInput("Operation deadline (ms)", "deadlineMs", s.deadlineMs, { type: "number", min: 1 })}${configSelect(
          "Invalid-record policy",
          "policy",
          s.policy,
          [
            ["fail", "Fail operation"],
            ["skip", "Skip within rejection budget"],
          ],
        )}${configInput("Maximum rejected records", "maxRejected", s.maxRejected, { type: "number", min: 0 })}</div><p>These limits are enforced by local sample processing. SQLite/DuckDB engine-specific memory and temporary-storage settings require the host backend.</p>`;
      if (e.kind === "binding")
        return `<div class='notice'>${icon("table")}${E(e.provider.name)}. Configure the operation's dataset name, parameters, connection, and optional schema.</div><div class='config-grid'>${configInput("Logical dataset name", "name", e.name, { top: true, id: "binding-name" })}${configInput("SQL alias", "alias", s.alias, { id: "binding-alias" })}${e.provider.kind !== "View" ? configConnectionSelect(e.provider.format, s.connectionId) + button("config-new-connection", "Configure connection", "database") : ""}${configSchemaSelect("Input schema", "schemaId", s.schemaId)}</div>${configParameterGrid(e.parameters, false)}<p>Saving validates the binding contract. Preview validates the supplied records. No external data is read by Save binding.</p>`;
      if (e.kind === "source-stage")
        return `<div class='config-grid'>${configSelect(
          "Input binding",
          "bindingId",
          s.bindingId,
          state.sources.map((b) => [b.id, b.name]),
        )}${configInput("Stage name", "name", e.name, { top: true })}${configInput("Result name", "output", e.output, { top: true })}</div>`;
      if (e.kind === "pipeline") return configurationPipeline();
      let main = `<div class='config-grid'>${
        !e.stageId &&
        [
          "schema",
          "mapping",
          "transform",
          "validation",
          "join",
          "query",
        ].includes(e.kind)
          ? configSelect(
              "Configuration type",
              "definitionKind",
              e.kind,
              [
                ["schema", "Schema"],
                ["mapping", "Field mapping"],
                ["transform", "Transformation rules"],
                ["validation", "Validation rules"],
                ["join", "Join"],
                ["query", "SQL query"],
              ],
              true,
            )
          : ""
      }${
        // A stage is configured on its tab (inline), where Stage settings
        // hold its name; only a definition is named here.
        e.inline
          ? ""
          : configInput("Definition name", "name", e.name, { top: true, id: "definition-name" }) +
            configInput("Description", "description", e.description, { top: true })
      }${e.kind !== "query" ? configDataSelect("Input data", "input", e.input) : ""}</div>`;
      if (
        e.stageId &&
        ["transform", "validation", "join", "query"].includes(e.kind)
      ) {
        const kind = {
          transform: "Transform",
          validation: "Transform",
          join: "Join",
          query: "SQL query",
        }[e.kind];
        main += configSelect(
          "Load reusable configuration",
          "reuseDefinitionId",
          e.settings.reuseDefinitionId || "",
          [
            ["", "Keep current settings"],
            ...state.definitions
              .filter(
                (d) =>
                  d.kind === kind &&
                  (e.kind !== "validation" || d.ruleKind === "validation"),
              )
              .map((d) => [d.id, d.name]),
          ],
        );
      }
      if (e.kind === "join")
        main += `<div class='config-grid'>${configDataSelect("Right input", "rightInput", s.rightInput, false)}${configSelect("Join type", "joinType", s.joinType, ["INNER", "LEFT", "RIGHT", "FULL"])}${configSelect("Expected relationship", "cardinality", s.cardinality, ["many-to-many", "many-to-one", "one-to-many", "one-to-one"])}</div>`;
      if (e.kind === "query")
        main += `<fieldset class='config-input-scope'><legend>Declared query inputs</legend>${editorDataChoices()
          .map(
            (c) =>
              `<label><input type='checkbox' data-config-query-input='${E(c.name)}' ${s.inputs?.includes(c.name) ? "checked" : ""}>${E(c.label)}</label>`,
          )
          .join(
            "",
          )}</fieldset><p>Continue to Query and parameters to edit SQL. Only declared inputs and earlier results are in scope.</p>`;
      if (e.kind === "output") main = configurationOutputSettings();
      return main;
    }
    function configurationOutputSettings() {
      const e = state.configEditor,
        s = e.settings,
        jdbc = s.format === "JDBC";
      return `<div class='config-grid'>${configDataSelect("Prepared input result", "input", e.input)}${configSelect("Output format", "format", s.format, ["CSV", "JSON", "XML", "JDBC"])}${configInput(jdbc ? "Destination table" : "Destination filename", jdbc ? "table" : "name", jdbc ? s.table : s.name, { id: "binding-param-0" })}${configSelect(
        "Publication mode",
        "mode",
        jdbc ? "APPEND" : s.mode,
        jdbc
          ? [["APPEND", "Append to existing table in one transaction"]]
          : [
              ["CREATE_NEW", "Create new; fail if it exists"],
              ["REPLACE", "Replace complete file"],
            ],
      )}</div>
${s.format === "CSV" ? `<div class='config-grid'>${configInput("Delimiter", "delimiter", s.delimiter)}${configInput("Quote character", "quote", s.quote)}${configInput("Null token", "nullToken", s.nullToken)}${configSelect("Record separator", "lineEnding", s.lineEnding, ["LF", "CRLF"])}${configSelect("Encoding", "encoding", "UTF-8", ["UTF-8"])}${configCheck("Write header", "header", s.header)}</div>` : s.format === "JSON" ? configCheck("Pretty-print JSON", "pretty", s.pretty) : s.format === "XML" ? `<div class='config-grid'>${configInput("Root element", "rootName", s.rootName)}${configInput("Row element", "rowName", s.rowName)}${configInput("Namespace URI", "namespaceURI", s.namespaceURI)}</div>` : `<div class='config-grid'>${configConnectionSelect("JDBC", s.connectionId || "")}${button("config-new-connection", "Configure JDBC connection", "database")}${configInput("Destination schema", "schema", s.schema)}</div><p>Supply destination metadata below. Unmapped required columns fail unless they are generated or have database defaults.</p><div class='config-section-title'><h2>Destination column metadata</h2>${button("config-destination-from-input", "Start from input schema", "table")}</div>${configFieldGrid(e.destinationColumns, true)}<div class='notice'>${icon("info")}Preview prepares column mappings and bound parameter sets. No database INSERT or transaction is executed.</div>`}
${configSelect("Load saved output mapping", "mappingId", s.mappingId || "", [["", "Configure mapping below"], ...state.definitions.filter((d) => d.kind === "Mapping").map((d) => [d.id, d.name])])}`;
    }
    function configurationPipeline() {
      const e = state.configEditor;
      const bindings = e.bindings;
      return `${
        e.isNew
          ? configSelect(
              "Starting configuration",
              "startTemplate",
              e.startTemplate,
              [
                ["current", "Copy current pipeline"],
                ["empty", "Source and output only"],
              ],
              true,
            )
          : ""
      }${configInput("Pipeline name", "name", e.name, { top: true, id: "new-pipeline-name" })}<div class='config-scroll'><table aria-label='Pipeline inputs and outputs'><thead><tr><th>Stage</th><th>Kind</th><th>Input</th><th>Named result</th></tr></thead><tbody>${e.stages
        .map((stage, i) => {
          const names = [
            ...bindings.map((b) => b.name),
            ...e.stages.slice(0, i).map((s) => s.output),
          ];
          return `<tr><td>${E(stage.name)}</td><td>${E(stage.kind)}</td><td>${stage.kind === "Output" ? E(e.settings.finalResult) : stage.kind === "SQL query" ? E(ports.displayedInputs(stage, bindings).join(" + ") || "Unresolved SQL") : stage.kind === "Source" ? `<select data-config-pipeline='bindingId' data-index='${i}'>${bindings.map((b) => `<option value='${E(b.id)}' ${b.id === stage.bindingId ? "selected" : ""}>${E(b.name)}</option>`).join("")}</select>` : `<select data-config-pipeline='input' data-index='${i}'>${names.map((name) => `<option ${name === stage.input ? "selected" : ""}>${E(name)}</option>`).join("")}</select>`}${stage.kind === "Join" ? " + " + E(stage.rightInput) : ""}</td><td><input data-config-pipeline='output' data-index='${i}' value='${E(stage.output)}'></td></tr>`;
        })
        .join("")}</tbody></table></div>${configSelect(
        "Final result",
        "finalResult",
        e.settings.finalResult,
        e.stages.filter((s) => s.kind !== "Output").map((s) => s.output),
      )}<p>Each stage can consume declared inputs and earlier results. Preview validates the selected wiring and processing rules. Add and configure further stages from the workbench after saving.</p>`;
    }
    function configurationFields() {
      const e = state.configEditor;
      if (e.kind === "provider")
        return `${configurationTable(e.rawTable, "Source records")}<div class='config-section-title'><h2>Source to output mapping</h2>${configSchemaSelect("Apply saved schema", "schemaId", e.settings.schemaId || "")}</div>${configFieldGrid(e.fields)}`;
      if (e.kind === "query")
        return `${configArea("Portable read-only SQL", "sql", e.settings.sql, false, 12, "definition-content")}${configParameterGrid(e.parameters)}${configSchemaSelect("Expected result schema", "resultSchemaId", e.settings.resultSchemaId)}${configCheck("Expose as a read-only catalogue view", "view", e.view, true)}<p>The local preview evaluates its documented SQL subset over selected sample data. Apache Calcite and database engines are not connected.</p>`;
      if (e.kind === "transform" || e.kind === "validation")
        return configRuleGrid(e.kind === "validation");
      if (e.kind === "join") return configJoinFields();
      if (e.kind === "binding")
        return `${configFieldGrid(e.fields)}<p>Leave no selected fields to use the provider's declared output unchanged.</p>`;
      // Schema, mapping and output: single-section kinds have no Fields.
      return configFieldGrid(e.fields);
    }
    function configurationPreview() {
      const e = state.configEditor;
      const counts = e.preview?.joinCounts;
      return `${button("config-preview", e.preview ? "Run again" : "Run configured preview", "play", "primary")}${e.requestText ? `<h2>Prepared request</h2><pre class='definition-detail-code'>${E(e.requestText)}</pre>` : ""}${
        counts
          ? `<div class='config-counts'>${Object.entries(counts)
              .map(
                ([key, value]) =>
                  `<div><small>${E(key)}</small><strong>${value}</strong></div>`,
              )
              .join("")}</div>`
          : ""
      }
${configurationTable(e.preview)}${e.preview?.qualifications?.length ? `<div class='notice amber'>${icon("info")}Sample qualifications: ${e.preview.qualifications.map(E).join(" · ")}</div>` : ""}
${e.preview?.issues?.length ? `<section class='config-diagnostics'><h2>Record diagnostics</h2>${e.preview.issues.map((i) => `<p>${E(i.message)}</p>`).join("")}</section>` : ""}
${e.serialized ? `<h2>${e.settings.format === "JDBC" ? "Prepared transactional append plan" : "Serialized output"}</h2><pre class='config-serialized'>${E(e.serialized)}</pre>${e.settings.format !== "JDBC" ? button("config-download", "Download prepared " + e.settings.format, "download") : ""}` : ""}`;
    }
    function configurationWorkspace() {
      const e = state.configEditor;
      const titles = {
        sample: "Reload source sample",
        provider: "Configure " + e.format + " reader",
        schema: "Configure schema",
        mapping: "Configure field mapping",
        transform: "Configure transformations",
        validation: "Configure validation",
        join: "Configure join",
        query: "Configure SQL query",
        pipeline: "Configure pipeline",
        output: "Configure output",
        connection: "Configure connection",
        runtime: "Configure preview and execution",
        binding: "Configure input binding",
        "source-stage": "Configure source stage",
      };
      const single = [
        "connection",
        "runtime",
        "pipeline",
        "source-stage",
      ].includes(e.kind);
      const sections = single
        ? [["settings", "Settings"]]
        : e.kind === "sample"
          ? [
              ["settings", "Load sample"],
              ["preview", "Preview and errors"],
            ]
          : [
              [
                "settings",
                e.kind === "provider"
                  ? "Source settings"
                  : "Inputs and settings",
              ],
              [
                "fields",
                ["transform", "validation"].includes(e.kind)
                  ? "Rules"
                  : e.kind === "query"
                    ? "Query and parameters"
                    : "Fields and mapping",
              ],
              ["preview", "Preview and errors"],
            ];
      const saveAction =
        e.kind === "binding"
          ? "confirm-binding"
          : e.kind === "connection"
            ? "confirm-source"
            : "config-save";
      // The body first: reading its input can set the input error shown
      // above it.
      const body =
        e.section === "settings"
          ? configurationSettings()
          : e.section === "fields"
            ? configurationFields()
            : configurationPreview();
      const saveLabel = {
        binding: e.bindingId ? "Apply input to draft" : "Add input to draft",
        connection: "Save connection", sample: "Use sample", runtime: "Save namespace limits",
        output: "Apply output to draft", pipeline: e.isNew ? "Create pipeline v1" : "Apply to draft",
        provider: e.providerId ? "Create reader revision" : "Register reader",
      }[e.kind] || (e.definitionId ? "Create revision" : "Save definition");
      const back = e.returnTo ? "Back to " + (e.returnTo.kind === "binding" ? "binding" : "output") :
        ({ providers: "Back to Catalogue", sources: "Back to Connections", catalog: "Back to library" }[e.from] || "Back to Workbench");
      return `${heading(titles[e.kind], "Namespace " + E(activeNamespace().name) + " · Editing in " + E(activeDesignWorkspace().name) + (e.kind === "runtime" ? " · Shared by every workspace in this namespace" : ""), button("config-back", back, "grid") + button(saveAction, saveLabel, "save", "primary"))}
<div class='config-workspace'><nav class='config-navigation' aria-label='Configuration steps'>${sections.map(([section, label], i) => `<button data-action='config-section' data-section='${section}' class='${e.section === section ? "active" : ""}' ${e.section === section ? "aria-current='step'" : ""}><span>${i + 1}</span>${E(label)}</button>`).join("")}</nav>
<section class='card config-main'>${e.error ? `<div class='config-error' role='alert'>${E(e.error)}</div>` : ""}${e.message ? `<div class='notice'>${icon("info")}${E(e.message)}</div>` : ""}${e.inputError ? `<div class='config-error'>${E(e.inputError)}</div>` : ""}${body}${single && e.preview ? configurationTable(e.preview) : ""}
${!single && e.section !== "preview" ? `<div class='config-footer'>${button("config-section", e.section === "settings" && e.kind !== "sample" ? "Continue to fields" : "Continue to preview", "check", "primary", `data-section='${e.section === "settings" && e.kind !== "sample" ? "fields" : "preview"}'`)}</div>` : single ? `<div class='config-footer'>${button("config-preview", "Validate configuration", "shield")}</div>` : ""}</section></div>`;
    }
    function sampleReloadButton(provider, binding) {
      if (!provider?.csvMapping && !provider?.sourceConfiguration)
        return "";
      return button(
        "reload-provider-sample",
        "Reload sample",
        "upload",
        "",
        binding
          ? `data-binding-id='${E(binding.id)}'`
          : `data-id='${E(provider.id)}' data-version='${provider.version}'`,
      );
    }
    function sampleSettings() {
      const editor = state.configEditor,
        binding = sampleBinding(editor),
        provider = editor.provider;
      const mapping =
        provider.csvMapping?.mappings ||
        provider.sourceConfiguration.mapping;
      return `<h2>${E(provider.name)}</h2><p>Load records for this existing reader contract. Its parsing settings, field mapping, and pipeline bindings are retained. Sample contents stay in this tab.</p>
<div class='detail-fields'><div class='detail-field'><span>Connection</span><strong>${E(state.connections.find((connection) => connection.id === binding.connectionId)?.name || "Any connection (reader sample)")}</strong></div><div class='detail-field'><span>Expected filename</span><strong>${E(editor.fileName || "Recorded result/response")}</strong></div></div>
${
    editor.bindingId
      ? `<h3>Bound parameters</h3>${Object.entries(binding.parameters)
    .map(
      ([name, value]) =>
        `<div class='key-value'><span>${E(name)}</span><strong>${E(value)}</strong></div>`,
    )
    .join("")}`
      : configParameterGrid(editor.parameters, false)
  }
<h3>Saved field mapping</h3><div class='config-scroll'><table aria-label='Saved sample mapping'><thead><tr><th>Source</th><th>Output</th><th>Type</th></tr></thead><tbody>${mapping
        .filter((field) => field.include !== false)
        .map(
          (field) =>
            `<tr><td>${E(field.source ?? field.sourceName ?? "Column " + (Number(field.sourceIndex) + 1))}</td><td>${E(field.name ?? field.outputName)}</td><td>${E(field.type)}</td></tr>`,
        )
        .join("")}</tbody></table></div>
${["JDBC", "HTTP JSON"].includes(provider.format) ? `<div class='notice'>${icon("info")}Supply a recorded result for the displayed connection and bound parameter values. No live request or query is executed.</div>` : ""}
<label class='form-label'>Load matching sample file<input id='config-sample-file' type='file'></label>${configArea("Paste sample data", "raw", editor.raw, true, 12, "config-source-text")}`;
    }

    return {
      csvRawTable, csvOutputTable, csvSourcePage, csvRowsPage, csvMappingGrid, csvMapPage,
      csvWorkspace, configInput, configSelect, configArea, configCheck, configDataSelect,
      configSchemaSelect, configConnectionSelect, configParameterGrid, configPairGrid, configValue, configurationTable,
      gridToolbar, valuesList, configFieldGrid, configRuleGrid, joinHelp, configJoinFields,
      configurationSettings, configurationOutputSettings, configurationPipeline, configurationFields, configurationPreview, configurationWorkspace,
      sampleReloadButton, sampleSettings
    };
  }

  function createResults(ports) {
    "use strict";
    const labels = {
      portfolio: "Portfolio", isin: "ISIN", instrument: "Instrument", assetClass: "Asset class",
      currency: "Currency", units: "Units", marketValue: "Market value (USD)",
      price: "Price", name: "Name", rate: "Rate",
    };
    const {
      state, button, currentSample, E, icon, previewStatus, resultRows,
      badge, metadata, heading, tiny, engineSelection
    } = ports;
    function results() {
      const r = state.result,
        issues = r?.issues || [],
        count = r?.rows?.length || 0;
      return `<section class='card results-card' aria-label='Query results'><div class='results-header'><div class='results-tabs' role='tablist' aria-label='Result views'>${[
        ["results", "Results", count],
        ["schema", "Schema", r?.columns?.length || 0],
        ["issues", "Issues", issues.length],
        ["lineage", "Lineage", null],
        ["logs", "Activity", null],
      ]
        .map(
          ([id, label, n]) =>
            `<button class='tab ${state.resultTab === id ? "active" : ""}' role='tab' aria-selected='${state.resultTab === id}' data-action='result-tab' data-tab='${id}'>${label}${n !== null ? `<span class='tab-count'>${n}</span>` : ""}</button>`,
        )
        .join(
          "",
        )}</div><div class='results-tools'>${button("export-csv", "Export table as CSV", "download", "small subtle", currentSample() ? "" : "disabled")}</div></div>${state.running ? `<div class='progress-strip'><span class='spinner' aria-hidden='true'></span><span role='status'>${E(state.running.status)} · stage ${Math.min(state.running.completed.length + 1, state.running.total)} of ${state.running.total} · local preview</span><div class='progress-track'><div class='progress-fill' style='width:${Math.round((state.running.completed.length / state.running.total) * 100)}%'></div></div>${button("cancel-run", "Cancel", "stop", "small subtle")}</div>` : ""}<div class='results-summary'><div class='summary-items'><span class='${r && !r.ok ? "summary-error" : "summary-good"}'>${icon(!r ? "info" : r.ok ? "circleCheck" : "warning")} <span data-preview-state>${previewStatus()}</span></span>${r?.ok ? `<span>${E(state.resultLabel)}</span>` : ""}${state.preview ? `<span>${E(state.preview.scope)} · ${state.preview.version ? 'v' + state.preview.version : 'Unsaved draft'} · ${new Date(state.preview.at).toLocaleTimeString()}</span>` : ""}<span>${E(state.preview && !currentSample() ? state.preview.engine : engineLabel())} · demo</span></div><span>Destination unchanged</span></div>${r && !r.ok ? `<div class='results-message error'>${icon("warning")} ${E(issues[0].message)}</div>` : r?.unmatched && state.resultTab === "results" ? `<div class='results-message'>${icon("info")} ${r.unmatched} input records did not match a joined dataset.${button("show-issues", "Inspect", "eye", "small subtle")}</div>` : ""}${r?.qualifications?.length ? `<div class='results-message sample-coverage'>${E(r.qualifications.join(" "))}</div>` : ""}<div id='result-content'>${resultContent()}</div></section>`;
    }
    function resultContent() {
      const r = state.result;
      if (state.resultTab === "issues") return issuesView();
      if (state.resultTab === "schema") return schemaView(r?.columns || []);
      if (state.resultTab === "lineage") return lineageView();
      if (state.resultTab === "logs") return activityView();
      // A pipeline just opened has not been previewed: nothing failed.
      if (!r)
        return `<div class='empty-state'>${icon("play")}<h3>No preview yet</h3><p>Preview the selected stage or the pipeline to see its result here. Previews read sample data only.</p></div>`;
      if (!r.ok)
        return !state.stages.some(s => s.kind === "SQL query")
          ? `<div class="empty-state"><h3>Preview needs attention</h3>${button("inspect-issues","Review issues","warning")}</div>`
          : `<div class='empty-state'>${icon("code")}<h3>Resolve the query issue</h3><p>Your previous sources and destination are unchanged. Edit the query or restore the sample to continue.</p>${button("reset-query", "Restore sample query", "refresh", "small")}</div>`;
      return resultTable();
    }
    function cell(value, column) {
      if (value == null)
        return `<span class='null-value' aria-label='null value'>NULL</span>`;
      if (column.name === "portfolio")
        return `<span class='portfolio-tag'>${E(value)}</span>`;
      if (column.type === "DOUBLE")
        return E(
          new Intl.NumberFormat("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }).format(value),
        );
      if (column.type === "INT32")
        return E(new Intl.NumberFormat("en-US").format(value));
      return E(value);
    }
    function resultTable() {
      const r = state.result,
        rows = resultRows();
      return `<div class='table-wrap'><table aria-label='Preview data'><thead><tr><th class='row-number'>#</th>${r.columns.map((c) => `<th class='${["DOUBLE", "INT32"].includes(c.type) ? "numeric" : ""}' aria-sort='${state.resultSort?.key === c.name ? (state.resultSort.desc ? "descending" : "ascending") : "none"}'><button class='sort-button' data-action='sort-result' data-key='${E(c.name)}'>${E(labels[c.name] || c.name)}${icon("sort")}<small>${c.type === "STRING" ? "T" : c.type === "INT32" ? "#" : "◇"}</small></button></th>`).join("")}</tr></thead><tbody>${rows.map((row, i) => `<tr data-action='row-detail' data-index='${i}' tabindex='0' aria-label='Inspect row ${i + 1}'><td class='row-number'>${i + 1}</td>${r.columns.map((c) => `<td class='${["DOUBLE", "INT32"].includes(c.type) ? "numeric" : ""}'>${cell(row[c.name], c)}</td>`).join("")}</tr>`).join("") || `<tr><td colspan='${r.columns.length + 1}'><div class='empty-state'><h3>No matching rows</h3><p>The preview returned no rows. Lower the minimum units or check the stage's conditions.</p></div></td></tr>`}</tbody></table></div><div class='table-footer'><span>${rows.length} of ${r.rows.length} sample rows · click a row for lineage</span><div class='table-pagination'><span>Page</span><span class='page-number'>1</span><span>of 1</span></div></div>`;
    }
    function schemaView(columns) {
      return `<div class='table-wrap'><table aria-label='Result schema'><thead><tr><th>Column</th><th>Logical type</th><th>Nullability</th><th>Origin</th></tr></thead><tbody>${columns.map((c) => `<tr><td class='mono'>${E(c.name)}</td><td class='schema-type'>${E(c.type)}</td><td>${badge(c.nullable ? "Nullable" : "Required", c.nullable ? "amber" : "outline")}</td><td>${c.name === "marketValue" ? "Derived expression" : "Configured result"}</td></tr>`).join("")}</tbody></table></div><div class='table-footer'>Schema is part of the portable pipeline contract.</div>`;
    }
    function issuesView() {
      const issues = state.result?.issues || [];
      return issues.length
        ? issues
            .map(
              (issue) =>
                `<div class='issue-row ${issue.severity === "warning" ? "" : "error"}'>${icon(issue.severity === "warning" ? "info" : "warning")}<div><strong>${E(issue.stage || "Preview")}</strong><p>${E(issue.message)}</p><div class='issue-meta'>${issue.field ? "Field: " + E(issue.field) + " · " : ""}${issue.severity === "warning" ? (issue.record != null ? "Record skipped" : "No rows rejected") : "Destination not started"}</div>${issue.stageId && state.stages.some(s => s.id === issue.stageId) ? button("jump-error", "Go to " + E(issue.stage), "edit", "small", `data-id="${E(issue.stageId)}"`) : ""}</div></div>`,
            )
            .join("")
        : `<div class='empty-state'>${icon("circleCheck")}<h3>No issues in this sample</h3><p>A preview checks sample data, not every record in a future source.</p></div>`;
    }
    function lineageView() {
      const rows = state.result?.rows || [],
        keys = [
          ...new Set(
            rows.flatMap((row) => Object.keys(row[metadata.LINEAGE])),
          ),
        ];
      return `<div class='lineage-grid'>${keys.map((name) => `<div class='lineage-node'>${icon("table")}<h3>${E(name)}</h3><p>${new Set(rows.map((row) => row[metadata.LINEAGE]?.[name]).filter((n) => n != null)).size} contributing sampled records</p></div>`).join("") || "<p>No individual source record is represented.</p>"}</div>${rows.some((row) => row[metadata.AGGREGATE]) ? '<div class="results-message">Aggregate rows represent multiple contributing records. Inspect a result row for its contributor count.</div>' : ""}<div class='table-footer'>Select a result row to inspect contributing source record numbers.</div>`;
    }
    function activityView() {
      const last = state.runs[0];
      return (
        [
          [
            "09:42:00",
            "RESOLVE",
            "Pinned definitions and dataset bindings loaded.",
          ],
          [
            "09:42:00",
            "PREPARE",
            "Synthetic source records prepared locally.",
          ],
          [
            "09:42:01",
            "PREVIEW",
            `${state.result?.rows?.length || 0} result rows · ${state.engine} selected · backend not connected.`,
          ],
          [
            "09:42:01",
            "COMPLETE",
            "Preview only. No destination publication.",
          ],
        ]
          .map(
            ([t, tag, msg]) =>
              `<div class='log-line'><span>${t}</span><span class='log-tag'>${tag}</span><span>${E(msg)}</span></div>`,
          )
          .join("") +
        `<div class='table-footer'>Illustrative activity log · most recent record: ${E(last.id)}</div>`
      );
    }
    function runVersion(run) {
      if (run.version === 0) return "New unsaved draft";
      return (run.origin || "Pipeline") + " v" + run.version;
    }
    function runError(run) {
      // Older snapshots recommended replay even when the original target was gone.
      return String(run.error).replace(/; repeat it from history if needed\.$/, ".");
    }
    function runOutput(run) {
      if (run.output == null) return "Unavailable";
      return E(run.output) + (runKind(run) === "Execution" ? " (sample)" : "");
    }
    function stageProgress(run) {
      if (!run.stageNames?.length)
        return "<p>Individual stage names and progress were not recorded for this run.</p>";
      return run.stageNames.map((name, i) => {
        let status = "Unknown";
        if (run.status === "Completed" || i < run.completedSteps) status = "Completed";
        else if (run.status === "Queued") status = "Queued";
        else if (Number.isInteger(run.completedSteps))
          status = i === run.completedSteps ? run.status : "Not started";
        const glyph = status === "Completed" ? "circleCheck" : status === "Failed" ? "warning" : "clock";
        const tone = status === "Failed" ? "failed" : status === "Completed" ? "complete" : "pending";
        return `<div class="history-step ${tone}">${icon(glyph)}<span>${E(name)}</span><small>${E(status)}</small></div>`;
      }).join("");
    }
    function runsPage() {
      return `${heading("Run history", "Inspect outcomes, stage diagnostics, and the definitions used for each run.", button("open-workspace", "Open workbench", "code"))}<div class='stat-grid'><div class='stat-box'><p>Demonstration runs</p><strong>${state.runs.length}</strong></div><div class='stat-box'><p>Queued or running</p><strong>${state.runs.filter((r) => r.status === "Queued" || r.status === "Running").length}</strong></div><div class='stat-box'><p>Completed</p><strong>${state.runs.filter((r) => r.status === "Completed").length}</strong></div><div class='stat-box'><p>Failed or abandoned</p><strong>${state.runs.filter((r) => r.status === "Failed" || r.status === "Abandoned").length}</strong></div><div class='stat-box'><p>Cancelled</p><strong>${state.runs.filter((r) => r.status === "Cancelled").length}</strong></div></div><div class='card' style='overflow:auto'><table class='list-table run-history'><thead><tr><th>Operation</th><th>Kind</th><th>Status</th><th>Engine</th><th>Result rows</th><th>Started</th><th>Submitted by</th><th>Destination</th><th></th></tr></thead><tbody>${state.runs.map((r) => `<tr data-action='run-detail' data-id='${E(r.id)}' tabindex='0'><td><span class='run-name'>${E(r.name)}<small class='mono'>${E(r.id)} · ${E(runVersion(r))} · ${E(r.scope || r.mode)}</small></span></td><td>${E(runKind(r))}</td><td data-label="Status">${runBadge(r)}</td><td data-label="Engine">${E(r.engine)}${r.selection?.mode === "Automatic" ? " (auto)" : ""}</td><td data-label="Result rows">${runOutput(r)}</td><td data-label="Started">${ports.date(r.date)}</td><td data-label="Submitted by">${E(r.principal || "demo.user")}</td><td data-label="Destination">${E(r.destination)}</td><td>${tiny("run-detail", "Inspect run", "chevron", `data-id='${E(r.id)}'`)}</td></tr>`).join("")}</tbody></table></div><p class='content-note'>${icon("info")}Historical entries and durations are demonstration records, not performance measurements of either database engine.</p>`;
    }
    function runKind(run) {
      return run.kind || (run.mode === "Preview" ? "Preview" : "Execution");
    }
    function runBadge(run) {
      const tone =
        run.status === "Completed"
          ? "green"
          : run.status === "Failed" || run.status === "Abandoned"
            ? "red"
            : run.status === "Queued" || run.status === "Running"
              ? "blue"
              : "amber";
      return badge(run.status, tone);
    }
    function outputReview(summary) {
      if (!summary) return "";
      return `<div class="detail-field"><span>Writer input</span><strong>${E(summary.dataset)}</strong></div>
      <div class="detail-field"><span>Destination</span><strong>${E(summary.format)} · ${summary.connection ? E(summary.connection) + " · " : ""}${E(summary.name)} · ${E(summary.mode)}</strong></div>`;
    }
    function engineLabel(selection = engineSelection()) {
      return selection.mode === "Automatic"
        ? `Automatic → ${selection.engine} (${selection.useCase})`
        : selection.engine;
    }

    return {
      results, resultContent, cell, resultTable, schemaView, issuesView,
      lineageView, activityView, runVersion, runError, runOutput, stageProgress,
      runsPage, runKind, runBadge, outputReview, engineLabel
    };
  }

  function createCatalogue(ports) {
    "use strict";
    const {
      heading, button, state, icon, E, badge, definitionUseCount,
      pipelineSnapshot, catalogueGroups, scopeModel, helpTip, tiny, providerAt, schemaView,
      sampleReloadButton, activeDesignWorkspace, activeNamespace, setupEntry, savedPipelineDesign, workspacePending, activeOrganisation,
      namespaceCounts, deletionIssue, managementNav, sessionRecord
    } = ports;
    function catalog() {
      const kinds = [
        "All",
        "Pipeline",
        "SQL query",
        "Schema",
        "Transform",
        "Join",
        "Mapping",
      ];
      return `${heading("Definition library", "Define once. Pin a version. Reuse it across sources and pipelines.", button("new-definition", "New definition", "plus", "primary"))}<div class='section-toolbar'><div class='filter-tabs' aria-label='Definition types'>${kinds.map((k) => `<button class='filter-chip ${state.libraryFilter === k ? "active" : ""}' data-action='library-filter' data-kind='${k}'>${k === "All" ? "All definitions" : k === "SQL query" ? "SQL queries" : k + "s"}</button>`).join("")}</div><div class='search-field'>${icon("search")}<input id='library-search' value='${E(state.librarySearch)}' placeholder='Search definitions…' aria-label='Search definitions'></div></div><div id='definition-grid' class='definition-grid'>${definitionCards()}</div><p class='content-note'>${icon("info")}Prototype definitions are stored in this browser. The product design uses PostgreSQL 19 for the durable definition store.</p>`;
    }
    function definitionCards() {
      const rows = state.definitions.filter(
        (d) =>
          (state.libraryFilter === "All" ||
            d.kind === state.libraryFilter) &&
          `${d.name} ${d.description}`
            .toLowerCase()
            .includes(state.librarySearch.toLowerCase()),
      );
      return (
        rows
          .map(
            (d) =>
              `<button class='card definition-card' data-action='definition' data-id='${E(d.id)}'><span class='definition-top'><span class='type-tile ${d.kind === "Join" ? "green" : d.kind === "Transform" ? "purple" : ""}'>${icon(d.icon || "file")}</span>${badge("v" + d.version, "outline")}</span><h3>${E(d.name)}</h3><p>${E(d.description)}</p><span class='definition-bottom'><span>${E(d.kind)}</span><span>${definitionUseCount(d.id)} references · pinned</span></span></button>`,
          )
          .join("") ||
        `<div class='empty-state card'><h3>No matching definitions</h3><p>Choose another type or search term.</p></div>`
      );
    }
    function definitionContent(d) {
      let content = d.content;
      if (!content && d.kind === "Pipeline")
        try {
          const snapshot = pipelineSnapshot(d);
          content = JSON.stringify(
            {
              name: snapshot.name,
              version: snapshot.version,
              stages: snapshot.stages.map((s) => ({
                name: s.name,
                input: s.input,
                result: s.output,
              })),
            },
            null,
            2,
          );
        } catch (error) {
          return `<div class='notice amber'>${icon("warning")}No stored design: ${E(error.message)}</div>`;
        }
      return `<pre class='definition-detail-code'>${E(content)}</pre>`;
    }
    function compactProviderList(search) {
      const {groups} = catalogueGroups(search, true);
      if (!groups.length)
        return `<div class='empty-state'><p>No matching providers or published views.</p></div>`;
      return groups
        .map(({group, entries}) => {
          const                 collapsed = search
              ? state.browserSearchCollapsed[group]
              : state.browserCollapsed[group];
          return `<details class='provider-group browser-group' data-browser-group='${E(group)}' data-namespace='${E(scopeModel.activeNamespaceId)}' ${collapsed ? "" : "open"}><summary>${icon("folder")}<strong>${E(group)}</strong>${badge(String(entries.length), "outline")}${icon("down")}</summary>${collapsed ? "" : `<div class='browser-group-items'>${entries.map((p) => `<button class='provider-tree-item' data-action='provider-detail' data-id='${E(p.id)}'>${icon(p.kind === "View" ? "code" : p.kind === "Writer" ? "upload" : "database")}<span><strong>${E(p.name.split(".").at(-1))}</strong><small>${E(p.kind)} · v${p.version}${p.available ? "" : " · unavailable"}</small></span>${p.kind === "Writer" ? badge("Write", "amber") : ""}</button>`).join("")}</div>`}</details>`;
        })
        .join("");
    }
    function priorResults() {
      const current = state.stages.findIndex(
        (s) => s.id === state.selectedStage,
      );
      return state.stages
        .slice(0, Math.max(0, current))
        .filter((s) => s.kind !== "Output");
    }
    function pipelineData(search = "") {
      const bindings = state.sources.filter((s) =>
        `${s.name} ${s.providerSnapshot.name}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      );
      const stages = priorResults().filter((s) =>
        `${s.output} ${s.name}`
          .toLowerCase()
          .includes(search.toLowerCase()),
      );
      return `<div class='tree-caption'>Bound inputs <span class='badge'>${state.sources.length}</span></div>${bindings
        .map(
          (s) => `<div class='tree-source'>
<button class='tree-source-head' data-action='source-toggle' data-id='${E(s.id)}' aria-expanded='${!!state.expanded[s.id]}'>${icon(state.expanded[s.id] ? "down" : "chevron", "chev")}${icon(s.icon)}<strong>${E(s.name)}</strong></button>
<div class='source-meta'>${E(s.providerSnapshot.name)} · pinned v${s.providerVersion}<br>SQL alias ${E(s.alias)}</div>
${state.expanded[s.id] ? `<div class='tree-columns'>${s.schema.map((f) => `<button class='tree-field' data-action='insert-field' data-source='${E(s.id)}' data-field='${E(f.name)}' title='Insert ${E(s.alias + "." + f.name)}'><span class='field-type'>${f.type === "STRING" ? "T" : "#"}</span>${E(f.name)}</button>`).join("")}${button("source-detail", "Inspect binding", "eye", "small subtle", `data-id='${E(s.id)}'`)}${button("use-source", "Query binding", "code", "small subtle", `data-id='${E(s.id)}'`)}</div>` : ""}</div>`,
        )
        .join("")}
<div class='tree-caption'>Earlier stage results <span class='badge'>${stages.length}</span></div>${stages.map((s) => `<button class='stage-result-item' data-action='inspect-stage-result' data-id='${E(s.id)}'>${icon("table")}<span><strong>${E(s.output)}</strong><small>${E(s.name)} · v${s.version}</small></span></button>`).join("") || `<p class='scope-hint'>No earlier results in this stage's scope.</p>`}
<p class='scope-hint'>Only declared bindings and earlier results are available to this stage. Catalogue entries become query data through an explicit binding.</p>`;
    }
    function explorer(prefix = "") {
      return `<aside class='card explorer' aria-label='Workspace data browser'><div class='explorer-head'><h2>Data browser ${helpTip("data-browser")}</h2><div class='explorer-head-actions'>${prefix ? "" : tiny("browser-width", state.browserWidth >= ports.BROWSER_WIDE ? "Narrow data browser" : "Widen data browser", state.browserWidth >= ports.BROWSER_WIDE ? "narrow" : "widen", `aria-pressed='${state.browserWidth >= ports.BROWSER_WIDE}'`)}${tiny("open-provider-directory", "Open catalogue", "expand")}</div></div>${prefix ? "" : `<div class='browser-resizer' role='separator' tabindex='0' aria-orientation='vertical' aria-label='Resize data browser' aria-valuemin='${ports.BROWSER_MIN}' aria-valuemax='${ports.BROWSER_MAX}' aria-valuenow='${state.browserWidth || ports.BROWSER_STANDARD}' title='Drag to resize · double-click to reset'></div>`}
<div class='explorer-tabs' role='tablist' aria-label='Data browser scope'>${[
        ["providers", "Catalogue"],
        ["pipeline", "Pipeline data"],
      ]
        .map(
          ([tab, label]) =>
            `<button class='tab ${state.explorerTab === tab ? "active" : ""}' role='tab' aria-selected='${state.explorerTab === tab}' data-action='explorer-tab' data-tab='${tab}'>${label}</button>`,
        )
        .join("")}</div>
<div class='search-field explorer-search'>${icon("search")}<input id='${prefix}source-search' data-browser-search='true' value='${E(state.sourceSearch)}' placeholder='Search this scope…' aria-label='Search data browser'></div>
<div id='${prefix}explorer-items' data-browser-items='true'>${explorerItems()}</div><div class='catalog-hint'>${icon("info")}${state.explorerTab === "providers" ? "Inspect a contract to configure and add a binding." : "Inspect bound parameters or query an earlier result."}</div></aside>`;
    }
    function explorerItems() {
      return state.explorerTab === "pipeline"
        ? pipelineData(state.sourceSearch)
        : compactProviderList(state.sourceSearch);
    }
    function sourcesPage() {
      return `${heading("Connections", "Manage endpoint settings and credential references independently of provider contracts.", button("new-source", "New connection", "plus", "primary"))}
<div class='section-toolbar'><span class='secondary'>${state.connections.length} example connections · no live systems connected</span><div class='connection-tools'><div class='catalogue-view-switch' aria-label='Connections view'>${["cards", "list"].map((mode) => button("connection-mode", mode === "cards" ? "Cards" : "List", mode === "cards" ? "grid" : "table", "small " + (state.connectionMode === mode ? "primary" : ""), `data-mode='${mode}' aria-pressed='${state.connectionMode === mode}'`)).join("")}${helpTip("connection-view")}</div><div class='search-field'>${icon("search")}<input id='sources-filter' value='${E(state.sourceFilter)}' placeholder='Search connections…' aria-label='Search connections'></div></div></div><div class='${state.connectionMode === "list" ? "source-list" : "source-grid"}' id='source-grid'>${sourceCards()}</div>
<p class='content-note'>${icon("info")}Connection definitions contain endpoint metadata and credential references. Data records and processing rules belong to their own scopes.</p>`;
    }
    function sourceCards() {
      const connections = state.connections.filter((c) =>
        `${c.name} ${c.connector}`
          .toLowerCase()
          .includes(state.sourceFilter.toLowerCase()),
      );
      if (state.connectionMode === "list")
        return connections.length
          ? `<div class='config-scroll'><table aria-label='Connections'><thead><tr><th>Name</th><th>Connector</th><th>Endpoint</th><th>Credential reference</th><th>Actions</th></tr></thead><tbody>${connections.map((c) => `<tr><td><button class='catalogue-name' data-action='connection-detail' data-id='${E(c.id)}'>${E(c.name)}</button><small>${E(c.description)}</small></td><td>${badge(c.connector, "outline")}</td><td class='mono'>${E(c.location)}</td><td>${E(c.credentialRef || "None")}</td><td>${button("connection-detail", "Inspect", "eye", "small subtle", `data-id='${E(c.id)}'`)}</td></tr>`).join("")}</tbody></table></div>`
          : `<div class='empty-state'><p>No matching connections.</p></div>`;
      return (
        connections
          .map(
            (c) =>
              `<article class='card source-card connection-card'><div class='source-card-head'><span class='type-tile'>${icon("database")}</span>${badge(c.connector, "outline")}</div><h3>${E(c.name)}</h3><p>${E(c.description)}</p><div class='key-value'><span>Endpoint</span><strong class='mono'>${E(c.location)}</strong></div><div class='key-value'><span>Credential reference</span><strong>${E(c.credentialRef || "None")}</strong></div>${button("connection-detail", "Inspect connection", "eye", "", `data-id='${E(c.id)}'`)}</article>`,
          )
          .join("") ||
        `<div class='empty-state'><p>No matching connections.</p></div>`
      );
    }
    function parametersTable(parameters) {
      if (!parameters.length)
        return `<p class='secondary'>No scalar parameters.</p>`;
      return `<div class='table-wrap'><table aria-label='Provider parameters'><thead><tr><th>Parameter</th><th>Type</th><th>Required</th><th>Default</th><th>Description</th></tr></thead><tbody>${parameters.map((p) => `<tr><td class='mono'>${E(p.name)}</td><td>${E(p.type)}</td><td>${p.required ? "Yes" : "No"}</td><td>${p.defaultValue === undefined ? "—" : E(p.defaultValue)}</td><td>${E(p.description)}</td></tr>`).join("")}</tbody></table></div>`;
    }
    function dependencyList(provider) {
      return provider.dependencies.length
        ? `<ul class='dependency-list'>${provider.dependencies.map((dep) => `<li>${icon("link")}<span><strong>${E(dep.name || dep.id)}</strong><small>${E(dep.kind)} · pinned v${dep.version}</small></span>${dep.kind === "Provider" ? button("provider-detail", "Inspect", "eye", "small", `data-id='${E(dep.id)}' data-version='${dep.version}'`) : button("definition", "Inspect", "eye", "small", `data-id='${E(dep.id)}' data-version='${dep.version}'`)}</li>`).join("")}</ul>`
        : `<p class='secondary'>No reusable-definition dependencies declared.</p>`;
    }
    function providerModal(m) {
      const p = providerAt(m.id, m.version);
      // A pinned version (or a provider) no longer in the catalogue: say
      // so, and offer the current version when there is one.
      if (!p) {
        const current = providerAt(m.id);
        return {
          title: "This version is no longer available",
          description: current
            ? `${current.name} v${m.version} is not in this namespace's catalogue.`
            : "The provider is not in this namespace's catalogue.",
          body: `<div class='notice amber'>${icon("warning")}Bindings and views pinned to it keep their saved contract, but it cannot be inspected or bound again.</div>`,
          footer:
            button("close-modal", "Close", null) +
            (current
              ? button(
                  "provider-detail",
                  "Inspect current version",
                  "eye",
                  "primary",
                  `data-id='${E(current.id)}'`,
                )
              : ""),
        };
      }
      const revisions = [...state.providers, ...state.providerVersions]
        .filter((x) => x.id === p.id)
        .sort((a, b) => b.version - a.version);
      const tabs = [
        "Overview",
        "Parameters",
        "Columns",
        "Dependencies",
        "Usage",
      ];
      const section = m.section || "Overview";
      const body = `<div class='provider-detail-top'>${badge(p.kind, "blue")}${badge(p.capability, p.capability === "Write" ? "amber" : "green")}${badge(p.available ? "Available" : "Not configured", p.available ? "green" : "amber")}<label class='version-select'>Version<select id='provider-version' aria-label='Provider version'>${revisions.map((r) => `<option value='${r.version}' ${r.version === p.version ? "selected" : ""}>v${r.version}</option>`).join("")}</select></label></div>
<div class='filter-tabs' role='tablist' aria-label='Provider contract sections'>${tabs.map((tab) => `<button class='filter-chip ${tab === section ? "active" : ""}' role='tab' aria-selected='${tab === section}' data-action='provider-section' data-section='${tab}'>${tab}</button>`).join("")}</div>
<div class='provider-contract-body'>${
        section === "Overview"
          ? `<p>${E(p.documentation)}</p><div class='detail-field'><span>Stable identifier</span><strong class='mono'>${E(p.id)}</strong></div><div class='detail-field'><span>Result contract</span><strong>${E(p.schemaMode === "Declared" ? "Declared output columns" : p.schemaMode === "At binding" ? "Declare or infer schema when binding" : "Prepared table supplied by output stage")}</strong></div><div class='notice'>${icon("info")}${p.kind === "Writer" ? "Configure this capability in an output stage. Portable SELECT queries cannot perform publication." : p.kind === "View" ? "A published view is queryable through a binding. Its query, parameters, and dependencies are pinned to this version." : "A provider describes an operation. Choose connection settings and parameter values when creating a binding."}</div>`
          : section === "Parameters"
            ? parametersTable(p.parameters)
            : section === "Columns"
              ? p.schemaMode === "Declared"
                ? schemaView(p.columns)
                : `<div class='notice'>${icon("table")}${p.schemaMode === "At binding" ? "Columns are not known at catalogue discovery. Select a schema when adding this provider to a pipeline." : "This writer consumes a prepared input table. Select its output schema and mapping in the publication stage."}</div>`
              : section === "Dependencies"
                ? dependencyList(p)
                : `<ol class='help-list'><li>Choose this exact provider version.</li><li>${p.kind === "Writer" ? "Configure an output destination and publication mode." : "Choose a logical dataset name and supply typed parameter values."}</li><li>${p.kind === "Writer" ? "Preview the pipeline, then review publication separately." : "Add the binding to Pipeline data, then insert a query or join."}</li></ol><p class='secondary'>Usage examples use Unify bindings. Luminesce-specific USE/ENDUSE syntax is not part of this prototype.</p>`
      }</div>`;
      return {
        title: p.name,
        description: p.description,
        wide: true,
        body,
        footer:
          (p.format === "CSV" && p.kind === "Reader"
            ? button(
                "configure-csv",
                "Open CSV mapping",
                "columns",
                "",
                `data-id='${E(p.id)}' data-version='${p.version}'`,
              )
            : "") +
          sampleReloadButton(p) +
          button("close-modal", "Close", null) +
          button(
            "bind-provider",
            p.kind === "Writer" ? "Configure output" : "Add to pipeline",
            p.kind === "Writer" ? "upload" : "plus",
            "primary",
            `data-id='${E(p.id)}' data-version='${p.version}' ${p.available ? "" : "disabled"}`,
          ),
      };
    }
    function catalogueModal(m) {
      if (m.type === "provider") return providerModal(m);
      if (m.type === "catalog")
        return {
          title: "Data browser",
          description:
            "Discover provider contracts or inspect this pipeline’s declared data.",
          body: explorer("dialog-"),
          footer: button("close-modal", "Done", null, "primary"),
        };
      if (m.type === "source") {
        const binding = state.sources.find((s) => s.id === m.id);
        const provider = binding.providerSnapshot;
        return {
          title: binding.name,
          description:
            "Pipeline input binding with a pinned provider contract.",
          wide: true,
          body: `<div class='right-split'>${badge(provider.name, "blue")}${badge("Pinned v" + binding.providerVersion, "outline")}</div><div class='detail-field'><span>SQL reference</span><strong class='mono'>${E(binding.name)} AS ${E(binding.alias)}</strong></div><div class='detail-field'><span>Connection</span><strong>${E(state.connections.find((c) => c.id === binding.connectionId)?.name || "Declared view dependencies")}</strong></div><h3>Bound parameter values</h3>${
            Object.entries(binding.parameters)
              .map(
                ([key, value]) =>
                  `<div class='key-value'><span>${E(key)}</span><strong>${E(value)}</strong></div>`,
              )
              .join("") || `<p class='secondary'>No parameters.</p>`
          }<h3>Binding schema</h3>${schemaView(binding.schema)}<div class='notice'>${icon("info")}Preview the bound data here, or use it in a SQL stage.</div>`,
          footer:
            button(
              "provider-detail",
              "Inspect pinned contract",
              "eye",
              "",
              `data-id='${E(provider.id)}' data-version='${binding.providerVersion}'`,
            ) +
            button(
              "config-binding",
              "Edit binding",
              "sliders",
              "",
              `data-id='${E(binding.id)}'`,
            ) +
            sampleReloadButton(provider, binding) +
          button("preview-binding", "Preview input", "play", "", `data-id='${E(binding.id)}'`) +
          (state.stages.length ? button("add-binding-query", "Add SQL stage", "plus", "", `data-id='${E(binding.id)}'`) : "") +
            button(
              "use-source",
              "Replace SQL…",
              "code",
              "primary",
              `data-id='${E(binding.id)}'`,
            ),
        };
      }
      if (m.type === "stage-result") {
        // Opened only from the selected stage's earlier results.
        const stage = priorResults().find((s) => s.id === m.id);
        const contract = m.contract;
        const columns = contract.columns;
        return {
          title: stage.output,
          description: "Earlier stage result in this query’s scope.",
          wide: true,
          body: `<div class='detail-field'><span>Producer</span><strong>${E(stage.name)} · v${stage.version}</strong></div><p>This named result can be queried by the selected stage and later stages. It is not a published catalogue view.</p>${contract.ok ? schemaView(columns) : `<div class='notice'>${E(contract.issues[0].message)}</div>`}`,
          // Only a SQL query stage can query it.
          footer:
            button("close-modal", "Close", null) +
            (ports.selected().kind === "SQL query"
              ? button(
                  "query-stage-result",
                  "Insert query",
                  "code",
                  "primary",
                  `data-id='${E(stage.id)}'`,
                )
              : ""),
        };
      }
      return null;
    }
    function commandItems(search) {
      const q = search.toLowerCase();
      const pages = [
        ["workspace", "Workbench"],
        ["providers", "Catalogue"],
        ["pipelines", "Pipelines"],
        ["catalog", "Definition library"],
        ["sources", "Connections"],
        ["runs", "Run history"],
      ].map(([view, name]) => ({
        name,
        kind: "Page",
        glyph: "grid",
        action: "navigate",
        attr: `data-view='${view}'`,
      }));
      const items = [
        ...pages,
        ...state.providers.map((p) => ({
          name: p.name,
          kind: p.kind + " · v" + p.version,
          glyph: p.kind === "View" ? "code" : "database",
          action: "provider-detail",
          attr: `data-id='${E(p.id)}'`,
        })),
        ...state.sources.map((s) => ({
          name: s.name,
          kind: "Pipeline binding · " + s.providerSnapshot.name,
          glyph: "table",
          action: "source-detail",
          attr: `data-id='${E(s.id)}'`,
        })),
        ...state.definitions.map((d) => ({
          name: d.name,
          kind: "Definition · " + d.kind + " · v" + d.version,
          glyph: d.icon,
          action: "definition",
          attr: `data-id='${E(d.id)}'`,
        })),
        ...state.connections.map((c) => ({
          name: c.name,
          kind: "Connection · " + c.connector,
          glyph: "link",
          action: "connection-detail",
          attr: `data-id='${E(c.id)}'`,
        })),
      ].filter((i) => (i.name + " " + i.kind).toLowerCase().includes(q));
      return (
        items
          .map(
            (i) =>
              `<button class='command-result' data-action='${i.action}' ${i.attr}>${icon(i.glyph)}<span><strong>${E(i.name)}</strong><small>${E(i.kind)}</small></span></button>`,
          )
          .join("") ||
        `<div class='empty-state'><p>No matching providers, bindings, definitions, or connections.</p></div>`
      );
    }
    function pipelinesPage() {
      const pipelines = state.definitions.filter(
        (item) => item.kind === "Pipeline",
      );
      const workspace = activeDesignWorkspace().name,
        open = pipelines.find((item) => item.id === state.pipelineId),
        status = !state.stages.length
          ? `No pipeline is open in ${E(workspace)}.`
          : `${E(workspace)} has “${E(state.name)}” open in the workbench${state.dirty ? ", with unsaved changes" : ""}${open ? "" : " (not saved yet)"}.`;
      return `${heading("Pipelines", "Saved in namespace " + E(activeNamespace().name) + ". " + status, "<a class='btn' href='visualizer.html' target='_blank' rel='noopener'>View bundle</a>" + button("import-bundle", "Import bundle", "upload") + setupEntry() + button("new-pipeline", "New pipeline", "plus", "primary", state.sources.length ? "" : "disabled"))}<input type='file' id='bundle-file' accept='.json,application/json' hidden>${state.sources.length ? "" : `<p class='content-note' data-new-pipeline-note>${icon("info")}New pipeline needs an input: bind a reader from the catalogue first.</p>`}<section class='card pipeline-list'>${pipelines.length ? `<div class='config-scroll'><table aria-label='Saved pipelines'><thead><tr><th>Name</th><th>Version</th><th>Flow</th><th>Engine</th><th>Last run</th><th>Actions ${helpTip("pipeline-actions")}</th></tr></thead><tbody>${pipelines.map(pipelineRow).join("")}</tbody></table></div>` : `<div class='empty-state'><h2>No saved pipelines in this namespace</h2><p>Configure a reader and bind its input in the catalogue, then create a pipeline.</p>${button("navigate", "Browse catalogue", "database", "", "data-view='providers'")}</div>`}</section>`;
    }
    function pipelineRow(item) {
      const isOpen = item.id === state.pipelineId && state.stages.length,
        origin = ports.PIPELINE_ORIGINS[item.description],
        description = origin === undefined ? item.description || "" : "";
      let snapshot = null;
      try {
        snapshot = savedPipelineDesign(item);
      } catch (_) {
        /* Shown as an unreadable configuration below. */
      }
      const inputs = (snapshot?.bindings || []).map((b) => b.name || b.alias),
        stages = snapshot?.stages?.length || 0,
        flow = snapshot
          ? `${E(inputs.join(" + ") || "No inputs")} → ${stages} stages → ${E(snapshot.output?.format || "CSV")}`
          : "Configuration unavailable",
        run = state.runs.find((r) =>
          r.pipelineId ? r.pipelineId === item.id : r.name === item.name,
        );
      return `<tr data-pipeline-id='${E(item.id)}'><td><strong>${E(item.name)}</strong>${origin ? badge(origin, "outline") : ""}${isOpen ? `<span class='pipeline-open'>${badge(state.dirty ? "Open in workbench · unsaved" : "Open in workbench", state.dirty ? "amber" : "blue")}</span>` : ""}${description ? `<small>${E(description)}</small>` : ""}</td><td>${badge("v" + item.version, "outline")}</td><td class='pipeline-flow-cell'>${flow}</td><td>${E(snapshot ? snapshot.engine || "Automatic" : "Unavailable")}</td><td>${run ? `<button class='catalogue-name' data-action='run-detail' data-id='${E(run.id)}'>${E(run.kind)} · ${E(run.status)}</button><small>${ports.date(run.date)}</small>` : "<span class='secondary'>Never run</span>"}</td><td><div class='structure-actions'>${button("visualize", "View", "eye", "small", "data-id='" + E(item.id) + "'")}${button("open-pipeline", "Open", "code", "small primary", `data-id='${E(item.id)}'`)}${button("configure-pipeline", "Configure", "sliders", "small", `data-id='${E(item.id)}'`)}${button("run-saved", "Run saved version", "play", "small", `data-id='${E(item.id)}'`)}${isOpen ? button("export-design", "Export bundle", "download", "small subtle") : ""}</div></td></tr>`;
    }
    function structureRowActions(kind, item, canDelete, reason) {
      return `<div class='structure-actions'>${button("structure-open", "Open", "eye", "small", `data-kind='${kind}' data-id='${E(item.id)}'`)}${button("structure-edit", "Edit", "sliders", "small", `data-kind='${kind}' data-id='${E(item.id)}'`)}${kind === "workspaces" && workspacePending(item.id) ? button("structure-discard", "Discard drafts", "refresh", "small", `data-id='${E(item.id)}'`) : ""}${button("structure-delete", "Delete", "close", "small", `data-kind='${kind}' data-id='${E(item.id)}' ${canDelete ? "" : "disabled"} title='${E(reason || "Delete empty structure")}'`)}${!canDelete ? `<small class='structure-reason'>${E(reason)}</small>` : ""}</div>`;
    }
    function hierarchyPage() {
      const kind = state.hierarchyPage,
        singular = {
          organisations: "organisation",
          namespaces: "namespace",
          workspaces: "design workspace",
        }[kind];
      let body = "";
      if (state.hierarchyEditor) body = structureForm();
      else if (kind === "organisations")
        body = `<p class='tree-intro'>Expand an organisation to see its namespaces and design workspaces. ${helpTip("structure-tree")}</p>${structureTree()}`;
      else if (kind === "namespaces")
        body = `<p>Owned by <strong>${E(activeOrganisation().name)}</strong>. Catalogue entries, connections, definitions, pipelines, execution settings, and run history belong to their namespace.</p><table class='list-table' aria-label='Namespaces'><thead><tr><th>Name</th><th>Resources</th><th>Editing sessions</th><th>Actions</th></tr></thead><tbody>${scopeModel.namespaces
          .filter(
            (item) =>
              item.organisationId === scopeModel.activeOrganisationId,
          )
          .map((item) => {
            const counts = namespaceCounts(item.id),
              issue = deletionIssue(kind, item.id);
            return `<tr><td><strong>${E(item.name)}</strong>${item.id === scopeModel.activeNamespaceId ? badge("Current", "blue") : ""}<small>${E(item.description || "")}</small></td><td>${counts.providers} catalogue · ${counts.connections} connections<br>${counts.definitions} definitions · ${counts.runs} runs</td><td>${scopeModel.workspaces.filter((ws) => ws.organisationId === item.organisationId && scopeModel.sessions[ws.id]?.namespaceId === item.id).length} referencing this namespace</td><td>${structureRowActions(kind, item, !issue, issue)}</td></tr>`;
          })
          .join("")}</tbody></table>`;
      else
        body = `<p>Design workspaces are organisation-owned editing sessions. They reference namespace resources; saving publishes configuration back to the namespace.</p><table class='list-table' aria-label='Design workspaces'><thead><tr><th>Name</th><th>Selected namespace</th><th>Pending contexts</th><th>Actions</th></tr></thead><tbody>${scopeModel.workspaces
          .filter(
            (item) =>
              item.organisationId === scopeModel.activeOrganisationId,
          )
          .map((item) => {
            const namespace = scopeModel.namespaces.find(
                (ns) => ns.id === scopeModel.sessions[item.id]?.namespaceId,
              ),
              issue = deletionIssue(kind, item.id);
            return `<tr><td><strong>${E(item.name)}</strong>${item.id === scopeModel.activeWorkspaceId ? badge("Current", "blue") : ""}<small>${E(item.description || "")}</small></td><td>${E(namespace?.name || "default")}</td><td>${workspacePending(item.id)} unsaved</td><td>${structureRowActions(kind, item, !issue, issue)}</td></tr>`;
          })
          .join("")}</tbody></table>`;
      return `${heading("Manage " + (kind === "workspaces" ? "design workspaces" : kind), "Organisation → Namespace → resources. Design workspaces manage editing sessions.", state.hierarchyEditor ? "" : button("structure-new", "New " + singular, "plus", "primary", `data-kind='${kind}'`))}${managementNav()}<section class='card structure-main'>${state.hierarchyError ? `<div class='config-error' role='alert'>${E(state.hierarchyError)}</div>` : ""}${state.hierarchyDelete ? structureDeleteReview() : body}</section>`;
    }
    function structureTree() {
      const collapsed = state.structureTreeCollapsed || {},
        toggle = (key, label) =>
          `<button type='button' class='icon-btn tree-toggle' data-action='structure-tree-toggle' data-key='${E(key)}' aria-label='${collapsed[key] ? "Expand" : "Collapse"} ${E(label)}' aria-expanded='${!collapsed[key]}'>${icon("down")}</button>`,
        row = (kind, item, iconName, current, meta) => {
          const issue = deletionIssue(kind, item.id);
          return `<span class='tree-label'>${icon(iconName)}<span><strong>${E(item.name)}</strong>${current ? badge("Current", "blue") : ""}<small>${E(meta)}${item.description ? " · " + E(item.description) : ""}</small></span></span>${structureRowActions(kind, item, !issue, issue)}`;
        };
      return `<ul class='structure-tree' role='tree' aria-label='Organisations'>${scopeModel.organisations
        .map((org) => {
          const namespaces = scopeModel.namespaces.filter(
              (ns) => ns.organisationId === org.id,
            ),
            workspaces = scopeModel.workspaces.filter(
              (ws) => ws.organisationId === org.id,
            ),
            orgKey = "org:" + org.id,
            nsKey = "ns:" + org.id,
            wsKey = "ws:" + org.id,
            branch = (key, label, iconName, items) =>
              `<li role='treeitem' aria-expanded='${!collapsed[key]}'><div class='tree-row tree-branch'>${toggle(key, label)}<span class='tree-label'>${icon(iconName)}<span><strong>${label}</strong>${badge(String(items.length), "outline")}</span></span></div>${collapsed[key] ? "" : `<ul role='group'>${items.join("") || `<li class='tree-empty'>None</li>`}</ul>`}</li>`;
          return `<li role='treeitem' aria-expanded='${!collapsed[orgKey]}'><div class='tree-row tree-organisation'>${toggle(orgKey, org.name)}${row("organisations", org, "grid", org.id === scopeModel.activeOrganisationId, `${namespaces.length} namespaces · ${workspaces.length} design workspaces`)}</div>${
            collapsed[orgKey]
              ? ""
              : `<ul role='group'>${branch(
                  nsKey,
                  "Namespaces",
                  "folder",
                  namespaces.map((ns) => {
                    const counts = namespaceCounts(ns.id),
                      referencing = workspaces.filter(
                        (ws) =>
                          scopeModel.sessions[ws.id]?.namespaceId === ns.id,
                      ).length;
                    return `<li role='treeitem'><div class='tree-row'>${row("namespaces", ns, "database", ns.id === scopeModel.activeNamespaceId, `${counts.providers} catalogue · ${counts.connections} connections · ${counts.definitions} definitions · ${counts.runs} runs · ${referencing} design workspaces referencing`)}</div></li>`;
                  }),
                )}${branch(
                  wsKey,
                  "Design workspaces",
                  "code",
                  workspaces.map((ws) => {
                    const namespace = scopeModel.namespaces.find(
                      (ns) =>
                        ns.id === scopeModel.sessions[ws.id]?.namespaceId,
                    );
                    return `<li role='treeitem'><div class='tree-row'>${row("workspaces", ws, "workflow", ws.id === scopeModel.activeWorkspaceId, `Selected namespace: ${namespace?.name || "default"} · ${workspacePending(ws.id)} unsaved`)}</div></li>`;
                  }),
                )}</ul>`
          }</li>`;
        })
        .join("")}</ul>`;
    }
    function structureForm() {
      const editor = state.hierarchyEditor,
        kind = editor.kind,
        owner = scopeModel.organisations.find(
          (item) => item.id === editor.organisationId,
        );
      return `<h2>${editor.id ? "Edit" : "Create"} ${kind === "organisations" ? "organisation" : kind === "namespaces" ? "namespace" : "design workspace"}</h2><div class='config-grid'><label class='form-label'>Name<input id='structure-name' value='${E(editor.name)}' ${editor.isDefault ? "readonly" : ""}></label><label class='form-label'>Description<textarea id='structure-description' rows='3'>${E(editor.description)}</textarea></label>${kind !== "organisations" ? `<label class='form-label'>Owning organisation<input readonly value='${E(owner.name)}'></label>` : ""}${
        kind === "workspaces"
          ? `<label class='form-label'>Selected namespace<select id='structure-namespace'>${scopeModel.namespaces
              .filter(
                (item) => item.organisationId === editor.organisationId,
              )
              .map(
                (item) =>
                  `<option value='${E(item.id)}' ${item.id === editor.namespaceId ? "selected" : ""}>${E(item.name)}</option>`,
              )
              .join("")}</select></label>`
          : ""
      }</div>${kind === "organisations" && !editor.id ? "<p>The organisation starts with a default namespace and an empty design workspace.</p>" : kind === "workspaces" ? "<p>This creates an editing session referencing an existing namespace. It does not create or copy namespace resources.</p>" : editor.isDefault ? "<p>The default namespace keeps its name. Its description can be edited.</p>" : ""}<div class='config-footer'>${button("structure-cancel", "Cancel", "close")}${button("structure-save", "Save " + (kind === "organisations" ? "organisation" : kind === "namespaces" ? "namespace" : "design workspace"), "save", "primary")}</div>`;
    }
    function structureDeleteReview() {
      const review = state.hierarchyDelete;
      return `<h2>${review.discard ? "Discard editing drafts" : "Delete " + (review.kind === "workspaces" ? "design workspace" : review.kind === "namespaces" ? "namespace" : "organisation")}?</h2><p>${E(review.name)}</p><p>${review.discard ? "Saved namespace resources remain available. The editing session returns to the latest saved configuration." : review.kind === "workspaces" ? "Only the editing session is removed. Its referenced namespace and saved resources remain available." : "Only empty structures can be removed. Editing sessions referencing an empty deleted namespace return to default."}</p><div class='config-footer'>${button("structure-cancel", "Cancel", "close")}${button("structure-confirm-delete", review.discard ? "Discard drafts" : "Delete", "close", "primary")}</div>`;
    }
    function providerCard(provider) {
      return `<article class='card provider-card'><div class='provider-card-top'><span class='type-tile ${provider.kind === "Writer" ? "purple" : "green"}'>${icon(provider.kind === "View" ? "code" : provider.kind === "Writer" ? "upload" : "database")}</span>${badge(provider.available ? "Available" : "Not configured", provider.available ? "green" : "amber")}</div><h3>${E(provider.name)}</h3><p>${E(provider.description)}</p><div class='provider-meta'>${badge(provider.kind, "outline")}${badge(provider.capability, provider.capability === "Write" ? "amber" : "blue")}${badge("v" + provider.version, "outline")}</div><div class='provider-contract'><span>${provider.parameters.length} parameters</span><span>${provider.schemaMode === "Declared" ? provider.columns.length + " output columns" : provider.schemaMode === "At binding" ? "Schema at binding" : "Output-stage input contract"}</span></div>${provider.format === "CSV" && provider.kind === "Reader" ? button("configure-csv", "Configure CSV", "columns", "primary", `data-id='${E(provider.id)}'`) : button("config-provider", provider.kind === "View" ? "Configure query" : provider.kind === "Writer" ? "Configure output" : "Configure source", "sliders", "primary", `data-id='${E(provider.id)}'`)}${button("provider-detail", "Inspect contract", "eye", "", `data-id='${E(provider.id)}'`)}</article>`;
    }
    function providerList(search) {
      const { count: total, groups } = catalogueGroups(search);
      if (!total)
        return `<div class='empty-state'><h2>${state.providers.length ? "No matching entries" : "No catalogue entries in this namespace"}</h2><p>${state.providers.length ? "Change the search or filters." : "Configure a reader or publish a saved query as a view."}</p></div>`;
      return (
        `<p id='catalogue-match-count' class='secondary'>${total} matching entries in namespace ${E(activeNamespace().name)}</p>` +
        groups
          .map(({group, count, pages, page, slice}) => {
            const collapsed = search
              ? state.catalogueSearchCollapsed?.[group]
              : state.catalogueCollapsed[group];
            return `<details class='catalogue-category' data-catalogue-group='${E(group)}' data-namespace='${E(scopeModel.activeNamespaceId)}' ${collapsed ? "" : "open"}><summary>${icon("folder")}<strong>${E(group)}</strong>${badge(count + " entries", "outline")}${icon("down")}</summary>${collapsed ? "" : `<div class='catalogue-category-content'>${state.catalogueMode === "list" ? `<div class='config-scroll'><table aria-label='Catalogue ${E(group)}'><thead><tr><th>Name</th><th>Kind</th><th>Connector</th><th>Schema</th><th>Status</th><th>Actions</th></tr></thead><tbody>${slice.map((provider) => `<tr><td><button class='catalogue-name' data-action='provider-detail' data-id='${E(provider.id)}'>${E(provider.name)}</button><small>${E(provider.description)}</small></td><td>${E(provider.kind)}</td><td>${E(provider.kind === "View" ? "—" : provider.format)}</td><td>${provider.schemaMode === "Declared" ? provider.columns.length + " columns" : provider.schemaMode === "At binding" ? "At binding" : "Prepared output"}</td><td>${badge(provider.available ? "Available" : "Not configured", provider.available ? "green" : "amber")}</td><td>${button("config-provider", "Configure", "sliders", "small", `data-id='${E(provider.id)}'`)}${button("provider-detail", "Inspect", "eye", "small subtle", `data-id='${E(provider.id)}'`)}</td></tr>`).join("")}</tbody></table></div>` : `<div class='catalogue-cards'>${slice.map(providerCard).join("")}</div>`}<div class='catalogue-pagination'><span>Showing ${(page - 1) * 50 + 1}–${Math.min(page * 50, count)} of ${count}</span>${button("catalogue-page", "Previous", "chevron", "small", `data-group='${E(group)}' data-page='${page - 1}' ${page === 1 ? "disabled" : ""}`)}<span>Page ${page} of ${pages}</span>${button("catalogue-page", "Next", "chevron", "small", `data-group='${E(group)}' data-page='${page + 1}' ${page === pages ? "disabled" : ""}`)}</div></div>`}</details>`;
          })
          .join("")
      );
    }
    function providersPage() {
      const recent = state.providers.find(p => p.id === sessionRecord().latestReader);
      const handoff = recent ? `<div class="next-step"><strong>${E(recent.name)} v${recent.version} is saved in ${E(activeNamespace().name)}</strong>${button("bind-provider", state.stages.length ? "Add to this pipeline" : "Use as first input", "plus", "primary", `data-id='${E(recent.id)}' data-version='${recent.version}'`)}</div>` : "";
      return `${heading("Catalogue", "Providers and views owned by namespace " + E(activeNamespace().name) + ".", button("register-provider", "New CSV provider", "plus") + button("config-new-provider", "New reader", "plus", "primary"))}${handoff}<div class='catalogue-explanation'>${icon("info")}Organisation: ${E(activeOrganisation().name)} · Namespace: ${E(activeNamespace().name)}. Files and Outputs are categories inside this catalogue.</div><div class='section-toolbar'><div class='filter-tabs' aria-label='Provider capabilities'>${["All", "Read", "Write", "Views"].map((filter) => `<button class='filter-chip ${state.providerFilter === filter ? "active" : ""}' data-action='provider-filter' data-filter='${filter}'>${filter}</button>`).join("")}</div><div class='catalogue-view-switch' aria-label='Catalogue view'>${["cards", "list"].map((mode) => button("catalogue-mode", mode === "cards" ? "Cards" : "List", mode === "cards" ? "grid" : "table", "small " + (state.catalogueMode === mode ? "primary" : ""), `data-mode='${mode}' aria-pressed='${state.catalogueMode === mode}'`)).join("")}${helpTip("catalogue-view")}</div><label class='form-label catalogue-filter'>Connector<select id='catalogue-connector'>${["All", "CSV", "JSON", "XML", "JDBC", "HTTP JSON"].map((format) => `<option ${format === state.catalogueConnector ? "selected" : ""}>${format}</option>`).join("")}</select></label><div class='search-field'>${icon("search")}<input id='provider-search' value='${E(state.providerSearch)}' placeholder='Find providers or views…' aria-label='Search providers'></div></div><div id='provider-directory' class='provider-directory'>${providerList(state.providerSearch)}</div>`;
    }

    return {
      catalog, definitionCards, definitionContent, compactProviderList, priorResults, pipelineData,
      explorer, explorerItems, sourcesPage, sourceCards, parametersTable, dependencyList,
      providerModal, catalogueModal, commandItems, pipelinesPage, pipelineRow, structureRowActions,
      hierarchyPage, structureTree, structureForm, structureDeleteReview, providerCard, providerList,
      providersPage
    };
  }

  function createShell(ports) {
    "use strict";
    const {
      E, activeDesignWorkspace, state, icon, activeNamespace, activeOrganisation, helpTip,
      ROLES, button, allowed, ROLE_PERMISSIONS, PERMISSION_LABELS, canExecute, explorer,
      results, persistence, pipelineChanges, pipelineSnapshot, stageSQL, previewStatus, tiny,
      configurationSettings, configParameterGrid, configSchemaSelect, configurationFields, badge, minimumParameter, stageParameters,
      sessionRecord, currentSample, scopeModel
    } = ports;
    function nav() {
      return `<aside class='sidebar' aria-label='Main navigation'><div class='brand'><div class='brand-mark'><svg viewBox='0 0 30 32' fill='none' aria-hidden='true'><path d='M3 5v13c0 7 5 11 12 11s12-4 12-11V5' stroke='currentColor' stroke-width='5'/><path d='M10 2v15c0 3 2 5 5 5s5-2 5-5V2' stroke='#fff' stroke-width='3'/></svg></div><span>unify</span></div><div class='workspace-switch'><span class='workspace-symbol'>D</span><button class='scope-session-button' data-action='manage-structure' data-kind='workspaces'>${E(activeDesignWorkspace().name)}</button></div><div class='nav-label'>Namespace resources</div><nav class='navigation'>${[
        ["workspace", "Workbench", "code"],
        ["providers", "Catalogue", "database"],
        ["pipelines", "Pipelines", "workflow"],
        ["sources", "Connections", "link"],
        ["catalog", "Definition library", "library"],
        ["runs", "Run history", "history"],
      ]
        .map(
          ([id, label, glyph]) =>
            `<button class='nav-item ${state.view === id || (state.view === "csv" && id === "providers") ? "active" : ""}' data-action='navigate' data-view='${id}' ${state.view === id || (state.view === "csv" && id === "providers") ? "aria-current='page'" : ""} title='${label}'>${icon(glyph)}<span class='nav-text'>${label}</span></button>`,
        )
        .join(
          "",
        )}</nav><div class='nav-label nav-section-label'>Organisation</div><nav class='navigation' aria-label='Organisation'><button class='nav-item' data-action='manage-structure' data-kind='organisations' title='Organisation structure'>${icon("grid")}<span class='nav-text'>Organisation structure</span></button><div class='profile'><span class='avatar'>DW</span><div>${E(activeNamespace().name)}<small>${E(activeOrganisation().name)}</small></div></div></nav><div class='sidebar-bottom'><button class='nav-item' data-open-demo title='Build your first pipeline or watch a demo'>${icon("workflow")}<span class='nav-text'>Run demo</span></button><button class='nav-item' data-action='guide' title='Prototype guide'>${icon("help")}<span class='nav-text'>Prototype guide</span></button></div></aside>`;
    }
    function header() {
      const title = {
        workspace: "Design workspace",
        hierarchy: "Structure management",
        providers: "Catalogue",
        csv: "CSV mapping",
        configuration: "Configuration workspace",
        pipelines: "Pipelines",
        sources: "Connections",
        catalog: "Definition library",
        runs: "Run history",
      }[state.view];
      const context = `${activeOrganisation().name} / ${activeNamespace().name} / ${activeDesignWorkspace().name}`;
      return `<header class='global-header'><div class='breadcrumb'><button type='button' class='context-switch' data-action='context-menu' aria-expanded='false' aria-controls='context-menu' aria-label='Context: ${E(context)}. Change organisation, namespace or design workspace' title='Change organisation, namespace or design workspace' ${state.running || state.hierarchyEditor ? "disabled" : ""}>${icon("menu")}<span>${E(context)}</span></button>${icon("chevron")}<strong>${title}</strong><span class='crumb-extra'>${icon("chevron")} Design review</span></div>${contextControls()}<div class='global-actions'><span class='session-user' data-session-user>Signed in as <strong>${E(state.session.name)}</strong>${helpTip("role")}<label class='role-switch'><span>Role</span><select id='role-select' aria-label='Role (simulated sign-in)'>${ROLES.map((role) => `<option ${state.session.role === role ? "selected" : ""}>${role}</option>`).join("")}</select></label>${button("sign-out", "Sign out", null, "small subtle")}</span><button class='command-button' data-action='command' aria-label='Search the workspace'><span>Find anything</span>${icon("search")}<kbd class='keycap'>Ctrl K</kbd></button><span class='prototype-badge'><span class='full-label'>Interactive </span>prototype · sample data</span></div></header>${roleNotice()}`;
    }
    function roleNotice() {
      const missing = ["edit", "preview", "execute", "publish", "administer"].filter(
        (permission) => !allowed(permission),
      );
      if (!missing.length) return "";
      const can = ROLE_PERMISSIONS[state.session.role].filter((p) => p !== "read");
      return `<div class='role-notice' role='note' data-role-notice>${icon("info")}<span>Signed in as <strong>${E(state.session.role)}</strong> (simulated). You can discover and inspect${can.length ? ", and " + can.map((p) => PERMISSION_LABELS[p]).join(", ") : ""}. Not available: ${missing.map((p) => PERMISSION_LABELS[p]).join("; ")}.</span></div>`;
    }
    function signInPage() {
      return `<main class='page sign-in-page' id='main-content'><section class='card sign-in-card'><h1>Sign in to Unify</h1><p>Unify signs you in through your organisation's identity provider (OpenID Connect), and your identity-provider groups grant your role in each organisation and namespace. This mockup simulates both: choose a name and a role.</p><label class='form-label'>Display name<input id='sign-in-name' value='Demo User' maxlength='80'></label><label class='form-label'>Role granted to your group<select id='sign-in-role'>${ROLES.map((role) => `<option ${role === "Editor" ? "selected" : ""}>${role}</option>`).join("")}</select></label>${button("sign-in", "Sign in (simulated)", "circleCheck", "primary")}<p class='content-note'>${icon("info")}No password is entered or stored, and no token is saved.</p></section></main>`;
    }
    function heading(title, description, actions) {
      return `<div class='page-heading'><div><div class='title-line'><h1>${E(title)}</h1>${helpTip("screen-" + state.view)}${state.view === "workspace" ? statusBadge() : ""}</div><p>${description}</p></div><div class='heading-actions'>${actions || ""}</div></div>`;
    }
    function workspace() {
      if (!state.stages.length) return emptyWorkbench();
      return `${heading(state.name, `Build, combine, and validate data in one portable pipeline.`, `${button("catalog-mobile", "Catalogue", "database", "mobile-catalog")}${button("config-runtime", "Limits", "sliders", "small")}${button("versions", "Versions", "history")}${button("save-version", "Save version", "save")}<span class='separator'></span><label class='select-label'><span>Execution engine</span><select id='engine-select' aria-label='Execution engine' ${state.running ? "disabled" : ""}>${["Automatic", "SQLite", "DuckDB"].map((e) => `<option ${state.engine === e ? "selected" : ""}>${e}</option>`).join("")}</select></label>${helpTip("engine")}${button(state.running ? "cancel-run" : "run-pipeline", state.running ? "Cancel" : "Preview pipeline", state.running ? "stop" : "play", state.running ? "" : "primary")}${button("execute-pipeline", state.session.role === "Operator" ? "Run saved version" : "Execute (simulated)", "upload", "", !canExecute() ? "disabled" : "")}`)}<div class='workbench${state.browserWidth ? " browser-sized" : ""}${state.editorExpanded ? " editor-expanded" : ""}' ${state.browserWidth ? `style='--browser-width:${state.browserWidth}px'` : ""}>${explorer()}<div class='workspace-main'>${pipelineFlow()}<div class='editor-layout'><div class="stage-work">${editor()}${results()}</div>${inspector()}</div><div class='workspace-footer'><span>Local sample processing · Calcite and database engines are not connected</span><span>${state.lastSaved ? (persistence.sessionOnly ? "Saved for this session " : "Saved locally ") + ports.date(state.lastSaved) : state.version ? "Editing saved revision v" + state.version : "New pipeline draft"} · ${state.stages.length} stages</span></div></div></div>`;
    }
    function saveComparison() {
      const published = state.definitions.find(d => d.id === state.pipelineId);
      let html = `<p class="secondary">Workspace ${E(activeDesignWorkspace().name)} · Namespace ${E(activeNamespace().name)}</p>`;
      if (state.version > 0) html += `<p>Changes since v${ports.savedRevision.version} · ${E(pipelineChanges(ports.savedRevision))}</p>`;
      if (published && published.version !== ports.savedRevision.version) {
        let summary;
        try { summary = E(pipelineChanges(pipelineSnapshot(published))); }
        catch (_) { summary = "The latest version cannot be compared."; }
        html += `<div class="sample-help">Differences from the latest saved version (v${published.version}) · ${summary}
        <p>Give your draft a new name above to keep both pipelines.</p>${button("save-copy", "Create separate pipeline v1", "save", "small")}</div>`;
      }
      return html;
    }
    function stageSummary() {
      const s = ports.selected(), inputs = ports.displayedInputs(s), downstream = ports.displayedConsumers(s);
      return `<div class="stage-summary"><select aria-label="Go to stage" id="stage-picker">${state.stages.map((item, i) =>
        `<option value="${E(item.id)}" ${item === s ? "selected" : ""}>${i+1}. ${E(item.name)}</option>`).join("")}</select>
      <span>Reads <b data-stage-inputs>${E(inputs.join(" + ") || "Unresolved SQL")}</b> → ${E(s.output)}</span>
      <details><summary>Dependencies</summary>Used by ${E(downstream.map(x => x.name).join(", ") || (s.kind === "Output" ? "the destination" : "no later stage"))}</details></div>`;
    }
    function pipelineFlow() {
      return `<section class='card pipeline-panel' aria-label='Pipeline stages'><div class='pipeline-panel-header'><h2>Pipeline stages <span>${state.stages.length} stages · select a stage to inspect</span></h2>${button("visualize", "Visualize", "eye", "small")}${button("config-pipeline", "Configure pipeline", "sliders", "small")}${button("add-stage", "Add stage", "plus", "small")}</div><div class='pipeline-flow'>${state.stages.map((s, index) => `${index ? "<div class='stage-link' aria-hidden='true'></div>" : ""}<button class='stage-card ${s.id === state.selectedStage ? "active" : ""} ${state.running?.current === s.id ? "stage-running" : ""} ${state.running?.completed?.includes(s.id) ? "stage-complete" : ""}' data-action='select-stage' data-id='${E(s.id)}' aria-pressed='${s.id === state.selectedStage}'><span class='stage-card-top'>${icon(s.icon)}${E(s.kind)}</span><strong>${E(s.name)}</strong></button>`).join("")}</div>${stageSummary()}</section>`;
    }
    function editor() {
      const s = ports.selected(),
        inline = ports.prepared.inline,
        sqlMode = ["inputs", "parameters"].includes(state.editorMode) ? state.editorMode : "sql",
        isSQL = s.kind === "SQL query",
        sql = isSQL ? stageSQL(s) : "";
      return `<section class='card editor-card' aria-label='Stage editor'><div class="preview-strip"><span role="status" data-preview-state>${previewStatus()}</span>${button("inspect-issues", "Issues (" + (state.result?.issues?.length || 0) + ")", "warning", "small subtle")}${isSQL ? button("validate-query", "Check against sample", "shield", "small") : ""}${button("preview-stage","Preview stage","play","small primary",state.running ? "disabled" : "")}</div><div class='editor-toolbar'><div class='editor-tabs'>${isSQL ? [["sql", "SQL"], ["inputs", "Inputs and result"], ["parameters", "Parameters"]].map(([mode, label]) => `<button class='tab ${sqlMode === mode ? "active" : ""}' data-action='editor-mode' data-mode='${mode}' aria-pressed='${sqlMode === mode}'>${label}</button>`).join("") : inline ? inlineTabs(s, inline) : ""}</div><div class='editor-tools'>${button("stage-settings", "Stage settings", "sliders", "small subtle stage-settings-button")}${isSQL && sqlMode === "sql" ? `${tiny("format-query", "Format SQL", "sliders")}${tiny("reset-query", "Restore sample SQL", "refresh")}` : ""}${s.kind === "Output" ? button("review-output", "Review output", "eye", "small subtle") : ""}${tiny("expand-editor", state.editorExpanded ? "Restore layout" : "Expand editor", "expand", `aria-pressed='${!!state.editorExpanded}'`)}</div></div>${isSQL ? (sqlMode === "sql" ? `<div class='code-wrap'><div class='line-numbers' id='line-numbers' aria-hidden='true'></div><div class='editor-surface'><pre class='code-highlight' id='code-highlight' aria-hidden='true'></pre><textarea id='sql-editor' spellcheck='false' autocapitalize='off' autocomplete='off' wrap='off' aria-label='SQL query editor' aria-describedby='sql-keys' ${state.running ? "readonly" : ""}>${E(sql)}</textarea></div></div>` : inlineBody(inline, sqlMode === "inputs" ? configurationSettings() : configParameterGrid(inline.parameters) + configSchemaSelect("Expected result schema", "resultSchemaId", inline.settings.resultSchemaId))) : inline ? inlineBody(inline, inline.section === "input" ? sourceInputTab(s, inline) : inline.section === "fields" ? configurationFields() : configurationSettings()) : stageConfiguration(s)}<div class='editor-status'><span id='query-status' class='${state.checked ? "valid" : ""}'>${icon(state.checked ? "circleCheck" : "code")}${state.checked ? "Prototype checks passed" : "Portable SQL profile v1 · sample execution"}</span><span id="sql-keys">${isSQL ? "Ctrl + Enter to preview · Esc then Tab to leave" : E(s.output)} · ${isSQL ? sql.split("\n").length + " lines" : "v" + s.version}</span></div></section>`;
    }
    function inlineTabs(s, e) {
      const labels = {
        transform: ["Input and settings", "Rules"],
        validation: ["Input and settings", "Rules"],
        join: ["Inputs and settings", "Match keys and fields"],
        output: ["Destination and format", "Field mapping"],
        binding: ["Input", "Binding settings", "Fields"],
      }[e.kind];
      const sections =
        e.kind === "binding" ? ["input", "settings", "fields"] : ["settings", "fields"];
      return labels
        .map((label, i) => {
          const section = sections[i];
          return `<button class='tab ${e.section === section ? "active" : ""}' data-action='config-section' data-section='${section}' aria-pressed='${e.section === section}'>${label}</button>`;
        })
        .join("");
    }
    function sourceInputTab(s, e) {
      return `<label class='form-label'>Binding this stage reads<select id='source-binding-select' ${e?.dirty ? "disabled title='Apply or revert the binding changes first.'" : ""}>${state.sources.map((b) => `<option value='${E(b.id)}' ${b.id === s.bindingId ? "selected" : ""}>${E(b.name)} · ${E(b.providerSnapshot.name)}</option>`).join("")}</select><span class='input-hint'>Input bindings belong to the pipeline. Binding settings and Fields edit the selected binding; Apply updates it for every stage that reads it.</span></label>${configDataSummary(s)}`;
    }
    function inlineApplyBar(e) {
      return `<div class='inline-apply'><span class='state ${e.dirty ? "pending" : ""}'>${icon(e.dirty ? "warning" : "circleCheck")}${e.dirty ? "Unapplied changes · applied when you preview, save or leave this stage" : "Changes are applied to the stage"}</span>${button("config-revert", "Revert changes", "refresh", "small subtle", e.dirty ? "" : "disabled")}${button("config-save", "Apply to draft", "check", "small primary", e.dirty ? "" : "disabled")}</div>`;
    }
    function inlineBody(e, content) {
      return `<div class='inline-config config-main'>${e.error ? `<div class='config-error' role='alert' tabindex='-1'>${E(e.error)} ${button('fix-edits','Fix now',null,'small')} ${button('park-edits','Keep draft and leave',null,'small')}</div>` : ""}${content}</div>${inlineApplyBar(e)}`;
    }
    function stageConfiguration(s) {
      const action = button(
        "config-stage",
        "Configure " + s.kind.toLowerCase(),
        "sliders",
        "primary",
        `data-id='${E(s.id)}'`,
      );
      return `<div class='visual-designer'>${configDataSummary(s)}<label class='form-label'>Input binding<select id='source-binding-select'>${state.sources.map((b) => `<option value='${E(b.id)}'>${E(b.name)} · ${E(b.providerSnapshot.name)}</option>`).join("")}</select></label><div class='config-footer'>${action}${button("config-binding", "Edit input binding", "columns", "", `data-id='${E(s.bindingId)}'`)}</div></div>`;
    }
    function configDataSummary(s) {
      return `<p class='designer-caption'>Input: <strong>${E(s.input || state.sources.find((b) => b.id === s.bindingId)?.name || "Select input")}</strong> → Result: <strong>${E(s.output)}</strong></p>`;
    }
    function inspector(prefix = "panel") {
      const s = ports.selected();
      return `<aside class='card inspector' aria-label='Stage settings'><div class='inspector-header'><h2>Stage settings ${helpTip("stage-settings")}</h2><span title='Stage version'>${badge("v" + s.version, "outline")}</span></div><div class='inspector-body'>${inspectorFields(prefix)}</div></aside>`;
    }
    function inspectorFields(prefix) {
      const s = ports.selected(),
        i = state.stages.indexOf(s),
        boundary = s.kind === "Source" || s.kind === "Output",
        busy = state.running ? "disabled" : "",
        why = (reason) => (reason ? `disabled title='${E(reason)}'` : busy),
        upReason = boundary
          ? `${s.kind} stays ${s.kind === "Source" ? "first" : "last"}.`
          : i < 2
            ? "This stage is already first after Source."
            : "",
        downReason = boundary
          ? `${s.kind} stays ${s.kind === "Source" ? "first" : "last"}.`
          : state.stages[i + 1]?.kind === "Output"
            ? "This stage is already last before Output."
            : "",
        parameter = minimumParameter(s),
        declared = s.kind === "SQL query" ? stageParameters(s) : [],
        settings = state.pipelineSettings || state.operationSettings,
        aliasHint =
          s.kind === "Output"
            ? "Output writes the final result, so no later stage reads it by alias."
            : `Later stages read this result as <code>${E(s.output)}</code>. Renaming it updates their queries. Used by ${E(ports.displayedConsumers(s).map(item => item.name).join(', ') || 'no later stage')}.`;
      const parameters =
        s.kind !== "SQL query"
          ? ""
          : parameter
            ? `<label class='form-label'>Minimum units<input type='number' name='minimum-units' id='${prefix}-minimum-units' value='${E(parameter.value ?? "")}' ${busy}><span class='input-hint'>Query parameter <code>minimumUnits</code> (whole number). Preview again to see its effect.</span></label>`
            : `<div class='inspector-group'>Parameters<span class='input-hint'>${
                declared.length
                  ? `Declared: ${declared.map((p) => `<code>${E(p.name)}</code>`).join(", ")}. Edit them on the editor's Parameters tab.`
                  : "None declared. Add them on the editor's Parameters tab."
              }</span></div>`;
      return `<div class='inspector-meta'>${badge(s.kind, "outline")}<span>Stage ${i + 1} of ${state.stages.length}</span></div>
<section class='inspector-section' aria-label='This stage'><h3>This stage</h3>
<label class='form-label'>Stage name<input id='${prefix}-stage-name' name='stage-name' value='${E(s.name)}' ${busy}></label>
<label class='form-label'>Result alias<input name='stage-output' id='${prefix}-stage-output' value='${E(s.output)}' ${s.kind === "Output" || state.running ? "disabled" : ""}><span class='input-hint'>${aliasHint}</span></label>
${parameters}
<div class='inspector-group'>Position in pipeline<div class='inspector-buttons'>${button("move-stage-up", "Move earlier", "arrowUp", "small", why(upReason))}${button("move-stage-down", "Move later", "arrowDown", "small", why(downReason))}</div></div>
${prefix === "panel" ? "" : button("preview-stage", "Preview this stage", "play", "small primary", busy)}
<span class='input-hint'>Runs this stage on the sample data. Preview pipeline, at the top of the page, runs every stage.</span>
${button("remove-stage", "Remove stage", "trash", "small subtle", why(boundary ? `The ${s.kind} stage can't be removed.` : ""))}
</section>
<section class='inspector-section pipeline-preview' aria-label='Pipeline preview settings'><h3>Pipeline preview settings ${helpTip("preview-settings")}</h3>
<span class='input-hint'>Shared by every workspace in this namespace.</span>
<div class='key-value'><span>Source limit</span><strong>${settings.previewLimit} records per input</strong></div>
<div class='key-value'><span>Invalid records</span><strong>${settings.policy === "skip" ? "Skip up to " + settings.maxRejected : "Fail operation"}</strong></div>
${button("config-runtime", "Edit namespace limits", "sliders", "small")}
</section>`;
    }
    function statusBadge() {
      return `<span class='badge ${state.dirty ? "amber" : "outline"}' data-status-badge>${E(state.dirty ? "Unsaved changes" : `v${state.version}`)}</span>`;
    }
    function setupEntry() {
      return sessionRecord().setup ? "" :
        button("setup-start", "Guided setup", "workflow", "", state.running ? "disabled" : "");
    }
    function setupPanel() {
      if (state.view === "hierarchy" || !allowed("edit")) return "";
      const { setup, pendingStage } = sessionRecord();
      const editing = ["configuration", "csv"].includes(state.view);
      let html = "";
      if (pendingStage && !editing && !(state.configEditor?.inline && state.configEditor.dirty) &&
          pendingStage.pipeline === state.pipelineId && state.stages.some(s => s.id === pendingStage.editor.inlineStage))
        html += `<div class="next-step"><strong>Unapplied edits · ${E(pendingStage.editor.name)}</strong>${button("resume-edits", "Resume edits", "edit")}</div>`;
      if (!setup) return html;
      const step = state.stages.length ? setup.step : Math.min(3, setup.step);
      const labels = ["Choose data", "Review reader", "Add input", "Choose result", "Prepare output", "Review and save"];
      const next = (n, label, primary = false) =>
        button("setup-step", label, null, primary ? "primary small" : "small", "data-step='" + n + "'");
      let controls = "", note = "";
      if (setup.paused) {
        if (editing) return html;
        controls = next(step, "Resume setup", true);
      } else {
        if (!editing) {
          if (state.sources.length > 1 && [3, 4, 6].includes(step)) {
            controls += `<label>Input <select id="setup-input">${state.sources.map(b =>
              `<option value="${E(b.id)}" ${b.id === setup.bindingId ? "selected" : ""}>${E(b.name)}</option>`).join("")}</select></label>`;
          }
          if (step > 1) controls += next(step - 1, step === 4 ? "Edit input" : "Previous");
          if (step <= 2) {
            note = allowed("publish") ? "Inspect an existing reader and its version, or create a reader." :
              "Choose an existing reader. A Publisher can register new readers.";
            if (state.view !== "providers") controls += next(step, "Browse readers", true);
            if (state.sources.length) controls += next(3, "Review input");
          } else if (step === 3) {
            controls += state.sources.length ? next(3, "Edit input") + next(4, "Choose result", true) : next(1, "Choose a reader");
          } else if (step === 4) {
            note = "Current result: " + state.finalResult + ". Use the stage editor for optional preparation.";
            controls += next(1, "Add another input") + button("config-pipeline", "Edit result", null, "small") + next(5, "Prepare output", true);
          } else if (step === 5) controls += next(5, "Edit output", true);
          else {
            note = state.sources.map(b => b.name + " v" + b.providerVersion).join(", ") +
              " → " + state.finalResult + " → " + state.output.name + " · " + state.output.format + " · " + state.output.mode;
            controls += next(3, "Edit input") + next(4, "Edit result");
            if (state.view !== "workspace") controls += next(6, "Return to draft", true);
            else if (currentSample() && state.preview.scope === "Full pipeline")
              controls += button("save-version", "Create pipeline v1", "save", "primary small");
            else controls += button("run-pipeline", "Preview full pipeline", "play", "primary small", state.running ? "disabled" : "");
          }
          if (step < 4 && !state.stages.length) note += " Saved readers and connections stay in this namespace.";
          controls += button("setup-direct", state.stages.length ? "Continue in Workbench" : "Continue without guidance", null, "small");
        }
        controls += button("setup-pause", "Finish later", null, "small");
      }
      return html + `<section class="setup-bar" aria-label="Guided setup"><strong>${setup.paused ? "Paused · " : ""}Step ${step} of 6 · ${labels[step-1]}</strong>${controls}${note ? `<div class="setup-note">${E(note)}</div>` : ""}</section>`;
    }
    function contextControls() {
      const disabled =
        state.running || state.hierarchyEditor ? "disabled" : "";
      // Kept in the page while closed, so the selectors always exist.
      return `<div class='context-menu' id='context-menu' role='group' aria-label='Organisation and editing context' hidden><h2>Change context ${helpTip("context")}</h2><label>Organisation<select id='scope-organisation' ${disabled}>${scopeModel.organisations.map((item) => `<option value='${E(item.id)}' ${item.id === scopeModel.activeOrganisationId ? "selected" : ""}>${E(item.name)}</option>`).join("")}</select></label><label>Namespace · owns resources<select id='scope-namespace' ${disabled}>${scopeModel.namespaces
        .filter(
          (item) => item.organisationId === scopeModel.activeOrganisationId,
        )
        .map(
          (item) =>
            `<option value='${E(item.id)}' ${item.id === scopeModel.activeNamespaceId ? "selected" : ""}>${E(item.name)}</option>`,
        )
        .join(
          "",
        )}</select></label><hr><label>Design workspace · editing session<select id='scope-workspace' ${disabled}>${scopeModel.workspaces
        .filter(
          (item) => item.organisationId === scopeModel.activeOrganisationId,
        )
        .map(
          (item) =>
            `<option value='${E(item.id)}' ${item.id === scopeModel.activeWorkspaceId ? "selected" : ""}>${E(item.name)}</option>`,
        )
        .join(
          "",
        )}</select></label>${button("manage-structure", "Manage structure", "sliders", "small", disabled)}</div>`;
    }
    function managementNav() {
      return `<div class='management-nav' aria-label='Structure management'>${[
        ["organisations", "Organisations"],
        ["namespaces", "Namespaces"],
        ["workspaces", "Design workspaces"],
      ]
        .map(([kind, label]) =>
          button(
            "manage-structure",
            label,
            kind === "organisations"
              ? "grid"
              : kind === "namespaces"
                ? "folder"
                : "code",
            state.hierarchyPage === kind ? "active" : "",
            `data-kind='${kind}'`,
          ),
        )
        .join("")}</div>`;
    }
    function emptyWorkbench() {
      return `${heading("Design workspace: " + activeDesignWorkspace().name, "Configure resources in namespace " + E(activeNamespace().name) + ". This editing session does not own them.", setupEntry() + button("new-pipeline", "New pipeline", "plus", "primary", state.sources.length ? "" : "disabled"))}
    <section class='card scope-empty'><h2>${state.sources.length ? "Ready to build a pipeline" : "Start configuring this namespace"}</h2><p>${state.sources.length ? "Choose New pipeline to build from the bound inputs in this session." : "Create a connection and reader, add an input binding, then create a pipeline. Saved resources belong to the selected namespace."}</p><div class='heading-actions'>${button("new-source", "New connection", "link")}${button("config-new-provider", "New reader", "database")}${button("navigate", "Browse catalogue", "library", "", "data-view='providers'")}</div>${state.sources.length ? `<h3>Bound inputs</h3>${state.sources.map((binding) => button("config-binding", E(binding.name), "sliders", "", `data-id='${E(binding.id)}'`)).join("")}` : ""}</section>`;
    }

    return {
      nav, header, roleNotice, signInPage, heading, workspace,
      saveComparison, stageSummary, pipelineFlow, editor, inlineTabs, sourceInputTab,
      inlineApplyBar, inlineBody, stageConfiguration, configDataSummary, inspector, inspectorFields,
      statusBadge, setupEntry, setupPanel, contextControls, managementNav, emptyWorkbench
    };
  }

  function createDialogs(ports) {
    "use strict";
    const {
      state, catalogueModal, renderInspection, button, activeOrganisation, activeNamespace, E,
      outputReview, saveComparison, icon, inspectorFields, definitionAt, badge, definitionUseCount,
      definitionContent, runKind, runBadge, runVersion, runError, stageProgress, resultRows,
      metadata, overlays, commandItems, applyPermissions, document, tiny
    } = ports;
    function renderDialog() {
      const m = state.modal;
      let title = "",
        description = "",
        body = "",
        footer = "",
        wide = false;
      const custom = catalogueModal(m);
      if (custom) {
        ({ title, description, body, footer, wide = false } = custom);
      } else if (m.type === "visualizer") {
        title = "Configuration visualizer";
        description = "Read only · " + m.origin;
        wide = true;
        body = renderInspection(m.inspection);
        footer = button("close-modal", "Close", null, "primary");
      } else if (m.type === "execution-review") {
        const { design, selection, origin, settings, counts, coverage } = m.target;
        const out = design.output;
        title = m.original ? "Review original run" : "Review execution";
        description = activeOrganisation().name + " / " + activeNamespace().name + " · Simulation only";
        body = `<h3>${E(design.name)} · ${design.version ? E(origin) + " v" + E(design.version) : "New unsaved draft"}</h3>
        <p>${E(selection.engine)} · ${E(selection.mode)} · ${design.stages.length} stages · ${settings.policy === "skip" ? "Skip up to " + E(settings.maxRejected) + " rejected records" : "Fail on invalid records"}</p>
        ${outputReview(m.target.outputSummary)}
        ${m.target.savedId && design.pipelineId === state.pipelineId && state.dirty ? '<p class="notice">Unsaved Workbench changes are excluded from this run.</p>' : ""}
        ${out.mode === "REPLACE" ? '<p class="notice amber">Replacement overwrites the complete file.</p>' : ""}
        ${m.original ? `<p>Original run ${E(m.original.id)} · ${E(m.original.destination)}</p>` : ""}
        ${out.mode === "APPEND" || /committed|unknown/i.test(m.original?.destination || "") ? '<p class="notice amber">Check the destination first. A second write may duplicate records.</p>' : ""}
        <p>${counts ? "Preview counts are sample estimates only. " + E(counts.output) + " result rows." : "Sample counts unavailable for this saved version."} No destination will be changed.</p>
        ${coverage ? `<p class="notice">${E(coverage)}</p>` : ""}
        <div id="modal-error" class="form-error" role="alert"></div>`;
        footer = button("close-modal", "Cancel") + button("confirm-execution", "Submit simulation", "upload", "primary");
      } else if (m.type === "save-version") {
        title = state.version === 0 ? "Create pipeline v1" : "Save a new pipeline version";
        description =
          "Create an immutable snapshot without changing earlier runs.";
        body = `<label class='form-label'>Pipeline name<input id='save-name' value='${E(state.name)}' maxlength='100'></label><label class='form-label'>Version note<textarea id='save-note' placeholder='What changed in this version?'>Updated pipeline configuration</textarea></label>${saveComparison()}<div class='notice'>${icon("save")}Version ${state.version + 1} will be stored in this browser. Earlier version references stay pinned.</div><div class='form-error' id='modal-error' role='alert'></div>`;
        footer =
          button("close-modal", "Cancel", null) +
          button(
            "confirm-save",
            state.version === 0 ? "Create pipeline v1" : "Save version " + (state.version + 1),
            "save",
            "primary",
          );
      } else if (m.type === "input-sample") {
        title = m.name + " · Input sample";
        description = "Bound records before pipeline stages. The Workbench preview is unchanged.";
        wide = true;
        body = m.error ? `<p class="config-error" role="alert">${E(m.error)}</p>`
          : ports.configurationTable(m.sample, "Input sample") + `<p>${E(m.sample.qualifications.join(" "))}</p>`;
        footer = button("close-modal", "Done", null, "primary");
      } else if (m.type === "replacement") {
        title = m.title;
        description = "Review this change before continuing.";
        body = `<p>${E(m.message)}</p><p>You can undo this change in this editor until the next edit.</p>`;
        footer = button("close-modal", "Cancel") + button("confirm-replacement", "Replace", "refresh", "primary");
      } else if (m.type === "renamed-sql") {
        title = "Queries updated for the rename";
        description = m.oldName
          ? `References to “${m.oldName}” now use “${m.newName}”. Saved query definitions in the library are unchanged.`
          : "Dataset references in later queries were updated. Saved query definitions in the library are unchanged.";
        wide = true;
        body = m.changes
          .map(
            (change) =>
              `<h3>${E(change.stage)}${change.oldName ? ` · ${E(change.oldName)} → ${E(change.newName)}` : ""}</h3><pre class='definition-detail-code'>${E(change.sql)}</pre>`,
          )
          .join("");
        footer = button("close-modal", "Done", null, "primary");
      } else if (m.type === "parked-edits") {
        title = "Keep the unapplied stage edits?";
        description = "Continuing will discard the edits you set aside for “" + m.pendingName + "”.";
        body = "<p>Cancel to keep them for later, or resume editing before continuing. Saving a pipeline version does not include unapplied edits.</p>";
        footer = button("close-modal", "Cancel") +
          button("discard-parked", "Discard unapplied edits", "close", "danger") +
          (m.action === "park-edits" ? "" : button("resume-edits", "Resume edits", "edit", "primary"));
      } else if (m.type === "unsaved-pipeline") {
        // m.next: "new" (default), "open" or "configure" a saved pipeline.
        const next = m.next || "new",
          target = state.definitions.find((d) => d.id === m.id),
          then = `data-continue='${next}' data-continue-id='${E(m.id || "")}'`;
        title = "Save or discard your changes?";
        description = `“${state.name}” has unsaved changes. ${next === "new" || next === "guided" ? "A new pipeline" : `Opening “${target.name}”`} replaces this editing session's draft.`;
        body = !state.version ? "<p>Discarding removes this draft. Saved connections and readers stay in the namespace.</p>" : `<div class='notice'>${icon("info")}Save them as a new version, or discard them and return to version ${state.version}. Nothing is saved unless you choose to.</div>`;
        footer =
          button("close-modal", "Cancel", null) +
          button("discard-pipeline-draft", "Discard changes", "close", "danger", then) +
          button("save-version", "Save version first", "save", "primary", `data-continue-new='${next === "new"}' ${then}`);
      } else if (m.type === "add-stage") {
        title = "Add a transformation stage";
        description =
          "Insert a stage after the selection. There is no fixed stage count.";
        body = `<div class='stage-type-list'>${[
          ["SQL query", "code", "Query earlier results with portable SQL."],
          [
            "Transform",
            "sliders",
            "Normalize fields and convert logical types.",
          ],
          ["Join", "join", "Combine a source with a previous result."],
          ["Validation", "shield", "Check the contract before continuing."],
        ]
          .map(
            ([kind, glyph, desc]) =>
              `<button class='stage-type-option' data-action='choose-stage-type' data-kind='${kind}'>${icon(glyph)}<span><strong>${kind}</strong><small>${desc}</small></span></button>`,
          )
          .join("")}</div>`;
        footer = button("close-modal", "Cancel", null);
      } else if (m.type === "stage-settings") {
        title = ports.selected().name;
        description = "Edit this stage and preview its result.";
        body = inspectorFields("dialog");
        footer = button("close-modal", "Done", null, "primary");
      } else if (m.type === "definition") {
        const d = definitionAt(m.id, m.version);
        if (!d) return;
        title = d.name;
        description = d.description;
        wide = true;
        body = `<div class='right-split'>${badge(d.kind, "blue")}${badge("v" + d.version, "outline")}${badge("Pinned version", "green")}</div><div class='detail-field'><span>Identifier</span><strong class='mono'>${E(d.id)}</strong></div><div class='detail-field'><span>References</span><strong>${definitionUseCount(d.id)} saved definitions</strong></div>${definitionContent(d)}<div class='notice'>${icon("link")}A new revision creates a new version. It does not replace the version used by a saved job.</div>`;
        footer =
          button(
            "revise-definition",
            "Create revision",
            "save",
            "",
            `data-id='${E(d.id)}'`,
          ) +
          (d.kind === "SQL query"
            ? button(
                "use-query",
                "Open in workbench",
                "code",
                "primary",
                `data-id='${E(d.id)}'`,
              )
            : button("close-modal", "Close", null, "primary"));
        if (d.kind === "SQL query")
          footer =
            button(
              "publish-view",
              "Publish as view",
              "upload",
              "",
              `data-id='${E(d.id)}' data-version='${d.version}'`,
            ) + footer;
      } else if (m.type === "versions") {
        title = "Pipeline versions";
        description = "Saved jobs retain the exact version they reference.";
        body = `${[
          {
            version: state.version,
            note: state.lastSaved
              ? "Current local snapshot"
              : "Current sample pipeline",
            date: state.lastSaved,
          },
          // Newest first: saved snapshots and illustrative seed versions
          // together.
          ...[
            ...state.snapshots
              .filter((s) => !s.definitionId && (s.pipelineId || "daily-holdings") === state.pipelineId)
              .map((s) => ({
                version: s.version,
                note: s.note || "Earlier local snapshot",
                date: s.date,
              })),
            ...[1, 2]
              .filter(
                (v) =>
                  v < state.version &&
                  !state.snapshots.some(
                    (s) => !s.definitionId && (s.pipelineId || "daily-holdings") === state.pipelineId && s.version === v,
                  ),
              )
              .map((v) => ({
                version: v,
                note: "Illustrative earlier version",
              })),
          ]
            .reverse()
            .sort((a, b) => b.version - a.version),
        ]
          .map(
            (v, i) =>
              `<div class='version-row'><span class='type-tile'>${icon("workflow")}</span><div><strong>Version ${v.version}</strong><p class='secondary' style='margin-top:4px'>${E(v.note)}</p></div>${badge(i === 0 ? "Current" : "Pinned", i === 0 ? "blue" : "outline")}</div>`,
          )
          .join(
            "",
          )}<div class='notice'>${icon("info")}Only snapshots saved during your session contain a complete local revision. Seed history is illustrative.</div>`;
        body += `<p>Configuration export includes pinned readers, nested view dependencies, reusable definitions and connections. Sample data is excluded.</p>`;
        footer =
          button("export-design", "Export configuration", "download") +
          button("close-modal", "Done", null, "primary");
      } else if (m.type === "run") {
        const r = state.runs.find((x) => x.id === m.id);
        if (!r) return;
        title = r.name;
        description = `${r.id} · ${ports.date(r.date)} · ${runKind(r)} · submitted by ${r.principal || "demo.user"}${r.repeatOf ? " · repeat of " + r.repeatOf : ""}`;
        wide = true;
        body = `<div class="right-split run-summary">${runBadge(r)}${badge(r.scope || r.mode, "outline")}${badge(r.engine, "blue")}${badge(runVersion(r), "outline")}</div>
        ${outputReview(r.outputSummary)}
        ${runKind(r) === "Execution" && r.output != null ? '<p class="notice">These counts are sample estimates. The simulation does not measure published records.</p>' : ""}
        <div class='source-detail-grid'><div><strong>${r.input ?? "Unavailable"}</strong><small>Input records</small></div><div><strong>${r.output ?? "Unavailable"}</strong><small>Result records</small></div><div><strong>${(r.duration / 1000).toFixed(2)}s</strong><small>Simulated elapsed time</small></div></div>
        <div class='detail-field'><span>Destination outcome</span><strong>${E(r.destination)}</strong></div>
        ${r.destination === "Unknown" ? '<p class="notice amber">Check the destination before submitting another run. The earlier write may have completed and another append could duplicate records.</p>' : ""}
        ${r.selection ? `<div class='detail-field' data-engine-selection><span>Engine selection</span><strong>${r.selection.mode === "Automatic" ? `Automatic: ${E(r.selection.useCase)} (${E(r.selection.useCaseDescription)}) selected ${E(r.selection.engine)} · shape ${E(r.selection.shape)} · ${r.selection.records} estimated records (${E(r.selection.sizeMethod)}) · profile ${E(r.selection.profile)}` : `Explicit: ${E(r.selection.engine)} · shape ${E(r.selection.shape)} · ${r.selection.records} estimated records`}</strong></div>` : ""}${r.error ? `<div class='notice amber'>${icon("warning")}${E(runError(r))}</div>` : ""}
        <h3>Stage progress</h3>${stageProgress(r)}
        <div class='notice'>${icon("info")}This is a local prototype run. No SQL engine, catalogue database, or destination is connected.</div>`;
        if (runKind(r) === "Execution" && !ports.replayTargets.has(r.id))
          body += '<p class="notice">Exact repeat unavailable. This tab no longer has the original settings. Review current design opens the current Workbench draft.</p>';
        footer =
          button("close-modal", "Close", null) +
          (runKind(r) === "Execution" && !["Queued", "Running"].includes(r.status)
            ? button("repeat-run", "Repeat original run", "workflow", "", `data-id='${E(r.id)}' ${ports.replayTargets.has(r.id) ? '' : 'disabled'}`)
            : "") +
          button("open-workspace", "Review current design", "code", "primary");
      } else if (m.type === "row") {
        // Opened from a row of the rendered result.
        const row = resultRows()[m.index];
        title = "Result row " + (m.index + 1);
        description =
          "Inspect logical values and contributing source records.";
        body = `<div class='detail-fields'>${state.result.columns.map((c) => `<div class='detail-field'><span>${E(c.name)}</span><strong>${row[c.name] === null ? '<span class="null-value">NULL</span>' : E(row[c.name])}</strong></div>`).join("")}</div>${row[metadata.AGGREGATE] ? `<p>Aggregate result: ${row[metadata.CONTRIBUTORS]} contributing records; no single source row.</p>` : ""}<h3>Record lineage</h3>${Object.entries(row[metadata.LINEAGE])
          .map(
            ([name, ordinal]) =>
              `<div class='key-value'><span>${E(name)}</span><strong>Source record ${E(ordinal)}</strong></div>`,
          )
          .join("")}`;
        footer = button("close-modal", "Done", null, "primary");
      } else if (m.type === "bundle-import") {
        title = m.problems.length ? "Unresolved bundle references" : "Name conflicts";
        description =
          m.problems.length ? "Nothing was imported. Correct the bundle before trying again." : "Nothing has been imported. Give each clashing resource a new, unused name, or cancel.";
        body = `${m.problems.map(message => `<p class="config-error">${E(message)}</p>`).join("")}${m.clashes
          .map((key) => {
            const [kind, ...rest] = key.split(":");
            return `<label class='form-label'>${E(kind)} “${E(rest.join(":"))}” already exists. New name<input data-bundle-rename='${E(key)}' value=''></label>`;
          })
          .join("")}<div class='form-error' id='modal-error' role='alert'></div>`;
        footer =
          button("close-modal", "Cancel", null) +
          button("confirm-bundle-import", "Import with new names", "upload", "primary", m.problems.length ? "disabled" : "");
      } else if (m.type === "move-stage") {
        title = "Review stage order";
        description = `Move “${m.stageName}” ${m.direction < 0 ? "earlier" : "later"}?`;
        body = `<p class="notice amber">${E(m.warning)}</p><p>Moving a stage changes its position. It keeps the configured inputs and SQL.</p>`;
        footer = button("close-modal", "Keep order") +
          button("confirm-move-stage", "Move anyway", "workflow", "danger");
      } else if (m.type === "remove-stage") {
        title = "Remove this stage?";
        description = `“${ports.selected().name}” will be removed from the unsaved pipeline.`;
        const affected = ports.displayedConsumers(ports.selected()).map(s => s.name);
        const unresolved = state.stages.filter(s => s !== ports.selected() && s.kind === "SQL query" && !ports.displayedInputs(s).length);
        body = `<p>Saved versions and previous runs remain unchanged.</p>
        ${affected.length ? `<p class="notice amber">Removing ${E(ports.selected().output)} breaks the input for ${E(affected.join(", "))}. Choose a replacement dataset in each affected stage before previewing.</p>` : ""}
        ${unresolved.length ? `<p class="notice amber">Cannot check dependencies for ${E(unresolved.map(s => s.name).join(", "))}. Review the unresolved SQL first.</p>` : ""}`;
        footer =
          button("close-modal", "Keep stage", null) +
          button("confirm-remove-stage", "Remove stage", "close", "danger");
      } else if (m.type === "guide") {
        title = "Explore the Unify prototype";
        description =
          "An interactive UX concept for the host application. All records are fictional.";
        wide = true;
        body = `<div class='notice'>${icon("info")}This is HTML, CSS, and browser JavaScript. No PostgreSQL, Calcite, SQLite, DuckDB, file service, or API is connected.</div><ul class='help-list'><li>Discover providers and published views in Catalogue, inspect their contracts, and add explicit bindings.</li><li>Use Pipeline data to inspect bound inputs and earlier stage results. Connections and the Definition library have separate purposes.</li><li>Choose a pipeline stage to inspect its configuration and named result.</li><li>Use Configure stage to edit input selection, typed parameters, mapping, ordered rules and composite joins in full-page workspaces.</li><li>Change Minimum units and preview a stage or the complete pipeline.</li><li>Inspect null reference values, issues, result schemas, and source-record lineage.</li><li>Save a version or definition, reload the page, and inspect the saved local design.</li><li>Switch SQLite/DuckDB without changing your pipeline definitions.</li><li>Use Ctrl + K to find sources and definitions; Ctrl + Enter previews a stage; Escape closes a dialog.</li></ul><div class='detail-fields'><div class='detail-field'><span>Definition-store persistence design</span><strong>PostgreSQL 19</strong></div><div class='detail-field'><span>Query planning design</span><strong>Apache Calcite</strong></div><div class='detail-field'><span>Execution backend design</span><strong>SQLite or DuckDB</strong></div></div><p class='secondary' style='line-height:1.8'>The layout takes cues from FINBOURNE Luminesce's documented catalogue, query editor, visual designer, and history workflow. It uses original Unify styling and contains no copied product assets.</p><p class='secondary'><a href='https://support.lusid.com/docs/how-do-i-use-the-luminesce-query-designer' target='_blank' rel='noopener noreferrer'>Luminesce query designer reference</a></p>`;
        footer =
          button("invalid-example", "Load query-error example", "warning") +
          button("close-modal", "Start exploring", null, "primary");
      } else if (m.type === "command") {
        overlays.innerHTML = `<div class='backdrop' data-action='backdrop-close'><section class='modal command-modal' role='dialog' aria-modal='true' aria-label='Search workspace'><input id='command-search' class='command-input' placeholder='Search datasets, definitions, or pages…' aria-label='Search workspace'><div class='command-results' id='command-results'>${commandItems("")}</div><div class='modal-footer'><span class='footer-note'>Local workspace search</span>${button("close-modal", "Close", null, "small")}</div></section></div>`;
        applyPermissions(overlays);
        document.body.style.overflow = "hidden";
        overlays.querySelector("input").focus();
        return;
      }
      overlays.innerHTML = `<div class='backdrop' data-action='backdrop-close'><section class='modal ${wide ? "wide" : ""}' role='dialog' aria-modal='true' aria-labelledby='modal-title'><div class='modal-header'><div><h2 id='modal-title'>${E(title)}</h2><p>${E(description)}</p></div>${tiny("close-modal", "Close dialog", "close")}</div><div class='modal-body'>${body}</div><div class='modal-footer'>${footer}</div></section></div>`;
      applyPermissions(overlays);
      document.body.style.overflow = "hidden";
      const focus = overlays.querySelector(
        "input:not([readonly]):not([disabled]),textarea,select,button",
      );
      focus?.focus();
    }

    return {
      renderDialog
    };
  }

  function createLayout(ports) {
    "use strict";
    const {
      app, closeHelp, state, signInPage, nav, header, hierarchyPage,
      configurationWorkspace, csvWorkspace, workspace, providersPage, catalog, sourcesPage, runsPage,
      pipelinesPage, setupPanel, button, document, E, inlineApplyBar, results,
      overlays, policy, fieldAction
    } = ports;
    function drawGrid(grid) {
      if (!grid) return;
      for (const cell of app.querySelectorAll("[data-sample-row]")) {
        const entry = grid.cells[Number(cell.dataset.sampleRow)];
        if (!entry) continue;
        const tr = cell.parentElement;
        cell.textContent = entry.text;
        cell.classList.toggle("invalid", entry.failed);
        tr.querySelector("select, input:not([type=checkbox])")?.setAttribute("aria-invalid", String(entry.failed));
        tr.hidden = entry.hidden;
      }
      const count = app.querySelector("[data-grid-count]");
      if (count) count.textContent = grid.visible + " of " + grid.cells.length;
    }
    function renderPage() {
      closeHelp();
      if (!state.session) {
        app.innerHTML = signInPage();
        return;
      }
      app.innerHTML = `<div class='shell'>${nav()}<div class='app-body'>${header()}<main class='page' id='main-content'>${state.view === "hierarchy" ? hierarchyPage() : state.view === "configuration" ? configurationWorkspace() : state.view === "csv" ? csvWorkspace() : state.view === "workspace" ? workspace() : state.view === "providers" ? providersPage() : state.view === "catalog" ? catalog() : state.view === "sources" ? sourcesPage() : state.view === "runs" ? runsPage() : pipelinesPage()}</main></div></div>`;
      if (state.view === "workspace") highlight();
      app.querySelector("#main-content").insertAdjacentHTML("afterbegin", setupPanel());
      drawGrid(ports.prepared.grid);
      for (const control of app.querySelectorAll("td [data-direction], td [data-action='config-remove-row']")) {
        const row = control.closest("tr");
        const field = row.querySelector('[data-config-column="name"],[data-key="field"]')?.value;
        control.setAttribute("aria-label", control.title + " · " + (field || "row " + row.rowIndex));
      }
      if (ports.undoEdit && ((ports.undoEdit.stage && ports.undoEdit.stage === ports.selected() && ports.undoEdit.revision === state.revision && state.view === "workspace") ||
          (ports.undoEdit.editor && ports.undoEdit.editor === state.configEditor && ["configuration","workspace","csv"].includes(state.view)))) {
        app.querySelector(".heading-actions")?.insertAdjacentHTML("afterbegin", button("undo-edit", "Undo replacement", "history", "small"));
      }
      for (const el of app.querySelectorAll("td input, td select")) {
        if (el.hasAttribute("aria-label") || el.closest("label")) continue;
        const cell = el.closest("td"), row = cell.parentElement;
        const label = cell.closest("table").tHead?.rows[0]?.cells[cell.cellIndex]?.textContent || "Value";
        const name = row.querySelector('[data-config-column="name"],[data-key="field"]')?.value;
        el.setAttribute("aria-label", label + " · " + (name || "row " + row.rowIndex));
      }
      const active = app.querySelector(".stage-card.active");
      if (active) {
        const strip = active.parentElement;
        const left = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
        if (left < 0 || left + active.offsetWidth > strip.clientWidth)
          strip.scrollLeft += left - (strip.clientWidth - active.offsetWidth) / 2;
      }
      applyPermissions(app);
    }
    function highlight() {
      const textarea = document.getElementById("sql-editor"),
        pre = document.getElementById("code-highlight"),
        numbers = document.getElementById("line-numbers");
      if (!textarea || !pre) return;
      const text = textarea.value;
      const token =
        /(--[^\n]*)|('(?:''|[^'])*')|\b(SELECT|FROM|LEFT|RIGHT|INNER|FULL|JOIN|ON|WHERE|ORDER|BY|AS|AND|OR|NULL|CASE|WHEN|THEN|ELSE|END|DESC|ASC|GROUP|HAVING|LIMIT|OFFSET|DISTINCT)\b|(\?)|\b(\d+(?:\.\d+)?)\b/gi;
      let html = "",
        last = 0;
      for (const m of text.matchAll(token)) {
        html += E(text.slice(last, m.index));
        // A string is matched from its opening quote, so "--" inside it
        // never starts a comment. Exactly one group matches.
        const cls = m[1]
          ? "sql-comment"
          : m[2]
            ? "sql-string"
            : m[3]
              ? "sql-keyword"
              : m[4]
                ? "sql-param"
                : "sql-number";
        html += `<span class='${cls}'>${E(m[0])}</span>`;
        last = m.index + m[0].length;
      }
      pre.innerHTML = html + E(text.slice(last)) + "\n";
      numbers.textContent = Array.from(
        { length: text.split("\n").length },
        (_, i) => i + 1,
      ).join("\n");
      pre.scrollTop = textarea.scrollTop;
      pre.scrollLeft = textarea.scrollLeft;
      numbers.scrollTop = textarea.scrollTop;
    }
    function refreshInlineApply() {
      // Called for a change in a stage tab, which shows the Apply bar.
      const bar = document.querySelector(".inline-apply"),
        e = state.configEditor;
      bar.outerHTML = inlineApplyBar(e);
      applyPermissions(document.querySelector(".editor-card"));
    }
    function renderResultsOnly() {
      const target = document.querySelector(".results-card");
      if (target) { target.outerHTML = results(); applyPermissions(document.querySelector('.results-card')); }
    }
    function applyPermissions(root) {
      for (const el of root.querySelectorAll("[data-action]")) {
        if (root === overlays && policy.requiresReview(el.dataset.action)) el.dataset.reviewId = state.modal.reviewId;
        const decision = ports.commands.check(el.dataset.action, el.dataset);
        if (decision.ok) continue;
        if ("disabled" in el && decision.code !== "busy") el.disabled = true;
        el.setAttribute("aria-disabled", "true");
        el.classList.add("denied");
        el.title = decision.reason;
      }
      for (const field of root.querySelectorAll("input, textarea, select")) {
        const decision = ports.commands.check(fieldAction(field));
        if (decision.ok) continue;
        field.disabled = true;
        field.title = decision.reason;
      }
    }
    function redraw(container, html) {
      container.innerHTML = html;
      applyPermissions(container);
    }

    return {
      drawGrid, renderPage, highlight, refreshInlineApply, renderResultsOnly, applyPermissions,
      redraw
    };
  }

  function createLesson(ports) {
    "use strict";
    const { rows, $, lessonCSV, firstHolding, $$, validHoldings } = ports;
    function lessonSteps(design, result, watch) {
      const steps = [];
      let id, title;
      function topic(number, name) { id = number; title = name; }
      function add(kind, text, selector, check, value, hint, example) {
        steps.push({ id, title, kind, text, selector, check, value, hint, example });
      }
      const read = (text, selector, check, example) => add("read", text, selector, check, null, null, example);
      const click = (selector, text, check, hint) => add("click", text, selector, check, null, hint);
      const field = (selector, value, text) => add("field", text, selector, null, value);
      const nav = view => '.navigation [data-action="navigate"][data-view="' + view + '"]';
      const action = name => '[data-action="' + name + '"]';
      const pipelines = () => design().definitions.filter(d => d.kind === "Pipeline");
      const empty = () => ["providers", "providerVersions", "connections", "definitions", "bindings", "stages", "runs"]
        .every(key => design()[key].length === 0) && !rows();
      const setup = name => ".setup-bar " + action(name);
      const mapping = (key, i) => '[data-csv-map="' + key + '"][data-index="' + i + '"]';
      const preview = () => !$(".progress-strip") && rows() === 12;
      const output = () => design().output;
      const savedOnce = () => pipelines().length === 1 && design().version === 1 &&
        design().name === "Daily holdings" && design().bindings.length === 1 &&
        design().bindings[0].providerVersion === 1 && design().stages.length === 2;
      const sample = lessonCSV.split("\n").slice(0, 3).join("\n");
      const json = JSON.stringify(firstHolding, null, 2);

      topic("1.1", "Deliver daily holdings");
      read("Your team needs 12 holdings as JSON. Turn a CSV into a two-stage pipeline and compare its first object with this target. Your own Workbench is on hold. Exit discards only this lesson.", null, empty, json);
      topic("1.2", "Explore an empty workspace");
      click(nav("providers") + ', .scope-empty [data-action="navigate"][data-view="providers"]', "Open Catalogue. A reader describes how to turn source records into columns.", empty);
      click(nav("sources"), "There are no readers yet. Open Connections to see where files can be located.", empty);
      click(nav("pipelines"), "No connections yet. Open Pipelines to check for saved designs.", empty);
      topic("1.3", "How the pieces fit");
      read("No pipelines yet. A connection locates a folder. A reader interprets a file. A binding pairs them and names the input. Your pipeline will pass that input straight to a JSON output.");
      topic("1.4", "Inspect holdings.csv");
      read(watch ? "Watch uses the bundled copy of holdings.csv. The header names five fields. The quotes keep Growth, Europe together." :
        "Get the CSV below or find it in ui-mockup/demo-data. Open it in a text editor. Find the header, the quoted account and quantity 100. Keep the file for step 2.3.", null, null, sample);
      topic("2.1", "Locate the files");
      click(nav("sources"), "Open Connections to describe the folder that normally receives the files.");
      click(action("new-source"), "Choose New connection. Saving settings gives the browser no access to disk.");
      field("#new-source-name", "Position files", "Name the connection Position files so you can recognise it when binding the reader.");
      field("#new-source-format", "CSV", "Choose CSV for the file connector. If already selected, continue with Next.");
      field("#new-source-location", "/demo-data", "Enter /demo-data as the logical base directory. You’ll choose a local sample separately.");
      click(action("confirm-source"), "Save the connection. You’ll use it again when adding the input.",
        () => design().connections.length === 1 && design().connections[0].name === "Position files");
      topic("2.2", "Create a CSV reader");
      click(nav("pipelines"), "Open Pipelines. Start a new design with the guided route.");
      click(action("setup-start"), "Start Guided setup. It links the regular editors and remembers your place.");
      click(action("config-new-provider"), "Choose New reader. One reader can serve several pipelines.");
      field('[data-config-field="format"]', "CSV", "Choose CSV to open the file reader. It starts without sample rows.");
      topic("2.3", "Open holdings.csv");
      add("file", watch ? "Loading the bundled holdings.csv through the CSV reader. No file is opened on your computer." :
        "Click Choose file and select holdings.csv from your computer. Cancel to stay here, or use the labelled sample if you can’t access the file.",
        "#csv-file", () => !!result.source && $("#csv-file-name")?.value === "holdings.csv" && !!$("#csv-source-text")?.value);
      read("Check the loaded CSV text. The first data record starts with a quoted account. The file name will become a binding parameter.", "#csv-source-text");
      field("#csv-provider-name", "Files.Holdings", "Enter Files.Holdings as the catalogue name. Files groups related readers.");
      topic("2.4", "Read five fields");
      read("Keep UTF-8, comma and double quote. Quotes protect the comma inside the account. Without them the first record would split into six fields.", ".csv-format-grid",
        () => $("#csv-encoding").value === "UTF-8" && $("#csv-delimiter").value === "," && $("#csv-quote").value === '"');
      click(action("csv-read"), "Choose Read CSV. Find Growth, Europe in a single cell.");
      topic("2.5", "Exclude the header");
      read("Keep the header on record 1. Start data at 2 and leave the end blank to include record 13. That gives 12 holdings.", ".csv-row-options",
        () => $("#csv-has-header").checked && $("#csv-header-record").value === "1" && $("#csv-first-record").value === "2");
      click(action("csv-map"), "Choose Map columns to define the five fields for JSON.");
      topic("2.6", "Name and type each field");
      ["portfolio", "isin", "units", "price", "currency"].forEach((name, i) => {
        const source = ["Account", "ISIN", "Quantity", "Price", "Currency"][i];
        field(mapping("outputName", i), name, "Map " + source + " to " + name + "." +
          (i === 1 ? " Keep identifiers as text so they retain their formatting." : ""));
        if (i === 2) field(mapping("type", i), "INT32", "Use INT32 for whole units. This makes 100 a number.");
        if (i === 3) field(mapping("type", i), "DOUBLE", "Use DOUBLE for decimal prices. 12.50 becomes the number 12.5.");
      });
      topic("2.7", "Verify the mapping");
      const mapped = 'table[aria-label="Mapped CSV preview"]';
      click(action("csv-preview"), "Preview mapping to check all rows before saving the reader.", () => {
        const records = $$(mapped + " tbody tr");
        return records.length === 12 && Object.values(firstHolding).every((value, i) =>
          records[0].cells[i + 1].textContent === String(value));
      });
      read("Record 2 is now the first holding. Compare the account, 100 units and price 12.5. All 12 records passed.", mapped, null, sample.split("\n")[1]);
      topic("2.8", "Register the reader");
      click(action("csv-save"), "Choose Save provider. This registers the reusable reader in the training catalogue.",
        () => design().providers.length === 1 && design().providers[0].name === "Files.Holdings" && !pipelines().length);
      read("Files.Holdings v1 is available to other designs. You haven’t saved a pipeline yet.", ".next-step");
      topic("2.9", "Use the reader");
      click('.next-step [data-action="bind-provider"]', "Choose Use as first input. You have one open draft. You’ll name it when saving version 1.");
      topic("2.10", "Bind the input");
      field("#config-connection", () => design().connections[0].id, "Choose Position files, the connection you just created.");
      field("#binding-param-0", "holdings.csv", "Check that the file parameter is holdings.csv. It must match the loaded sample.");
      field("#binding-name", "Holdings", "Use Holdings as the logical dataset name in this pipeline.");
      field("#binding-alias", "h", "Use h as the short alias for future SQL queries.");
      click(action("confirm-binding"), "Add the input. This creates the Source and Output stages in a draft.",
        () => $$(".stage-card").length === 2 && design().bindings.length === 1 && !pipelines().length);
      click(setup("setup-pause"), "Try Finish later. The draft and reader stay available while Guided setup pauses.",
        () => /Paused.*Step 4/.test($(".setup-bar")?.textContent));
      click(setup("setup-step"), "Resume setup. You’re back at Choose result with both stages intact.");
      topic("2.11", "Prepare JSON");
      click('.setup-bar [data-step="5"]', "Choose Prepare output. Send the input rows through unchanged.");
      field('[data-config-field="input"]', "Holdings", "Check the prepared input result. Holdings is the direct result of the Source stage.");
      field('[data-config-setting="format"]', "JSON", "Choose JSON to produce an array of objects.");
      field("#binding-param-0", "holdings.json", "Set the destination filename to holdings.json. The local download will carry a preview- prefix.");
      field('[data-config-setting="mode"]', "CREATE_NEW", "Choose Create new. An existing destination would cause an execution to fail instead of overwriting it.");
      click(action("config-save"), "Apply the output to the draft. Check Holdings v1, holdings.json, JSON and CREATE_NEW.",
        () => /Holdings v1.*holdings.json.*JSON.*CREATE_NEW/.test($(".setup-bar")?.textContent) && output().name === "holdings.json");
      topic("2.12", "Preview both stages");
      click(setup("run-pipeline"), "Preview the full pipeline. The mockup prepares the output without writing to a destination.", preview);
      click(() => '.stage-card[data-id="' + design().stages.find(s => s.kind === "Output").id + '"]', "Select the Output stage to inspect what the 12 rows will look like.");
      click(action("review-output"), "Choose Review output to see the serialized JSON.",
        () => validHoldings(JSON.parse($(".config-serialized").textContent)));
      read("Compare this first object with record 2. Both units and price are numbers. No destination has been written.", ".config-serialized", null, json);
      topic("2.13", "Check the preview file");
      add("download", watch ? "Watch captures preview-holdings.json in memory. Follow along offers the actual download." :
        "Click Download prepared JSON to save preview-holdings.json locally. Only this click requests a download.",
        action("config-download"), () => result.file?.name === "preview-holdings.json" && validHoldings(JSON.parse(result.file.text)) &&
          result.file.text === $(".config-serialized").textContent);
      read(watch ? "The captured JSON contains 12 objects. Check the first below and the last with 70 units at 24.25." :
        "Open preview-holdings.json in a text editor. Compare the first of 12 objects below. Check the file here too, or choose Next after inspecting it yourself.", ".config-serialized", null, json);
      click(action("config-back"), "Return to the Workbench. The design is still a draft.");
      topic("2.14", "Save version 1");
      click(setup("save-version"), "Choose Create pipeline v1. This stores the binding, reader version, stages and output settings.");
      field("#save-name", "Daily holdings", "Name the pipeline Daily holdings.");
      click(action("confirm-save"), "Confirm version 1. Saving a configuration doesn’t publish records or include the file contents.", savedOnce);
      topic("2.15", "Reopen and repeat");
      click(nav("pipelines"), "Open Pipelines and find Daily holdings v1.");
      click(action("open-pipeline"), "Open the saved design. This tab still has your sample. In a fresh session you must supply it again.", savedOnce);
      click(action("run-pipeline"), "Run another full preview to verify the same 12 holdings.", () => preview() && savedOnce() && design().runs.length === 2 && design().runs.every(r => r.kind === "Preview" && r.status === "Completed"));
      return steps;
    }

    return { lessonSteps };
  }
});
