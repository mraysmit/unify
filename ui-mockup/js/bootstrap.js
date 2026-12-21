// Classic scripts register factories once. Each page instance owns its results.
const UnifyModules = (() => {
  "use strict";
  const factories = new Map();

  function define(id, dependencies, factory) {
    if (factories.has(id)) throw Error("Duplicate module " + id);
    factories.set(id, { dependencies, factory });
  }

  function create() {
    const instances = new Map(), resolving = new Set();
    return function resolve(id) {
      if (instances.has(id)) return instances.get(id);
      if (resolving.has(id)) throw Error("Dependency cycle at " + id);
      const entry = factories.get(id);
      if (!entry) throw Error("Missing module " + id);
      resolving.add(id);
      try {
        const instance = entry.factory(...entry.dependencies.map(resolve));
        instances.set(id, instance);
        return instance;
      } finally {
        resolving.delete(id);
      }
    };
  }

  return { define, create };
})();

(function () {
  "use strict";

  // Register the page entry point first. The remaining offline scripts supply its factories.
  if (typeof document !== "undefined") {
    const page = document.currentScript.dataset.page;
    document.addEventListener("DOMContentLoaded", () => startPage(page), { once: true });
  }

  function startPage(page) {
    const resolve = UnifyModules.create();
    const runtime = resolve("runtime");
    const { engine, bundle } = runtime;
    const application = resolve("application");
    const views = resolve("presentation");
    const browser = resolve("browser");
    const escape = resolve("html");
    const render = views.createRenderer(escape);
    Object.defineProperty(engine, "DOMParser", { value: window.DOMParser });
    engine.UnifyCore.escapeHtml = escape;
    Object.assign(globalThis, engine);
    window.UnifyBundle = bundle;
    window.UnifyVisualizer = { render: input => render(application.inspectBundle(input)) };

    if (page === "viewer") {
      startViewer(browser.createFiles(window), render, application);
      return;
    }
    if (page !== "workbench") throw Error("Unknown page " + page);

    // Public compatibility surface for offline embedding and the regression harness.
    const pipeline = runtime.createPipeline();
    Object.assign(window, engine);
    const data = resolve("data");
    window.UnifyData = data;
    window.UnifyPipeline = pipeline;
    window.UnifyApp = createPage(data, engine, pipeline, application, views, escape, render, browser.createFiles, createPorts());
    if (/[?&]tests(?:[=&]|$)/.test(location.search)) {
      const script = document.createElement("script");
      script.src = "js/tests.js";
      document.body.appendChild(script);
    } else window.UnifyApp.page = window.UnifyApp.boot();
    window.UnifyDemo = createDemo(data, window.UnifyApp, escape, application, browser, views.createLesson);
  }

  function startViewer(files, render, { createViewer, inspectBundle }) {
    const file = document.getElementById("uv-file");
    const content = document.getElementById("uv-content");
    const status = document.getElementById("uv-status");
    const initialStatus = status.textContent;
    const viewer = createViewer(inspectBundle, state => {
      if (state.inspection) content.innerHTML = render(state.inspection);
      else content.replaceChildren();
      status.textContent = state.empty ? initialStatus :
        state.error || state.name + (state.loading ? " · Reading…" : " · Read only");
    });

    function onSelection() {
      const selected = files.select("viewer", file.files[0]);
      if (selected) viewer.select(selected.name, () => files.text(selected));
      else viewer.clear();
    }
    file.addEventListener("change", onSelection);
    window.addEventListener("pagehide", event => {
      if (event.persisted) return;
      file.removeEventListener("change", onSelection);
      viewer.dispose();
      files.dispose();
    });
  }

  function createPorts() {
    let counter = 0;
    function browserStorage() {
      try { return window.localStorage; }
      catch (_) { return null; }
    }
    return function ports(options) {
      const now = options.now || Date.now;
      return {
        storage: options.storage || browserStorage(),
        now,
        elapsed: options.elapsed || (() => performance.now()),
        uniqueId: options.uniqueId || (prefix => prefix + now().toString(36) + "-" + (++counter).toString(36)),
        structureId: options.structureId || (kind =>
          kind + "-" + (globalThis.crypto?.randomUUID?.() || now().toString(36) + "-" + ++counter)),
        schedule: options.schedule || ((fn, delay) => setTimeout(fn, delay)),
        cancel: options.cancel || (id => clearTimeout(id)),
      };
    };
  }

  function createPage(D, runtime, pipeline, application, views, E, renderInspection, createFiles, ports) {
    const controls = views.createControls(E);
    const {
      createForms: createViewForms, createResults: createViewResults, createCatalogue: createViewCatalogue,
      createShell: createViewShell, createDialogs: createViewDialogs, createLayout,
    } = views;
    const {
      commands: policy, session, inspectBundle, createCatalogue, createHierarchy, createWorkspaces,
      createEvaluation, createDrafts, createJobs, createPreviews, createActions, createSamples,
      createDiagnostics, createEditors, createPublication, createBundles,
    } = application;
    const { editorRecord, emptyDesign, emptySession, assertOwner, bindingRecord, scopedResourceKeys } = session;
    const { help: HELP, icon, helpTip, button, tiny, badge } = controls;
    function start(options = {}) {
      const { storage, now, elapsed, uniqueId, structureId, schedule, cancel } = ports(options);
      const files = createFiles(window, schedule, options.onDownload);
      const { download } = files;
      const persistence = session.createStorage(storage, message => toast(message, "warning"));
      const operations = session.createOperations();
      const listeners = new AbortController();
      let suspended = false;
      const listen = (target, type, handler, capture = false) =>
        target.addEventListener(type, (event) => {
          if (!suspended) handler.call(target, event);
        }, {
          capture,
          signal: listeners.signal,
        });
      let stopped = false;
      const { ROLES, ROLE_PERMISSIONS, PERMISSION_LABELS } = policy;
      const allowed = permission => policy.granted(state.session?.role, permission);
      const commands = policy.createCommands(commandFacts, (...args) => performAction(...args));

      function commandFacts(action) {
        const editor = state.configEditor;
        const owner = (state.view === "csv" ? state.csvEditor : editor)?.ownerScope;
        const org = scopeModel.activeOrganisationId;
        const review = policy.requiresReview(action) && state.modal;
        return {
          role: state.session?.role, editor,
          running: !!state.running,
          pending: state.view === "workspace" && editor?.inline && editor.dirty,
          selectedStage: state.selectedStage,
          ownerValid: activeNamespace()?.organisationId === org && activeDesignWorkspace()?.organisationId === org &&
            (!owner || (owner.organisationId === org && owner.namespaceId === scopeModel.activeNamespaceId)),
          currentSample: action === "export-csv" && currentSample(),
          canExecute: action === "execute-pipeline" && canExecute(),
          review, owner: review && ownerKey(), revision: review && reviewRevision(),
        };
      }
      function reportDecision(decision) {
        if (!decision.ok) toast(decision.reason, decision.code === "busy" ? "info" : "warning");
        return decision.ok;
      }
      function dispatch(action, args = {}) {
        const decision = commands.dispatch(action, args);
        if (reportDecision(decision)) persist();
      }
      function signedInDefault() {
        return { principal: "demo.user", name: "Demo User", role: "Administrator" };
      }
      const { defaultOperationSettings, runtimeSampleKey, compatibleConnection, defaultJoinProjection,
        UnifyCore: C, UnifyCsv: CS, UnifyConfig: CF, UnifyRow: ROW, createEvaluator } = runtime;
      const ENGINES = ["Automatic", "SQLite", "DuckDB"];
      const app = document.getElementById("app"),
        overlays = document.getElementById("overlay-root"),
        feedback = document.getElementById("toast-root");
      // The engine request is an execution setting saved with the pipeline
      // (FR012), not a session preference.
      // The data browser's width is a session preference. null keeps the
      // layout's standard width for the screen size.
      const BROWSER_MIN = 200,
        BROWSER_MAX = 640,
        BROWSER_STANDARD = 226,
        BROWSER_WIDE = 420;
      function clampBrowserWidth(value) {
        const width = Math.round(Number(value));
        return Number.isFinite(width) && width > 0
          ? Math.min(BROWSER_MAX, Math.max(BROWSER_MIN, width))
          : null;
      }
      const sessionStateKeys = [
        "minimumUnits",
        "selectedStage",
        "editorMode",
        "resultTab",
        "explorerTab",
        "providerSearch",
        "providerFilter",
        "librarySearch",
        "libraryFilter",
        "sourceSearch",
        "sourceFilter",
        "catalogueMode",
        "catalogueConnector",
        "catalogueCollapsed",
        "cataloguePages",
        "browserCollapsed",
        "browserWidth",
        "connectionMode",
      ];
      const pausedEditors = new WeakMap();
      let saved = persistence.load();
      // undefined: never stored (signed in by default); null: signed out.
      const savedSession = options.training ? { ...signedInDefault(), name: "Learner", role: "Publisher" } :
        saved && typeof saved === "object" && "session" in saved ? saved.session : undefined;
      const contexts = session.createContexts(saved, D.structureDefaults, defaultOperationSettings);
      const { model: scopeModel, current: sessionRecord, resources: namespaceResources, emptyNamespaceData } = contexts;
      if (options.training) {
        const { activeNamespaceId: namespace, activeWorkspaceId: workspace } = scopeModel;
        scopeModel.namespaces.find(n => n.id === namespace).name = "Training";
        scopeModel.workspaces.find(w => w.id === workspace).name = "First pipeline";
        scopeModel.namespaceData[namespace] = emptyNamespaceData();
        scopeModel.sessions[workspace].contexts[namespace] = emptySession();
      }
      saved = contexts.document();
      const state = {
        view: saved._view,
        hierarchyPage: "organisations",
        hierarchyEditor: null,
        hierarchyDelete: null,
        hierarchyError: "",
        catalogueMode: saved?._preferences?.catalogueMode || "cards",
        catalogueConnector: saved?._preferences?.catalogueConnector || "All",
        catalogueCollapsed: saved?._preferences?.catalogueCollapsed || {},
        catalogueSearchCollapsed: {},
        cataloguePages: saved?._preferences?.cataloguePages || {},
        browserCollapsed: saved?._preferences?.browserCollapsed || {},
        browserSearchCollapsed: {},
        connectionMode: saved?._preferences?.connectionMode || "cards",
        browserWidth: clampBrowserWidth(saved?._preferences?.browserWidth),
        configEditor: null,
        providerSamples: {},
        operationSettings:
          saved?.operationSettings || defaultOperationSettings(),
        pipelineSettings: saved?._pipelineSettings,
        finalResult: saved?.finalResult || null,
        csvEditor: null,
        csvSamples: {},
        explorerTab: "providers",
        providerSearch: saved?._preferences?.providerSearch ?? "",
        providerFilter: saved?._preferences?.providerFilter ?? "All",
        sourceSearch: saved?._preferences?.sourceSearch ?? "",
        librarySearch: saved?._preferences?.librarySearch ?? "",
        libraryFilter: saved?._preferences?.libraryFilter ?? "All",
        sourceFilter: saved?._preferences?.sourceFilter ?? "",
        selectedStage: saved?._preferences?.selectedStage ?? "query",
        editorMode: "sql",
        resultTab: "results",
        resultSort: null,
        name: saved?.name || "Daily holdings enrichment",
        version: saved?.version ?? 3,
        pipelineId:
          saved?.pipelineId ??
          (saved?.stages?.length === 0 ? null : "daily-holdings"),
        engine: ENGINES.includes(saved?.engine)
          ? saved.engine
          : ENGINES.includes(saved?._preferences?.engine)
            ? saved._preferences.engine
            : "DuckDB",
        get sql() { return this.stages.find(stage => stage.id === "query")?.sql ?? ""; },
        set sql(value) { restoreSQL(value); },
        minimumUnits: Number.isInteger(saved?.minimumUnits)
          ? saved.minimumUnits
          : 0,
        stages: Array.isArray(saved?.stages)
          ? saved.stages
          : C.clone(D.stages),
        providers: C.clone(saved?.providers || D.providers),
        providerVersions: C.clone(saved?.providerVersions || []),
        connections: C.clone(
          saved?.connections || [
            ...D.connections,
            ...(saved?.sourceDefinitions || []).map((s) => ({
              id: s.id,
              name: s.display || s.name,
              connector: s.format,
              location: s.location,
              credentialRef: "",
              description: s.description,
            })),
          ],
        ),
        sources: [],
        definitions: saved?.definitions || C.clone(D.definitions),
        runs: saved?.runs || C.clone(D.seedRuns),
        snapshots: saved?.snapshots || [],
        expanded: { holdings: true, instruments: false, fx: false },
        dirty: !!saved?._dirty,
        checked: false,
        result: null,
        resultLabel: "",
        preview: null,
        revision: 0,
        running: null,
        modal: null,
        output: saved?.output || {
          format: "CSV",
          name: "holdings-enriched.csv",
          mode: "CREATE_NEW",
          nullToken: "\\N",
        },
        lastSaved: saved?.lastSaved || null,
        session:
          savedSession === undefined
            ? signedInDefault()
            : savedSession && ROLES.includes(savedSession.role)
              ? savedSession
              : null,
      };
      function restoreSQL(value) {
        const query = state.stages.find(stage => stage.id === "query");
        if (query && typeof value === "string") query.sql = value;
      }
      restoreSQL(saved?.sql ?? D.sql);
      const queryInputNames = (sql) => pipeline.inputs({kind:"SQL query",sql}, [], "editing");
      const {
        groups: catalogueGroups, hydrateBinding, providerAt, definitionAt, definitionUseCount,
      } = createCatalogue(state, D);
      const {
        configurationContext, seedStageConfigurations, configuredStage, bindingTable, sourcePreviewBudget,
        resolveConfiguredData, prepareConfiguredOutput,
      } =
        createEvaluation({
        state, data: D, createCatalogue, createEvaluator, now, Parser: window.DOMParser,
      });
      state.sources = C.clone(saved?.bindings || D.initialBindings).map(
        hydrateBinding,
      );
      seedStageConfigurations();
      const designSnapshot = () =>
        C.clone({
          organisationId: scopeModel.activeOrganisationId,
          namespaceId: scopeModel.activeNamespaceId,
          name: state.name,
          version: state.version,
          pipelineId: state.pipelineId,
          sql: state.sql,
          stages: state.stages,
          output: state.output,
          finalResult: state.finalResult,
          engine: state.engine,
          bindings: state.sources.map(bindingRecord),
          operationSettings: state.pipelineSettings,
        });
      function refreshBadge() {
        const shown = document.querySelector(".page-heading [data-status-badge]");
        if (shown) shown.outerHTML = statusBadge();
      }
      function refreshInputs(stage) {
        const summary = app.querySelector("[data-stage-inputs]");
        if (summary && stage === selected())
          summary.textContent = reads(stage).join(" + ") || "Unresolved SQL";
      }
      function rememberScroll() {
        const top = window.scrollY;
        return () => window.scrollTo({ top, behavior: "auto" });
      }
      function focusInlineError() { document.querySelector(".inline-config .config-error")?.focus(); }
      const {
        activeOrganisation, activeNamespace, activeDesignWorkspace, restoreEditor, captureScopedState,
        initialiseScopedState, initialDesignForNamespace, restoreContext, switchScope,
        assertNamespaceSnapshot, persist,
      } = createWorkspaces({
        scopeModel, hydrateBinding, state, contexts, get savedRevision() { return savedRevision; },
        set savedRevision(value) { savedRevision = value; }, designSnapshot, sessionStateKeys, C,
        scopedResourceKeys, saved, emptyDesign, sessionRecord, namespaceResources, operations,
        emptyNamespaceData, restoreSQL, ENGINES, seedStageConfigurations, configurationContext,
        capConfiguredResult: (...args) => capConfiguredResult(...args), configuredStage,
        stampPreview: (...args) => stampPreview(...args), CF, closeModal, render, assertOwner, persistence,
      });
      const { namespaceCounts, workspacePending, deletionIssue, structureAction } = createHierarchy({
        state, scopeModel, namespaceResources, structureId, emptyNamespaceData, switchScope, persist,
        render, toast, initialDesignForNamespace, emptySession, C, restoreContext, captureScopedState,
        sessionRecord,
      });

      const {
        markDirty, stageSQL, setStageSQL, sqlQueryStage, applyResultRename, reads, relink, directStages,
        guideStep, setupAction, replaceSQL, applyReplacement, continuePipeline, applyInlineEditor,
        pipelineChanges, insertSQL,
      } = createDrafts({
        fieldId: field => fieldId(field), inputs: pipeline.inputs, state,
        invalidatePreview: (...args) => invalidatePreview(...args), persist, refreshBadge,
        get selected() { return selected; }, refreshInputs, toast, CF, queryInputNames,
        seedStageConfigurations, sessionRecord, emptyDesign, uniqueId,
        get savedRevision() { return savedRevision; }, set savedRevision(value) { savedRevision = value; },
        designSnapshot, navigate, editorRecord, openModal, get pausedEditors() { return pausedEditors; },
        restoreEditor, openConfiguration: (...args) => openConfiguration(...args), C,
        get undoEdit() { return undoEdit; }, set undoEdit(value) { undoEdit = value; }, D,
        updateConfiguration: (...args) => updateConfiguration(...args), render,
        pipelineSnapshot: (...args) => pipelineSnapshot(...args), restoreSQL, ENGINES, hydrateBinding,
        loadDefinitionConfiguration: (...args) => loadDefinitionConfiguration(...args), rememberScroll,
        saveConfiguration: (...args) => saveConfiguration(...args), focusInlineError,
      });
      function updatePreviewLabels() {
        for (const el of document.querySelectorAll("[data-preview-state]"))
          el.textContent = previewStatus();
        for (const el of document.querySelectorAll('[data-action="export-csv"],[data-action="execute-pipeline"]'))
          el.disabled = !commands.check(el.dataset.action).ok;
        const panel = document.querySelector(".setup-bar");
        if (panel?.querySelector('[data-action="save-version"]')) {
          panel.outerHTML = setupPanel();
          applyPermissions(document.querySelector('.setup-bar'));
        }
      }
      const {
        jobTimers, replayTargets, engineSelection, savedPipelineDesign, executionTarget,
        checkExecutionTarget, submitExecution, addRun, recoverJobs,
      } = createJobs({
        state, scopeModel, hydrateBinding, schedule, get stopped() { return stopped; }, persist, render,
        drawModal, get savedRevision() { return savedRevision; },
        set savedRevision(value) { savedRevision = value; }, C,
        pipelineSnapshot: (...args) => pipelineSnapshot(...args),
        canExecute: (...args) => canExecute(...args), designSnapshot, seedStageConfigurations, providerAt,
        compatibleConnection, CF, reads, elapsed, jobTiming: options.jobTiming, uniqueId, now,
      });
      const {
        stampPreview, currentSample, canExecute, previewStatus, invalidatePreview, capConfiguredResult,
        failedPreview, beginRun, cancelRun, resultRows,
      } = createPreviews({
        state, now, scopeModel, updatePreviewLabels, CF, toast, get selected() { return selected; },
        elapsed, configurationContext, render, get stopped() { return stopped; }, configuredStage,
        resolveConfiguredData, addRun, get runTimer() { return runTimer; },
        set runTimer(value) { runTimer = value; }, schedule, cancel, C,
      });
      function focusInvalid() {
        const body = document.querySelector(".inline-config");
          (body.querySelector("tr:has(.field-sample.invalid) [data-key='value']:enabled") || body.querySelector('[aria-invalid="true"]') || body.querySelector("input,select,textarea"))?.focus();
      }
      function redrawBrowser() {
        redraw(
            (state.modal?.type === "catalog" ? overlays : app).querySelector("[data-browser-items]"),
            explorerItems(),
          );
      }
      function focusStage() {
        app.querySelector(".stage-card.active")?.focus({ preventScroll: true });
      }
      function focusEditorMode() {
        app.querySelector('[data-action="editor-mode"][aria-pressed="true"]')?.focus({ preventScroll: true });
      }
      function focusIssue() {
        const field = app.querySelector("#sql-editor, .inline-config :is(input,select,textarea):enabled") ||
            app.querySelector(".stage-card.active");
          field?.focus();
          field?.scrollIntoView({ block: "center" });
      }
      function focusIssuesTab() {
        const tab = document.querySelector('[data-action="result-tab"][data-tab="issues"]');
          tab?.focus();
          tab?.scrollIntoView({ block: "center" });
      }
      function chooseBundle() {
        document.getElementById("bundle-file")?.click();
      }
      function collectRenames(renames) {
        for (const input of document.querySelectorAll("[data-bundle-rename]")) {
            const value = input.value.trim();
            if (value) renames[input.dataset.bundleRename] = value;
          }
      }
      function saveValues() {
        return { name: document.getElementById("save-name").value.trim(), note: document.getElementById("save-note").value.trim() };
      }
      const { performAction } = createActions({
        sessionRecord, state, reportDecision, get commands() { return commands; }, closeModal, persist,
        render, dispatch, openModal, applyReplacement, get undoEdit() { return undoEdit; },
        set undoEdit(value) { undoEdit = value; }, get selected() { return selected; }, applyInlineEditor,
        reviewNullable: (...args) => reviewNullable(...args), focusInvalid, setupAction, structureAction,
        configurationAction: (...args) => configurationAction(...args), navigate, drawModal, redrawBrowser,
        focusStage, focusEditorMode, renderResultsOnly: refreshResults, focusIssue, focusIssuesTab,
        beginRun, cancelRun, sqlQueryStage, D, replaceSQL, queryInputNames, C, setStageSQL, stageSQL, toast,
        configurationContext, configuredStage, failedPreview, uniqueId, relink, markDirty, reads,
        get savedRevision() { return savedRevision; }, set savedRevision(value) { savedRevision = value; },
        modalError, saveValues, invalidatePreview, now, designSnapshot, currentSample,
        openConfiguration: (...args) => openConfiguration(...args), continuePipeline, checkExecutionTarget,
        executionTarget, submitExecution, get replayTargets() { return replayTargets; }, download,
        resultRows, savedPipelineDesign, seedStageConfigurations,
        exportBundle: (...args) => exportBundle(...args), inspectBundle, pipeline, chooseBundle,
        collectRenames, bundleClashes: (...args) => bundleClashes(...args),
        importBundle: (...args) => importBundle(...args), csvAction: (...args) => csvAction(...args),
        guideStep, capConfiguredResult, bindingTable, priorResults: (...args) => priorResults(...args),
        get BROWSER_WIDE() { return BROWSER_WIDE; },
      });
      function invalidateCsvControls() {
        document
          .querySelectorAll(
            '[data-action="csv-save"],[data-action="csv-export"]',
          )
          .forEach((button) => (button.disabled = true));
        const stateLabel = document.getElementById("csv-preview-state");
        if (stateLabel)
          stateLabel.textContent =
            "Settings changed. Preview the mapping again.";
      }
      const {
        openCsvWorkspace, csvFieldEvent, csvLoadFile, csvAction, loadConfigurationSample,
        legacyExposureMapping, sampleBinding, openSampleWorkspace, runSamplePreview, useReloadedSample,
        fileOperation,
      } = createSamples({
        D, state, C, closeModal, scopeModel, render, CS, invalidateCsvControls, operations, options, files,
        guideStep, providerAt, navigate, download, assertNamespaceSnapshot, uniqueId, persist,
        sessionRecord, toast, get editorRevision() { return editorRevision; },
        set editorRevision(value) { editorRevision = value; }, CF, hydrateBinding, runtimeSampleKey,
        configurationContext, capConfiguredResult, bindingTable, invalidatePreview, ownerKey,
        get stopped() { return stopped; }, get suspended() { return suspended; }, reportDecision,
        get commands() { return commands; },
      });
      const {
        configSafeInput, configSourceColumns, gridOptions, reviewNullable, editorDiagnostics, fieldId,
      } = createDiagnostics({
        editorInput: (...args) => editorInput(...args), state, C, ROW, CF,
        normalizedFields: (...args) => normalizedFields(...args), toast, openModal, configurationContext,
      });
      function focusSection(section) {
        app.querySelector(`[data-action="config-section"][data-section="${section}"]`)?.focus({ preventScroll: true });
      }
      function focusMoved(args, j) {
        const moved = app.querySelectorAll(`tr:not([hidden]) [data-action="config-move-row"][data-list="${args.list}"][data-index="${j}"]:enabled`);
            const sameDirection = [...moved].find(control => control.dataset.direction === args.direction);
            (sameDirection || moved[0] || app.querySelector('[data-grid="filter"]'))?.focus();
      }
      function joinHelpOpen() { return !!document.querySelector(".sample-help[open]"); }
      const {
        inlineEditor, editorDataChoices, editorInput, openConfiguration, normalizedFields,
        ensureConfigurationFields, validateConnectionSettings, temporaryBinding, configurationRunPreview,
        loadDefinitionConfiguration, configurationAction, configurationChanged, updateConfiguration,
        stageParameters, minimumParameter, resultSchemaReference, pipelineSnapshot,
      } = createEditors({
        state, C, configurationContext, resolveConfiguredData, scopeModel, closeModal, render,
        openCsvWorkspace, D, definitionAt, CF, legacyExposureMapping, queryInputNames, hydrateBinding,
        ENGINES, seedStageConfigurations, directStages, stageSQL, defaultOperationSettings,
        compatibleConnection, defaultJoinProjection, uniqueId, assertNamespaceSnapshot, runSamplePreview,
        sourcePreviewBudget, prepareConfiguredOutput, bindingTable, configuredStage, openSampleWorkspace,
        providerAt, guideStep, openModal, get savedRevision() { return savedRevision; },
        set savedRevision(value) { savedRevision = value; }, emptyDesign, sessionRecord, persist,
        continuePipeline, toast, saveConfiguration: (...args) => saveConfiguration(...args),
        applyInlineEditor, invalidatePreview, navigate, focusSection, operations, configSourceColumns,
        configSafeInput, focusMoved, download, get editorRevision() { return editorRevision; },
        set editorRevision(value) { editorRevision = value; }, joinHelpOpen,
        get undoEdit() { return undoEdit; }, set undoEdit(value) { undoEdit = value; }, applyResultRename,
        refreshGrid, refreshInlineApply: (...args) => refreshInlineApply(...args), designSnapshot,
      });
      function canSave() { return commands.check("config-save").ok; }
      const { saveConfiguration } = createPublication({
        state, canSave, assertNamespaceSnapshot, configurationRunPreview, render, persist, navigate, toast,
        uniqueId, C, now, useReloadedSample, validateConnectionSettings, invalidatePreview,
        ensureConfigurationFields, temporaryBinding, sessionRecord, directStages, guideStep, markDirty,
        normalizedFields, hydrateBinding, ENGINES, designSnapshot,
        get savedRevision() { return savedRevision; }, set savedRevision(value) { savedRevision = value; },
        openModal, get undoEdit() { return undoEdit; }, set undoEdit(value) { undoEdit = value; },
        resultSchemaReference, applyResultRename, setStageSQL, bindingRecord,
      });
      const { exportBundle, bundleClashes, importBundle, readBundleFile } = createBundles({
        designSnapshot, C, state, pipeline, providerAt, definitionAt, activeNamespace,
        seedStageConfigurations, ownerKey, get commands() { return commands; }, uniqueId, scopeModel,
        persist, files, fileOperation, toast, openModal, render,
      });
      const {
        csvWorkspace, configSchemaSelect, configParameterGrid, configurationTable, configurationSettings,
        configurationFields, configurationWorkspace, sampleReloadButton,
      } = createViewForms({
        state, E, metadata: ROW, button, options, icon, heading: (...args) => heading(...args),
        editorDataChoices, compatibleConnection, types: CF.types, tiny, get prepared() { return prepared; },
        get displayedInputs() { return displayedInputs; }, activeNamespace, activeDesignWorkspace,
        sampleBinding,
      });
      const {
        results, schemaView, runVersion, runError, stageProgress, runsPage, runKind, runBadge, outputReview,
      } = createViewResults({
        state, button, currentSample, E, icon, previewStatus, resultRows: () => prepared.rows, badge,
        metadata: ROW, heading: (...args) => heading(...args), get date() { return date; }, tiny,
        engineSelection,
      });
      const {
        catalog, definitionCards, definitionContent, priorResults, explorer, explorerItems, sourcesPage,
        sourceCards, catalogueModal, commandItems, pipelinesPage, hierarchyPage, providerList,
        providersPage,
      } = createViewCatalogue({
        heading: (...args) => heading(...args), button, state, icon, E, badge, definitionUseCount,
        pipelineSnapshot, catalogueGroups, scopeModel, helpTip, tiny,
        get BROWSER_WIDE() { return BROWSER_WIDE; }, get BROWSER_MIN() { return BROWSER_MIN; },
        get BROWSER_MAX() { return BROWSER_MAX; }, get BROWSER_STANDARD() { return BROWSER_STANDARD; },
        providerAt, schemaView, sampleReloadButton, get selected() { return selected; },
        activeDesignWorkspace, activeNamespace, setupEntry: (...args) => setupEntry(...args),
        get PIPELINE_ORIGINS() { return PIPELINE_ORIGINS; }, savedPipelineDesign,
        get date() { return date; }, workspacePending, activeOrganisation, namespaceCounts, deletionIssue,
        managementNav: (...args) => managementNav(...args), sessionRecord,
      });
      const {
        nav, header, signInPage, heading, workspace, saveComparison, inlineApplyBar, inspectorFields,
        statusBadge, setupEntry, setupPanel, managementNav,
      } = createViewShell({
        E, activeDesignWorkspace, state, icon, activeNamespace, activeOrganisation, helpTip, ROLES, button,
        allowed, ROLE_PERMISSIONS, PERMISSION_LABELS, canExecute, explorer, results, persistence,
        get date() { return date; }, get savedRevision() { return savedRevision; },
        set savedRevision(value) { savedRevision = value; }, pipelineChanges, pipelineSnapshot,
        get selected() { return selected; }, get displayedInputs() { return displayedInputs; },
        get displayedConsumers() { return displayedConsumers; }, get prepared() { return prepared; },
        stageSQL, previewStatus, tiny, configurationSettings, configParameterGrid, configSchemaSelect,
        configurationFields, badge, minimumParameter, stageParameters, sessionRecord, currentSample,
        scopeModel,
      });
      const { renderDialog } = createViewDialogs({
        configurationTable, state, catalogueModal, renderInspection, button, activeOrganisation,
        activeNamespace, E, outputReview, saveComparison, icon, get selected() { return selected; },
        inspectorFields, definitionAt, badge, definitionUseCount, definitionContent,
        get date() { return date; }, runKind, runBadge, runVersion, runError, stageProgress,
        get replayTargets() { return replayTargets; }, resultRows: () => prepared.rows, metadata: ROW,
        get displayedConsumers() { return displayedConsumers; },
        get displayedInputs() { return displayedInputs; }, overlays, commandItems,
        applyPermissions: (...args) => applyPermissions(...args), document, tiny,
      });
      const {
        drawGrid, renderPage, highlight, refreshInlineApply, renderResultsOnly, applyPermissions, redraw,
      } = createLayout({
        app, closeHelp, state, signInPage, nav, header, hierarchyPage, configurationWorkspace, csvWorkspace,
        workspace, providersPage, catalog, sourcesPage, runsPage, pipelinesPage, setupPanel,
        get prepared() { return prepared; }, get undoEdit() { return undoEdit; },
        set undoEdit(value) { undoEdit = value; }, get selected() { return selected; }, button, document, E,
        inlineApplyBar, results, overlays, policy, get commands() { return commands; }, fieldAction,
      });
      let savedRevision = C.clone(saved?._savedRevision || designSnapshot());
      try {
        const context = configurationContext();
        const initialIndex = Math.max(
          0,
          state.stages.findIndex((stage) => stage.kind === "SQL query"),
        );
        state.result = capConfiguredResult(
          configuredStage(initialIndex, context),
          context,
        );
        stampPreview("Opening sample", state.stages[initialIndex].output);
      } catch (error) {
        state.result = CF.failure(error.message);
      }
      let modalReturnFocus = null,
        toastTimer = null,
        runTimer = null;
      const selected = () =>
        state.stages.find((s) => s.id === state.selectedStage) ||
        state.stages[0];
      initialiseScopedState();
      const date = (value) =>
        new Intl.DateTimeFormat("en-GB", {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Asia/Shanghai",
        }).format(new Date(value));
      let prepared = {};
      function refreshResults() {
        prepared.rows = state.result?.rows ? resultRows() : [];
        renderResultsOnly();
      }
      function prepareDependencies() {
        prepared.rows = state.result?.rows ? resultRows() : [];
        const inputs = new Map();
        for (const stage of state.stages) inputs.set(stage, reads(stage));
        if (state.configEditor?.kind === "pipeline") {
          const { stages = [], bindings } = state.configEditor;
          for (const stage of stages) inputs.set(stage, reads(stage, bindings));
        }
        prepared.inputs = inputs;
      }
      const displayedInputs = stage => prepared.inputs.get(stage) || [];
      const displayedConsumers = stage => state.stages.filter(other =>
        other !== stage && displayedInputs(other).includes(stage.output));
      function render() {
        if (stopped || suspended) return;
        const inline = state.session && state.view === "workspace" && selected() ? inlineEditor(selected()) : null;
        const editor = state.view === "configuration" ? state.configEditor : inline;
        prepared = { inline, ...editorDiagnostics(editor) };
        prepareDependencies();
        renderPage();
      }
      function refreshGrid() {
        prepared = { ...prepared, ...editorDiagnostics(state.configEditor) };
        drawGrid(prepared.grid);
      }
      let editorRevision = 0;
      function ownerKey() {
        return JSON.stringify([state.session?.principal, scopeModel.activeOrganisationId,
          scopeModel.activeNamespaceId, scopeModel.activeWorkspaceId]);
      }
      function reviewRevision() {
        return JSON.stringify([state.pipelineId, state.revision, state.selectedStage, editorRevision]);
      }
      function openModal(type, data = {}) {
        // A notification from the previous action can cover the dialog footer.
        feedback.querySelector(".toast")?.classList.add("prior-toast");
        modalReturnFocus = document.activeElement;
        if (type === "stage-result") {
          const stage = priorResults().find(item => item.id === data.id);
          if (!stage) return;
          try {
            data.contract = configuredStage(state.stages.indexOf(stage), configurationContext());
          } catch (error) {
            data.contract = CF.failure(error.message);
          }
        }
        state.modal = { type, ...data, reviewId: uniqueId("review-"), owner: ownerKey(), expected: reviewRevision() };
        drawModal();
      }
      function closeModal() {
        const refresh = ["stage-settings", "catalog"].includes(
          state.modal?.type,
        );
        state.modal = null;
        overlays.innerHTML = "";
        document.body.style.overflow = "";
        if (refresh) render();
        if (modalReturnFocus?.isConnected) modalReturnFocus.focus();
      }
      // Called only while a dialog is open.
      function drawModal() {
        const m = state.modal;
        if (m?.type === "definition" && !definitionAt(m.id, m.version) ||
            m?.type === "run" && !state.runs.some(r => r.id === m.id)) return closeModal();
        if (m) {
          prepareDependencies();
          renderDialog();
        }
      }
      function toast(message, glyph = "circleCheck") {
        cancel(toastTimer);
        feedback.innerHTML =
          `<div class='toast'>${icon(glyph)}<span>${E(message)}</span></div>`;
        toastTimer = schedule(() => {
          feedback.replaceChildren();
        }, 4300);
      }
      function modalError(message) {
        // Used by dialogs with an error line.
        document.getElementById("modal-error").textContent = message;
      }
      function navigate(view) {
        if (state.view !== view) operations.cancelAll();
        closeModal();
        state.view = view;
        persist();
        render();
        window.scrollTo({ top: 0, behavior: "auto" });
      }
      let undoEdit = null;
      // The context menu closes on an outside click, Escape, or any
      // render (a completed switch re-renders the page).
      function setContextMenu(open) {
        // Both are in the header whenever the menu can be opened or closed.
        const menu = document.getElementById("context-menu"),
          toggle = document.querySelector(".context-switch");
        menu.hidden = !open;
        toggle.setAttribute("aria-expanded", String(open));
        if (open) menu.querySelector("select:not(:disabled)")?.focus();
      }
      // Help popover: one at a time, anchored to its info icon. It closes
      // on its close button, Escape, an outside click or a re-render.
      let helpAnchor = null;
      function closeHelp(returnFocus) {
        const popover = document.getElementById("help-popover");
        if (!popover) return;
        popover.remove();
        if (helpAnchor?.isConnected) {
          helpAnchor.setAttribute("aria-expanded", "false");
          if (returnFocus) helpAnchor.focus();
        }
        helpAnchor = null;
      }
      function showHelp(tip) {
        const reopen = helpAnchor === tip;
        closeHelp();
        const entry = HELP[tip.dataset.help];
        if (!entry || reopen) return;
        const popover = document.createElement("div");
        popover.id = "help-popover";
        popover.className = "help-popover";
        popover.setAttribute("role", "dialog");
        popover.setAttribute("aria-labelledby", "help-title");
        popover.innerHTML = `<div class='help-head'><strong id='help-title'>${E(entry.title)}</strong><button type='button' class='icon-btn' data-action='close-help' aria-label='Close help'>${icon("close")}</button></div><p>${E(entry.text)}</p>${entry.steps ? `<ol>${entry.steps.map((step) => `<li>${E(step)}</li>`).join("")}</ol>` : ""}${entry.note ? `<p class='help-note'>${icon("info")}<span>${E(entry.note)}</span></p>` : ""}`;
        document.body.appendChild(popover);
        helpAnchor = tip;
        tip.setAttribute("aria-expanded", "true");
        const anchor = tip.getBoundingClientRect(),
          width = popover.offsetWidth,
          height = popover.offsetHeight;
        let top = anchor.bottom + 8;
        if (top + height > window.innerHeight - 8 && anchor.top - height - 8 > 8)
          top = anchor.top - height - 8;
        popover.style.left =
          Math.max(8, Math.min(anchor.left - 12, window.innerWidth - width - 8)) + "px";
        popover.style.top = Math.max(8, top) + "px";
        popover.querySelector("[data-action='close-help']").focus();
      }
      listen(document, "click", (event) => {
        if (
          document.getElementById("help-popover") &&
          !event.target.closest("#help-popover, .help-tip")
        )
          closeHelp();
        const menu = document.getElementById("context-menu");
        if (
          menu &&
          !menu.hidden &&
          !event.target.closest("#context-menu, .context-switch, #help-popover")
        )
          setContextMenu(false);
      });
      listen(document, "click", (event) => {
        const node = event.target.closest("[data-action]");
        if (!node || node.disabled) return;
        if (node.dataset.action === "backdrop-close" && event.target !== node) return;
        if (["show-help", "close-help", "context-menu", "sign-out"].includes(node.dataset.action)
            && !reportDecision(commands.check(node.dataset.action))) return;
        if (node.dataset.action === "show-help") {
          showHelp(node);
          return;
        }
        if (node.dataset.action === "close-help") {
          closeHelp(true);
          return;
        }
        if (node.dataset.action === "context-menu") {
          setContextMenu(document.getElementById("context-menu").hidden);
          return;
        }
        if (node.dataset.action === "sign-in") {
          const role = document.getElementById("sign-in-role")?.value;
          if (!reportDecision(commands.check("sign-in", { role }))) return;
          const name =
            document.getElementById("sign-in-name").value.trim() || "Demo User";
          state.session = {
            principal:
              name.toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "") || "user",
            name,
            role,
          };
          persist();
          render();
          toast(`Signed in as ${name} with the ${state.session.role} role (simulated).`);
          return;
        }
        if (node.dataset.action === "sign-out") {
          closeModal();
          operations.cancelAll();
          state.session = null;
          persist();
          render();
          return;
        }
        if (node.dataset.action === "structure-save") return dispatch("structure-save", {
          name: document.getElementById("structure-name").value.trim(),
          description: document.getElementById("structure-description").value.trim(),
          namespaceId: document.getElementById("structure-namespace")?.value,
        });
        dispatch(node.dataset.action, { ...node.dataset });
      });

      function fieldAction(el) {
        if (el.id === "role-select") return "change-role";
        if (el.id.startsWith("scope-")) return "switch-scope";
        if (el.id === "bundle-file" || el.dataset.bundleRename) return "import-bundle";
        if (["csv-file", "config-sample-file"].includes(el.id)) return "load-sample";
        if (el.id === "stage-picker") return "select-stage";
        if (el.id === "provider-version" || el.dataset.browserSearch ||
            ["provider-search", "library-search", "command-search", "sources-filter", "catalogue-connector"].includes(el.id))
          return "filter";
        return "edit-field";
      }
      function acceptField(el) {
        if (!state.session) return false;
        const decision = commands.check(fieldAction(el));
        if (!decision.ok && el.id === "engine-select") el.value = state.engine;
        return reportDecision(decision);
      }
      listen(document, "input", (event) => {
        const el = event.target;
        if (!acceptField(el)) return;
        if (configurationChanged(el, "input")) {
          persist();
          return;
        }
        if (csvFieldEvent(el, "input")) {
          persist();
          return;
        }
        if (el.id === "provider-search") {
          state.providerSearch = el.value;
          state.cataloguePages = {};
          state.catalogueSearchCollapsed = {};
          redraw(document.getElementById("provider-directory"), providerList(el.value));
        } else if (el.id === "sql-editor") {
          setStageSQL(el.value);
          highlight();
          const status = document.getElementById("query-status");
          if (status) {
            status.classList.remove("valid");
            status.innerHTML =
              icon("code") + " Query changed · preview to check";
          }
        } else if (el.dataset.browserSearch === "true") {
          state.sourceSearch = el.value;
          state.browserSearchCollapsed = {};
          redraw(
            el.closest(".explorer").querySelector("[data-browser-items]"),
            explorerItems(),
          );
        } else if (el.id === "library-search") {
          state.librarySearch = el.value;
          redraw(document.getElementById("definition-grid"), definitionCards());
        } else if (el.id === "sources-filter") {
          state.sourceFilter = el.value;
          redraw(document.getElementById("source-grid"), sourceCards());
        } else if (el.id === "command-search") {
          redraw(document.getElementById("command-results"), commandItems(el.value));
        }
      });
      listen(document,
        "scroll",
        (event) => {
          if (event.target.id === "sql-editor") highlight();
        },
        true,
      );
      listen(document, "change", (event) => {
        const el = event.target;
        if (!acceptField(el)) return;
        if (
          [
            "scope-organisation",
            "scope-namespace",
            "scope-workspace",
          ].includes(el.id)
        ) {
          try {
            switchScope({
              [{
                "scope-organisation": "organisationId",
                "scope-namespace": "namespaceId",
                "scope-workspace": "workspaceId",
              }[el.id]]: el.value,
            });
          } catch (error) {
            toast(error.message, "warning");
            render();
          }
          return;
        }
        if (el.id === "catalogue-connector") {
          state.catalogueConnector = el.value;
          state.cataloguePages = {};
          persist();
          render();
          return;
        }
        if (el.id === "config-sample-file") {
          loadConfigurationSample(files.select("sample", el.files?.[0]));
          return;
        }
        if (el.id === "bundle-file") {
          readBundleFile(files.select("bundle", el.files?.[0]));
          return;
        }
        if (el.id === "role-select") {
          if (!ROLES.includes(el.value)) return;
          state.session.role = el.value;
          closeModal();
          persist();
          render();
          toast(`Role switched to ${el.value} (simulated). Actions this role cannot use are disabled.`);
          return;
        }
        if (el.dataset.grid) {
          const options = gridOptions(state.configEditor);
          if (el.dataset.grid === "record") {
            options.record = Math.max(1, Math.min(Number(el.max), Math.trunc(Number(el.value)) || 1));
            el.value = options.record;
          } else options.filter = el.value;
          refreshGrid();
          return;
        }
        if (el.dataset.values) {
          const input = el.closest("td").querySelector(el.dataset.values === "rules" ? '[data-key="value"]' : '[data-config-column="allowedText"]');
          input.value = JSON.stringify(el.value === "" ? [] : el.value.split("\n"));
          input.dispatchEvent(new Event("change", { bubbles: true }));
          return;
        }
        if (el.id === "setup-input") {
          const setup = sessionRecord().setup;
          if (setup && state.sources.some(b => b.id === el.value)) {
            setup.bindingId = el.value;
            persist();
          }
          return;
        }
        if (el.id === "stage-picker") {
          document.querySelectorAll(".stage-card")[el.selectedIndex]?.click();
          if (!app.querySelector(".config-error")) app.querySelector("#stage-picker")?.focus({ preventScroll: true });
          return;
        }
        if (configurationChanged(el, "change")) {
          persist();
          return;
        }
        if (el.id === "csv-file") {
          csvLoadFile(files.select("csv", el.files?.[0]));
          return;
        }
        if (csvFieldEvent(el, "change")) {
          persist();
          return;
        }
        if (el.id === "provider-version") {
          state.modal.version = Number(el.value);
          drawModal();
        } else if (el.id === "source-binding-select") {
          selected().bindingId = el.value;
          markDirty();
          render();
        } else if (el.id === "engine-select") {
          if (!ENGINES.includes(el.value)) return;
          state.engine = el.value;
          markDirty();
          render();
          toast(
            "Execution engine changed. It is saved with the pipeline's execution settings; the portable rules are unchanged.",
          );
        } else if (el.name === "minimum-units") {
          // Shown only for a stage that declares the parameter.
          const parameter = minimumParameter(selected());
          try {
            const number = CF.convert(el.value, {
              type: "INT32",
              nullable: false,
            });
            parameter.value = number;
            if (selected().id === "query") state.minimumUnits = number;
            markDirty();
            toast("Stage parameter updated. Preview to refresh the result.");
          } catch (error) {
            el.setAttribute("aria-invalid", "true");
            toast(error.message, "warning");
          }
        } else if (el.name === "stage-name") {
          const error = C.validateStageName(
            el.value,
            state.stages,
            state.selectedStage,
          );
          if (error) {
            el.setAttribute("aria-invalid", "true");
            toast(error, "warning");
            return;
          }
          selected().name = el.value.trim();
          markDirty();
          if (!state.modal) render();
        } else if (el.name === "stage-output") {
          const name = el.value.trim();
          if (
            !/^[A-Za-z][A-Za-z0-9_]*$/.test(name) ||
            state.stages.some(
              (s) => s.id !== state.selectedStage && s.output === name,
            )
          ) {
            toast(
              "Use a unique result alias containing letters, numbers, and underscores.",
              "warning",
            );
            return;
          }
          const old = selected().output;
          selected().output = name;
          const changes = applyResultRename(
            state.stages,
            state.stages.indexOf(selected()),
            old,
            name,
          );
          markDirty();
          if (changes.length)
            openModal("renamed-sql", { changes, oldName: old, newName: name });
          else if (!state.modal) render();
        }
      });
      listen(document, "keydown", (event) => {
        if (event.key === "Escape" && document.getElementById("help-popover")) {
          event.preventDefault();
          closeHelp(true);
          return;
        }
        if (
          event.key === "Escape" &&
          document.getElementById("context-menu")?.hidden === false
        ) {
          event.preventDefault();
          setContextMenu(false);
          document.querySelector(".context-switch")?.focus();
          return;
        }
        if (event.key === "Escape" && state.modal) {
          event.preventDefault();
          closeModal();
          return;
        }
        // The sign-in page offers no workspace: shortcuts do nothing there.
        if (!state.session) return;
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "k"
        ) {
          event.preventDefault();
          dispatch("command");
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
          event.preventDefault();
          if (state.modal) return;
          if (state.view === "workspace") dispatch("preview-stage");
          return;
        }
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          if (state.modal) return;
          if (["configuration", "csv"].includes(state.view)) {
            const submit = document.querySelector(".page-heading .heading-actions .primary");
            if (!submit || submit.disabled) toast("Complete a valid preview or check your permissions before saving.", "warning");
            else submit.click();
            return;
          }
          if (!state.stages.length) return toast("Create or open a pipeline first.", "warning");
          dispatch("save-version");
          return;
        }
        if (
          event.key === "Enter" &&
          event.target.matches("tr[data-action]")
        ) {
          event.preventDefault();
          dispatch(event.target.dataset.action, { ...event.target.dataset });
          return;
        }
        if (event.key === "Tab" && state.modal) {
          const focusable = [
            ...overlays.querySelectorAll(
              "button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea,a[href],summary",
            ),
          ];
          const first = focusable[0],
            last = focusable.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }
        if (event.target.id === "sql-editor" && !state.modal) {
          // Keep Tab indentation, with a keyboard route out of the editor.
          const leave = event.target.dataset.leave === "true";
          event.target.dataset.leave = String(event.key === "Escape");
          if (event.key !== "Tab" || event.shiftKey || leave || event.target.readOnly) return;
          event.preventDefault();
          const t = event.target,
            start = t.selectionStart,
            end = t.selectionEnd;
          if (!acceptField(t)) return;
          const change = insertSQL(t.value, start, end, "  ");
          t.value = change.sql;
          t.setSelectionRange(change.caret, change.caret);
          setStageSQL(change.sql);
          highlight();
        }
      });
      listen(window, "beforeunload", (event) => {
        persist();
        if (state.dirty) {
          event.preventDefault();
          event.returnValue = "";
        }
      });
      // Origin notes recorded on save are shown as a badge, not as text.
      const PIPELINE_ORIGINS = {
        "Imported from a configuration bundle.": "Imported",
        "Migrated saved pipeline.": "Migrated",
        "Snapshot of the earlier local pipeline.": "Snapshot",
        "Local sample pipeline.": "",
        "Configured local pipeline.": "",
      };
      listen(document,
        "toggle",
        (event) => {
          const panel = event.target;
          if (
            !panel.matches?.("details[data-catalogue-group]") ||
            !panel.isConnected ||
            panel.dataset.namespace !== scopeModel.activeNamespaceId
          )
            return;
          const group = panel.dataset.catalogueGroup,
            collection = state.providerSearch
              ? state.catalogueSearchCollapsed
              : state.catalogueCollapsed,
            next = !panel.open;
          if (!!collection[group] === next) return;
          collection[group] = next;
          persist();
          if (panel.open) {
            redraw(
              document.getElementById("provider-directory"),
              providerList(state.providerSearch),
            );
          } else panel.querySelector(".catalogue-category-content")?.remove();
        },
        true,
      );
      // Dragging the data browser's edge resizes it without re-rendering;
      // the width is saved when the drag ends.
      // A drag or key past either limit stops at that limit.
      function setBrowserWidth(handle, value, save) {
        const workbench = handle.closest(".workbench"),
          width = Math.min(
            BROWSER_MAX,
            Math.max(BROWSER_MIN, Math.round(value)),
          );
        workbench.classList.add("browser-sized");
        workbench.style.setProperty("--browser-width", width + "px");
        handle.setAttribute("aria-valuenow", width);
        if (!save) return;
        state.browserWidth = width;
        persist();
        const toggle = workbench.querySelector('[data-action="browser-width"]');
        if (toggle) {
          const wide = width >= BROWSER_WIDE,
            label = wide ? "Narrow data browser" : "Widen data browser";
          toggle.setAttribute("aria-label", label);
          toggle.title = label;
          toggle.setAttribute("aria-pressed", wide);
          toggle.innerHTML = icon(wide ? "narrow" : "widen");
        }
      }
      listen(document, "pointerdown", (event) => {
        const handle = event.target.closest?.(".browser-resizer");
        if (!handle || event.button !== 0) return;
        event.preventDefault();
        const aside = handle.closest(".explorer"),
          workbench = handle.closest(".workbench"),
          left = aside.getBoundingClientRect().left;
        let width = aside.getBoundingClientRect().width;
        workbench.classList.add("resizing");
        handle.setPointerCapture?.(event.pointerId);
        const move = (e) => {
          width = e.clientX - left;
          setBrowserWidth(handle, width, false);
        };
        const end = () => {
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", end);
          handle.removeEventListener("pointercancel", end);
          workbench.classList.remove("resizing");
          setBrowserWidth(handle, width, true);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end);
        handle.addEventListener("pointercancel", end);
      });
      listen(document, "keydown", (event) => {
        const handle = event.target.closest?.(".browser-resizer");
        if (!handle) return;
        const current = handle.closest(".explorer").getBoundingClientRect().width,
          step = event.shiftKey ? 80 : 20,
          next = {
            ArrowLeft: current - step,
            ArrowRight: current + step,
            Home: BROWSER_MIN,
            End: BROWSER_MAX,
          }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setBrowserWidth(handle, next, true);
      });
      listen(document, "dblclick", (event) => {
        if (!event.target.closest?.(".browser-resizer")) return;
        state.browserWidth = null;
        persist();
        render();
      });
      listen(document,
        "toggle",
        (event) => {
          const panel = event.target;
          if (
            !panel.matches?.("details[data-browser-group]") ||
            !panel.isConnected ||
            panel.dataset.namespace !== scopeModel.activeNamespaceId
          )
            return;
          const group = panel.dataset.browserGroup,
            collection = state.sourceSearch
              ? state.browserSearchCollapsed
              : state.browserCollapsed,
            next = !panel.open;
          if (!!collection[group] === next) return;
          collection[group] = next;
          persist();
          if (panel.open) {
            const items = panel.closest("[data-browser-items]");
            if (items) redraw(items, explorerItems());
          } else panel.querySelector(".browser-group-items")?.remove();
        },
        true,
      );
      // A job still queued or running at start-up belonged to a stopped
      // instance: mark it abandoned and never restart it (FR046).
      recoverJobs();
      persist();
      render();
      return {
        options,
        progress() {
          return structuredClone({ ...designSnapshot(), providers: state.providers,
            providerVersions: state.providerVersions, connections: state.connections,
            definitions: state.definitions, runs: state.runs });
        },
        save() {
          if (!stopped) persist();
        },
        // True while a simulated execution is still queued or running.
        hasActiveJobs() {
          return jobTimers.size > 0;
        },
        // Keep the exact editor DOM, event handlers and tab-only samples alive.
        // A separate set of roots belongs to the temporary training app.
        suspend() {
          if (stopped || suspended || state.running || jobTimers.size)
            throw Error("Wait for the preview or execution to finish before starting a lesson.");
          const focus = document.activeElement, x = scrollX, y = scrollY;
          const roots = [app, overlays, feedback];
          const replacements = roots.map(root => root.cloneNode(false));
          suspended = true;
          operations.cancelAll();
          roots.forEach((root, i) => root.replaceWith(replacements[i]));
          return () => {
            if (!suspended || stopped) return;
            replacements.forEach((root, i) => root.replaceWith(roots[i]));
            suspended = false;
            focus?.focus({ preventScroll: true });
            window.scrollTo(x, y);
          };
        },
        loadLessonSample(file) {
          if (options.training && !stopped && !suspended && commands.check("load-sample").ok) csvLoadFile(files.select("lesson", file));
        },
        stop() {
          if (stopped) return;
          stopped = true;
          operations.stop();
          files.dispose();
          listeners.abort();
          cancel(toastTimer);
          cancel(runTimer);
          jobTimers.forEach(cancel);
          jobTimers.clear();
          app.innerHTML = "";
          overlays.innerHTML = "";
          feedback.replaceChildren();
        },
      };
    }
    // The page's own start-up. start() refuses a stored structure it
    // cannot trust and throws (tests and API callers rely on that); the
    // page then says what happened, leaves the stored data untouched,
    // and starts from the sample design only when asked and confirmed.
    function boot(options = {}) {
      try {
        return start(options);
      } catch (error) {
        const persistence = session.createStorage(ports(options).storage),
          root = document.getElementById("app");
        const show = (confirming) => {
          root.innerHTML = `<main class='page sign-in-page' id='main-content'><section class='card sign-in-card' role='alert' data-startup-failure><h1>Unify could not start</h1><p>${E(error.message)}</p><p>The data stored in this browser has not been changed: export or inspect it with the browser's developer tools before replacing it.</p>${
            confirming
              ? `<p><strong>Replace the stored data with the sample design?</strong> Everything stored for this mockup in this browser is lost.</p><button class='btn danger' data-startup='confirm'><span>Replace stored data</span></button> <button class='btn' data-startup='cancel'><span>Cancel</span></button>`
              : `<button class='btn primary' data-startup='reset'><span>Start from the sample design…</span></button>`
          }</section></main>`;
          root.querySelector("[data-startup]").focus();
        };
        const choose = (event) => {
          const choice = event.target.closest("[data-startup]")?.dataset
            .startup;
          if (choice === "reset") show(true);
          else if (choice === "cancel") show(false);
          else if (choice === "confirm") {
            root.removeEventListener("click", choose);
            persistence.reset();
            api.page = start(options);
          }
        };
        root.addEventListener("click", choose);
        show(false);
        return null;
      }
    }
    const api = { start, boot, help: HELP };
    return api;
  }

  // Automated demo: drives the real UI with a visible pointer and
  // narration, checking results as it goes. Each scenario runs on a fresh
  // app instance with an in-memory store, so saved data is never read or
  // written; afterwards the page's own app restarts from saved data.
  function createDemo(data, workbench, esc, application, { createDriver, createScenarios, createFiles }, createLesson) {
    const { session, createTraining } = application;
    const { memoryStorage } = session;
    const { progression, firstHolding, validHoldings, validateLessonFile, captureDownload, onDownload } =
      createTraining(data.lessonCSV);
    const STOP = new Error("Demo stopped");
    const demo = { running: false, paused: false, stop: false, speed: 1, results: [], instance: null, store: null };
    let panel = null,
      pointer = null,
      shield = null;
    const $ = (s, root = document) => root.querySelector(s),
      $$ = (s, root = document) => [...root.querySelectorAll(s)];

    // ---- Pointer, narration and actions.
    const { wait, until, shown, find, point, click, type, stageSettings, choose, switchContext, say, reveal } = createDriver({
      demo, STOP, $$, panel: () => panel, pointer: () => pointer, bubble, $, caption
    });
    function caption(text) {
      $("#demo-caption", panel).textContent = text;
      $(".demo-bubble", pointer).textContent = text;
    }
    // Each action names itself in the pointer's bubble; the panel caption
    // keeps the narration.
    function bubble(text) {
      $(".demo-bubble", pointer).textContent = text;
    }
    // Simulated execution timings for the demo's own app instance, slow
    // enough at Normal speed to see Queued and Running in Run history.
    function jobTimingFor(speed) {
      const step = Math.max(600, 3000 * speed);
      return { running: step, publishing: 2 * step, completed: 3 * step };
    }
    function check(label, test) {
      let pass = false,
        note = "";
      try {
        pass = !!test();
      } catch (e) {
        note = e.message;
      }
      demo.results[demo.results.length - 1].checks.push({ label, pass, note });
      renderResults();
    }
    const saved = () => demo.instance.progress();
    const rows = () => $$('table[aria-label="Preview data"] tbody tr').length;
    const previewDone = () => until(() => !$(".progress-strip"), "the preview to finish", 10000);

    // ---- Scenarios: each starts from a fresh instance with sample data.
    const { SCENARIOS } = createScenarios({
      say, click, saved, choose, type, check, $, $$, previewDone, rows, stageSettings, reveal, activeElement: () => document.activeElement, shown, captureDownload, until, bubble, point, find, switchContext
    });
    const highlights = new Set(["guided", "preview", "limits", "recovery", "reader", "bind", "join-sql", "execute", "roles", "bundle", "workspaces"]);
    function renderResults() {
      const box = $("#demo-results", panel);
      const total = demo.results.reduce((n, r) => n + r.checks.length, 0),
        passed = demo.results.reduce((n, r) => n + r.checks.filter((c) => c.pass).length, 0);
      box.dataset.results = JSON.stringify(demo.results);
      box.innerHTML =
        demo.results
          .map(
            (r) =>
              `<div class='sc'>${esc(r.title)}${r.error ? " <span class='fail'>(stopped)</span>" : ""}</div>${r.checks
                .map((c) => `<div class='${c.pass ? "pass" : "fail"}'>${c.pass ? "✓" : "✗"} ${esc(c.label)}${c.note ? " (" + esc(c.note) + ")" : ""}</div>`)
                .join("")}${r.error ? `<div class='fail'>✗ ${esc(r.error)}</div>` : ""}`,
          )
          .join("") +
        (demo.results.length && !demo.running
          ? `<div class='sum ${passed === total && !demo.results.some((r) => r.error) ? "pass" : "fail"}'>${passed} of ${total} checks passed. The app has reopened from your saved work.</div>`
          : "");
      box.scrollTop = box.scrollHeight;
    }
    function openPanel() {
      if (lesson) return panel;
      if (!panel) {
        panel = document.createElement("div");
        panel.className = "demo-panel";
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-label", "Automated demo");
        panel.innerHTML = `<div class='demo-head'><strong>▶ Automated demo</strong><button type='button' data-demo='min' title='Minimise'>–</button><button type='button' data-demo='close' title='Close'>✕</button></div>
  <div class='demo-body'>
          <section class="lesson-start"><strong>Build your first pipeline</strong>
          <p>Start empty. Open holdings.csv and prepare 12 JSON objects in a temporary workspace.</p>
          <button type="button" class="btn primary small" data-demo="follow">Follow along</button>
          <button type="button" class="btn small" data-demo="watch">Watch</button> ${lessonLink}</section>
          <div class='demo-pick'>Product tour · <span>${SCENARIOS.length} scenarios</span><button type='button' data-demo='new' title='Select the updated workflows'>What’s new</button><button type='button' data-demo='all'>All</button><button type='button' data-demo='none'>None</button></div>
  <div class='demo-list'>${SCENARIOS.map((s) => `<label><input type='checkbox' value='${s.id}' checked> ${esc(s.title)}</label>`).join("")}</div>
  <div class='demo-controls'><select id='demo-speed' aria-label='Speed'><option value='1.6'>Slow</option><option value='1' selected>Normal</option><option value='0.4'>Fast</option><option value='0.03'>Instant (test run)</option></select><button type='button' class='primary' data-demo='run'>Run</button><button type='button' data-demo='pause' disabled>Pause</button><button type='button' data-demo='stop' disabled>Stop</button></div>
  <div class='demo-caption' id='demo-caption' role='status'>Choose What’s new for a shorter tour, or select scenarios and press Run. Each scenario uses fresh sample data in memory. Your current work is saved first, and the app reopens from it afterwards.</div>
  <div class='demo-results' id='demo-results'></div></div>`;
        document.body.appendChild(panel);
        pointer = document.createElement("div");
        pointer.className = "demo-pointer";
        pointer.innerHTML =
          "<svg viewBox='0 0 24 24' width='24' height='24' aria-hidden='true'><path d='M3 2l7 19 2.6-7.4L20 11z' fill='#fff' stroke='#16181d' stroke-width='1.6' stroke-linejoin='round'/></svg><div class='demo-bubble'></div>";
        panel.addEventListener("click", (event) => {
          const b = event.target.closest("[data-demo]");
          if (!b) return;
          const action = b.dataset.demo;
          if (action === "run") run();
          if (action === "follow" || action === "watch") learn(action);
          if (action === "pause") {
            demo.paused = !demo.paused;
            b.textContent = demo.paused ? "Resume" : "Pause";
          }
          if (action === "stop") {
            demo.stop = true;
            demo.paused = false;
          }
          if (action === "min") panel.classList.toggle("min");
          if (["new", "all", "none"].includes(action) && !demo.running) {
            const choices = $$(".demo-list input", panel);
            for (const input of choices)
              input.checked = action === "all" || (action === "new" && highlights.has(input.value));
            const count = choices.filter(input => input.checked).length;
            caption(count ? count + " scenarios selected. Press Run to start the sample tour." : "Tick at least one scenario.");
          }
          if (action === "close") closePanel();
        });
      }
      panel.classList.remove("min");
      return panel;
    }
    // The panel stays while a demo runs: the run reports into it.
    function closePanel() {
      if (demo.running || lesson) return;
      panel?.remove();
      panel = null;
    }
    async function run(options = {}) {
      if (demo.running || lesson) return demo.results;
      openPanel();
      const ids = options.ids || $$(".demo-list input:checked", panel).map((i) => i.value);
      // options.scenarios adds scenarios to the built-in ones (used by the tests).
      const chosen = [...SCENARIOS, ...(options.scenarios || [])].filter((s) => ids.includes(s.id));
      if (!chosen.length) {
        caption("Tick at least one scenario.");
        return [];
      }
      if (options.speed) $("#demo-speed", panel).value = String(options.speed);
      const page = workbench.page;
      // Stopping the page's app would interrupt a running execution and
      // leave it Abandoned, so the demo waits for it instead.
      if (page?.hasActiveJobs?.()) {
        caption("Wait for your execution to finish, then run the demo. Starting now would interrupt it.");
        return [];
      }
      // The page's own app saves and steps aside; it reopens from saved data.
      if (page) {
        page.save();
        page.stop();
        workbench.page = null;
      }
      Object.assign(demo, { running: true, paused: false, stop: false, results: [], speed: +$("#demo-speed", panel).value });
      shield = document.createElement("div");
      shield.className = "demo-shield";
      document.body.appendChild(shield);
      document.body.appendChild(pointer);
      $$("[data-demo='pause'], [data-demo='stop']", panel).forEach((b) => (b.disabled = false));
      $("[data-demo='run']", panel).disabled = true;
      panel.classList.add("playing");
      $("#demo-speed", panel).disabled = true;
      try {
        for (const scenario of chosen) {
          demo.results.push({ id: scenario.id, title: scenario.title, checks: [], error: "" });
          $(".demo-head strong", panel).textContent = demo.results.length + " of " + chosen.length + " · " + scenario.title;
          renderResults();
          try {
            demo.instance?.stop();
            demo.store = memoryStorage();
            demo.instance = workbench.start({
              storage: demo.store, onDownload,
              jobTiming: jobTimingFor(demo.speed),
            });
            caption(scenario.title);
            await wait(400);
            await scenario.run({ $, $$, check, click, type, choose, say, until, wait });
            await wait(900);
          } catch (error) {
            demo.results[demo.results.length - 1].error = error === STOP ? "Stopped by you" : "Step failed: " + error.message;
            if (error === STOP) break;
          }
        }
      } finally {
        demo.running = false;
        demo.instance?.stop();
        demo.instance = null;
        demo.store = null;
        shield.remove();
        pointer.remove();
        pointer.style.left = "-100px";
        panel.classList.remove("playing", "dock-top", "dock-right");
        $(".demo-head strong", panel).textContent = "▶ Automated demo";
        $("#demo-speed", panel).disabled = false;
        if (page) workbench.page = workbench.start(page.options);
      }
      $("[data-demo='run']", panel).disabled = false;
      $$("[data-demo='pause'], [data-demo='stop']", panel).forEach((b) => {
        b.disabled = true;
        b.textContent = b.dataset.demo === "pause" ? "Pause" : "Stop";
      });
      caption("Finished. The app has reopened from your saved data.");
      renderResults();
      return demo.results;
    }
    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-open-demo]")) openPanel();
    });
    // While the demo drives the page, the keyboard belongs to the demo
    // panel; the shield already stops clicks.
    ["keydown", "keypress", "keyup", "beforeinput", "paste", "drop"].forEach((type) =>
      window.addEventListener(
        type,
        (event) => {
          if (!demo.running || panel?.contains(event.target)) return;
          event.preventDefault();
          event.stopImmediatePropagation();
        },
        true,
      ),
    );
    // One sequence drives both modes. Each action is checked against the live
    // editor, saved resources or preview before we move the teaching cursor.
    const lessonLink = '<a href="demo-data/holdings.csv" download="holdings.csv">Get lesson files</a>';
    const { lessonSteps } = createLesson({
      rows, $, lessonCSV: data.lessonCSV, firstHolding, $$, validHoldings
    });
    let lesson = null;
    function learn(mode = "follow", speed) {
      if (lesson || demo.running) return;
      openPanel();
      const watch = mode === "watch", store = memoryStorage(), lessonFiles = createFiles(window);
      const result = { mode, source: "", verified: false, checks: [], file: null, error: "", complete: false };
      const rail = document.createElement("aside"), events = new AbortController();
      const pace = speed || Number($("#demo-speed", panel).value);
      let app, restore, timer, pending, sample, paused = false, busy = false;
      const cursor = progression();
      let assist = false;
      const design = () => app.progress();
      const steps = lessonSteps(design, result, watch);
      const current = () => steps[cursor.index];
      const resolve = value => typeof value === "function" ? value() : value;
      const target = () => current()?.selector ? $$(resolve(current().selector)).find(shown) : null;
      const automatic = () => watch || (assist && !["file", "download"].includes(current()?.kind));
      const listen = (node, type, fn, capture = false) =>
        node.addEventListener(type, fn, { capture, signal: events.signal });
      function exit() {
        if (lesson?.result !== result) return;
        clearTimeout(timer);
        clearTimeout(pending);
        events.abort();
        lessonFiles.dispose();
        rail.remove();
        pointer.remove();
        document.body.classList.remove("learning");
        app?.stop();
        restore?.();
        lesson = null;
        panel.style.display = "";
        closePanel();
        if (document.activeElement === document.body) $("[data-open-demo]")?.focus({ preventScroll: true });
      }
      function fail(message) {
        result.error = (current()?.id || "Start") + " · " + message;
        console.warn("Lesson stopped", result.error);
        exit();
        openPanel();
        caption("Training stopped. " + result.error + " Your original session is back.");
      }
      function message(text) {
        $(".lesson-message", rail).textContent = text;
      }
      function pointerText(step, element) {
        if (step.kind === "file") return "Load bundled holdings.csv";
        if (step.kind === "download") return "Capture preview-holdings.json in memory";
        if (step.kind === "read") return ({
          "2.3": "Check the quoted account",
          "2.4": "Check UTF-8, comma and double quote",
          "2.5": "Header on row 1 · Data from row 2",
          "2.7": "Check 12 mapped records",
          "2.8": "Files.Holdings v1 saved",
          "2.12": "Compare the first JSON object",
          "2.13": "Check 12 JSON objects",
        })[step.id] || step.title;
        if (step.kind === "field") {
          const value = resolve(step.value);
          const label = element.options
            ? [...element.options].find(option => option.value === value)?.textContent
            : value;
          const verb = element.value === value ? "Check" : element.options ? "Choose" : "Enter";
          return verb + " “" + label + "”";
        }
        if (element.matches(".stage-card")) return "Select the Output stage";
        const label = element.textContent.trim();
        return element.dataset.action === "navigate" ? "Open " + label : "Click “" + label + "”";
      }
      function positionPointer(element) {
        const rect = element.getBoundingClientRect();
        const x = rect.left + Math.min(rect.width / 2, 28);
        const y = rect.top + Math.min(rect.height / 2, 18);
        pointer.style.left = x + "px";
        pointer.style.top = y + "px";
        bubble(pointerText(current(), element));
        // Leave the control unobscured and keep the label inside the workspace,
        // whether the teaching panel is beside the app or below it.
        const label = $(".demo-bubble", pointer), appRoot = $("#app");
        label.style.maxWidth = Math.min(300, appRoot.clientWidth - 16) + "px";
        const rightLimit = appRoot.clientWidth - label.offsetWidth - 8;
        // Prefer the open space after the field name or preview heading.
        const heading = element.previousElementSibling?.matches("h2") ? element.previousElementSibling : null;
        const title = (heading || element.closest("label"))?.firstChild;
        let besideTitle = null;
        if (title?.nodeType === Node.TEXT_NODE) {
          const range = document.createRange();
          range.selectNodeContents(title);
          const start = range.getBoundingClientRect().right + 12;
          if (start <= rightLimit) besideTitle = start;
        }
        const above = rect.top - label.offsetHeight - 10;
        const below = Math.max(rect.bottom + 10, y + 24);
        const limit = appRoot.clientHeight - label.offsetHeight - 8;
        const useAbove = below > limit || ((rect.height > 64 || besideTitle !== null) && above >= 8);
        const left = useAbove && besideTitle !== null ? besideTitle : x + 24;
        label.style.left = Math.max(8, Math.min(left, rightLimit)) + "px";
        label.style.top = Math.max(8, Math.min(useAbove ? above : below, limit)) + "px";
      }
      function mark(element) {
        $$(".lesson-target").forEach(node => node.classList.remove("lesson-target"));
        // Only the current action and the teaching controls participate in Tab order.
        for (const node of $$("#app :is(button,input,select,textarea,a,[tabindex]), #overlay-root :is(button,input,select,textarea,a,[tabindex])"))
          node.tabIndex = node === element && !automatic() && !paused ? 0 : -1;
        $(".modal")?.removeAttribute("aria-modal");
        pointer.hidden = !automatic() || !element || paused;
        if (!element) return;
        element.classList.add("lesson-target");
        element.scrollIntoView({ block: "center", inline: "nearest" });
        if (!pointer.hidden) positionPointer(element);
      }
      function button(name, label, primary = false) {
        return `<button type="button" class="btn small ${primary ? "primary" : ""}" data-lesson="${name}">${label}</button>`;
      }
      function draw() {
        clearTimeout(timer);
        const step = steps[cursor.review], previous = cursor.review < cursor.index;
        const manual = !watch && !previous && !paused && !automatic();
        const safe = step && !["file", "download"].includes(step.kind);
        const el = previous ? null : target();
        if (!busy && !previous && step?.selector && !el) return fail("Couldn’t find " + resolve(step.selector));
        rail.dataset.step = step?.id || "complete";
        rail.dataset.index = cursor.index;
        rail.dataset.kind = step?.kind || "done";
        rail.innerHTML = `
          <header><strong>${watch ? "Watch" : "Follow along"} · Training</strong>${button("exit", "Exit")}</header>
          <progress max="${steps.length}" value="${cursor.index}" aria-label="Lesson progress"></progress>
          <section aria-live="polite" aria-atomic="true">
            <small>${step ? (previous ? "Review · " : "") + "Step " + step.id + " · " + (cursor.review + 1) + " of " + steps.length : "Modules 1 and 2 complete"}</small>
            <h2>${step ? step.title : "Daily holdings · v1"}</h2>
            <p>${step ? esc(step.text) : "One reader, one binding and two stages produced 12 JSON objects. No destination was written. Exit returns to your original work and clears this training session."}</p>
            ${step?.example ? "<pre>" + esc(step.example) + "</pre>" : ""}
            ${step?.id === "1.4" || step?.kind === "file" ? lessonLink + " · holdings.csv" : ""}
            ${manual && step?.kind === "read" && step.id === "2.13" ?
              '<label>Check downloaded JSON (optional)<input type="file" id="lesson-json" accept=".json,application/json"></label>' : ""}
            ${result.verified ? '<div class="lesson-source">JSON checked · 12 matching objects</div>' : ""}
            ${result.source ? '<div class="lesson-source">holdings.csv · ' + esc(result.source) + '</div>' : ""}
            ${!step ? "<p>Try the direct route next time. Create the connection in Connections, register a CSV reader in Catalogue and use it as your first input. Configure Output, preview and save.</p>" : ""}
          </section>
          <div class="lesson-message" role="alert"></div>
          <footer>
            ${cursor.review > 0 && !busy ? button("previous", "Previous") : ""}
            ${previous ? button("next", "Next", true) + button("return", "Return to current") :
              !step ? button("exit", "Return to Workbench", true) :
              (manual && ["read","field"].includes(step.kind) ? button("next", "Next", true) : "") +
              (manual && step.kind === "file" ? button("sample", "Use sample instead") : "") +
              (manual && safe && step.kind !== "read" ? button("show", "Show me") : "") +
              (manual ? button("hint", "Hint") : "") +
              (!watch && safe && !paused ? button("assist", assist ? "Take over" : result.file ? "Play to end" : result.source ? "Play to download" : "Play to file step") : "") +
              button("pause", paused ? "Resume" : "Pause")}
          </footer>
          <details><summary>Help and checks (${result.checks.length})</summary>
          <p>Use the highlighted control. Confirm fields with Next or press Enter after typing. Previous reviews instructions without undoing your work. Exit ends training. Play stops for file selection and download.</p>
          <ol>${result.checks.map(check => "<li>" + esc(check) + "</li>").join("")}</ol></details>`;
        rail.scrollTop = 0;
        mark(el);
        if (paused) message("Paused. Resume when ready.");
        if (manual && el && step.kind !== "read") {
          el.focus({ preventScroll: true });
          if (el.tagName === "INPUT" && el.type === "text") el.select();
        } else ($("footer button.primary", rail) || $("footer [data-lesson=pause]", rail))?.focus({ preventScroll: true });
        if (step && !previous && !paused && automatic() && !busy)
          timer = setTimeout(() => perform(true), pace * (step.kind === "read" ? 6200 : 3600));
      }
      function settled(at, attempts = 0) {
        if (events.signal.aborted || at !== cursor.index) return;
        try {
          const step = current();
          if ($(".progress-strip")) {
            if (attempts > 250) return fail("Preview did not finish.");
            pending = setTimeout(() => settled(at, attempts + 1), 50);
            return;
          }
          app.save();
          if (step.check && !step.check()) return fail("Unexpected result after " + step.text);
          result.checks.push(step.id + " · " + step.title + " · " + (step.kind === "field" ? resolve(step.value) : step.kind));
          cursor.advance();
          busy = false;
          result.complete = cursor.index === steps.length;
          if (["file", "download"].includes(current()?.kind)) assist = false;
          draw();
        } catch (error) { fail(error.message); }
      }
      function hint() {
        const step = current(), el = target();
        message(step.hint || (step.kind === "field" ? "Set the highlighted field to " +
          (el.options ? [...el.options].find(o => o.value === resolve(step.value))?.textContent : resolve(step.value)) + " and choose Next." :
          step.kind === "file" ? "Use the original holdings.csv from demo-data, with its header and all 12 rows." :
          step.kind === "click" || step.kind === "download" ? "Click “" + el.textContent.trim() + "” in the highlighted area." :
          "Check the example and choose Next to continue."));
        mark(el);
      }
      function perform(show) {
        if (paused || busy || cursor.review !== cursor.index || !current()) return;
        try {
          const step = current(), el = target();
          if (step.kind === "file") {
            if (!watch) return;
            return useSample();
          }
          if (step.kind === "click" || step.kind === "download") {
            if (step.kind === "download" && !watch) return;
            if (!el || el.disabled) return fail("Control unavailable for " + step.text);
            el.click();
            return;
          }
          if (step.kind === "field") {
            const value = resolve(step.value);
            if (show && el.value !== value) {
              el.value = value;
              if (!el.options) el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
            }
            if (el.value !== value) return show ? fail("Expected field value " + value) : hint();
            if (busy) return;
            if (show && automatic() && pace >= .4) {
              busy = true;
              pending = setTimeout(() => settled(cursor.index), 750 * pace);
              return;
            }
          }
          busy = true;
          settled(cursor.index);
        } catch (error) { fail(error.message); }
      }
      function useSample() {
        if (busy || current()?.kind !== "file") return;
        busy = true;
        sample = new File([data.lessonCSV], "holdings.csv", { type: "text/csv" });
        app.loadLessonSample(sample);
      }
      function onLessonFile(error, file) {
        if (events.signal.aborted) return;
        if (error) {
          busy = false;
          if (watch) return fail(error);
          mark(target());
          message(error + " Choose the file again or use the sample.");
          return;
        }
        result.source = file.key === "lesson" ? "Bundled sample" : "File input";
        settled(cursor.index);
      }
      async function compareDownload(event) {
        const input = event.target;
        if (input.id !== "lesson-json") return;
        const file = lessonFiles.select("comparison", input.files?.[0]);
        if (!file) return;
        result.verified = false;
        try {
          if (file.size > 1048576) throw Error();
          const records = JSON.parse(await lessonFiles.text(file));
          if (!input.isConnected || !lessonFiles.isCurrent(file)) return;
          const expected = JSON.parse(result.file.text);
          if (!validHoldings(records) || !expected.every((row, i) =>
            Object.keys(records[i]).length === 5 &&
            Object.entries(row).every(([key, value]) => records[i][key] === value))) throw Error();
          result.verified = true;
          message("All 12 objects match the prepared preview, including numeric types.");
        } catch {
          if (input.isConnected && lessonFiles.isCurrent(file))
            message("Choose the unchanged preview-holdings.json download. The selected file did not match the preview.");
        }
      }
      function guard(event) {
        const node = event.target;
        if (rail.contains(node)) {
          if (event.type === "keydown") event.stopImmediatePropagation();
          return;
        }
        if (node.matches?.("a[download]")) return;
        if (event.type === "keydown" && event.key === "Tab") {
          event.stopImmediatePropagation();
          return;
        }
        const step = current();
        if (!step || busy || paused || cursor.index !== cursor.review || (automatic() && event.isTrusted) ||
          step.kind === "read" || !node.closest?.(resolve(step.selector)) ||
          (event.type === "keydown" && (event.key === "Escape" || (event.ctrlKey && !/^[acvxz]$/i.test(event.key))))) {
          event.preventDefault();
          event.stopImmediatePropagation();
          return;
        }
        if (event.type === "keydown" && step.kind === "field" && !node.options && event.key === "Enter") {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (!event.repeat) perform(false);
          return;
        }
        if (event.type === "change" && step.kind === "field" && node.options && node.value !== resolve(step.value)) {
          event.stopImmediatePropagation();
          node.selectedIndex = [...node.options].findIndex(option => option.defaultSelected);
          hint();
          return;
        }
        if (event.type === "change" && step.kind === "field" && node.options)
          queueMicrotask(() => { if (!busy && !events.signal.aborted) mark(target()); });
        if (event.type === "change" && step.kind === "file") {
          busy = !!node.files?.length;
          return;
        }
        // Selecting CSV replaces the format field immediately. Other fields
        // stay editable until the learner confirms the value with Next.
        const opensCSV = event.type === "change" && node.dataset.configField === "format" && node.value === "CSV";
        if (opensCSV || (event.type === "click" && ["click","download"].includes(step.kind))) {
          busy = true;
          const at = cursor.index;
          pending = setTimeout(() => settled(at), 0);
        }
      }
      function controls(event) {
        const name = event.target.closest("[data-lesson]")?.dataset.lesson;
        if (!name) return;
        if (name === "exit") return exit();
        if (name === "pause") paused = !paused;
        else if (busy) return;
        else if (name === "previous") cursor.previous();
        else if (name === "return") cursor.resume();
        else if (name === "next" && cursor.review < cursor.index) cursor.next();
        else if (name === "next") return perform(false);
        else if (name === "hint") return hint();
        else if (name === "sample") return useSample();
        else if (name === "show") return perform(true);
        else if (name === "assist") assist = !assist;
        draw();
      }
      lesson = { result, exit };
      try {
        restore = workbench.page?.suspend();
        panel.style.display = "none";
        rail.id = "lesson";
        rail.setAttribute("aria-label", "Build your first pipeline");
        document.body.classList.add("learning");
        document.body.append(rail, pointer);
        pointer.setAttribute("aria-hidden", "true");
        app = workbench.start({
          storage: store, training: true, validateLessonFile, onLessonFile,
          onDownload(name, text) {
            result.file = { name, text };
            return watch;
          },
        });
        listen(rail, "click", controls);
        listen(rail, "change", compareDownload);
        for (const type of ["click", "keydown", "change", "beforeinput", "drop", "pointerdown"])
          listen(window, type, guard, true);
        listen(window, "resize", () => mark(target()));
        draw();
      } catch (error) { fail(error.message); }
      return result;
    }
    const api = {
      learn,
      exitLesson: () => lesson?.exit(),
      open: openPanel,
      close: closePanel,
      run,
      scenarios: SCENARIOS.map(({ id, title }) => ({ id, title })),
    };
    const query = new URLSearchParams(location.search);
    if (workbench.page && ["watch", "follow"].includes(query.get("learn")))
      learn(query.get("learn"), query.get("speed") === "instant" ? 0.03 : undefined);
    return api;
  }
})();
