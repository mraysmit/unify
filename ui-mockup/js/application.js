// One application entry point for the offline pages and the Node checks.
// Factories receive the state and ports of their own Workbench instance.
(function (createApplication) {
  if (typeof module !== "undefined") module.exports = createApplication(require("./runtime").bundle);
  else UnifyModules.define("application", ["runtime"], runtime => createApplication(runtime.bundle));
})(function createApplication(bundle) {
  "use strict";

  return {
    commands: createCommandPolicy(),
    session: createSessionServices(),
    inspectBundle: createInspector(bundle),
    createCatalogue, createHierarchy, createWorkspaces,
    createDrafts, createEditors, createDiagnostics, createPublication,
    createSamples, createEvaluation, createPreviews, createJobs,
    createBundles, createViewer, createActions, createTraining,
  };

  // Permissions, sessions and ownership

  function createCommandPolicy() {
    "use strict";
    // Simulated sign-in and roles (FR044, FR045). The product signs users
    // in through an OpenID Connect provider and grants roles to its groups.
    const ROLES = ["Viewer", "Editor", "Publisher", "Operator", "Administrator"];
    const ROLE_PERMISSIONS = {
      Viewer: ["read"],
      Editor: ["read", "edit", "preview", "export", "test"],
      Publisher: ["read", "edit", "preview", "export", "test", "publish"],
      Operator: ["read", "execute"],
      Administrator: ["read", "edit", "preview", "export", "test", "publish", "execute", "administer"],
    };
    const PERMISSION_LABELS = {
      edit: "editing",
      preview: "previewing",
      export: "exporting",
      test: "testing connections",
      publish: "registering providers, publishing views and importing bundles",
      execute: "executing and repeating runs",
      administer: "administering organisations, namespaces and workspaces",
      cancel: "cancelling runs",
    };
    const groups = {
      read: [
        "visualize", "backdrop-close", "browser-width", "catalog-mobile", "catalogue-mode", "catalogue-page", "close-modal", "connection-mode", "context-menu", "show-help", "close-help",
        "command", "config-back", "connection-detail", "definition",
        "editor-mode", "explorer-tab", "guide", "inspect-stage-result", "library-filter",
        "manage-structure", "navigate", "open-pipeline", "open-provider-directory", "open-workspace", "inspect-issues", "jump-error",
        "provider-detail", "provider-filter", "provider-section", "result-tab", "row-detail",
        "run-detail", "select-stage", "show-issues", "sort-result", "source-detail",
        "source-toggle", "structure-cancel", "structure-open", "structure-tree-toggle", "versions", "sign-out", "change-role", "switch-scope", "filter", "csv-catalogue",
      ],
      edit: [
        "add-binding-query", "add-stage", "bind-provider", "bulk-nullable", "choose-stage-type",
        "config-add-field", "config-add-key", "config-add-pair", "config-add-param", "config-add-rule",
        "config-binding", "config-destination-from-input", "config-example", "config-move-row",
        "config-new-connection", "config-pipeline", "config-remove-pair", "config-remove-row",
        "config-revert", "config-runtime", "config-stage", "config-validate-connection", "configure-pipeline",
        "confirm-move-stage", "confirm-remove-stage", "confirm-replacement", "confirm-save",
        "csv-add-column", "csv-example", "csv-map", "csv-move", "csv-read", "csv-step",
        "discard-parked", "discard-pipeline-draft", "edit-field", "expand-editor", "fix-edits",
        "format-query", "insert-field", "invalid-example", "load-sample", "move-stage-down", "move-stage-up",
        "new-definition", "new-pipeline", "new-source", "park-edits", "query-stage-result", "reload-provider-sample",
        "remove-stage", "reset-query", "resume-edits", "revise-definition", "save-copy", "save-version",
        "setup-direct", "setup-pause", "setup-start", "setup-step", "stage-settings", "undo-edit", "use-query", "use-source",
      ],
      preview: ["preview-binding", "run-pipeline", "preview-stage", "config-preview", "csv-preview", "validate-query", "review-output", "config-analyze"],
      export: ["export-design", "export-csv", "config-download", "csv-export"],
      test: ["config-test-connection", "config-test-connection-get"],
      publish: ["register-provider", "config-new-provider", "config-provider", "configure-csv", "csv-save", "publish-view", "import-bundle", "confirm-bundle-import"],
      execute: ["execute-pipeline", "repeat-run", "confirm-execution", "run-saved"],
      administer: ["structure-new", "structure-edit", "structure-save", "structure-delete", "structure-confirm-delete", "structure-discard"],
      cancel: ["cancel-run"],
    };
    const INLINE_APPLY_BEFORE = [
      "preview-stage", "run-pipeline", "execute-pipeline", "save-version", "jump-error", "validate-query",
      "add-binding-query", "setup-step", "setup-start", "setup-direct", "setup-pause", "resume-edits",
      "select-stage", "add-stage", "move-stage-up", "move-stage-down",
      "remove-stage", "navigate", "config-runtime", "config-pipeline",
      "config-binding", "review-output", "export-design",
    ];
    const permissions = new Map(Object.entries(groups).flatMap(([permission, names]) =>
      names.map(name => [name, permission])));
    const saves = ["config-save", "confirm-source", "confirm-binding"];
    const actions = [...permissions.keys(), ...saves, "sign-in", "config-section"];
    const duringPreview = new Set([
      "cancel-run", "result-tab", "show-issues", "run-detail", "navigate", "guide", "command",
      "close-modal", "backdrop-close", "sort-result", "row-detail", "change-role", "sign-out",
      "context-menu", "show-help", "close-help", "filter",
    ]);

    // Reviews belong to one principal, scope and revision. Only a control
    // rendered for the current review can commit it.
    const confirmations = new Map([
      ["confirm-replacement", "replacement"], ["discard-parked", "parked-edits"],
      ["confirm-move-stage", "move-stage"], ["confirm-remove-stage", "remove-stage"],
      ["confirm-save", "save-version"], ["save-copy", "save-version"],
      ["discard-pipeline-draft", "unsaved-pipeline"], ["confirm-execution", "execution-review"],
      ["confirm-bundle-import", "bundle-import"],
    ]);
    const requiresReview = action => confirmations.has(action);

    function granted(role, permission) {
      if (!ROLES.includes(role)) return false;
      const grants = ROLE_PERMISSIONS[role];
      return permission === "cancel"
        ? grants.includes("preview") || grants.includes("execute")
        : grants.includes(permission);
    }

    function permissionFor(action, args, editor) {
      if (saves.includes(action)) {
        if (!editor) return;
        return editor.kind === "provider" || (editor.kind === "query" && editor.view && !editor.stageId)
          ? "publish" : "edit";
      }
      if (action === "config-section") {
        if (args.section === "preview") return "preview";
        if (args.section === "fields") return "edit";
        if (["settings", "input"].includes(args.section)) return "read";
        return;
      }
      return permissions.get(action);
    }

    function reject(code, reason, permission) {
      return { ok: false, code, reason, permission };
    }

    function decide(state, action, args) {
      const { role, editor, pending } = state;
      if (action === "sign-in" && role == null)
        return ROLES.includes(args.role) ? { ok: true } : reject("role", "Choose an available role.");
      if (!ROLES.includes(role)) return reject("signed-out", "Sign in to use the Workbench.");
      const permission = permissionFor(action, args, editor);
      if (!permission) return reject("unknown", "Unknown or unavailable action. Nothing was changed.");
      const apply = Boolean(pending && (
        (INLINE_APPLY_BEFORE.includes(action) &&
          !(action === "execute-pipeline" && role === "Operator") &&
          !(action === "select-stage" && args.id === state.selectedStage)) ||
        (action === "editor-mode" && args.mode === "sql" && editor?.settings?.reuseDefinitionId)
      ));
      for (const required of apply ? [permission, "edit"] : [permission]) {
        if (granted(role, required)) continue;
        const roles = ROLES.filter(name => granted(name, required)).join(", ");
        return reject("forbidden", `The ${role} role cannot do this: ${PERMISSION_LABELS[required]} needs ${roles}. Nothing was changed.`, required);
      }
      if (state.running && !duringPreview.has(action))
        return reject("busy", "Cancel or finish the current local preview before changing the design.");
      if (!state.ownerValid && (permission !== "read" || apply))
        return reject("owner", "This configuration belongs to a different namespace.");
      if (requiresReview(action)) {
        const { review } = state;
        if (review?.type !== confirmations.get(action) || !review.reviewId || args.reviewId !== review.reviewId ||
            review.owner !== state.owner || review.expected !== state.revision)
          return reject("stale", "The design or editing context changed. Review the operation again.");
      }
      if (action === "cancel-run" && !state.running) return reject("idle", "There is no preview to cancel.");
      if (action === "export-csv" && !state.currentSample) return reject("preview", "Preview again before exporting.");
      if (action === "execute-pipeline" && !state.canExecute)
        return reject("preview", "Preview the full pipeline after your last change.");
      return { ok: true, permission, apply };
    }

    function createCommands(read, perform) {
      const check = (action, args = {}) => decide(read(action, args), action, args);
      function dispatch(action, args = {}) {
        const decision = check(action, args);
        if (decision.ok) perform(action, args, decision);
        return decision;
      }
      return { check, dispatch };
    }
    return { ROLES, ROLE_PERMISSIONS, PERMISSION_LABELS, granted, actions, requiresReview, createCommands };
  }

  function createSessionServices() {
    "use strict";
    const key = "unify-ui-prototype-v1";
    const clone = value => JSON.parse(JSON.stringify(value));

    function memoryStorage() {
      const items = new Map();
      return {
        getItem: name => items.get(name) ?? null,
        setItem: (name, value) => items.set(name, String(value)),
        removeItem: name => items.delete(name),
      };
    }

    function createStorage(storage, warn = () => {}) {
      let writable = false, sessionOnly = false;
      function load() {
        writable = false;
        if (!storage) return null;
        let raw;
        try { raw = storage.getItem(key); }
        catch (_) { return null; }
        let saved = null;
        if (raw != null) {
          try { saved = JSON.parse(raw); }
          catch (_) { throw Error("The stored configuration is not valid JSON. Recover a copy before resetting."); }
          if (!saved || typeof saved !== "object" || Array.isArray(saved))
            throw Error("The stored configuration must be a JSON object.");
        }
        writable = true;
        return saved;
      }

      function save(document) {
        try {
          if (writable) {
            storage.setItem(key, JSON.stringify(document));
            sessionOnly = false;
            return true;
          }
        } catch (_) { /* Retry on the next save after a write failure. */ }
        if (!sessionOnly) warn("Browser storage is unavailable. Export the design JSON to keep your changes.");
        sessionOnly = true;
        return false;
      }
      return { load, save, reset: () => storage.removeItem(key), get sessionOnly() { return sessionOnly; } };
    }

    // Revoke before aborting. A synchronous abort event must already be stale.
    function createOperations() {
      const pending = new Map();
      let stopped = false;
      function cancel(name) {
        const task = pending.get(name);
        pending.delete(name);
        task?.abort?.();
      }
      function cancelAll() {
        for (const name of [...pending.keys()]) cancel(name);
      }
      function begin(name, abort) {
        if (stopped) throw Error("This session has stopped.");
        cancel(name);
        const operation = { abort, finish() {
          if (pending.get(name) !== operation) return false;
          pending.delete(name);
          return true;
        } };
        pending.set(name, operation);
        return operation;
      }
      return { begin, cancel, cancelAll, stop() { stopped = true; cancelAll(); } };
    }

    const scopedResourceKeys = [
      "providers",
      "providerVersions",
      "connections",
      "definitions",
      "runs",
      "snapshots",
      "operationSettings",
    ];
    function emptyDesign() {
      return {
        name: "Untitled pipeline",
        version: 0,
        pipelineId: null,
        sql: "",
        stages: [],
        bindings: [],
        output: {
          format: "CSV",
          name: "output.csv",
          mode: "CREATE_NEW",
          nullToken: "\\N",
        },
        finalResult: null,
        engine: "DuckDB",
      };
    }
    function emptySession() {
      return {
        savedRevision: emptyDesign(),
        draft: emptyDesign(),
        dirty: false,
        preferences: {},
        view: "workspace",
        editorDraft: null,
        csvDraft: null,
        lastSaved: null,
      };
    }
    function bindingRecord({
      rows,
      display,
      format,
      icon,
      description,
      version,
      ...binding
    }) {
      return binding;
    }
    // Only durable editor fields cross the storage boundary. Keep application
    // parameter names intact, including legitimate parameters named file or rows.
    const editorKeys = [
      "base", "baseConnectionFingerprint", "baseDefinitionVersion", "basePipelineId", "basePipelineVersion",
      "baseProviderVersion", "bindingId", "connectionId", "definitionId", "description", "destinationColumns",
      "dirty", "engine", "fields", "fileName", "format", "from", "id", "inline", "inlineStage", "input",
      "isNew", "keys", "kind", "mappings", "name", "options", "output", "outputSettings", "ownerScope",
      "parameters", "projection", "provider", "providerId", "renamedQueries", "resultReferences", "rules",
      "sampleKey", "settings", "showJoinHelp", "stageId", "stages", "startTemplate", "step", "view", "writer",
    ];

    function editorRecord(editor) {
      const clean = {};
      for (const key of editorKeys) if (Object.hasOwn(editor, key)) clean[key] = editor[key];
      if (editor.bindings) clean.bindings = editor.bindings.map(bindingRecord);
      if (editor.savedPipelineRevision) {
        const snapshot = { ...editor.savedPipelineRevision };
        if (snapshot.bindings) snapshot.bindings = snapshot.bindings.map(bindingRecord);
        clean.savedPipelineRevision = snapshot;
      }
      if (editor.returnTo) clean.returnTo = editorRecord(editor.returnTo);
      return clone({ ...clean, section: "settings", error: "", inputError: "",
        message: "Reload the sample to continue previewing this configuration." });
    }

    function assertOwner(snapshot, organisationId, namespaceId) {
      if ((snapshot?.namespaceId && snapshot.namespaceId !== namespaceId) ||
          (snapshot?.organisationId && snapshot.organisationId !== organisationId))
        throw Error("This configuration belongs to a different namespace.");
    }

    function validateContext(context, organisationId, namespaceId) {
      assertOwner(context.draft, organisationId, namespaceId);
      assertOwner(context.savedRevision, organisationId, namespaceId);
      for (const draft of [context.editorDraft, context.csvDraft, context.pendingStage?.editor,
          context.unapplied?.editor, context.setup?.editor]) {
        for (let e = draft; e; e = e.returnTo) {
          assertOwner(e.ownerScope, organisationId, namespaceId);
          assertOwner(e.savedPipelineRevision, organisationId, namespaceId);
        }
      }
    }

    function createContexts(saved, defaults, defaultOperationSettings) {
      function emptyNamespaceData() {
        return {
          providers: [],
          providerVersions: [],
          connections: [],
          definitions: [],
          runs: [],
          snapshots: [],
          operationSettings: defaultOperationSettings(),
        };
      }
      function initialiseStructure(legacy) {
        if (legacy?.structure?.formatVersion === 2) {
          const model = clone(legacy.structure);
          if (
            !model.organisations?.length ||
            !model.namespaces?.length ||
            !model.workspaces?.length
          )
            throw Error("The saved organisation structure is incomplete.");
          const workspace = model.workspaces.find(
            (item) => item.id === model.activeWorkspaceId,
          );
          const organisation = model.organisations.find(
            (item) => item.id === model.activeOrganisationId,
          );
          const namespace = model.namespaces.find(
            (item) => item.id === model.activeNamespaceId,
          );
          if (
            !workspace ||
            !organisation ||
            !namespace ||
            workspace.organisationId !== organisation.id ||
            namespace.organisationId !== organisation.id
          )
            throw Error("The saved editing context has invalid ownership.");
          model.namespaceData = model.namespaceData || {};
          for (const item of model.namespaces)
            model.namespaceData[item.id] = {
              ...emptyNamespaceData(),
              ...(model.namespaceData[item.id] || {}),
            };
          return model;
        }
        const records = clone(defaults);
        const model = {
          formatVersion: 2,
          ...records,
          namespaceData: {},
          sessions: {},
          activeOrganisationId: records.organisations[0].id,
          activeNamespaceId: records.namespaces[0].id,
          activeWorkspaceId: records.workspaces[0].id,
        };
        const resources = {};
        for (const key of scopedResourceKeys)
          if (legacy?.[key] !== undefined)
            resources[key] = clone(legacy[key]);
        model.namespaceData[model.activeNamespaceId] = resources;
        model.sessions[model.activeWorkspaceId] = {
          namespaceId: model.activeNamespaceId,
          contexts: {
            [model.activeNamespaceId]: {
              savedRevision: legacy ? clone(legacy) : null,
              draft: legacy ? clone(legacy) : null,
              dirty: false,
              preferences: {},
              view: "workspace",
              lastSaved: legacy?.lastSaved || null,
            },
          },
        };
        return model;
      }
      function structureDocument(model) {
        const context =
          model.sessions[model.activeWorkspaceId]?.contexts[
            model.activeNamespaceId
          ] || emptySession();
        return {
          ...(context.draft || context.savedRevision || {}),
          ...model.namespaceData[model.activeNamespaceId],
          _pipelineSettings: (context.draft || context.savedRevision)?.operationSettings,
          _savedRevision: context.savedRevision,
          _dirty: !!context.dirty,
          _preferences: context.preferences || {},
          _view: context.view || "workspace",
          _editorDraft: context.editorDraft || null,
          _csvDraft: context.csvDraft || null,
          lastSaved: context.lastSaved || null,
        };
      }
      const model = initialiseStructure(saved);
      model.sessions ||= {};
      // Older documents could contain hydrated rows and file state, including
      // in workspaces the user has not opened since the upgrade.
      function cleanEditor(record, key) {
        if (!record?.[key]) return;
        const previous = record[key];
        const clean = editorRecord(previous);
        if (previous.section) clean.section = previous.section;
        record[key] = clean;
      }
      for (const [workspaceId, session] of Object.entries(model.sessions)) {
        for (const [namespaceId, context] of Object.entries(session.contexts)) {
          const organisationId = ownerOf(workspaceId, namespaceId);
          validateContext(context, organisationId, namespaceId);
          cleanEditor(context, "editorDraft");
          cleanEditor(context, "csvDraft");
          for (const record of [context.unapplied, context.pendingStage, context.setup])
            cleanEditor(record, "editor");
        }
      }

      // Replacing or deleting a context releases its in-memory editor and samples.
      const live = new WeakMap();
      const remember = value => live.set(current(), value);
      const transient = () => live.get(current());
      const lookup = (workspaceId, namespaceId) => model.sessions[workspaceId]?.contexts[namespaceId];
      const current = () => lookup(model.activeWorkspaceId, model.activeNamespaceId);
      const resources = namespaceId => model.namespaceData[namespaceId];

      function capture({ revision, draft, preferences, dirty, lastSaved, resources, live }) {
        const context = current();
        const { view, configEditor, csvEditor, providerSamples, csvSamples } = live;
        model.namespaceData[model.activeNamespaceId] = resources;
        model.sessions[model.activeWorkspaceId].namespaceId = model.activeNamespaceId;
        Object.assign(context, { savedRevision: clone(revision), draft, preferences, dirty, lastSaved });
        if (view === "workspace") {
          if (configEditor?.inline && configEditor.dirty) {
            context.unapplied = { pipeline: draft.pipelineId, editor: {
              ...editorRecord(configEditor), section: configEditor.section,
            } };
          } else delete context.unapplied;
        }
        // The hierarchy temporarily covers a workspace. Preserve its return view.
        if (view !== "hierarchy") {
          context.view = view;
          context.editorDraft = view === "configuration" ? editorRecord(configEditor) : null;
          context.csvDraft = view === "csv" ? editorRecord(csvEditor) : null;
        }
        const editors = view === "hierarchy" ? transient() : { configEditor, csvEditor, view };
        remember({ ...editors, providerSamples, csvSamples });
      }

      function ownerOf(workspaceId, namespaceId) {
        const workspace = model.workspaces.find(item => item.id === workspaceId);
        const namespace = model.namespaces.find(item => item.id === namespaceId);
        if (!workspace || !namespace || workspace.organisationId !== namespace.organisationId)
          throw Error("The design workspace and namespace must belong to the same organisation.");
        return workspace.organisationId;
      }

      function activate(workspaceId, namespaceId, initialDesign) {
        const organisationId = ownerOf(workspaceId, namespaceId);
        let context = lookup(workspaceId, namespaceId);
        if (!context) {
          const snapshot = initialDesign(namespaceId);
          context = { ...emptySession(), savedRevision: clone(snapshot), draft: clone(snapshot) };
        }
        validateContext(context, organisationId, namespaceId);
        const session = model.sessions[workspaceId] ||= { contexts: {} };
        session.contexts[namespaceId] = context;
        session.namespaceId = namespaceId;
        model.activeWorkspaceId = workspaceId;
        model.activeOrganisationId = organisationId;
        model.activeNamespaceId = namespaceId;
        return context;
      }

      activate(model.activeWorkspaceId, model.activeNamespaceId, emptyDesign);
      return { model, current, lookup, resources, activate, capture, remember, transient, emptyNamespaceData, document: () => structureDocument(model) };
    }

    return { createContexts, createStorage, memoryStorage, createOperations, editorRecord,
      emptyDesign, emptySession, bindingRecord, assertOwner, scopedResourceKeys };
  }

  function createCatalogue(state, D) {
    "use strict";
    function hydrateBinding(binding) {
      // Older saved bindings carry no provider snapshot; when their provider
      // is no longer in the catalogue they keep a stand-in that says so.
      const provider = binding.providerSnapshot ||
        providerAt(binding.providerId, binding.providerVersion) || {
          id: binding.providerId,
          name: "Unavailable provider " + binding.providerId,
          kind: "Reader",
          capability: "Read",
          format: "Unknown",
          version: binding.providerVersion,
          available: false,
          parameters: [],
          columns: [],
          description: "",
        };
      const fixture = D.sources.find((s) => s.id === binding.fixtureId);
      return {
        ...binding,
        providerSnapshot: structuredClone(provider),
        display: binding.name,
        version: binding.providerVersion,
        format: provider.format,
        icon:
          provider.kind === "View"
            ? "code"
            : provider.format === "HTTP JSON"
              ? "globe"
              : "table",
        schema: binding.schema || provider.columns,
        rows: fixture?.rows || [],
        description: provider.description,
      };
    }
    function providerAt(id, version) {
      return [...state.providers, ...state.providerVersions].find(
        (p) => p.id === id && (version == null || p.version === Number(version)),
      );
    }
    function providerMatches(provider, search) {
      return `${provider.name} ${provider.description} ${provider.kind} ${provider.format}`
        .toLowerCase()
        .includes(search.toLowerCase());
    }
    function definitionUseCount(id) {
      return [...state.providers, ...state.providerVersions].filter((p) =>
        p.dependencies?.some((d) => d.id === id),
      ).length;
    }
    function definitionAt(id, version) {
      const current = state.definitions.find((d) => d.id === id);
      if (!version || current?.version === Number(version)) return current;
      const prior = state.snapshots.find(
        (s) => s.definitionId === id && s.version === Number(version),
      );
      return prior ? { ...current, ...prior, id } : null;
    }
    function catalogueProviders(search = "") {
      return state.providers.filter(
        (provider) =>
          providerMatches(provider, search) &&
          (state.providerFilter === "All" ||
          state.providerFilter === "Views"
            ? state.providerFilter === "All" || provider.kind === "View"
            : provider.capability === state.providerFilter) &&
          (state.catalogueConnector === "All" ||
            provider.format === state.catalogueConnector),
      );
    }
    function groups(search, compact = false) {
      const providers = compact ? state.providers.filter(p => providerMatches(p, search)) : catalogueProviders(search);
      const buckets = new Map();
      for (const provider of providers) {
        const label = provider.name.split(".").slice(0,-1).join(".") || "Providers";
        if (!buckets.has(label)) buckets.set(label, []);
        buckets.get(label).push(provider);
      }
      return { count: providers.length, groups: [...buckets.keys()].sort().map(group => {
        const entries = buckets.get(group);
        if (!compact) entries.sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
        const pages = Math.ceil(entries.length / 50);
        const page = Math.max(1, Math.min(Math.trunc(state.cataloguePages?.[group]) || 1, pages));
        return { group, count: entries.length, page, pages, slice: entries.slice((page-1)*50, page*50),
          ...(compact && {entries}) };
      }) };
    }

    return { groups, hydrateBinding, providerAt, definitionAt, definitionUseCount, catalogueProviders, providerMatches };
  }

  function createHierarchy(ports) {
    "use strict";
    const { state, scopeModel, namespaceResources, structureId, emptyNamespaceData, switchScope, persist, render, toast, initialDesignForNamespace, emptySession, C, restoreContext, captureScopedState, sessionRecord } = ports;
    function namespaceCounts(namespaceId) {
      const resources = namespaceResources(namespaceId);
      return {
        providers: resources.providers?.length || 0,
        connections: resources.connections?.length || 0,
        definitions: resources.definitions?.length || 0,
        runs: resources.runs?.length || 0,
      };
    }
    function sessionHasDraft(context) {
      return !!(
        context?.dirty ||
        context?.unapplied || context?.setup || context?.pendingStage ||
        context?.editorDraft ||
        context?.csvDraft
      );
    }
    function namespaceHasData(namespaceId) {
      if (
        Object.values(namespaceCounts(namespaceId)).some(
          (value) => value > 0,
        )
      )
        return true;
      return Object.values(scopeModel.sessions).some((session) =>
        sessionHasDraft(session.contexts[namespaceId]),
      );
    }
    function workspacePending(workspaceId) {
      return Object.values(
        scopeModel.sessions[workspaceId]?.contexts || {},
      ).filter(sessionHasDraft).length;
    }
    function deletionIssue(kind, id) {
      if (kind === "organisations") {
        if (scopeModel.organisations.length === 1)
          return "Keep at least one organisation.";
        if (
          scopeModel.namespaces
            .filter((item) => item.organisationId === id)
            .some((item) => namespaceHasData(item.id))
        )
          return "Contains namespace resources or pending drafts.";
      } else if (kind === "namespaces") {
        const item = scopeModel.namespaces.find((item) => item.id === id);
        if (item?.isDefault)
          return "Each organisation keeps its default namespace.";
        if (namespaceHasData(id))
          return "Contains resources or pending configuration drafts.";
      } else {
        const item = scopeModel.workspaces.find((item) => item.id === id);
        if (
          scopeModel.workspaces.filter(
            (workspace) =>
              workspace.organisationId === item?.organisationId,
          ).length === 1
        )
          return "Keep one design workspace, or remove the empty organisation.";
        if (workspacePending(id))
          return "Discard or save its pending drafts first.";
      }
      return "";
    }
    function newDefaultNamespace(organisationId) {
      const namespace = {
        id: structureId("namespace"),
        organisationId,
        name: "default",
        description: "Default resource namespace.",
        isDefault: true,
      };
      scopeModel.namespaces.push(namespace);
      scopeModel.namespaceData[namespace.id] = emptyNamespaceData();
      return namespace;
    }
    function saveStructureForm({name, description, namespaceId}) {
      const editor = state.hierarchyEditor, kind = editor.kind;
      Object.assign(editor, {name, description, namespaceId});
      if (!name || name.length > 100)
        throw Error("Enter a name of 1–100 characters.");
      const items = scopeModel[kind];
      if (
        items.some(
          (item) =>
            item.id !== editor.id &&
            item.name.toLowerCase() === name.toLowerCase() &&
            (kind === "organisations" ||
              item.organisationId === editor.organisationId),
        )
      )
        throw Error("That name is already used in this organisation.");
      if (editor.isDefault && name !== "default")
        throw Error("The default namespace keeps its name.");
      if (
        kind === "workspaces" &&
        !scopeModel.namespaces.some(
          (item) =>
            item.id === namespaceId &&
            item.organisationId === editor.organisationId,
        )
      )
        throw Error("Select a namespace owned by this organisation.");
      const existing = items.find((item) => item.id === editor.id),
        item = {
          ...(existing || {}),
          id: editor.id || structureId(kind),
          name,
          description,
          ...(kind === "organisations"
            ? {}
            : { organisationId: editor.organisationId }),
        };
      if (existing) Object.assign(existing, item);
      else items.push(item);
      if (kind === "organisations" && !existing) {
        const namespace = newDefaultNamespace(item.id),
          workspace = {
            id: structureId("workspace"),
            organisationId: item.id,
            name: "Design workspace",
            description: "Configuration editing session.",
          };
        scopeModel.workspaces.push(workspace);
        scopeModel.sessions[workspace.id] = {
          namespaceId: namespace.id,
          contexts: {},
        };
      }
      if (kind === "namespaces" && !existing)
        scopeModel.namespaceData[item.id] = emptyNamespaceData();
      if (kind === "workspaces") {
        const session =
          scopeModel.sessions[item.id] ||
          (scopeModel.sessions[item.id] = { contexts: {} });
        session.namespaceId = namespaceId;
      }
      state.hierarchyEditor = null;
      state.hierarchyError = "";
      if (
        kind === "workspaces" &&
        item.id === scopeModel.activeWorkspaceId &&
        namespaceId !== scopeModel.activeNamespaceId
      )
        switchScope({ workspaceId: item.id, namespaceId });
      else {
        persist();
        render();
      }
      toast("Structure saved.");
    }
    function discardWorkspace(workspaceId) {
      const session = scopeModel.sessions[workspaceId];
      for (const namespaceId of Object.keys(session.contexts)) {
        const snapshot = initialDesignForNamespace(namespaceId);
        session.contexts[namespaceId] = {
          ...emptySession(),
          savedRevision: C.clone(snapshot),
          draft: C.clone(snapshot),
        };
      }
      if (workspaceId === scopeModel.activeWorkspaceId)
        restoreContext(
          workspaceId,
          scopeModel.activeNamespaceId,
          "hierarchy",
        );
    }
    function deleteStructure() {
      const review = state.hierarchyDelete;
      captureScopedState();
      if (!review) throw Error("Review the removal first.");
      const kind = review.discard ? "workspaces" : review.kind;
      const current = scopeModel[kind].find(item => item.id === review.id);
      if (!current || current.name !== review.name) throw Error("The selected item changed. Review it again.");
      if (!review.discard) {
        const reason = deletionIssue(kind, review.id);
        if (reason) throw Error(reason);
      }
      if (review.discard) {
        discardWorkspace(review.id);
        state.hierarchyDelete = null;
        persist();
        render();
        return;
      }
      // Reviewed only when Delete was enabled (no deletion issue); the
      // review closes when the context changes.
      let fallbackWorkspace = scopeModel.activeWorkspaceId,
        fallbackNamespace = scopeModel.activeNamespaceId;
      if (review.kind === "organisations") {
        const namespaces = scopeModel.namespaces.filter(
            (item) => item.organisationId === review.id,
          ),
          workspaces = scopeModel.workspaces.filter(
            (item) => item.organisationId === review.id,
          );
        scopeModel.organisations = scopeModel.organisations.filter(
          (item) => item.id !== review.id,
        );
        scopeModel.namespaces = scopeModel.namespaces.filter(
          (item) => item.organisationId !== review.id,
        );
        scopeModel.workspaces = scopeModel.workspaces.filter(
          (item) => item.organisationId !== review.id,
        );
        for (const item of namespaces)
          delete scopeModel.namespaceData[item.id];
        for (const item of workspaces) {
          delete scopeModel.sessions[item.id];
        }
        if (scopeModel.activeOrganisationId === review.id) {
          fallbackWorkspace = scopeModel.workspaces[0].id;
          fallbackNamespace =
            scopeModel.sessions[fallbackWorkspace]?.namespaceId;
        }
      } else if (review.kind === "namespaces") {
        const namespace = scopeModel.namespaces.find(
            (item) => item.id === review.id,
          ),
          fallback = scopeModel.namespaces.find(
            (item) =>
              item.organisationId === namespace.organisationId &&
              item.isDefault,
          );
        scopeModel.namespaces = scopeModel.namespaces.filter(
          (item) => item.id !== review.id,
        );
        delete scopeModel.namespaceData[review.id];
        for (const session of Object.values(scopeModel.sessions)) {
          delete session.contexts[review.id];
          if (session.namespaceId === review.id)
            session.namespaceId = fallback.id;
        }
        if (fallbackNamespace === review.id)
          fallbackNamespace = fallback.id;
      } else {
        const workspace = scopeModel.workspaces.find(
          (item) => item.id === review.id,
        );
        scopeModel.workspaces = scopeModel.workspaces.filter(
          (item) => item.id !== review.id,
        );
        delete scopeModel.sessions[review.id];
        if (fallbackWorkspace === review.id) {
          fallbackWorkspace = scopeModel.workspaces.find(
            (item) => item.organisationId === workspace.organisationId,
          ).id;
          fallbackNamespace =
            scopeModel.sessions[fallbackWorkspace]?.namespaceId;
        }
      }
      restoreContext(fallbackWorkspace, fallbackNamespace, "hierarchy");
      state.hierarchyDelete = null;
      persist();
      render();
      toast("Structure removed.");
    }
    function structureAction(action, args) {
      if (
        ![
          "manage-structure",
          "structure-new",
          "structure-edit",
          "structure-open",
          "structure-delete",
          "structure-discard",
          "structure-confirm-delete",
          "structure-save",
          "structure-cancel",
          "structure-tree-toggle",
        ].includes(action)
      )
        return false;
      state.hierarchyError = "";
      try {
        if (action === "structure-tree-toggle") {
          const collapsed = (state.structureTreeCollapsed ||= {});
          collapsed[args.key] = !collapsed[args.key];
          render();
          return true;
        }
        if (action === "manage-structure") {
          captureScopedState();
          state.hierarchyPage = args.kind || "organisations";
          state.hierarchyEditor = null;
          state.hierarchyDelete = null;
          state.view = "hierarchy";
          render();
          return true;
        }
        const kind =
            args.kind || state.hierarchyPage,
          id = args.id;
        if (action === "structure-new" || action === "structure-edit") {
          // Edit is offered for listed structures.
          const item = id
            ? scopeModel[kind].find((item) => item.id === id)
            : null;
          state.hierarchyEditor = {
            kind,
            id: item?.id,
            name: item?.name || "",
            description: item?.description || "",
            organisationId:
              item?.organisationId || scopeModel.activeOrganisationId,
            isDefault: !!item?.isDefault,
            namespaceId: item
              ? scopeModel.sessions[item.id]?.namespaceId
              : scopeModel.activeNamespaceId,
          };
          state.hierarchyDelete = null;
          render();
          return true;
        }
        if (action === "structure-open") {
          // The tree lists every organisation's namespaces and
          // workspaces, so opening one also switches to its owner.
          const owner = scopeModel[kind]?.find(
              (item) => item.id === id,
            )?.organisationId,
            organisationId =
              owner && owner !== scopeModel.activeOrganisationId
                ? owner
                : undefined;
          if (kind === "organisations") switchScope({ organisationId: id });
          else if (kind === "namespaces")
            switchScope({ organisationId, namespaceId: id });
          else {
            switchScope({ organisationId, workspaceId: id });
            const context = sessionRecord();
            state.view = ["configuration", "csv"].includes(context.view)
              ? context.view
              : "workspace";
            persist();
            render();
          }
          return true;
        }
        if (action === "structure-save") {
          saveStructureForm(args);
          return true;
        }
        if (action === "structure-cancel") {
          state.hierarchyEditor = null;
          state.hierarchyDelete = null;
          render();
          return true;
        }
        if (action === "structure-discard") {
          const item = scopeModel.workspaces.find((item) => item.id === id);
          state.hierarchyDelete = { discard: true, id, name: item.name };
          render();
          return true;
        }
        if (action === "structure-delete") {
          // Delete is disabled while deletionIssue() reports a reason.
          const item = scopeModel[kind].find((item) => item.id === id);
          state.hierarchyDelete = { kind, id, name: item.name };
          render();
          return true;
        }
        if (action === "structure-confirm-delete") {
          deleteStructure();
          return true;
        }
      } catch (error) {
        state.hierarchyError = error.message;
        render();
      }
      return true;
    }

    return { namespaceCounts, sessionHasDraft, namespaceHasData, workspacePending, deletionIssue, structureAction, deleteStructure };
  }

  function createWorkspaces(ports) {
    "use strict";
    const {
      scopeModel, hydrateBinding, state, contexts, designSnapshot, sessionStateKeys, C,
      scopedResourceKeys, saved, emptyDesign, sessionRecord, namespaceResources, operations, emptyNamespaceData,
      restoreSQL, ENGINES, seedStageConfigurations, configurationContext, capConfiguredResult, configuredStage, stampPreview,
      CF, closeModal, render, assertOwner, persistence
    } = ports;
    function activeOrganisation() {
      return scopeModel.organisations.find(
        (item) => item.id === scopeModel.activeOrganisationId,
      );
    }
    function activeNamespace() {
      return scopeModel.namespaces.find(
        (item) => item.id === scopeModel.activeNamespaceId,
      );
    }
    function activeDesignWorkspace() {
      return scopeModel.workspaces.find(
        (item) => item.id === scopeModel.activeWorkspaceId,
      );
    }
    function restoreEditor(editor) {
      if (!editor) return null;
      const restored = { raw: "", rawTable: null, preview: null, serialized: "", ...editor };
      if (editor.bindings) restored.bindings = editor.bindings.map(hydrateBinding);
      if (editor.returnTo) restored.returnTo = restoreEditor(editor.returnTo);
      return restored;
    }
    function captureScopedState() {
      const { dirty, lastSaved, configEditor, csvEditor, view, providerSamples, csvSamples } = state;
      contexts.capture({
        revision: ports.savedRevision, draft: designSnapshot(), dirty, lastSaved,
        preferences: Object.fromEntries(sessionStateKeys.map(key => [key, C.clone(state[key] ?? null)])),
        resources: Object.fromEntries(scopedResourceKeys.map(key => [key, state[key]])),
        live: { configEditor, csvEditor, view, providerSamples, csvSamples },
      });
    }
    function initialiseScopedState() {
      for (const key of sessionStateKeys)
        if (saved?._preferences?.[key] != null)
          state[key] = C.clone(saved._preferences[key]);
      ports.savedRevision = Object.fromEntries(
        [...Object.keys(emptyDesign()), "note", "operationSettings"]
          .filter((key) => ports.savedRevision[key] !== undefined)
          .map((key) => [key, C.clone(ports.savedRevision[key])]),
      );
      ports.savedRevision = {
        ...designSnapshot(),
        ...ports.savedRevision,
        organisationId: scopeModel.activeOrganisationId,
        namespaceId: scopeModel.activeNamespaceId,
      };
      if (state.version > 0 && state.stages.length && state.pipelineId) {
        let pipeline = state.definitions.find(
          (item) =>
            item.id === state.pipelineId && item.kind === "Pipeline",
        );
        if (!pipeline) {
          pipeline = {
            id: state.pipelineId,
            name: ports.savedRevision.name,
            kind: "Pipeline",
            version: ports.savedRevision.version,
            icon: "workflow",
            description: "Migrated saved pipeline.",
          };
          state.definitions.push(pipeline);
        }
        if (!pipeline.content)
          pipeline.content = JSON.stringify(ports.savedRevision, null, 2);
      }
      const pending = sessionRecord().unapplied;
      if (pending && pending.pipeline === state.pipelineId && state.stages.some(s => s.id === pending.editor.inlineStage)) {
        state.configEditor = { raw: "", rawTable: null, preview: null, ...pending.editor };
        state.selectedStage = pending.editor.inlineStage;
      }
      if (saved?._editorDraft) state.configEditor = restoreEditor(saved._editorDraft);
      if (saved?._csvDraft) {
        state.csvEditor = {
          text: "",
          selection: null,
          preview: null,
          file: null,
          ...saved._csvDraft,
          step: 1,
        };
      }
      if (saved?._view === "configuration" && state.configEditor)
        state.view = "configuration";
      else if (saved?._view === "csv" && state.csvEditor)
        state.view = "csv";
      captureScopedState();
    }
    function initialDesignForNamespace(namespaceId) {
      const pipeline = namespaceResources(namespaceId).definitions?.find(
        (item) => item.kind === "Pipeline" && item.content,
      );
      if (pipeline) {
        try {
          const snapshot = JSON.parse(pipeline.content);
          if (snapshot.stages?.length)
            return {
              ...snapshot,
              pipelineId: pipeline.id,
              name: pipeline.name,
              version: pipeline.version,
            };
        } catch (_) {
          /* Report invalid definitions when explicitly opened. */
        }
      }
      return emptyDesign();
    }
    function restoreContext(workspaceId, namespaceId, keepView) {
      const context = contexts.activate(workspaceId, namespaceId, initialDesignForNamespace),
        document = context.draft || context.savedRevision || emptyDesign(),
        resources = namespaceResources(namespaceId);
      operations.cancelAll();
      for (const key of scopedResourceKeys)
        state[key] = resources[key] ?? emptyNamespaceData()[key];
      state.pipelineSettings = document.operationSettings;
      for (const key of [
        "name",
        "version",
        "pipelineId",
        "stages",
        "output",
        "finalResult",
      ])
        state[key] = C.clone(document[key] ?? emptyDesign()[key]);
      restoreSQL(document.sql);
      state.engine = ENGINES.includes(document.engine)
        ? document.engine
        : ENGINES.includes(context.preferences?.engine)
          ? context.preferences.engine
          : "DuckDB";
      state.sources = C.clone(document.bindings || []).map(hydrateBinding);
      ports.savedRevision = C.clone(context.savedRevision || emptyDesign());
      state.dirty = !!context.dirty;
      state.lastSaved = context.lastSaved || null;
      const preferences = {
        minimumUnits: 0,
        selectedStage:
          state.stages.find((item) => item.kind === "SQL query")?.id ||
          state.stages[0]?.id ||
          "",
        editorMode: "sql",
        resultTab: "results",
        explorerTab: "providers",
        providerSearch: "",
        providerFilter: "All",
        librarySearch: "",
        libraryFilter: "All",
        sourceSearch: "",
        sourceFilter: "",
        catalogueMode: "cards",
        catalogueConnector: "All",
        catalogueCollapsed: {},
        cataloguePages: {},
        browserCollapsed: {},
        browserWidth: null,
        connectionMode: "cards",
        ...context.preferences,
      };
      for (const key of sessionStateKeys)
        state[key] = C.clone(preferences[key]);
      const editors = contexts.transient();
      state.providerSamples = editors?.providerSamples || {};
      state.csvSamples = editors?.csvSamples || {};
      state.configEditor = editors?.configEditor || restoreEditor(context.editorDraft);
      state.csvEditor =
        editors?.csvEditor ||
        (context.csvDraft
          ? {
              text: "",
              selection: null,
              preview: null,
              file: null,
              ...context.csvDraft,
              step: 1,
            }
          : null);
      state.running = null;
      state.checked = false;
      state.modal = null;
      state.hierarchyEditor = null;
      state.hierarchyDelete = null;
      state.hierarchyError = "";
      state.expanded = {};
      state.view = keepView || editors?.view || context.view || "workspace";
      if (
        (state.view === "configuration" && !state.configEditor) ||
        (state.view === "csv" && !state.csvEditor)
      )
        state.view = "workspace";
      seedStageConfigurations();
      state.result = null;
      state.preview = null;
      state.resultSort = null;
      if (state.stages.length) {
        try {
          const index = state.stages.findIndex(
            (item) => item.id === state.selectedStage,
          );
          const execution = configurationContext();
          state.result = capConfiguredResult(
            configuredStage(index < 0 ? 0 : index, execution),
            execution,
          );
          stampPreview("Opening sample", state.stages[Math.max(0, index)].output);
        } catch (error) {
          state.result = CF.failure(error.message);
        }
      }
    }
    function switchScope(values) {
      captureScopedState();
      let organisationId =
        values.organisationId || scopeModel.activeOrganisationId;
      const workspaceId =
        values.workspaceId ||
        (values.organisationId
          ? scopeModel.workspaces.find(
              (item) => item.organisationId === organisationId,
            )?.id
          : scopeModel.activeWorkspaceId);
      const workspace = scopeModel.workspaces.find(
        (item) => item.id === workspaceId,
      );
      if (!workspace || workspace.organisationId !== organisationId)
        throw Error(
          "Choose a design workspace owned by this organisation.",
        );
      const namespaceId =
        values.namespaceId ||
        scopeModel.sessions[workspaceId]?.namespaceId ||
        scopeModel.namespaces.find(
          (item) =>
            item.organisationId === organisationId &&
            item.name === "default",
        )?.id;
      let keepView = [
        "providers",
        "catalog",
        "sources",
        "pipelines",
        "runs",
        "workspace",
        "hierarchy",
      ].includes(state.view)
        ? state.view
        : null;
      const targetContext =
        contexts.lookup(workspaceId, namespaceId);
      if (
        keepView !== "hierarchy" &&
        ((targetContext?.view === "configuration" &&
          targetContext.editorDraft) ||
          (targetContext?.view === "csv" && targetContext.csvDraft))
      )
        keepView = null;
      closeModal();
      restoreContext(workspaceId, namespaceId, keepView);
      persist();
      render();
    }
    function assertNamespaceSnapshot(document) {
      assertOwner(document, scopeModel.activeOrganisationId, scopeModel.activeNamespaceId);
    }
    function persist() {
      captureScopedState();
      return persistence.save({
        ...ports.savedRevision,
        structure: scopeModel,
        operationSettings: state.pipelineSettings || state.operationSettings,
        engine: state.engine,
        minimumUnits: state.minimumUnits,
        providers: state.providers,
        providerVersions: state.providerVersions,
        connections: state.connections,
        definitions: state.definitions,
        runs: state.runs,
        snapshots: state.snapshots,
        lastSaved: state.lastSaved,
        session: state.session,
      });
    }

    return {
      activeOrganisation, activeNamespace, activeDesignWorkspace, restoreEditor, captureScopedState, initialiseScopedState,
      initialDesignForNamespace, restoreContext, switchScope, assertNamespaceSnapshot, persist
    };
  }

  // Pipeline drafts and configuration

  function createDrafts(ports) {
    "use strict";
    const {
      state, inputs, invalidatePreview, persist, refreshBadge, refreshInputs, toast, CF,
      queryInputNames, seedStageConfigurations, sessionRecord, emptyDesign, uniqueId, designSnapshot, navigate,
      editorRecord, openModal, restoreEditor, openConfiguration, C, D, updateConfiguration,
      render, pipelineSnapshot, restoreSQL, ENGINES, hydrateBinding, loadDefinitionConfiguration, rememberScroll,
      saveConfiguration, focusInlineError
    } = ports;
    function insertSQL(value, start, end, text) {
      return { sql: value.slice(0, start) + text + value.slice(end), caret: start + text.length };
    }
    function markDirty() {
      state.dirty = true;
      invalidatePreview();
      state.checked = false;
      persist();
      // Edits that do not re-render (typing SQL, a dialog open) still
      // update the heading.
        refreshBadge();
    }
    function stageSQL(stage = ports.selected()) {
      return stage.sql;
    }
    function setStageSQL(sql, stage = ports.selected()) {
      stage.sql = sql;
      markDirty();
        refreshInputs(stage);
    }
    function sqlQueryStage(warning) {
      const stage =
        ports.selected()?.kind === "SQL query"
          ? ports.selected()
          : state.stages.find((s) => s.kind === "SQL query");
      if (!stage) toast(warning, "warning");
      return stage;
    }
    function renameDatasetReferences(sql, oldName, newName) {
      let tokens;
      try {
        tokens = CF.tokenize(sql);
      } catch (_) {
        return sql;
      }
      const quoteName = (name) =>
        /^[A-Za-z_]\w*$/.test(name)
          ? name
          : '"' + name.replace(/"/g, '""') + '"';
      const clauses = new Set([
        "ON", "INNER", "LEFT", "RIGHT", "FULL", "OUTER", "JOIN", "WHERE",
        "GROUP", "HAVING", "ORDER", "LIMIT", "UNION",
      ]);
      const edits = [];
      tokens.forEach((token, i) => {
        const previous = tokens[i - 1];
        if (
          previous?.type !== "word" ||
          !["FROM", "JOIN"].includes(String(previous.value).toUpperCase()) ||
          !["word", "identifier"].includes(token.type) ||
          token.value !== oldName
        )
          return;
        const next = tokens[i + 1];
        const aliased =
          next &&
          (next.type === "identifier" ||
            (next.type === "word" &&
              (String(next.value).toUpperCase() === "AS" ||
                !clauses.has(String(next.value).toUpperCase()))));
        edits.push([
          token.pos,
          token.end,
          quoteName(newName) + (aliased ? "" : " AS " + quoteName(oldName)),
        ]);
      });
      for (const [start, end, text] of edits.reverse())
        sql = sql.slice(0, start) + text + sql.slice(end);
      return sql;
    }
    function applyResultRename(stages, index, oldName, newName) {
      const changed = [];
      if (!oldName || oldName === newName) return changed;
      for (const stage of stages.slice(index + 1)) {
        for (const key of [
          "input",
          "leftInput",
          "rightInput",
          "leftDataset",
          "rightDataset",
          "right",
        ])
          if (stage[key] === oldName) stage[key] = newName;
        if (Array.isArray(stage.inputs))
          stage.inputs = stage.inputs.map((name) =>
            name === oldName ? newName : name,
          );
        if (stage.kind !== "SQL query") continue;
        const before = stage.sql;
        const after = renameDatasetReferences(before, oldName, newName);
        if (after === before) continue;
        stage.sql = after;
        changed.push({ stage: stage.name, sql: after });
      }
      return changed;
    }
    function reads(stage, bindings = state.sources) {
      return inputs(stage, bindings, "editing");
    }
    function consumers(stage) {
      return state.stages.filter(s => s !== stage && reads(s).includes(stage.output));
    }
    function relink() {
      seedStageConfigurations();
    }
    function directStages(b) {
      return [
        { id: "load", name: "Read input", kind: "Source", icon: "file", version: 1,
          bindingId: b.id, input: b.name, output: "InputRows" },
        { id: "output", name: "Prepare output", kind: "Output", icon: "upload", version: 1,
          input: "InputRows", output: "OutputResult" },
      ];
    }
    function startGuided() {
      const context = sessionRecord();
      delete context.latestReader;
      context.setup = { step: 1, paused: false };
      Object.assign(state, emptyDesign(), {
        pipelineId: uniqueId("pipeline-current-"), sources: [], configEditor: null,
        result: null, preview: null, dirty: false, lastSaved: null, providerFilter: "Read", providerSearch: "", catalogueConnector: "All",
      });
      ports.savedRevision = designSnapshot();
      navigate("providers");
    }
    function guideStep(step) {
      const setup = sessionRecord().setup;
      if (setup && !setup.paused) setup.step = step;
    }
    function setupAction(action, args) {
      const context = sessionRecord(), setup = context.setup;
      if (action === "park-edits") {
        const e = state.configEditor;
        context.pendingStage = { id: uniqueId("parked-"), pipeline: state.pipelineId, editor: { ...editorRecord(e), section: e.section } };
        delete context.unapplied;
        state.configEditor = null;
        navigate("pipelines");
      } else if (action === "resume-edits") {
        const e = context.pendingStage.editor;
        state.selectedStage = e.inlineStage;
        state.configEditor = { raw:"", rawTable:null, preview:null, ...e };
        delete context.pendingStage;
        navigate("workspace");
      } else if (action === "setup-start") {
        if (state.dirty) openModal("unsaved-pipeline", { next: "guided" });
        else startGuided();
      } else if (setup && ["setup-pause","setup-direct"].includes(action)) {
        setup.paused = true;
        if (["configuration", "csv"].includes(state.view)) {
          setup.returnView = state.view;
          setup.editor = editorRecord(state.view === "csv" ? state.csvEditor : state.configEditor);
          ports.pausedEditors.set(setup, state.view === "csv" ? state.csvEditor : state.configEditor);
          if (state.view === "configuration") setup.editor.section = state.configEditor.section;
        }
        navigate(action === "setup-pause" ? "pipelines" : state.stages.length ? "workspace" : "providers");
      } else if (setup && action === "setup-step") {
        const step = Number(args.step);
        setup.paused = false;
        setup.step = step;
        if (setup.returnView) {
          const view = setup.returnView;
          const existing = ports.pausedEditors.get(setup);
          ports.pausedEditors.delete(setup);
          if (view === "csv") state.csvEditor = existing || { ...setup.editor, error: "Reload your sample to continue.", step: 1, text: "", selection: null, preview: null, file: null };
          else state.configEditor = existing || restoreEditor(setup.editor);
          delete setup.returnView;
          delete setup.editor;
          navigate(view);
        } else if (step <= 2 || !state.sources.length) navigate("providers");
        else if (step === 3) {
          const binding = state.sources.find(b => b.id === setup.bindingId) || state.sources[0];
          openConfiguration("binding", { bindingId: binding.id });
        } else if (step === 5) openConfiguration("output");
        else navigate("workspace");
      } else return false;
      return true;
    }
    function replaceSQL(stage, sql, inputs, parameters) {
      if (state.configEditor?.inline && state.configEditor.dirty)
        return toast("Apply or revert the pending stage edits first.", "warning");
      openModal("replacement", {
        title: "Replace SQL in " + stage.name + "?",
        message: "This replaces the entire query, its input list and " + (stage.parameters?.length || 0) + " parameters. New query: " + sql,
        change: { kind: "sql", stageId: stage.id, sql, inputs: C.clone(inputs), parameters: C.clone(parameters) },
      });
    }
    function applyReplacement(change) {
      if (change.kind === "sql") {
        const stage = state.stages.find(item => item.id === change.stageId);
        if (!stage) return;
        const prior = C.clone(stage);
        stage.inputs = change.inputs;
        stage.parameters = change.parameters;
        state.selectedStage = stage.id;
        state.editorMode = "sql";
        state.explorerTab = "pipeline";
        setStageSQL(change.sql, stage);
        ports.undoEdit = { stage, revision: state.revision, restore() {
          delete stage.inputs;
          Object.assign(stage, prior);
          setStageSQL(prior.sql, stage);
        }};
        navigate("workspace");
        if (change.sql === D.sql) toast("Sample SQL restored.");
        return;
      }
      const e = state.configEditor;
      if (change.kind === "nullable") {
        const original = C.clone(e.fields);
        for (const field of e.fields) if (change.ids.includes(ports.fieldId(field))) field.nullable = true;
        e.dirty = true;
        e.preview = null;
        if (e.inline) invalidatePreview();
        ports.undoEdit = { editor: e, restore() { e.fields = original; e.preview = null; } };
      } else if (change.kind === "field") {
        const prior = C.clone(e);
        updateConfiguration(change, "change");
        ports.undoEdit = { editor: e, prior, restore() {
          state.configEditor = prior;
          if (state.view === "csv") state.view = "configuration";
        }};
      }
      render();
    }
    function openSavedPipeline(id) {
      // Opened from the Pipelines list.
      const definition = state.definitions.find((d) => d.id === id);
      if (id !== state.pipelineId || !state.stages.length) {
          delete sessionRecord().setup;
          delete sessionRecord().pendingStage;
        const snapshot = pipelineSnapshot(definition);
        state.name = definition.name;
        state.version = definition.version;
        state.pipelineId = definition.id;
        state.stages = C.clone(snapshot.stages);
        restoreSQL(snapshot.sql);
        state.output = C.clone(snapshot.output || emptyDesign().output);
        state.pipelineSettings = snapshot.operationSettings;
        state.finalResult = snapshot.finalResult ?? null;
        if (ENGINES.includes(snapshot.engine)) state.engine = snapshot.engine;
        state.sources = C.clone(snapshot.bindings || []).map(hydrateBinding);
        seedStageConfigurations();
        state.selectedStage =
          state.stages.find((s) => s.kind === "SQL query")?.id ||
          state.stages[0]?.id;
        state.result = null;
        state.preview = null;
        state.dirty = false;
        state.lastSaved = null;
        ports.savedRevision = C.clone({
          ...snapshot,
          pipelineId: definition.id,
          name: definition.name,
          version: definition.version,
        });
        persist();
      }
      navigate("workspace");
    }
    function continuePipeline(next, id) {
      try {
        if (next === "guided") return startGuided();
        if (next === "open") openSavedPipeline(id);
        else if (next === "configure") {
          const definition = state.definitions.find((d) => d.id === id);
          if (definition) loadDefinitionConfiguration(definition);
        } else openConfiguration("pipeline", { isNew: true });
      } catch (error) {
        toast(error.message, "warning");
      }
    }
    function applyInlineEditor() {
      const e = state.configEditor;
      const stage = state.stages.find((s) => s.id === e.stageId);
      if (stage) {
        if (e.name === e.base?.name) e.name = stage.name;
        if (e.output === e.base?.output) e.output = stage.output;
        // SQL is edited on the SQL tab. A reusable query loaded on the
        // Inputs and result tab replaces it, so keep that one.
        const sql = stageSQL(stage);
        if (e.kind === "query" && e.settings.sql === e.base?.sql && sql !== e.settings.sql) {
          e.settings.sql = sql;
          if (JSON.stringify(e.settings.inputs) === JSON.stringify(e.base?.inputs))
            e.settings.inputs = queryInputNames(sql);
        }
      }
      // Not dirty while saving, so the render after a successful save
      // rebuilds the editor from the updated stage.
      e.dirty = false;
      const restoreScroll = rememberScroll();
      try {
        saveConfiguration();
        // Saving checks the configuration with a preview first; a failed
        // check leaves the stage unchanged (and nothing re-rendered), so
        // keep the edits.
        if (e.preview && !e.preview.ok) throw Error(e.error);
        restoreScroll();
        return true;
      } catch (error) {
        e.dirty = true;
        e.error = error.message;
        render();
        focusInlineError();
        toast("Fix the stage configuration first: " + error.message, "warning");
        return false;
      }
    }
    function pipelineChanges(previous) {
      const draft = designSnapshot();
      const changed = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
      const changes = [];
      for (const [key, label] of Object.entries({
        name: "Name", bindings: "Input bindings", finalResult: "Final result", output: "Destination and mapping", engine: "Engine", operationSettings: "Execution limits",
      })) if (changed(previous[key], draft[key])) changes.push(label);
      for (const [i, stage] of draft.stages.entries()) {
        const at = previous.stages.findIndex(s => s.id === stage.id);
        if (at < 0) changes.push("Added " + stage.name);
        else if (changed(previous.stages[at], stage) || i !== at) {
          const fields = [...new Set([...Object.keys(previous.stages[at]), ...Object.keys(stage)])]
            .filter(k => changed(previous.stages[at][k], stage[k]));
          if (at !== i) fields.push("position");
          changes.push(stage.name + " (" + fields.join(", ") + ")");
        }
      }
      for (const stage of previous.stages)
        if (!draft.stages.some(s => s.id === stage.id)) changes.push("Removed " + stage.name);
      return changes.length ? changes.join(" · ") : "No configuration changes";
    }

    return {
      markDirty, stageSQL, setStageSQL, sqlQueryStage, renameDatasetReferences, applyResultRename,
      reads, consumers, relink, directStages, startGuided, guideStep,
      setupAction, replaceSQL, applyReplacement, openSavedPipeline, continuePipeline, applyInlineEditor,
      pipelineChanges, insertSQL
    };
  }

  function createEditors(ports) {
    "use strict";
    const {
      state, C, configurationContext, resolveConfiguredData, scopeModel, closeModal, render,
      openCsvWorkspace, D, definitionAt, CF, legacyExposureMapping, queryInputNames, hydrateBinding,
      ENGINES, seedStageConfigurations, directStages, stageSQL, defaultOperationSettings, compatibleConnection, defaultJoinProjection,
      uniqueId, assertNamespaceSnapshot, runSamplePreview, sourcePreviewBudget, prepareConfiguredOutput, bindingTable, configuredStage,
      openSampleWorkspace, providerAt, guideStep, openModal, emptyDesign, sessionRecord, persist,
      continuePipeline, toast, saveConfiguration, applyInlineEditor, invalidatePreview, navigate, focusSection,
      operations, configSourceColumns, configSafeInput, focusMoved, download, joinHelpOpen, applyResultRename,
      refreshGrid, refreshInlineApply, designSnapshot
    } = ports;
    const INLINE_KIND = {
      Transform: "transform",
      Validation: "validation",
      Join: "join",
      "SQL query": "query",
      Output: "output",
      // A Source stage edits the input binding it reads.
      Source: "binding",
    };
    // The inline editor follows the selected stage. Without unapplied
    // edits it is rebuilt from the stage, so it always shows the stage's
    // current configuration.
    function inlineEditor(s) {
      const kind = INLINE_KIND[s.kind],
        current = state.configEditor,
        same =
          current?.inline &&
          current.kind === kind &&
          current.inlineStage === s.id &&
          (kind !== "binding" || current.bindingId === s.bindingId);
      if (same && current.dirty) return current;
      const section = same
          ? current.section
          : kind === "binding"
            ? "input"
            : "settings",
        error = same ? current.error : "";
      try {
        if (kind === "output") openConfiguration("output", { inline: true });
        else if (kind === "binding") {
          if (!state.sources.some((b) => b.id === s.bindingId))
            throw Error("Select an input binding.");
          openConfiguration("binding", { bindingId: s.bindingId, inline: true });
        } else openConfiguration("stage", { stageId: s.id, inline: true });
      } catch (failure) {
        return null;
      }
      const e = state.configEditor;
      e.inlineStage = s.id;
      e.section = section;
      e.error = error;
      e.base = {
        name: s.name,
        output: s.output,
        sql: e.settings?.sql,
        inputs: C.clone(e.settings?.inputs || []),
      };
      if (section === "fields") {
        try {
          ensureConfigurationFields();
        } catch (_) {}
      }
      return e;
    }
    function editorDataChoices() {
      const end = state.configEditor?.stageId
        ? state.stages.findIndex((s) => s.id === state.configEditor.stageId)
        : state.stages.length;
      return [
        ...state.sources.map((b) => ({
          name: b.name,
          label: b.name + " · input",
        })),
        ...state.stages
          .slice(0, end)
          .filter((s) => s.kind !== "Output")
          .map((s) => ({
            name: s.output,
            label: s.output + " · " + s.name,
          })),
      ];
    }
    function editorInput(name, context = configurationContext()) {
      const before = state.configEditor?.stageId
        ? state.stages.findIndex((s) => s.id === state.configEditor.stageId)
        : state.stages.length;
      return resolveConfiguredData(
        name,
        context,
        undefined,
        undefined,
        before,
      );
    }
    function configurationDefaults(format = "JSON") {
      return {
        format,
        member: format === "HTTP JSON" ? "data" : "",
        rootName: "records",
        rowName: "record",
        namespaceURI: "",
        firstRecord: 1,
        lastRecord: "",
        readMode: "table",
        schema: "",
        table: "positions",
        query: "SELECT * FROM positions WHERE units >= ?",
        parameters: [],
        endpoint: "https://example.invalid/fx-rates",
        queryParams: [],
        headers: [{ name: "Accept", value: "application/json" }],
        credentialRef: "",
        connectTimeout: 10000,
        readTimeout: 30000,
        status: 200,
        contentType: "application/json",
        encoding: "UTF-8",
      };
    }
    function openConfiguration(kind, options = {}) {
      const choices = [
        ...state.sources.map((b) => b.name),
        ...state.stages
          .filter((s) => s.kind !== "Output")
          .map((s) => s.output),
      ];
      let editor = {
        kind,
        from: state.view,
        section: "settings",
        name: "",
        description: "",
        input: choices[0] || "",
        settings: {},
        fields: [],
        rules: [],
        keys: [],
        projection: [],
        parameters: [],
        raw: "",
        rawTable: null,
        preview: null,
        serialized: "",
        sampleKey: null,
        error: "",
        message: "",
        dirty: false,
        ...options,
        ownerScope: {
          organisationId: scopeModel.activeOrganisationId,
          namespaceId: scopeModel.activeNamespaceId,
        },
      };
      const initialize = {
        provider, stage, output, connection, runtime, binding,
        schema: definition, mapping: definition, transform: definition, validation: definition,
        join: definition, query: definition, pipeline: definition,
      }[kind];
      if (initialize?.() === false || kind === "stage") return;
      if (options.stageId) stageValues();
      if (
        options.returnTo &&
        (state.view === "configuration" || options.returnTo.inline)
      )
        editor.returnTo = options.returnTo;
      if (options.inline) {
        // Option A: the stage editor holds this configuration.
        state.configEditor = editor;
        return;
      }
      closeModal();
      state.configEditor = editor;
      state.view = "configuration";
      render();

      function provider() {
        const p = options.provider;
        const format = p?.format || options.format || "JSON";
        if (format === "CSV") {
          openCsvWorkspace(p);
          return false;
        }
        const saved = p?.sourceConfiguration;
        editor = {
          ...editor,
          providerId: p?.id,
          baseProviderVersion: state.providers.find(
            (item) => item.id === p?.id,
          )?.version,
          name: p ? p.name : "",
          description: p?.description || "",
          format,
          settings: {
            ...configurationDefaults(format),
            ...(saved?.settings || {}),
          },
          fields: C.clone(saved?.mapping || []),
          fileName:
            saved?.fileName ||
            p?.parameters.find((p) => p.name === "file")?.defaultValue ||
            "",
          sampleKey: saved?.sampleKey || null,
        };
        const sample =
          state.providerSamples[p?.id + "@" + p?.version] ||
          (editor.sampleKey
            ? D.configurationSamples[editor.sampleKey]
            : null);
        if (sample) editor.raw = sample.text;
        if (!saved && p?.fixtureId) {
          const source = D.sources.find((s) => s.id === p.fixtureId);
          editor.raw = JSON.stringify(
            source.rows.map(({ _ordinal, ...r }) => r),
            null,
            2,
          );
          editor.sampleKey = null;
          editor.settings.member = "";
          editor.fileName = source.display;
        }
        editor.parameters = C.clone(saved?.settings.parameters || []).map(
          (parameter) => ({
            ...parameter,
            value:
              sample?.captureParameters?.find(
                (p) => p.name === parameter.name,
              )?.value ??
              parameter.defaultValue ??
              "",
          }),
        );
      }
      function definition() {
        const definition =
          options.definition ||
          (kind === "query" && options.provider?.queryRef
            ? definitionAt(
                options.provider.queryRef.id,
                options.provider.queryRef.version,
              )
            : null);
        if (definition) {
          editor.definitionId = definition.id;
          editor.baseDefinitionVersion = state.definitions.find(
            (item) => item.id === definition.id,
          )?.version;
          editor.name = definition.name;
          editor.description = definition.description;
        }
        if (kind === "schema") {
          editor.input = "";
          editor.fields = definition
            ? CF.schemaFromDefinition(definition).map((f) => ({
                ...f,
                include: true,
                source: f.name,
              }))
            : [];
        }
        if (kind === "mapping") {
          editor.fields = C.clone(
            definition?.mapping ||
              (definition?.id === "output-mapping"
                ? legacyExposureMapping()
                : []),
          );
          if (definition?.id === "output-mapping")
            editor.input =
              state.stages.find((s) => s.kind === "Output")?.input ||
              editor.input;
        }
        if (kind === "transform" || kind === "validation")
          editor.rules = C.clone(
            definition?.rules ||
              (definition?.id === "normalize-rules"
                ? state.stages.find((s) => s.id === "normalize")?.rules
                : []) ||
              [],
          );
        if (kind === "join")
          editor.settings = {
            joinType: "LEFT",
            cardinality: "many-to-one",
            rightInput:
              state.sources.find((b) => b.name !== editor.input)?.name ||
              "",
            ...(definition?.join || {}),
          };
        if (kind === "join") {
          editor.input = definition?.join?.leftInput || editor.input;
          editor.keys = C.clone(
            definition?.join?.keys || legacyJoinKeys(definition),
          );
          editor.projection = C.clone(definition?.join?.projection || []);
        }
        if (kind === "query") {
          const sql =
            options.provider?.sqlSnapshot ||
            definition?.content ||
            state.sql;
          editor.settings = {
            sql,
            inputs: definition?.inputs || queryInputNames(sql),
            resultSchemaId:
              options.provider?.resultSchemaRef?.id ||
              definition?.resultSchemaRef?.id ||
              "",
            resultSchemaRef: C.clone(
              options.provider?.resultSchemaRef ||
                definition?.resultSchemaRef ||
                null,
            ),
          };
          editor.parameters = C.clone(
            options.provider?.parameters || definition?.parameters || [],
          ).map((p) => ({
            ...p,
            value: p.defaultValue ?? "",
          }));
          if (!editor.parameters.length && sql.includes("?"))
            editor.parameters = [
              {
                name: "minimumUnits",
                type: "INT32",
                value: 0,
                required: true,
              },
            ];
          editor.view = !!options.view || !!options.provider;
          editor.name = options.provider?.name || editor.name;
        }
        if (kind === "pipeline") {
          const snapshot = pipelineSnapshot(definition);
          editor.savedPipelineRevision = C.clone(snapshot);
          editor.stages = C.clone(snapshot.stages);
          editor.bindings = C.clone(
            snapshot?.bindings || D.initialBindings,
          ).map(hydrateBinding);
          editor.outputSettings = C.clone(
            snapshot?.output || {
              format: "CSV",
              name: "holdings-enriched.csv",
              mode: "CREATE_NEW",
              nullToken: "\\N",
            },
          );
          editor.engine = ENGINES.includes(snapshot?.engine)
            ? snapshot.engine
            : state.engine;
          const query = editor.stages.find((s) => s.id === "query");
          if (query) query.sql = snapshot?.sql || query.sql || D.sql;
          seedStageConfigurations(editor.stages);
          editor.savedPipelineRevision.stages = C.clone(editor.stages);
          editor.settings = {
            finalResult:
              snapshot?.finalResult ||
              editor.stages.find((s) => s.kind === "Output")?.input ||
              editor.stages.at(-2)?.output,
          };
          editor.name = options.isNew ? "" : definition?.name || state.name;
          editor.startTemplate = "current";
          if (
            options.isNew &&
            !editor.stages.length &&
            editor.bindings.length
          ) {
            const binding = editor.bindings[0];
            editor.startTemplate = "empty";
          editor.stages = directStages(binding);
            editor.settings.finalResult = "InputRows";
          }
        }
      }
      function stage() {
        const stage = state.stages.find((s) => s.id === options.stageId);
        const type = {
          Transform: "transform",
          Validation: "validation",
          Join: "join",
          "SQL query": "query",
          Output: "output",
          Source: "source-stage",
        }[stage.kind];
        openConfiguration(type, { stageId: stage.id, inline: options.inline });
        return;
      }
      function stageValues() {
        const stage = state.stages.find((s) => s.id === options.stageId);
        editor.stageId = stage.id;
        editor.name = stage.name;
        editor.output = stage.output;
        editor.input = stage.leftInput || stage.leftDataset || stage.input;
        editor.rules = C.clone(stage.rules || []);
        if (kind === "join") {
          // Seeded: rightInput, cardinality and keys.
          editor.settings = {
            joinType: stage.joinType || "LEFT",
            cardinality: stage.cardinality,
            rightInput: stage.rightInput,
          };
          editor.keys = C.clone(stage.keys);
          editor.projection = C.clone(stage.projection || []);
        }
        if (kind === "query") {
          const sql = stageSQL(stage);
          editor.settings = {
            sql,
            inputs: stage.inputs || queryInputNames(sql),
            resultSchemaId: stage.resultSchemaRef?.id || "",
            resultSchemaRef: C.clone(stage.resultSchemaRef || null),
          };
          editor.parameters = C.clone(stageParameters(stage));
        }
        if (kind === "source-stage")
          editor.settings = {
            bindingId: stage.bindingId,
          };
      }
      function output() {
        const stage = state.stages.find((s) => s.kind === "Output");
        editor.input =
          options.input ||
          stage?.input ||
          state.stages.at(-2)?.output ||
          choices[0];
        editor.settings = {
          format: "CSV",
          name: "output.csv",
          mode: "CREATE_NEW",
          delimiter: ",",
          quote: '"',
          header: true,
          nullToken: "\\N",
          lineEnding: "LF",
          rootName: "records",
          rowName: "record",
          namespaceURI: "",
          pretty: true,
          encoding: "UTF-8",
          schema: "",
          table: "positions",
          ...C.clone(state.output),
        };
        if (options.provider) {
          editor.writer = options.provider;
          editor.settings = {
            ...editor.settings,
            format: options.provider.format,
            providerRef: {
              id: options.provider.id,
              version: options.provider.version,
            },
            name:
              options.provider.parameters.find((p) => p.name === "file")
                ?.defaultValue || editor.settings.name,
          };
        }
        if (editor.settings.format === "JDBC")
          editor.settings.mode = "APPEND";
        editor.fields = C.clone(state.output.mapping || []);
        editor.destinationColumns = C.clone(
          state.output.destinationColumns || [],
        );
        editor.name = "Output configuration";
      }
      function connection() {
        const connection = state.connections.find(
          (c) => c.id === options.id,
        );
        editor.connectionId = connection?.id;
        editor.baseConnectionFingerprint = connection
          ? JSON.stringify(connection)
          : null;
        editor.name = connection?.name || "";
        editor.settings = {
          connector: options.format || connection?.connector || "CSV",
          location: connection?.location || "",
          credentialRef: connection?.credentialRef || "",
          driver: connection?.driver || "SQLite",
          connectTimeout: connection?.connectTimeout || 10000,
          readTimeout: connection?.readTimeout || 30000,
          ...C.clone(connection || {}),
        };
        editor.description = connection?.description || "";
      }
      function runtime() {
        editor.settings = {
          ...defaultOperationSettings(),
          ...(state.pipelineSettings || state.operationSettings),
        };
        editor.name = "Preview and execution settings";
      }
      function binding() {
        const existing = state.sources.find(
          (b) => b.id === options.bindingId,
        );
        const p = existing?.providerSnapshot || options.provider;
        editor.provider = C.clone(p);
        editor.bindingId = existing?.id;
        editor.name =
          existing?.name ||
          uniqueBindingName(
            p.kind === "View"
              ? p.name.split(".").at(-1) + "View"
              : p.fixtureId
                ? D.sources.find((s) => s.id === p.fixtureId).name
                : "ImportedData",
          );
        editor.settings = {
          alias:
            existing?.alias ||
            (p.kind === "View"
              ? "v"
              : p.fixtureId
                ? D.sources.find((s) => s.id === p.fixtureId).alias + "2"
                : "src"),
          connectionId:
            existing?.connectionId ||
            state.connections.find((c) => compatibleConnection(c, p.format))
              ?.id ||
            "",
          schemaId:
            existing?.schemaRef?.id ||
            (p.schemaMode === "At binding"
              ? state.definitions.find((d) => d.kind === "Schema")?.id
              : ""),
        };
        editor.connectionId = editor.settings.connectionId;
        editor.parameters = p.parameters.map((param) => ({
          ...param,
          value:
            existing?.parameters[param.name] ?? param.defaultValue ?? "",
        }));
        editor.fields = C.clone(existing?.mapping || []);
      }
    }
    function legacyJoinKeys(definition) {
      return definition?.id === "instrument-join"
        ? [{ left: "isin", right: "isin" }]
        : [];
    }
    function uniqueBindingName(stem) {
      let value = stem,
        n = 2;
      while (
        state.sources.some((b) => b.name === value) ||
        state.stages.some((s) => s.output === value)
      )
        value = stem + n++;
      return value;
    }
    function normalizedFields(fields) {
      return fields.map((field) => {
        const result = { ...field };
        if (field.allowedText !== undefined) {
          try {
            result.allowed = JSON.parse(field.allowedText || "[]");
          } catch (_) {
            throw Error(
              "Permitted values for " +
                field.name +
                " must be a JSON array.",
            );
          }
          if (!Array.isArray(result.allowed))
            throw Error("Permitted values must be an array.");
          delete result.allowedText;
        }
        if (result.allowed)
          result.allowed = result.allowed.map((value) =>
            CF.convert(value, result),
          );
        return result;
      });
    }
    function configurationSourceRead() {
      const e = state.configEditor;
      const settings = {
        ...e.settings,
        format: e.format,
        parameters: e.parameters,
      };
      const result = CF.source(settings, e.raw);
      const first = Number(e.settings.firstRecord || 1),
        last =
          e.settings.lastRecord === "" || e.settings.lastRecord == null
            ? result.rows.length
            : Number(e.settings.lastRecord);
      if (
        !Number.isInteger(first) ||
        first < 1 ||
        !Number.isInteger(last) ||
        last < 0 ||
        last > result.rows.length ||
        first > result.rows.length + 1 ||
        (last < first &&
          !(
            first === result.rows.length + 1 && last === result.rows.length
          ))
      )
        throw Error("Choose a valid first/last record range.");
      e.rawTable = {
        ...result,
        rows: result.rows.slice(first - 1, last),
        input: last - first + 1,
      };
      if (e.settings.schemaId && !e.fields.length) {
        const schema = CF.schemaFromDefinition(
          state.definitions.find((d) => d.id === e.settings.schemaId),
        );
        e.fields = schema.map((f) => ({
          ...f,
          include: true,
          source: f.name,
          allowMissing: true,
        }));
      } else if (!e.fields.length) e.fields = CF.mappings(result.columns);
      if (e.format === "HTTP JSON") e.requestText = CF.request(settings);
      if (!e.fields.length)
        throw Error(
          "An empty source needs an explicit schema. Choose a saved schema or add output fields.",
        );
      return e.rawTable;
    }
    function ensureConfigurationFields() {
      const e = state.configEditor;
      if (e.kind === "schema" && !e.input) return;
      if (e.kind === "provider") {
        if (!e.rawTable) configurationSourceRead();
        return;
      }
      if (
        ["schema", "mapping", "output"].includes(e.kind) &&
        !e.fields.length
      ) {
        const input = editorInput(e.input);
        e.rawTable = input;
        e.fields = CF.mappings(input.columns);
      }
      if (e.kind === "binding" && !e.fields.length) {
        let columns = e.provider.columns;
        if (e.settings.schemaId)
          columns = CF.schemaFromDefinition(
            state.definitions.find((d) => d.id === e.settings.schemaId),
          );
        e.rawTable = CF.good(columns, []);
        e.fields = CF.mappings(columns);
      }
      if (e.kind === "join" && !e.projection.length) {
        const left = editorInput(e.input),
          right = editorInput(e.settings.rightInput);
        e.projection = defaultJoinProjection(left, right);
      }
    }
    function validateConnectionSettings(editor) {
      const s = editor.settings;
      if (!editor.name.trim()) throw Error("Give the connection a name.");
      if (!s.location.trim())
        throw Error("Enter a base directory, JDBC URL, or HTTP endpoint.");
      if (
        /(?:password|access_token|api_key)\s*=/i.test(s.location) ||
        /\w+:\/\/[^/\s]*:[^/\s]*@/.test(s.location)
      )
        throw Error(
          "Use a credential reference instead of embedding credentials.",
        );
      if (s.connector === "JDBC") {
        const prefix = s.driver === "H2" ? "jdbc:h2:" : "jdbc:sqlite:";
        if (
          !s.location.startsWith(prefix) ||
          s.location.length <= prefix.length
        )
          throw Error(
            "Use a " + s.driver + " JDBC URL beginning " + prefix,
          );
      }
      if (s.connector === "HTTP JSON")
        CF.request({
          endpoint: s.location,
          connectTimeout: s.connectTimeout,
          readTimeout: s.readTimeout,
          headers: [],
          queryParams: [],
        });
      return true;
    }
    function temporaryBinding(editor) {
      const p = editor.provider;
      if (
        !/^[A-Za-z][A-Za-z0-9_]*$/.test(editor.name) ||
        !/^[A-Za-z][A-Za-z0-9_]*$/.test(editor.settings.alias)
      )
        throw Error("Use simple dataset names and SQL aliases.");
      if (
        state.sources.some(
          (b) =>
            b.id !== editor.bindingId &&
            (b.name === editor.name || b.alias === editor.settings.alias),
        ) ||
        state.stages.some((s) => s.output === editor.name)
      )
        throw Error("Use a unique dataset name and SQL alias.");
      if (
        p.kind !== "View" &&
        !state.connections.some(
          (c) =>
            c.id === editor.connectionId &&
            compatibleConnection(c, p.format),
        )
      )
        throw Error("Choose a compatible connection.");
      const values = CF.typedParameters(editor.parameters);
      const parameters = Object.fromEntries(
        editor.parameters.map((p, i) => [p.name, values[i]]),
      );
      const schemaDefinition = editor.settings.schemaId
        ? state.definitions.find((d) => d.id === editor.settings.schemaId)
        : null;
      const schema = schemaDefinition
        ? CF.schemaFromDefinition(schemaDefinition)
        : p.columns;
      if (p.schemaMode === "At binding" && !schema.length)
        throw Error("Choose an input schema for this provider.");
      const mapping = normalizedFields(editor.fields).filter(
        (f) => f.include !== false,
      );
      if (mapping.length) CF.validateSchema(mapping);
      return hydrateBinding({
        id: editor.bindingId || uniqueId("binding-"),
        name: editor.name,
        alias: editor.settings.alias,
        providerId: p.id,
        providerVersion: p.version,
        providerSnapshot: C.clone(p),
        connectionId: editor.connectionId,
        parameters,
        schema: C.clone(schema),
        schemaRef: schemaDefinition
          ? { id: schemaDefinition.id, version: schemaDefinition.version }
          : undefined,
        mapping: mapping.length ? mapping : undefined,
        fixtureId: p.fixtureId,
      });
    }
    function configurationRunPreview() {
      const e = state.configEditor;
      assertNamespaceSnapshot(e.ownerScope);
      if (e.kind === "sample") {
        runSamplePreview();
        return;
      }
      e.error = "";
      e.message = "";
      e.inputError = "";
      e.preview = null;
      e.serialized = "";
      const context = configurationContext(),
        options = {
          context,
          policy: context.settings.policy,
          maxRejected: context.settings.maxRejected,
        };
      if (e.kind === "provider") {
        const input = sourcePreviewBudget(
          configurationSourceRead(),
          context,
          e.name || "Configured source",
        );
        e.preview = CF.map(input, normalizedFields(e.fields), options);
      } else if (e.kind === "schema") {
        ensureConfigurationFields();
        const fields = normalizedFields(e.fields).map((f) => ({
          ...f,
          source: f.name,
          include: true,
          allowMissing: true,
        }));
        CF.validateSchema(fields);
        e.preview = e.input
          ? CF.map(editorInput(e.input, context), fields, options)
          : CF.good(fields, [], {
              qualifications: [
                "Schema definition validated; no sample data selected.",
              ],
            });
      } else if (e.kind === "mapping") {
        ensureConfigurationFields();
        e.preview = CF.map(
          editorInput(e.input, context),
          normalizedFields(e.fields),
          options,
        );
      } else if (e.kind === "transform") {
        if (!e.rules.length)
          throw Error("Add at least one transformation rule.");
        e.preview = CF.transform(
          editorInput(e.input, context),
          e.rules,
          options,
        );
      } else if (e.kind === "validation") {
        if (!e.rules.length)
          throw Error("Add at least one validation rule.");
        e.preview = CF.validate(
          editorInput(e.input, context),
          e.rules,
          options,
        );
      } else if (e.kind === "join") {
        ensureConfigurationFields();
        e.preview = CF.join(
          editorInput(e.input, context),
          editorInput(e.settings.rightInput, context),
          { ...e.settings, keys: e.keys, projection: e.projection },
          context,
        );
      } else if (e.kind === "query") {
        const values = CF.typedParameters(e.parameters);
        const allowed = e.settings.inputs;
        e.preview = CF.query(
          e.settings.sql,
          (name) => {
            if (!allowed.includes(name))
              throw Error(
                "Declare query input " + name + " before preview.",
              );
            return resolveConfiguredData(
              name,
              context,
              undefined,
              undefined,
              e.stageId
                ? state.stages.findIndex((s) => s.id === e.stageId)
                : state.stages.length,
            );
          },
          values,
          context,
        );
        if (e.settings.resultSchemaId) {
          const schema = configuredResultSchema(e.settings);
          e.preview = CF.map(
            e.preview,
            schema.map((f) => ({ ...f, source: f.name, include: true })),
            options,
          );
        }
      } else if (e.kind === "output") {
        ensureConfigurationFields();
        const settings = {
          ...e.settings,
          mapping: normalizedFields(e.fields),
          destinationColumns: normalizedFields(e.destinationColumns),
        };
        if (settings.format === "JDBC") settings.mode = "APPEND";
        const prepared = prepareConfiguredOutput(
          editorInput(e.input, context),
          context,
          settings,
        );
        e.preview = prepared.table;
        e.serialized = prepared.text;
      } else if (e.kind === "binding")
        e.preview = bindingTable(temporaryBinding(e), context);
      else if (e.kind === "source-stage") {
        const b = state.sources.find((b) => b.id === e.settings.bindingId);
        if (!b) throw Error("Choose an input binding.");
        e.preview = bindingTable(b, context);
      } else if (e.kind === "pipeline") {
        if (!e.name.trim()) throw Error("Give the pipeline a name.");
        if (!e.bindings.length)
          throw Error(
            "Add an input binding before configuring a pipeline.",
          );
        seedStageConfigurations(e.stages);
        const bindings = e.bindings,
          names = new Set(bindings.map((b) => b.name));
        for (const stage of e.stages) {
          if (
            (stage.kind !== "Output" &&
              !/^[A-Za-z][A-Za-z0-9_]*$/.test(stage.output)) ||
            names.has(stage.output)
          )
            throw Error("Stage result names must be simple and unique.");
          names.add(stage.output);
        }
        for (let i = 0; i < e.stages.length; i++)
          if (e.stages[i].kind !== "Output")
            configuredStage(i, context, bindings, e.stages);
        e.preview = resolveConfiguredData(
          e.settings.finalResult,
          context,
          bindings,
          e.stages,
          e.stages.length,
        );
      } else if (e.kind === "connection") {
        validateConnectionSettings(e);
        e.message =
          "Settings are locally valid. Live connection: not tested.";
        return;
      } else if (e.kind === "runtime") {
        configurationContext(e.settings);
        e.message =
          "The preview limit, source/generated-record budgets, payload budget, deadline, and rejection policy are valid.";
        return;
      }
      if (e.preview) {
        CF.limits(context, e.preview.rows);
        if (!e.preview.ok)
          e.error =
            e.preview.issues.find((i) => i.severity === "error").message;
        else
          e.message =
            "Configured preview passed on the selected sample data.";
      }
    }
    function loadDefinitionConfiguration(definition) {
      const kind =
        definition.kind === "Schema"
          ? "schema"
          : definition.kind === "Mapping"
            ? "mapping"
            : definition.kind === "Join"
              ? "join"
              : definition.kind === "SQL query"
                ? "query"
                : definition.kind === "Pipeline"
                  ? "pipeline"
                  : definition.ruleKind === "validation"
                    ? "validation"
                    : "transform";
      openConfiguration(kind, { definition });
    }
    function configurationAction(action, args) {
      const id = args.id;
      if (action === "reload-provider-sample") {
        const binding = state.sources.find(
          (binding) => binding.id === args.bindingId,
        );
        openSampleWorkspace(
          binding?.providerSnapshot ||
            providerAt(id, Number(args.version)),
          binding,
        );
        return true;
      }
      if (action === "config-new-provider") {
        guideStep(2);
        openConfiguration("provider");
        return true;
      }
      if (action === "config-provider") {
        const p = providerAt(id, Number(args.version) || undefined);
        if (p?.kind === "View")
          openConfiguration("query", { provider: p, view: true });
        else if (p?.kind === "Writer")
          openConfiguration("output", { provider: p });
        else openConfiguration("provider", { provider: p });
        return true;
      }
      if (action === "new-definition") {
        openConfiguration("schema");
        return true;
      }
      if (action === "revise-definition") {
        const definition = state.definitions.find((d) => d.id === id);
        if (definition) loadDefinitionConfiguration(definition);
        return true;
      }
      if (action === "config-stage") {
        openConfiguration("stage", { stageId: id });
        return true;
      }
      if (action === "review-output") {
        openConfiguration("output");
        try {
          configurationRunPreview();
        } catch (error) {
          state.configEditor.error = error.message;
        }
        state.configEditor.section = "preview";
        render();
        return true;
      }
      if (action === "config-runtime") {
        openConfiguration("runtime");
        return true;
      }
      if (action === "config-pipeline") {
        openConfiguration("pipeline");
        return true;
      }
      if (action === "new-pipeline") {
        // FR037: unsaved changes are saved or discarded on request, never
        // stored implicitly.
        if (state.stages.length && state.dirty) openModal("unsaved-pipeline");
        else openConfiguration("pipeline", { isNew: true });
        return true;
      }
      if (action === "discard-pipeline-draft") {
        const saved = C.clone(ports.savedRevision);
        for (const key of [
          "name",
          "version",
          "pipelineId",
          "sql",
          "stages",
          "output",
          "finalResult",
        ])
          state[key] = C.clone(saved[key] ?? emptyDesign()[key]);
        if (ENGINES.includes(saved.engine)) state.engine = saved.engine;
        state.sources = C.clone(saved.bindings || []).map(hydrateBinding);
        state.dirty = false;
        state.result = state.preview = null;
        if (!state.stages.length) delete sessionRecord().setup;
        seedStageConfigurations();
        persist();
        closeModal();
        continuePipeline(args.continue, args.continueId);
        toast("Unsaved changes discarded.", "info");
        return true;
      }
      if (action === "open-pipeline" || action === "configure-pipeline") {
        const id = args.id,
          isOpen = id === state.pipelineId && state.stages.length;
        // Configure on the open pipeline edits the workbench's design,
        // unsaved changes included.
        if (action === "configure-pipeline" && isOpen) {
          // Record the saved version the workbench is based on, so a
          // revision saved meanwhile by another design workspace is not
          // overwritten.
          openConfiguration("pipeline", {
            basePipelineId: id,
            basePipelineVersion: state.version,
          });
          return true;
        }
        const next = action === "open-pipeline" ? "open" : "configure";
        if (!isOpen && state.stages.length && state.dirty)
          openModal("unsaved-pipeline", { next, id });
        else continuePipeline(next, id);
        return true;
      }
      if (action === "config-binding") {
        const binding = state.sources.find((b) => b.id === id);
        if (binding) openConfiguration("binding", { bindingId: id });
        return true;
      }
      if (action === "bind-provider") {
        guideStep(3);
        // Disabled for a provider that is not available.
        const p = providerAt(id, Number(args.version));
        if (p.kind === "Writer")
          openConfiguration("output", { provider: p });
        else openConfiguration("binding", { provider: p });
        return true;
      }
      if (action === "new-source") {
        openConfiguration("connection");
        return true;
      }
      if (action === "connection-detail") {
        openConfiguration("connection", { id });
        return true;
      }
      if (action === "publish-view") {
        const definition = definitionAt(id, Number(args.version));
        openConfiguration("query", { definition, view: true });
        return true;
      }
      const e = state.configEditor;
      if (
        ["confirm-binding", "confirm-source"].includes(action) &&
        state.view === "configuration"
      ) {
        try {
          saveConfiguration();
        } catch (error) {
          e.error = error.message;
          render();
        }
        return true;
      }
      if (!action.startsWith("config-")) return false;
      // The remaining config- controls belong to an open editor.
      e.error = "";
      e.inputError = "";
      if (e.inline && action === "config-revert") {
        e.dirty = false;
        render();
        toast("Unapplied changes discarded.");
        return true;
      }
      if (e.inline && action === "config-save") {
        applyInlineEditor();
        return true;
      }
      if (e.inline && action !== "config-section") { e.dirty = true; invalidatePreview(); }
      try {
        if (action === "config-back") {
          if (e.returnTo) {
            state.configEditor = e.returnTo;
            if (e.returnTo.inline) state.view = "workspace";
            render();
          } else navigate(["catalog","sources","providers"].includes(e.from) ? e.from : "workspace");
          return true;
        }
        if (action === "config-section") {
          const section = args.section;
          if (section === "fields") ensureConfigurationFields();
          if (section === "preview") configurationRunPreview();
          e.section = section;
          render();
          focusSection(section);
          return true;
        }
        if (
          action === "config-preview" ||
          action === "config-validate-connection"
        ) {
          configurationRunPreview();
          render();
          return true;
        }
        if (
          action === "config-test-connection" ||
          action === "config-test-connection-get"
        ) {
          // FR040: an explicit live test, separate from settings
          // validation. Simulated here; the product opens the endpoint.
          validateConnectionSettings(e);
          const s = e.settings,
            location = String(s.location);
          const unreachable = /\.invalid(\/|:|$)/i.test(location);
          e.test = unreachable
            ? {
                outcome: "UNREACHABLE",
                detail: "the host name does not resolve",
              }
            : s.connector === "HTTP JSON"
              ? {
                  outcome: "REACHABLE",
                  detail:
                    action === "config-test-connection-get"
                      ? "GET returned 200; the body was not read"
                      : "TLS handshake completed; no request sent",
                }
              : s.connector === "JDBC"
                ? {
                    outcome: "REACHABLE",
                    detail: (s.driver || "Database") + " connection opened; product metadata read",
                  }
                : {
                    outcome: "REACHABLE",
                    detail: "directory exists and is readable; no file contents read",
                  };
          e.error = "";
          render();
          return true;
        }
        if (action === "config-analyze") {
          configurationSourceRead();
          e.section = "fields";
          render();
          return true;
        }
        if (action === "config-example") {
          operations.cancel("sample");
          const example = D.configurationSamples[e.format];
          e.raw = example.text;
          e.fileName = example.fileName;
          e.sampleKey = e.format;
          e.rawTable = null;
          e.preview = null;
          render();
          return true;
        }
        if (action === "config-new-connection") {
          openConfiguration("connection", {
            format: e.format || e.settings.format || e.provider?.format,
            returnTo: e,
          });
          return true;
        }
        if (action === "config-add-param") {
          e.parameters.push({
            name: "parameter" + (e.parameters.length + 1),
            type: "STRING",
            required: true,
            value: "",
          });
          render();
          return true;
        }
        if (action === "config-add-pair") {
          const list = args.list;
          e.settings[list] ||= [];
          e.settings[list].push({ name: "", value: "" });
          render();
          return true;
        }
        if (action === "config-remove-pair") {
          e.settings[args.list].splice(
            Number(args.index),
            1,
          );
          e.preview = null;
          render();
          return true;
        }
        if (action === "config-add-field") {
          const list = args.list;
          e[list] ||= [];
          const source = configSourceColumns()[0];
          e[list].push({
            include: true,
            source: source?.name || "newField",
            name: "newField" + (e[list].length + 1),
            type: "STRING",
            nullable: true,
            allowMissing: !source,
            defaultEnabled: false,
            defaultValue: "",
            min: "",
            max: "",
            minLength: "",
            maxLength: "",
            allowed: [],
          });
          render();
          return true;
        }
        if (action === "config-add-rule") {
          const field = configSafeInput()?.columns[0]?.name || "";
          e.rules.push({
            field,
            operation: e.kind === "validation" ? "required" : "trim",
            type: "STRING",
            nullable: false,
            value: "",
          });
          render();
          return true;
        }
        if (action === "config-add-key") {
          const left = editorInput(e.input),
            right = editorInput(e.settings.rightInput);
          e.keys.push({
            left: left.columns[0].name,
            right:
              right.columns.find((c) => c.name === left.columns[0].name)
                ?.name || right.columns[0].name,
          });
          render();
          return true;
        }
        if (action === "config-remove-row") {
          e[args.list].splice(Number(args.index), 1);
          e.preview = null;
          render();
          return true;
        }
        if (action === "config-move-row") {
          const list = e[args.list],
            i = Number(args.index),
            j = i + Number(args.direction);
          if (j >= 0 && j < list.length)
            [list[i], list[j]] = [list[j], list[i]];
          e.preview = null;
          render();
          focusMoved(args, j);
          return true;
        }
        if (action === "config-destination-from-input") {
          e.destinationColumns = editorInput(e.input).columns.map((c) => ({
            ...c,
            generated: false,
            hasDefault: false,
          }));
          render();
          return true;
        }
        if (action === "config-download") {
          // Offered only with serialized output, which a valid preview
          // prepared (prepareConfiguredOutput throws otherwise).
          // FR013: the download is identified as a preview sample.
          download(
            "preview-" + (e.settings.name || "output." + e.settings.format.toLowerCase()),
            e.serialized,
            {
              CSV: "text/csv",
              JSON: "application/json",
              XML: "application/xml",
            }[e.settings.format] + ";charset=utf-8",
          );
          return true;
        }
        if (action === "config-save") {
          saveConfiguration();
          return true;
        }
      } catch (error) {
        e.error = error.message;
        render();
        return true;
      }
    }
    function configurationChanged(el, eventType) {
      if (
        !state.configEditor ||
        !(state.view === "configuration" ||
          (state.view === "workspace" && state.configEditor.inline))
      )
        return false;
      const e = state.configEditor;
      const top = el.dataset.configField,
        setting = el.dataset.configSetting,
        list = el.dataset.configList,
        column = el.dataset.configColumn,
        pair = el.dataset.configPair,
        queryInput = el.dataset.configQueryInput,
        pipeline = el.dataset.configPipeline;
      if (
        !top &&
        !setting &&
        !list &&
        !column &&
        !pair &&
        !queryInput &&
        !pipeline
      )
        return false;
      // A result name is applied when committed, so references follow
      // whole names rather than each keystroke.
      if (pipeline === "output" && eventType === "input") return true;
      const textInput =
        el.tagName === "TEXTAREA" ||
        (el.tagName === "INPUT" && !["checkbox", "file"].includes(el.type));
      if (eventType === "input" && !textInput) return false;
      const value = el.type === "checkbox" ? el.checked : el.value;
      const query = setting === "reuseDefinitionId" && e.kind === "query" && value
        ? state.definitions.find(d => d.id === value) : null;
      if (
        (top === "format" && value !== e.format && (e.raw || e.fields?.length || e.dirty)) ||
        (top === "startTemplate" && e.dirty && value !== e.startTemplate) ||
        (setting === "reuseDefinitionId" && value && (query || e.dirty))) {
        const label = top === "format" ? "reader format, sample and fields" :
          top === "startTemplate" ? "pipeline stages and output settings" : "stage settings and rules";
        el.value = top ? e[top] : e.settings[setting] || "";
        openModal("replacement", {
          title: query ? "Replace SQL in " + e.name + "?" : "Change " + label + "?",
          message: query
            ? `Copy “${query.name}” v${query.version} into this stage? This replaces the SQL, result schema, inputs (${e.settings.inputs.join(", ") || "none"}) and parameters (${e.parameters.map(p => p.name).join(", ") || "none"}). New inputs: ${(query.inputs || queryInputNames(query.content)).join(", ") || "none"}. New query: ${query.content}`
            : "Switching to " + value + " will replace your " + label + ".",
          change: { kind: "field", top, setting, value },
        });
        return true;
      }
      return updateConfiguration({ top, setting, list, column, pair, queryInput, pipeline, value,
        index: Number(el.dataset.index), key: el.dataset.key, destination: el.dataset.destination === "true" }, eventType);
    }
    function updateConfiguration({ top, setting, list, column, pair, queryInput, pipeline, value,
        index, key, destination }, eventType) {
      const e = state.configEditor;
      ports.editorRevision++;
      let rerender = setting === "finalResult";
      if (e.kind === "join" && (setting === "joinType" || list === "keys")) {
        e.showJoinHelp = joinHelpOpen();
        rerender = true;
      }
      if (ports.undoEdit?.editor === e) ports.undoEdit = null;
      if (top === "format" && value === "CSV" && e.kind === "provider") {
        openCsvWorkspace();
        return true;
      }
      if (top === "definitionKind") {
        openConfiguration(value);
        return true;
      }
      if (top === "startTemplate") {
        e.startTemplate = value;
        if (value === "empty") {
          const b = e.bindings[0];
          if (!b) {
            e.error = "Add an input binding before configuring a pipeline.";
            render();
            return true;
          }
          e.stages = directStages(b);
          e.outputSettings = {
            format: "CSV",
            name: "output.csv",
            mode: "CREATE_NEW",
            nullToken: "\\N",
          };
          e.settings.finalResult = "InputRows";
        } else {
          e.stages = C.clone(state.stages);
          e.outputSettings = C.clone(state.output);
          e.settings.finalResult =
            state.finalResult ||
            e.stages.find((s) => s.kind === "Output")?.input;
        }
        e.preview = null;
        e.renamedQueries = [];
        e.resultReferences = {};
        render();
        return true;
      }
      if (setting === "reuseDefinitionId" && value) {
        const d = state.definitions.find((d) => d.id === value);
        if (["transform", "validation"].includes(e.kind))
          e.rules = C.clone(
            d.rules ||
              (d.id === "normalize-rules"
                ? state.stages.find((s) => s.id === "normalize")?.rules
                : []) ||
              [],
          );
        if (e.kind === "join") {
          Object.assign(e.settings, C.clone(d.join || {}));
          e.input = d.join?.leftInput || e.input;
          e.keys = C.clone(d.join?.keys || legacyJoinKeys(d));
          e.projection = C.clone(d.join?.projection || []);
        }
        if (e.kind === "query") {
          e.settings.sql = d.content;
          e.settings.resultSchemaId = d.resultSchemaRef?.id || "";
          e.settings.resultSchemaRef = C.clone(d.resultSchemaRef || null);
          e.settings.inputs = C.clone(
            d.inputs || queryInputNames(d.content),
          );
          e.parameters = C.clone(
            d.parameters ||
              (d.content.includes("?")
                ? [
                    {
                      name: "minimumUnits",
                      type: "INT32",
                      defaultValue: 0,
                      required: true,
                    },
                  ]
                : []),
          ).map((p) => ({
            ...p,
            value: p.defaultValue ?? "",
          }));
        }
        rerender = true;
      }
      if (top) {
        e[top] = value;
        if (top === "view") rerender = true;
        if (top === "raw") {
          operations.cancel("sample");
          e.sampleKey = null;
          e.rawTable = null;
        }
        if (top === "format") {
          e.settings = configurationDefaults(value);
          e.sampleKey = null;
          e.raw = "";
          e.rawTable = null;
          e.fields = [];
          e.parameters = [];
          rerender = true;
        }
        if (top === "input") {
          e.rawTable = null;
          e.inputError = "";
          if (e.kind === "join") e.projection = [];
          rerender = true;
        }
        if (top === "connectionId") {
          if (e.kind === "binding" || e.kind === "output")
            e.settings.connectionId = value;
        }
      }
      if (setting) {
        e.settings[setting] = value;
        if (setting === "resultSchemaId") {
          const schema = state.definitions.find((d) => d.id === value);
          e.settings.resultSchemaRef = schema
            ? { id: schema.id, version: schema.version }
            : null;
        }
        if (["format", "connector", "readMode"].includes(setting)) {
          if (setting === "format") {
            e.settings.mode = value === "JDBC" ? "APPEND" : "CREATE_NEW";
            e.settings.name =
              "output." +
              { CSV: "csv", JSON: "json", XML: "xml", JDBC: "table" }[
                value
              ];
          }
          if (setting === "connector") {
            e.settings.location = "";
            e.settings.driver = "SQLite";
          }
          rerender = true;
        }
        if (setting === "rightInput") {
          e.projection = [];
          rerender = true;
        }
        if (setting === "schemaId") {
          if (value) {
            const schema = CF.schemaFromDefinition(
              state.definitions.find((d) => d.id === value),
            );
            e.fields = schema.map((f) => ({
              ...f,
              source: f.name,
              include: true,
              allowMissing: true,
            }));
          }
          rerender = true;
        }
        if (setting === "mappingId" && value) {
          const def = state.definitions.find((d) => d.id === value);
          e.fields = C.clone(def.mapping || legacyExposureMapping());
          rerender = true;
        }
      }
      if (list) {
        e[list][index][key] = value;
        if (["operation", "type"].includes(key)) rerender = true;
      }
      if (column) {
        const target =
          destination
            ? e.destinationColumns
            : e.fields;
        target[index][column] = value;
      }
      if (pair)
        e.settings[pair][index][key] = value;
      if (queryInput) {
        const inputs = new Set(e.settings.inputs);
        if (value) inputs.add(queryInput);
        else inputs.delete(queryInput);
        e.settings.inputs = [...inputs];
      }
      if (pipeline === "output") {
        // FR047, as on the workbench: later inputs, SQL references and
        // the final result follow a renamed result. An invalid or
        // duplicate name is kept for the preview to report; references
        // keep the last valid name until a valid one is entered.
        const stage = e.stages[index],
          referenced = e.resultReferences?.[stage.id] ?? stage.output,
          taken = [
            ...e.bindings.map((b) => b.name),
            ...e.stages.filter((s) => s !== stage).map((s) => s.output),
          ];
        stage.output = value;
        if (/^[A-Za-z][A-Za-z0-9_]*$/.test(value) && !taken.includes(value)) {
          if (e.settings.finalResult === referenced)
            e.settings.finalResult = value;
          e.renamedQueries = [
            ...(e.renamedQueries || []),
            ...applyResultRename(e.stages, index, referenced, value).map(
              (change) => ({ ...change, oldName: referenced, newName: value }),
            ),
          ];
          e.resultReferences = { ...e.resultReferences, [stage.id]: value };
        } else
          e.resultReferences = {
            ...e.resultReferences,
            [stage.id]: referenced,
          };
        rerender = true;
      } else if (pipeline) {
        const stage = e.stages[index];
        stage[pipeline] = value;
        if (pipeline === "input" && stage.kind === "Join")
          stage.leftInput = value;
      }
      e.preview = null;
      e.serialized = "";
      e.message = "Settings changed; run the configured preview again.";
      e.dirty = true;
      if (e.inline) invalidatePreview();
      if (eventType === "change" && (list === "rules" || column)) refreshGrid();
      if (eventType === "change" && rerender) render();
      else if (e.inline) refreshInlineApply();
      return true;
    }
    function stageParameters(stage) {
      return stage.parameters;
    }
    function minimumParameter(stage) {
      return stage?.kind === "SQL query"
        ? stageParameters(stage).find(
            (parameter) =>
              parameter.name === "minimumUnits" &&
              parameter.type === "INT32",
          )
        : null;
    }
    function resultSchemaReference(settings) {
      if (!settings.resultSchemaId) return undefined;
      if (settings.resultSchemaRef?.id === settings.resultSchemaId)
        return C.clone(settings.resultSchemaRef);
      const definition = state.definitions.find(
        (definition) =>
          definition.id === settings.resultSchemaId &&
          definition.kind === "Schema",
      );
      if (!definition)
        throw Error("The expected result schema is unavailable.");
      return { id: definition.id, version: definition.version };
    }
    function configuredResultSchema(settings) {
      // Called only when a result schema is chosen.
      const ref = resultSchemaReference(settings);
      return CF.schemaFromDefinition(definitionAt(ref.id, ref.version));
    }
    function pipelineSnapshot(definition, allowOpenDraft = true) {
      if (!definition) return designSnapshot();
      if (definition.content) {
        try {
          const snapshot = JSON.parse(definition.content);
          assertNamespaceSnapshot(snapshot);
          if (!Array.isArray(snapshot.stages) || !snapshot.stages.length)
            throw Error();
          return snapshot;
        } catch (_) {
          throw Error("This saved pipeline has an invalid configuration.");
        }
      }
      // The open design stands for its definition only when it has stages.
      if (allowOpenDraft && definition.id === state.pipelineId && state.stages.length)
        return designSnapshot();
      for (const candidate of [...state.definitions].reverse()) {
        if (candidate.kind !== "Pipeline" || !candidate.content) continue;
        try {
          const snapshot = JSON.parse(candidate.content);
          if (
            snapshot.pipelineId === definition.id &&
            snapshot.version === definition.version &&
            snapshot.stages?.length
          )
            return snapshot;
        } catch (_) {
          /* Other entries are validated when selected. */
        }
      }
      if (definition.id === "daily-holdings")
        return {
          name: definition.name,
          version: definition.version,
          pipelineId: definition.id,
          sql: D.sql,
          stages: C.clone(D.stages),
          bindings: C.clone(D.initialBindings),
          output: {
            format: "CSV",
            name: "holdings-enriched.csv",
            mode: "CREATE_NEW",
            nullToken: "\\N",
          },
        };
      throw Error("This pipeline has no saved configuration to reopen.");
    }

    return {
      inlineEditor, editorDataChoices, editorInput, configurationDefaults, openConfiguration, legacyJoinKeys,
      uniqueBindingName, normalizedFields, configurationSourceRead, ensureConfigurationFields, validateConnectionSettings, temporaryBinding,
      configurationRunPreview, loadDefinitionConfiguration, configurationAction, configurationChanged, updateConfiguration, stageParameters,
      minimumParameter, resultSchemaReference, configuredResultSchema, pipelineSnapshot
    };
  }

  function createDiagnostics(ports) {
    "use strict";
    const {
      editorInput, state, C, ROW, CF, normalizedFields, toast,
      openModal, configurationContext
    } = ports;
    const gridState = new WeakMap(), identities = new WeakMap();
    let nextId = 0;
    function fieldId(field) {
      if (!identities.has(field)) identities.set(field, ++nextId);
      return identities.get(field);
    }
    function configSafeInput() {
      try {
        return editorInput(state.configEditor.input);
      } catch (error) {
        state.configEditor.inputError = error.message;
        return null;
      }
    }
    function configSourceColumns() {
      const e = state.configEditor;
      if (e.rawTable) return e.rawTable.columns;
      if (e.kind === "schema" && !e.input) return [];
      return configSafeInput()?.columns || [];
    }
    function gridOptions(e) {
      if (!gridState.has(e)) gridState.set(e, {
        record: 1, filter: "all", original: C.clone(e.fields),
      });
      return gridState.get(e);
    }
    function gridCells(mapping, table) {
      const e = state.configEditor;
      const rules = mapping ? e.fields : e.rules;
      const options = gridOptions(e), cells = [];
      options.record = Math.min(options.record, table?.rows.length || 1);
      const row = table?.rows[options.record - 1];
      let input = row && { ...table, rows: [row], issues: [] }, visible = 0;
      for (let i=0; i<rules.length; i++) {
        const rule = mapping ? e.fields[i] : e.rules[i];
        const source = mapping ? rule.source : rule.field;
        let failed = false, text = row ? "Excluded" : "No sample";
        if (input && (!mapping || rule.include !== false)) {
          try {
            const before = ROW.get(input.rows[0], source);
            const after = mapping ? CF.map(input, normalizedFields([rule])) :
              e.kind === "validation" ? CF.validate(input, [rule]) : CF.transform(input, [rule]);
            if (!after.ok) throw Error((after.issues.find(issue => issue.severity === "error") || after.issues[0]).message);
            text = sampleValue(before) + " → " + sampleValue(ROW.get(after.rows[0], mapping ? rule.name : source));
            if (!mapping) input = after;
          } catch (error) {
            failed = true;
            text = error.message;
            if (!mapping) input = null;
          }
        } else if (row && !input) text = "Fix the earlier rule";
        const hidden = mapping && (options.filter === "changed" && JSON.stringify(options.original[i]) === JSON.stringify(rule) ||
          options.filter === "included" && rule.include === false || options.filter === "invalid" && !failed);
        cells.push({ id: fieldId(rule), text, failed, hidden });
        if (!hidden) visible++;
      }
      return { cells, visible };
    }
    function reviewNullable() {
      const e = state.configEditor;
      const { cells } = gridCells(true, e.rawTable || configSafeInput());
      const affected = e.fields.filter((f,i) => !cells[i].hidden && f.include !== false && !f.nullable);
      if (!affected.length) return toast("No visible, included fields need changing.");
      openModal("replacement", {
        title: "Allow null values in " + affected.length + " fields?",
        message: "Hidden, excluded and already nullable fields stay unchanged. Change: " + affected.map(f => f.name).join(", "),
        change: { kind: "nullable", ids: affected.map(fieldId) },
      });
    }
    function sampleValue(value) {
      return value === undefined ? "absent" : value === null ? "null" : value === "" ? "empty text" : String(value);
    }
    function joinDiagnostics(e, left, right) {
      const summary = (table, side, other) => {
        const keys = e.keys.map(pair => pair[side]);
        const names = keys.map(key => key + " · " + (table.columns.find(c => c.name === key)?.type || "missing"));
        const groups = CF.joinIndex(table, side, e.keys);
        const missing = [], duplicate = [...groups.values()].filter(rows => rows.length > 1).length;
        let nulls = 0;
        for (const row of table.rows) {
          const values = keys.map(key => ROW.get(row, key));
          if (values.some(v => v == null)) nulls++;
          if (!other.has(JSON.stringify(values))) missing.push(values.map(sampleValue).join(" + "));
        }
        return { names, nulls, duplicate, missing };
      };
      let outcome;
      try {
        const result = CF.join(left, right, { ...e.settings, keys: e.keys, projection: e.projection }, configurationContext());
        outcome = result.joinCounts.generated + " output rows · " + result.joinCounts.matchedLeft + " left rows matched";
      } catch (error) { outcome = error.message; }
      return { outcome, sides: {
        left: summary(left,"left",CF.joinIndex(right,"right",e.keys)),
        right: summary(right,"right",CF.joinIndex(left,"left",e.keys)),
      } };
    }
    function editorDiagnostics(e) {
      if (!e || e.section !== "fields") return {};
      if (e.kind === "join") {
        try {
          const left = editorInput(e.input), right = editorInput(e.settings.rightInput);
          return { left, right, join: joinDiagnostics(e, left, right) };
        } catch (error) { return { error: error.message }; }
      }
      const mapping = ["provider","binding","output","mapping"].includes(e.kind);
      const table = e.rawTable || (e.kind === "schema" && !e.input ? null : configSafeInput());
      const grid = mapping || ["validation","transform"].includes(e.kind)
        ? gridCells(mapping, table) : null;
      return { table, grid, options: grid ? gridOptions(e) : null };
    }

    return {
      configSafeInput, configSourceColumns, gridOptions, gridCells, reviewNullable, sampleValue,
      joinDiagnostics, editorDiagnostics, fieldId
    };
  }

  function createPublication(ports) {
    "use strict";
    const {
      state, canSave, assertNamespaceSnapshot, configurationRunPreview, render, persist, navigate,
      toast, uniqueId, C, now, useReloadedSample, validateConnectionSettings, invalidatePreview,
      ensureConfigurationFields, temporaryBinding, sessionRecord, directStages, guideStep, markDirty, normalizedFields,
      hydrateBinding, ENGINES, designSnapshot, openModal, resultSchemaReference, applyResultRename, setStageSQL,
      bindingRecord
    } = ports;
    function saveConfiguration() {
      const e = state.configEditor;
      if (!canSave()) throw Error("Your role or editing context changed. Reopen this configuration.");
      assertNamespaceSnapshot(e.ownerScope);
      if (
        e.definitionId &&
        e.baseDefinitionVersion &&
        state.definitions.find((item) => item.id === e.definitionId)
          ?.version !== e.baseDefinitionVersion
      )
        throw Error(
          "This definition changed in another design workspace. Reopen its latest configuration.",
        );
      if (
        e.basePipelineId &&
        state.definitions.find((item) => item.id === e.basePipelineId)
          ?.version !== e.basePipelineVersion
      )
        throw Error(
          "This pipeline changed in another design workspace. Reopen its latest configuration.",
        );
      e.error = "";
      const local = { sample: acceptSample, connection: saveConnection, binding: applyBinding }[e.kind];
      if (local) return local(e);
      configurationRunPreview();
      if (e.preview && !e.preview.ok) {
        // A stage tab keeps its edits and reports the failure itself.
        if (e.inline) return;
        e.section = "preview";
        render();
        return;
      }
      const apply = { runtime: saveRuntime, provider: publishReader, output: applyOutput, pipeline: savePipeline }[e.kind];
      if (apply) return apply(e);
      if (e.stageId) return applyStage(e);
      const publish = {
        schema: saveSchema, mapping: saveMapping, transform: saveRules,
        validation: saveRules, join: saveJoin, query: publishQuery,
      }[e.kind];
      if (!publish) throw Error("Unknown configuration kind.");
      publish(e);
      if (e.kind === "query" && e.view) return;
      persist();
      navigate("catalog");
      toast("Validated configuration saved in the definition library.");
    }
    function makeDefinition(editor, kind, details) {
      if (!editor.name.trim()) throw Error("Give this definition a name.");
      const existing = editor.definitionId
        ? state.definitions.find((d) => d.id === editor.definitionId)
        : null;
      if (
        !existing &&
        state.definitions.some(
          (d) =>
            d.kind === kind &&
            d.name.toLowerCase() === editor.name.toLowerCase(),
        )
      )
        throw Error("A definition already uses that name.");
      const definition = {
        id: existing?.id || uniqueId("definition-"),
        name: editor.name,
        kind,
        version: existing ? existing.version + 1 : 1,
        description: editor.description || "",
        icon: {
          Schema: "table",
          Mapping: "columns",
          Transform: "sliders",
          Join: "join",
          "SQL query": "code",
          Pipeline: "workflow",
        }[kind],
        ...details,
      };
      return definition;
    }
    function commitDefinition(definition) {
      const existing = state.definitions.find(item => item.id === definition.id);
      if (existing) {
        state.snapshots.push({
          ...C.clone(existing),
          definitionId: existing.id,
          date: new Date(now()).toISOString(),
        });
        state.definitions.splice(
          state.definitions.indexOf(existing),
          1,
          definition,
        );
      } else state.definitions.push(definition);
    }
    function saveStructuredDefinition(e, kind, details) {
      commitDefinition(makeDefinition(e, kind, details));
    }
    function acceptSample(e) {
      useReloadedSample();
      return;
    }
    function saveConnection(e) {
      if (
        e.connectionId &&
        e.baseConnectionFingerprint !==
          JSON.stringify(
            state.connections.find((item) => item.id === e.connectionId),
          )
      )
        throw Error(
          "This connection changed in another design workspace. Reopen its latest configuration.",
        );
      validateConnectionSettings(e);
      if (
        state.connections.some(
          (c) =>
            c.id !== e.connectionId &&
            c.name.toLowerCase() === e.name.toLowerCase(),
        )
      )
        throw Error("A connection already uses that name.");
      const connection = {
        ...C.clone(e.settings),
        id: e.connectionId || uniqueId("connection-"),
        name: e.name,
        description: e.description,
        validationStatus: "Locally valid",
        liveStatus: "Not tested",
      };
      const index = state.connections.findIndex(
        (c) => c.id === connection.id,
      );
      if (index < 0) state.connections.push(connection);
      else state.connections.splice(index, 1, connection);
      invalidatePreview();
      persist();
      if (e.returnTo) {
        const parent = e.returnTo;
        parent.connectionId = connection.id;
        parent.settings.connectionId = connection.id;
        state.configEditor = parent;
        // A stage tab on the workbench opened this connection.
        if (parent.inline) state.view = "workspace";
        render();
      } else navigate("sources");
      toast("Connection settings saved. No live connection was tested.");
      return;
    }
    function applyBinding(e) {
      ensureConfigurationFields();
      const binding = temporaryBinding(e);
      const index = state.sources.findIndex((b) => b.id === binding.id);
      if (index < 0) state.sources.push(binding);
      else state.sources.splice(index, 1, binding);
      state.expanded[binding.id] = true;
      state.explorerTab = "pipeline";
      const context = sessionRecord();
      delete context.latestReader;
      if (context.setup) context.setup.bindingId = binding.id;
      if (context.setup && !state.stages.length) {
        state.stages = directStages(binding);
        state.selectedStage = "load";
        state.finalResult = "InputRows";
        state.output = { format: "JSON", name: "output.json", mode: "CREATE_NEW", pretty: true };
        context.setup.step = 4;
      } else guideStep(4);
      markDirty();
      navigate("workspace");
      toast(state.stages.length ? "Input binding configured. Save the pipeline to retain it." : "Input ready. Create your first pipeline.");
      return;
    }
    function saveRuntime(e) {
      if (state.pipelineSettings) {
        state.pipelineSettings = C.clone(e.settings);
        state.dirty = true;
      } else state.operationSettings = C.clone(e.settings);
      invalidatePreview();
      persist();
      navigate("workspace");
      toast("Preview and execution limits saved.");
      return;
    }
    function publishReader(e) {
      if (
        !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(
          e.name,
        )
      )
        throw Error(
          "Use a category and provider name such as Reference.MyData.",
        );
      if (
        state.providers.some(
          (p) => p.id !== e.providerId && p.name.toLowerCase() === e.name.toLowerCase(),
        )
      )
        throw Error(
          "That catalogue name already exists. Choose a new name.",
        );
      const settings = C.clone(e.settings);
      delete settings.schemaId;
      settings.parameters = e.parameters.map(
        ({ value, ...param }) => param,
      );
      const parameters = ["JSON", "XML"].includes(e.format)
        ? [
            {
              name: "file",
              type: "STRING",
              required: true,
              defaultValue: e.fileName,
              description: "Source filename.",
            },
          ]
        : e.format === "JDBC"
          ? e.settings.readMode === "query"
            ? e.parameters.map(({ value, ...param }) => param)
            : []
          : e.settings.queryParams
              .filter((p) => p.name)
              .map((p) => ({
                name: p.name,
                type: "STRING",
                required: true,
                description: "GET query parameter.",
              }));
      if (["JSON", "XML"].includes(e.format) && !e.fileName.trim())
        throw Error("Enter a source filename.");
      const prior = state.providers.find((p) => p.id === e.providerId);
      if (prior && e.baseProviderVersion !== prior.version)
        throw Error(
          "This reader changed in another design workspace. Reopen its latest configuration.",
        );
      const provider = {
        id: prior?.id || uniqueId("source-"),
        name: e.name,
        version: prior ? prior.version + 1 : 1,
        kind: "Reader",
        capability: "Read",
        format: e.format,
        schemaMode: "Declared",
        columns: e.preview.columns,
        parameters,
        description:
          e.description ||
          e.format + " reader with configured field mapping.",
        documentation:
          "Configured source and mapping. Preview uses a supplied sample; live transport is not connected.",
        dependencies: [],
        available: true,
        sourceConfiguration: {
          fileName: e.fileName,
          settings,
          mapping: normalizedFields(e.fields),
          sampleKey:
            e.parameters.length || e.settings.queryParams?.length
              ? null
              : e.sampleKey,
        },
      };
      state.providerSamples[provider.id + "@" + provider.version] = {
        text: e.raw,
        fileName: e.fileName,
        captureParameters: e.parameters.map((p) => ({
          name: p.name,
          value: p.value,
        })),
        captureQueryParams: C.clone(e.settings.queryParams),
      };
      if (prior) {
        state.providerVersions.push(C.clone(prior));
        state.providers.splice(
          state.providers.indexOf(prior),
          1,
          provider,
        );
      } else state.providers.push(provider);
      persist();
      sessionRecord().latestReader = provider.id;
      guideStep(2);
      navigate("providers");
      toast(
        "Source configuration and mapping saved. Sample records remain in this tab.",
      );
      return;
    }
    function applyOutput(e) {
      state.output = {
        ...C.clone(e.settings),
        mapping: normalizedFields(e.fields),
        destinationColumns: normalizedFields(e.destinationColumns),
      };
      if (state.output.format === "JDBC") {
        state.output.mode = "APPEND";
        state.output.name =
          (state.output.schema ? state.output.schema + "." : "") +
          state.output.table;
      }
      const stage = state.stages.find((s) => s.kind === "Output");
      if (stage) stage.input = e.input;
      state.finalResult = e.input;
      state.selectedStage = stage?.id || state.selectedStage;
      guideStep(6);
      markDirty();
      navigate("workspace");
      toast(e.inline ? "Changes applied to the output." : "Output mapping and serialization settings configured.");
      return;
    }
    function savePipeline(e) {
      state.name = e.name;
      state.pipelineSettings = e.savedPipelineRevision?.operationSettings;
      state.stages = C.clone(e.stages);
      state.sources = C.clone(e.bindings).map(hydrateBinding);
      state.output = C.clone(e.outputSettings);
      if (ENGINES.includes(e.engine)) state.engine = e.engine;
      state.finalResult = e.settings.finalResult;
      const output = state.stages.find((s) => s.kind === "Output");
      if (output) output.input = e.settings.finalResult;
      state.selectedStage =
        state.stages.find((s) => s.kind === "SQL query")?.id ||
        state.stages[0].id;
      if (e.isNew) {
        delete sessionRecord().setup;
        delete sessionRecord().pendingStage;
        state.pipelineId = uniqueId("pipeline-current-");
        state.version = 1;
        state.definitions.push({
          id: state.pipelineId,
          name: state.name,
          kind: "Pipeline",
          version: 1,
          description: "Configured local pipeline.",
          icon: "workflow",
          content: JSON.stringify(designSnapshot(), null, 2),
        });
        state.dirty = false;
        state.lastSaved = new Date(now()).toISOString();
        ports.savedRevision = designSnapshot();
        persist();
      } else {
        if (e.definitionId) {
        delete sessionRecord().setup;
        delete sessionRecord().pendingStage;
          // The stale check above ensures it still exists.
          const target = state.definitions.find(
            (definition) => definition.id === e.definitionId,
          );
          state.pipelineId = target.id;
          state.version = target.version;
          ports.savedRevision = C.clone({
            ...e.savedPipelineRevision,
            pipelineId: target.id,
            name: target.name,
            version: target.version,
          });
          state.lastSaved = null;
        }
        markDirty();
      }
      navigate("workspace");
      toast("Pipeline inputs and final result configured.");
      if (e.renamedQueries?.length)
        openModal("renamed-sql", { changes: e.renamedQueries });
      return;
    }
    function applyStage(e) {
      const stage = state.stages.find((s) => s.id === e.stageId);
      const oldOutput = stage.output;
      if (
        !e.name.trim() ||
        !/^[A-Za-z][A-Za-z0-9_]*$/.test(e.output) ||
        state.stages.some(
          (s) => s.id !== stage.id && s.output === e.output,
        ) ||
        state.sources.some((b) => b.name === e.output)
      )
        throw Error("Use a stage name and a unique result name.");
      const replacedQuery = e.kind === "query" && ports.undoEdit?.editor === e && e.settings.reuseDefinitionId
        ? { stage: C.clone(stage), minimum: state.minimumUnits, editor: ports.undoEdit.prior }
        : null;
      stage.name = e.name;
      stage.output = e.output;
      stage.input = e.input;
      if (e.kind === "source-stage")
        stage.bindingId = e.settings.bindingId;
      if (["transform", "validation"].includes(e.kind))
        stage.rules = C.clone(e.rules);
      if (e.kind === "join")
        Object.assign(stage, {
          leftInput: e.input,
          rightInput: e.settings.rightInput,
          joinType: e.settings.joinType,
          cardinality: e.settings.cardinality,
          keys: C.clone(e.keys),
          projection: C.clone(e.projection),
        });
      if (e.kind === "query") {
        stage.sql = e.settings.sql;
        stage.inputs = C.clone(e.settings.inputs);
        stage.parameters = C.clone(e.parameters);
        stage.resultSchemaRef = resultSchemaReference(e.settings);
        if (stage.id === "query") {
          const parameter = e.parameters.find(
            (p) => p.name === "minimumUnits",
          );
          if (parameter?.type === "INT32")
            state.minimumUnits = Number(parameter.value);
        }
      }
      const changes = applyResultRename(
        state.stages,
        state.stages.indexOf(stage),
        oldOutput,
        stage.output,
      );
      markDirty();
      if (replacedQuery) {
        ports.undoEdit = { stage, revision: state.revision, restore() {
          const previous = replacedQuery.stage;
          for (const key of ["inputs", "parameters", "resultSchemaRef"]) {
            if (key in previous) stage[key] = previous[key];
            else delete stage[key];
          }
          if (stage.id === "query") state.minimumUnits = replacedQuery.minimum;
          setStageSQL(previous.sql, stage);
          if (replacedQuery.editor.dirty) {
            state.configEditor = replacedQuery.editor;
            state.editorMode = "inputs";
          }
        }};
      }
      navigate("workspace");
      toast(e.inline ? "Changes applied to the stage." : "Stage configuration saved.");
      if (changes.length)
        openModal("renamed-sql", {
          changes,
          oldName: oldOutput,
          newName: stage.output,
        });
      return;
    }
    function saveSchema(e) {
      const schema = normalizedFields(e.fields).map(
        ({ source, include, ...f }) => f,
      );
      saveStructuredDefinition(e, "Schema", {
        schema,
        content: JSON.stringify(schema, null, 2),
      });
    }
    function saveMapping(e) {
      const mapping = normalizedFields(e.fields);
      saveStructuredDefinition(e, "Mapping", {
        mapping,
        content: JSON.stringify(mapping, null, 2),
      });
    }
    function saveRules(e) {
      saveStructuredDefinition(e, "Transform", {
        rules: C.clone(e.rules),
        ruleKind: e.kind,
        content: JSON.stringify(
          { kind: e.kind, rules: e.rules },
          null,
          2,
        ),
      });
    }
    function saveJoin(e) {
      const join = {
        ...e.settings,
        leftInput: e.input,
        keys: e.keys,
        projection: e.projection,
      };
      saveStructuredDefinition(e, "Join", {
        join: C.clone(join),
        content: JSON.stringify(join, null, 2),
      });
    }
    function publishQuery(e) {
      if (e.view) {
        if (
          !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(
            e.name,
          )
        )
          throw Error(
            "Use a category and view name such as Views.MyQuery.",
          );
        const prior = state.providers.find((p) => p.name.toLowerCase() === e.name.toLowerCase());
        if (prior && prior.kind !== "View")
          throw Error("That name belongs to a reader or writer.");
      }
      const parameters = e.parameters.map(({ value, ...p }) => p);
      const definition = makeDefinition(e, "SQL query", {
        content: e.settings.sql,
        parameters,
        inputs: C.clone(e.settings.inputs),
        resultColumns: e.preview.columns,
        resultSchemaRef: resultSchemaReference(e.settings),
      });
      if (e.view) {
        // The view name was checked before the definition was saved.
        const prior = state.providers.find((p) => p.name.toLowerCase() === e.name.toLowerCase());
        const provider = {
          id: prior?.id || uniqueId("view-"),
          name: e.name,
          version: prior ? prior.version + 1 : 1,
          kind: "View",
          capability: "Read",
          format: "View",
          schemaMode: "Declared",
          columns: e.preview.columns,
          parameters,
          description: e.description || "Read-only configured query.",
          documentation:
            "A configured read-only query over declared inputs.",
          dependencies: [],
          available: true,
          sqlSnapshot: e.settings.sql,
          queryRef: { id: definition.id, version: definition.version },
          resultSchemaRef: resultSchemaReference(e.settings),
          inputBindings: state.sources.map(bindingRecord),
          preparationStages: C.clone(state.stages),
        };
        commitDefinition(definition);
        if (prior) {
          state.providerVersions.push(C.clone(prior));
          state.providers.splice(
            state.providers.indexOf(prior),
            1,
            provider,
          );
        } else state.providers.push(provider);
        persist();
        navigate("providers");
        toast("Read-only query view configured.");
        return;
      }
      commitDefinition(definition);
    }

    return {
      saveConfiguration, makeDefinition, commitDefinition, saveStructuredDefinition, acceptSample, saveConnection,
      applyBinding, saveRuntime, publishReader, applyOutput, savePipeline, applyStage,
      saveSchema, saveMapping, saveRules, saveJoin, publishQuery
    };
  }

  // Samples, previews and execution

  function createSamples(ports) {
    "use strict";
    const {
      D, state, C, closeModal, scopeModel, render, CS,
      invalidateCsvControls, operations, options, files, guideStep, providerAt, navigate,
      download, assertNamespaceSnapshot, uniqueId, persist, sessionRecord, toast, CF,
      hydrateBinding, runtimeSampleKey, configurationContext, capConfiguredResult, bindingTable, invalidatePreview, ownerKey,
      reportDecision
    } = ports;
    function csvDefaults() {
      return {
        delimiter: ",",
        quote: '"',
        encoding: "UTF-8",
        hasHeader: true,
        headerRecord: 1,
        firstRecord: 2,
        lastRecord: "",
        blankRecords: "error",
        nullToken: "",
        matchBy: "name",
      };
    }
    function openCsvWorkspace(provider) {
      const saved = provider?.csvMapping;
      const fixture = D.sources.find((s) => s.id === provider?.fixtureId);
      const session = state.csvSamples[provider?.id];
      const text =
        session?.text ||
        (saved?.sampleKey === "example"
          ? D.csvExample.text
          : fixture
            ? C.csv({ columns: fixture.schema, rows: fixture.rows })
            : "");
      state.csvEditor = {
        step: 1,
        name: provider ? provider.name + "Copy" : "",
        description: provider?.description || "",
        fileName:
          session?.fileName ||
          saved?.fileName ||
          provider?.parameters.find((p) => p.name === "file")
            ?.defaultValue ||
          "",
        text,
        options: { ...csvDefaults(), ...(saved?.options || {}) },
        mappings: C.clone(saved?.mappings || []),
        sampleKey: session?.sampleKey || saved?.sampleKey || null,
        records: null,
        selection: null,
        preview: null,
        error: "",
        dirty: false,
      };
      closeModal();
      state.csvEditor.ownerScope = {
        organisationId: scopeModel.activeOrganisationId,
        namespaceId: scopeModel.activeNamespaceId,
      };
      state.view = "csv";
      render();
    }
    function csvError(error) {
      return (
        (error.record ? "Source record " + error.record + ": " : "") +
        error.message
      );
    }
    function csvRead() {
      const editor = state.csvEditor;
      editor.error = "";
      editor.preview = null;
      try {
        editor.records = CS.parse(editor.text, editor.options);
        try {
          editor.selection = CS.select(editor.records, editor.options);
        } catch (error) {
          editor.selection = null;
          editor.error = csvError(error);
        }
        if (editor.selection) csvReconcileMappings();
        return true;
      } catch (error) {
        editor.records = null;
        editor.selection = null;
        editor.error = csvError(error);
        return false;
      }
    }
    function csvReconcileMappings() {
      const e = state.csvEditor;
      if (!e.mappings.length) {
        e.mappings = CS.mappingsFor(e.selection.columns);
        return;
      }
      if (e.options.matchBy === "name")
        e.mappings.forEach((m) => {
          const source = e.selection.columns.find(
            (c) => c.name === m.sourceName,
          );
          if (source) m.sourceIndex = source.index;
        });
    }
    function csvInvalidate() {
      const e = state.csvEditor;
      e.preview = null;
      e.dirty = true;
      invalidateCsvControls();
    }
    function csvFieldEvent(el, kind) {
      if (state.view !== "csv" || !state.csvEditor) return false;
      if (
        kind === "input" &&
        !el.dataset.csvField &&
        el.dataset.csvMap !== "outputName"
      )
        return false;
      const e = state.csvEditor;
      if (el.dataset.csvField) {
        e[el.dataset.csvField] = el.value;
        e.dirty = true;
        if (el.dataset.csvField === "text") {
          e.sampleKey = null;
          e.loadedFile = null;
          operations.cancel("csv");
          e.records = null;
          e.selection = null;
          csvInvalidate();
        }
        return true;
      }
      if (el.dataset.csvMap) {
        const mapping = e.mappings[Number(el.dataset.index)],
          key = el.dataset.csvMap;
        mapping[key] =
          el.type === "checkbox"
            ? el.checked
            : key === "sourceIndex"
              ? Number(el.value)
              : el.value;
        if (key === "sourceIndex")
          mapping.sourceName =
            e.selection.columns[mapping.sourceIndex].name;
        csvInvalidate();
        if (kind === "change" && key !== "outputName") render();
        return true;
      }
      if (el.dataset.csvOption) {
        const key = el.dataset.csvOption,
          oldHeader = Number(e.options.headerRecord),
          oldFirst = Number(e.options.firstRecord);
        e.options[key] = el.type === "checkbox" ? el.checked : el.value;
        e.error = "";
        csvInvalidate();
        if (key === "encoding" && e.loadedFile) {
          csvLoadFile(e.loadedFile);
          return true;
        }
        if (key === "hasHeader") {
          e.options.firstRecord = e.options.hasHeader
            ? Number(e.options.headerRecord) + 1
            : 1;
          e.options.matchBy = e.options.hasHeader ? "name" : "position";
          e.mappings = [];
        }
        if (key === "headerRecord" && oldFirst === oldHeader + 1)
          e.options.firstRecord = Number(e.options.headerRecord) + 1;
        if (e.step === 2) {
          csvRead();
          render();
        } else if (e.step === 3 && key === "matchBy") {
          csvReconcileMappings();
          render();
        }
        return true;
      }
      return false;
    }
    function csvLoadFile(file) {
      const editor = state.csvEditor;
      if (!file || !editor) return;
      operations.cancel("csv");
      function reject(message) {
        editor.error = message;
        render();
        options.onLessonFile?.(message);
      }
      if (file.size > 1048576) {
        reject("Use a CSV sample of at most 1 MiB.");
        return;
      }
      editor.loadedFile = file;
      const reader = files.reader(file);
      const current = fileOperation("csv", reader, "load-sample");
      reader.onload = () => {
        if (!current() || state.csvEditor !== editor) return;
        const issue = options.validateLessonFile?.(file, String(reader.result));
        if (issue) return reject(issue);
        editor.text = String(reader.result);
        editor.fileName = file.name;
        editor.sampleKey = null;
        editor.records = null;
        editor.selection = null;
        editor.preview = null;
        editor.error = "";
        editor.dirty = true;
        render();
        options.onLessonFile?.("", file);
      };
      reader.onerror = () => {
        if (!current() || state.csvEditor !== editor) return;
        reject("The selected file could not be read.");
      };
      reader.readAsText(file, editor.options.encoding);
    }
    function csvAction(action, args) {
      if (action === "register-provider") {
        guideStep(2);
        openCsvWorkspace();
        return true;
      }
      if (action === "configure-csv") {
        openCsvWorkspace(
          providerAt(
            args.id,
            Number(args.version) || undefined,
          ),
        );
        return true;
      }
      if (!action.startsWith("csv-")) return false;
      // CSV controls exist only in the CSV workspace, with its editor.
      const e = state.csvEditor;
      if (action === "csv-catalogue") {
        navigate("providers");
        return true;
      }
      if (action === "csv-example") {
        operations.cancel("csv");
        e.loadedFile = null;
        e.text = D.csvExample.text;
        e.fileName = D.csvExample.fileName;
        e.options = csvDefaults();
        e.sampleKey = "example";
        e.mappings = [];
        e.records = null;
        e.selection = null;
        e.preview = null;
        e.error = "";
        e.dirty = true;
        if (!e.name) e.name = "Files.MyHoldings";
        render();
        return true;
      }
      if (action === "csv-read") {
        if (csvRead()) e.step = 2;
        render();
        return true;
      }
      if (action === "csv-map" || action === "csv-step") {
        const step = action === "csv-map" ? 3 : Number(args.step);
        if (step > 1 && !csvRead()) {
          e.step = 1;
          render();
          return true;
        }
        if (step === 3 && !e.selection) {
          e.step = 2;
          render();
          return true;
        }
        e.step = step;
        render();
        return true;
      }
      if (action === "csv-add-column") {
        const mapping = CS.mappingsFor(e.selection.columns)[0];
        let n = 2;
        const original = mapping.outputName;
        while (e.mappings.some((m) => m.outputName === mapping.outputName))
          mapping.outputName = original + n++;
        e.mappings.push(mapping);
        csvInvalidate();
        render();
        return true;
      }
      if (action === "csv-move") {
        const index = Number(args.index),
          target = index + Number(args.direction);
        if (target >= 0 && target < e.mappings.length) {
          [e.mappings[index], e.mappings[target]] = [
            e.mappings[target],
            e.mappings[index],
          ];
          csvInvalidate();
          render();
        }
        return true;
      }
      if (action === "csv-preview") {
        e.error = "";
        try {
          e.selection = CS.select(CS.parse(e.text, e.options), e.options);
          e.preview = CS.preview(e.selection, e.mappings, {
            ...e.options,
            fileName: e.fileName,
          });
        } catch (error) {
          e.preview = null;
          e.error = csvError(error);
        }
        render();
        return true;
      }
      if (action === "csv-export") {
        if (e.preview?.ok)
          download(
            "mapped-preview.csv",
            C.csv(e.preview),
            "text/csv;charset=utf-8",
          );
        return true;
      }
      if (action === "csv-save") {
        assertNamespaceSnapshot(state.csvEditor.ownerScope);
        e.error = "";
        if (
          !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(
            e.name,
          )
        ) {
          e.error =
            "Give the provider a category and name, for example Files.MyHoldings.";
          e.step = 1;
          render();
          return true;
        }
        if (state.providers.some((p) => p.name.toLowerCase() === e.name.toLowerCase())) {
          e.error =
            "That catalogue name already exists. Choose a new name for this CSV mapping.";
          e.step = 1;
          render();
          return true;
        }
        if (!e.fileName.trim()) {
          e.error = "Enter the source filename.";
          e.step = 1;
          render();
          return true;
        }
        // Save is enabled only by a valid preview of the current text,
        // options and mapping; any change to them disables it again.
        const provider = {
          id: uniqueId("csv-"),
          name: e.name,
          version: 1,
          kind: "Reader",
          capability: "Read",
          format: "CSV",
          schemaMode: "Declared",
          columns: e.preview.columns,
          parameters: [
            {
              name: "file",
              type: "STRING",
              required: true,
              defaultValue: e.fileName,
              description: "Source filename for this mapping.",
            },
          ],
          description:
            e.description ||
            "CSV reader with configured records and column mapping.",
          documentation:
            "Configured CSV parsing and field mapping. Open the CSV mapping workspace to inspect or reuse its settings.",
          dependencies: [],
          available: true,
          csvMapping: {
            fileName: e.fileName,
            options: C.clone(e.options),
            mappings: C.clone(e.mappings),
            sampleKey: e.sampleKey,
          },
        };
        state.csvSamples[provider.id] = {
          text: e.text,
          fileName: e.fileName,
          sampleKey: e.sampleKey,
        };
        state.providers.push(provider);
        persist();
        e.dirty = false;
        sessionRecord().latestReader = provider.id;
        guideStep(2);
        navigate("providers");
        toast(
          "CSV provider saved with its parsing settings, row selection, and output mapping.",
        );
        return true;
      }
    }
    function loadConfigurationSample(file) {
      const e = state.configEditor;
      if (!file || !e) return;
      operations.cancel("sample");
      if (file.size > 1048576) {
        e.error = "Use a sample file of at most 1 MiB.";
        render();
        return;
      }
      if (e.kind === "sample" && e.fileName && file.name !== e.fileName) {
        e.error = "Use the expected sample filename: " + e.fileName + ".";
        render();
        return;
      }
      const reader = files.reader(file);
      const finish = fileOperation("sample", reader, "load-sample");
      const current = () => finish() && state.configEditor === e;
      reader.onload = () => {
        if (!current()) return;
        ports.editorRevision++;
        e.raw = String(reader.result);
        e.fileName = file.name;
        e.sampleKey = null;
        e.rawTable = null;
        e.preview = null;
        e.error = "";
        render();
      };
      reader.onerror = () => {
        if (!current()) return;
        e.error = "The selected sample file could not be read.";
        render();
      };
      reader.readAsText(
        file,
        e.kind === "sample"
          ? e.provider.csvMapping?.options.encoding || "UTF-8"
          : "UTF-8",
      );
    }
    function legacyExposureMapping() {
      return D.providers
        .find((p) => p.id === "exposure-view")
        .columns.map((c) => ({ ...c, source: c.name, include: true }));
    }
    function sampleBinding(editor, validate = false) {
      if (editor.bindingId)
        return state.sources.find(
          (binding) => binding.id === editor.bindingId,
        );
      const provider = editor.provider,
        values = validate
          ? CF.typedParameters(editor.parameters)
          : editor.parameters.map((parameter) => parameter.value);
      return hydrateBinding({
        id: "sample-" + provider.id,
        name: provider.name,
        alias: "sample",
        providerId: provider.id,
        providerVersion: provider.version,
        providerSnapshot: C.clone(provider),
        connectionId: null,
        schema: C.clone(provider.columns),
        parameters: Object.fromEntries(
          editor.parameters.map((parameter, index) => [
            parameter.name,
            values[index],
          ]),
        ),
      });
    }
    function sampleRecord(editor) {
      const binding = sampleBinding(editor, true),
        provider = editor.provider;
      // A CSV binding always has its file parameter.
      const fileName =
        binding.parameters.file ||
        provider.sourceConfiguration?.fileName ||
        editor.fileName;
      if (fileName && editor.fileName !== fileName)
        throw Error("Use the expected sample filename: " + fileName + ".");
      return {
        text: editor.raw,
        fileName,
        connectionId: binding.connectionId,
        captureParameters: (
          provider.sourceConfiguration?.settings.parameters || []
        ).map((parameter) => ({
          name: parameter.name,
          value: binding.parameters[parameter.name],
        })),
        captureQueryParams: (
          provider.sourceConfiguration?.settings.queryParams || []
        ).map((parameter) => ({
          ...parameter,
          value: binding.parameters[parameter.name] ?? parameter.value,
        })),
      };
    }
    function openSampleWorkspace(provider, binding) {
      const parameters = provider.parameters.map((parameter) => ({
        ...parameter,
        value:
          binding?.parameters[parameter.name] ??
          parameter.defaultValue ??
          "",
      }));
      const draft = {
        kind: "sample",
        section: "settings",
        provider: C.clone(provider),
        bindingId: binding?.id,
        parameters,
        settings: {},
        fields: [],
        name: "Reload source sample",
        raw: "",
        preview: null,
        serialized: "",
        error: "",
        message: "",
        fileName:
          binding?.parameters.file ||
          provider.csvMapping?.fileName ||
          provider.sourceConfiguration?.fileName ||
          "",
      };
      try {
        const contract = sampleBinding(draft, true),
          key = runtimeSampleKey(provider, contract);
        const existing = cachedProviderSample(provider, contract);
        if (existing) draft.raw = existing.text;
      } catch (_) {
        /* Required invocation values are entered in the workspace. */
      }
      closeModal();
      state.configEditor = draft;
      state.view = "configuration";
      render();
    }
    function runSamplePreview() {
      const editor = state.configEditor,
        binding = sampleBinding(editor, true),
        provider = editor.provider;
      editor.error = "";
      editor.message = "";
      editor.preview = null;
      const context = configurationContext(undefined, {
        cache: provider.csvMapping ? "csvSamples" : "providerSamples",
        key: runtimeSampleKey(provider, binding),
        sample: sampleRecord(editor),
      });
      editor.preview = capConfiguredResult(bindingTable(binding, context), context);
      if (!editor.preview.ok)
        throw Error(editor.preview.issues.find(issue => issue.severity === "error").message);
      editor.message = "The sample matches the existing reader configuration.";
    }
    function useReloadedSample() {
      const editor = state.configEditor;
      runSamplePreview();
      const binding = sampleBinding(editor, true),
        samples = editor.provider.csvMapping
          ? state.csvSamples
          : state.providerSamples;
      samples[runtimeSampleKey(editor.provider, binding)] =
        sampleRecord(editor);
      invalidatePreview();
      navigate("workspace");
      toast(
        "Sample loaded for the existing binding. Reader configuration is unchanged.",
      );
    }
    function cachedProviderSample(provider, binding) {
      const samples = provider.csvMapping
        ? state.csvSamples
        : state.providerSamples;
      // A sample reloaded for the reader itself has no connection and
      // serves any binding with the same parameter values.
      const exact =
        samples[runtimeSampleKey(provider, binding)] ||
        samples[runtimeSampleKey(provider, { ...binding, connectionId: null })];
      if (exact) return exact;
      const base =
        samples[
          provider.csvMapping
            ? provider.id
            : provider.id + "@" + provider.version
        ];
      // The reader's own sample has no connection.
      if (!base) return null;
      if (
        binding.parameters.file &&
        base.fileName !== binding.parameters.file
      )
        return null;
      for (const parameter of provider.sourceConfiguration?.settings
        .parameters || [])
        if (
          String(binding.parameters[parameter.name]) !==
          String(
            base.captureParameters?.find((p) => p.name === parameter.name)
              ?.value,
          )
        )
          return null;
      // A blank query-parameter row is not a parameter (as in the request
      // and the binding).
      for (const parameter of provider.sourceConfiguration?.settings
        .queryParams || [])
        if (
          parameter.name &&
          String(binding.parameters[parameter.name]) !==
          String(
            base.captureQueryParams.find((p) => p.name === parameter.name)
              .value,
          )
        )
          return null;
      return base;
    }
    function fileOperation(name, reader, action) {
      const owner = ownerKey();
      const task = operations.begin(name, () => reader.abort());
      return () => task.finish() && !ports.stopped && !ports.suspended && owner === ownerKey() &&
        reportDecision(ports.commands.check(action));
    }

    return {
      csvDefaults, openCsvWorkspace, csvError, csvRead, csvReconcileMappings, csvInvalidate,
      csvFieldEvent, csvLoadFile, csvAction, loadConfigurationSample, legacyExposureMapping, sampleBinding,
      sampleRecord, openSampleWorkspace, runSamplePreview, useReloadedSample, cachedProviderSample, fileOperation
    };
  }

  function createEvaluation(ports) {
    "use strict";
    const { state, data, createCatalogue, createEvaluator, now, Parser } = ports;
    const sessions = new WeakMap();
    function seedStageConfigurations(stages, sql, units) {
      const live = stages === undefined;
      const seed = createEvaluator({}, { mode: "preview" }).seedStageConfigurations;
      seed(stages ?? state.stages, sql ?? state.sql ?? "", units ?? (live ? state.minimumUnits : 0));
    }
    function configurationContext(options, candidate) {
      const snapshot = {};
      for (const key of ["stages", "sources", "output", "connections", "pipelineSettings", "operationSettings",
        "minimumUnits", "csvSamples", "providerSamples", "providers", "providerVersions", "definitions", "snapshots"])
        snapshot[key] = structuredClone(state[key]);
      if (candidate) snapshot[candidate.cache][candidate.key] = structuredClone(candidate.sample);
      const { providerAt, definitionAt } = createCatalogue(snapshot, data);
      const evaluator = createEvaluator(snapshot, { mode: "preview", data, providerAt, definitionAt, now, Parser });
      const context = evaluator.configurationContext(structuredClone(options));
      sessions.set(context, evaluator);
      return context;
    }
    function invoke(method) {
      return (input, context, ...args) => {
        const evaluator = sessions.get(context);
        if (!evaluator) throw Error("Missing evaluation context.");
        return evaluator[method](input, context, ...args);
      };
    }
    const configuredStage = invoke("configuredStage");
    const bindingTable = invoke("bindingTable");
    const sourcePreviewBudget = invoke("sourcePreviewBudget");
    const resolveConfiguredData = invoke("resolveConfiguredData");
    const prepareConfiguredOutput = invoke("prepareConfiguredOutput");
    return { configurationContext, seedStageConfigurations, configuredStage, bindingTable, sourcePreviewBudget, resolveConfiguredData, prepareConfiguredOutput };
  }

  function createPreviews(ports) {
    "use strict";
    const {
      state, now, scopeModel, updatePreviewLabels, CF, toast, elapsed,
      configurationContext, render, configuredStage, resolveConfiguredData, addRun, schedule, cancel,
      C
    } = ports;
    function stampPreview(scope, dataset) {
      state.resultLabel = dataset;
      state.preview = {
        coverage: state.result.qualifications.join(" "),
        scope, dataset, revision: state.revision, at: now(),
        pipeline: state.pipelineId, workspace: scopeModel.activeWorkspaceId,
        namespace: scopeModel.activeNamespaceId, version: state.version,
        engine: state.engine,
      };
    }
    function currentSample() {
      const p = state.preview;
      return !!(p && state.result?.ok && !state.running &&
        p.revision === state.revision && p.pipeline === state.pipelineId &&
        p.namespace === scopeModel.activeNamespaceId &&
        p.workspace === scopeModel.activeWorkspaceId &&
        !(state.configEditor?.inline && state.configEditor.dirty));
    }
    function canExecute() {
      return !state.running && (state.session?.role === "Operator"
        ? state.definitions.some(d => d.kind === "Pipeline" && d.id === state.pipelineId)
        : currentSample() && state.preview.scope === "Full pipeline" && state.stages.at(-1)?.kind === "Output");
    }
    function previewStatus() {
      if (state.running) return "Preview running";
      if (!state.result) return "Not previewed yet";
      if (!state.result.ok) {
        const problem = state.result.issues[0];
        if (problem?.revision != null && problem.revision !== state.revision)
          return "Earlier issue · Preview again";
        return problem?.stage ? "Failed at " + problem.stage : "Preview needs attention";
      }
      return currentSample() ? state.preview.scope + " · " + state.result.rows.length + " rows" : "Earlier preview · Preview again";
    }
    function invalidatePreview() {
      state.revision++;
      if (state.view !== "workspace") return;
      updatePreviewLabels();
    }
    function capConfiguredResult(result, context) {
      const limit = Number(context.settings.resultLimit),
        reported = new Set(result.issues.map((i) => i.message));
      return {
        ...result,
        rows: result.rows.slice(0, limit),
        totalResultRows: result.rows.length,
        // Records an input binding skipped (AC08), unless a stage kept
        // their issues already.
        issues: [
          ...result.issues,
          ...context.skipped.flatMap((s) =>
            s.issues
              .filter((i) => !reported.has(i.message))
              .map((i) => ({ ...i, stage: s.name })),
          ),
        ],
        qualifications: [
          ...new Set([
            ...result.qualifications,
            ...(context.coverage.length ? [
              context.coverage.map(c => c.name + " " + c.taken + " of " + c.total).join(" · "),
            ] : []),
            ...(context.coverage.some(c => c.taken < c.total)
              ? ["Source sample capped. Missing matches and uniqueness are provisional."] : []),
            ...(result.rows.length > limit ? ["Result capped at " + limit + " of " + result.rows.length + " rows."] : []),
            ...context.skipped.map(
              (s) =>
                `${s.name}: ${s.count} invalid source record${s.count === 1 ? " was" : "s were"} skipped under the rejection policy; see Issues.`,
            ),
          ]),
        ],
        previewLimit: limit,
      };
    }
    function failedPreview(error, stage, context) {
      state.preview = null;
      state.result = CF.failure(error.message);
      state.result.input = context?.inputRecords;
      Object.assign(state.result.issues[0], {
        stage: stage?.name, stageId: stage?.id, revision: state.revision,
      });
      state.resultTab = "issues";
    }
    function beginRun(all) {
      if (state.running) return;
      state.preview = null;
      if (!state.stages.length) {
        toast(
          "Create or open a pipeline in this namespace first.",
          "warning",
        );
        return;
      }
      const stage = ports.selected(),
        stages = all ? [...state.stages] : [stage],
        started = elapsed();
      let context;
      try {
        context = configurationContext();
      } catch (error) {
        failedPreview(error);
        render();
        return;
      }
      state.running = {
        current: stages[0].id,
        completed: [],
        status: "Preparing " + stages[0].name,
        total: stages.length,
        started,
        stageNames: stages.map((s) => s.name),
        all,
        target: all ? "Final pipeline result" : stage.output,
        principal: state.session.principal,
      };
      state.view = "workspace";
      render();
      const submitted = state.running;
      const advance = () => {
        if (ports.stopped || state.running !== submitted) return;
        const run = submitted;
        try {
          const next = stages[run.completed.length];
          run.result = configuredStage(state.stages.indexOf(next), context);
          run.completed.push(next.id);
          if (run.completed.length === stages.length) {
            if (
              all &&
              state.finalResult &&
              !stages.some((stage) => stage.kind === "Output")
            )
              run.result = resolveConfiguredData(
                state.finalResult,
                context,
              );
            state.result = capConfiguredResult(run.result, context);
            stampPreview(all ? "Full pipeline" : "Stage preview", all ? (state.stages.find(s => s.kind === "Output")?.input || state.finalResult || stages.at(-1).output) : run.target);
            state.resultTab = "results";
            addRun(
              state.result,
              "Completed",
              started,
              run.stageNames,
              "Preview",
              undefined,
              run.principal,
            );
            state.running = null;
            ports.runTimer = null;
            render();
            toast("Configured preview complete. Destination unchanged.");
            return;
          }
          run.current = stages[run.completed.length].id;
          run.status = "Processing " + stages[run.completed.length].name;
          render();
          ports.runTimer = schedule(advance, 80);
        } catch (error) {
          failedPreview(error, stages[run.completed.length], context);
          addRun(
            state.result,
            "Failed",
            started,
            run.stageNames,
            "Preview",
            error.message,
            run.principal,
          );
          state.running = null;
          ports.runTimer = null;
          render();
          toast(
            "Preview stopped. Inspect the configuration issue.",
            "warning",
          );
        }
      };
      ports.runTimer = schedule(advance, 120);
    }
    function cancelRun() {
      if (!state.running) return;
      cancel(ports.runTimer);
      const run = state.running;
      addRun(
        null,
        "Cancelled",
        run.started,
        run.stageNames,
        "Preview",
        "Cancelled before publication. Destination unchanged.",
        run.principal,
      );
      state.running = null;
      render();
      toast("Run cancelled. Destination unchanged.", "info");
    }
    function resultRows() {
      // Called only for a result shown in the table.
      let rows = state.result.rows;
      if (state.resultSort) {
        const { key, desc } = state.resultSort;
        rows = [...rows].sort(
          (a, b) => C.compare(a[key], b[key]) * (desc ? -1 : 1),
        );
      }
      return rows;
    }

    return {
      stampPreview, currentSample, canExecute, previewStatus, invalidatePreview, capConfiguredResult,
      failedPreview, beginRun, cancelRun, resultRows
    };
  }

  function createJobs(ports) {
    "use strict";
    const {
      state, scopeModel, hydrateBinding, schedule, persist, render, drawModal,
      C, pipelineSnapshot, canExecute, designSnapshot, seedStageConfigurations, providerAt, compatibleConnection,
      CF, reads, elapsed, uniqueId, now
    } = ports;
    // Automatic engine selection (FR031, ADR-003). The product ships a
    // selection profile derived from detailed use-case testing; this one
    // is illustrative so the mockup can show the mechanism.
    const SELECTION_PROFILE = {
      id: "unify-default",
      version: "illustrative-1",
      useCases: [
        { id: "SEL-02", shapes: ["SCAN", "SORT"], min: 0, max: 50000, engine: "SQLite", description: "Small load, filter or sort" },
        { id: "SEL-03", shapes: ["SCAN", "SORT"], min: 50001, max: Infinity, engine: "DuckDB", description: "Large load, filter or sort" },
        { id: "SEL-04", shapes: ["JOIN", "AGGREGATE", "JOIN_AGGREGATE", "MULTI_JOIN"], min: 0, max: 10000, engine: "SQLite", description: "Small joins or aggregation" },
        { id: "SEL-05", shapes: ["JOIN", "AGGREGATE", "JOIN_AGGREGATE", "MULTI_JOIN"], min: 10001, max: Infinity, engine: "DuckDB", description: "Large joins or aggregation" },
      ],
    };
    // Background execution jobs (FR046), simulated: queued, running, then
    // completed. A page reload stands in for a stopped service instance.
    const jobTimers = new Set();
    // Milliseconds after submission at which a simulated job starts
    // running, starts publishing and completes. The demo passes slower,
    // speed-scaled timings so each state can be seen.
    const jobTiming = {
      running: 250,
      publishing: 500,
      completed: 750,
      ...ports.jobTiming,
    };
    // Pin the simulated submission in memory only. Never reconstruct a
    // repeat from whichever pipeline happens to be on the Workbench.
    const replayTargets = new Map();
    function recoverJobs() {
      const histories = new Set([state.runs, ...Object.values(scopeModel.namespaceData).map(ns => ns.runs || [])]);
      for (const history of histories) {
        for (const run of history) {
          if (run.status !== "Queued" && run.status !== "Running") continue;
          run.destination = run.phase === "publishing" ? "Unknown" : "Not started";
          run.status = "Abandoned";
          run.error =
            "The service instance stopped while this job ran. It was not restarted.";
        }
      }
    }
    function pipelineShape(stages) {
      let joins = 0,
        aggregate = false,
        sort = false;
      for (const stage of stages) {
        if (stage.kind === "Join") joins++;
        const sql = stage.kind === "SQL query" ? (stage.sql || "") : "";
        joins += (sql.match(/\bJOIN\b/gi) || []).length;
        if (/\bGROUP\s+BY\b|\bDISTINCT\b|\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(sql)) aggregate = true;
        if (/\bORDER\s+BY\b/i.test(sql)) sort = true;
      }
      return joins >= 2 ? "MULTI_JOIN" : joins === 1 && aggregate ? "JOIN_AGGREGATE" : aggregate ? "AGGREGATE" : joins === 1 ? "JOIN" : sort ? "SORT" : "SCAN";
    }
    function engineSelection(design) {
      const shape = pipelineShape(design?.stages || state.stages),
        sources = design ? design.bindings.map(hydrateBinding) : state.sources,
        engine = design ? design.engine || "Automatic" : state.engine,
        records = sources.reduce((n, s) => n + (s.rows?.length || 0), 0);
      if (engine !== "Automatic")
        return { mode: "Explicit", engine, shape, records };
      const useCase = SELECTION_PROFILE.useCases.find(
        (u) => u.shapes.includes(shape) && records >= u.min && records <= u.max,
      );
      return {
        mode: "Automatic",
        engine: useCase.engine,
        useCase: useCase.id,
        useCaseDescription: useCase.description,
        shape,
        records,
        sizeMethod: "supplied-count",
        profile: SELECTION_PROFILE.id + " " + SELECTION_PROFILE.version,
      };
    }
    function jobStep(fn, ms) {
      const timer = schedule(() => {
        if (!jobTimers.delete(timer) || ports.stopped) return;
        fn();
        persist();
        if (state.view === "runs") render();
        else if (state.modal?.type === "run") drawModal();
      }, ms);
      jobTimers.add(timer);
    }
    function savedPipelineDesign(def) {
      if (!def.content && ports.savedRevision.stages?.length && ports.savedRevision.pipelineId === def.id && ports.savedRevision.version === def.version)
        return C.clone(ports.savedRevision);
      return pipelineSnapshot(def, false);
    }
    function executionTarget(savedId) {
      const def = savedId && state.definitions.find(d => d.kind === "Pipeline" && d.id === savedId);
      if (savedId && !def) throw Error("This saved pipeline is unavailable.");
      if (!savedId && (!canExecute() || state.session.role === "Operator"))
        throw Error("Preview the full pipeline after your last change.");
      const design = def ? savedPipelineDesign(def) : designSnapshot();
      if (def) Object.assign(design, { name: def.name, pipelineId: def.id, version: def.version });
      if (!design.stages?.length || !design.bindings?.length || !design.output)
        throw Error("The saved version is incomplete. Review its inputs and output.");
      // A legacy snapshot can keep the main query at the top level.
      // Never fill in missing SQL from another open Workbench.
      for (const stage of design.stages) {
        if (stage.kind !== "SQL query") continue;
        if (stage.id === "query") stage.sql ??= design.sql;
        if (!stage.sql?.trim()) throw Error("Missing SQL for " + stage.name + ". Review this version before running.");
      }
      seedStageConfigurations(design.stages);
      const writer = design.stages.find(s => s.kind === "Output");
      if (writer !== design.stages.at(-1) || !writer?.input || !(design.output.format === "JDBC" ? design.output.table : design.output.name))
        throw Error("Configure a final result and destination first.");
      const out = design.output;
      const selection = engineSelection(design);
      const target = {
        design, selection, savedId, namespaceId: scopeModel.activeNamespaceId,
        origin: def || !state.dirty ? "Saved" : "Draft based on",
        outputSummary: {
          dataset: writer.input, format: out.format, mode: out.mode,
          connection: out.format === "JDBC" ? state.connections.find(c => c.id === out.connectionId)?.name : undefined,
          name: out.format === "JDBC" ? [out.schema, out.table].filter(Boolean).join(".") : out.name,
        },
        coverage: def ? "" : state.preview.coverage,
        settings: C.clone(design.operationSettings || state.operationSettings),
        counts: def ? null : { input: state.result.input, output: state.result.rows.length, unmatched: state.result.unmatched },
        revision: def ? null : state.revision,
      };
      checkExecutionTarget(target);
      return target;
    }
    function checkExecutionTarget(target) {
      if (!target || target.namespaceId !== scopeModel.activeNamespaceId)
        throw Error("Original settings unavailable in this namespace.");
      const { bindings, stages, output } = target.design;
      const names = new Set(bindings.map(b => b.name));
      for (const b of bindings) {
        const p = providerAt(b.providerId, b.providerVersion);
        if (!p?.available || p.capability !== "Read") throw Error("Input unavailable: " + b.name);
        if (p.kind !== "View" && !state.connections.some(c => c.id === b.connectionId && compatibleConnection(c, p.format)))
          throw Error("Check the connection for " + b.name);
      }
      for (const s of stages) {
        if (s.kind === "SQL query") {
          try {
            CF.parseQuery(s.sql, CF.typedParameters(s.parameters));
          } catch (_) {
            throw Error("Check the SQL and parameters for " + s.name + " before running.");
          }
        }
        const inputs = reads(s, bindings);
        if (!inputs.length || inputs.some(n => !names.has(n) || (s.kind === "SQL query" && s.inputs && !s.inputs.includes(n))))
          throw Error("Check the declared inputs for " + s.name);
        names.add(s.output);
      }
      if (output.format === "JDBC" ? output.mode !== "APPEND" :
          !["CSV", "JSON", "XML"].includes(output.format) || !["REPLACE", "CREATE_NEW"].includes(output.mode))
        throw Error("Review the output format and publication mode before running.");
      if (output.format === "JDBC" && !state.connections.some(c => c.id === output.connectionId && c.connector === "JDBC"))
        throw Error("JDBC destination unavailable.");
      const ids = new Set([...bindings.map(b => b.connectionId), output.connectionId].filter(Boolean));
      const connections = JSON.stringify(state.connections.filter(c => ids.has(c.id)));
      if (target.connections && connections !== target.connections)
        throw Error("The connection changed. Review the pipeline again.");
      target.connections = connections;
    }
    function submitExecution(target, repeatOf) {
      const { design, counts } = target;
      const run = addRun(null, "Queued", elapsed(),
        design.stages.map(s => s.name), "Execution (simulated)", undefined, state.session.principal, target);
      run.phase = "queued";
      run.repeatOf = repeatOf || null;
      run.input = counts?.input ?? null;
      run.output = counts?.output ?? null;
      run.unmatched = counts?.unmatched ?? null;
      replayTargets.set(run.id, target);
      for (const id of replayTargets.keys())
        if (!Object.values(scopeModel.namespaceData).some(ns => ns.runs?.some(r => r.id === id))) replayTargets.delete(id);
      persist();
      jobStep(() => {
        if (run.phase !== "queued") return;
        run.status = "Running";
        run.phase = "loading";
      }, jobTiming.running);
      jobStep(() => {
        if (run.phase === "done") return;
        run.phase = "publishing";
      }, jobTiming.publishing);
      jobStep(() => {
        if (run.phase === "done") return;
        run.status = "Completed";
        run.phase = "done";
        run.destination = "Committed (simulated)";
      }, jobTiming.completed);
      return run;
    }
    function addRun(
      result,
      status,
      started,
      stageNames,
      mode = "Preview",
      error,
      // Who started the run: a preview may finish after its user signed
      // out.
      principal = state.session.principal,
      target,
    ) {
      const selection = target?.selection || engineSelection();
      const run = {
        id: uniqueId("DEMO-").toUpperCase(),
        namespaceId: scopeModel.activeNamespaceId, workspaceId: scopeModel.activeWorkspaceId,
        name: target?.design.name ?? state.name,
        // Older runs have no pipelineId; the Pipelines page then
        // matches them by name.
        pipelineId: target?.design.pipelineId ?? state.pipelineId,
        status,
        engine: selection.engine,
        selection,
        kind: mode === "Preview" ? "Preview" : "Execution",
        origin: target?.origin || (state.dirty ? "Draft based on" : "Saved"),
        outputSummary: target?.outputSummary,
        scope: target ? undefined : state.running.all ? "Full pipeline" : "Stage preview",
        completedSteps: target ? undefined : state.running.completed.length,
        principal,
        mode,
        date: new Date(now()).toISOString(),
        duration: Math.max(0, elapsed() - started),
        input: result?.input ?? null,
        output: result?.ok ? result.rows.length : null,
        unmatched: result?.unmatched ?? null,
        version: target?.design.version ?? state.version,
        destination: "Not started",
        stepCount: stageNames.length,
        stageNames,
        error,
      };
      state.runs.unshift(run);
      state.runs.splice(40);
      persist();
      return run;
    }

    return {
      jobTimers, replayTargets, pipelineShape, engineSelection, jobStep, savedPipelineDesign, executionTarget, checkExecutionTarget,
      submitExecution, addRun, recoverJobs
    };
  }

  // Portable bundles and read-only inspection

  function createBundles(ports) {
    "use strict";
    const {
      designSnapshot, C, state, providerAt, definitionAt, activeNamespace, seedStageConfigurations,
      ownerKey, uniqueId, scopeModel, persist, files, fileOperation, toast,
      openModal, render
    } = ports;
    function exportBundle(design = designSnapshot()) {
      design.operationSettings ??= C.clone(state.operationSettings);
      return ports.pipeline.pack(design, {
        providerAt, definitionAt, connections: state.connections,
        namespace: activeNamespace().name, seedStages: seedStageConfigurations,
      });
    }
    function bundleClashes(bundle, renames = {}) {
      const nameOf = (r) => renames[r.kind + ":" + r.name] || r.name,
        exists = (kind, name) =>
          !["Connection", "Provider"].includes(kind)
            ? state.definitions.some((d) => d.kind === kind && d.name.toLowerCase() === name.toLowerCase())
            : kind === "Provider"
              ? state.providers.some((p) => p.name.toLowerCase() === name.toLowerCase())
              : state.connections.some((c) => c.name.toLowerCase() === name.toLowerCase()),
        seen = new Set();
      return bundle.resources
        .filter((r) => {
          const key = r.kind + ":" + nameOf(r).toLowerCase(),
            duplicate = seen.has(key);
          seen.add(key);
          return duplicate || exists(r.kind, nameOf(r));
        })
        .map((r) => r.kind + ":" + r.name);
    }
    function importBundle(bundle, renames = {}, owner = ownerKey()) {
      if (owner !== ownerKey() || !ports.commands.check("import-bundle").ok)
        throw Error("Import scope or permission changed.");
      if (ports.pipeline.problems(bundle).length || bundleClashes(bundle, renames).length)
        throw Error("Review the bundle and choose unused names.");
      const staged = { providers: [], connections: [], definitions: [] };
      const resources = ports.pipeline.relocate(bundle,
        r => uniqueId(r.kind.toLowerCase().replaceAll(" ", "-") + "-"),
        r => renames[r.kind + ":" + r.name] || r.name);
      for (const r of resources) {
        if (r.kind === "Provider") staged.providers.push(r.content);
        else if (r.kind === "Connection") staged.connections.push(r.content);
        else if (r.kind !== "Pipeline") staged.definitions.push({ ...r.content, kind: r.kind });
      }
      for (const r of resources.filter(x => x.kind === "Pipeline")) {
        const snapshot = r.content;
        snapshot.organisationId = scopeModel.activeOrganisationId;
        snapshot.namespaceId = scopeModel.activeNamespaceId;
        staged.definitions.push({
          id: r.id, name: r.name,
          kind: "Pipeline",
          version: r.version,
          description: "Imported from a configuration bundle.",
          usedBy: 0,
          icon: "workflow",
          content: JSON.stringify(snapshot, null, 2),
        });
      }
      for (const [key, items] of Object.entries(staged)) state[key].push(...items);
      persist();
      return bundle.resources.length;
    }
    function readBundleFile(file) {
      if (!file) return;
      const reader = files.reader(file);
      const current = fileOperation("bundle", reader, "import-bundle");
      reader.onerror = () => {
        if (current()) toast("The selected bundle could not be read.", "warning");
      };
      reader.onload = () => {
        if (!current()) return;
        let bundle, problems;
        try {
          bundle = ports.pipeline.decode(String(reader.result));
          if (bundle?.bundleVersion !== 1 || !Array.isArray(bundle.resources)) throw Error();
          problems = ports.pipeline.problems(bundle);
        } catch (_) {
          toast("This file is not a Unify configuration bundle.", "warning");
          return;
        }
        const clashes = bundleClashes(bundle);
        if (clashes.length || problems.length) {
          openModal("bundle-import", { bundle, clashes, problems });
          return;
        }
        const count = importBundle(bundle);
        render();
        toast(`Imported ${count} resources into namespace ${activeNamespace().name}.`);
      };
      reader.readAsText(file);
    }

    return {
      exportBundle, bundleClashes, importBundle, readBundleFile
    };
  }

  function createInspector(bundle) {
    "use strict";
    const { parse, inputs, effectiveSettings } = bundle;

    return function inspectBundle(input) {
      const { resources } = parse(input);
      const byId = new Map(resources.map(resource => [resource.id, resource]));
      const pipelines = resources.filter(r => r.kind === "Pipeline");
      if (!pipelines.length) throw Error("This bundle has no pipeline.");

      function inspectPipeline(resource) {
        const { stages, bindings = [], engine, output, operationSettings } = resource.content;
        const destination = output?.table || output?.name;
        return {
          name: resource.name, version: resource.version, engine: engine || "Automatic",
          inputs: bindings.map(binding => {
            const reader = byId.get(binding.providerId);
            return {
              name: binding.name, reader: reader.name, version: reader.version,
              format: reader.content.format, connection: byId.get(binding.connectionId)?.name,
              settings: binding,
            };
          }),
          stages: stages.map(stage => {
            const { name, kind, sql, ...settings } = stage;
            let reads;
            try { reads = inputs(stage, bindings); }
            catch { reads = null; } // An incomplete SQL draft can still be inspected.
            return {
              name, kind, sql, settings, inputs: reads,
              destination: kind === "Output" ? destination : stage.output,
            };
          }),
          destination,
          connection: byId.get(output?.connectionId)?.name,
          output,
          settings: effectiveSettings(operationSettings ?? {}),
        };
      }

      return {
        pipelines: pipelines.map(inspectPipeline),
        references: resources.filter(r => r.kind !== "Pipeline").map(r => ({
          kind: r.kind, name: r.name, version: r.version,
          format: r.content.format || r.content.connector, settings: r.content,
        })),
      };
    };
  }

  function createViewer(inspect, publish) {
    "use strict";
    let revision = 0, disposed = false;

    async function select(name, readText) {
      if (disposed) return;
      const current = ++revision;
      publish({ name, loading: true });
      let inspection;
      try {
        const text = await readText();
        if (current !== revision) return;
        inspection = inspect(text);
      } catch (error) {
        if (current === revision) publish({ name, error: error.message });
        return;
      }
      publish({ name, inspection });
    }

    function dispose() {
      disposed = true;
      revision++;
    }

    function clear() {
      if (disposed) return;
      revision++;
      publish({ empty: true });
    }

    return { select, clear, dispose };
  }

  // Workbench actions and training

  function createActions(ports) {
    "use strict";
    const {
      sessionRecord, state, reportDecision, closeModal, persist, render, dispatch,
      openModal, applyReplacement, applyInlineEditor, reviewNullable, focusInvalid, setupAction, structureAction,
      configurationAction, navigate, drawModal, redrawBrowser, focusStage, focusEditorMode, renderResultsOnly,
      focusIssue, focusIssuesTab, beginRun, cancelRun, sqlQueryStage, D, replaceSQL,
      queryInputNames, C, setStageSQL, stageSQL, toast, configurationContext, configuredStage,
      failedPreview, uniqueId, relink, markDirty, reads, modalError,
      saveValues, invalidatePreview, now, designSnapshot, currentSample, openConfiguration, continuePipeline,
      checkExecutionTarget, executionTarget, submitExecution, download, resultRows, savedPipelineDesign, seedStageConfigurations,
      exportBundle, inspectBundle, chooseBundle, collectRenames, bundleClashes, importBundle, csvAction,
      guideStep, capConfiguredResult, bindingTable, priorResults
    } = ports;
    function bindingSQL(binding) {
      return `SELECT ${binding.alias}.*\nFROM ${binding.name} AS ${binding.alias};`;
    }
    function queryBinding(binding) {
      const stage = sqlQueryStage(
        "Open a SQL pipeline before querying a binding.",
      );
      if (!stage) return;
      replaceSQL(stage, bindingSQL(binding), [binding.name], []);
    }

    function performAction(action, args, decision) {
      const pending = sessionRecord().pendingStage;
      if (action === "discard-parked") {
        const m = state.modal;
        if (!pending || m.pendingId !== pending.id || !reportDecision(ports.commands.check(m.action, m.args))) return;
        delete sessionRecord().pendingStage;
        closeModal();
        persist();
        render();
        dispatch(m.action, m.args);
        return;
      }
      if (pending && (["setup-start", "new-pipeline", "park-edits"].includes(action) ||
          (["open-pipeline", "configure-pipeline"].includes(action) && args.id !== state.pipelineId))) {
        openModal("parked-edits", { pendingName: pending.editor.name, pendingId: pending.id, action, args });
        return;
      }
      if (action === "confirm-replacement") {
        const m = state.modal;
        if (m?.type !== "replacement") return;
        closeModal();
        applyReplacement(m.change);
        return;
      }
      if (action === "undo-edit") {
        const u = ports.undoEdit;
        ports.undoEdit = null;
        if ((u?.stage === ports.selected() && u?.revision === state.revision) || (u?.editor && u.editor === state.configEditor))
          u.restore();
        render();
        return;
      }
      if (decision.apply && !applyInlineEditor()) return;
      if (action === "bulk-nullable") return reviewNullable();
      if (action === "fix-edits") {
        focusInvalid();
        return;
      }
      if (action.startsWith("setup-") || ["park-edits","resume-edits"].includes(action)) {
        if (setupAction(action, args)) return;
      }
      if (
        structureAction(action, args) ||
        catalogueViewAction(action, args)
      )
        return;
      // Stage and version controls exist only on a workbench with a
      // pipeline (the empty workbench offers New pipeline instead).
      if (configurationAction(action, args)) return;
      if (catalogueAction(action, args)) return;
      if (action === "close-modal") {
        closeModal();
        return;
      }
      if (action === "backdrop-close") {
        closeModal();
        return;
      }
      if (action === "navigate") {
        navigate(args.view);
        return;
      }
      if (action === "open-workspace") {
        navigate("workspace");
        return;
      }
      if (action === "guide") {
        openModal("guide");
        return;
      }
      if (action === "command") {
        openModal("command");
        return;
      }
      if (action === "explorer-tab") {
        state.explorerTab = args.tab;
        if (state.modal?.type === "catalog") drawModal();
        else render();
        return;
      }
      if (action === "source-toggle") {
        state.expanded[args.id] = !state.expanded[args.id];
        redrawBrowser();
        return;
      }
      if (action === "select-stage") {
        state.selectedStage = args.id;
        state.editorMode = "sql";
        render();
        focusStage();
        return;
      }
      if (action === "editor-mode") {
        state.editorMode = args.mode;
        render();
        focusEditorMode();
        return;
      }
      if (action === "result-tab") {
        state.resultTab = args.tab;
        renderResultsOnly();
        return;
      }
      if (action === "jump-error") {
        const stage = state.stages.find(s => s.id === args.id);
        if (!stage) return;
        state.selectedStage = stage.id;
        state.editorMode = "sql";
        render();
        focusIssue();
        return;
      }
      if (action === "inspect-issues") {
        state.resultTab = "issues";
        renderResultsOnly();
        focusIssuesTab();
        return;
      }
      if (action === "show-issues") {
        state.resultTab = "issues";
        renderResultsOnly();
        return;
      }
      if (action === "sort-result") {
        state.resultSort = {
          key: args.key,
          desc:
            state.resultSort?.key === args.key
              ? !state.resultSort.desc
              : false,
        };
        renderResultsOnly();
        return;
      }
      if (action === "preview-stage") {
        closeModal();
        beginRun(false);
        return;
      }
      if (action === "run-pipeline") {
        beginRun(true);
        return;
      }
      if (action === "cancel-run") {
        cancelRun();
        return;
      }
      if (action === "definition") {
        openModal("definition", {
          id: args.id,
          version: Number(args.version) || undefined,
        });
        return;
      }
      if (action === "library-filter") {
        state.libraryFilter = args.kind;
        render();
        return;
      }
      if (action === "run-detail") {
        openModal("run", { id: args.id });
        return;
      }
      if (action === "row-detail") {
        openModal("row", { index: Number(args.index) });
        return;
      }
      if (action === "save-version") {
        // Without stages the check at the top of dispatch has returned.
        openModal("save-version", {
          continueNew: args.continueNew === "true",
          continueTo: args.continue,
          continueId: args.continueId,
        });
        return;
      }
      if (action === "versions") {
        openModal("versions");
        return;
      }
      if (action === "add-stage") {
        if (!state.running) openModal("add-stage");
        return;
      }
      if (action === "stage-settings") {
        openModal("stage-settings");
        return;
      }
      if (action === "catalog-mobile") {
        state.explorerTab = "providers";
        openModal("catalog");
        return;
      }
      if (action === "expand-editor") {
        state.editorExpanded = !state.editorExpanded;
        render();
        return;
      }
      if (action === "use-query") {
        const d = state.definitions.find((x) => x.id === args.id);
        const stage = sqlQueryStage(
          "Open a SQL pipeline before opening this query in the workbench.",
        );
        if (!stage) return;
        const sql = d.content || D.sql;
        replaceSQL(stage, sql, d.inputs || queryInputNames(sql),
          C.clone(d.parameters || (sql.includes("?") ? [{ name: "minimumUnits", type: "INT32", value: 0, required: true }] : [])));
        return;
      }
      if (action === "insert-field") {
        const stage = sqlQueryStage(
          "Open a SQL pipeline before inserting a field.",
        );
        if (!stage) return;
        const source = state.sources.find(
            (s) => s.id === args.source,
          ),
          field = args.field,
          ref =
            source.alias +
            "." +
            (/^[A-Za-z_]\w*$/.test(field)
              ? field
              : '"' + field.replace(/"/g, '""') + '"');
        state.selectedStage = stage.id;
        setStageSQL(
          stageSQL(stage).replace(/\s+FROM\b/i, `, ${ref}\nFROM`),
          stage,
        );
        state.editorMode = "sql";
        render();
        toast(
          "Inserted " +
            ref +
            ". Use AS if you need a different result name.",
        );
        return;
      }
      if (action === "reset-query") {
        const stage = sqlQueryStage(
          "Open a SQL pipeline before restoring the sample query.",
        );
        if (!stage) return;
        replaceSQL(stage, D.sql, queryInputNames(D.sql), [{ name: "minimumUnits", type: "INT32", value: state.minimumUnits, required: true }]);
        return;
      }
      if (action === "invalid-example") {
        const stage = sqlQueryStage(
          "Open a SQL pipeline before using this example.",
        );
        if (!stage) return;
        state.selectedStage = stage.id;
        setStageSQL(
          D.branchSQL.replace("Instruments AS i", "InstrumentMaster AS i"),
          stage,
        );
        state.editorMode = "sql";
        closeModal();
        state.view = "workspace";
        render();
        beginRun(false);
        return;
      }
      if (action === "validate-query") {
        let context;
        try {
          context = configurationContext();
          configuredStage(state.stages.indexOf(ports.selected()), context);
          state.checked = true;
          toast(
            "Local query and input checks passed. Full Calcite validation is not connected.",
          );
        } catch (error) {
          state.checked = false;
          failedPreview(error, ports.selected(), context);
          toast(error.message, "warning");
        }
        render();
        return;
      }
      if (action === "format-query") {
        setStageSQL(
          stageSQL()
            .split("\n")
            .map((line) => line.replace(/\s+$/, ""))
            .join("\n"),
        );
        render();
        toast("Query formatting updated.");
        return;
      }
      if (action === "choose-stage-type" || action === "add-binding-query") {
        const binding = action === "add-binding-query" && state.sources.find(b => b.id === args.id);
        const kind = binding ? "SQL query" : args.kind;
        let position =
          state.stages.findIndex((s) => s.id === state.selectedStage) + 1;
        if (position >= state.stages.length)
          position = Math.max(1, state.stages.length - 1);
        const id = uniqueId("stage-"),
          n = state.stages.length + 1;
        const stage = {
          id,
          name: kind + " stage " + n,
          kind,
          icon: {
            "SQL query": "code",
            Transform: "sliders",
            Join: "join",
            Validation: "shield",
          }[kind],
          input: state.stages[position - 1].output,
          output: "StageResult" + n,
          version: 1,
        };
        if (binding) {
          stage.input = binding.name;
          stage.sql = bindingSQL(binding);
          stage.inputs = [binding.name];
        }
        let suffix = n;
        while (state.stages.some(item => item.output === stage.output))
          stage.output = "StageResult" + (++suffix);
        if (kind === "Join") {
          stage.joinType = "LEFT";
          stage.right = "Instruments";
          stage.leftKey = "isin";
          stage.rightKey = "isin";
        }
        state.stages.splice(position, 0, stage);
        relink();
        state.selectedStage = id;
        state.editorMode = kind === "Join" ? "visual" : "sql";
        markDirty();
        closeModal();
        render();
        toast("Stage added. Its result is available to subsequent stages.");
        return;
      }
      if (["move-stage-up", "move-stage-down", "confirm-move-stage"].includes(action)) {
        const stage = ports.selected(), i = state.stages.indexOf(stage);
        const confirmed = action === "confirm-move-stage";
        const direction = confirmed ? state.modal.direction : action === "move-stage-up" ? -1 : 1;
        const adjacent = state.stages[i + direction];
        if (!adjacent || [stage, adjacent].some(s => ["Source", "Output"].includes(s.kind))) return;
        // Only the two stages crossing one another can lose a dependency.
        const [producer, consumer] = direction < 0 ? [adjacent, stage] : [stage, adjacent];
        const inputs = reads(consumer);
        const warning = !inputs.length
          ? `Cannot verify this order while the SQL in “${consumer.name}” is unresolved.`
          : inputs.includes(producer.output)
            ? `“${consumer.name}” reads ${producer.output} from “${producer.name}”. This move puts the consumer first. Preview will fail until you change the input or restore the order.`
            : "";
        if (warning && !confirmed) return openModal("move-stage", { stageName: stage.name, direction, warning });
        [state.stages[i], state.stages[i + direction]] = [adjacent, stage];
        relink();
        markDirty();
        closeModal();
        render();
        toast(warning ? "Stage moved. Review the inputs for " + consumer.name + "." : "Stage moved.");
        return;
      }
      if (action === "remove-stage") {
        openModal("remove-stage");
        return;
      }
      if (action === "confirm-remove-stage") {
        const i = state.stages.findIndex(
          (s) => s.id === state.selectedStage,
        );
        state.stages.splice(i, 1);
        relink();
        state.selectedStage = state.stages[Math.max(0, i - 1)].id;
        markDirty();
        closeModal();
        render();
        toast("Stage removed from the unsaved pipeline.");
        return;
      }
      if (action === "confirm-save" || action === "save-copy") {
        const published = state.definitions.find(
          (definition) => definition.id === state.pipelineId,
        );
        if (action !== 'save-copy' && published && published.version !== ports.savedRevision.version) {
          modalError(
            "Another design workspace saved a newer revision. Reopen the latest pipeline from the namespace, or create a new pipeline from this draft.",
          );
          return;
        }
        const { name, note } = saveValues();
        if (!name) {
          modalError("Give the pipeline a name.");
          return;
        }
        if ((state.version === 0 || action === "save-copy") && state.definitions.some(d => d.kind === "Pipeline" && d.name.toLowerCase() === name.toLowerCase()))
          return modalError("A pipeline already uses this name. Choose a different name.");

        if (action === "save-copy") {
          state.pipelineId = uniqueId("pipeline-current-");
          state.version = 0;
          invalidatePreview();
        }
        if (state.version > 0) state.snapshots.push({
          ...ports.savedRevision,
          date: new Date(now()).toISOString(),
          note: "Previous saved revision",
        });
        state.name = name;
        state.version++;
        state.dirty = false;
        state.lastSaved = new Date(now()).toISOString();
        ports.savedRevision = designSnapshot();
        const def = state.definitions.find(
          (d) => d.id === state.pipelineId,
        );
        if (def) {
          def.name = name;
          def.version = state.version;
          def.content = JSON.stringify(ports.savedRevision, null, 2);
        }
        else if (state.version === 1) {
          state.definitions.push({ id: state.pipelineId, name, version: 1, kind: "Pipeline",
            description: "Configured local pipeline.", icon: "workflow", content: JSON.stringify(ports.savedRevision, null, 2) });
        }
        delete sessionRecord().setup;
        if (currentSample()) state.preview.version = state.version;
        ports.savedRevision.note = note;
        const stored = persist();
        const continueNew = !!state.modal?.continueNew,
          continueTo = state.modal?.continueTo,
          continueId = state.modal?.continueId;
        closeModal();
        render();
        toast(
          stored
            ? "Version " +
                state.version +
                " saved locally. Prior runs keep their original version."
            : "Version created for this session; export it to keep a copy.",
        );
        if (continueNew) openConfiguration("pipeline", { isNew: true });
        else if (continueTo) continuePipeline(continueTo, continueId);
        return;
      }
      if (["run-saved", "execute-pipeline", "repeat-run", "confirm-execution"].includes(action)) {
        try {
          if (action === "confirm-execution") {
            const m = state.modal;
            if (m?.type !== "execution-review") return;
            checkExecutionTarget(m.target);
            if (!m.original && JSON.stringify(executionTarget(m.target.savedId)) !== JSON.stringify(m.target))
              throw Error("The design changed. Review the execution again.");
            const run = submitExecution(m.target, m.original?.id);
            closeModal();
            render();
            toast("Execution " + run.id + " submitted as a background job (simulated). Follow it in Run history.");
          } else {
            const original = action === "repeat-run" && state.runs.find(r => r.id === args.id);
            const savedId = action === "run-saved" ? args.id :
              state.session.role === "Operator" ? state.pipelineId : null;
            const target = action === "repeat-run" ? ports.replayTargets.get(original?.id) : executionTarget(savedId);
            checkExecutionTarget(target);
            openModal("execution-review", { target, original: original && { id: original.id, destination: original.destination } });
          }
        } catch (error) {
          if (action === "confirm-execution") modalError(error.message);
          else toast(error.message, "warning");
        }
        return;
      }
      if (action === "export-csv") {
        if (!currentSample()) return toast("Preview again before exporting.", "warning");
        download(
          "unify-preview.csv",
          C.csv({ ...state.result, rows: resultRows() }),
          "text/csv;charset=utf-8",
        );
        toast("Preview CSV prepared. Unquoted \\N represents null.");
        return;
      }
      if (action === "visualize" || action === "export-design") {
        let bundle;
        try {
          const saved = args.id && state.definitions.find(d => d.id === args.id);
          const design = saved ? savedPipelineDesign(saved) : designSnapshot();
          if (saved) {
            Object.assign(design, { name: saved.name, version: saved.version, pipelineId: saved.id });
            seedStageConfigurations(design.stages, design.sql ?? "");
          }
          bundle = exportBundle(design);
          if (action === "visualize") {
            openModal("visualizer", { inspection: inspectBundle(bundle), origin: saved ? "Saved version" : "Current Workbench design" });
            return;
          }
        } catch (error) { toast(error.message, "warning"); return; }
        download(
          "unify-bundle.json",
          ports.pipeline.serialize(bundle),
          "application/json",
        );
        toast("Configuration bundle exported with its pinned dependencies and settings.");
        return;
      }
      if (action === "import-bundle") {
        chooseBundle();
        return;
      }
      if (action === "confirm-bundle-import") {
        const m = state.modal,
          renames = {};
        if (m.problems.length) return;
        collectRenames(renames);
        if (
          m.clashes.some((key) => !renames[key]) ||
          bundleClashes(m.bundle, renames).length
        ) {
          modalError("Give every clashing resource a new, unused name. Nothing was imported.");
          return;
        }
        const count = importBundle(m.bundle, renames, m.owner);
        closeModal();
        render();
        toast(`Imported ${count} resources under the new names.`);
        return;
      }
    }
    function catalogueAction(action, args) {
      if (csvAction(action, args)) return true;
      if (action === "open-provider-directory") {
        navigate("providers");
        return true;
      }
      if (action === "provider-detail") {
        guideStep(2);
        openModal("provider", {
          id: args.id,
          version: Number(args.version) || undefined,
        });
        return true;
      }
      if (action === "provider-section") {
        state.modal.section = args.section;
        drawModal();
        return true;
      }
      if (action === "provider-filter") {
        state.providerFilter = args.filter;
        render();
        return true;
      }
      if (action === "source-detail") {
        openModal("source", { id: args.id });
        return true;
      }
      if (action === "preview-binding") {
        const binding = state.sources.find(b => b.id === args.id);
        let sample, error;
        try {
          const context = configurationContext();
          sample = capConfiguredResult(bindingTable(binding, context), context);
        } catch (failure) {
          error = failure.message;
        }
        openModal("input-sample", { name: binding.name, sample, error });
        return true;
      }
      if (action === "use-source") {
        const binding = state.sources.find((s) => s.id === args.id);
        if (binding) queryBinding(binding);
        return true;
      }
      if (action === "inspect-stage-result") {
        openModal("stage-result", { id: args.id });
        return true;
      }
      if (action === "query-stage-result") {
        // The dialog offers this only for a selected SQL query stage.
        const stage = priorResults().find((s) => s.id === args.id);
        replaceSQL(ports.selected(), "SELECT *\nFROM " + stage.output + ";", [stage.output], []);
        return true;
      }
      return false;
    }
    function catalogueViewAction(action, args) {
      if (action === "catalogue-mode") {
        state.catalogueMode = args.mode;
        persist();
        render();
        return true;
      }
      if (action === "browser-width") {
        state.browserWidth =
          state.browserWidth >= ports.BROWSER_WIDE ? null : ports.BROWSER_WIDE;
        persist();
        render();
        return true;
      }
      if (action === "connection-mode") {
        state.connectionMode = args.mode;
        persist();
        render();
        return true;
      }
      if (action === "catalogue-page") {
        state.cataloguePages[args.group] = Math.max(
          1,
          Number(args.page),
        );
        persist();
        render();
        return true;
      }
      return false;
    }

    return {
      performAction, catalogueAction, catalogueViewAction
    };
  }

  function createTraining(lessonCSV) {
    "use strict";
    const firstHolding = { portfolio: "Growth, Europe", isin: "GB0001000002", units: 100, price: 12.5, currency: "GBP" };
    function validHoldings(records) {
      return Array.isArray(records) && records.length === 12 &&
        Object.keys(records[0]).length === 5 &&
        Object.entries(firstHolding).every(([key, value]) => records[0][key] === value) &&
        records.every(row => Number.isInteger(row.units) && Number.isFinite(row.price)) &&
        records[11].units === 70 && records[11].price === 24.25;
    }
      function validateLessonFile(file, text) {
        const normalize = value => value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trimEnd();
        const actual = normalize(text), expected = normalize(lessonCSV);
        if (file.name !== "holdings.csv") return "Select holdings.csv. Rename a numbered download in a separate folder.";
        if (actual.split("\n")[0] !== expected.split("\n")[0]) return "The header must be Account,ISIN,Quantity,Price,Currency.";
        if (actual !== expected) return "Use the unchanged lesson file with all 12 original holdings.";
      }
    let sink;
    async function captureDownload(action) {
      const captured = { name: "", text: "" };
      sink = captured;
      try { await action(); return captured; }
      finally { sink = undefined; }
    }
    function onDownload(name, text) {
      if (!sink) return false;
      Object.assign(sink, { name, text });
      return true;
    }
    function progression() {
      let index = 0, review = 0;
      return {
        get index() { return index; },
        get review() { return review; },
        advance() { review = ++index; },
        previous() { review = Math.max(0, review - 1); },
        resume() { review = index; },
        next() { review = Math.min(index, review + 1); },
      };
    }

    return { progression, firstHolding, validHoldings, validateLessonFile, captureDownload, onDownload };
  }
});
