"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const { parse } = require("acorn");
const { simple } = require("acorn-walk");

const root = path.resolve(__dirname, "..");
function projectFiles(dir = "") {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const file = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : projectFiles(file);
    return [file];
  });
}

// Boundaries
{
  const { analyze } = require("eslint-scope");
  const posix = path.posix;

  const allowed = {
    presentation: ["presentation", "contracts", "shared"],
    shared: ["shared"],
    contracts: ["contracts"],
    application: ["application", "contracts", "domain", "runtime"],
    domain: ["domain", "contracts", "runtime"],
    runtime: ["runtime", "@xmldom", "shared"],
  };
  const browser = new Set(["window", "self", "globalThis", "document", "location", "navigator",
    "localStorage", "sessionStorage", "indexedDB", "File", "FileReader", "Blob", "fetch", "XMLHttpRequest",
    "setTimeout", "setInterval", "requestAnimationFrame"]);
  const builtins = new Set([
    "Array", "Boolean", "Date", "Error", "Intl", "JSON", "Map", "Math", "Number", "Object",
    "Promise", "RangeError", "RegExp", "Set", "String", "Symbol", "TypeError", "WeakMap", "WeakSet",
    "Infinity", "NaN", "undefined", "parseFloat", "parseInt", "structuredClone", "module", "exports",
  ]);

  function layerOf(file) {
    const name = file.replace(/^js\//, "").replace(/\.js$/, "").split("/")[0];
    return name === "html" ? "shared" : name;
  }

  function violations(files) {
    const errors = [], registrations = new Map();
    function check(file, source) {
      const layer = layerOf(file);
      const ast = parse(source, { ecmaVersion: "latest", sourceType: "module", ranges: true, locations: true });
      const report = (node, issue) => errors.push(file + ":" + node.loc.start.line + " " + issue);
      function dependency(node, registered = false) {
        if (typeof node?.value !== "string") return report(node || ast, "dynamic dependency");
        const name = !registered && node.value.startsWith(".")
          ? posix.join(posix.dirname(file), node.value) : node.value;
        if (allowed[layer] && !allowed[layer].includes(layerOf(name)))
          report(node, "forbidden dependency " + name);
      }
      const definitions = new Set();
      simple(ast, {
        ImportDeclaration: node => dependency(node.source),
        ImportExpression: node => dependency(node.source),
        ExportNamedDeclaration: node => { if (node.source) dependency(node.source); },
        ExportAllDeclaration: node => dependency(node.source),
        CallExpression(node) {
          const { callee, arguments: args } = node;
          if (callee.name === "require") {
            definitions.add(callee);
            dependency(args[0]);
          }
          if (callee.object?.name !== "UnifyModules" || callee.property?.name !== "define") return;
          definitions.add(callee.object);
          const [id, deps] = args;
          const expected = file.replace(/^js\//, "").replace(/\.js$/, "");
          if (id?.value !== expected || deps?.type !== "ArrayExpression")
            return report(node, "expected literal module id matching file and a dependency list");
          if (registrations.has(id.value)) report(node, "duplicate registration " + id.value);
          deps.elements.forEach(dep => dependency(dep, true));
          registrations.set(id.value, deps.elements.map(dep => dep?.value));
        },
      });
      if (layer === "bootstrap" || file === "js/browser.js") return;
      const scope = analyze(ast, { ecmaVersion: 2022, sourceType: "module" });
      for (const { identifier } of scope.globalScope.through) {
        const name = identifier.name;
        if (definitions.has(identifier)) continue;
        if (layer === "presentation" && name === "document") continue;
        if (allowed[layer] && layer !== "runtime" && !builtins.has(name)) {
          report(identifier, "undeclared dependency " + name);
          continue;
        }
        if (browser.has(name) || /^Unify[A-Z]/.test(name) ||
            ["createEvaluator", "defaultOperationSettings", "compatibleConnection", "runtimeSampleKey", "defaultJoinProjection"].includes(name))
          report(identifier, "forbidden global " + name);
      }
    }

    for (const [file, source] of Object.entries(files)) {
      if (!file.endsWith(".html")) check(file, source);
      else for (const [, attrs, body] of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        if (body.trim()) errors.push(file + " contains inline script");
        if (body.trim()) check(file + "#" + (attrs.match(/\bid=["']([^"']+)/)?.[1] || "inline"), body);
      }
    }
    const visiting = new Set(), complete = new Set();
    function visit(id) {
      if (complete.has(id)) return;
      if (visiting.has(id)) return errors.push("registration cycle at " + id);
      visiting.add(id);
      for (const dep of registrations.get(id)) {
        if (!registrations.has(dep)) errors.push(id + " missing registration " + dep);
        else visit(dep);
      }
      visiting.delete(id);
      complete.add(id);
    }
    registrations.forEach((_, id) => visit(id));
    return errors;
  }

  test("reject effects, runtime helpers and DOM dependencies at their source", () => {
    for (const [file, source, expected] of [
      ["js/presentation.js", "const data = require('./runtime')", /forbidden dependency js\/runtime/],
      ["js/application.js", "const io = require('./browser')", /forbidden dependency js\/browser/],
      ["js/html.js", "const state = document.body", /document/],
      ["presentation/icon.js", "const format = UnifyConfig.convert", /UnifyConfig/],
      ["presentation/grid.js", "const store = window['localStorage']; store.getItem('x')", /window/],
      ["presentation/page.js", "const {localStorage: alias} = globalThis", /globalThis/],
      ["presentation/search.js", "const data = require('../runtime/pipeline')", /runtime\/pipeline/],
      ["presentation/card.js", "UnifyModules.define('presentation/card', ['application/read'], () => {})", /application\/read/],
      ["application/edit.js", "function apply() { document.querySelector('form') }", /document/],
      ["domain/save.js", "const page = require('../presentation/page')", /presentation\/page/],
      ["runtime/parser.js", "import { show } from '../presentation/popup.js'", /presentation\/popup/],
      ["third.html", "<script>const io = localStorage</script>", /localStorage/],
    ]) assert.match(violations({ [file]: source }).join("\n"), expected, file);
  });

  test("catch indirect runtime dependencies, missing registrations and cycles", () => {
    const modules = {
      "presentation/view.js": "UnifyModules.define('presentation/view', ['presentation/helper'], () => {})",
      "presentation/helper.js": "UnifyModules.define('presentation/helper', ['runtime/sql'], () => {})",
    };
    assert.match(violations(modules).join("\n"), /presentation\/helper.*runtime\/sql/);
    delete modules["presentation/helper.js"];
    assert.match(violations(modules).join("\n"), /missing.*presentation\/helper/);
    modules["presentation/helper.js"] = "UnifyModules.define('presentation/helper', ['presentation/view'], () => {})";
    assert.match(violations(modules).join("\n"), /cycle/);
  });

  test("inline scripts are rejected and missing registrations still surface", () => {
    const page = body => ({ "index.html": '<script id="unify-app">' + body + '</script>' });
    assert.match(violations(page("UnifyModules.define('index.html#unify-app', ['presentation/missing'], () => {})"))
      .join("\n"), /missing registration presentation\/missing/);
    assert.match(violations(page("const model = UnifyNewService.get()")).join("\n"), /UnifyNewService/);
    assert.match(violations(page("const model = window.UnifyNewService.get()")).join("\n"), /forbidden global window/);
  });

  test("ignore prose and accept presentation helpers without giving them service access", () => {
    assert.deepEqual(violations({
      "presentation/view.js": "UnifyModules.define('presentation/view', ['presentation/text'], text => text)",
      "presentation/text.js": "UnifyModules.define('presentation/text', [], () => 'document / UnifyPipeline')",
      "application/save.js": "function save(document) { return document.name }",
    }), []);
  });

  test("an undeclared helper, ambient service alias or new inline script cannot bypass the boundary", () => {
    for (const [file, source, expected] of [
      ["presentation/row.js", "function render() { return evaluateSample() }", /evaluateSample/],
      ["presentation/row.js", "const load = require; load('../runtime/engine')", /require/],
      ["runtime/engine.js", "const browser = globalThis; browser.localStorage.clear()", /globalThis/],
      ["index.html", '<script id="new-panel">window.UnifyConfig.map()</script>', /window/],
    ]) assert.match(violations({ [file]: source }).join("\n"), expected, file);
  });

  test("every shipped script and inline block respects the module boundaries", () => {
    const files = {};
    for (const file of projectFiles()) {
      if (/\.(?:[cm]?js|html)$/.test(file) && file !== "js/tests.js" && !file.endsWith(".test.js"))
        files[file] = read(file);
    }
    assert.deepEqual(violations(files), []);
  });
}

// Catalogue
{
  const { createCatalogue: catalogue, createHierarchy: hierarchy } = require("./application");
  test("catalogue pages filter before slicing and pins cannot drift", () => {
    const providers = Array.from({length:101}, (_,i)=>({id:String(i),name:"A.Item"+i,version:2,dependencies:[]}));
    const state = {providers, providerVersions:[{...providers[0], version:1, dependencies:[{id:"d"}]}],
      snapshots:[{definitionId:"d",version:1,name:"old"}], definitions:[{id:"d",version:2,name:"current"}],
      cataloguePages:{A:3}, providerFilter:"All", catalogueConnector:"All"};
    const c = catalogue(state,{sources:[]});
    assert.equal(c.groups("").groups[0].slice.length,1);
    assert.equal(c.groups("item100").groups[0].slice[0].id,"100");
    assert.equal(c.definitionAt("d",1).name,"old");
    assert.equal(c.definitionUseCount("d"),1);
    assert.equal(c.hydrateBinding({providerId:"0",providerVersion:1}).providerSnapshot.version,1);
    assert.equal(c.hydrateBinding({providerId:"0",providerVersion:3}).providerSnapshot.available,false);
  });
  test("deletion rechecks drafts added after review", () => {
    const scopeModel={namespaces:[{id:"n"}], namespaceData:{n:{}}, sessions:{w:{contexts:{}}}};
    const state={hierarchyDelete:{kind:"namespaces",id:"n",name:undefined}};
    const service=hierarchy({state,scopeModel,namespaceResources: id=>scopeModel.namespaceData[id],captureScopedState(){}});
    assert.equal(service.deletionIssue("namespaces","n"),"");
    scopeModel.sessions.w.contexts.n={dirty:true};
    assert.throws(()=>service.deleteStructure(), /pending/);
    assert.equal(scopeModel.namespaces.length,1);
  });
}

// Commands
{
  const { createCommands, actions } = require("./application").commands;

  function fixture() {
    const state = { role: "Publisher", ownerValid: true, editor: { kind: "provider" } };
    const calls = [];
    const commands = createCommands(() => state, (action, args) => calls.push([action, args]));
    return { state, calls, ...commands };
  }

  test("direct commands recheck publication after opening a provider, view or import review", () => {
    const { state, calls, check, dispatch } = fixture();
    for (const editor of [{ kind: "provider" }, { kind: "query", view: true }]) {
      state.editor = editor;
      state.role = "Publisher";
      assert.ok(check("config-save").ok);
      state.role = "Editor";
      for (const action of ["config-save", "confirm-source", "confirm-binding", "csv-save", "confirm-bundle-import"])
        assert.equal(dispatch(action).code, "forbidden");
    }
    assert.deepEqual(calls, []);
    state.editor = { kind: "query", view: false };
    assert.ok(dispatch("config-save").ok);
    assert.equal(calls.length, 1);
  });

  test("five roles and sign-out use the same decisions for controls and dispatch", () => {
    const { state, calls, check, dispatch } = fixture();
    const examples = ["navigate", "save-version", "preview-stage", "publish-view", "run-saved", "structure-new"];
    for (const [role, allowed] of [
      ["Viewer", "100000"], ["Editor", "111000"], ["Publisher", "111100"],
      ["Operator", "100010"], ["Administrator", "111111"], [null, "000000"], ["constructor", "000000"],
    ]) {
      state.role = role;
      examples.forEach((name, i) => {
        const count = calls.length;
        assert.equal(check(name).ok, allowed[i] === "1");
        assert.equal(dispatch(name).ok, check(name).ok);
        assert.equal(calls.length - count, Number(allowed[i]));
      });
      assert.equal(check("sign-in", { role: "Viewer" }).ok, role === null);
    }
  });

  test("section operations, pending edits, scope, active preview and unknown commands fail closed", () => {
    const { state, calls, check, dispatch } = fixture();
    state.role = "Viewer";
    assert.ok(check("config-section", { section: "settings" }).ok);
    assert.equal(dispatch("config-section", { section: "preview" }).permission, "preview");
    assert.equal(dispatch("config-section", { section: "fields" }).permission, "edit");
    state.pending = true;
    assert.equal(dispatch("navigate").code, "forbidden");
    state.role = "Administrator";
    assert.equal(check("navigate").apply, true);
    state.running = true;
    assert.equal(dispatch("edit-field").code, "busy");
    assert.equal(dispatch("save-version").code, "busy");
    assert.ok(check("cancel-run").ok);
    state.running = false;
    state.ownerValid = false;
    assert.equal(dispatch("config-save").code, "owner");
    state.ownerValid = true;
    for (const action of [undefined, "", "constructor", "new-edit"])
      assert.equal(dispatch(action).code, "unknown");
    assert.equal(dispatch("config-section", { section: "unknown" }).code, "unknown");
    assert.deepEqual(calls, []);
  });

  test("confirmations require the same review, owner and revision at dispatch", () => {
    const { state, calls, dispatch } = fixture();
    const action = "confirm-bundle-import", args = { reviewId: "review-a" };
    state.owner = "first";
    state.revision = 4;
    assert.equal(dispatch(action, args).code, "stale");
    state.review = { type: "bundle-import", reviewId: "review-a", owner: "first", expected: 4 };
    assert.equal(dispatch(action, { reviewId: "previous" }).code, "stale");
    assert.equal(dispatch("confirm-replacement", args).code, "stale");
    state.owner = "second";
    assert.equal(dispatch(action, args).code, "stale");
    state.owner = "first";
    state.revision++;
    assert.equal(dispatch(action, args).code, "stale");
    assert.deepEqual(calls, []);
    state.review.expected = state.revision;
    assert.ok(dispatch(action, args).ok);
    assert.deepEqual(calls, [[action, args]]);
  });

  test("sign-in cannot install an unrecognised role", () => {
    const { state, calls, dispatch } = fixture();
    state.role = null;
    assert.equal(dispatch("sign-in", { role: "Superuser" }).ok, false);
    assert.deepEqual(calls, []);
    assert.ok(dispatch("sign-in", { role: "Viewer" }).ok);
  });

  test("the action inventory covers literal controls, palette entries and handler names", () => {
    const sources = ["index.html", "js/application.js", "js/presentation.js", "js/bootstrap.js"];
    // Training has its own button and action vocabulary independent of the Workbench.
    const page = sources.map(file => {
      const source = read(file);
      if (file.endsWith(".html")) return source;
      const ast = parse(source, { ecmaVersion: "latest" });
      const ignored = [];
      simple(ast, {
        FunctionDeclaration(node) {
          if (["createDemo", "createLesson"].includes(node.id.name)) ignored.push(node);
        },
      });
      return ignored.sort((a,b) => b.start - a.start).reduce((text, fn) =>
        text.slice(0, fn.start) + text.slice(fn.end), source);
    }).join("\n");
    const literals = /(?:\b(?:button|tiny)\(\s*|data-action=|\baction\s*(?:===|!==|:)\s*)["']([a-z][-a-z]+)["']/g;
    const names = Array.from(page.matchAll(literals), match => match[1]);
    assert.ok(names.length > 150);
    for (const name of names) assert.ok(actions.includes(name), name);
  });
}

// Composition
{
  const common = ["js/bootstrap.js", "js/html.js", "js/runtime.js",
    "js/browser.js", "js/application.js", "js/presentation.js"];

  test("all project scripts live directly in js/", () => {
    const scripts = projectFiles().filter(file => /\.[cm]?js$/.test(file));
    const expected = [...common, "js/data.js", "js/run-pipeline.js", "js/tests.js", "js/checks.test.js"];
    assert.deepEqual(scripts.sort(), expected.sort());
  });

  test("one application script exposes the same services to Node and offline pages", () => {
    const services = require("./application");
    const context = vm.createContext({});
    for (const file of common) {
      vm.runInContext(read(file), context, {filename: file});
    }
    const browser = vm.runInContext('UnifyModules.create()("application")', context);
    assert.deepEqual(Object.keys(browser).sort(), Object.keys(services).sort());
    assert.equal(typeof browser.inspectBundle, "function");
    assert.equal(typeof browser.createViewer, "function");
    assert.equal(typeof browser.commands.createCommands, "function");
    assert.equal(typeof browser.session.createContexts, "function");
  });

  for (const [page, scripts, styles] of [
    ["index.html", [common[0], "js/data.js", ...common.slice(1)],
      ["runtime/visualizer.css", "presentation/workbench.css"]],
    ["visualizer.html", common, ["runtime/visualizer.css"]],
  ]) {
    test(page + " loads its exact local assets in dependency order", () => {
      const html = read(page);
      const sources = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)/gi)].map(m => m[1]);
      const links = [...html.matchAll(/<link\b[^>]*\bhref=["']([^"']+)/gi)].map(m => m[1]);
      assert.deepEqual(sources, scripts);
      assert.deepEqual(links, styles);
      assert.doesNotMatch(html, /<style\b|<(?:img|iframe|audio|video|source)\b[^>]*\bsrc=/i);
      for (const file of [...links, ...sources]) {
        const content = read(file);
        assert.ok(content.trim(), file);
        if (file.endsWith(".css")) assert.doesNotMatch(content, /@import|url\(\s*["']?https?:/i);
      }
    });
  }

  test("module factories are scoped to an instance and report invalid wiring", () => {
    const registry = vm.runInNewContext(read("js/bootstrap.js") + "\nUnifyModules");
    registry.define("a", [], () => ({}));
    registry.define("b", ["a"], a => ({ a }));
    const first = registry.create();
    assert.equal(first("b").a, first("a"));
    assert.notEqual(first("a"), registry.create()("a"));
    assert.throws(() => registry.define("a", [], () => 1), /duplicate.*a/i);
    assert.throws(() => first("unknown"), /missing.*unknown/i);
    registry.define("loop", ["loop"], value => value);
    assert.throws(() => first("loop"), /cycle.*loop/i);
  });

  test("the Workbench opens a prepared model and never decodes a bundle on redraw", () => {
    const dialog = read("js/presentation.js").split('m.type === "visualizer"')[1].split("} else")[0];
    assert.doesNotMatch(dialog, /UnifyVisualizer\.render|inspectBundle|m\.bundle/);
    assert.match(dialog, /renderInspection\(m\.inspection\)/);
  });

  test("the standalone viewer discards cleared files and inspects the next selection without execution", async () => {
    const picker = new EventTarget();
    const content = { innerHTML: "", replaceChildren() { this.innerHTML = ""; } };
    const status = { textContent: "Read only" };
    const nodes = { "uv-file": picker, "uv-content": content, "uv-status": status };
    const html = read("visualizer.html");
    const document = Object.assign(new EventTarget(), {
      getElementById: id => nodes[id],
      currentScript: { dataset: { page: html.match(/data-page="([^"]+)"/)[1] } },
    });
    const context = vm.createContext({ window: new EventTarget(), document });
    for (const [, file] of html.matchAll(/<script src="([^"]+)"/g))
      vm.runInContext(read(file), context, { filename: file });
    document.dispatchEvent(new Event("DOMContentLoaded"));
    assert.equal(context.window.UnifyPipeline, undefined);
    assert.equal(context.window.createEvaluator, undefined);
    assert.equal(typeof context.window.UnifyBundle.parse, "function");
    assert.equal(context.UnifyPipeline, undefined);
    assert.equal(context.createEvaluator, undefined);
    const pending = Promise.withResolvers();
    picker.files = [{ name: "old.json", text: () => pending.promise }];
    picker.dispatchEvent(new Event("change"));
    picker.files = [];
    picker.dispatchEvent(new Event("change"));
    pending.resolve("{");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(content.innerHTML, "");
    assert.equal(status.textContent, "Read only");

    const draft = { bundleVersion: 1, resources: [{
      kind: "Pipeline", id: "draft", name: "Offline draft",
      content: { stages: [{ id: "pending", name: "New query", kind: "SQL query", sql: "SELECT" }] },
    }] };
    picker.files = [{ name: "draft.json", text: async () => JSON.stringify(draft) }];
    picker.dispatchEvent(new Event("change"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(status.textContent, "draft.json · Read only");
    assert.match(content.innerHTML, /Offline draft/);
    assert.equal(context.window.createEvaluator, undefined);
    assert.equal(context.window.UnifyPipeline, undefined);
  });

  test("controls and help render without a DOM, evaluator or Workbench state", () => {
    const escape = require("./html");
    const create = require("./presentation").createControls;
    const controls = create(escape);
    assert.equal(controls.badge("<&>"), "<span class='badge '>&lt;&amp;&gt;</span>");
    assert.match(controls.tiny("back", "Sam's", "arrow"), /aria-label='Sam&#39;s'/);
    assert.match(controls.button("save-version", "Save", "save"), /data-help='save-version'/);
    assert.equal(controls.helpTip("unknown-action"), "");
    assert.equal(require("..").engine.UnifyCore.escapeHtml, escape);
  });
}

// Contracts
{
  const pipeline = require("..");

  test("a portable draft can be inspected without granting any execution capability", () => {
    const draft = { bundleVersion: 1, resources: [{
      id: "draft", kind: "Pipeline", name: "Unfinished",
      content: { stages: [{ id: "pending", name: "New query", kind: "SQL query", sql: "SELECT" }] },
    }] };
    assert.deepEqual(pipeline.parse(pipeline.serialize(draft)), draft);
    assert.throws(() => pipeline.run(draft, { read: assert.fail, write: assert.fail }), /final Output/);
  });

  test("the package entry point keeps the portable runtime contract without a browser", () => {
    for (const name of ["pack", "problems", "decode", "parse", "serialize", "relocate", "inputs", "run"])
      assert.equal(typeof pipeline[name], "function", name);
    assert.equal(typeof document, "undefined");
  });
}

// Diagnostics
{
  const diagnostics = require("./application").createDiagnostics;
  test("bulk review follows identity through a reorder and skips hidden fields", () => {
    const fields=[{name:"x",include:false},{name:"y"},{name:"z",nullable:true}];
    const state={configEditor:{fields,kind:"mapping", rawTable:{rows:[]}}};
    let review;
    const model=diagnostics({state,C:{clone:structuredClone},openModal:(id,value)=>{review=value}});
    model.gridOptions(state.configEditor).filter="included";
    model.reviewNullable();
    fields.reverse();
    const ids = review.change.ids;
    assert.deepEqual(fields.filter(f=>ids.includes(model.fieldId(f))).map(f=>f.name),["y"]);
  });
}

// Drafts
{
  const drafts = require("./application").createDrafts;
  test("SQL edits return a caret and preserve aliases and literals on rename", () => {
    const { insertSQL, renameDatasetReferences } = drafts({CF: require("..").engine.UnifyConfig});
    assert.deepEqual(insertSQL("abc",1,2,"  "),{sql:"a  c",caret:3});
    assert.equal(renameDatasetReferences("SELECT 'old' AS old FROM old AS x", "old", "newRows"), "SELECT 'old' AS old FROM newRows AS x");
  });
}

// Evaluation
{
  const {createEvaluator} = require("..").evaluator;
  test("preview ignores an attached execution reader and uses the operation clock", () => {
    const ev = createEvaluator({}, {mode:"preview", now:()=>7, read(){assert.fail()}});
    const ctx = ev.configurationContext({previewLimit:1});
    assert.equal(ctx.deadline,7+Number(ctx.settings.deadlineMs));
    assert.equal(ev.sourcePreviewBudget({rows:[{},{}]},ctx,"input").rows.length,1);
    assert.throws(()=>createEvaluator({}, {mode:"execute"}), /reader/);
  });
  test("cancellation is observed before evaluating a stage", () => {
    const ev = createEvaluator({stages:[]}, {signal:{aborted:true}});
    assert.throws(()=>ev.configuredStage(0,ev.configurationContext()),/cancel/i);
  });
  const { createEvaluation: evaluation, createCatalogue } = require("./application");
  const data=require("./data");
  const pipeline=require("..");
  const {UnifyConfig:CF,UnifyRow:ROW}=require("..").evaluator;
  function fixture(){
    const state=structuredClone({providers:data.providers,providerVersions:[],definitions:data.definitions,snapshots:[],
      stages:data.stages,sql:data.sql,minimumUnits:0,connections:data.connections,providerSamples:{},csvSamples:{},
      output:{format:"JSON",name:"out.json"},operationSettings:{previewLimit:100,resultLimit:100}});
    const catalogue=createCatalogue(state,data);
    state.sources=data.initialBindings.map(catalogue.hydrateBinding);
    const service=evaluation({state,createCatalogue,createEvaluator,data});
    service.seedStageConfigurations();
    const bundle=pipeline.pack({stages:state.stages,output:state.output,bindings:data.initialBindings,pipelineId:"test",name:"Exposure",version:1},
      {...catalogue,connections:state.connections,seedStages:service.seedStageConfigurations});
    const read=({provider})=>CF.serialize(CF.good(provider.columns,data.sources.find(s=>s.id===provider.fixtureId).rows),
      {format:provider.format==="CSV"?"CSV":"JSON",header:true});
    return {state,service,bundle,read};
  }
  test("uncapped preview and host agree across six stages and own their caches",()=>{
   const {state,service,bundle,read}=fixture();
   const first=service.configurationContext();
   state.stages[3].parameters[0].value=1000;
   const second=service.configurationContext();
   const preview=service.configuredStage(5,first);
   const execution=pipeline.run(bundle,{read});
   assert.equal(preview.rows.length,12);
   assert.deepEqual(preview.columns,execution.columns);
   assert.deepEqual(preview.rows.map(r=>({...r})),execution.rows.map(r=>({...r})));
   assert.deepEqual(preview.rows.map(r=>r[ROW.LINEAGE]),execution.rows.map(r=>r[ROW.LINEAGE]));
   assert.deepEqual(preview.issues,execution.issues);
   assert.equal(preview.serialized,execution.text);
   assert.equal(service.configuredStage(5,first),preview);
   assert.ok(service.configuredStage(5,second).rows.length<12);
  });
  test("cancelling inside a host read prevents publication",()=>{
   const {bundle,read}=fixture(), signal={aborted:false};
   let writes=0;
   assert.throws(()=>pipeline.run(bundle,{signal,read(input){signal.aborted=true;return read(input)},write(){writes++}}),/cancel/i);
   assert.equal(writes,0);
  });
  test("source and output caps change independently",()=>{
    const {service}=fixture();
    const limited=service.configurationContext({previewLimit:2,resultLimit:100});
    service.configuredStage(5,limited);
    assert.ok(limited.coverage.some(c=>c.total>2 && c.taken===2));
    const output=service.configurationContext({previewLimit:100,resultLimit:2});
    const preview=service.configuredStage(5,output);
    assert.equal(JSON.parse(preview.serialized).length,2);
    assert.ok(output.coverage.every(c=>c.total===c.taken));
  });
}

// Files
{
  const createFiles = require("./browser").createFiles;
  test("a superseded read aborts, invalidates old bytes and keeps the chosen encoding", () => {
    let aborted = 0, encoding;
    class Reader {
      readAsText(file, charset) { encoding = charset; }
      abort() { aborted++; }
    }
    const files = createFiles({FileReader: Reader});
    const a = files.select("csv",{name:"a",size:1});
    const first = files.reader(a);
    first.readAsText(a,"UTF-16LE");
    const b = files.select("csv",{name:"b",size:2});
    assert.equal(encoding,"UTF-16LE");
    assert.equal(aborted,1);
    assert.notEqual(a.id,b.id);
    assert.throws(()=>files.reader(a),/expired/);
    files.dispose();
    assert.throws(()=>files.reader(b),/expired/);
  });
  test("download removes the link and revokes the URL even when click fails", () => {
    const events=[];
    const link={style:{},click(){throw Error("blocked")},remove(){events.push("removed")}};
    const files=createFiles({Blob, URL:{createObjectURL:()=> "x",revokeObjectURL:url=>events.push(url)},
      document:{createElement:()=>link,body:{appendChild(){}}}},fn=>fn());
    assert.throws(()=>files.download("a","é","text/plain"),/blocked/);
    assert.deepEqual(events,["removed","x"]);
  });
}

// Inspection
{
  const { inspectBundle: inspect, createViewer } = require("./application");

  function example() {
    return { bundleVersion: 1, resources: [
      { kind: "Pipeline", name: "Draft <img>", id: "draft", content: {
        bindings: [{ id: "one", name: "Input", providerId: "p", providerVersion: 2, connectionId: "c", parameters: {} }],
        stages: [
          { id: "load", name: "Load", kind: "Source", bindingId: "one", output: "SourceRows" },
          { id: "sql", name: "Query", kind: "SQL query", sql: "SELECT * FROM SourceRows", output: "Projected" },
          { id: "out", name: "Write", kind: "Output", input: "Projected" },
        ],
        output: { format: "JSON", name: "out.json", mode: "CREATE_NEW" },
        operationSettings: { previewLimit: 19 },
      } },
      { kind: "Provider", name: "Reader & Co", id: "p", version: 2,
        content: { id: "p", version: 2, format: "CSV", columns: [], dependencies: [], parameters: [] } },
      { kind: "Connection", name: "Local", id: "c", content: { id: "c", connector: "Files" } },
    ] };
  }

  function freeze(value) {
    if (value && typeof value === "object") {
      for (const child of Object.values(value)) freeze(child);
      Object.freeze(value);
    }
    return value;
  }

  test("inspection uses the runner's parser and dependencies without loading the evaluator", () => {
    const bundle = require("..").bundle;
    const context = vm.createContext({ module: { exports: {} }, require });
    vm.runInContext(read("js/runtime.js"), context);
    const isolated = context.module.exports;
    isolated.parse(example());
    assert.equal(isolated.engine.createEvaluator, undefined);
    assert.equal(typeof isolated.run, "function");
    assert.equal(typeof isolated.engine.createEvaluator, "function");
    assert.equal(bundle.run, undefined);
    assert.equal(bundle.parse, require("..").parse);
    assert.equal(bundle.inputs, require("..").inputs);
    assert.deepEqual(bundle.effectiveSettings({ previewLimit: 19 }),
      require("..").evaluator.createEvaluator({}, {}).configurationContext({previewLimit: 19}).settings);
  });

  test("inspection resolves pins, ordered dependencies, destinations and partial settings", () => {
    const model = inspect(freeze(example()));
    const [pipeline] = model.pipelines;
    assert.equal(pipeline.inputs[0].reader, "Reader & Co");
    assert.equal(pipeline.inputs[0].version, 2);
    assert.equal(pipeline.inputs[0].connection, "Local");
    assert.deepEqual(pipeline.stages.map(s => s.inputs), [["Input"], ["SourceRows"], ["Projected"]]);
    assert.equal(pipeline.stages.at(-1).destination, "out.json");
    assert.equal(pipeline.settings.resultLimit, 19);
    assert.equal(pipeline.settings.policy, "fail");
    assert.equal(model.references.length, 2);
  });

  test("incomplete SQL is inspectable, broken bundles are rejected and settings default consistently", () => {
    const doc = example();
    const design = doc.resources[0].content;
    design.stages[1].sql = "SELECT <script>";
    design.operationSettings = {};
    const [pipeline] = inspect(JSON.stringify(doc)).pipelines;
    assert.equal(pipeline.stages[1].inputs, null);
    assert.equal(pipeline.settings.resultLimit, 100);
    assert.throws(() => inspect("{"), SyntaxError);
    design.bindings[0].providerVersion++;
    assert.throws(() => inspect(doc), /missing reader/);
    doc.resources.shift();
    assert.throws(() => inspect(doc), /no pipeline/);
  });

  test("rendering frozen inspection data twice needs only an HTML encoder", () => {
    const render = require("./presentation").createRenderer(require("./html"));
    const doc = example();
    doc.resources[0].content.stages[1].sql = "SELECT <script>";
    const model = freeze(inspect(doc));
    const html = render(model);
    assert.equal(render(model), html);
    assert.match(html, /Draft &lt;img&gt;/);
    assert.match(html, /Reader &amp; Co v2 · Local/);
    assert.match(html, /Unresolved inputs/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /result Limit<\/dt><dd>19/);
    assert.doesNotMatch(html, /<script>|<img>|<input|<button/);
  });

  test("only the latest selection may display a result or an error", async () => {
    const states = [];
    const viewer = createViewer(inspect, state => states.push(state));
    const first = Promise.withResolvers(), second = Promise.withResolvers();
    const a = viewer.select("first.json", () => first.promise);
    const b = viewer.select("second.json", () => second.promise);
    await viewer.select("current.json", async () => JSON.stringify(example()));
    assert.equal(states.at(-1).name, "current.json");
    assert.equal(states.at(-1).inspection.pipelines.length, 1);
    const count = states.length;
    second.reject(Error("late failure"));
    first.resolve(JSON.stringify(example()));
    await Promise.all([a, b]);
    assert.equal(states.length, count);
    await viewer.select("broken.json", async () => "{");
    assert.ok(states.at(-1).error);
    assert.equal(states.at(-1).inspection, undefined);
    const pending = Promise.withResolvers();
    const last = viewer.select("last.json", () => pending.promise);
    viewer.dispose();
    const afterStop = states.length;
    pending.resolve(JSON.stringify(example()));
    await last;
    assert.equal(states.length, afterStop);
  });
}

// Jobs
{
  const jobs = require("./application").createJobs;
  test("restart abandons inactive jobs once, preserving uncertain publication", () => {
    const publishing={status:"Running", phase:"publishing"}, waiting={status:"Queued"};
    const service=jobs({state:{runs:[]}, scopeModel:{namespaceData:{inactive:{runs:[waiting,publishing]}}}});
    service.recoverJobs();
    service.recoverJobs();
    assert.equal(waiting.status,"Abandoned");
    assert.equal(publishing.destination,"Unknown");
  });
  test("a late scheduler callback cannot change a terminal job or move it to the next principal",()=>{
    const runs=[], callbacks=[];
    const state={session:{principal:"initial"},runs};
    const scopeModel={activeNamespaceId:"one",activeWorkspaceId:"space",namespaceData:{one:{runs}}};
    const service=jobs({state,scopeModel,uniqueId:()=>"demo",elapsed:()=>0,now:()=>0,
      jobTimers:new Set(),replayTargets:new Map(),jobTiming:{},persist(){},
      schedule:fn=>callbacks.push(fn)});
    service.submitExecution({design:{name:"Original",stages:[{name:"Source"}]},selection:{engine:"Local"}});
    state.session=null;
    state.runs=[];
    scopeModel.activeNamespaceId="two";
    callbacks[2]();
    callbacks[0]();
    callbacks[1]();
    assert.equal(runs.length,1);
    assert.equal(runs[0].status,"Completed");
    assert.equal(runs[0].phase,"done");
    assert.equal(runs[0].principal,"initial");
    assert.equal(state.runs.length,0);
  });
}

// Publication
{
  const publication = require("./application").createPublication;
  test("a stale editor fails before preview, persistence or publication", () => {
    const state={configEditor:{kind:"query",definitionId:"q",baseDefinitionVersion:1}, definitions:[{id:"q",version:2}], providers:[]};
    const original=structuredClone(state);
    const command=publication({state,assertNamespaceSnapshot(){},canSave:()=>true});
    assert.throws(()=>command.saveConfiguration(),/another design workspace/);
    assert.deepEqual(state,original);
  });
}

// References
{
  const {references} = require("..").bundle;
  test("visiting pinned references never changes or strips the inspected document",()=>{
    const binding=Object.freeze({providerId:"p", providerVersion:4,connectionId:"c",rows:[]});
    const seen=[];
    references({content:{bindings:[binding]}},(kind,id)=>seen.push([kind,id]));
    assert.deepEqual(seen,[["Provider","p"],["Connection","c"]]);
    assert.equal(binding.providerId,"p");
  });
}

// Render
{
  test("both offline pages contain no executable inline scripts",()=>{
   for (const file of ["index.html","visualizer.html"])
     assert.equal(/<script\b(?![^>]*\bsrc=)[^>]*>/i.test(read(file)),false);
  });
  test("repeated field rendering works with frozen input and prepared cells",()=>{
   const fields=Object.freeze([Object.freeze({name:"A",type:"STRING",source:"x"})]);
   const state=Object.freeze({configEditor:Object.freeze({kind:"mapping",fields})});
   const prepared=Object.freeze({table:{columns:[{name:"x"}],rows:[]},options:Object.freeze({record:1,filter:"all"})});
   const {configFieldGrid}=require("./presentation").createForms({state,prepared,types:["STRING"],E:String,tiny:()=>"",button:()=>""});
   const html=configFieldGrid(fields);
   assert.match(html,/data-sample-row/);
   assert.equal(configFieldGrid(fields),html);
  });
  test("the hierarchy renders repeatedly without initializing expansion state",()=>{
    const view=require("./presentation").createCatalogue({state:Object.freeze({}),scopeModel:{organisations:[]}});
    assert.equal(view.structureTree(),view.structureTree());
  });
}

// Sections
{
  const D = require("./data");
  const runtime = require("..").evaluator;
  const {
    createCatalogue, createEvaluation, createSamples, createEditors, createDrafts, createDiagnostics,
  } = require("./application");
  const E = require("./html");

  function freeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      for (const child of Object.values(value)) freeze(child);
    }
    return value;
  }

  test("all configuration sections render repeatedly from frozen models without an evaluator", () => {
    const state = structuredClone({
      providers: D.providers, providerVersions: [], definitions: D.definitions, snapshots: [],
      stages: D.stages, connections: D.connections, output: {format:"JSON",name:"out.json"},
      csvSamples: {}, providerSamples: {}, operationSettings: {}, sql: D.sql, minimumUnits: 0,
      engine: "Automatic", name: "Sample", view: "workspace",
    });
    const catalogue = createCatalogue(state, D);
    state.sources = D.initialBindings.map(catalogue.hydrateBinding);
    const evaluation = createEvaluation({state, data:D, createCatalogue, createEvaluator:runtime.createEvaluator});
    evaluation.seedStageConfigurations();
    const ports = {
      state, D, C:runtime.UnifyCore, CF:runtime.UnifyConfig, ROW:runtime.UnifyRow,
      ...runtime, ...evaluation, ...catalogue, scopeModel:{}, closeModal(){}, render(){},
      ENGINES:["Automatic"], stageSQL: stage => stage.sql,
      designSnapshot: () => ({stages:state.stages, bindings:D.initialBindings, output:state.output}),
      queryInputNames:require("..").bundle.editingInputs,
    };
    const samples = createSamples(ports);
    const editors = createEditors({...ports,...samples,...createDrafts(ports)});
    const diagnostics = createDiagnostics({...ports,...editors});
    const single = ["connection","runtime","pipeline","source-stage"];
    const scope = () => ({name:"Test"});
    let rendered = 0;
    for (const kind of [...single,"sample","provider","schema","mapping","transform","validation","join","query","output","binding"]) {
      if (kind === "sample") {
        const provider = {...state.sources[0].providerSnapshot, csvMapping:{mappings:[]}};
        samples.openSampleWorkspace(provider, state.sources[0]);
      } else editors.openConfiguration(kind, {inline:true,bindingId:state.sources[0].id});
      const editor = state.configEditor;
      for (const section of single.includes(kind) ? ["settings"] : kind === "sample" ? ["settings","preview"] : ["settings","fields","preview"]) {
        editor.section = section;
        const prepared = diagnostics.editorDiagnostics(editor);
        const choices = editors.editorDataChoices();
        const binding = kind === "sample" && samples.sampleBinding(editor);
        const view = require("./presentation").createForms({
          ...require("./presentation").createControls(E), E, heading:()=>"", options:{},
          state:freeze(structuredClone(state)), prepared:freeze(structuredClone(prepared)),
          metadata:runtime.UnifyRow, types:runtime.UnifyConfig.types, compatibleConnection:runtime.compatibleConnection,
          displayedInputs:()=>[], activeNamespace:scope, activeDesignWorkspace:scope,
          editorDataChoices:()=>choices, sampleBinding:()=>binding,
        });
        const html = view.configurationWorkspace();
        assert.equal(view.configurationWorkspace(), html, kind + "/" + section);
        rendered++;
      }
    }
    assert.equal(rendered,33);
  });
}

// Session
{
  const { createStorage, memoryStorage, createContexts, editorRecord, createOperations } = require("./application").session;

  const defaults = {
    organisations: [{ id: "org" }],
    namespaces: [{ id: "ns", organisationId: "org" }, { id: "two", organisationId: "org" }],
    workspaces: [{ id: "ws", organisationId: "org" }],
  };
  const contexts = saved => createContexts(saved, defaults, () => ({ previewLimit: 41 }));

  test("legacy records migrate without changing the input and scoped lookups never create drafts", () => {
    const legacy = { name: "Legacy", providers: [{ id: "reader" }], version: 2 };
    const first = contexts(legacy);
    assert.equal(first.model.formatVersion, 2);
    assert.equal(first.document().name, legacy.name);
    assert.equal(first.resources("ns").providers[0].id, "reader");
    first.current().draft.name = "Unsaved";
    assert.equal(legacy.name, "Legacy");
    assert.equal(first.lookup("ws", "two"), undefined);
    const second = contexts({ structure: first.model });
    assert.equal(second.document().name, "Unsaved");
    assert.equal(second.document()._savedRevision.name, "Legacy");
    assert.equal(second.lookup("ws", "two"), undefined);
    assert.equal(second.resources("two").operationSettings.previewLimit, 41);
  });

  test("activation validates destination ownership before creating or switching a session", () => {
    const store = contexts(null);
    const before = JSON.stringify(store.model);
    assert.throws(() => store.activate("ws", "two", () => ({ namespaceId: "ns" })), /different namespace/);
    assert.equal(JSON.stringify(store.model), before);
    store.activate("ws", "two", () => ({ namespaceId: "two", name: "Second" }));
    assert.equal(store.current().draft.name, "Second");
    store.current().savedRevision.namespaceId = "ns";
    assert.throws(() => contexts({ structure: store.model }), /different namespace/);
  });

  test("read denial blocks writes, quota recovery clears the warning and reset is explicit", () => {
    let attempts = 0;
    const denied = createStorage({ getItem() { throw Error(); }, setItem() { attempts++; } });
    assert.equal(denied.load(), null);
    assert.equal(denied.save({}), false);
    assert.equal(attempts, 0);
    const memory = memoryStorage();
    let full = true, warnings = 0;
    const store = createStorage({ ...memory, setItem(key, value) {
      if (full) throw Error("Quota");
      memory.setItem(key, value);
    } }, () => warnings++);
    assert.equal(store.load(), null);
    assert.equal(store.save({}), false);
    assert.equal(store.save({}), false);
    assert.equal(warnings, 1);
    full = false;
    assert.equal(store.save({ session: null }), true);
    assert.deepEqual(store.load(), { session: null });
    full = true;
    assert.equal(store.save({}), false);
    assert.equal(warnings, 2);
    store.reset();
    assert.equal(store.load(), null);
  });

  test("stored editors exclude file handles and preview data at every nested return", () => {
    const raw = "PRIVATE_SAMPLE";
    const binding = { providerId: "r", providerVersion: 3, rows: [{ raw }], parameters: { file: "real.csv" } };
    const editor = { kind: "connection", name: "Local", raw, loadedFile: { raw }, fileReadId: 7,
      returnTo: { kind: "pipeline", bindings: [binding], preview: { rows: [raw] },
        savedPipelineRevision: { bindings: [binding] }, returnTo: { kind: "provider", rawTable: { rows: [raw] } } } };
    const stored = editorRecord(editor);
    assert.doesNotMatch(JSON.stringify(stored), /PRIVATE_SAMPLE|loadedFile|fileReadId|"rows"|"preview"/);
    assert.equal(stored.returnTo.bindings[0].parameters.file, "real.csv");
    assert.equal(stored.returnTo.savedPipelineRevision.bindings[0].providerVersion, 3);
    assert.equal(editor.returnTo.bindings[0].rows[0].raw, raw);
  });

  test("paused, parked and inactive editor records shed old sample artifacts while preserving progress", () => {
    const first = contexts(null);
    const editor = { kind: "pipeline", section: "fields", loadedFile: {}, raw: "PRIVATE_SAMPLE",
      returnTo: { kind: "provider", preview: { rows: ["PRIVATE_SAMPLE"] } },
      bindings: [{ providerId: "r", rows: ["PRIVATE_SAMPLE"] }] };
    Object.assign(first.current(), { setup: { paused: true, editor }, pendingStage: { editor },
      unapplied: { editor }, editorDraft: editor, csvDraft: { text: "PRIVATE_SAMPLE" } });
    first.activate("ws", "two", () => ({ namespaceId: "two" }));
    const restored = contexts({ structure: first.model });
    assert.doesNotMatch(JSON.stringify(restored.model), /PRIVATE_SAMPLE|loadedFile|"rows"|"preview"/);
    const other = restored.lookup("ws", "ns");
    assert.equal(other.setup.editor.section, "fields");
    assert.equal(other.pendingStage.editor.bindings[0].providerId, "r");
  });

  test("in-memory editor and sample data follow context identity and never enter the stored model", () => {
    const store = contexts(null), original = store.current();
    const editor = { raw: "PRIVATE_SAMPLE" };
    store.remember({ configEditor: editor, providerSamples: { source: "PRIVATE_SAMPLE" } });
    store.activate("ws", "two", () => ({ namespaceId: "two" }));
    assert.equal(store.transient(), undefined);
    store.activate("ws", "ns", assert.fail);
    assert.equal(store.transient().configEditor, editor);
    assert.doesNotMatch(JSON.stringify(store.model), /PRIVATE_SAMPLE/);
    store.model.sessions.ws.contexts.ns = { ...original };
    assert.equal(store.transient(), undefined);
  });

  test("replacement, scope exit and stop invalidate operations independently, including late errors", () => {
    const operations = createOperations(), second = createOperations();
    let cancelled = 0;
    const first = operations.begin("csv", () => cancelled++);
    const separate = second.begin("csv");
    const current = operations.begin("csv", () => cancelled++);
    const bundle = operations.begin("bundle", () => cancelled++);
    assert.equal(first.finish(), false);
    assert.equal(current.finish(), true);
    assert.equal(current.finish(), false);
    operations.cancelAll();
    assert.equal(bundle.finish(), false);
    assert.equal(separate.finish(), true);
    const sample = operations.begin("sample", () => cancelled++);
    operations.stop();
    operations.stop();
    assert.equal(sample.finish(), false);
    assert.equal(cancelled, 3);
    assert.throws(() => operations.begin("sample"), /stopped/);
  });

  test("capturing a scoped draft separates transient editors, persisted settings and shared resources", () => {
    const store = contexts(null);
    const revision = { name: "Original" }, draft = { name: "Draft" };
    const configEditor = { kind: "provider", name: "Incomplete", raw: "PRIVATE_SAMPLE", preview: { rows: [] } };
    const cursor = { view: "configuration", configEditor, providerSamples: { sample: "PRIVATE_SAMPLE" } };
    store.capture({ revision, draft, preferences: { editorMode: "inputs" }, dirty: true,
      resources: { providers: [{ id: "first" }] }, live: cursor });
    assert.equal(store.document().name, "Draft");
    assert.equal(store.document()._savedRevision.name, "Original");
    assert.equal(store.document()._editorDraft.name, "Incomplete");
    assert.equal(store.resources("ns").providers[0].id, "first");
    assert.equal(store.transient().configEditor, configEditor);
    assert.doesNotMatch(JSON.stringify(store.model), /PRIVATE_SAMPLE/);
  });

  test("inactive drafts with a foreign owner are refused before rewriting an older document", () => {
    const first = contexts(null);
    first.current().pendingStage = { editor: { returnTo: { ownerScope: { namespaceId: "two" } } } };
    first.activate("ws", "two", () => ({ namespaceId: "two" }));
    const before = JSON.stringify(first.model);
    assert.throws(() => contexts({ structure: first.model }), /different namespace/);
    assert.equal(JSON.stringify(first.model), before);
  });
}

// Training
{
  const training=require("./application").createTraining;
  test("download capture is scoped and released on failure", async()=>{
   const a=training(),b=training();
   await assert.rejects(a.captureDownload(()=>{throw Error("gone")}), /gone/);
   assert.equal(a.onDownload("x","test"),false);
   const captured=await a.captureDownload(()=> {
     assert.equal(b.onDownload("b","other"),false);
     assert.equal(a.onDownload("sample","abc"),true);
   });
   assert.deepEqual(captured,{name:"sample",text:"abc"});
   assert.equal(a.onDownload("again","abc"),false);
  });
}

// Pipeline
{
  const { spawnSync } = require("node:child_process");
  const os = require("node:os");
  const D = require("./data");
  const P = require("..");
  const { createEvaluator, UnifyConfig: config } = require("..").evaluator;

  function example(view = false) {
    const design = {
      name: "Exposure", pipelineId: "exposure", version: 3,
      engine: "Automatic", operationSettings: { previewLimit: 1, resultLimit: 1 },
      sql: D.sql, minimumUnits: 0, bindings: structuredClone(D.initialBindings),
      stages: structuredClone(D.stages), output: { format: "JSON", name: "out.json" },
    };
    const evaluator = createEvaluator(design, {});
    if (view) {
      design.bindings = [{ id: "v", name: "ExposureView", providerId: "exposure-view",
        providerVersion: 1, parameters: { minimumUnits: 1000 } }];
      design.stages = [
        { id: "load", kind: "Source", name: "Load", bindingId: "v", output: "Results" },
        { id: "publish", name: "Output", kind: "Output", input: "Results" },
      ];
    }
    evaluator.seedStageConfigurations();
    return P.pack(design, {
      providerAt: (id, v) => D.providers.find(p => p.id === id && p.version === v),
      definitionAt: (id, v) => D.definitions.find(d => d.id === id && d.version === v),
      connections: D.connections, seedStages: evaluator.seedStageConfigurations,
    });
  }
  function read({ provider }) {
    const source = D.sources.find(s => s.id === provider.fixtureId);
    return config.serialize(config.good(provider.columns, source.rows),
      { format: provider.format === "CSV" ? "CSV" : "JSON" });
  }
  test("six stages run without UI, using the pinned inputs and full result", () => {
    const doc = example(), original = JSON.stringify(doc);
    assert.doesNotMatch(original, /"rows"|"providerSnapshot"|Global Equity/);
    assert.ok(doc.resources.some(r => r.kind === "Schema"));
    let written;
    const result = P.run(original, { read, write: r => written = r.text });
    assert.equal(result.stages.length, 6);
    assert.equal(JSON.parse(written).length, 12);
    assert.ok(result.rows.some(r => r.portfolio === "Global Equity" && r.marketValue > 0));
    assert.equal(JSON.stringify(doc), original);
    doc.resources[0].content.stages[3].parameters[0].value = 1000;
    const rerun = P.run(doc, { read });
    assert.ok(rerun.rows.length < 12 && rerun.rows.every(r => r.units >= 1000));
  });
  test("nested views, preparations, schemas and queries survive ID relocation", () => {
    const doc = example(true);
    const copy = { bundleVersion: 1, resources: P.relocate(doc, r => "new-" + r.id, r => r.name + " copy") };
    const result = P.run(copy, { read });
    assert.ok(result.rows.length && result.rows.every(r => r.units >= 1000));
    assert.ok(copy.resources.some(r => r.id === "new-exposure-query"));
    assert.equal(copy.resources.find(r => r.id === "new-exposure-view").content.inputBindings[0].providerId, "new-holdings-reader");
    assert.equal(P.run(doc, { read }).text, result.text);
  });
  test("bad versions, cycles, invalid plans and credentials fail before host I/O", () => {
    for (const [change, error] of [
      [b => b.bundleVersion++, /version 1/],
      [b => b.resources[0].content.bindings[0].providerVersion++, /missing reader/],
      [b => b.resources[1].content.dependencies.push({ id: b.resources[1].id, kind: "Provider" }), /Circular/],
      [b => b.resources[0].content.stages[2].rightInput = "Unknown", /unknown or undeclared/],
      [b => b.resources.push(b.resources[1]), /Duplicate/],
      [b => b.resources.at(-1).content.password = "inline", /credential/],
    ]) {
      const doc = example();
      change(doc);
      assert.throws(() => P.run(doc, { read: assert.fail, write: assert.fail }), error);
    }
  });
  test("record budgets are enforced independently of preview limits and never partially publish", () => {
    const doc = example();
    doc.resources[0].content.operationSettings.maxInputRecords = 2;
    assert.throws(() => P.run(doc, { read, write: assert.fail }), /Source-record limit/);
    assert.throws(() => P.run(example(), { read: () => undefined, write: assert.fail }), /Missing input/);
  });
  function transfer(format) {
    const doc = example(), design = doc.resources[0].content;
    design.bindings = design.bindings.slice(0, 1);
    design.stages = [design.stages[0], { id: "out", kind: "Output", name: "Output", input: "RawHoldings" }];
    const reader = doc.resources[1].content;
    reader.format = format;
    const field = { name: "n", type: "INT32", nullable: false, include: true };
    if (format === "CSV") reader.csvMapping = {
      options: { hasHeader: true, headerRecord: 1, firstRecord: 2, matchBy: "name" },
      mappings: [{ ...field, outputName: "n", sourceName: "value" }],
    };
    else reader.sourceConfiguration = { settings: { rootName: "root", rowName: "row" },
      mapping: [{ ...field, source: "value" }] };
    return doc;
  }
  test("configured readers map real CSV, XML and JSON beyond the sample cap", () => {
    const values = Array.from({ length: 1010 }, (_, value) => ({ value }));
    for (const [format, data] of [
      ["JSON", JSON.stringify(values)],
      ["CSV", "value\n" + values.map(r => r.value).join("\n")],
      ["XML", "<root>" + values.map(r => "<row><value>" + r.value + "</value></row>").join("") + "</root>"],
    ]) {
      const result = P.run(transfer(format), { read: () => data });
      assert.deepEqual(JSON.parse(result.text), values.map(r => ({ n: r.value })));
    }
  });
  test("HTTP and JDBC adapters receive only the requested binding and publish validated rows once", () => {
    const doc = transfer("HTTP JSON");
    const design = doc.resources[0].content;
    const provider = doc.resources[1].content;
    Object.assign(provider.sourceConfiguration.settings, {
      endpoint: "https://example.invalid/values", connectTimeout: 1000, readTimeout: 1000,
      contentType: "application/json", status: 200, member: "data",
    });
    design.bindings[0].connectionId = "rates-service";
    doc.resources.push({ kind: "Connection", name: "Warehouse", id: "db",
      content: { id: "db", name: "Warehouse", connector: "JDBC", credentialRef: "test/db" } });
    design.output = { format: "JDBC", mode: "APPEND", connectionId: "db", table: "numbers",
      destinationColumns: [{ name: "n", type: "INT32", nullable: false }] };
    assert.throws(() => P.run(doc, { read: assert.fail }), /host writer/);
    const writes = [];
    P.run(doc, {
      read({ connection }) {
        assert.equal(connection.id, "rates-service");
        return '{"data":[{"value":42}]}';
      },
      write(report, connection) {
        assert.equal(connection.credentialRef, "test/db");
        writes.push(report.rows[0].n);
      },
    });
    assert.deepEqual(writes, [42]);
    provider.sourceConfiguration.settings.status = 403;
    assert.throws(() => P.run(doc, { read: () => "{}", write: assert.fail }), /403/);
    provider.format = "JDBC";
    design.bindings[0].connectionId = "db";
    provider.sourceConfiguration.settings = { readMode: "query", query: "SELECT value FROM numbers" };
    design.output = { format: "XML", name: "result.xml" };
    const result = P.run(doc, { read: () => '[{"value":7}]' });
    assert.match(result.text, /<n>7<\/n>/);
  });
  test("skip policy surfaces rejected records and stops above its threshold", () => {
    const doc = transfer("CSV");
    Object.assign(doc.resources[0].content.operationSettings, { policy: "skip", maxRejected: 1 });
    const result = P.run(doc, { read: () => "value\nbad\n3" });
    assert.equal(result.rejected, 1);
    assert.equal(result.rows.length, 1);
    assert.equal(result.issues[0].severity, "warning");
    assert.throws(() => P.run(doc, { read: () => "value\nbad\nbad", write: assert.fail }), /Source record 2, n: Expected a whole number/);
  });
  test("one bundle keeps two revisions of a reader and rewrites only the references", () => {
    const design = example().resources[0].content;
    const b = design.bindings[0];
    design.bindings.push({ ...b, id: "prior", name: "OtherHoldings", providerVersion: 2 });
    const doc = P.pack(design, {
      providerAt: (id, version) => ({ ...D.providers.find(p => p.id === id), version }),
      definitionAt: id => D.definitions.find(d => d.id === id), connections: D.connections,
    });
    const refs = doc.resources[0].content.bindings;
    assert.notEqual(refs[0].providerId, refs.at(-1).providerId);
    assert.equal(doc.resources.find(r => r.id === refs.at(-1).providerId).content.version, 2);
    assert.equal(P.run(P.serialize(doc), { read }).rows.length, 12);
  });
  test("command line runs an exported bundle, never follows its paths or overwrites a file", t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unify-run-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const doc = example();
    fs.writeFileSync(path.join(dir, "design.json"), JSON.stringify(doc));
    const invoke = (...args) => spawnSync(process.execPath, [path.join(__dirname, "run-pipeline.js"),
      "design.json", ...args], { cwd: dir, encoding: "utf8" });
    assert.equal(invoke().status, 1);
    const executed = invoke("--demo", "--output", "result.json");
    assert.equal(executed.status, 0, executed.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "result.json"))).length, 12);
    assert.equal(invoke("--demo", "--output", "result.json").status, 1);
    assert.equal(fs.existsSync(path.join(dir, "out.json")), false);
  });
}
