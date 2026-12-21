/*
© Mark Andrew Ray-Smith Cityline Ltd 2025
Version 1.4.0

In-browser tests for the Unify mockup. Open index.html?tests from the
ui-mockup folder in any modern browser; no server, Node.js, npm or other tooling is
needed. A results panel is shown beside the live app.

  index.html?tests        run every test
  index.html?tests&desktop  run logic tests and desktop workflows
  index.html?tests=logic  run only the logic tests
  index.html?tests=ui     run only the UI workflow tests

Logic tests exercise the shared runtime libraries directly. UI
workflow tests start the real app on the page, drive it, and stop it again;
each start uses a fresh in-memory store, so mockup configuration saved in
this browser is never read or changed.
*/

// Internal row metadata uses symbol keys (see UnifyRow in js/runtime.js).
const LINEAGE = Symbol.for("unify.lineage"),
  AGGREGATE = Symbol.for("unify.aggregate"),
  CONTRIBUTORS = Symbol.for("unify.contributors");

const UnifyTests = (() => {
  const tests = [];
  let currentGroup = "logic";
  const group = (name) => {
    currentGroup = name;
  };
  function test(name, options, fn) {
    if (typeof options === "function") [fn, options] = [options, {}];
    tests.push({
      name,
      group: currentGroup,
      timeout: options?.timeout ?? 15000,
      fn,
    });
  }

  class AssertionError extends Error {
    constructor(message) {
      super(message);
      this.name = "AssertionError";
    }
  }
  const show = (value) => {
    if (value instanceof RegExp || typeof value === "function")
      return String(value);
    try {
      const text = JSON.stringify(value, (_, item) =>
        item === undefined ? "<undefined>" : item,
      );
      return text === undefined ? String(value) : text;
    } catch (_) {
      return String(value);
    }
  };
  const fail = (message, fallback) => {
    if (message instanceof Error) throw message;
    throw new AssertionError(message || fallback);
  };
  const enumerableKeys = (value) =>
    Reflect.ownKeys(value).filter((key) =>
      Object.prototype.propertyIsEnumerable.call(value, key),
    );
  // Strict deep equality with the same rules as node:assert/strict.
  function same(a, b, memo) {
    if (Object.is(a, b)) return true;
    if (
      typeof a !== "object" ||
      typeof b !== "object" ||
      a === null ||
      b === null
    )
      return false;
    if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    const tag = Object.prototype.toString.call(a);
    if (tag !== Object.prototype.toString.call(b)) return false;
    if (memo.get(a) === b) return true;
    memo.set(a, b);
    if (a instanceof Date && !Object.is(a.getTime(), b.getTime()))
      return false;
    if (a instanceof RegExp && String(a) !== String(b)) return false;
    if (a instanceof Error && (a.name !== b.name || a.message !== b.message))
      return false;
    if (a instanceof Map) {
      if (a.size !== b.size) return false;
      for (const [key, item] of a)
        if (!b.has(key) || !same(item, b.get(key), memo)) return false;
    }
    if (a instanceof Set) {
      if (a.size !== b.size) return false;
      for (const item of a) if (!b.has(item)) return false;
    }
    if (Array.isArray(a) && a.length !== b.length) return false;
    const keysA = enumerableKeys(a),
      keysB = enumerableKeys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every(
      (key) =>
        Object.prototype.propertyIsEnumerable.call(b, key) &&
        same(a[key], b[key], memo),
    );
  }
  function checkThrown(error, expected, message) {
    if (expected instanceof RegExp) {
      expected.lastIndex = 0;
      if (!expected.test(String(error)))
        fail(
          message,
          `The thrown error ${show(String(error))} does not match ${expected}`,
        );
    } else if (typeof expected === "function") {
      if (expected.prototype !== undefined && error instanceof expected) return;
      if (Error.isPrototypeOf(expected) || expected === Error)
        fail(message, `The thrown error is not a ${expected.name}`);
      if (expected.call({}, error) !== true)
        fail(message, "The thrown error failed the validation function");
    } else if (expected && typeof expected === "object") {
      for (const key of Object.keys(expected)) {
        const want = expected[key],
          got = error?.[key];
        const ok =
          want instanceof RegExp && typeof got === "string"
            ? want.test(got)
            : same(got, want, new Map());
        if (!ok)
          fail(
            message,
            `The thrown error's ${key} is ${show(got)}, expected ${show(want)}`,
          );
      }
    }
  }
  const assert = {
    ok(value, message) {
      if (!value) fail(message, "Expected a truthy value, got " + show(value));
    },
    equal(actual, expected, message) {
      if (!Object.is(actual, expected))
        fail(message, `Expected ${show(expected)}, got ${show(actual)}`);
    },
    notEqual(actual, expected, message) {
      if (Object.is(actual, expected))
        fail(message, `Expected a value other than ${show(expected)}`);
    },
    deepEqual(actual, expected, message) {
      if (!same(actual, expected, new Map()))
        fail(
          message,
          `Values are not deeply equal.\nExpected: ${show(expected)}\nActual:   ${show(actual)}`,
        );
    },
    match(actual, pattern, message) {
      pattern.lastIndex = 0;
      if (typeof actual !== "string" || !pattern.test(actual))
        fail(message, `Expected ${show(actual)} to match ${pattern}`);
    },
    doesNotMatch(actual, pattern, message) {
      pattern.lastIndex = 0;
      if (typeof actual !== "string" || pattern.test(actual))
        fail(message, `Expected ${show(actual)} not to match ${pattern}`);
    },
    throws(fn, expected, message) {
      if (typeof expected === "string") [message, expected] = [expected, null];
      try {
        fn();
      } catch (error) {
        if (expected) checkThrown(error, expected, message);
        return;
      }
      fail(message, "Expected the function to throw");
    },
  };

  const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
  function withTimeout(promise, ms) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Test timed out after ${ms} ms`)),
          ms,
        );
      }),
    ]).finally(() => clearTimeout(timer));
  }
  async function runOne(entry) {
    const hooks = [];
    const context = { name: entry.name, after: (hook) => hooks.push(hook) };
    const started = performance.now();
    let error = null;
    try {
      await withTimeout(
        Promise.resolve().then(() => entry.fn(context)),
        entry.timeout,
      );
    } catch (caught) {
      error = caught;
    }
    for (const hook of hooks) {
      try {
        await hook();
      } catch (caught) {
        error = error || caught;
      }
    }
    return { entry, error, ms: performance.now() - started };
  }

  // The results panel lives in a shadow root so the app's own queries and
  // the tests' document queries never see it.
  const GROUPS = { logic: "Logic", ui: "UI workflows" };
  let panel = null,
    running = false;
  function buildPanel() {
    const host = document.createElement("div");
    host.id = "unify-test-runner";
    document.body.appendChild(host);
    document.body.style.marginRight = "min(420px, 45vw)";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      :host { all: initial; position: fixed; top: 0; right: 0; bottom: 0;
        width: min(420px, 45vw); z-index: 2147483000; display: flex;
        flex-direction: column; background: #fff; color: #1d2433;
        border-left: 1px solid #d5dae3; font: 13px/1.45 system-ui, sans-serif;
        box-shadow: -4px 0 16px rgba(0,0,0,.08); }
      header { padding: 14px 16px 10px; border-bottom: 1px solid #e4e7ee; }
      .title { font-size: 15px; font-weight: 650; margin-bottom: 8px; }
      .actions { display: flex; gap: 6px; flex-wrap: wrap; }
      button { font: inherit; padding: 5px 10px; border-radius: 6px;
        border: 1px solid #c4cad6; background: #f6f7fa; cursor: pointer; }
      button:disabled { opacity: .5; cursor: default; }
      .summary { margin-top: 10px; font-weight: 600; }
      .summary.pass { color: #1c7c3c; } .summary.fail { color: #b42318; }
      ol { list-style: none; margin: 0; padding: 0; overflow: auto; flex: 1; }
      li { padding: 6px 16px; border-bottom: 1px solid #f0f2f6; }
      li .row { display: flex; gap: 8px; align-items: baseline; }
      .mark { font-weight: 700; width: 34px; flex: none; font-size: 11px; }
      .pass .mark { color: #1c7c3c; } .fail .mark { color: #b42318; }
      .run .mark { color: #8a6d00; }
      .name { flex: 1; } .ms { color: #7a8294; font-size: 11px; }
      .group { padding: 8px 16px 4px; font-size: 11px; font-weight: 700;
        text-transform: uppercase; letter-spacing: .04em; color: #5b6475;
        background: #f8f9fb; }
      pre { white-space: pre-wrap; word-break: break-word; margin: 6px 0 2px 42px;
        padding: 8px; background: #fdf1f0; color: #7a1d14; border-radius: 6px;
        font: 11.5px/1.4 ui-monospace, Consolas, monospace; }
    </style>
    <header><div class="title">Unify mockup tests</div>
      <div class="actions">
        <button data-run="">Run all</button>
        <button data-run="logic">Logic only</button>
        <button data-run="ui">UI workflows only</button>
      </div>
      <div class="summary"></div></header>
    <ol></ol>`;
    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-run]");
      if (button && !running) run(button.dataset.run || null);
    });
    return { host, root };
  }

  async function run(only) {
    running = true;
    panel = panel || buildPanel();
    const { host, root } = panel;
    const list = root.querySelector("ol"),
      summary = root.querySelector(".summary");
    root.querySelectorAll("button").forEach((b) => (b.disabled = true));
    list.innerHTML = "";
    summary.className = "summary";
    host.dataset.state = "running";
    const selected = tests.filter((entry) => !only || entry.group === only);
    const failures = [],
      results = [];
    let passed = 0,
      lastGroup = null;
    const started = performance.now();
    for (const [index, entry] of selected.entries()) {
      if (entry.group !== lastGroup) {
        const heading = document.createElement("li");
        heading.className = "group";
        heading.textContent = GROUPS[entry.group] || entry.group;
        list.appendChild(heading);
        lastGroup = entry.group;
      }
      const item = document.createElement("li");
      item.className = "run";
      item.innerHTML = `<div class="row"><span class="mark">RUN</span><span class="name"></span><span class="ms"></span></div>`;
      item.querySelector(".name").textContent = entry.name;
      list.appendChild(item);
      summary.textContent = `Running ${index + 1} of ${selected.length}…`;
      await pause();
      const result = await runOne(entry);
      item.className = result.error ? "fail" : "pass";
      item.querySelector(".mark").textContent = result.error ? "FAIL" : "PASS";
      item.querySelector(".ms").textContent = Math.round(result.ms) + " ms";
      results.push({
        group: entry.group,
        name: entry.name,
        ok: !result.error,
        ms: Math.round(result.ms),
        message: result.error
          ? String(result.error?.message || result.error).slice(0, 1000)
          : "",
      });
      if (result.error) {
        const detail = document.createElement("pre");
        detail.textContent =
          (result.error?.message || String(result.error)) +
          (result.error?.stack ? "\n\n" + result.error.stack : "");
        item.appendChild(detail);
        failures.push({
          group: entry.group,
          name: entry.name,
          message: result.error?.message || String(result.error),
        });
      } else passed++;
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    summary.textContent = `${passed} passed, ${failures.length} failed of ${selected.length} · ${seconds}s`;
    summary.className = "summary " + (failures.length ? "fail" : "pass");
    document.title = `${failures.length ? "FAIL" : "PASS"} · ${passed}/${selected.length} · Unify mockup tests`;
    Object.assign(host.dataset, {
      state: "done",
      passed: String(passed),
      failed: String(failures.length),
      failures: JSON.stringify(failures),
    });
    root.querySelectorAll("button").forEach((b) => (b.disabled = false));
    running = false;
    // One tagged console line with every result, read back from the browser
    // log by the optional command-line runner (scripts/run-ui-mockup-tests.ps1).
    console.log(
      "@@UNIFY-TEST-RESULT@@" +
        JSON.stringify({
          passed,
          failed: failures.length,
          total: selected.length,
          seconds: Number(seconds),
          results,
        }),
    );
  }

  return { test, assert, group, run };
})();
const { test, assert } = UnifyTests;
// The page as loaded. In test mode the app is not started, so this is the
// original markup with every embedded script intact.
const pageHtml = "<!doctype html>\n" + document.documentElement.outerHTML;

// Core
UnifyTests.group("logic");
(() => {
  const D = window.UnifyData, C = window.UnifyCore;

  test("sample left joins preserve holdings and explicit missing-reference lineage", () => {
    const r = C.preview(D.branchSQL, 0, D);
    assert.equal(r.ok, true);
    assert.equal(r.input, 12);
    assert.equal(r.rows.length, 12);
    assert.equal(r.unmatched, 2);
    assert.deepEqual(
      r.columns.map((c) => c.name),
      [
        "portfolio",
        "isin",
        "instrument",
        "assetClass",
        "currency",
        "units",
        "marketValue",
      ],
    );
    const missing = r.rows.filter((row) => row.instrument === null);
    assert.equal(missing.length, 2);
    assert.ok(
      missing.every(
        (row) => row[LINEAGE].Instruments === null && row[LINEAGE].Holdings > 0,
      ),
    );
    const holding = D.holdings.find((h) => h.currency === "GBP");
    const row = r.rows.find((x) => x.isin === holding.isin);
    assert.equal(row.marketValue, holding.units * holding.price * 1.26);
  });

  test("parameter and inner-join changes produce different observable results", () => {
    assert.equal(C.preview(D.branchSQL, 100, D).rows.length, 10);
    const inner = C.preview(
      D.branchSQL.replace("LEFT JOIN Instruments", "INNER JOIN Instruments"),
      0,
      D,
    );
    assert.equal(inner.rows.length, 10);
    assert.equal(inner.unmatched, 0);
    assert.ok(inner.rows.every((row) => row.instrument !== null));
    assert.equal(
      inner.columns.find((c) => c.name === "instrument").nullable,
      false,
    );
    assert.equal(C.preview(D.branchSQL, -1, D).ok, false);
    assert.equal(C.preview(D.branchSQL, 1.5, D).ok, false);
  });

  test("source-only queries report their own input and lineage without phantom joins", () => {
    for (const [sql, count, lineage] of [
      ["SELECT * FROM Instruments AS i;", 10, "Instruments"],
      ["SELECT * FROM FxRates AS fx;", 6, "FxRates"],
      ["SELECT * FROM Holdings AS h;", 12, "Holdings"],
    ]) {
      const r = C.preview(sql, 0, D);
      assert.equal(r.ok, true);
      assert.equal(r.input, count);
      assert.equal(r.rows.length, count);
      assert.equal(r.unmatched, 0);
      assert.deepEqual(Object.keys(r.rows[0][LINEAGE]), [lineage]);
      assert.ok(Object.values(r.rows[0]).some((value) => value !== null));
    }
    assert.equal(
      C.preview("SELECT name FROM Instruments;", 0, D).rows[0].name,
      D.instruments[0].name,
    );
  });

  test("query failures are explicit rather than silently producing plausible data", () => {
    const invalid = [
      "SELECT * FROM MissingData;",
      "SELECT h.unknown FROM Holdings AS h;",
      "SELECT h.isin, h.isin FROM Holdings AS h;",
      "SELECT h.isin FROM Holdings AS h ORDER BY missing;",
      "SELECT h.isin FROM Holdings AS h WHERE h.units >= ? AND h.units < 100;",
      "SELECT i.name FROM Holdings AS h;",
      "SELECT * FROM Holdings AS h RIGHT JOIN Instruments AS i ON h.isin=i.isin;",
      "SELECT * FROM Holdings AS h LEFT JOIN Instruments AS i ON h.currency=i.isin;",
      "SELECT * FROM Holdings AS other;",
      "SELECT COUNT(*) FROM Holdings;",
      "SELECT * FROM Holdings; DROP TABLE Holdings;",
      "DELETE FROM Holdings;",
    ];
    for (const sql of invalid) {
      const r = C.preview(sql, 0, D);
      assert.equal(r.ok, false, sql);
      assert.ok(r.issues[0].message.length > 10);
    }
  });

  test("selected-column sorting, limits, and fixture immutability", () => {
    const before = JSON.stringify(D);
    const r = C.preview(
      "SELECT h.isin, h.units FROM Holdings AS h ORDER BY units DESC LIMIT 3;",
      0,
      D,
    );
    assert.equal(r.ok, true);
    assert.deepEqual(
      r.rows.map((row) => row.units),
      [2100, 1500, 1250],
    );
    assert.equal(JSON.stringify(D), before);
    assert.equal(C.compare(null, 0), -1);
    assert.equal(C.compare(2, 10), -8);
  });

  test("CSV distinguishes null from literal null-token text and escapes separators", () => {
    const result = {
      columns: [{ name: "value" }],
      rows: [{ value: null }, { value: "\\N" }, { value: 'a,"b"\nc' }],
    };
    assert.equal(C.csv(result), '"value"\r\n\\N\r\n"\\N"\r\n"a,""b""\nc"');
  });

  test("HTML output is escaped, expression lists respect nesting, stage names are unique", () => {
    assert.equal(
      C.escapeHtml('<img src=x onerror="x">'),
      "&lt;img src=x onerror=&quot;x&quot;&gt;",
    );
    assert.deepEqual(C.splitExpressions("a, COALESCE(b, 'c,d'), 'it''s,e'"), [
      "a",
      "COALESCE(b, 'c,d')",
      "'it''s,e'",
    ]);
    assert.equal(
      C.validateStageName("  ", D.stages, "query"),
      "Give the stage a name.",
    );
    assert.equal(
      C.validateStageName("Join instruments", D.stages, "query"),
      "A stage already uses that name.",
    );
    assert.equal(C.validateStageName("Join instruments", D.stages, "join"), "");
  });

  test("the demonstration preview rejects queries it cannot run, with a message naming the problem", () => {
    const fails = (sql, message) => {
      const r = C.preview(sql, 0, D);
      assert.equal(r.ok, false, sql);
      assert.match(r.issues[0].message, message, sql);
    };
    fails("SELECT FROM Holdings AS h", /Choose columns before FROM/);
    fails(
      "SELECT i.isin AS isin FROM Instruments AS i LEFT JOIN Instruments AS i ON h.isin = i.isin",
      /Start with the holdings sample/,
    );
    fails("SELECT h.units + 1 FROM Holdings AS h", /simple AS alias/);
    fails("SELECT h.units, h.units FROM Holdings AS h", /Duplicate result column “units”/);
    // A literal threshold works like the ? parameter.
    assert.equal(C.preview("SELECT h.units AS units FROM Holdings AS h WHERE h.units >= 100", 0, D).rows.length, 10);
    // Ties on every sort key keep a stable, complete result.
    const tied = C.preview("SELECT h.currency AS currency FROM Holdings AS h ORDER BY currency", 0, D);
    assert.equal(tied.ok, true);
    assert.deepEqual(tied.rows.map((r) => r.currency), [...tied.rows.map((r) => r.currency)].sort());
  });

  test("query validation names missing FROM clauses and accepts datasets declared by the caller", () => {
    const issues = (sql, options) => C.validateSQL(sql, options).issues.map((i) => i.message);
    assert.ok(issues("SELECT 1").some((m) => /Select a named dataset/.test(m)));
    assert.ok(issues("SELECT * FROM Custom AS c").some((m) => /Unknown dataset “Custom”/.test(m)));
    assert.deepEqual(issues("SELECT * FROM Custom AS c", { datasets: ["Custom"] }), []);
    assert.equal(C.validateSQL("SELECT * FROM Holdings AS h WHERE h.units >= ?").parameterCount, 1);
  });

  test("value comparison orders nulls first, numbers numerically and text by locale", () => {
    assert.equal(C.compare(null, null), 0);
    assert.equal(C.compare(null, 1), -1);
    assert.equal(C.compare(1, null), 1);
    assert.ok(C.compare(2, 10) < 0, "numbers compare as numbers");
    assert.ok(C.compare("b", "a") > 0);
    assert.equal(C.compare("x", "x"), 0);
  });

  test("the shared engine exposes all four browser libraries", () => {
    assert.ok(window.UnifyRow && C.preview && window.UnifyCsv.parse && window.UnifyConfig.convert && window.UnifyConfig.query);
  });

  test("the demonstration preview leaves a product null when a joined rate is missing and names expressions it cannot run", () => {
    const noSterling = { ...D, rates: D.rates.filter((r) => r.currency !== "GBP") };
    const r = C.preview(D.branchSQL, 0, noSterling);
    assert.equal(r.ok, true);
    const sterling = r.rows.filter((row) => row.currency === "GBP");
    assert.ok(sterling.length > 0, "the sample holds sterling holdings");
    for (const row of sterling) {
      assert.equal(row.marketValue, null, "a product with a missing factor is null");
      assert.equal(row[LINEAGE].FxRates, null, "the missing rate is recorded in the lineage");
    }
    assert.ok(
      r.rows.filter((row) => row.currency !== "GBP").every((row) => typeof row.marketValue === "number"),
      "other holdings keep their market value",
    );
    const unsupported = C.preview("SELECT h.units + 1 AS more FROM Holdings AS h", 0, D);
    assert.equal(unsupported.ok, false);
    assert.match(unsupported.issues[0].message, /cannot execute “h\.units \+ 1”/);
  });
})();

// CSV parsing and mapping
(() => {
  const CSV = window.UnifyCsv;
  const defaults = {
    delimiter: ",",
    quote: '"',
    hasHeader: true,
    headerRecord: 1,
    firstRecord: 2,
    lastRecord: "",
    blankRecords: "error",
    matchBy: "name",
    nullToken: "",
  };
  const selection = (text, options = {}) =>
    CSV.select(CSV.parse(text, { ...defaults, ...options }), {
      ...defaults,
      ...options,
    });

  test("CSV parsing preserves quoted delimiters, doubled quotes, CRLF, newlines, and trailing fields", () => {
    const records = CSV.parse(
      'Name,Note,Empty\r\n"A, B","line 1\r\nline ""2""",\r\n',
    );
    assert.equal(records.length, 2);
    assert.deepEqual(
      records[1].cells.map((c) => c.value),
      ["A, B", 'line 1\r\nline "2"', ""],
    );
    assert.equal(records[1].ordinal, 2);
    assert.equal(CSV.parse("a,b\n\n").length, 2);
    assert.throws(() => CSV.parse('a\n"unfinished'), /Unterminated/);
    assert.throws(() => CSV.parse('a\n"closed"text'), /Unexpected text/);
  });

  test("header and record selection exclude explicit preambles and trailers", () => {
    const sample = "Daily export\nName;Amount\nAlpha;12\nBeta;15\nTrailer\n";
    const selected = selection(sample, {
      delimiter: ";",
      headerRecord: 2,
      firstRecord: 3,
      lastRecord: 4,
    });
    assert.deepEqual(
      selected.columns.map((c) => c.name),
      ["Name", "Amount"],
    );
    assert.deepEqual(
      selected.rows.map((r) => r.ordinal),
      [3, 4],
    );
    assert.throws(
      () =>
        selection(sample, { delimiter: ";", headerRecord: 2, firstRecord: 2 }),
      /after the header/,
    );
    assert.throws(() => selection("a,b\n1,2\n3"), /Expected 2 fields/);
    assert.throws(() => selection("a,a\n1,2"), /duplicate/);
    assert.throws(() => selection("a,\n1,2"), /empty column/);
  });

  test("headerless positional mappings preserve identifiers and follow output order", () => {
    const options = {
      ...defaults,
      hasHeader: false,
      firstRecord: 1,
      matchBy: "position",
    };
    const selected = selection("00123,7,ignored\n00456,8,ignored", options);
    const mappings = CSV.mappingsFor(selected.columns);
    mappings[0].outputName = "customerId";
    mappings[1].outputName = "quantity";
    mappings[1].type = "INT32";
    mappings[2].include = false;
    const result = CSV.preview(
      selected,
      [mappings[1], mappings[0], mappings[2]],
      options,
    );
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.columns.map((c) => c.name),
      ["quantity", "customerId"],
    );
    assert.equal(result.rows[0].quantity, 7);
    assert.equal(result.rows[0].customerId, "00123");
  });

  test("mapped previews trim and convert only selected fields, with located errors", () => {
    const selected = selection(
      'Account,Units,Price\n" Fund ",12,3.5\nIncome,bad,4.0',
    );
    const mapping = CSV.mappingsFor(selected.columns);
    mapping[0].trim = true;
    mapping[0].outputName = "portfolio";
    mapping[1].type = "INT32";
    mapping[2].type = "DOUBLE";
    const result = CSV.preview(selected, mapping, {
      ...defaults,
      fileName: "positions.csv",
    });
    assert.equal(result.ok, false);
    assert.equal(result.rows.length, 1);
    assert.equal(result.invalidRecords, 1);
    assert.equal(result.rows[0].portfolio, "Fund");
    assert.equal(result.rows[0].Units, 12);
    assert.equal(result.rows[0].Price, 3.5);
    assert.deepEqual(result.rows[0][LINEAGE], { "positions.csv": 2 });
    assert.equal(result.issues[0].record, 3);
    assert.equal(result.issues[0].field, "Units");
    assert.throws(() => CSV.convert("2147483648", { type: "INT32" }), /range/);
    assert.throws(() => CSV.convert("Infinity", { type: "DOUBLE" }), /finite/);
  });

  test("null tokens, quoted token literals, empty text, and empty-to-null remain distinct", () => {
    const selected = selection('Value\n\\N\n"\\N"\n""');
    const mapping = CSV.mappingsFor(selected.columns);
    mapping[0].nullable = true;
    let result = CSV.preview(selected, mapping, {
      ...defaults,
      nullToken: "\\N",
    });
    assert.deepEqual(
      result.rows.map((r) => r.Value),
      [null, "\\N", ""],
    );
    mapping[0].emptyAsNull = true;
    result = CSV.preview(selected, mapping, { ...defaults, nullToken: "\\N" });
    assert.deepEqual(
      result.rows.map((r) => r.Value),
      [null, "\\N", null],
    );
    mapping[0].nullable = false;
    assert.equal(
      CSV.preview(selected, mapping, { ...defaults, nullToken: "\\N" }).ok,
      false,
    );
  });

  test("saved name-based mappings follow headers when source column order changes", () => {
    const original = selection("Identifier,Units\n001,5");
    const mappings = CSV.mappingsFor(original.columns);
    mappings[1].type = "INT32";
    const reordered = selection("Units,Identifier\n6,002");
    const result = CSV.preview(reordered, mappings, defaults);
    assert.equal(result.rows[0].Identifier, "002");
    assert.equal(result.rows[0].Units, 6);
    assert.throws(
      () => CSV.preview(selection("Other,Units\n002,6"), mappings, defaults),
      /Missing source column/,
    );
    mappings[1].outputName = "Identifier";
    assert.throws(
      () => CSV.preview(original, mappings, defaults),
      /Duplicate output/,
    );
  });

  test("blank records and sample limits fail explicitly instead of silently discarding data", () => {
    assert.throws(() => selection("Name\nAlpha\n\nBeta"), /Blank data record/);
    const selected = selection("Name\nAlpha\n\nBeta", { blankRecords: "skip" });
    assert.equal(selected.skippedBlank, 1);
    assert.equal(selected.rows.length, 2);
    assert.throws(() => CSV.parse("x".repeat(1048577)), /1 MiB/);
    assert.throws(() => CSV.parse("x\n".repeat(1001)), /1,000/);
  });

  test("date, time, and boolean conversions reject invalid representations", () => {
    assert.equal(CSV.convert("2024-02-29", { type: "DATE" }), "2024-02-29");
    assert.throws(() => CSV.convert("2025-02-29", { type: "DATE" }), /valid/);
    assert.equal(CSV.convert("23:59:59.12", { type: "TIME" }), "23:59:59.12");
    assert.throws(() => CSV.convert("24:00:00", { type: "TIME" }), /HH/);
    assert.equal(CSV.convert("false", { type: "BOOLEAN" }), false);
    assert.throws(
      () => CSV.convert("yes", { type: "BOOLEAN" }),
      /true or false/,
    );
  });

  test("date-times need a valid date and time without a zone, and leap years follow the Gregorian rules", () => {
    assert.equal(CSV.convert("2024-02-29T23:59:59", { type: "DATETIME" }), "2024-02-29T23:59:59");
    assert.equal(CSV.convert("2000-02-29T00:00:00.5", { type: "DATETIME" }), "2000-02-29T00:00:00.5");
    for (const value of [
      "2024-02-29",
      "2024-02-29 10:00:00",
      "2024-02-29T10:00:00Z",
      "2024-02-29T10:00:00+01:00",
      "2024-02-30T10:00:00",
      "2024-02-29T24:00:00",
      "2024-02-29T10:00",
    ])
      assert.throws(() => CSV.convert(value, { type: "DATETIME" }), /without a time zone/, value);
    assert.throws(() => CSV.convert("1900-02-29", { type: "DATE" }), /valid/, "1900 is not a leap year");
    assert.equal(CSV.convert("2000-02-29", { type: "DATE" }), "2000-02-29", "2000 is a leap year");
    assert.throws(() => CSV.convert("2024-04-31", { type: "DATE" }), /valid/);
    assert.throws(() => CSV.convert("2024-13-01", { type: "DATE" }), /valid/);
    assert.throws(() => CSV.convert("x", { type: "MONEY" }), /supported logical type/);
  });

  test("CSV options, quotes and the column limit are validated before any record is read", () => {
    assert.throws(() => CSV.parse("a", { delimiter: "" }), /one delimiter character/);
    assert.throws(() => CSV.parse("a", { delimiter: ";;" }), /one delimiter character/);
    assert.throws(() => CSV.parse("a", { delimiter: "\n" }), /one delimiter character/);
    assert.throws(() => CSV.parse("a", { delimiter: ",", quote: "," }), /different single characters/);
    assert.throws(() => CSV.parse("a", { quote: "''" }), /different single characters/);
    assert.throws(() => CSV.parse('a,b"c'), /quote must start at the beginning of a field/);
    assert.equal(CSV.parse(Array(128).fill("x").join(","))[0].cells.length, 128);
    assert.throws(() => CSV.parse(Array(129).fill("x").join(",")), /at most 128 source columns/);
    assert.deepEqual(
      CSV.parse("'a;b';c", { delimiter: ";", quote: "'" })[0].cells.map((c) => c.value),
      ["a;b", "c"],
      "a custom quote and delimiter work together",
    );
  });

  test("record selection rejects positions outside the sample and headers that cannot name columns", () => {
    const sample = "Name,Amount\nAlpha,1\nBeta,2\n";
    for (const [options, message] of [
      [{ headerRecord: 0 }, /Header record must be a positive record number/],
      [{ headerRecord: 9 }, /Header record is outside this sample/],
      [{ firstRecord: "x" }, /First data record must be a positive record number/],
      [{ firstRecord: 1 }, /must come after the header record/],
      [{ firstRecord: 9 }, /First data record is outside this sample/],
      [{ lastRecord: 9 }, /Last data record is outside this sample/],
      [{ firstRecord: 3, lastRecord: 2 }, /must not come before the first/],
    ])
      assert.throws(() => selection(sample, options), message, JSON.stringify(options));
    assert.throws(() => CSV.select([], defaults), /Load or paste a CSV sample first/);
    assert.throws(() => selection("Name,\nA,1\n"), /empty column name/);
    assert.throws(() => selection("Name,Name\nA,1\n"), /duplicate column names/);
    assert.throws(() => selection("Name,Amount\nAlpha\n"), /Expected 2 fields but found 1/);
    // Starting just past the last record selects no rows rather than failing.
    assert.equal(selection(sample, { firstRecord: 4, lastRecord: 3 }).rows.length, 0);
    // Headerless input names columns by position.
    const headerless = selection("Alpha,1\nBeta,2\n", { hasHeader: false, firstRecord: 1 });
    assert.deepEqual(headerless.columns.map((c) => c.name), ["Column1", "Column2"]);
    assert.throws(
      () => selection("\n\n", { hasHeader: false, firstRecord: 1, blankRecords: "skip" }),
      /do not define any columns/,
    );
  });

  test("CSV mappings keep output names unique and the preview rejects unusable mappings", () => {
    const blankName = CSV.mappingsFor([
      { name: "Column2", index: 0 },
      { name: " ", index: 1 },
    ]);
    const names = blankName.map((m) => m.outputName);
    assert.equal(new Set(names).size, names.length, "generated names never collide");
    assert.equal(names[0], "Column2");
    const selected = selection("Name,Amount\nAlpha,1\n");
    const mappings = CSV.mappingsFor(selected.columns);
    assert.throws(
      () => CSV.preview(selected, mappings.map((m) => ({ ...m, include: false })), defaults),
      /Include at least one output column/,
    );
    assert.throws(
      () => CSV.preview(selected, mappings.map((m) => ({ ...m, outputName: "  " })), defaults),
      /nonblank name/,
    );
    assert.throws(
      () => CSV.preview(selected, mappings.map((m) => ({ ...m, outputName: "same" })), defaults),
      /Duplicate output column “same”/,
    );
    assert.throws(
      () => CSV.preview(selected, [{ ...mappings[0], sourceName: "Gone" }], { ...defaults, matchBy: "name" }),
      /Missing source column “Gone”/,
    );
  });

  test("CSV stops reading a record past 128 fields and rejects malformed dates", () => {
    assert.throws(() => CSV.parse(Array(130).fill("x").join(",")), /at most 128 source columns/);
    for (const value of ["2024-1-01", "2024-00-10", "2024-02-00", "24-02-01"])
      assert.throws(() => CSV.convert(value, { type: "DATE" }), /valid/, value);
  });
})();

// Configuration processing
(() => {
  const root = window, C = root.UnifyConfig;
  const columns = [
    { name: "key", type: "STRING", nullable: false },
    { name: "amount", type: "INT32", nullable: true },
  ];
  const table = (rows) => C.good(columns, rows);

  test("aggregate expressions reject every ungrouped reference, including wrapped and conditional fields", () => {
    const input = table([
      { key: "A", amount: 1 },
      { key: "B", amount: 2 },
    ]);
    const resolve = () => input;
    for (const sql of [
      "SELECT key || SUM(amount) AS total FROM Sales",
      "SELECT UPPER(key) || SUM(amount) AS total FROM Sales",
      "SELECT CAST(SUM(amount) AS INT32) + LENGTH(key) AS total FROM Sales",
      "SELECT CASE WHEN key = 'A' THEN SUM(amount) ELSE 0 END AS total FROM Sales",
      "SELECT SUM(amount) AS total FROM Sales HAVING key = 'A'",
      "SELECT SUM(amount) AS total FROM Sales ORDER BY key",
    ])
      assert.throws(() => C.query(sql, resolve), /GROUP BY/);
    assert.throws(
      () => C.query("SELECT SUM(MAX(amount)) AS total FROM Sales", resolve),
      /Nested aggregate/,
    );
    assert.throws(
      () =>
        C.query(
          "SELECT key, SUM(amount) AS total FROM Sales GROUP BY LOWER(key)",
          resolve,
        ),
      /GROUP BY/,
    );
    const grouped = C.query(
      "SELECT s.key || SUM(s.amount) AS total FROM Sales s GROUP BY key ORDER BY total",
      resolve,
    );
    assert.deepEqual(
      grouped.rows.map((row) => row.total),
      ["A1", "B2"],
    );
    assert.equal(
      C.query(
        "SELECT CAST(SUM(amount) AS INT32) + 1 AS total FROM Sales",
        resolve,
      ).rows[0].total,
      4,
    );
    assert.equal(
      C.query("SELECT SUM(amount) IS NULL AS empty FROM Sales", () => table([]))
        .rows[0].empty,
      true,
    );
    assert.deepEqual(
      C.query(
        "SELECT key, SUM(amount) AS total FROM Sales GROUP BY key HAVING total > 1 ORDER BY total DESC",
        resolve,
      ).rows.map((row) => [row.key, row.total]),
      [["B", 2]],
    );
  });

  test("CSV null tokens cannot introduce extra fields or records and safe custom tokens round-trip", () => {
    const input = C.good(
      [
        { name: "missing", type: "STRING", nullable: true },
        { name: "literal", type: "STRING", nullable: false },
      ],
      [{ missing: null, literal: "NULL" }],
    );
    for (const token of ["missing,value", 'a"b', "a\nb", "a\rb"])
      assert.throws(
        () => C.serialize(input, { format: "CSV", nullToken: token }),
        /null token.*delimiter.*quote.*line break/i,
      );
    assert.throws(
      () =>
        C.serialize(input, {
          format: "CSV",
          delimiter: ";",
          quote: "'",
          nullToken: "a;b",
        }),
      /null token/i,
    );
    assert.throws(
      () =>
        C.serialize(input, {
          format: "CSV",
          delimiter: ";",
          quote: "'",
          nullToken: "a'b",
        }),
      /null token/i,
    );
    const text = C.serialize(input, {
      format: "CSV",
      nullToken: "NULL",
      header: true,
    });
    const options = {
      hasHeader: true,
      headerRecord: 1,
      firstRecord: 2,
      lastRecord: "",
      blankRecords: "error",
      matchBy: "name",
      nullToken: "NULL",
    };
    const selection = root.UnifyCsv.select(
      root.UnifyCsv.parse(text, options),
      options,
    );
    const result = root.UnifyCsv.preview(
      selection,
      root.UnifyCsv.mappingsFor(selection.columns).map((column) => ({
        ...column,
        nullable: true,
      })),
      options,
    );
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].missing, null);
    assert.equal(result.rows[0].literal, "NULL");
  });
  test("source readers preserve scalar types and reject duplicate, nested and malformed records", () => {
    const json = C.json(
      '[{"id":"001","ok":true,"n":null,"nested":{"a":1}},{"id":"002","ok":false}]',
    );
    assert.equal(json.rows[0].id, "001");
    assert.equal(json.rows[0].ok, true);
    assert.equal(json.columns.find((c) => c.name === "nested").nested, true);
    assert.throws(() => C.json('[{"id":1,"id":2}]'), /Duplicate/);
    assert.throws(() => C.json('{"items":[]}'), /array/);
    assert.equal(C.json('{"items":[]}', "items").rows.length, 0);
    const nested = C.map(json, [
      { source: "nested", name: "nested", type: "STRING", nullable: true },
    ]);
    assert.equal(nested.ok, false);
    const xml = C.xml(
      '<records xmlns="urn:data" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><record><key>A&amp;B</key><amount xsi:nil="true"/></record></records>',
      { rootName: "records", rowName: "record", namespaceURI: "urn:data" },
    );
    assert.equal(xml.rows[0].key, "A&B");
    assert.equal(xml.rows[0].amount, null);
    assert.throws(
      () =>
        C.xml("<!DOCTYPE records><records/>", {
          rootName: "records",
          rowName: "record",
        }),
      /DTD/,
    );
    assert.throws(
      () => C.xml("<records>", { rootName: "records", rowName: "record" }),
      /well formed/,
    );
  });
  test("JDBC and HTTP source previews validate transport configuration without claiming live access", () => {
    assert.equal(
      C.source(
        {
          format: "JDBC",
          readMode: "query",
          query: "SELECT * FROM positions WHERE units >= ?",
          parameters: [
            { name: "minimum", type: "INT32", value: "10", required: true },
          ],
        },
        '[{"units":20}]',
      ).rows[0].units,
      20,
    );
    assert.throws(
      () =>
        C.source(
          {
            format: "JDBC",
            readMode: "query",
            query: "DELETE FROM positions",
            parameters: [],
          },
          "[]",
        ),
      /SELECT|read-only/i,
    );
    assert.throws(
      () =>
        C.source(
          {
            format: "JDBC",
            readMode: "query",
            query: "SELECT * FROM positions WHERE units > ?",
            parameters: [],
          },
          "[]",
        ),
      /parameter/i,
    );
    const request = {
      endpoint: "https://example.invalid/data",
      connectTimeout: 1000,
      readTimeout: 1000,
      queryParams: [{ name: "date", value: "2026 11" }],
      headers: [{ name: "Accept", value: "application/json" }],
    };
    assert.match(C.request(request), /date=2026\+11|date=2026%2011/);
    assert.throws(
      () =>
        C.request({
          ...request,
          headers: [{ name: "Authorization", value: "secret" }],
        }),
      /header|credential/i,
    );
    assert.throws(
      () =>
        C.source(
          {
            ...request,
            format: "HTTP JSON",
            status: 503,
            contentType: "application/json",
          },
          "[]",
        ),
      /status|503/i,
    );
    assert.throws(
      () =>
        C.source(
          {
            ...request,
            format: "HTTP JSON",
            status: 200,
            contentType: "text/html",
          },
          "[]",
        ),
      /content type|JSON/i,
    );
  });
  test("schemas and mappings enforce missing versus null, constraints, types and whole-record rejection budgets", () => {
    assert.equal(
      root.UnifyCsv.convert("TRUE", { type: "BOOLEAN", nullable: false }),
      true,
    );
    assert.equal(
      C.convert(undefined, {
        type: "INT32",
        nullable: false,
        defaultEnabled: true,
        defaultValue: "4",
      }),
      4,
    );
    assert.throws(
      () =>
        C.convert(null, {
          type: "INT32",
          nullable: false,
          defaultEnabled: true,
          defaultValue: "4",
        }),
      /Null/,
    );
    assert.throws(
      () =>
        C.validateSchema([
          { name: "x", type: "INT32" },
          { name: "x", type: "STRING" },
        ]),
      /Duplicate/,
    );
    assert.throws(
      () => C.validateSchema([{ name: "x", type: "INT32", min: 4, max: 2 }]),
      /Minimum/,
    );
    assert.throws(
      () =>
        C.map(table([{ key: "a", amount: 3 }]), [
          { source: "typo", name: "out", type: "STRING", nullable: true },
        ]),
      /does not exist/,
    );
    const mapped = C.map(
      table([
        { key: "a", amount: 3 },
        { key: "b", amount: -1 },
      ]),
      [
        {
          source: "amount",
          name: "total",
          type: "INT32",
          nullable: false,
          min: 0,
        },
      ],
      { policy: "skip", maxRejected: 1 },
    );
    assert.equal(mapped.ok, true);
    assert.equal(mapped.rows.length, 1);
    assert.equal(mapped.rejected, 1);
    assert.equal(mapped.issues[0].severity, "warning");
    assert.equal(
      C.map(
        table([{ key: "a", amount: -1 }]),
        [
          {
            source: "amount",
            name: "total",
            type: "INT32",
            nullable: false,
            min: 0,
          },
        ],
        { policy: "skip", maxRejected: 0 },
      ).ok,
      false,
    );
  });
  test("ordered transformations and validation run on the chosen table and report invalid records", () => {
    const source = C.json(
      '[{"key":" a ","amount":"12"},{"key":" b ","amount":"bad"}]',
    );
    const rules = [
      { field: "key", operation: "trim" },
      { field: "key", operation: "upper" },
      { field: "amount", operation: "convert", type: "INT32", nullable: false },
    ];
    const result = C.transform(source, rules, {
      policy: "skip",
      maxRejected: 1,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.rows.map((r) => [r.key, r.amount]),
      [["A", 12]],
    );
    assert.equal(result.rejected, 1);
    assert.equal(C.transform(source, rules).ok, false);
    assert.throws(
      () => C.transform(source, [{ field: "portfolio", operation: "trim" }]),
      /not present/,
    );
    assert.equal(
      C.validate(result, [{ field: "amount", operation: "min", value: 20 }]).ok,
      false,
    );
  });
  test("joins support composite keys, all outer modes, projections and relationship checks", () => {
    const left = C.good(
      [...columns, { name: "currency", type: "STRING", nullable: true }],
      [
        { key: "A", currency: "USD", amount: 2 },
        { key: "A", currency: "EUR", amount: 3 },
        { key: null, currency: "USD", amount: 4 },
      ],
    );
    const right = C.good(
      [
        { name: "code", type: "STRING", nullable: true },
        { name: "ccy", type: "STRING", nullable: false },
        { name: "rate", type: "DOUBLE", nullable: false },
      ],
      [
        { code: "A", ccy: "USD", rate: 1 },
        { code: "B", ccy: "GBP", rate: 2 },
        { code: null, ccy: "USD", rate: 3 },
      ],
    );
    const config = {
      joinType: "FULL",
      cardinality: "many-to-one",
      keys: [
        { left: "key", right: "code" },
        { left: "currency", right: "ccy" },
      ],
      projection: [
        { side: "left", field: "amount", name: "amount" },
        { side: "right", field: "rate", name: "rate" },
      ],
    };
    const result = C.join(left, right, config);
    assert.equal(result.rows.length, 5);
    assert.equal(result.joinCounts.matchedLeft, 1);
    assert.equal(result.joinCounts.unmatchedLeft, 2);
    assert.equal(result.joinCounts.unmatchedRight, 2);
    assert.equal(
      C.join(left, right, { ...config, joinType: "INNER" }).rows.length,
      1,
    );
    assert.equal(
      C.join(left, right, { ...config, joinType: "LEFT" }).rows.length,
      3,
    );
    assert.equal(
      C.join(left, right, { ...config, joinType: "RIGHT" }).rows.length,
      3,
    );
    assert.throws(
      () =>
        C.join(
          left,
          { ...right, rows: [...right.rows, right.rows[0]] },
          config,
        ),
      /not unique/,
    );
  });
  test("functional design 0.15: equality joins, right-join order, any column name, exact big integers and double division", () => {
    const people = C.good(
      [
        { name: "id", type: "INT32", nullable: false },
        { name: "Full Name", type: "STRING", nullable: false },
      ],
      [
        { id: 1, "Full Name": "Ann" },
        { id: 2, "Full Name": "Bo" },
      ],
    );
    const orders = C.good(
      [
        { name: "person", type: "INT32", nullable: false },
        { name: "__proto__", type: "STRING", nullable: false },
      ],
      [
        { person: 2, ["__proto__"]: "second" },
        { person: 9, ["__proto__"]: "orphan" },
        { person: 1, ["__proto__"]: "first" },
      ].map((row) =>
        Object.defineProperty(
          { person: row.person },
          "__proto__",
          { value: row["__proto__"], enumerable: true, writable: true, configurable: true },
        ),
      ),
    );
    const resolve = (name) => ({ People: people, Orders: orders })[name];
    // FR032: join conditions are equality key pairs only.
    assert.throws(
      () => C.query("SELECT * FROM People p JOIN Orders o ON p.id < o.person", resolve),
      /equality key pairs/,
    );
    assert.throws(
      () => C.query("SELECT * FROM People p JOIN Orders o ON p.id = p.id", resolve),
      /equality key pairs/,
    );
    // FR028: a right join traverses right records in order.
    const right = C.join(people, orders, {
      joinType: "RIGHT",
      cardinality: "many-to-many",
      keys: [{ left: "id", right: "person" }],
      projection: [
        { side: "left", field: "Full Name", name: "Full Name" },
        { side: "right", field: "__proto__", name: "__proto__" },
      ],
    });
    assert.deepEqual(
      right.rows.map((row) => [row["Full Name"], Object.getOwnPropertyDescriptor(row, "__proto__").value]),
      [["Bo", "second"], [null, "orphan"], ["Ann", "first"]],
    );
    const sqlRight = C.query(
      'SELECT p."Full Name" AS who, o.person FROM People p RIGHT JOIN Orders o ON p.id = o.person',
      resolve,
    );
    assert.deepEqual(sqlRight.rows.map((row) => row.person), [2, 9, 1]);
    // FR001: any nonblank, case-sensitive column name, including internal-looking ones.
    const mapped = C.map(people, [
      { source: "Full Name", name: "constructor", type: "STRING", nullable: false },
      { source: "id", name: "ID", type: "INT32", nullable: false },
      { source: "id", name: "id", type: "INT32", nullable: false },
    ]);
    assert.equal(mapped.ok, true);
    assert.equal(Object.getOwnPropertyDescriptor(mapped.rows[0], "constructor").value, "Ann");
    assert.throws(() => C.validateSchema([{ name: "  ", type: "STRING" }]), /nonblank/);
    // FR002: integers outside INT32 stay exact strings; FR032: division returns DOUBLE.
    const big = C.json('[{"id": 12345678901234567, "n": 5}]');
    assert.equal(big.columns.find((c) => c.name === "id").type, "STRING");
    assert.equal(big.rows[0].id, "12345678901234567");
    const division = C.query("SELECT b.n / 2 AS half FROM Big b", () => big);
    assert.equal(division.columns[0].type, "DOUBLE");
    assert.equal(division.rows[0].half, 2.5);
  });
  test("SQL checks intermediate numbers and validates types independently of sample size", () => {
    const t = C.json('[{"n":2147483647,"s":"a"}]');
    for (const sql of [
      "SELECT (n + 1) - 1 AS x FROM T",
      "SELECT n FROM T WHERE n + 1 > 0",
      "SELECT SUM(n + 1) AS x FROM T",
      "SELECT -(-2147483648) AS x FROM T",
    ]) assert.throws(() => C.query(sql, () => t), /INT32 range/);
    assert.equal(C.query("SELECT n + 1.0 AS x FROM T", () => t).rows[0].x, 2147483648);
    for (const rows of [t.rows, []]) {
      const resolve = () => ({ ...t, rows });
      assert.throws(() => C.query("SELECT s + 1 AS x FROM T WHERE n = 0", resolve), /numeric/);
      assert.throws(() => C.query("SELECT n FROM T WHERE s", resolve), /BOOLEAN/);
      assert.throws(() => C.query("SELECT +s AS x FROM T", resolve), /numeric/);
      assert.throws(() => C.query("SELECT COALESCE(s, n) AS x FROM T", resolve), /CAST/);
      assert.throws(() => C.query("SELECT CASE WHEN TRUE THEN s ELSE n END AS x FROM T", resolve), /CAST/);
      assert.throws(() => C.query("SELECT n FROM T WHERE s = 1", resolve), /Comparison/);
      assert.throws(() => C.query("SELECT LENGTH(n) AS x FROM T", resolve), /STRING/);
    }
  });
  test("JSON rejects non-finite numbers in both directions", () => {
    assert.throws(() => C.json('[{"n":1e400}]'), /finite/);
    const t = C.json('[{"n":1}]');
    t.rows[0].n = Infinity;
    assert.throws(() => C.serialize(t, { format: "JSON" }), /finite/);
  });
  test("SQL executes real arbitrary tables, typed parameters, expressions, joins, grouping and limits", () => {
    const tables = {
      Sales: table([
        { key: "a", amount: 3 },
        { key: "a", amount: 4 },
        { key: "b", amount: 1 },
      ]),
      Rates: C.good(
        [
          { name: "code", type: "STRING", nullable: false },
          { name: "rate", type: "DOUBLE", nullable: false },
        ],
        [{ code: "a", rate: 2 }],
      ),
    };
    const resolve = (name) => {
      if (!tables[name]) throw Error("Unknown dataset " + name);
      return tables[name];
    };
    const result = C.query(
      "SELECT s.key AS account, SUM(s.amount * r.rate) AS total FROM Sales s LEFT JOIN Rates r ON s.key = r.code WHERE s.amount >= ? GROUP BY s.key ORDER BY total DESC LIMIT 1",
      resolve,
      [2],
    );
    assert.deepEqual(
      result.rows.map((r) => [r.account, r.total]),
      [["a", 14]],
    );
    assert.equal(result.rows[0][AGGREGATE], true);
    assert.equal(result.rows[0][CONTRIBUTORS], 2);
    assert.equal(
      C.query("SELECT DISTINCT key FROM Sales ORDER BY key", resolve).rows
        .length,
      2,
    );
    assert.equal(
      C.query(
        "SELECT CASE WHEN amount > 2 THEN 'large' ELSE 'small' END AS size FROM Sales LIMIT 1",
        resolve,
      ).rows[0].size,
      "large",
    );
    assert.throws(
      () => C.query("SELECT typo FROM Sales", resolve),
      /Unknown field/,
    );
    assert.throws(
      () => C.query("SELECT amount FROM Sales WHERE amount > ?", resolve),
      /parameter/i,
    );
    assert.throws(
      () => C.query("UPDATE Sales SET amount = 1", resolve),
      /SELECT|read-only/i,
    );
    assert.throws(
      () => C.query("SELECT MAGIC(key) AS x FROM Sales", resolve),
      /Unsupported function/,
    );
  });

  // ---- SQL engine: semantics the portable profile promises, value by value.
  const sqlTables = () => {
    const T = C.good(
      [
        { name: "flag", type: "BOOLEAN", nullable: true },
        { name: "n", type: "INT32", nullable: true },
        { name: "s", type: "STRING", nullable: true },
      ],
      [
        { flag: true, n: 1, s: "a" },
        { flag: false, n: null, s: null },
        { flag: null, n: 3, s: "c" },
      ],
    );
    const Sales = C.good(columns, [
      { key: "a", amount: 3 },
      { key: "a", amount: null },
      { key: "b", amount: 1 },
      { key: "b", amount: 5 },
    ]);
    const tables = { T, Sales };
    return (name) => {
      if (!tables[name]) throw Error("Unknown dataset “" + name + "”.");
      return tables[name];
    };
  };
  const column = (sql, name = "x", resolve = sqlTables()) =>
    C.query(sql, resolve).rows.map((row) => row[name]);

  test("SQL boolean operators follow three-valued logic and comparisons with NULL are unknown", () => {
    assert.deepEqual(column("SELECT flag AND TRUE AS x FROM T"), [true, false, null]);
    assert.deepEqual(column("SELECT flag AND FALSE AS x FROM T"), [false, false, false]);
    assert.deepEqual(column("SELECT flag OR FALSE AS x FROM T"), [true, false, null]);
    assert.deepEqual(column("SELECT flag OR TRUE AS x FROM T"), [true, true, true]);
    assert.deepEqual(column("SELECT NOT flag AS x FROM T"), [false, true, null]);
    assert.deepEqual(column("SELECT flag IS NULL AS x FROM T"), [false, false, true]);
    assert.deepEqual(column("SELECT flag IS NOT NULL AS x FROM T"), [true, true, false]);
    assert.deepEqual(column("SELECT n = 1 AS x FROM T"), [true, null, false]);
    assert.deepEqual(column("SELECT n != 1 AS x FROM T"), [false, null, true]);
    assert.deepEqual(column("SELECT n <> 1 AS x FROM T"), [false, null, true]);
    assert.deepEqual(column("SELECT n < 3 AS x FROM T"), [true, null, false]);
    assert.deepEqual(column("SELECT n <= 3 AS x FROM T"), [true, null, true]);
    assert.deepEqual(column("SELECT n > 1 AS x FROM T"), [false, null, true]);
    assert.deepEqual(column("SELECT s < 'b' AS x FROM T"), [true, null, false]);
    // WHERE keeps only rows whose condition is true, never unknown.
    assert.deepEqual(column("SELECT n AS x FROM T WHERE n = n"), [1, 3]);
    assert.deepEqual(column("SELECT n AS x FROM T WHERE flag OR n > 2"), [1, 3]);
    for (const [sql, message] of [
      ["SELECT n AND TRUE AS x FROM T", /BOOLEAN/],
      ["SELECT NOT n AS x FROM T", /BOOLEAN/],
      ["SELECT n = 'a' AS x FROM T", /types differ|CAST/],
    ])
      assert.throws(() => C.query(sql, sqlTables()), message, sql);
  });

  test("SQL NOT has lower precedence than comparisons, as in standard SQL", () => {
    assert.deepEqual(column("SELECT n AS x FROM T WHERE NOT n > 1"), [1]);
    assert.deepEqual(column("SELECT NOT n = 1 AS x FROM T"), [false, null, true]);
    assert.deepEqual(column("SELECT NOT n IS NULL AS x FROM T"), [true, false, true]);
    // NOT binds tighter than AND and OR.
    assert.deepEqual(column("SELECT NOT flag AND TRUE AS x FROM T"), [false, true, null]);
    assert.deepEqual(column("SELECT NOT flag OR TRUE AS x FROM T"), [true, true, true]);
  });

  test("SQL arithmetic propagates NULL, keeps precedence and rejects non-numeric or non-finite results", () => {
    assert.deepEqual(column("SELECT n + 1 AS x FROM T"), [2, null, 4]);
    assert.deepEqual(column("SELECT n - 1 AS x FROM T"), [0, null, 2]);
    assert.deepEqual(column("SELECT -n AS x FROM T"), [-1, null, -3]);
    assert.deepEqual(column("SELECT +n AS x FROM T"), [1, null, 3]);
    assert.deepEqual(column("SELECT 1 + n * 2 AS x FROM T"), [3, null, 7]);
    assert.deepEqual(column("SELECT (1 + n) * 2 AS x FROM T"), [4, null, 8]);
    assert.deepEqual(column("SELECT 10 - n - 1 AS x FROM T"), [8, null, 6], "subtraction is left-associative");
    assert.deepEqual(column("SELECT s || '!' AS x FROM T"), ["a!", null, "c!"]);
    assert.deepEqual(column("SELECT 1.5e2 AS x FROM T LIMIT 1"), [150]);
    assert.deepEqual(column("SELECT .5 AS x FROM T LIMIT 1"), [0.5]);
    assert.throws(() => C.query("SELECT s + 1 AS x FROM T", sqlTables()), /numeric/i);
    assert.throws(() => C.query("SELECT n / 0 AS x FROM T", sqlTables()), /Division by zero/);
    assert.throws(
      () => C.query("SELECT 1e308 * 10 AS x FROM T", sqlTables()),
      /Non-finite/,
    );
  });

  test("SQL scalar functions handle NULL, argument counts and types, and fold only ASCII case", () => {
    assert.deepEqual(column("SELECT COALESCE(s, 'none') AS x FROM T"), ["a", "none", "c"]);
    assert.deepEqual(column("SELECT COALESCE(s, NULL) AS x FROM T"), ["a", null, "c"]);
    assert.deepEqual(column("SELECT NULLIF(n, 3) AS x FROM T"), [1, null, null]);
    assert.deepEqual(column("SELECT UPPER(s) AS x FROM T"), ["A", null, "C"]);
    assert.deepEqual(column("SELECT LOWER('ÀBC') AS x FROM T LIMIT 1"), ["Àbc"]);
    assert.deepEqual(column("SELECT UPPER('straße') AS x FROM T LIMIT 1"), ["STRAßE"]);
    assert.deepEqual(column("SELECT TRIM('  pad  ') AS x FROM T LIMIT 1"), ["pad"]);
    assert.deepEqual(column("SELECT LENGTH('😀a') AS x FROM T LIMIT 1"), [2], "LENGTH counts code points");
    assert.deepEqual(column("SELECT LENGTH(s) AS x FROM T"), [1, null, 1]);
    assert.deepEqual(column("SELECT CAST(n AS VARCHAR) AS x FROM T"), ["1", null, "3"]);
    assert.deepEqual(column("SELECT CAST('7' AS INTEGER) + 1 AS x FROM T LIMIT 1"), [8]);
    assert.deepEqual(
      column("SELECT CASE WHEN n = 1 THEN 'one' WHEN n = 3 THEN 'three' END AS x FROM T"),
      ["one", null, "three"],
      "a CASE without ELSE yields NULL",
    );
    for (const [sql, message] of [
      ["SELECT NULLIF(n) AS x FROM T", /two arguments/],
      ["SELECT UPPER(s, s) AS x FROM T", /one argument/],
      ["SELECT LENGTH(n) AS x FROM T", /STRING/],
      ["SELECT CAST('x' AS INTEGER) AS x FROM T", /./],
    ])
      assert.throws(() => C.query(sql, sqlTables()), message, sql);
  });

  test("SQL aggregates skip NULL inputs, COUNT(*) counts rows, and empty input yields NULL aggregates", () => {
    const rows = C.query(
      "SELECT key, COUNT(*) AS c, COUNT(amount) AS n, SUM(amount) AS total, AVG(amount) AS mean, MIN(amount) AS lo, MAX(amount) AS hi FROM Sales GROUP BY key ORDER BY key",
      sqlTables(),
    ).rows.map((r) => [r.key, r.c, r.n, r.total, r.mean, r.lo, r.hi]);
    assert.deepEqual(rows, [
      ["a", 2, 1, 3, 3, 3, 3],
      ["b", 2, 2, 6, 3, 1, 5],
    ]);
    assert.deepEqual(column("SELECT MIN(key) AS x FROM Sales", "x"), ["a"]);
    assert.deepEqual(column("SELECT MAX(key) AS x FROM Sales", "x"), ["b"]);
    const empty = () => C.good(columns, []);
    const none = C.query(
      "SELECT COUNT(*) AS c, COUNT(amount) AS n, SUM(amount) AS total, MAX(amount) AS hi FROM Sales",
      empty,
    ).rows;
    assert.equal(none.length, 1, "an aggregate without GROUP BY returns one row");
    assert.deepEqual([none[0].c, none[0].n, none[0].total, none[0].hi], [0, 0, null, null]);
    assert.equal(
      C.query("SELECT key, COUNT(*) AS c FROM Sales GROUP BY key", empty).rows.length,
      0,
      "GROUP BY over no rows returns no groups",
    );
    for (const [sql, message] of [
      ["SELECT SUM(key) AS x FROM Sales", /numeric/i],
      ["SELECT COUNT(amount, key) AS x FROM Sales", /one argument/],
      ["SELECT key FROM Sales WHERE SUM(amount) > 1", /not allowed in WHERE/],
      ["SELECT key FROM Sales GROUP BY COUNT(*)", /not allowed in WHERE, JOIN keys, or GROUP BY/],
    ])
      assert.throws(() => C.query(sql, sqlTables()), message, sql);
  });

  test("SQL text: comments, quoted strings and identifiers, literals and trailing semicolon", () => {
    assert.deepEqual(column("SELECT key AS x -- the account\nFROM Sales LIMIT 1"), ["a"]);
    assert.deepEqual(column("SELECT /* inline */ key AS x FROM Sales LIMIT 1"), ["a"]);
    assert.deepEqual(column("SELECT 'it''s' AS x FROM Sales LIMIT 1"), ["it's"]);
    assert.deepEqual(column('SELECT "key" AS x FROM Sales LIMIT 1'), ["a"], "double quotes name a field");
    assert.deepEqual(column('SELECT key AS "the key" FROM Sales LIMIT 1', "the key"), ["a"]);
    assert.deepEqual(
      C.query("SELECT TRUE AS t, FALSE AS f, NULL AS z FROM Sales LIMIT 1", sqlTables()).rows.map((r) => [r.t, r.f, r.z]),
      [[true, false, null]],
    );
    assert.deepEqual(column("select key as x from Sales limit 1;"), ["a"], "keywords are case-insensitive");
    assert.deepEqual(column("SELECT s.* FROM Sales s LIMIT 1", "key"), ["a"]);
    assert.deepEqual(column("SELECT key AS x FROM Sales LIMIT 0"), []);
  });

  test("SQL rejects malformed or ambiguous queries with a message that names the problem", () => {
    const join = C.good(columns, [{ key: "a", amount: 1 }]);
    const resolve = (name) => (name === "Other" ? join : sqlTables()(name));
    for (const [sql, message] of [
      ["SELECT key FROM Sales /* never closed", /Unterminated SQL comment/],
      ["SELECT 'open FROM Sales", /Unterminated SQL string/],
      ['SELECT "key FROM Sales', /Unterminated SQL string or identifier/],
      ["SELECT key FROM Sales WHERE key = 'a' # note", /Unsupported SQL character at position 39/],
      ["SELECT key FROM Sales extra junk", /Unsupported or trailing SQL near junk/],
      ["SELECT key FROM Sales LIMIT 1.5", /LIMIT must be a non-negative integer/],
      ["SELECT key FROM Sales LIMIT x", /LIMIT must be a non-negative integer/],
      ["SELECT key FROM Sales s JOIN Other s ON s.key = s.key", /Duplicate SQL alias/],
      ["SELECT x.key FROM Sales s", /Unknown SQL alias/],
      ["SELECT s.typo FROM Sales s", /Unknown field “s.typo”/],
      ["SELECT key FROM Sales s JOIN Other o ON key = o.key", /Ambiguous field “key”/],
      ["SELECT key, key FROM Sales", /Duplicate output columns/],
      ["SELECT amount + 1 FROM Sales", /AS alias/],
      ["SELECT key FROM Nowhere", /Unknown dataset/],
      ["SELECT , key FROM Sales", /./],
      ["SELECT key FROM", /Expected a dataset, field, or alias/],
      ["SELECT (key FROM Sales", /Expected \)/],
      ["SELECT key FROM Sales s JOIN Other o ON s.amount > o.amount", /equality/i],
      ["SELECT CASE WHEN key = 'a' 1 END AS x FROM Sales", /Expected THEN/],
      ["", /Expected SELECT/],
    ])
      assert.throws(() => C.query(sql, resolve), message, JSON.stringify(sql));
  });
  test("output serialization preserves null and scalars and JDBC prepares APPEND with destination validation", () => {
    const input = table([
      { key: 'A,"B', amount: null },
      { key: "C", amount: 4 },
    ]);
    const csv = C.serialize(input, {
      format: "CSV",
      nullToken: "\\N",
      header: true,
    });
    assert.match(csv, /"A,""B",\\N/);
    assert.deepEqual(JSON.parse(C.serialize(input, { format: "JSON" })), [
      { key: 'A,"B', amount: null },
      { key: "C", amount: 4 },
    ]);
    assert.match(
      C.serialize(input, { format: "XML", rootName: "items", rowName: "item" }),
      /xsi:nil="true"/,
    );
    const jdbc = {
      format: "JDBC",
      mode: "APPEND",
      table: "positions",
      destinationColumns: columns,
    };
    assert.match(C.serialize(input, jdbc), /INSERT INTO.*positions/s);
    assert.throws(
      () => C.serialize(input, { ...jdbc, mode: "REPLACE" }),
      /APPEND/,
    );
    assert.throws(
      () =>
        C.serialize(input, {
          ...jdbc,
          destinationColumns: [
            ...columns,
            { name: "required", type: "STRING", nullable: false },
          ],
        }),
      /required|Required/,
    );
  });
  test("execution limits stop excessive payloads, row counts and expired operations", () => {
    const context = {
      deadline: Date.now() + 1000,
      settings: { maxGeneratedRows: 1, maxPayloadBytes: 1000 },
    };
    assert.throws(() => C.reserveGenerated(context, 2), /Generated/);
    assert.throws(() => C.limits({ ...context, deadline: 0 }), /deadline/);
    assert.throws(
      () =>
        C.limits(
          {
            ...context,
            settings: { maxGeneratedRows: 10, maxPayloadBytes: 1 },
          },
          [{ x: "large" }],
        ),
      /payload/,
    );
  });

  test("rejection budgets span processing stages and JDBC rejects nulls in non-null destination columns", () => {
    const context = {
      deadline: Date.now() + 1000,
      settings: { maxGeneratedRows: 100, maxPayloadBytes: 10000 },
      rejected: 0,
    };
    const input = C.json(
      '[{"key":"a","amount":"1"},{"key":"b","amount":"bad"},{"key":"c","amount":"-1"}]',
    );
    const converted = C.transform(
      input,
      [
        {
          field: "amount",
          operation: "convert",
          type: "INT32",
          nullable: false,
        },
      ],
      { policy: "skip", maxRejected: 1, context },
    );
    assert.equal(converted.ok, true);
    const validated = C.validate(
      converted,
      [{ field: "amount", operation: "min", value: 0 }],
      { policy: "skip", maxRejected: 1, context },
    );
    assert.equal(validated.ok, false);
    assert.equal(context.rejected, 2);
    assert.throws(
      () =>
        C.serialize(table([{ key: "a", amount: null }]), {
          format: "JDBC",
          mode: "APPEND",
          table: "positions",
          destinationColumns: columns.map((c) => ({ ...c, nullable: false })),
        }),
      /Destination record.*Null/,
    );
    const result = C.query(
      "SELECT key, COALESCE(NULL, amount) AS value FROM Sales",
      () => table([{ key: "a", amount: 2 }]),
    );
    assert.equal(result.columns[0].nullable, false);
    assert.equal(result.columns[1].type, "INT32");
    assert.equal(result.rows[0].value, 2);
  });

  test("SQL joins share a cumulative generation budget with visual joins", () => {
    const input = table([
      { key: "A", amount: 1 },
      { key: "B", amount: 2 },
    ]);
    const projection = [{ side: "left", field: "key", name: "key" }];
    const configuration = {
      joinType: "INNER",
      cardinality: "one-to-one",
      keys: [{ left: "key", right: "key" }],
      projection,
    };
    const context = (limit) => ({
      deadline: Date.now() + 10000,
      settings: { maxGeneratedRows: limit, maxPayloadBytes: 100000 },
    });
    const sql =
      "SELECT a.key FROM Prepared a INNER JOIN Lookup b ON a.key=b.key INNER JOIN Lookup c ON a.key=c.key";
    const limited = context(5),
      prepared = C.join(input, input, configuration, limited);
    assert.equal(limited.generated, 2);
    assert.throws(
      () =>
        C.query(
          sql,
          (name) => (name === "Prepared" ? prepared : input),
          [],
          limited,
        ),
      /Generated-record limit.*across join steps/,
    );
    assert.equal(limited.generated, 5);
    const exact = context(6),
      ready = C.join(input, input, configuration, exact);
    assert.deepEqual(
      C.query(
        sql,
        (name) => (name === "Prepared" ? ready : input),
        [],
        exact,
      ).rows.map((row) => row.key),
      ["A", "B"],
    );
    assert.equal(exact.generated, 6);
    const read = context(1);
    assert.equal(
      C.query("SELECT key FROM Source", () => input, [], read).rows.length,
      2,
      "Source rows use the source budget rather than the join generation budget",
    );
    assert.equal(read.generated || 0, 0);
  });

  test("unmatched SQL outer-join records count before filtering, aggregation, and LIMIT", () => {
    const left = table([
        { key: "A", amount: 1 },
        { key: "B", amount: 2 },
      ]),
      right = table([
        { key: "C", amount: 3 },
        { key: "D", amount: 4 },
      ]);
    const resolve = (name) => (name === "L" ? left : right);
    const context = (limit) => ({
      deadline: Date.now() + 10000,
      settings: { maxGeneratedRows: limit, maxPayloadBytes: 100000 },
    });
    for (const type of ["LEFT", "RIGHT"])
      assert.throws(
        () =>
          C.query(
            "SELECT a.key FROM L a " +
              type +
              " JOIN R b ON a.key=b.key LIMIT 1",
            resolve,
            [],
            context(1),
          ),
        /Generated-record limit/,
      );
    assert.throws(
      () =>
        C.query(
          "SELECT COUNT(*) AS n FROM L a FULL JOIN R b ON a.key=b.key WHERE a.key IS NULL",
          resolve,
          [],
          context(3),
        ),
      /Generated-record limit/,
    );
    const exact = context(4);
    assert.equal(
      C.query(
        "SELECT COUNT(*) AS n FROM L a FULL JOIN R b ON a.key=b.key",
        resolve,
        [],
        exact,
      ).rows[0].n,
      4,
    );
    assert.equal(exact.generated, 4);
    assert.equal(
      C.query(
        "SELECT COUNT(*) AS n FROM L a INNER JOIN R b ON a.key=b.key",
        resolve,
        [],
        context(1),
      ).rows[0].n,
      0,
    );
  });

  test("applying a declared query result schema preserves aggregate contributor metadata", () => {
    const aggregate = C.query("SELECT SUM(amount) AS total FROM Source", () =>
      table([
        { key: "A", amount: 1 },
        { key: "B", amount: 2 },
      ]),
    );
    const mapped = C.map(aggregate, [
      { source: "total", name: "total", type: "STRING", nullable: false },
    ]);
    assert.equal(mapped.rows[0].total, "3");
    assert.equal(mapped.rows[0][AGGREGATE], true);
    assert.equal(mapped.rows[0][CONTRIBUTORS], 2);
  });

  const plain = (row) => Object.fromEntries(Object.entries(row));

  test("saved schemas parse from JSON or text, and field rules reject invalid constraints, length bounds and defaults", () => {
    assert.deepEqual(
      C.schemaFromDefinition({
        content: '{"columns":[{"name":"a","type":"STRING","nullable":true}]}',
      }),
      [{ name: "a", type: "STRING", nullable: true }],
    );
    assert.deepEqual(
      C.schemaFromDefinition({ content: ' [{"name":"n","type":"INT32"}]' }),
      [{ name: "n", type: "INT32" }],
    );
    assert.deepEqual(
      C.schemaFromDefinition({
        content: "id int32 required\nname STRING nullable\n\nday DATE",
      }),
      [
        { name: "id", type: "INT32", nullable: false },
        { name: "name", type: "STRING", nullable: true },
        { name: "day", type: "DATE", nullable: false },
      ],
    );
    for (const [definition, message] of [
      [{}, /Select a saved schema\./],
      [{ content: "{}" }, /Declare at least one output column\./],
      [{ content: '[{"name":"a","type":"MONEY"}]' }, /Unknown logical type for a\./],
      [
        { content: '[{"name":"a","type":"INT32","min":1,"max":0}]' },
        /Minimum exceeds maximum for a\./,
      ],
      [{ content: "a INT32 optional" }, /Invalid schema column: a INT32 optional/],
    ])
      assert.throws(
        () => C.schemaFromDefinition(definition),
        message,
        JSON.stringify(definition),
      );
    for (const [field, message] of [
      [{ type: "STRING", minLength: 5, maxLength: 2 }, /Minimum length exceeds maximum for f\./],
      [{ type: "STRING", minLength: 1.5 }, /Invalid minLength constraint on f\./],
      [{ type: "STRING", maxLength: -1 }, /Invalid maxLength constraint on f\./],
      [{ type: "INT32", max: "abc" }, /Invalid max constraint on f\./],
      [{ type: "INT32", min: "1e999" }, /Invalid min constraint on f\./],
      [{ type: "DATE", min: 1 }, /Numeric bounds require a numeric column: f\./],
      [{ type: "STRING", max: 1 }, /Numeric bounds require a numeric column: f\./],
      [
        { type: "INT32", defaultEnabled: true, defaultValue: "abc" },
        /Expected a whole number\./,
      ],
      [
        { type: "INT32", defaultEnabled: true, defaultValue: "9", max: 5 },
        /Value exceeds 5\./,
      ],
      [
        { type: "STRING", defaultEnabled: true, defaultValue: "ab", minLength: 3 },
        /Text is shorter than 3 characters\./,
      ],
      [
        {
          type: "STRING",
          defaultEnabled: true,
          defaultValue: "",
          emptyAsNull: true,
          nullable: false,
        },
        /Null is not allowed\./,
      ],
    ])
      assert.throws(
        () => C.validateSchema([{ name: "f", ...field }]),
        message,
        JSON.stringify(field),
      );
    assert.deepEqual(
      C.validateSchema([
        { name: "d", type: "DOUBLE", min: 1.5, max: "2.5", minLength: "", maxLength: null },
      ]),
      [{ name: "d", type: "DOUBLE", min: 1.5, max: "2.5", minLength: "", maxLength: null }],
    );
    assert.deepEqual(
      C.validateSchema([{ name: "n", type: "INT32", allowed: ["1", 2] }])[0].allowed,
      [1, 2],
      "permitted values are converted to the column type",
    );
  });

  test("missing values take the converted per-field default, otherwise null when nullable, otherwise fail", () => {
    assert.equal(
      C.convert(undefined, { type: "STRING", nullable: true, defaultEnabled: false }),
      null,
    );
    assert.throws(
      () => C.convert(undefined, { type: "STRING", nullable: false }),
      /Required value is missing\./,
    );
    assert.equal(
      C.convert(undefined, {
        type: "DOUBLE",
        nullable: false,
        defaultEnabled: true,
        defaultValue: " 2.5 ",
        trim: true,
      }),
      2.5,
    );
    const source = C.json(
      '[{"key":"a"},{"key":"b","amount":7},{"key":"c","amount":null}]',
    );
    const rules = [
      { source: "key", name: "key", type: "STRING", nullable: false },
      {
        source: "amount",
        name: "amount",
        type: "INT32",
        nullable: true,
        trim: true,
        defaultEnabled: true,
        defaultValue: " 5 ",
      },
      {
        source: "region",
        name: "region",
        type: "STRING",
        nullable: false,
        defaultEnabled: true,
        defaultValue: "EU",
      },
      { source: "amount", name: "optional", type: "DOUBLE", nullable: true },
    ];
    const mapped = C.map(source, rules);
    assert.equal(mapped.ok, true);
    assert.deepEqual(mapped.rows.map(plain), [
      { key: "a", amount: 5, region: "EU", optional: null },
      { key: "b", amount: 7, region: "EU", optional: 7 },
      { key: "c", amount: null, region: "EU", optional: null },
    ]);
    const required = C.map(source, [
      { source: "amount", name: "amount", type: "INT32", nullable: false },
    ]);
    assert.equal(required.ok, false);
    assert.deepEqual(
      required.issues.map((i) => i.message),
      [
        "Record 1, amount: Required value is missing.",
        "Record 3, amount: Null is not allowed.",
      ],
    );
  });

  test("validation rules apply permitted values and code-point length bounds, and reject unknown fields, rules and text operations on non-text fields", () => {
    const input = table([
      { key: "A", amount: 1 },
      { key: "B", amount: 3 },
      { key: "C", amount: null },
    ]);
    const allowed = C.validate(input, [
      { field: "amount", operation: "allowed", value: "[1, 2]" },
    ]);
    assert.equal(allowed.ok, false);
    assert.deepEqual(
      allowed.rows.map((r) => [r.key, r.amount]),
      [
        ["A", 1],
        ["C", null],
      ],
    );
    assert.deepEqual(
      allowed.issues.map((i) => i.message),
      ["Record 2, amount: Value is outside the permitted set."],
    );
    assert.deepEqual(allowed.columns[1].allowed, [1, 2]);
    assert.equal(
      C.validate(input, [{ field: "key", operation: "allowed", value: '["A","B","C"]' }])
        .rows.length,
      3,
    );
    for (const [rule, message] of [
      [{ field: "amount", operation: "allowed", value: "[1," }, /Permitted values must be a JSON array\./],
      [{ field: "amount", operation: "allowed", value: "[]" }, /Provide at least one permitted value\./],
      [{ field: "amount", operation: "allowed", value: '{"a":1}' }, /Provide at least one permitted value\./],
      [{ field: "amount", operation: "allowed", value: '["x"]' }, /Expected a whole number\./],
      [{ field: "key", operation: "allowed", value: "[null]" }, /Null is not allowed\./],
      [{ field: "missing", operation: "required" }, /Validation field “missing” is not present\./],
      [{ field: "key", operation: "pattern", value: "x" }, /Choose a supported validation rule\./],
      [{ field: "key", operation: "min", value: 1 }, /Numeric bounds require a numeric column: key\./],
      [{ field: "key", operation: "maxLength", value: "x" }, /Invalid maxLength constraint on key\./],
    ])
      assert.throws(() => C.validate(input, [rule]), message, JSON.stringify(rule));
    const lengths = C.validate(
      table([
        { key: "😀a", amount: 1 },
        { key: "abcd", amount: 1 },
        { key: "a", amount: 1 },
      ]),
      [
        { field: "key", operation: "minLength", value: 2 },
        { field: "key", operation: "maxLength", value: 3 },
      ],
    );
    assert.deepEqual(
      lengths.rows.map((r) => r.key),
      ["😀a"],
      "length counts code points, not UTF-16 units",
    );
    assert.deepEqual(
      lengths.issues.map((i) => i.message),
      [
        "Record 2, key: Text exceeds 3 characters.",
        "Record 3, key: Text is shorter than 2 characters.",
      ],
    );
    for (const [rule, message] of [
      [{ field: "amount", operation: "upper" }, /Text operation requires a STRING field: amount\./],
      [{ field: "amount", operation: "trim" }, /Text operation requires a STRING field: amount\./],
      [{ field: "amount", operation: "reverse" }, /Choose a supported transformation\./],
      [{ field: "amount", operation: "convert", type: "MONEY" }, /Choose the conversion type\./],
    ])
      assert.throws(() => C.transform(input, [rule]), message, JSON.stringify(rule));
  });

  test("visual joins reject mismatched key types and non-unique left keys, and right outer joins follow right-record order", () => {
    const left = C.json(
      '[{"id":2,"name":"x"},{"id":1,"name":"y"},{"id":2,"name":"z"},{"id":3,"name":"w"}]',
    );
    const right = C.json(
      '[{"ref":1,"v":"r1"},{"ref":2,"v":"r2"},{"ref":null,"v":"rn"},{"ref":4,"v":"r4"}]',
    );
    const config = {
      joinType: "RIGHT",
      cardinality: "many-to-one",
      keys: [{ left: "id", right: "ref" }],
      projection: [
        { side: "left", field: "name", name: "name" },
        { side: "right", field: "v", name: "v" },
      ],
    };
    const context = {
      deadline: Date.now() + 10000,
      settings: { maxGeneratedRows: 100, maxPayloadBytes: 100000 },
    };
    const result = C.join(left, right, config, context);
    assert.deepEqual(result.rows.map(plain), [
      { name: "y", v: "r1" },
      { name: "x", v: "r2" },
      { name: "z", v: "r2" },
      { name: null, v: "rn" },
      { name: null, v: "r4" },
    ]);
    assert.deepEqual(
      result.rows.map((r) => r[LINEAGE]),
      [
        { "left.JSON": 2, "right.JSON": 1 },
        { "left.JSON": 1, "right.JSON": 2 },
        { "left.JSON": 3, "right.JSON": 2 },
        { "right.JSON": 3 },
        { "right.JSON": 4 },
      ],
    );
    assert.deepEqual(
      result.columns.map((c) => [c.name, c.nullable]),
      [
        ["name", true],
        ["v", false],
      ],
    );
    assert.deepEqual(result.joinCounts, {
      left: 4,
      right: 4,
      matchedLeft: 3,
      matchedRight: 2,
      unmatchedLeft: 1,
      unmatchedRight: 2,
      generated: 5,
    });
    assert.equal(context.generated, 5);
    assert.deepEqual(
      result.issues.map((i) => [i.severity, i.message]),
      [["warning", "1 left records have no matching right record."]],
    );
    for (const cardinality of ["one-to-many", "one-to-one"])
      assert.throws(
        () => C.join(left, right, { ...config, cardinality }),
        /Left join key is not unique for the selected relationship\./,
        cardinality,
      );
    assert.throws(
      () => C.join(left, right, { ...config, keys: [{ left: "name", right: "ref" }] }),
      /Join key types differ; add an explicit conversion first\./,
    );
    assert.throws(
      () => C.join(left, right, { ...config, keys: [{ left: "id", right: "missing" }] }),
      /Select existing join fields\./,
    );
    assert.throws(
      () => C.join(left, right, { ...config, joinType: "CROSS" }),
      /Choose a supported join type\./,
    );
  });

  test("JSON and XML readers reject unterminated text and mismatched roots, and flag non-scalar, contradictory or repeated XML children", () => {
    for (const [text, message] of [
      ["[", /Unterminated JSON array\./],
      ["[1,", /Unterminated JSON array\./],
      ["{", /Unterminated JSON object\./],
      ['{"a":1,', /Unterminated JSON object\./],
      ['["abc', /Unterminated JSON string\./],
      ['["abc\\', /Unterminated JSON string\./],
      ['[{"a":1,"\\u0061":2}]', /Duplicate JSON member “a”\./],
    ])
      assert.throws(() => C.json(text), message, text);
    assert.deepEqual(C.json('[{"a\\"b":1,"c":"x\\\\"}]').rows.map(plain), [
      { 'a"b': 1, c: "x\\" },
    ]);
    const xsi = 'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';
    const options = { rootName: "records", rowName: "record", namespaceURI: "urn:data" };
    for (const text of [
      '<items xmlns="urn:data"><record/></items>',
      '<records xmlns="urn:other"><record/></records>',
      "<records><record/></records>",
    ])
      assert.throws(
        () => C.xml(text, options),
        /Root element or namespace does not match the configuration\./,
        text,
      );
    assert.throws(
      () =>
        C.xml('<records xmlns="urn:data"><record/></records>', {
          rootName: "records",
          rowName: "record",
        }),
      /Root element or namespace does not match the configuration\./,
    );
    const xml = C.xml(
      '<records xmlns="urn:data" ' + xsi + ' xmlns:x="urn:x">' +
        "<record><key>A</key><nested><a>1</a></nested>" +
        '<empty xsi:nil="true">5</empty><blank xsi:nil="1"> </blank>' +
        '<wrapped xsi:nil="true"><a/></wrapped><x:ext>e</x:ext></record>' +
        "<other><key>skipped</key></other>" +
        "<record><key>B</key><key>C</key></record></records>",
      options,
    );
    assert.equal(xml.rows.length, 2, "only row elements in the configured namespace are read");
    const first = xml.rows[0];
    assert.equal(first.key, "A");
    assert.equal(first.blank, null);
    assert.equal(first["{urn:x}ext"], "e");
    assert.deepEqual(first.nested, {
      unsupported: "Selected XML children must contain scalar text.",
    });
    assert.deepEqual(first.empty, { unsupported: "A nil XML element contains a value." });
    assert.deepEqual(first.wrapped, { unsupported: "A nil XML element contains a value." });
    assert.deepEqual(xml.rows[1].key, { unsupported: "Repeated selected XML child “key”." });
    assert.deepEqual(
      C.mappings(xml.columns).map((m) => [m.source, m.name, m.include]),
      [
        ["key", "key", false],
        ["nested", "nested", false],
        ["empty", "empty", false],
        ["blank", "blank", true],
        ["wrapped", "wrapped", false],
        ["{urn:x}ext", "ext", true],
      ],
    );
    const mapped = C.map(
      xml,
      ["nested", "empty", "key"].map((name) => ({
        source: name,
        name,
        type: "STRING",
        nullable: true,
      })),
    );
    assert.equal(mapped.ok, false);
    assert.deepEqual(
      mapped.issues.map((i) => i.message),
      [
        "Record 1, nested: Selected XML children must contain scalar text.",
        "Record 1, empty: A nil XML element contains a value.",
        "Record 2, key: Repeated selected XML child “key”.",
      ],
    );
    assert.throws(
      () => C.xml("<records><record>text<key>A</key></record></records>", {
        rootName: "records",
        rowName: "record",
      }),
      /XML row 1 contains mixed text\./,
    );
  });

  test("HTTP endpoints need HTTPS beyond loopback and no URL credentials, JDBC tables need simple names, and unknown formats are rejected", () => {
    const settings = { connectTimeout: 1000, readTimeout: 1000 };
    assert.equal(
      C.request({
        ...settings,
        endpoint: "http://LOCALHOST:8080/data",
        headers: [{ name: "Accept", value: "application/json" }],
        credentialRef: "vault:api",
      }),
      "GET http://localhost:8080/data\nAccept: application/json\nCredential reference: vault:api",
    );
    for (const endpoint of [
      "http://127.0.0.1/data",
      "http://[::1]:8080/data",
      "https://example.invalid/data",
    ])
      assert.match(
        C.request({ ...settings, endpoint }),
        new RegExp("^GET " + endpoint.replace(/[.[\]]/g, "\\$&")),
        endpoint,
      );
    for (const [endpoint, message] of [
      ["ftp://example.invalid/data", /Use an HTTP or HTTPS endpoint\./],
      ["http://example.invalid/data", /Use HTTPS for a non-loopback endpoint\./],
      ["http://localhost.example.invalid/data", /Use HTTPS for a non-loopback endpoint\./],
      ["https://user:secret@example.invalid/data", /Use a credential reference instead of URL credentials\./],
      ["https://user@example.invalid/data", /Use a credential reference instead of URL credentials\./],
      ["http://user:secret@localhost/data", /Use a credential reference instead of URL credentials\./],
    ])
      assert.throws(() => C.request({ ...settings, endpoint }), message, endpoint);
    for (const readTimeout of [0, -1, 1.5, "x"])
      assert.throws(
        () => C.request({ ...settings, endpoint: "https://example.invalid", readTimeout }),
        /HTTP timeouts must be positive milliseconds\./,
        String(readTimeout),
      );
    assert.throws(
      () => C.request({ ...settings, endpoint: "https://example.invalid", headers: [{ name: "X-A", value: "a\r\nb" }] }),
      /Invalid HTTP header\./,
    );
    assert.throws(
      () => C.source({ format: "HTTP JSON", ...settings, endpoint: "http://example.invalid", status: 200, contentType: "application/json" }, "[]"),
      /Use HTTPS for a non-loopback endpoint\./,
    );
    assert.equal(
      C.source(
        { format: "HTTP JSON", ...settings, endpoint: "https://example.invalid", status: 200, contentType: "application/vnd.api+json; charset=utf-8", member: "data" },
        '{"data":[{"a":1}]}',
      ).rows[0].a,
      1,
    );
    assert.deepEqual(
      C.source({ format: "JDBC", readMode: "table", table: "positions" }, '[{"a":1}]').rows.map(plain),
      [{ a: 1 }],
    );
    assert.throws(
      () => C.source({ format: "JDBC", readMode: "table", table: "bad-name" }, "[]"),
      /Select or enter a valid source table\./,
    );
    for (const format of ["YAML", undefined])
      assert.throws(
        () => C.source({ format }, "[]"),
        /Select a supported source format\./,
        String(format),
      );
  });

  test("execution limits count UTF-8 bytes per code point and require whole, non-negative generated-record reservations", () => {
    const context = (maxPayloadBytes) => ({
      deadline: Date.now() + 10000,
      settings: { maxGeneratedRows: 10, maxPayloadBytes },
    });
    // [{"x":"?"}] is 10 ASCII bytes plus the character's UTF-8 length.
    for (const [text, bytes] of [
      ["a", 11],
      ["é", 12],
      ["€", 13],
      ["😀", 14],
    ]) {
      assert.equal(C.limits(context(bytes), [{ x: text }]), undefined, text);
      assert.throws(
        () => C.limits(context(bytes - 1), [{ x: text }]),
        /Working payload limit exceeded\./,
        text,
      );
    }
    const budget = {
      deadline: Date.now() + 10000,
      settings: { maxGeneratedRows: 3, maxPayloadBytes: 1000 },
    };
    for (const count of [-1, 1.5, "2", NaN])
      assert.throws(
        () => C.reserveGenerated(budget, count),
        /Generated-record count must be a non-negative integer\./,
        String(count),
      );
    assert.equal(budget.generated, undefined, "rejected reservations change nothing");
    C.reserveGenerated(budget, 0);
    assert.equal(budget.generated, 0);
    C.reserveGenerated(budget, 3);
    assert.equal(budget.generated, 3);
    assert.throws(
      () => C.reserveGenerated(budget),
      /Generated-record limit exceeded across join steps\./,
    );
    assert.equal(budget.generated, 3);
    assert.equal(C.reserveGenerated(undefined, -1), undefined, "no context means no budget");
  });

  test("XML, CSV and JDBC output escape markup, require usable delimiters and null tokens, and check every destination column", () => {
    assert.equal(
      C.xmlEscape(`<a href="x">'&'</a>`),
      "&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;",
    );
    const text = C.good(
      [
        { name: "k", type: "STRING", nullable: true },
        { name: "n", type: "INT32", nullable: true },
      ],
      [
        { k: `a<b & "c" 'd'`, n: 1 },
        { k: null, n: null },
      ],
    );
    const xml = C.serialize(text, {
      format: "XML",
      rootName: "r",
      rowName: "i",
      namespaceURI: "urn:a&b",
    });
    assert.equal(
      xml,
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<r xmlns="urn:a&amp;b" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n' +
        "  <i><k>a&lt;b &amp; &quot;c&quot; &apos;d&apos;</k><n>1</n></i>\n" +
        '  <i><k xsi:nil="true"/><n xsi:nil="true"/></i>\n' +
        "</r>",
    );
    const back = C.xml(xml, { rootName: "r", rowName: "i", namespaceURI: "urn:a&b" });
    assert.deepEqual(back.rows.map(plain), [
      { k: `a<b & "c" 'd'`, n: "1" },
      { k: null, n: null },
    ]);
    for (const invalid of [{ rootName: "1r", rowName: "i" }, { rootName: "r", rowName: "a b" }])
      assert.throws(
        () => C.serialize(text, { format: "XML", ...invalid }),
        /Use valid XML root, row, and output element names\./,
      );
    for (const settings of [
      { delimiter: ";", quote: ";" },
      { delimiter: "", quote: '"' },
      { delimiter: ",,", quote: '"' },
      { delimiter: "\n" },
      { quote: "\r" },
    ])
      assert.throws(
        () => C.serialize(text, { format: "CSV", ...settings }),
        /CSV delimiter and quote must be different single characters\./,
        JSON.stringify(settings),
      );
    assert.throws(
      () => C.serialize(text, { format: "CSV", nullToken: "" }),
      /Configure a null token before exporting null values\./,
    );
    assert.equal(
      C.serialize(C.good(text.columns, [{ k: "x", n: 1 }]), {
        format: "CSV",
        nullToken: "",
        lineEnding: "CRLF",
      }),
      '"k","n"\r\n"x","1"',
      "an empty null token is fine when no value is null",
    );
    assert.equal(
      C.serialize(text, { format: "CSV", delimiter: ";", quote: "'", header: false }),
      `'a<b & "c" ''d''';'1'\n\\N;\\N`,
    );
    assert.throws(() => C.serialize(text, { format: "YAML" }), /Select an output format\./);
    const columns2 = [
      { name: "key", type: "STRING", nullable: false },
      { name: "amount", type: "INT32", nullable: true },
    ];
    const input = table([
      { key: "A", amount: null },
      { key: "LONG", amount: 4 },
    ]);
    const jdbc = {
      format: "JDBC",
      mode: "APPEND",
      schema: "dbo",
      table: "positions",
      destinationColumns: [
        ...columns2,
        { name: "id", type: "INT32", nullable: false, generated: true },
        { name: "created", type: "DATETIME", nullable: false, hasDefault: true },
        { name: "note", type: "STRING", nullable: true },
      ],
    };
    assert.equal(
      C.serialize(input, jdbc),
      'BEGIN TRANSACTION\nINSERT INTO "dbo"."positions" ("key", "amount") VALUES (?, ?);\n' +
        "2 parameter sets prepared\nCOMMIT only after all rows succeed; otherwise ROLLBACK.\n" +
        "No database writes were executed.",
    );
    for (const [destinationColumns, message] of [
      [[columns2[0]], /Destination column “amount” is unknown\./],
      [
        [columns2[0], { name: "amount", type: "DOUBLE", nullable: true }],
        /Destination type differs for amount\./,
      ],
      [
        [columns2[0], { ...columns2[1], generated: true }],
        /Do not map a generated destination column: amount\./,
      ],
      [
        [{ ...columns2[0], maxLength: 3 }, columns2[1]],
        /Destination record 2, key: Text exceeds 3 characters\./,
      ],
      [
        [columns2[0], { ...columns2[1], max: 3 }],
        /Destination record 2, amount: Value exceeds 3\./,
      ],
    ])
      assert.throws(
        () => C.serialize(input, { ...jdbc, destinationColumns }),
        message,
        String(message),
      );
    for (const names of [{ schema: "bad-schema" }, { table: "" }, { table: "a.b" }])
      assert.throws(
        () => C.serialize(input, { ...jdbc, ...names }),
        /Choose a valid destination schema and table\./,
        JSON.stringify(names),
      );
  });
  test("schema defaults meet converted permitted values, blank constraints are unset, and XML output refuses control characters", () => {
    // Permitted values are converted before the default is checked against them.
    const [field] = C.validateSchema([
      { name: "n", type: "INT32", defaultEnabled: true, defaultValue: "1", allowed: ["1", "2"] },
    ]);
    assert.deepEqual(field.allowed, [1, 2]);
    assert.throws(
      () => C.validateSchema([{ name: "n", type: "INT32", defaultEnabled: true, defaultValue: "3", allowed: ["1", "2"] }]),
      /outside the permitted set/,
    );
    // A constraint of only spaces is not set: it neither fails validation nor acts as 0.
    for (const key of ["min", "max", "minLength", "maxLength"]) {
      const [blank] = C.validateSchema([{ name: "n", type: key.endsWith("Length") ? "STRING" : "INT32", [key]: "  " }]);
      const value = key.endsWith("Length") ? "" : -5;
      assert.equal(C.convert(String(value), { ...blank, nullable: true }), value, key + " left blank is ignored");
    }
    // XML 1.0 cannot carry control characters; the output says which one instead of writing an unreadable file.
    const text = C.good([{ name: "k", type: "STRING", nullable: false }], [{ k: "a\u0001b" }]);
    assert.throws(
      () => C.serialize(text, { format: "XML", rootName: "r", rowName: "i" }),
      /control character U\+0001/,
    );
    const ok = C.good([{ name: "k", type: "STRING", nullable: false }], [{ k: "tab\there\nline" }]);
    assert.match(C.serialize(ok, { format: "XML", rootName: "r", rowName: "i" }), /tab\there\nline/, "tab and newline remain allowed");
  });

  test("JSON reading names each syntax error, selects members, and limits record count and shape", () => {
    for (const [text, message] of [
      ['{"a":1 "b":2}', /comma between JSON members/],
      ["[1 2]", /comma between array values/],
      ["{1:2}", /Expected a JSON object member/],
      ['{"a" 1}', /Expected a colon after a/],
      ["[tru]", /Invalid JSON value/],
      ["[] x", /Unexpected text after JSON value/],
      ["[1]", /JSON record 1 must be an object/],
      ["[[]]", /JSON record 1 must be an object/],
      ["[" + Array(1001).fill("{}").join(",") + "]", /at most 1,000 sample records/],
      [" ".repeat(1048577), /at most 1 MiB/],
    ])
      assert.throws(() => C.json(text), message, text.slice(0, 40));
    assert.throws(() => C.json('{"rows":[]}', "items"), /does not contain member “items”/);
    assert.throws(() => C.json("[]", "rows"), /does not contain member “rows”/);
    assert.equal(C.json('{"rows":[{"a":1}]}', "rows").rows.length, 1);
    assert.equal(C.json("[]").rows.length, 0);
  });

  test("XML reading needs a parser and limits sample size and record count", () => {
    assert.throws(() => C.xml("<r/>", { rootName: "r", rowName: "i" }, null), /XML parser is unavailable/);
    assert.throws(() => C.xml("<r>" + " ".repeat(1048577) + "</r>", { rootName: "r", rowName: "i" }), /at most 1 MiB/);
    const many = "<r>" + "<i><a>1</a></i>".repeat(1001) + "</r>";
    assert.throws(() => C.xml(many, { rootName: "r", rowName: "i" }), /at most 1,000 sample records/);
    assert.equal(C.xml("<r>" + "<i><a>1</a></i>".repeat(1000) + "</r>", { rootName: "r", rowName: "i" }).rows.length, 1000);
  });

  test("HTTP samples need a body, empty header names are skipped, and parameters must be simple and unique", () => {
    const http = {
      format: "HTTP JSON",
      endpoint: "https://api.example.com/x",
      status: 200,
      contentType: "application/json",
      connectTimeout: 1,
      readTimeout: 1,
    };
    assert.throws(() => C.source(http, "  "), /successful HTTP response has no body/);
    assert.equal(
      C.request({ ...http, headers: [{ name: "", value: "ignored" }, { name: "Accept", value: "application/json" }] }),
      "GET https://api.example.com/x\nAccept: application/json",
    );
    assert.throws(() => C.typedParameters([{ name: "a b", type: "STRING", value: "x" }]), /simple and unique/);
    assert.throws(
      () => C.typedParameters([{ name: "a", type: "STRING", value: "x" }, { name: "a", type: "STRING", value: "y" }]),
      /simple and unique/,
    );
  });

  test("conversion, transformation, joins, mapping and serialization refuse invalid inputs", () => {
    assert.throws(() => C.convert(Infinity, { type: "DOUBLE", nullable: false }), /Number must be finite/);
    assert.throws(() => C.convert("1e400", { type: "DOUBLE", nullable: false }), /finite decimal number/);
    assert.throws(
      () => C.limits({ deadline: Date.now() + 10000, generated: 6, settings: { maxGeneratedRows: 5 } }),
      /Generated-record limit exceeded/,
    );
    assert.throws(() => C.transform(C.failure("bad input"), []), /bad input/);
    assert.throws(() => C.map(C.failure("bad map"), []), /bad map/);
    assert.throws(() => C.serialize(C.failure("x"), { format: "CSV" }), /Prepare a valid result/);
    const n = C.good([{ name: "n", type: "INT32", nullable: false }], [{ n: 1 }]);
    assert.throws(() => C.transform(n, [{ field: "n", operation: "upper" }]), /Text operation requires a STRING field: n/);
    const s = C.good([{ name: "s", type: "STRING", nullable: false }], [{ s: "AbC" }, { s: "" }]);
    const lowered = C.transform(s, [
      { field: "s", operation: "lower" },
      { field: "s", operation: "emptyAsNull" },
    ]);
    assert.deepEqual(lowered.rows.map((r) => r.s), ["abc", null]);
    assert.equal(lowered.columns[0].nullable, true, "emptyAsNull makes the column nullable");
    const converted = C.transform(C.good([{ name: "s", type: "STRING", nullable: false }], [{ s: "1" }]), [
      { field: "s", operation: "convert", type: "INT32", nullable: true },
    ]);
    assert.deepEqual([converted.columns[0].type, converted.columns[0].nullable, converted.rows[0].s], ["INT32", true, 1]);
    const k = C.good([{ name: "k", type: "STRING", nullable: false }], [{ k: "a" }]);
    assert.throws(() => C.join(C.failure("x"), k, { keys: [] }), /Both join inputs must be valid tables/);
    assert.throws(() => C.join(k, k, { keys: [] }), /at least one join-key pair/);
    const keys = [{ left: "k", right: "k" }];
    assert.throws(() => C.join(k, k, { keys, joinType: "LEFT" }), /Select output fields/);
    assert.throws(
      () => C.join(k, k, { keys, joinType: "LEFT", projection: [{ side: "left", field: "k", include: false }] }),
      /Select output fields/,
    );
    assert.throws(
      () => C.join(k, k, { keys, joinType: "LEFT", projection: [{ side: "left", field: "zz", name: "z" }] }),
      /Selected join field does not exist/,
    );
    // Declared columns override inferred metadata; XML-namespace keys map to positional names.
    assert.deepEqual(C.infer([{ a: 1 }], [{ name: "a", type: "DOUBLE", nullable: true }])[0].type, "DOUBLE");
    assert.equal(C.mappings([{ name: "{urn:x}", type: "STRING" }])[0].name, "Column1");
  });

  test("SQL edge cases: composite join keys, unary minus on text, incomplete input, unknown aliases and failed datasets", () => {
    const keyed = C.good(columns, [{ key: "a", amount: 3 }]);
    const resolve = (name) =>
      name === "Bad" ? C.failure("The Bad sample is invalid.") : name === "Other" ? keyed : sqlTables()(name);
    assert.deepEqual(
      C.query("SELECT s.key AS k FROM Sales s JOIN Other o ON s.key = o.key AND s.amount = o.amount", resolve).rows.map((r) => r.k),
      ["a"],
      "every key pair must match",
    );
    assert.deepEqual(
      C.query("SELECT s.key AS k FROM Sales s JOIN Other o ON o.key = s.key", resolve).rows.map((r) => r.k),
      ["a", "a"],
      "a key pair may name the joined dataset first",
    );
    for (const [sql, message] of [
      ["SELECT -s AS x FROM T", /Arithmetic requires numeric inputs/],
      ["SELECT x.* FROM Sales s", /Unknown SQL alias x/],
      ["SELECT key FROM Sales WHERE", /Incomplete expression/],
      ["SELECT key FROM Bad", /The Bad sample is invalid/],
      ["SELECT key FROM Sales ORDER BY COUNT(*)", /Aggregate used outside an aggregate result/],
    ])
      assert.throws(() => C.query(sql, resolve), message, sql);
    const mixed = C.query("SELECT CASE WHEN n = 1 THEN 1 ELSE 2.5 END AS x FROM T", resolve);
    assert.equal(mixed.columns[0].type, "DOUBLE", "INT32 and DOUBLE branches give DOUBLE");
    assert.deepEqual(mixed.rows.map((r) => r.x), [1, 2.5, 2.5]);
    const nulls = C.query("SELECT COALESCE(NULL, NULL) AS a, CASE WHEN TRUE THEN NULL END AS b FROM T LIMIT 1", resolve);
    assert.deepEqual(nulls.columns.map((c) => [c.type, c.nullable]), [["STRING", true], ["STRING", true]]);
    assert.deepEqual(
      C.query("SELECT key AS k, amount AS a FROM Sales ORDER BY amount DESC, key DESC", resolve).rows.map((r) => [r.k, r.a]),
      [["b", 5], ["a", 3], ["b", 1], ["a", null]],
      "descending order puts NULL last",
    );
    assert.deepEqual(
      C.query("SELECT key, SUM(amount) AS t FROM Sales GROUP BY key ORDER BY SUM(amount) DESC", resolve).rows.map((r) => r.key),
      ["b", "a"],
    );
  });

  test("library calls that omit optional settings use the documented defaults", () => {
    // An XML child outside the configured namespace keeps its empty namespace in its key.
    const xml = C.xml('<r:rows xmlns:r="urn:x"><r:row><a>1</a></r:row></r:rows>', {
      rootName: "rows",
      rowName: "row",
      namespaceURI: "urn:x",
    });
    assert.deepEqual(xml.columns.map((c) => c.name), ["{}a"]);
    assert.equal(xml.rows[0]["{}a"], "1");
    // No parameter list is an empty one.
    assert.deepEqual(C.typedParameters(), []);
    // Without a member, a source reads the array at the root; a query without ? needs no parameters.
    const http = {
      format: "HTTP JSON",
      endpoint: "https://example.invalid/data",
      connectTimeout: 1000,
      readTimeout: 1000,
      status: 200,
      contentType: "application/json",
    };
    assert.deepEqual(C.source(http, '[{"a":1}]').rows.map((r) => r.a), [1]);
    assert.deepEqual(
      C.source({ format: "JDBC", readMode: "query", query: "SELECT * FROM positions" }, '[{"a":2}]').rows.map((r) => r.a),
      [2],
    );
    assert.deepEqual(C.source({ format: "JDBC", table: "positions" }, '[{"a":3}]').rows.map((r) => r.a), [3]);
    assert.throws(() => C.source({ format: "JDBC" }, "[]"), /Select or enter a valid source table/);
    // Tables built by a caller without issues or qualifications.
    const bare = { ok: true, columns, rows: [{ key: "A", amount: 1 }] };
    const mapped = C.map(bare, [{ source: "key", name: "key", type: "STRING", nullable: false }]);
    assert.deepEqual([mapped.rows.map((r) => r.key), mapped.issues, mapped.qualifications], [["A"], [], []]);
    const transformed = C.transform(bare, [{ field: "key", operation: "lower" }]);
    assert.deepEqual([transformed.rows.map((r) => r.key), transformed.issues, transformed.qualifications], [["a"], [], []]);
    const joined = C.join(bare, bare, {
      joinType: "INNER",
      keys: [{ left: "key", right: "key" }],
      projection: [{ side: "left", field: "amount", name: "amount" }],
    });
    assert.deepEqual([joined.rows.map((r) => r.amount), joined.issues], [[1], []]);
    // JSON is indented unless pretty is false.
    assert.equal(C.serialize(bare, { format: "JSON", pretty: false }), '[{"key":"A","amount":1}]');
    // JDBC output without destination columns has no columns to write to.
    assert.throws(
      () => C.serialize(bare, { format: "JDBC", mode: "APPEND", table: "positions" }),
      /Declare at least one output column\./,
    );
  });

  test("transformations report an invalid input table, skip rejected records and reject non-text values", () => {
    assert.throws(() => C.transform({ ok: false, issues: [] }, []), /Select a valid input table\./);
    // Record 2 fails the first rule; record 3 holds a number in a STRING field.
    const input = table([
      { key: "a", amount: 1 },
      { key: 5, amount: null },
      { key: 7, amount: 4 },
      { key: "c", amount: 3 },
    ]);
    const result = C.transform(input, [
      { field: "amount", operation: "convert", type: "INT32", nullable: false },
      { field: "key", operation: "upper" },
    ]);
    assert.equal(result.ok, false);
    assert.deepEqual(result.rows.map((r) => r.key), ["A", "C"]);
    // A record rejected by one rule is not checked, or reported, by later ones.
    assert.deepEqual(result.issues.map((i) => i.message), [
      "Record 2, amount: Null is not allowed.",
      "Record 3, key: Text operation requires a STRING field.",
    ]);
  });


  test("SQL reports the same error for a query with or without rows, because WHERE is validated before filtering", () => {
    const empty = () => C.good(columns, []);
    for (const resolve of [sqlTables(), empty])
      assert.throws(() => C.query("SELECT nope FROM Sales WHERE FOO(key) = 1", resolve), /Unsupported function FOO/);
  });

  test("SQL names unknown datasets and unsupported functions in filters, keeps ties in input order, and MIN and MAX keep an extreme seen earlier", () => {
    const input = table([
      { key: "B", amount: 2 },
      { key: "A", amount: 1 },
      { key: "A", amount: 3 },
    ]);
    const resolve = () => input;
    assert.throws(() => C.query("SELECT key FROM Missing", () => undefined), /Unknown dataset “Missing”\./);
    assert.throws(() => C.query("SELECT key FROM Sales", () => ({ ok: false, issues: [] })), /Unknown dataset “Sales”\./);
    assert.throws(() => C.query("SELECT key FROM Sales WHERE FOO(key) = 1", resolve), /Unsupported function FOO\./);
    assert.deepEqual(
      C.query("SELECT key, amount FROM Sales ORDER BY key", resolve).rows.map((r) => [r.key, r.amount]),
      [["A", 1], ["A", 3], ["B", 2]],
    );
    // 2, 1, 3: MIN keeps 1 against 3 and MAX keeps 2 against 1.
    const range = C.query("SELECT MIN(amount) AS lo, MAX(amount) AS hi FROM Sales", resolve).rows[0];
    assert.deepEqual([range.lo, range.hi], [1, 3]);
  });

  test("SQL accepts * only as SELECT * or COUNT(*), never as a value", () => {
    const input = table([
      { key: "A", amount: 1 },
      { key: "B", amount: 2 },
    ]);
    const resolve = () => input;
    for (const sql of [
      "SELECT SUM(*) AS s FROM Sales",
      "SELECT * + 1 AS x FROM Sales",
      "SELECT s.* || 'x' AS x FROM Sales s",
      "SELECT key FROM Sales WHERE * IS NULL",
      "SELECT key FROM Sales ORDER BY *",
      "SELECT COUNT(*, key) AS c FROM Sales",
    ])
      assert.throws(() => C.query(sql, resolve), /Use \* only in SELECT \* or COUNT\(\*\)\./, sql);
    assert.deepEqual(C.query("SELECT * FROM Sales", resolve).columns.map((c) => c.name), ["key", "amount"]);
    assert.equal(C.query("SELECT COUNT(*) AS c FROM Sales", resolve).rows[0].c, 2);
  });
})();

// Interface workflows
UnifyTests.group("ui");
(() => {
  const desktopOnly = new URLSearchParams(location.search).has("desktop");
  const D = window.UnifyData;
  const STORAGE = "unify-ui-prototype-v1";

  // In-memory stand-in for localStorage, one per simulated page load.
  function memoryStorage() {
    const items = new Map();
    return {
      get length() {
        return items.size;
      },
      key: (index) => [...items.keys()][index] ?? null,
      getItem: (key) => (items.has(key) ? items.get(key) : null),
      setItem: (key, value) => items.set(String(key), String(value)),
      removeItem: (key) => items.delete(key),
      clear: () => items.clear(),
    };
  }

  // Starting a workspace is a simulated page load: it stops any app instance
  // still on the page, then starts a fresh one with its own store.
  let current = null;
  function workspace(t, stored) {
    current?.stop();
    const errors = [];
    const onError = (event) =>
      errors.push(event.error || new Error(event.message));
    window.addEventListener("error", onError);
    const store = memoryStorage();
    if (stored) store.setItem(STORAGE, stored);
    const instance = window.UnifyApp.start({ storage: store });
    let running = true;
    const stop = () => {
      if (!running) return;
      running = false;
      instance.stop();
      if (current?.stop === stop) current = null;
    };
    current = { stop };
    const w = window,
      d = document;
    const get = (selector) => {
      const el = d.querySelector(selector);
      assert.ok(el, "Missing control: " + selector);
      return el;
    };
    const click = (selector) => get(selector).click();
    const field = (selector, value, type = "change") => {
      const el = get(selector);
      el.value = value;
      el.dispatchEvent(new w.Event(type, { bubbles: true }));
    };
    const check = (selector, value) => {
      const el = get(selector);
      el.checked = value;
      el.dispatchEvent(new w.Event("change", { bubbles: true }));
    };
    const rows = () =>
      d.querySelectorAll('table[aria-label="Preview data"] tbody tr').length;
    const saved = () => JSON.parse(store.getItem(STORAGE));
    t.after(() => {
      stop();
      window.removeEventListener("error", onError);
      assert.deepEqual(
        errors.map((error) => String(error?.stack || error)),
        [],
        "Unexpected interface errors",
      );
    });
    return {
      w,
      d,
      get,
      click,
      field,
      check,
      rows,
      saved,
      stored: () => store.getItem(STORAGE),
    };
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  async function finishPreview(ui) {
    const deadline = Date.now() + 5000;
    while (ui.d.querySelector(".progress-strip") && Date.now() < deadline)
      await wait(25);
    assert.equal(
      ui.d.querySelector(".progress-strip"),
      null,
      "Preview did not complete",
    );
  }

  test("suspended and stopped instances cannot clear a different instance's live feedback", t => {
    const tasks = new Set();
    const instance = window.UnifyApp.start({
      storage: memoryStorage(),
      schedule(fn) { tasks.add(fn); return fn; },
      cancel(fn) { tasks.delete(fn); },
    });
    t.after(() => instance.stop());
    document.querySelector('[data-action="validate-query"]').click();
    assert.equal(tasks.size, 1);
    const restore = instance.suspend();
    try {
      const other = document.getElementById("toast-root");
      other.textContent = "Lesson feedback";
      for (const fn of tasks) fn();
      assert.equal(other.textContent, "Lesson feedback");
    } finally {
      restore();
    }
    instance.stop();
    assert.equal(tasks.size, 0);
    const next = workspace(t);
    instance.stop();
    assert.ok(next.get(".workbench"));
  });

  test("the offline page preserves the public application and instance lifecycle", (t) => {
    for (const [api, methods] of [
      [window.UnifyApp, ["start", "boot"]],
      [window.UnifyDemo, ["learn", "exitLesson", "open", "close", "run"]],
      [window.UnifyVisualizer, ["render"]],
      [window.UnifyPipeline, ["parse", "serialize", "run"]],
    ]) for (const method of methods) assert.equal(typeof api[method], "function", method);
    const storage = memoryStorage();
    const instance = window.UnifyApp.start({ storage });
    t.after(() => instance.stop());
    assert.equal(instance.options.storage, storage);
    for (const method of ["save", "hasActiveJobs", "suspend", "loadLessonSample", "stop"])
      assert.equal(typeof instance[method], "function", method);
    const original = document.querySelector("#app");
    const restore = instance.suspend();
    try {
      assert.notEqual(document.querySelector("#app"), original);
    } finally {
      restore();
    }
    assert.equal(document.querySelector("#app"), original);
    assert.equal(instance.hasActiveJobs(), false);
  });

  test(
    "mockup runs from local files without a server or external assets",
    { timeout: 5000 },
    async (t) => {
      const page = new DOMParser().parseFromString(pageHtml, "text/html");
      assert.deepEqual([...page.querySelectorAll("link[href]")].map(el => el.getAttribute("href")),
        ["runtime/visualizer.css", "presentation/workbench.css"]);
      assert.equal(page.querySelectorAll("style").length, 0);
      assert.equal(
        page.querySelectorAll(
          "iframe[src], img[src], source[src], video[src], audio[src]",
        ).length,
        0,
      );
      assert.deepEqual(
        [...page.querySelectorAll("script[src]")].map((script) =>
          script.getAttribute("src"),
        ),
        ["js/bootstrap.js", "js/data.js", "js/html.js", "js/runtime.js",
          "js/browser.js", "js/application.js", "js/presentation.js", "js/tests.js"],
      );
      const ui = workspace(t);
      assert.equal(ui.rows(), 12);
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      ui.field('[name="minimum-units"]', "100");
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.equal(ui.rows(), 10);
    },
  );

  test("creating a pipeline retains the previous definition and reloads the new design", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.field("#new-pipeline-name", "Client reconciliation");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get("h1").textContent, /Client reconciliation/);
    assert.equal(ui.saved().name, "Client reconciliation");
    assert.equal(ui.saved().version, 1);
    assert.ok(
      ui
        .saved()
        .definitions.some(
          (d) => d.name === "Daily holdings enrichment" && d.content,
        ),
    );
    const reload = workspace(t, ui.stored());
    assert.match(reload.get("h1").textContent, /Client reconciliation/);
    reload.click('[data-action="save-version"]');
    reload.click('[data-action="confirm-save"]');
    assert.equal(
      reload.saved().definitions.find((d) => d.id === reload.saved().pipelineId)
        .version,
      2,
    );
    assert.equal(
      reload.saved().definitions.find((d) => d.id === "daily-holdings").version,
      3,
    );
  });

  test("workbench renders the sample result, typed schema, issues and record lineage", (t) => {
    const ui = workspace(t);
    assert.equal(ui.rows(), 12);
    assert.equal(ui.d.querySelectorAll(".stage-card").length, 6);
    ui.click('[data-action="result-tab"][data-tab="schema"]');
    assert.match(ui.get("#result-content").textContent, /marketValue.*DOUBLE/s);
    ui.click('[data-action="result-tab"][data-tab="issues"]');
    assert.match(
      ui.get("#result-content").textContent,
      /2 left records have no matching right record/,
    );
    ui.click('[data-action="result-tab"][data-tab="results"]');
    ui.click('tr[data-action="row-detail"]');
    assert.match(ui.get('[role="dialog"]').textContent, /Record lineage/);
    ui.w.document.dispatchEvent(
      new ui.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    assert.equal(
      ui.d.querySelectorAll('script[src^="http"],link[href^="http"],iframe')
        .length,
      0,
    );
  });

  async function loadPageStyles(page) {
    const links = document.querySelectorAll('link[rel="stylesheet"]');
    assert.ok(links.length, "Expected local page styles");
    await Promise.all([...links].map(link => new Promise((resolve, reject) => {
      const copy = link.cloneNode(true);
      copy.href = link.href;
      copy.onload = resolve;
      copy.onerror = () => reject(Error("Could not load " + copy.href));
      page.head.append(copy);
    })));
  }

    test("workbench actions fit the target viewports and clear the account header", async (t) => {
      const ui = workspace(t);
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;left:0;top:0;border:0;visibility:hidden";
      document.body.append(frame);
      t.after(() => frame.remove());
      const page = frame.contentDocument;
      await loadPageStyles(page);
      page.body.append(ui.get("#app").cloneNode(true));
      const rect = selector => page.querySelector(selector).getBoundingClientRect();
      const viewports = [[1600,1000],[1366,768],[1100,800]];
      if (!desktopOnly) viewports.push([390,844]);
      for (const [width,height] of viewports) {
        frame.width = width;
        frame.height = height;
        frame.getBoundingClientRect();
        assert.ok(rect(".global-actions").bottom <= rect("h1").top, "account overlaps heading at " + width);
        for (const selector of ['[data-action="save-version"]','.preview-strip [data-action="preview-stage"]','[data-action="inspect-issues"]', '#stage-picker']) {
          const box = rect(selector);
          assert.ok(box.left >= 0 && box.right <= width && box.width > 0, selector + " clipped at " + width + " · right " + box.right);
          assert.ok(box.bottom <= height, selector + " off screen at " + width);
        }
      }
    });

  if (!desktopOnly) test("small screens keep export named, setup steps visible and run outcomes in view", async (t) => {
    const ui = workspace(t);
    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;left:0;top:0;border:0;visibility:hidden";
    document.body.append(frame);
    t.after(() => frame.remove());
    const page = frame.contentDocument;
    await loadPageStyles(page);
    function checkPage(...selectors) {
      page.body.replaceChildren(ui.get("#app").cloneNode(true), ui.get("#overlay-root").cloneNode(true));
      for (const [width, height] of [[390,844], [683,384], [320,256]]) {
        frame.width = width;
        frame.height = height;
        frame.getBoundingClientRect();
        assert.ok(page.documentElement.scrollWidth <= width, "page overflow at " + width);
        for (const selector of selectors) {
          const el = page.querySelector(selector);
          const box = el.getBoundingClientRect();
          assert.ok(box.width > 0 && box.left >= 0 && box.right <= width + 1, selector + " clipped at " + width);
          assert.ok(el.scrollWidth <= el.clientWidth + 1, selector + " overflows at " + width);
        }
      }
    }
    checkPage('[data-action="export-csv"] span', ".preview-strip");
    ui.click('[data-action="navigate"][data-view="runs"]');
    checkPage(".stat-grid", ".run-history", '.run-history [data-label="Status"]', '.run-history [data-label="Destination"]');
    ui.click(".run-history tbody tr");
    checkPage(".modal", ".modal-body", ".modal-footer");
    key(ui, {key: "Escape"});
    newReader(ui, "JSON", "Files.SmallScreen");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    checkPage(".config-navigation", '[data-section="preview"]', ".config-main", '[data-config-setting="schemaId"]');
  });

  test("pipeline binding inspection can open and preview its actual synthetic data", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    ui.click('[data-action="source-toggle"][data-id="instruments"]');
    ui.click('[data-action="source-detail"][data-id="instruments"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Reference.Instruments.*Pinned v2/s,
    );
    ui.click('[role="dialog"] [data-action="use-source"]');
    ui.click('[data-action="confirm-replacement"]');
    assert.match(ui.get("#sql-editor").value, /FROM Instruments AS i/);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    assert.equal(ui.d.querySelector(".results-message.error"), null);
  });

  test("join configuration on the Join stage's tabs uses selected fields and relationship settings", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="join"]');
    assert.ok(ui.get(".workbench .inline-config"));
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    ui.field('[data-config-setting="joinType"]', "INNER");
    ui.field('[data-config-setting="cardinality"]', "many-to-many");
    ui.click('[data-action="config-section"][data-section="fields"]');
    assert.equal(
      ui.d.querySelectorAll('table[aria-label="Join key pairs"] tbody tr')
        .length,
      1,
    );
      assert.match(ui.get(".sample-help").textContent, /2 unmatched/);
      assert.match(ui.get(".sample-help").textContent, /10 output rows/);
      ui.field('.sample-help [data-config-setting="joinType"]', "LEFT");
      assert.match(ui.get(".sample-help").textContent, /12 output rows/);
      ui.field('.sample-help [data-config-setting="joinType"]', "INNER");
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".inline-config .config-error"), null);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.equal(
      ui.saved().stages.find((s) => s.id === "join").joinType,
      "INNER",
    );
  });

  test("the Source stage configures its input binding on tabs without leaving the workbench", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="load"]');
    assert.deepEqual(
      [...ui.d.querySelectorAll(".editor-tabs .tab")].map((tab) => tab.textContent),
      ["Input", "Binding settings", "Fields"],
    );
    assert.equal(ui.d.querySelector('.editor-card [data-action="config-binding"]'), null);
    assert.ok(ui.get(".inline-config #source-binding-select"));
    ui.click('[data-action="config-section"][data-section="settings"]');
    ui.field('[data-config-setting="alias"]', "hx");
    assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
    // Switching binding would discard the edit, so the picker is locked.
    ui.click('[data-action="config-section"][data-section="input"]');
    assert.ok(ui.get("#source-binding-select").disabled);
    ui.click('[data-action="config-save"]');
    assert.ok(ui.get(".workbench .inline-config"));
    assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
    assert.equal(ui.get("#source-binding-select").disabled, false);
    assert.match(ui.get("#explorer-items").textContent, /SQL alias hx/);
  });

  test("stage tabs hold edits until applied, revert them, and apply them before another stage is selected", async (t) => {
    const ui = workspace(t);
    const operation =
      '[data-config-list="rules"][data-index="0"][data-key="operation"]';
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    assert.equal(ui.d.querySelector('[data-action="config-stage"]'), null);
    // Name and alias are edited only in Stage settings.
    assert.equal(ui.d.querySelector('.inline-config [data-config-field="name"]'), null);
    ui.click('[data-action="config-section"][data-section="fields"]');
    const original = ui.get(operation).value;
    assert.notEqual(original, "upper");
    assert.ok(ui.get('.inline-apply [data-action="config-save"]').disabled);
    ui.field(operation, "upper");
      assert.ok(ui.get('[data-sample-row="0"]').textContent.endsWith("→ " + D.holdings[0].portfolio.toUpperCase()));
    assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
    ui.click('[data-action="config-revert"]');
    assert.equal(ui.get(operation).value, original);
    assert.ok(ui.get('.inline-apply [data-action="config-save"]').disabled);
    ui.field(operation, "upper");
    ui.click('[data-action="select-stage"][data-id="validate"]');
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    assert.equal(ui.get(operation).value, "upper");
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(
      ui.get('table[aria-label="Preview data"]').textContent,
      new RegExp(D.holdings[0].portfolio.toUpperCase()),
    );
  });

  test("Ctrl+Enter applies unapplied stage edits before previewing, and an Operator sees the tabs read-only", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field(
      '[data-config-list="rules"][data-index="0"][data-key="operation"]',
      "upper",
    );
    ui.w.document.dispatchEvent(
      new ui.w.KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    await finishPreview(ui);
    assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
    assert.match(
      ui.get('table[aria-label="Preview data"]').textContent,
      new RegExp(D.holdings[0].portfolio.toUpperCase()),
    );
    ui.field("#role-select", "Operator");
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    const fields = [
      ...ui.d.querySelectorAll(
        ".inline-config input, .inline-config select, .inline-config textarea",
      ),
    ];
    assert.ok(fields.length > 0);
    assert.ok(fields.every((field) => field.disabled));
    assert.ok(ui.get('.inline-apply [data-action="config-save"]').disabled);
  });

  test("unbounded stage editing supports add, rename, reorder, remove and cancellation", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="add-stage"]');
    ui.click('[data-action="choose-stage-type"][data-kind="Transform"]');
    assert.equal(ui.d.querySelectorAll(".stage-card").length, 7);
    ui.field("#panel-stage-name", "Reconcile positions");
    assert.match(
      ui.get(".stage-card.active").textContent,
      /Reconcile positions/,
    );
    ui.click('[data-action="move-stage-up"]');
    ui.click('[data-action="confirm-move-stage"]');
    ui.click('[data-action="remove-stage"]');
    ui.click('[data-action="confirm-remove-stage"]');
    assert.equal(ui.d.querySelectorAll(".stage-card").length, 6);
    ui.click('[data-action="run-pipeline"]');
    assert.ok(ui.get("#engine-select").disabled);
    ui.click('[data-action="cancel-run"]');
    ui.click('[data-action="navigate"][data-view="runs"]');
    assert.match(ui.get(".list-table tbody tr").textContent, /Cancelled/);
  });

  test("pipeline preview binds parameters and records the selected engine", async (t) => {
    const ui = workspace(t);
    ui.field("#engine-select", "SQLite");
    ui.field('[name="minimum-units"]', "100");
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    ui.click('[data-action="navigate"][data-view="runs"]');
    const latest = ui.get(".list-table tbody tr");
    assert.match(latest.textContent, /Completed.*SQLite.*10/s);
    latest.click();
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /No SQL engine, catalogue database, or destination is connected/,
    );
  });

  test("saving creates a local version and retains the prior saved design across reloads", (t) => {
    const ui = workspace(t);
    const query = "SELECT h.portfolio, h.units FROM Holdings AS h;";
    ui.field("#sql-editor", query, "input");
    ui.click('[data-action="save-version"]');
    ui.field("#save-name", "Reviewed sample pipeline");
    ui.click('[data-action="confirm-save"]');
    assert.equal(ui.saved().version, 4);
    assert.equal(ui.saved().sql, query);
    assert.equal(ui.saved().snapshots[0].version, 3);
    assert.equal(ui.saved().snapshots[0].sql, D.sql);
    const reloaded = workspace(t, ui.stored());
    assert.match(reloaded.get("h1").textContent, /Reviewed sample pipeline/);
    assert.equal(reloaded.get("#sql-editor").value, query);
    reloaded.field("#sql-editor", "SELECT * FROM MissingData;", "input");
    reloaded.field("#engine-select", "SQLite");
    assert.equal(
      reloaded.saved().sql,
      query,
      "engine selection must not silently save a draft",
    );
  });

  test("structured reusable schemas validate columns and retain revisions on reload", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="new-definition"]');
    ui.field("#definition-name", "Client <schema>");
    ui.field('[data-config-field="input"]', "Holdings");
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="name"][data-index="1"]', "portfolio");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /Duplicate/);
    ui.field('[data-config-column="name"][data-index="1"]', "isin");
    ui.click('[data-action="config-save"]');
    ui.field("#library-search", "Client", "input");
    assert.equal(ui.d.querySelectorAll(".definition-card").length, 1);
    ui.click(".definition-card");
    ui.click('[data-action="revise-definition"]');
    ui.field("#definition-name", "Client <schema>");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="maxLength"][data-index="0"]', "100");
    ui.click('[data-action="config-save"]');
    const definition = ui
      .saved()
      .definitions.find((d) => d.name === "Client <schema>");
    assert.equal(definition.version, 2);
    assert.equal(definition.schema[0].maxLength, "100");
    assert.equal(ui.d.querySelector("schema"), null);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="catalog"]');
    reload.field("#library-search", "Client", "input");
    assert.match(reload.get(".definition-card").textContent, /v2/);
  });

  test("connections persist without registering providers or binding pipeline data", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="sources"]');
    ui.click('[data-action="new-source"]');
    ui.field("#new-source-name", "ClientReference");
    ui.field("#new-source-format", "JDBC");
    ui.field("#new-source-location", "jdbc:sqlite:reference.db");
    ui.click('[data-action="confirm-source"]');
    assert.equal(ui.d.querySelectorAll(".source-card").length, 4);
    assert.equal(ui.saved().providers.length, D.providers.length);
    assert.equal(ui.saved().bindings.length, 3);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="sources"]');
    assert.match(reload.get("#source-grid").textContent, /ClientReference/);
  });

  test("older saved source metadata migrates to connections while retaining the pipeline", (t) => {
    const legacy = {
      name: "Earlier review",
      version: 4,
      sql: D.sql,
      sourceDefinitions: [
        {
          id: "legacy-source",
          name: "LegacyReference",
          display: "Legacy reference",
          format: "JSON",
          location: "/sample-data/legacy.json",
          description: "Earlier local definition.",
        },
      ],
    };
    const ui = workspace(t, JSON.stringify(legacy));
    assert.match(ui.get("h1").textContent, /Earlier review/);
    assert.equal(ui.rows(), 12);
    ui.click('[data-action="navigate"][data-view="sources"]');
    assert.match(ui.get("#source-grid").textContent, /Legacy reference/);
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.doesNotMatch(
      ui.get("#provider-directory").textContent,
      /Legacy reference/,
    );
  });

  test("query errors have a recoverable result and an inspectable failure record", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="guide"]');
    ui.click('[data-action="invalid-example"]');
    await finishPreview(ui);
    assert.match(ui.get("#result-content").textContent, /Unknown dataset/);
    assert.equal(ui.saved().runs[0].status, "Failed");
    ui.click('[data-action="reset-query"]');
    ui.click('[data-action="confirm-replacement"]');
    assert.equal(ui.get("#sql-editor").value, D.sql);
    ui.w.document.dispatchEvent(
      new ui.w.KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    ui.field("#command-search", "Exposure", "input");
    assert.match(ui.get("#command-results").textContent, /Portfolio exposure/);
    assert.equal(ui.d.activeElement.id, "command-search");
  });

  test("output configuration prepares actual JSON and retains the selected filename", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field('[data-config-setting="format"]', "JSON");
    ui.field('[data-config-setting="name"]', "reviewed-exposure.json");
    // Review output applies the Output stage's tabs, then shows the prepared file.
    ui.click('[data-action="review-output"]');
    const rows = JSON.parse(ui.get(".config-serialized").textContent);
    assert.equal(rows.length, 12);
    assert.equal(typeof rows[0].marketValue, "number");
    assert.equal(ui.d.querySelector('[data-action="simulate-publish"]'), null);
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.equal(ui.saved().output.name, "reviewed-exposure.json");
  });

  test("catalogue discovery exposes contracts while pipeline data exposes bindings and earlier results", async (t) => {
    const ui = workspace(t);
    assert.match(ui.get("#explorer-items").textContent, /Reference/);
    assert.doesNotMatch(
      ui.get("#explorer-items").textContent,
      /Holdings.csv|Saved definitions|sample rows/,
    );
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.match(ui.get("h1").textContent, /Catalogue/);
    assert.match(
      ui.get("#provider-directory").textContent,
      /Views.PortfolioExposure/,
    );
    assert.doesNotMatch(
      ui.get("#provider-directory").textContent,
      /Holdings input schema|Exposure output mapping/,
    );
    ui.click('[data-action="provider-detail"][data-id="holdings-reader"]');
    ui.click('[data-action="provider-section"][data-section="Parameters"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /file.*STRING.*Yes.*holdings.csv/s,
    );
    ui.click('[data-action="provider-section"][data-section="Dependencies"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Holdings input schema.*pinned v1/s,
    );
    ui.click('[data-action="close-modal"]');
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    assert.match(ui.get("#explorer-items").textContent, /NormalizedHoldings/);
    assert.doesNotMatch(
      ui.get("#explorer-items").textContent,
      /ValidatedExposure/,
    );
    ui.field(
      "#sql-editor",
      "SELECT * FROM ValidatedExposure WHERE units >= ?;",
      "input",
    );
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(ui.get("#result-content").textContent, /declared scope/);
  });

  test("the compact data browser searches and switches scope without duplicate element IDs", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="catalog-mobile"]');
    const ids = [...ui.d.querySelectorAll("[id]")].map((el) => el.id);
    assert.equal(new Set(ids).size, ids.length);
    ui.field("#dialog-source-search", "Instruments", "input");
    assert.match(ui.get("#dialog-explorer-items").textContent, /Instruments/);
    assert.doesNotMatch(
      ui.get("#dialog-explorer-items").textContent,
      /Holdings/,
    );
    ui.field("#dialog-source-search", "", "input");
    ui.click(
      '[role="dialog"] [data-action="explorer-tab"][data-tab="pipeline"]',
    );
    assert.match(
      ui.get("#dialog-explorer-items").textContent,
      /NormalizedHoldings/,
    );
    ui.click(
      '[role="dialog"] [data-action="source-toggle"][data-id="instruments"]',
    );
    ui.click(
      '[role="dialog"] [data-action="source-detail"][data-id="instruments"]',
    );
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Reference.Instruments/,
    );
  });

  test("binding a known provider pins its contract and permits a separate preview", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="provider-detail"][data-id="instruments-reader"]');
    ui.click('[data-action="bind-provider"]');
    // Readers carry no connection (FR034); the binding chooses one.
    ui.field("#config-connection", "reference-files");
    ui.field("#binding-name", "Instruments");
    ui.click('[data-action="confirm-binding"]');
    assert.match(ui.get(".config-error").textContent, /unique/);
    ui.field("#binding-name", "ClientInstruments");
    ui.click('[data-action="confirm-binding"]');
    assert.match(
      ui.get("#explorer-items").textContent,
      /ClientInstruments.*Reference.Instruments · pinned v2/s,
    );
    const newest = ui.d.querySelectorAll('[data-action="use-source"]');
    newest[newest.length - 1].click();
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    const binding = ui
      .saved()
      .bindings.find((b) => b.name === "ClientInstruments");
    assert.equal(binding.providerVersion, 2);
    assert.equal(binding.parameters.file, "instruments.json");
    assert.equal(binding.connectionId, "reference-files");
    assert.equal(Object.hasOwn(binding, "rows"), false);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="preview-stage"]');
    await finishPreview(reload);
    assert.equal(reload.rows(), 10);
  });

  test("runtime-shaped readers require values and report missing source samples", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="provider-detail"][data-id="csv-reader"]');
    ui.click('[data-action="provider-section"][data-section="Columns"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Columns are not known/,
    );
    ui.click('[data-action="bind-provider"]');
    ui.click('[data-action="confirm-binding"]');
    assert.match(ui.get(".config-error").textContent, /file is required/);
    ui.field("#binding-param-0", "clients.csv");
    ui.click('[data-action="confirm-binding"]');
    const inputs = ui.d.querySelectorAll('[data-action="use-source"]');
    inputs[inputs.length - 1].click();
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(
      ui.get("#result-content").textContent,
      /Configure this provider.*source sample/,
    );
  });

  test("new bindings become selectable inputs on the Join stage's tabs", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="provider-detail"][data-id="instruments-reader"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "AlternateInstruments");
    ui.click('[data-action="confirm-binding"]');
    ui.click('[data-action="select-stage"][data-id="join"]');
    ui.field('[data-config-setting="rightInput"]', "AlternateInstruments");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 12);
    assert.match(
      ui.get(".results-message").textContent,
      /2 input records did not match/,
    );
  });

  test("earlier join results expose their schema and preview enriched records", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    ui.click('[data-action="inspect-stage-result"][data-id="join"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /instrument.*Nullable/s,
    );
    ui.click('[data-action="query-stage-result"]');
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 12);
    assert.equal(
      ui.d.querySelectorAll('table[aria-label="Preview data"] thead th').length,
      9,
    );
    assert.match(
      ui.get('table[aria-label="Preview data"]').textContent,
      /Aster Technologies/,
    );
  });

  test("writer catalogue entries configure prepared output without becoming query inputs", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="provider-detail"][data-id="csv-output"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Portable SELECT queries cannot perform publication/,
    );
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-param-0", "provider-output.csv");
    ui.click('[data-action="config-save"]');
    // The Output stage's Destination and format tab shows the configured name.
    assert.equal(ui.get(".inline-config #binding-param-0").value, "provider-output.csv");
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.equal(ui.saved().bindings.length, 3);
    assert.equal(ui.saved().output.providerRef.id, "csv-output");
    assert.equal(ui.saved().output.name, "provider-output.csv");
  });

  test("unavailable providers remain inspectable and cannot be bound", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="provider-detail"][data-id="warehouse-reader"]');
    assert.equal(ui.get('[data-action="bind-provider"]').disabled, true);
    assert.match(ui.get('[role="dialog"]').textContent, /Not configured/);
  });

  test("CSV registration maps selected records and persists a reusable configuration", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    assert.match(ui.get("h1").textContent, /Configure CSV provider/);
    ui.click('[data-action="csv-example"]');
    ui.field("#csv-provider-name", "Client.Reference");
    ui.field("#csv-file-name", "client.csv");
    ui.click('[data-action="csv-read"]');
    ui.field("#csv-last-record", "3");
    ui.click('[data-action="csv-map"]');
    ui.field(
      '[data-csv-map="outputName"][data-index="0"]',
      "portfolio",
      "input",
    );
    ui.check('[data-csv-map="trim"][data-index="0"]', true);
    ui.field('[data-csv-map="type"][data-index="2"]', "INT32");
    ui.field('[data-csv-map="type"][data-index="3"]', "DOUBLE");
    ui.check('[data-csv-map="include"][data-index="5"]', false);
    ui.click('[data-action="csv-move"][data-index="2"][data-direction="-1"]');
    ui.click('[data-action="csv-preview"]');
    assert.match(
      ui.get('table[aria-label="Mapped CSV preview"]').textContent,
      /Growth Fund.*1250.*187.42/s,
    );
    assert.equal(
      ui.d.querySelectorAll('table[aria-label="Mapped CSV preview"] tbody tr')
        .length,
      2,
    );
    ui.click('[data-action="csv-save"]');
    assert.match(ui.get("#provider-directory").textContent, /Client.Reference/);
    const registered = ui
      .saved()
      .providers.find((p) => p.name === "Client.Reference");
    assert.equal(registered.columns.length, 5);
    assert.deepEqual(
      registered.columns.map((c) => c.name),
      ["portfolio", "Quantity", "ISIN", "Price", "Currency"],
    );
    assert.equal(registered.columns[1].type, "INT32");
    assert.equal(registered.csvMapping.options.lastRecord, "3");
    assert.equal(registered.parameters[0].defaultValue, "client.csv");
    assert.equal(Object.hasOwn(registered.csvMapping, "text"), false);
    assert.equal(ui.saved().connections.length, 3);
    assert.equal(ui.saved().bindings.length, 3);
    assert.equal(ui.saved().runs.length, D.seedRuns.length);
    const reload = workspace(t, ui.stored());
    reload.click(
      '[data-action="provider-detail"][data-id="' + registered.id + '"]',
    );
    reload.click('[data-action="provider-section"][data-section="Columns"]');
    assert.match(
      reload.get('[role="dialog"]').textContent,
      /portfolio.*Quantity.*INT32/s,
    );
    reload.click('[data-action="bind-provider"]');
    reload.click('[data-action="confirm-binding"]');
    const queries = reload.d.querySelectorAll('[data-action="use-source"]');
    queries[queries.length - 1].click();
    reload.click('[data-action="confirm-replacement"]');
    reload.click('[data-action="preview-stage"]');
    await finishPreview(reload);
    assert.equal(reload.rows(), 2);
    assert.match(
      reload.get('table[aria-label="Preview data"]').textContent,
      /Growth Fund/,
    );
  });

  test("CSV mapping errors identify the record and column and block saving until corrected", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    ui.field("#csv-provider-name", "Files.Checked");
    ui.field("#csv-file-name", "invalid.csv");
    ui.field("#csv-source-text", "Code,Quantity\n00123,bad\n00456,7", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.field('[data-csv-map="type"][data-index="1"]', "INT32");
    ui.click('[data-action="csv-preview"]');
    assert.match(
      ui.get('[aria-label="CSV mapping errors"]').textContent,
      /Source record 2, Quantity: Expected a whole number/,
    );
    assert.equal(ui.get('[data-action="csv-save"]').disabled, true);
    ui.field('[data-csv-map="type"][data-index="1"]', "STRING");
    ui.click('[data-action="csv-preview"]');
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false);
    assert.match(
      ui.get('table[aria-label="Mapped CSV preview"]').textContent,
      /00123.*bad/s,
    );
  });

  test("CSV record selection supports headerless positional mapping and explicit preamble exclusion", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    ui.field("#csv-file-name", "no-header.csv");
    ui.field(
      "#csv-source-text",
      "Report export\n00123,5\n00456,8\nEnd of report",
      "input",
    );
    ui.click('[data-action="csv-read"]');
    ui.check("#csv-has-header", false);
    ui.field("#csv-first-record", "2");
    ui.field("#csv-last-record", "3");
    ui.click('[data-action="csv-map"]');
    assert.equal(ui.get("#csv-match-by").value, "position");
    ui.field(
      '[data-csv-map="outputName"][data-index="0"]',
      "identifier",
      "input",
    );
    ui.field('[data-csv-map="type"][data-index="1"]', "INT32");
    ui.click('[data-action="csv-preview"]');
    const output = ui.get('table[aria-label="Mapped CSV preview"]').textContent;
    assert.match(output, /00123.*5.*00456.*8/s);
    assert.doesNotMatch(output, /Report export|End of report/);
  });

  test("CSV mapping handles a real browser File and renders sample values as text", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    const file = new ui.w.File(
      ['Name,Note\nCafé,"<img src=x onerror=alert(1)>"\n'],
      "uploaded.csv",
      { type: "text/csv" },
    );
    const input = ui.get("#csv-file");
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new ui.w.Event("change", { bubbles: true }));
    const deadline = Date.now() + 3000;
    while (
      ui.get("#csv-file-name").value !== "uploaded.csv" &&
      Date.now() < deadline
    )
      await wait(15);
    assert.equal(ui.get("#csv-file-name").value, "uploaded.csv");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-preview"]');
    assert.match(
      ui.get('table[aria-label="Mapped CSV preview"]').textContent,
      /Café.*<img src=x/s,
    );
    assert.equal(ui.d.querySelector('img[src="x"]'), null);
    ui.click('[data-action="csv-step"][data-step="1"]');
    assert.match(ui.get("#csv-source-text").value, /Café/);
  });

  test("saved CSV configurations reopen in the full page and retain column mappings", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    ui.click('[data-action="csv-example"]');
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.field(
      '[data-csv-map="outputName"][data-index="0"]',
      "accountName",
      "input",
    );
    ui.click('[data-action="csv-preview"]');
    ui.click('[data-action="csv-save"]');
    const provider = ui.saved().providers.find((p) => p.csvMapping);
    ui.click('[data-action="configure-csv"][data-id="' + provider.id + '"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    assert.equal(
      ui.get('[data-csv-map="outputName"][data-index="0"]').value,
      "accountName",
    );
  });

  test("changing file encoding rereads the selected CSV file", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    const bytes = new Uint8Array([78, 97, 109, 101, 10, 67, 97, 102, 233, 10]);
    const input = ui.get("#csv-file");
    Object.defineProperty(input, "files", {
      value: [new ui.w.File([bytes], "legacy.csv")],
    });
    input.dispatchEvent(new ui.w.Event("change", { bubbles: true }));
    let deadline = Date.now() + 3000;
    while (
      ui.get("#csv-file-name").value !== "legacy.csv" &&
      Date.now() < deadline
    )
      await wait(15);
    ui.field("#csv-encoding", "windows-1252");
    deadline = Date.now() + 3000;
    while (
      !ui.get("#csv-source-text").value.includes("Café") &&
      Date.now() < deadline
    )
      await wait(15);
    assert.match(ui.get("#csv-source-text").value, /Café/);
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-preview"]');
    assert.match(
      ui.get('table[aria-label="Mapped CSV preview"]').textContent,
      /Café/,
    );
  });

  test("replacing a CSV sample reports missing mapped columns instead of choosing another field", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    ui.click('[data-action="csv-example"]');
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-step"][data-step="1"]');
    ui.field(
      "#csv-source-text",
      "Different,ISIN,Quantity,Price,Currency,Comment\nFund,ABC,1,2,USD,Note",
      "input",
    );
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    assert.match(
      ui.get('[data-csv-map="sourceIndex"][data-index="0"]').textContent,
      /Missing: Account/,
    );
    ui.click('[data-action="csv-preview"]');
    assert.match(
      ui.get('[role="alert"]').textContent,
      /Missing source column “Account”/,
    );
    assert.equal(ui.get('[data-action="csv-save"]').disabled, true);
    ui.field('[data-csv-map="sourceIndex"][data-index="0"]', "0");
    ui.click('[data-action="csv-preview"]');
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false);
  });

  test("configured SQL can be saved as a reusable view and queried after reload", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="definition"][data-id="exposure-query"]');
    ui.click('[data-action="publish-view"]');
    ui.field("#definition-name", "Views.ReviewedExposure");
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(ui.get(".config-table-note").textContent, /12 sampled/);
    ui.click('[data-action="config-save"]');
    const view = ui
      .saved()
      .providers.find((p) => p.name === "Views.ReviewedExposure");
    assert.equal(view.columns.length, 7);
    ui.click('[data-action="provider-detail"][data-id="' + view.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "ReviewedExposure");
    ui.field("#binding-param-0", "100");
    ui.click('[data-action="confirm-binding"]');
    const queries = ui.d.querySelectorAll('[data-action="use-source"]');
    queries[queries.length - 1].click();
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="preview-stage"]');
    await finishPreview(reload);
    assert.equal(reload.rows(), 10);
  });

  function newReader(ui, format, name) {
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="config-new-provider"]');
    ui.field('[data-config-field="format"]', format);
    ui.field("#provider-name", name);
  }
  function createJdbcConnection(ui) {
    ui.click('[data-action="config-new-connection"]');
    ui.field("#new-source-name", "Local JDBC");
    ui.field("#new-source-location", "jdbc:sqlite:sample.db");
    ui.click('[data-action="confirm-source"]');
  }
  // Readers carry no connection (FR034): a JDBC connection for a later
  // binding is created on the Connections page before the reader.
  function addJdbcConnection(ui) {
    ui.click('[data-action="navigate"][data-view="sources"]');
    ui.click('[data-action="new-source"]');
    ui.field("#new-source-format", "JDBC");
    ui.field("#new-source-name", "Local JDBC");
    ui.field("#new-source-location", "jdbc:sqlite:sample.db");
    ui.click('[data-action="confirm-source"]');
  }

  test("changing the source cannot silently reuse the original normalization fixture", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="load"]');
    ui.field("#source-binding-select", "instruments");
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(
      ui.get("#result-content").textContent,
      /portfolio.*not present/,
    );
    assert.equal(ui.d.querySelector('table[aria-label="Preview data"]'), null);
  });
  test("JSON mapping and queries use supplied records and enforce the 100-record source limit", async (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.CountedRows");
    ui.field('[data-config-field="fileName"]', "counted.json");
    ui.field(
      "#config-source-text",
      JSON.stringify(
        Array.from({ length: 150 }, (_, i) => ({
          account: "A" + i,
          quantity: i + 1,
        })),
      ),
      "input",
    );
    ui.click('[data-action="config-analyze"]');
    ui.field('[data-config-column="name"][data-index="1"]', "units");
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(ui.get(".config-table-note").textContent, /100 sampled/);
    assert.match(ui.get(".config-main").textContent, /100 of 150/);
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Files.CountedRows");
    assert.equal(provider.sourceConfiguration.mapping[1].name, "units");
    assert.equal(JSON.stringify(ui.saved()).includes('"quantity":150'), false);
    ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "CountedRows");
    ui.click('[data-action="confirm-binding"]');
    const inputs = ui.d.querySelectorAll('[data-action="use-source"]');
    inputs[inputs.length - 1].click();
    ui.click('[data-action="confirm-replacement"]');
    ui.field(
      "#sql-editor",
      "SELECT account, units * 2 AS doubled FROM CountedRows WHERE units > 98 ORDER BY units",
      "input",
    );
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 2);
    assert.match(ui.get('table[aria-label="Preview data"]').textContent, /198/);
    assert.match(ui.get(".results-message").textContent, /capped/);
  });
  test("XML settings, row selection and field conversion save and reopen in a full page", (t) => {
    const ui = workspace(t);
    newReader(ui, "XML", "Files.XmlPositions");
    ui.click('[data-action="config-example"]');
    ui.field('[data-config-setting="firstRecord"]', "2");
    ui.click('[data-action="config-analyze"]');
    ui.field('[data-config-column="type"][data-index="2"]', "INT32");
    ui.field('[data-config-column="name"][data-index="2"]', "quantity");
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(ui.get(".config-table-note").textContent, /1 sampled/);
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Files.XmlPositions");
    assert.equal(provider.columns[2].type, "INT32");
    ui.click('[data-action="config-provider"][data-id="' + provider.id + '"]');
    assert.equal(ui.get('[data-config-setting="firstRecord"]').value, "2");
    ui.click('[data-action="config-section"][data-section="fields"]');
    assert.equal(
      ui.get('[data-config-column="name"][data-index="2"]').value,
      "quantity",
    );
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
  });
  test("JDBC source configuration checks query parameters and retains recorded sample context", (t) => {
    const ui = workspace(t);
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Warehouse.RecordedPositions");
    ui.field('[data-config-setting="readMode"]', "query");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    assert.match(ui.get(".config-error").textContent, /parameter/);
    ui.click('[data-action="config-add-param"]');
    ui.field('[data-config-list="parameters"][data-key="type"]', "INT32");
    ui.field('[data-config-list="parameters"][data-key="value"]', "0");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Warehouse.RecordedPositions");
    assert.ok(provider);
    assert.equal(
      provider.sourceConfiguration.settings.parameters[0].type,
      "INT32",
    );
    assert.equal(
      Object.hasOwn(
        provider.sourceConfiguration.settings.parameters[0],
        "value",
      ),
      false,
    );
    ui.click('[data-action="config-provider"][data-id="' + provider.id + '"]');
    assert.equal(
      ui.get('[data-config-list="parameters"][data-key="value"]').value,
      "0",
    );
    assert.match(
      ui.get(".config-main").textContent,
      /does not run this query or test a database connection/,
    );
  });
  test("HTTP configuration validates the recorded response before mapping its selected member", (t) => {
    const ui = workspace(t);
    newReader(ui, "HTTP JSON", "Market.RecordedRates");
    ui.click('[data-action="config-example"]');
    ui.field('[data-config-setting="status"]', "503");
    ui.click('[data-action="config-analyze"]');
    assert.match(ui.get(".config-error").textContent, /503/);
    ui.field('[data-config-setting="status"]', "200");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(ui.get(".config-table-note").textContent, /6 sampled/);
    assert.match(ui.get(".config-main").textContent, /GET https:/);
    ui.click('[data-action="config-save"]');
    assert.ok(
      ui.saved().providers.find((p) => p.name === "Market.RecordedRates"),
    );
  });
  test("saved field mappings can be applied to output and serialize the renamed values", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="new-definition"]');
    ui.field('[data-config-field="definitionKind"]', "mapping");
    ui.field("#definition-name", "Account output");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="name"][data-index="0"]', "account");
    ui.click('[data-action="config-save"]');
    const mapping = ui
      .saved()
      .definitions.find((d) => d.name === "Account output");
    assert.ok(mapping.mapping);
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field('[data-config-field="input"]', "Holdings");
    ui.field('[data-config-setting="format"]', "JSON");
    ui.field('[data-config-setting="mappingId"]', mapping.id);
    ui.click('[data-action="review-output"]');
    const rows = JSON.parse(ui.get(".config-serialized").textContent);
    assert.equal(rows[0].account, D.holdings[0].portfolio);
    assert.equal(Object.hasOwn(rows[0], "portfolio"), false);
  });
  test("transformation rules can be configured, saved, loaded into a stage and previewed", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="new-definition"]');
    ui.field('[data-config-field="definitionKind"]', "transform");
    ui.field("#definition-name", "Uppercase portfolios");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.click('[data-action="config-add-rule"]');
    ui.field('[data-config-list="rules"][data-key="operation"]', "upper");
    ui.click('[data-action="config-save"]');
    const definition = ui
      .saved()
      .definitions.find((d) => d.name === "Uppercase portfolios");
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.field('[data-config-setting="reuseDefinitionId"]', definition.id);
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 12);
    assert.match(
      ui.get('table[aria-label="Preview data"]').textContent,
      new RegExp(D.holdings[0].portfolio.toUpperCase()),
    );
  });
  test("validation rules report actual invalid records and enforce the saved rejection budget", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="policy"]', "skip");
    ui.field('[data-config-setting="maxRejected"]', "20");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="select-stage"][data-id="validate"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.click('[data-action="config-add-rule"]');
    ui.field(
      '[data-config-list="rules"][data-index="4"][data-key="field"]',
      "units",
    );
    ui.field(
      '[data-config-list="rules"][data-index="4"][data-key="operation"]',
      "min",
    );
    ui.field(
      '[data-config-list="rules"][data-index="4"][data-key="value"]',
      "1000",
    );
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".inline-config .config-error"), null);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.ok(ui.rows() < 12);
    assert.ok(ui.rows() > 0);
    ui.click('[data-action="result-tab"][data-tab="issues"]');
    assert.match(ui.get("#result-content").textContent, /below 1000/);
  });
  test("JDBC output offers APPEND only and checks actual destination columns", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field('[data-config-setting="format"]', "JDBC");
    // The new connection returns to the Output stage's tab on the workbench.
    createJdbcConnection(ui);
    assert.ok(ui.get(".workbench .inline-config"));
    const modes = [...ui.get('[data-config-setting="mode"]').options].map(
      (o) => o.value,
    );
    assert.deepEqual(modes, ["APPEND"]);
    // Apply runs the output checks; a failure keeps the edits.
    ui.click('[data-action="config-save"]');
    assert.match(
      ui.get(".config-error").textContent,
      /destination table columns/,
    );
    ui.click('[data-action="config-destination-from-input"]');
    ui.click(
      '[data-action="config-add-field"][data-list="destinationColumns"]',
    );
    ui.field(
      '[data-config-column="name"][data-destination="true"][data-index="7"]',
      "requiredColumn",
    );
    ui.check(
      '[data-config-column="nullable"][data-destination="true"][data-index="7"]',
      false,
    );
    ui.click('[data-action="config-save"]');
    assert.match(
      ui.get(".config-error").textContent,
      /Required destination column/,
    );
    ui.check(
      '[data-config-column="hasDefault"][data-destination="true"][data-index="7"]',
      true,
    );
    ui.click('[data-action="review-output"]');
    assert.match(
      ui.get(".config-serialized").textContent,
      /INSERT INTO.*positions/s,
    );
    assert.match(
      ui.get(".config-serialized").textContent,
      /No database writes/,
    );
  });

  test("new pipelines expose source wiring and can start with source and output only", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    ui.field('[data-config-field="startTemplate"]', "empty");
    ui.field("#new-pipeline-name", "Instrument delivery");
    ui.field('[data-config-pipeline="bindingId"]', "instruments");
    ui.click('[data-action="config-preview"]');
    assert.match(ui.get(".config-table-note").textContent, /10 sampled/);
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelectorAll(".stage-card").length, 2);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    assert.equal(ui.saved().name, "Instrument delivery");
  });
  test("SQL configuration enforces declared inputs and typed parameters before the stage is applied", async (t) => {
    const ui = workspace(t);
    ui.field(
      "#sql-editor",
      "SELECT i.name FROM Instruments i WHERE i.isin = ?",
      "input",
    );
    ui.click('[data-action="editor-mode"][data-mode="parameters"]');
    ui.field(
      '[data-config-list="parameters"][data-key="name"]',
      "instrumentId",
    );
    ui.field('[data-config-list="parameters"][data-key="type"]', "STRING");
    ui.field(
      '[data-config-list="parameters"][data-key="value"]',
      "US0001000001",
    );
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".inline-config .config-error"), null);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 1);
    assert.match(
      ui.get('table[aria-label="Preview data"]').textContent,
      /Aster Technologies/,
    );
    savePipeline(ui);
    const typedReload = workspace(t, ui.stored());
    assert.equal(typedReload.rows(), 1);
    assert.match(
      typedReload.get('table[aria-label="Preview data"]').textContent,
      /Aster Technologies/,
    );
    ui.click('[data-action="editor-mode"][data-mode="inputs"]');
    ui.check('[data-config-query-input="Instruments"]', false);
    ui.click('[data-action="config-save"]');
    assert.match(
      ui.get(".config-error").textContent,
      /Declare query input Instruments/,
    );
    // The refused Apply keeps the edit.
    assert.equal(ui.get('[data-config-query-input="Instruments"]').checked, false);
  });
  test("schemas can be authored independently of available source samples", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="new-definition"]');
    ui.field("#definition-name", "Client contract");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.click('[data-action="config-add-field"]');
    ui.field('[data-config-column="name"]', "clientId");
    ui.check('[data-config-column="nullable"]', false);
    ui.click('[data-action="config-save"]');
    const schema = ui
      .saved()
      .definitions.find((d) => d.name === "Client contract");
    assert.equal(schema.schema[0].name, "clientId");
    assert.equal(schema.schema[0].nullable, false);
  });

  function savePipeline(ui) {
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
  }
  function inspectBinding(ui, binding) {
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    const detail =
      '[data-action="source-detail"][data-id="' + binding.id + '"]';
    if (!ui.d.querySelector(detail))
      ui.click('[data-action="source-toggle"][data-id="' + binding.id + '"]');
    ui.click(detail);
  }

  for (const format of ["CSV", "JSON", "XML", "JDBC", "HTTP JSON"])
    test(
      "reloading a " +
        format +
        " sample restores its existing captured binding without changing configuration",
      async (t) => {
        const ui = workspace(t),
          name = "Files.Reload" + format.replace(/\W/g, ""),
          body =
            format === "CSV"
              ? "Account,Quantity\nFirst,3\nSecond,5\n"
              : D.configurationSamples[format].text;
        const fileName =
          format === "CSV"
            ? "reload.csv"
            : D.configurationSamples[format].fileName;
        if (format === "CSV") {
          ui.click('[data-action="navigate"][data-view="providers"]');
          ui.click('[data-action="register-provider"]');
          ui.field("#csv-provider-name", name);
          ui.field("#csv-file-name", fileName);
          ui.field("#csv-source-text", body, "input");
          ui.click('[data-action="csv-read"]');
          ui.click('[data-action="csv-map"]');
          ui.field('[data-csv-map="type"][data-index="1"]', "INT32");
          ui.click('[data-action="csv-preview"]');
          ui.click('[data-action="csv-save"]');
        } else {
          if (format === "JDBC") addJdbcConnection(ui);
          newReader(ui, format, name);
          ui.field('[data-config-field="fileName"]', fileName);
          ui.field("#config-source-text", body, "input");
          if (format === "JDBC") {
            ui.field('[data-config-setting="readMode"]', "query");
            ui.click('[data-action="config-add-param"]');
            ui.field(
              '[data-config-list="parameters"][data-key="name"]',
              "minimum",
            );
            ui.field(
              '[data-config-list="parameters"][data-key="type"]',
              "INT32",
            );
            ui.field('[data-config-list="parameters"][data-key="value"]', "0");
          }
          if (format === "HTTP JSON") {
            ui.click(
              '[data-action="config-add-pair"][data-list="queryParams"]',
            );
            ui.field(
              '[data-config-pair="queryParams"][data-key="name"]',
              "date",
            );
            ui.field(
              '[data-config-pair="queryParams"][data-key="value"]',
              "2026-11-23",
            );
          }
          ui.click('[data-action="config-analyze"]');
          ui.click('[data-action="config-save"]');
        }
        let provider = ui.saved().providers.find((p) => p.name === name);
        assert.ok(provider);
        ui.click(
          '[data-action="provider-detail"][data-id="' + provider.id + '"]',
        );
        ui.click('[data-action="bind-provider"]');
        ui.field("#binding-name", "ReloadedData");
        if (format === "JDBC") ui.field("#binding-param-0", "0");
        if (format === "HTTP JSON") ui.field("#binding-param-0", "2026-11-23");
        ui.click('[data-action="confirm-binding"]');
        // Keep a binding to an older captured contract while the catalogue's current reader changes.
        if (format === "JSON") {
          ui.click('[data-action="navigate"][data-view="providers"]');
          ui.click(
            '[data-action="config-provider"][data-id="' + provider.id + '"]',
          );
          ui.click('[data-action="config-section"][data-section="fields"]');
          ui.field('[data-config-column="name"][data-index="0"]', "newField");
          ui.click('[data-action="config-save"]');
          ui.click('[data-action="navigate"][data-view="workspace"]');
        }
        // The newly bound dataset is expanded by Save binding; select it explicitly before persisting.
        ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
        ui.click(
          '[data-action="use-source"][data-id="' +
            ui.d
              .querySelectorAll('[data-action="source-detail"]')
              .item(
                ui.d.querySelectorAll('[data-action="source-detail"]').length -
                  1,
              ).dataset.id +
            '"]',
        );
        ui.click('[data-action="confirm-replacement"]');
        savePipeline(ui);
        const binding = ui
            .saved()
            .bindings.find((b) => b.name === "ReloadedData"),
          before = ui.saved();
        const reload = workspace(t, ui.stored());
        reload.click('[data-action="preview-stage"]');
        await finishPreview(reload);
        assert.match(
          reload.get("#result-content").textContent,
          /Reload.*sample/i,
        );
        inspectBinding(reload, binding);
        reload.click('[role="dialog"] [data-action="reload-provider-sample"]');
        assert.equal(reload.d.querySelector('[role="dialog"]'), null);
        assert.match(reload.get("h1").textContent, /Reload source sample/);
        assert.equal(reload.d.querySelector("[data-config-column]"), null);
        if (format === "JSON") {
          const file = new reload.w.File([body], fileName, {
              type: "application/json",
            }),
            input = reload.get("#config-sample-file");
          Object.defineProperty(input, "files", { value: [file] });
          input.dispatchEvent(new reload.w.Event("change", { bubbles: true }));
          const deadline = Date.now() + 3000;
          while (
            !reload.get("#config-source-text").value &&
            Date.now() < deadline
          )
            await wait(15);
          assert.equal(reload.get("#config-source-text").value, body);
        } else reload.field("#config-source-text", body, "input");
        reload.click('[data-action="config-section"][data-section="preview"]');
        assert.equal(reload.d.querySelector(".config-error"), null);
        reload.click('[data-action="config-save"]');
        reload.click('[data-action="preview-stage"]');
        await finishPreview(reload);
        const expected = { CSV: 2, JSON: 10, XML: 2, JDBC: 12, "HTTP JSON": 6 }[
          format
        ];
        assert.equal(reload.rows(), expected);
        assert.deepEqual(reload.saved().providers, before.providers);
        assert.deepEqual(reload.saved().bindings, before.bindings);
        assert.deepEqual(reload.saved().definitions, before.definitions);
        if (format === "CSV")
          assert.match(
            reload.get('table[aria-label="Preview data"]').textContent,
            /First.*3/s,
          );
      },
    );

  test("a saved schema retains source selections and field order through repeated provider preview and save", (t) => {
    const schema = {
      id: "counts",
      name: "Count schema",
      kind: "Schema",
      version: 1,
      schema: [
        { name: "count", type: "INT32", nullable: false, min: 0 },
        { name: "label", type: "STRING", nullable: false },
      ],
      content: "count INT32 required\nlabel STRING required",
    };
    const ui = workspace(t, JSON.stringify({ definitions: [schema] }));
    newReader(ui, "JSON", "Files.SchemaMapping");
    ui.field('[data-config-field="fileName"]', "counts.json");
    ui.field(
      "#config-source-text",
      '[{"qty":"3","rawLabel":"Three"}]',
      "input",
    );
    ui.field('[data-config-setting="schemaId"]', "counts");
    ui.click('[data-action="config-analyze"]');
    ui.field('[data-config-column="source"][data-index="0"]', "qty");
    ui.field('[data-config-column="source"][data-index="1"]', "rawLabel");
    ui.click(
      '[data-action="config-move-row"][data-list="fields"][data-index="1"][data-direction="-1"]',
    );
    for (let n = 0; n < 2; n++) {
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.equal(ui.d.querySelector(".config-error"), null);
      assert.match(
        ui.get('table[aria-label="Configured preview"]').textContent,
        /Three.*3/s,
      );
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(
        ui.get('[data-config-column="source"][data-index="0"]').value,
        "rawLabel",
      );
    }
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Files.SchemaMapping");
    assert.deepEqual(
      provider.sourceConfiguration.mapping.map((f) => [f.source, f.name]),
      [
        ["rawLabel", "label"],
        ["qty", "count"],
      ],
    );
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === "counts"),
      schema,
    );
  });

  test("full-pipeline results retain the prepared output mapping and selected output input", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="config-pipeline"]');
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="name"][data-index="0"]', "account");
    ui.check('[data-config-column="include"][data-index="1"]', false);
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    const stage = ui.get('table[aria-label="Preview data"]').textContent;
    assert.match(stage, /account/);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.get('table[aria-label="Preview data"]').textContent, stage);
    ui.click('[data-action="config-section"][data-section="settings"]');
    ui.field('[data-config-field="input"]', "Instruments");
    ui.click('[data-action="config-section"][data-section="fields"]');
    // Clear the previous input's fields and explicitly map the new dataset.
    while (
      ui.d.querySelector(
        '[data-action="config-remove-row"][data-list="fields"]',
      )
    )
      ui.click('[data-action="config-remove-row"][data-list="fields"]');
    ui.click('[data-action="config-section"][data-section="settings"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.click('[data-action="config-save"]');
    savePipeline(ui);
    assert.equal(ui.saved().finalResult, "Instruments");
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
  });

  for (const keyboard of [false, true])
    test(
      "SQL edited in the expanded editor applies only to its selected stage using " +
        (keyboard ? "Ctrl+Enter" : "Preview this stage"),
      async (t) => {
        const ui = workspace(t);
        ui.click('[data-action="add-stage"]');
        ui.click('[data-action="choose-stage-type"][data-kind="SQL query"]');
        const previous = ui.get("#sql-editor").value;
        // Expand enlarges the stage editor in place; no dialog opens.
        ui.click('[data-action="expand-editor"]');
        assert.ok(ui.get(".workbench.editor-expanded"));
        assert.equal(ui.d.querySelector('[role="dialog"]'), null);
        assert.equal(ui.get("#sql-editor").value, previous);
        ui.field("#sql-editor", "SELECT name FROM Instruments", "input");
        if (keyboard) {
          ui.w.document.dispatchEvent(
            new ui.w.KeyboardEvent("keydown", {
              key: "Enter",
              ctrlKey: true,
              bubbles: true,
            }),
          );
          await finishPreview(ui);
        } else {
          ui.click('[data-action="preview-stage"]');
          await finishPreview(ui);
        }
        ui.click('[data-action="expand-editor"]');
        assert.equal(ui.d.querySelector(".workbench.editor-expanded"), null);
        assert.equal(
          ui.get("#sql-editor").value,
          "SELECT name FROM Instruments",
        );
        assert.equal(ui.rows(), 10);
        savePipeline(ui);
        assert.equal(ui.saved().sql, D.sql);
        assert.equal(
          ui.saved().stages.find((s) => s.id.startsWith("stage-")).sql,
          "SELECT name FROM Instruments",
        );
        ui.field("#sql-editor", "SELECT name FROM Instruments   \n", "input");
        ui.click('[data-action="format-query"]');
        assert.equal(
          ui.get("#sql-editor").value,
          "SELECT name FROM Instruments\n",
        );
        ui.click('[data-action="reset-query"]');
        ui.click('[data-action="confirm-replacement"]');
        savePipeline(ui);
        assert.equal(ui.saved().sql, D.sql);
        assert.equal(
          ui.saved().stages.find((s) => s.id.startsWith("stage-")).sql,
          D.sql,
        );
      },
    );

  test("saving an edited pipeline refreshes the reusable definition reopened from the library", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.field("#new-pipeline-name", "Reusable pipeline");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field(
      '[data-config-list="rules"][data-index="0"][data-key="operation"]',
      "upper",
    );
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="select-stage"][data-id="load"]');
    ui.field("#panel-stage-name", "Read reviewed input");
    savePipeline(ui);
    const saved = ui.saved(),
      definition = saved.definitions.find((d) => d.id === saved.pipelineId),
      snapshot = JSON.parse(definition.content);
    assert.deepEqual(snapshot.stages, saved.stages);
    assert.deepEqual(snapshot.bindings, saved.bindings);
    assert.deepEqual(snapshot.output, saved.output);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="catalog"]');
    reload.click('[data-action="definition"][data-id="' + definition.id + '"]');
    reload.click('[data-action="revise-definition"]');
    assert.match(
      reload.get('table[aria-label="Pipeline inputs and outputs"]').textContent,
      /Read reviewed input/,
    );
    reload.click('[data-action="config-save"]');
    reload.click('[data-action="select-stage"][data-id="normalize"]');
    reload.click('[data-action="config-section"][data-section="fields"]');
    assert.equal(
      reload.get(
        '[data-config-list="rules"][data-index="0"][data-key="operation"]',
      ).value,
      "upper",
    );
  });

  test("invalid CSV null tokens block prepared output and saving its configuration", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field('[data-config-setting="nullToken"]', "missing,value");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /CSV null token/);
    assert.equal(ui.d.querySelector(".config-serialized"), null);
    assert.equal(ui.d.querySelector('[data-action="config-download"]'), null);
    // Review output cannot open while the tabs hold an invalid token.
    ui.click('[data-action="review-output"]');
    assert.ok(ui.get(".workbench .inline-config"));
    assert.match(ui.get(".config-error").textContent, /CSV null token/);
    ui.field('[data-config-setting="nullToken"]', "NULL");
    ui.click('[data-action="review-output"]');
    assert.match(ui.get(".config-serialized").textContent, /NULL/);
    assert.equal(ui.d.querySelector(".config-error"), null);
  });

  test("failed and cancelled sample replacements retain the last accepted records", async (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.RetainedSample");
    ui.field('[data-config-field="fileName"]', "sample.json");
    ui.field("#config-source-text", '[{"count":1}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Files.RetainedSample");
    ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "RetainedSample");
    ui.click('[data-action="confirm-binding"]');
    const use = [...ui.d.querySelectorAll('[data-action="use-source"]')].at(-1);
    use.click();
    ui.click('[data-action="confirm-replacement"]');
    savePipeline(ui);
    const before = ui.saved(),
      binding = before.bindings.find((b) => b.name === "RetainedSample");
    inspectBinding(ui, binding);
    ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
    assert.equal(ui.get("#config-source-text").value, '[{"count":1}]');
    ui.field("#config-source-text", '[{"count":9}]', "input");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(ui.get('table[aria-label="Preview data"]').textContent, /9/);
    inspectBinding(ui, binding);
    ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
    ui.field("#config-source-text", '[{"count":"bad"}]', "input");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /Record 1.*count/);
    ui.click('[data-action="config-back"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(ui.get('table[aria-label="Preview data"]').textContent, /9/);
    inspectBinding(ui, binding);
    ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
    ui.field("#config-source-text", '[{"count":10}]', "input");
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(ui.get(".config-table-note").textContent, /1 sampled/);
    ui.click('[data-action="config-back"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(ui.get('table[aria-label="Preview data"]').textContent, /9/);
    assert.deepEqual(ui.saved().providers, before.providers);
    assert.deepEqual(ui.saved().bindings, before.bindings);
  });

  test("recorded JDBC samples remain distinct for bindings with different query parameters", async (t) => {
    const ui = workspace(t);
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Warehouse.ParameterSamples");
    ui.field('[data-config-setting="readMode"]', "query");
    ui.click('[data-action="config-add-param"]');
    ui.field('[data-config-list="parameters"][data-key="name"]', "minimum");
    ui.field('[data-config-list="parameters"][data-key="type"]', "INT32");
    ui.field('[data-config-list="parameters"][data-key="value"]', "0");
    ui.field("#config-source-text", '[{"label":"Initial","units":0}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui
      .saved()
      .providers.find((p) => p.name === "Warehouse.ParameterSamples");
    for (const [name, value] of [
      ["SampleZero", "0"],
      ["SampleOne", "1"],
    ]) {
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click(
        '[data-action="provider-detail"][data-id="' + provider.id + '"]',
      );
      ui.click('[data-action="bind-provider"]');
      ui.field("#binding-name", name);
      ui.field("#binding-alias", name.toLowerCase());
      ui.field("#binding-param-0", value);
      ui.click('[data-action="confirm-binding"]');
    }
    savePipeline(ui);
    const reload = workspace(t, ui.stored()),
      bindings = ui.saved().bindings.filter((b) => b.name.startsWith("Sample"));
    for (const binding of bindings) {
      inspectBinding(reload, binding);
      reload.click('[role="dialog"] [data-action="reload-provider-sample"]');
      reload.field(
        "#config-source-text",
        JSON.stringify([
          {
            label: "For " + binding.parameters.minimum,
            units: binding.parameters.minimum,
          },
        ]),
        "input",
      );
      reload.click('[data-action="config-save"]');
    }
    for (const binding of bindings) {
      reload.click('[data-action="use-source"][data-id="' + binding.id + '"]');
      reload.click('[data-action="confirm-replacement"]');
      reload.click('[data-action="preview-stage"]');
      await finishPreview(reload);
      assert.equal(reload.rows(), 1);
      assert.match(
        reload.get('table[aria-label="Preview data"]').textContent,
        new RegExp("For " + binding.parameters.minimum),
      );
    }
    assert.equal(reload.stored().includes("For 0"), false);
    assert.equal(reload.stored().includes("For 1"), false);
  });

  test("editing a different saved pipeline preserves both pipeline identities and their saved configurations", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.field("#new-pipeline-name", "Pipeline A");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="select-stage"][data-id="load"]');
    ui.field("#panel-stage-name", "Source for A");
    savePipeline(ui);
    const a = ui.saved().pipelineId,
      aVersion = ui.saved().version;
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.field('[data-config-field="startTemplate"]', "empty");
    ui.field("#new-pipeline-name", "Pipeline B");
    ui.field('[data-config-pipeline="bindingId"]', "instruments");
    ui.click('[data-action="config-save"]');
    const b = ui.saved().pipelineId,
      beforeB = ui.saved().definitions.find((d) => d.id === b);
    assert.notEqual(a, b);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="definition"][data-id="' + a + '"]');
    ui.click('[data-action="revise-definition"]');
    ui.field("#new-pipeline-name", "Reviewed pipeline A");
    ui.click('[data-action="config-save"]');
    ui.field("#engine-select", "SQLite");
    assert.equal(ui.saved().pipelineId, a);
    assert.equal(ui.saved().version, aVersion);
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === b),
      beforeB,
    );
    savePipeline(ui);
    assert.equal(ui.saved().pipelineId, a);
    assert.equal(ui.saved().version, aVersion + 1);
    assert.equal(
      ui.saved().definitions.find((d) => d.id === a).name,
      "Reviewed pipeline A",
    );
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === b),
      beforeB,
    );
    assert.equal(
      ui
        .saved()
        .snapshots.filter((s) => !s.definitionId)
        .at(-1).pipelineId,
      a,
    );
    const afterA = ui.saved().definitions.find((d) => d.id === a),
      reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="catalog"]');
    reload.click('[data-action="definition"][data-id="' + b + '"]');
    reload.click('[data-action="revise-definition"]');
    assert.equal(
      reload.d.querySelectorAll(
        'table[aria-label="Pipeline inputs and outputs"] tbody tr',
      ).length,
      2,
    );
    reload.click('[data-action="config-save"]');
    savePipeline(reload);
    assert.equal(reload.saved().pipelineId, b);
    assert.deepEqual(
      reload.saved().definitions.find((d) => d.id === a),
      afterA,
    );
    assert.equal(
      JSON.parse(reload.saved().definitions.find((d) => d.id === b).content)
        .stages[0].bindingId,
      "instruments",
    );
  });

  test("the initial pipeline can be reopened from its saved snapshot while a different pipeline is active", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.field('[data-config-field="startTemplate"]', "empty");
    ui.field("#new-pipeline-name", "Another pipeline");
    ui.click('[data-action="config-save"]');
    const id = ui.saved().pipelineId,
      before = ui.saved().definitions.find((d) => d.id === id);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="definition"][data-id="daily-holdings"]');
    ui.click('[data-action="revise-definition"]');
    assert.equal(
      ui.d.querySelectorAll(
        'table[aria-label="Pipeline inputs and outputs"] tbody tr',
      ).length,
      6,
    );
    ui.click('[data-action="config-save"]');
    savePipeline(ui);
    assert.equal(ui.saved().pipelineId, "daily-holdings");
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === id),
      before,
    );
  });

  test("same-named parameters stay local to each SQL stage through all previews and reload", async (t) => {
    const ui = workspace(t);
    ui.field('[name="minimum-units"]', "100");
    ui.click('[data-action="add-stage"]');
    ui.click('[data-action="choose-stage-type"][data-kind="SQL query"]');
    const stageId = ui.get(".stage-card.active").dataset.id;
    // Name and alias are edited only in Stage settings, not on the tabs.
    const alias = ui.get("#panel-stage-output").value;
    ui.field(
      "#sql-editor",
      "SELECT * FROM PortfolioExposure WHERE units >= ?",
      "input",
    );
    ui.click('[data-action="editor-mode"][data-mode="parameters"]');
    assert.equal(ui.d.querySelector('.inline-config [data-config-field="output"]'), null);
    ui.click('[data-action="config-add-param"]');
    ui.field(
      '[data-config-list="parameters"][data-key="name"]',
      "minimumUnits",
    );
    ui.field('[data-config-list="parameters"][data-key="type"]', "INT32");
    ui.field('[data-config-list="parameters"][data-key="value"]', "1000");
    ui.click('[data-action="config-save"]');
    assert.equal(ui.get('[name="minimum-units"]').value, "1000");
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 3);
    ui.click('[data-action="select-stage"][data-id="validate"]');
    ui.field('[data-config-field="input"]', alias);
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="config-pipeline"]');
    ui.click('[data-action="config-preview"]');
    assert.match(ui.get(".config-table-note").textContent, /3 sampled/);
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 3);
    ui.click('[data-action="select-stage"][data-id="' + stageId + '"]');
    ui.field('[name="minimum-units"]', "500");
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 6);
    ui.click('[data-action="select-stage"][data-id="query"]');
    assert.equal(ui.get('[name="minimum-units"]').value, "100");
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 10);
    savePipeline(ui);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.rows(), 10);
    reload.click('[data-action="select-stage"][data-id="' + stageId + '"]');
    assert.equal(reload.get('[name="minimum-units"]').value, "500");
    reload.click('[data-action="preview-stage"]');
    await finishPreview(reload);
    assert.equal(reload.rows(), 6);
  });

  test("a parameter named minimumUnits can use its declared STRING type without a numeric global override", async (t) => {
    const ui = workspace(t);
    ui.field(
      "#sql-editor",
      "SELECT currency FROM Holdings WHERE currency = ?",
      "input",
    );
    ui.click('[data-action="editor-mode"][data-mode="inputs"]');
    ui.check('[data-config-query-input="Holdings"]', true);
    ui.click('[data-action="editor-mode"][data-mode="parameters"]');
    ui.field('[data-config-list="parameters"][data-key="type"]', "STRING");
    ui.field('[data-config-list="parameters"][data-key="value"]', "USD");
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector('[name="minimum-units"]'), null);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(
      ui.rows(),
      D.holdings.filter((row) => row.currency === "USD").length,
    );
    savePipeline(ui);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.rows(), ui.rows());
  });

  test("expected result schemas persist for reusable queries and enforce view contracts after schema revisions", async (t) => {
    const schema = {
      id: "units-text",
      name: "Units as text",
      kind: "Schema",
      version: 1,
      schema: [{ name: "units", type: "STRING", nullable: false }],
      content: "units STRING required",
    };
    const ui = workspace(t, JSON.stringify({ definitions: [schema] }));
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="new-definition"]');
    ui.field('[data-config-field="definitionKind"]', "query");
    ui.field("#definition-name", "Views.TypedUnits");
    ui.check('[data-config-query-input="Holdings"]', true);
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field("#definition-content", "SELECT units FROM Holdings");
    ui.click('[data-action="config-remove-row"][data-list="parameters"]');
    ui.field('[data-config-setting="resultSchemaId"]', schema.id);
    ui.check('[data-config-field="view"]', true);
    ui.click('[data-action="config-save"]');
    let provider = ui
        .saved()
        .providers.find((p) => p.name === "Views.TypedUnits"),
      definition = ui
        .saved()
        .definitions.find((d) => d.id === provider.queryRef.id);
    assert.deepEqual(provider.resultSchemaRef, { id: schema.id, version: 1 });
    assert.deepEqual(definition.resultSchemaRef, provider.resultSchemaRef);
    assert.equal(provider.columns[0].type, "STRING");
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="definition"][data-id="' + schema.id + '"]');
    ui.click('[data-action="revise-definition"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="type"]', "INT32");
    ui.click('[data-action="config-save"]');
    assert.equal(
      ui.saved().definitions.find((d) => d.id === schema.id).version,
      2,
    );
    ui.click('[data-action="definition"][data-id="' + definition.id + '"]');
    ui.click('[data-action="revise-definition"]');
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(
      ui.get('table[aria-label="Configured preview"] thead').textContent,
      /unitsSTRING/,
    );
    ui.click('[data-action="config-save"]');
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === definition.id)
        .resultSchemaRef,
      { id: schema.id, version: 1 },
    );
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="config-provider"][data-id="' + provider.id + '"]');
    ui.click('[data-action="config-section"][data-section="preview"]');
    assert.match(
      ui.get('table[aria-label="Configured preview"] thead').textContent,
      /unitsSTRING/,
    );
    ui.click('[data-action="config-save"]');
    provider = ui.saved().providers.find((p) => p.id === provider.id);
    assert.deepEqual(provider.resultSchemaRef, { id: schema.id, version: 1 });
    ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "TypedUnits");
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-column="name"]', "unitText");
    ui.click('[data-action="confirm-binding"]');
    [...ui.d.querySelectorAll('[data-action="use-source"]')].at(-1).click();
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows(), 12);
    ui.click('[data-action="result-tab"][data-tab="schema"]');
    assert.match(ui.get("#result-content").textContent, /unitTextSTRING/);
    savePipeline(ui);
    const reload = workspace(t, ui.stored());
    assert.match(reload.get("#result-content").textContent, /unitTextSTRING/);
    reload.click('[data-action="result-tab"][data-tab="results"]');
    assert.equal(reload.rows(), 12);
    reload.click('[data-action="result-tab"][data-tab="schema"]');
    assert.match(reload.get("#result-content").textContent, /unitTextSTRING/);
    // Loading the saved query on the Inputs and result tab replaces the SQL.
    reload.click('[data-action="editor-mode"][data-mode="inputs"]');
    reload.field('[data-config-setting="reuseDefinitionId"]', definition.id);
    reload.click('[data-action="confirm-replacement"]');
    reload.click('[data-action="config-save"]');
    reload.click('[data-action="preview-stage"]');
    await finishPreview(reload);
    reload.click('[data-action="result-tab"][data-tab="schema"]');
    assert.match(reload.get("#result-content").textContent, /unitsSTRING/);
  });

  for (const format of ["JDBC", "HTTP JSON"])
    test(
      "catalogue sample reload permits entering required " +
        format +
        " invocation values before validation",
      async (t) => {
        const ui = workspace(t);
        if (format === "JDBC") addJdbcConnection(ui);
        newReader(ui, format, "Recorded.Required" + format.replace(/\W/g, ""));
        if (format === "JDBC") {
          ui.field('[data-config-setting="readMode"]', "query");
          ui.click('[data-action="config-add-param"]');
          ui.field(
            '[data-config-list="parameters"][data-key="name"]',
            "minimum",
          );
          ui.field('[data-config-list="parameters"][data-key="type"]', "INT32");
          ui.field('[data-config-list="parameters"][data-key="value"]', "0");
          ui.field("#config-source-text", '[{"units":1}]', "input");
        } else {
          ui.click('[data-action="config-add-pair"][data-list="queryParams"]');
          ui.field('[data-config-pair="queryParams"][data-key="name"]', "date");
          ui.field(
            '[data-config-pair="queryParams"][data-key="value"]',
            "2026-11-23",
          );
          ui.field("#config-source-text", '{"data":[{"rate":1.1}]}', "input");
        }
        ui.click('[data-action="config-analyze"]');
        ui.click('[data-action="config-save"]');
        const provider = ui
            .saved()
            .providers.find((p) => p.name.startsWith("Recorded.Required")),
          before = ui.saved();
        const reload = workspace(t, ui.stored());
        reload.click('[data-action="navigate"][data-view="providers"]');
        reload.click(
          '[data-action="provider-detail"][data-id="' + provider.id + '"]',
        );
        reload.click('[data-action="reload-provider-sample"]');
        assert.match(reload.get("h1").textContent, /Reload source sample/);
        assert.equal(
          reload.get('[data-config-list="parameters"][data-key="value"]').value,
          "",
        );
        assert.equal(reload.d.querySelector('[role="dialog"]'), null);
        reload.click('[data-action="config-save"]');
        assert.match(
          reload.get(".config-error").textContent,
          /Parameter.*required/,
        );
        const value = format === "JDBC" ? "0" : "2026-11-24";
        reload.field(
          '[data-config-list="parameters"][data-key="value"]',
          value,
        );
        reload.field(
          "#config-source-text",
          format === "JDBC" ? '[{"units":2}]' : '{"data":[{"rate":2.2}]}',
          "input",
        );
        reload.click('[data-action="config-save"]');
        assert.deepEqual(reload.saved().providers, before.providers);
        reload.click('[data-action="navigate"][data-view="providers"]');
        reload.click(
          '[data-action="provider-detail"][data-id="' + provider.id + '"]',
        );
        reload.click('[data-action="bind-provider"]');
        reload.field("#binding-name", "RequiredSample");
        reload.field("#binding-param-0", value);
        reload.click('[data-action="confirm-binding"]');
        [...reload.d.querySelectorAll('[data-action="use-source"]')]
          .at(-1)
          .click();
          reload.click('[data-action="confirm-replacement"]');
        reload.click('[data-action="preview-stage"]');
        await finishPreview(reload);
        assert.equal(reload.rows(), 1);
        assert.match(
          reload.get('table[aria-label="Preview data"]').textContent,
          format === "JDBC" ? /2/ : /2.20/,
        );
      },
    );

  test("pipeline join limits are cumulative across visual and SQL stages and fail before output", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="maxGeneratedRows"]', "20");
    ui.field('[data-config-setting="policy"]', "skip");
    ui.field('[data-config-setting="maxRejected"]', "100");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.saved().runs[0].status, "Failed");
    assert.match(
      ui.get("#result-content").textContent,
      /Generated-record limit.*across join steps/,
    );
    assert.equal(ui.saved().runs[0].destination, "Not started");
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="maxGeneratedRows"]', "36");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.saved().runs[0].status, "Completed");
    assert.equal(ui.rows(), 12);
  });

  test("legacy pipeline snapshots do not borrow another pipeline’s bindings or output settings", (t) => {
    const stages = [
      {
        id: "read",
        name: "Read instruments",
        kind: "Source",
        icon: "file",
        bindingId: "instruments",
        input: "Instruments",
        output: "InputRows",
        version: 1,
      },
      {
        id: "output",
        name: "Output",
        kind: "Output",
        icon: "upload",
        input: "InputRows",
        output: "OutputRows",
        version: 1,
      },
    ];
    const current = {
      id: "current-pipeline",
      name: "Current",
      kind: "Pipeline",
      version: 1,
      icon: "workflow",
      content: JSON.stringify({
        stages,
        bindings: [D.initialBindings.find((b) => b.id === "instruments")],
        output: { format: "JSON", name: "current.json", mode: "CREATE_NEW" },
        sql: D.sql,
      }),
    };
    const legacy = {
      id: "legacy-pipeline",
      name: "Legacy saved pipeline",
      kind: "Pipeline",
      version: 3,
      icon: "workflow",
      content: JSON.stringify({ stages: D.stages, sql: D.sql }),
    };
    const ui = workspace(
      t,
      JSON.stringify({
        pipelineId: current.id,
        name: current.name,
        version: 1,
        stages,
        bindings: [D.initialBindings.find((b) => b.id === "instruments")],
        output: { format: "JSON", name: "current.json", mode: "CREATE_NEW" },
        definitions: [current, legacy],
      }),
    );
    ui.click('[data-action="navigate"][data-view="catalog"]');
    ui.click('[data-action="definition"][data-id="' + legacy.id + '"]');
    ui.click('[data-action="revise-definition"]');
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
    savePipeline(ui);
    assert.equal(ui.saved().pipelineId, legacy.id);
    assert.equal(ui.saved().bindings.length, 3);
    assert.equal(ui.saved().output.format, "CSV");
    assert.deepEqual(
      ui.saved().definitions.find((d) => d.id === current.id),
      current,
    );
  });
  function structure(ui) {
    return ui.saved().structure;
  }
  function manage(ui, kind) {
    if (!ui.d.querySelector(".management-nav"))
      ui.click('[data-action="manage-structure"][data-kind="organisations"]');
    ui.click('[data-action="manage-structure"][data-kind="' + kind + '"]');
  }
  function addStructure(ui, kind, name, namespaceId) {
    manage(ui, kind);
    ui.click('[data-action="structure-new"][data-kind="' + kind + '"]');
    ui.field("#structure-name", name, "input");
    ui.field("#structure-description", "Configuration for " + name, "input");
    if (namespaceId) ui.field("#structure-namespace", namespaceId);
    ui.click('[data-action="structure-save"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
    return structure(ui)[kind].find((item) => item.name === name);
  }
  function chooseNamespace(ui, namespaceId) {
    ui.field("#scope-namespace", namespaceId);
  }
  function chooseWorkspace(ui, workspaceId) {
    ui.field("#scope-workspace", workspaceId);
  }
  function openStructure(ui, kind, id) {
    manage(ui, kind);
    ui.click(
      '[data-action="structure-open"][data-kind="' +
        kind +
        '"][data-id="' +
        id +
        '"]',
    );
  }
  function removeStructure(ui, kind, id) {
    manage(ui, kind);
    ui.click(
      '[data-action="structure-delete"][data-kind="' +
        kind +
        '"][data-id="' +
        id +
        '"]',
    );
    ui.click('[data-action="structure-confirm-delete"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
  }

  test("legacy configuration migrates to organisation and default namespace without losing saved resources", (t) => {
    const legacy = {
      name: "Existing pipeline",
      version: 7,
      pipelineId: "existing-pipeline",
      sql: D.sql,
      stages: D.stages,
      bindings: D.initialBindings,
      providers: D.providers,
      connections: D.connections,
    };
    const ui = workspace(t, JSON.stringify(legacy)),
      model = structure(ui);
    assert.equal(model.formatVersion, 2);
    assert.equal(model.organisations.length, 1);
    assert.equal(model.namespaces[0].name, "default");
    assert.equal(model.namespaces[0].organisationId, model.organisations[0].id);
    assert.equal(Object.hasOwn(model.namespaces[0], "workspaceId"), false);
    assert.equal(model.workspaces[0].organisationId, model.organisations[0].id);
    assert.equal(
      model.namespaceData[model.activeNamespaceId].providers.length,
      D.providers.length,
    );
    assert.equal(ui.saved().name, legacy.name);
    assert.equal(ui.saved().version, 7);
    assert.equal(ui.saved().namespaceId, model.activeNamespaceId);
    const reload = workspace(t, ui.stored());
    assert.equal(structure(reload).activeWorkspaceId, model.activeWorkspaceId);
    assert.equal(reload.saved().pipelineId, "existing-pipeline");
  });

  test("organisation and namespace management creates empty resources, validates names, and protects default", (t) => {
    const ui = workspace(t),
      org = addStructure(ui, "organisations", "Research organisation");
    ui.field("#scope-organisation", org.id);
    const model = structure(ui),
      ns = model.namespaces.find((item) => item.organisationId === org.id);
    assert.equal(ns.name, "default");
    assert.deepEqual(
      Object.values(model.namespaceData[ns.id])
        .filter(Array.isArray)
        .map((items) => items.length),
      [0, 0, 0, 0, 0, 0],
    );
    ui.click('[data-action="navigate"][data-view="workspace"]');
    assert.match(ui.get("h1").textContent, /Design workspace/);
    assert.match(ui.get(".scope-empty").textContent, /Start configuring/);
    const research = addStructure(ui, "namespaces", "Research");
    chooseNamespace(ui, research.id);
    assert.equal(structure(ui).activeNamespaceId, research.id);
    manage(ui, "namespaces");
    ui.click('[data-action="structure-new"][data-kind="namespaces"]');
    ui.field("#structure-name", "research", "input");
    ui.click('[data-action="structure-save"]');
    assert.match(ui.get(".config-error").textContent, /already used/);
    assert.equal(ui.get("#structure-name").value, "research");
    ui.field("#structure-name", "x".repeat(101), "input");
    ui.click('[data-action="structure-save"]');
    assert.match(ui.get(".config-error").textContent, /1–100/);
    ui.click('[data-action="structure-cancel"]');
    ui.click('[data-action="structure-edit"][data-id="' + research.id + '"]');
    ui.field("#structure-name", "Analytics", "input");
    ui.click('[data-action="structure-save"]');
    assert.equal(
      structure(ui).namespaces.find((item) => item.id === research.id).name,
      "Analytics",
    );
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + ns.id + '"]')
        .disabled,
      true,
    );
    ui.click('[data-action="structure-edit"][data-id="' + ns.id + '"]');
    assert.equal(ui.get("#structure-name").readOnly, true);
  });

  test("namespace selection scopes catalogue, connections, definitions, runs, and runtime settings", (t) => {
    const ui = workspace(t),
      original = structure(ui).activeNamespaceId,
      ns = addStructure(ui, "namespaces", "Empty");
    chooseNamespace(ui, ns.id);
    for (const view of [
      "providers",
      "sources",
      "catalog",
      "pipelines",
      "runs",
    ]) {
      ui.click('[data-action="navigate"][data-view="' + view + '"]');
      assert.doesNotMatch(
        ui.get("#app").textContent,
        /Files\.Holdings|Daily holdings enrichment|Reference files/,
      );
    }
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Readers.Prices");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    let resources = structure(ui).namespaceData[ns.id];
    assert.equal(resources.providers.length, 1);
    assert.equal(resources.connections.length, 1);
    assert.equal(resources.providers[0].name, "Readers.Prices");
    chooseNamespace(ui, original);
    assert.equal(
      structure(ui).namespaceData[original].providers.some(
        (item) => item.name === "Readers.Prices",
      ),
      false,
    );
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Readers.Prices");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
    chooseNamespace(ui, ns.id);
    const reload = workspace(t, ui.stored());
    assert.equal(structure(reload).activeNamespaceId, ns.id);
    assert.equal(reload.saved().providers.length, 1);
    assert.equal(reload.saved().connections[0].name, "Local JDBC");
    assert.equal(reload.saved().definitions.length, 0);
    assert.equal(reload.saved().runs.length, 0);
  });

  test("design workspaces share namespace resources and retain separate pipeline drafts across switching and reload", (t) => {
    const ui = workspace(t),
      model = structure(ui),
      first = model.activeWorkspaceId,
      ns = model.activeNamespaceId;
    const second = addStructure(ui, "workspaces", "Second editing session", ns);
    openStructure(ui, "workspaces", first);
    const query = "SELECT isin FROM EnrichedHoldings LIMIT 2";
    ui.field("#sql-editor", query, "input");
    chooseWorkspace(ui, second.id);
    assert.notEqual(ui.get("#sql-editor").value, query);
    assert.equal(ui.saved().providers.length, D.providers.length);
    ui.field(
      "#sql-editor",
      "SELECT isin FROM EnrichedHoldings LIMIT 3",
      "input",
    );
    chooseWorkspace(ui, first);
    assert.equal(ui.get("#sql-editor").value, query);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#sql-editor").value, query);
    assert.equal(structure(reload).sessions[first].contexts[ns].dirty, true);
    assert.notEqual(
      reload.saved().sql,
      query,
      "Draft recovery must not publish the pipeline",
    );
    assert.equal(Object.keys(structure(ui).namespaceData).length, 1);
    assert.equal(Object.hasOwn(second, "namespaces"), false);
  });

  test("pending full-page reader configuration resumes per design workspace, without persisting business records", (t) => {
    const ui = workspace(t),
      first = structure(ui).activeWorkspaceId,
      ns = structure(ui).activeNamespaceId;
    const second = addStructure(ui, "workspaces", "Other editor", ns);
    newReader(ui, "JSON", "Readers.CustomerDraft");
    ui.field(
      '[data-config-field="raw"]',
      '[{"customer":"private-record-713"}]',
      "input",
    );
    ui.click('[data-action="config-analyze"]');
    chooseWorkspace(ui, second.id);
    assert.equal(ui.d.querySelector("#provider-name"), null);
    chooseWorkspace(ui, first);
    ui.click('[data-action="config-section"][data-section="settings"]');
    assert.equal(ui.get("#provider-name").value, "Readers.CustomerDraft");
    assert.equal(
      ui.get('[data-config-field="raw"]').value,
      '[{"customer":"private-record-713"}]',
    );
    assert.equal(ui.stored().includes("private-record-713"), false);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#provider-name").value, "Readers.CustomerDraft");
    assert.equal(reload.get('[data-config-field="raw"]').value, "");
    assert.match(reload.get("#app").textContent, /Reload the sample/);
    assert.equal(
      reload
        .saved()
        .providers.some((item) => item.name === "Readers.CustomerDraft"),
      false,
    );
  });

  test("CSV row and column configuration survives scope changes and reload with sample reload required", (t) => {
    const ui = workspace(t),
      first = structure(ui).activeWorkspaceId,
      ns = structure(ui).activeNamespaceId;
    const second = addStructure(ui, "workspaces", "CSV comparison", ns);
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
    ui.click('[data-action="csv-example"]');
    ui.field("#csv-provider-name", "Files.DraftCsv", "input");
    ui.click('[data-action="csv-read"]');
    ui.field("#csv-last-record", "3");
    ui.click('[data-action="csv-map"]');
    ui.field(
      '[data-csv-map="outputName"][data-index="0"]',
      "renamedPortfolio",
      "input",
    );
    chooseWorkspace(ui, second.id);
    chooseWorkspace(ui, first);
    assert.equal(
      ui.get('[data-csv-map="outputName"][data-index="0"]').value,
      "renamedPortfolio",
    );
    const context = structure(ui).sessions[first].contexts[ns];
    assert.equal(Number(context.csvDraft.options.lastRecord), 3);
    assert.equal(Object.hasOwn(context.csvDraft, "text"), false);
    assert.equal(Object.hasOwn(context.csvDraft, "selection"), false);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#csv-provider-name").value, "Files.DraftCsv");
    assert.equal(reload.get("#csv-source-text").value, "");
    assert.equal(
      structure(reload).sessions[first].contexts[ns].csvDraft.mappings[0]
        .outputName,
      "renamedPortfolio",
    );
  });

  test("organisation context restricts namespaces and design workspaces and rejects cross-organisation selection", (t) => {
    const ui = workspace(t),
      first = structure(ui),
      org = addStructure(ui, "organisations", "Separate owner");
    ui.field("#scope-organisation", org.id);
    const model = structure(ui);
    assert.equal(ui.get("#scope-namespace").options.length, 1);
    assert.equal(ui.get("#scope-workspace").options.length, 1);
    assert.notEqual(model.activeNamespaceId, first.activeNamespaceId);
    const select = ui.get("#scope-namespace"),
      foreign = ui.d.createElement("option");
    foreign.value = first.activeNamespaceId;
    foreign.textContent = "Foreign";
    select.append(foreign);
    ui.field("#scope-namespace", first.activeNamespaceId);
    assert.equal(structure(ui).activeOrganisationId, org.id);
    assert.equal(structure(ui).activeNamespaceId, model.activeNamespaceId);
    assert.match(ui.get(".toast").textContent, /same organisation/);
    const workspaceSelect = ui.get("#scope-workspace"),
      foreignWorkspace = ui.d.createElement("option");
    foreignWorkspace.value = first.activeWorkspaceId;
    workspaceSelect.append(foreignWorkspace);
    ui.field("#scope-workspace", first.activeWorkspaceId);
    assert.equal(structure(ui).activeWorkspaceId, model.activeWorkspaceId);
  });

  test("deleting a design workspace preserves all resources in the referenced namespace", (t) => {
    const ui = workspace(t),
      before = structure(ui),
      second = addStructure(
        ui,
        "workspaces",
        "Disposable session",
        before.activeNamespaceId,
      );
    openStructure(ui, "workspaces", second.id);
    removeStructure(ui, "workspaces", second.id);
    const after = structure(ui);
    assert.equal(
      after.workspaces.some((item) => item.id === second.id),
      false,
    );
    assert.deepEqual(after.namespaceData, before.namespaceData);
    assert.deepEqual(after.namespaces, before.namespaces);
    assert.equal(after.activeWorkspaceId, before.activeWorkspaceId);
  });

  test("pending drafts block deletion until explicitly discarded, and discarding retains saved resources", (t) => {
    const ui = workspace(t),
      first = structure(ui),
      second = addStructure(
        ui,
        "workspaces",
        "Draft session",
        first.activeNamespaceId,
      );
    openStructure(ui, "workspaces", second.id);
    ui.field(
      "#sql-editor",
      "SELECT isin FROM EnrichedHoldings LIMIT 1",
      "input",
    );
    manage(ui, "workspaces");
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + second.id + '"]')
        .disabled,
      true,
    );
    ui.click('[data-action="structure-discard"][data-id="' + second.id + '"]');
    assert.match(
      ui.get(".structure-main").textContent,
      /Saved namespace resources remain/,
    );
    ui.click('[data-action="structure-confirm-delete"]');
    assert.equal(
      structure(ui).sessions[second.id].contexts[first.activeNamespaceId].dirty,
      false,
    );
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + second.id + '"]')
        .disabled,
      false,
    );
    removeStructure(ui, "workspaces", second.id);
    assert.deepEqual(structure(ui).namespaceData, first.namespaceData);
  });

  test("deleting an empty namespace reassigns editing sessions without deleting them, and empty organisations can be removed", (t) => {
    const ui = workspace(t),
      original = structure(ui),
      ns = addStructure(ui, "namespaces", "Temporary");
    const second = addStructure(ui, "workspaces", "Temporary editor", ns.id);
    openStructure(ui, "workspaces", second.id);
    removeStructure(ui, "namespaces", ns.id);
    assert.equal(structure(ui).workspaces.length, 2);
    assert.equal(
      structure(ui).sessions[second.id].namespaceId,
      original.activeNamespaceId,
    );
    assert.equal(structure(ui).activeNamespaceId, original.activeNamespaceId);
    const org = addStructure(ui, "organisations", "Empty organisation");
    ui.field("#scope-organisation", org.id);
    removeStructure(ui, "organisations", org.id);
    assert.equal(structure(ui).organisations.length, 1);
    assert.equal(
      structure(ui).namespaces.some((item) => item.organisationId === org.id),
      false,
    );
    assert.equal(
      structure(ui).workspaces.some((item) => item.organisationId === org.id),
      false,
    );
    assert.equal(
      structure(ui).activeOrganisationId,
      original.activeOrganisationId,
    );
  });

  test("saved namespace resources and pending provider drafts prevent namespace and organisation deletion", (t) => {
    const ui = workspace(t),
      org = addStructure(ui, "organisations", "Guarded owner");
    ui.field("#scope-organisation", org.id);
    const ns = addStructure(ui, "namespaces", "Pending");
    chooseNamespace(ui, ns.id);
    newReader(ui, "JSON", "Readers.Unsaved");
    manage(ui, "namespaces");
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + ns.id + '"]')
        .disabled,
      true,
    );
    manage(ui, "organisations");
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + org.id + '"]')
        .disabled,
      true,
    );
    manage(ui, "workspaces");
    ui.click(
      '[data-action="structure-discard"][data-id="' +
        structure(ui).activeWorkspaceId +
        '"]',
    );
    ui.click('[data-action="structure-confirm-delete"]');
    manage(ui, "namespaces");
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + ns.id + '"]')
        .disabled,
      false,
    );
    ui.click('[data-action="navigate"][data-view="sources"]');
    ui.click('[data-action="new-source"]');
    ui.field("#new-source-name", "Saved files");
    ui.field("#new-source-location", "./saved");
    ui.click('[data-action="confirm-source"]');
    manage(ui, "namespaces");
    assert.equal(
      ui.get('[data-action="structure-delete"][data-id="' + ns.id + '"]')
        .disabled,
      true,
    );
  });

  test("a stale design workspace cannot overwrite a newer saved pipeline in the namespace", (t) => {
    const ui = workspace(t),
      first = structure(ui),
      second = addStructure(
        ui,
        "workspaces",
        "Revision comparison",
        first.activeNamespaceId,
      );
    openStructure(ui, "workspaces", second.id);
    ui.field(
      "#sql-editor",
      "SELECT isin FROM EnrichedHoldings LIMIT 1",
      "input",
    );
    chooseWorkspace(ui, first.activeWorkspaceId);
    savePipeline(ui);
    const version = ui.saved().version;
    chooseWorkspace(ui, second.id);
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.match(
      ui.get('[role="dialog"]').textContent,
      /Another design workspace saved a newer revision/,
    );
    assert.equal(
      ui
        .saved()
        .definitions.find(
          (item) =>
            item.id ===
            first.sessions[first.activeWorkspaceId].contexts[
              first.activeNamespaceId
            ].draft.pipelineId,
        ).version,
      version,
    );
      ui.field("#save-name", "Separate revision");
      ui.click('[data-action="save-copy"]');
      assert.equal(ui.saved().version, 1);
      assert.equal(ui.saved().name, "Separate revision");
      assert.equal(ui.saved().sql, "SELECT isin FROM EnrichedHoldings LIMIT 1");
  });

  test("catalogue retains cards and adds list view, collapsible categories, global search, and persistent preferences", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.ok(ui.d.querySelector(".provider-card"));
    assert.ok(ui.d.querySelector('details[data-catalogue-group="Files"]'));
    let panel = ui.get('details[data-catalogue-group="Files"]');
    panel.open = false;
    panel.dispatchEvent(new ui.w.Event("toggle"));
    assert.equal(
      ui.d.querySelector(
        'details[data-catalogue-group="Files"] .provider-card',
      ),
      null,
    );
    ui.click('[data-action="catalogue-mode"][data-mode="list"]');
    assert.equal(ui.get('details[data-catalogue-group="Files"]').open, false);
    assert.equal(ui.d.querySelector(".provider-card"), null);
    ui.field("#provider-search", "Files", "input");
    assert.equal(ui.get('details[data-catalogue-group="Files"]').open, true);
    assert.ok(
      ui.d.querySelector('table[aria-label="Catalogue Files"] tbody tr'),
    );
    ui.field("#provider-search", "", "input");
    panel = ui.get('details[data-catalogue-group="Files"]');
    panel.open = true;
    panel.dispatchEvent(new ui.w.Event("toggle"));
    ui.field("#catalogue-connector", "CSV");
    assert.doesNotMatch(
      ui.get("#provider-directory").textContent,
      /Reference\.Instruments/,
    );
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="providers"]');
    assert.equal(
      reload
        .get('[data-action="catalogue-mode"][data-mode="list"]')
        .getAttribute("aria-pressed"),
      "true",
    );
    assert.equal(reload.get("#catalogue-connector").value, "CSV");
    assert.equal(
      reload.get('details[data-catalogue-group="Files"]').open,
      true,
    );
    await wait(10);
  });

  test("catalogue renders bounded category pages and searches beyond the current page for thousands of entries", (t) => {
    const providers = Array.from({ length: 1200 }, (_, index) => ({
      ...D.providers.find(
        (item) => item.kind === "Reader" && item.format === "JSON",
      ),
      id: "bulk-" + index,
      name: "Files.Entry" + String(index).padStart(4, "0"),
      description: "Directory entry " + index,
    }));
    const ui = workspace(t, JSON.stringify({ providers }));
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.equal(ui.d.querySelectorAll(".provider-card").length, 50);
    assert.match(ui.get("#catalogue-match-count").textContent, /1200/);
    ui.click('[data-action="catalogue-mode"][data-mode="list"]');
    assert.equal(
      ui.d.querySelectorAll('table[aria-label="Catalogue Files"] tbody tr')
        .length,
      50,
    );
    ui.click('[data-action="catalogue-page"][data-page="2"]');
    assert.match(
      ui.get(".catalogue-pagination").textContent,
      /Showing 51–100 of 1200/,
    );
    assert.match(
      ui.get('table[aria-label="Catalogue Files"]').textContent,
      /Files\.Entry0050/,
    );
    ui.field("#provider-search", "Entry1199", "input");
    assert.equal(
      ui.d.querySelectorAll('table[aria-label="Catalogue Files"] tbody tr')
        .length,
      1,
    );
    assert.match(
      ui.get('table[aria-label="Catalogue Files"]').textContent,
      /Files\.Entry1199/,
    );
    ui.click('[data-action="config-provider"][data-id="bulk-1199"]');
    assert.equal(ui.get("#provider-name").value, "Files.Entry1199");
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#provider-name").value, "Files.Entry1199");
  });

  test("guided setup survives a reload at each of the six steps without duplicate resources", async (t) => {
    let ui = workspace(t);
    const pause = step => {
      assert.match(ui.get(".setup-bar").textContent, new RegExp("Step " + step + " of 6"));
      ui.click('.setup-bar [data-action="setup-pause"]');
      ui = workspace(t, ui.stored());
      ui.click('.setup-bar [data-action="setup-step"]');
      assert.match(ui.get(".setup-bar").textContent, new RegExp("Step " + step + " of 6"));
    };
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="setup-start"]');
    pause(1);
    newReader(ui, "JSON", "Files.Resume");
    pause(2);
    assert.equal(ui.get("#provider-name").value, "Files.Resume");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    ui.click('.next-step [data-action="bind-provider"]');
    ui.field("#binding-name", "ResumedInput");
    pause(3);
    assert.equal(ui.get("#binding-name").value, "ResumedInput");
    ui.click('[data-action="confirm-binding"]');
    pause(4);
    ui.click('.setup-bar [data-step="5"]');
    ui.field("#binding-param-0", "resumed.json");
    pause(5);
    assert.equal(ui.get("#binding-param-0").value, "resumed.json");
    ui.click('[data-action="config-save"]');
    pause(6);
    ui.click('.setup-bar [data-action="run-pipeline"]');
    await finishPreview(ui);
    ui.click('.setup-bar [data-action="save-version"]');
    ui.field("#save-name", "Resumed transfer");
    ui.click('[data-action="confirm-save"]');
    assert.equal(ui.saved().bindings.length, 1);
    assert.equal(ui.saved().providers.filter(p => p.name === "Files.Resume").length, 1);
    assert.equal(ui.saved().definitions.filter(d => d.name === "Resumed transfer").length, 1);
    assert.equal(ui.saved().version, 1);
  });

  test("guided setup remembers the most recent input and lets the user select either binding", (t) => {
    let ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="setup-start"]');
    const first = bindProvider(ui, "instruments-reader", "FirstInput");
    ui.click('.setup-bar [data-step="1"]');
    const second = bindProvider(ui, "instruments-reader", "SecondInput");
    assert.equal(ui.get("#setup-input").value, second);
    ui.click('.setup-bar [data-step="3"]');
    assert.equal(ui.get("#binding-name").value, "SecondInput");
    ui.click('[data-action="confirm-binding"]');
    ui.field("#setup-input", first);
    ui.click('.setup-bar [data-action="setup-pause"]');
    ui = workspace(t, ui.stored());
    ui.click('.setup-bar [data-action="setup-step"]');
    assert.equal(ui.get("#setup-input").value, first);
    ui.click('.setup-bar [data-step="5"]');
    ui.click('[data-action="config-save"]');
    assert.equal(ui.get("#setup-input").options.length, 2);
    ui.click('.setup-bar [data-step="3"]');
    assert.equal(ui.get("#binding-name").value, "FirstInput");
  });

  test("guided setup protects parked edits through cancel, reload, resume and explicit discard", (t) => {
    let ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="validate"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    ui.field('[data-config-list="rules"][data-index="3"][data-key="operation"]', "min");
    const field = '[data-config-list="rules"][data-index="3"][data-key="value"]';
    ui.field(field, "1000000");
    ui.click('.inline-apply [data-action="config-save"]');
    ui.click('[data-action="park-edits"]');
    ui.click('[data-action="setup-start"]');
    assert.match(ui.get('[role="dialog"]').textContent, /unapplied stage edits/);
    key(ui, { key: "Escape" });
    ui = workspace(t, ui.stored());
    ui.click('[data-action="setup-start"]');
    ui.click('[role="dialog"] [data-action="resume-edits"]');
    assert.equal(ui.get(field).value, "1000000");
    ui.click('.inline-apply [data-action="config-save"]');
    ui.click('[data-action="park-edits"]');
    ui.click('[data-action="setup-start"]');
    ui.click('[data-action="discard-parked"]');
    assert.match(ui.get(".setup-bar").textContent, /Step 1/);
    assert.equal(ui.d.querySelector('[data-action="resume-edits"]'), null);
  });

  test("typing SQL updates dependencies without losing focus, including unresolved SQL", (t) => {
    const ui = workspace(t), editor = ui.get("#sql-editor");
    editor.focus();
    ui.field("#sql-editor", "SELECT * FROM Instruments", "input");
    assert.equal(ui.get("[data-stage-inputs]").textContent, "Instruments");
    assert.equal(ui.d.activeElement, editor);
    ui.field("#sql-editor", "SELECT * FROM", "input");
    assert.equal(ui.get("[data-stage-inputs]").textContent, "Unresolved SQL");
    ui.field("#sql-editor", D.sql, "input");
    assert.equal(ui.get("[data-stage-inputs]").textContent, "EnrichedHoldings + FxRates");
  });

  test("a reusable query reviews unsaved SQL and restores the query and parameter after Apply", (t) => {
    const ui = workspace(t);
    const custom = D.sql.replace("h.units >= ?", "h.units > ?");
    ui.field("#sql-editor", custom, "input");
    ui.field('[name="minimum-units"]', "23");
    const tab = name => ui.click('[data-action="editor-mode"][data-mode="' + name + '"]');
    const load = () => ui.field('[data-config-setting="reuseDefinitionId"]', "exposure-query");
    tab("inputs");
    load();
    assert.match(ui.get('[role="dialog"]').textContent, /Calculate exposure.*Portfolio exposure.*minimumUnits/s);
    key(ui, { key: "Escape" });
    tab("sql");
    assert.equal(ui.get("#sql-editor").value, custom);
    tab("inputs");
    load();
    ui.click('[data-action="confirm-replacement"]');
    ui.click('.inline-apply [data-action="config-save"]');
    tab("sql");
    assert.equal(ui.get("#sql-editor").value, D.sql);
    ui.click('[data-action="undo-edit"]');
    assert.equal(ui.get("#sql-editor").value, custom);
    assert.equal(ui.get('[name="minimum-units"]').value, "23");
  });

  for (const [format, output, rowCount] of [
    ["JSON", "XML", 10], ["XML", "CSV", 2], ["JDBC", "JSON", 12],
    ["HTTP JSON", "JDBC", 6], ["View", "JSON", 12],
  ]) {
    test("guided setup previews " + format + " to " + output + " and saves the pinned design", async (t) => {
      const ui = workspace(t);
      if (format === "JDBC" || output === "JDBC") addJdbcConnection(ui);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="setup-start"]');
      if (format === "View") {
        bindProvider(ui, "exposure-view", "Entries");
      } else {
        newReader(ui, format, "Samples.Guided");
        ui.click('[data-action="config-example"]');
        ui.click('[data-action="config-analyze"]');
        ui.click('[data-action="config-save"]');
        ui.click('.next-step [data-action="bind-provider"]');
        ui.field("#binding-name", "Entries");
        ui.click('[data-action="confirm-binding"]');
      }
      assert.match(ui.get(".setup-bar").textContent, /Step 4/);
      ui.click('.setup-bar [data-step="5"]');
      if (output !== "JSON") ui.field('[data-config-setting="format"]', output);
      if (output === "JDBC") {
        ui.field("#config-connection", ui.saved().connections.find(c => c.connector === "JDBC").id);
        ui.click('[data-action="config-destination-from-input"]');
      } else ui.field("#binding-param-0", "prepared." + output.toLowerCase());
      ui.click('[data-action="config-section"][data-section="preview"]');
      const prepared = ui.get(".config-serialized").textContent;
      if (output === "JSON") assert.equal(JSON.parse(prepared).length, rowCount);
      if (output === "XML") assert.equal(new DOMParser().parseFromString(prepared, "application/xml").querySelectorAll("record").length, rowCount);
      if (output === "CSV") assert.equal(prepared.trim().split("\n").length, rowCount + 1);
      if (output === "JDBC") assert.match(prepared, /positions/i);
      ui.click('[data-action="config-save"]');
      ui.click('.setup-bar [data-action="run-pipeline"]');
      await finishPreview(ui);
      assert.equal(ui.rows(), rowCount);
      assert.match(ui.get(".results-card").textContent, /Destination unchanged/);
      ui.click('.setup-bar [data-action="save-version"]');
      ui.field("#save-name", "Guided " + format);
      ui.click('[data-action="confirm-save"]');
      const design = ui.saved();
      assert.equal(design.version, 1);
      assert.equal(design.bindings.length, 1);
      assert.equal(design.bindings[0].providerVersion, 1);
      assert.equal(design.output.format, output);
      assert.equal(design.output.mode, output === "JDBC" ? "APPEND" : "CREATE_NEW");
      assert.equal(design.runs[0].kind, "Preview");
    });
  }

    test("guided setup resumes with a pinned reader, prepares JSON and creates just one v1", async (t) => {
      let ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="setup-start"]');
      bindProvider(ui, "instruments-reader", "InstrumentsInput");
      const count = () => ui.saved().definitions.filter(d => d.kind === "Pipeline").length;
      const initial = count();
      assert.match(ui.get(".setup-bar").textContent, /Step 4/);
      assert.equal(ui.saved().version, 0);
      ui.click('[data-action="setup-pause"]');
      ui = workspace(t, ui.stored());
      ui.click('.setup-bar [data-action="setup-step"]');
      assert.equal(count(), initial);
      const currentDraft = () => {
        const m = ui.saved().structure;
        return m.sessions[m.activeWorkspaceId].contexts[m.activeNamespaceId].draft;
      };
      assert.equal(currentDraft().bindings.length, 1);
      ui.click('.setup-bar [data-step="5"]');
      ui.click('[data-action="config-save"]');
      assert.equal(currentDraft().output.format, "JSON");
      assert.equal(currentDraft().output.mode, "CREATE_NEW");
      ui.click('.setup-bar [data-action="run-pipeline"]');
      await finishPreview(ui);
      assert.match(ui.get(".setup-bar").textContent, /Create pipeline v1/, ui.get(".results-card").textContent.slice(0,500) + ui.get(".setup-bar").textContent);
      ui.click('.setup-bar [data-action="save-version"]');
      ui.field("#save-name", "Guided instruments");
      ui.click('[data-action="confirm-save"]');
      ui = workspace(t, ui.stored());
      assert.equal(count(), initial + 1);
      assert.equal(ui.saved().version, 1);
      assert.equal(ui.d.querySelector(".setup-bar"), null);
    });

    test("the shared reader chooser opens CSV and pausing never stores sample text", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="setup-start"]');
      ui.click('[data-action="config-new-provider"]');
      ui.field('[data-config-field="format"]', "CSV");
      ui.field("#csv-provider-name", "Files.Pending");
      ui.field("#csv-source-text", "name\\nprivate-sample-763", "input");
      ui.click('[data-action="setup-pause"]');
      assert.doesNotMatch(ui.stored(), /private-sample-763/);
      const again = workspace(t, ui.stored());
      again.click('.setup-bar [data-action="setup-step"]');
      assert.equal(again.get("#csv-provider-name").value, "Files.Pending");
      assert.equal(again.get("#csv-source-text").value, "");
    });

  test("empty namespace has no phantom pipeline and can build a first saved pipeline from a configured reader", async (t) => {
    const ui = workspace(t),
      ns = addStructure(ui, "namespaces", "First pipeline");
    chooseNamespace(ui, ns.id);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.match(
      ui.get("#app").textContent,
      /No saved pipelines in this namespace/,
    );
    assert.equal(ui.get('[data-action="new-pipeline"]').disabled, true);
    ui.w.document.dispatchEvent(
      new ui.w.KeyboardEvent("keydown", {
        key: "s",
        ctrlKey: true,
        bubbles: true,
      }),
    );
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Readers.First");
    ui.click('[data-action="config-example"]');
    ui.field(
      '[data-config-field="raw"]',
      '[{"code":"private-772","price":22}]',
      "input",
    );
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers[0];
    ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#binding-name", "FirstInput");
    ui.click('[data-action="confirm-binding"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
    ui.click('[data-action="new-pipeline"]');
    ui.field("#new-pipeline-name", "First saved pipeline", "input");
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".config-error"), null);
    assert.equal(ui.saved().stages.length, 2);
    assert.equal(
      ui.saved().definitions.filter((item) => item.kind === "Pipeline").length,
      1,
    );
    assert.equal(ui.saved().namespaceId, ns.id);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.match(
      ui.get('table[aria-label="Saved pipelines"]').textContent,
      /First saved pipeline/,
    );
    const second = addStructure(ui, "workspaces", "Another session", ns.id);
    openStructure(ui, "workspaces", second.id);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.match(
      ui.get("#app").textContent,
      /Reload.*sample|source sample|Supply.*sample/i,
    );
  });

  test("engine and catalogue preferences recover per editing session while runtime settings remain namespace owned", (t) => {
    const ui = workspace(t),
      model = structure(ui),
      first = model.activeWorkspaceId,
      ns = model.activeNamespaceId;
    ui.field("#engine-select", "SQLite");
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="maxGeneratedRows"]', "321");
    ui.click('[data-action="config-save"]');
    const second = addStructure(ui, "workspaces", "DuckDB session", ns);
    openStructure(ui, "workspaces", second.id);
    assert.equal(ui.get("#engine-select").value, "DuckDB");
    assert.equal(Number(ui.saved().operationSettings.maxGeneratedRows), 321);
    chooseWorkspace(ui, first);
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#engine-select").value, "SQLite");
    assert.equal(
      Number(reload.saved().operationSettings.maxGeneratedRows),
      321,
    );
    const other = addStructure(reload, "namespaces", "Other settings");
    chooseNamespace(reload, other.id);
    assert.equal(reload.saved().operationSettings.maxGeneratedRows, 10000);
    chooseNamespace(reload, ns);
    assert.equal(
      Number(reload.saved().operationSettings.maxGeneratedRows),
      321,
    );
  });

  test("an open pipeline configuration cannot overwrite a revision saved by another design workspace", (t) => {
    const ui = workspace(t),
      model = structure(ui),
      first = model.activeWorkspaceId,
      ns = model.activeNamespaceId,
      pipelineId = ui.saved().pipelineId;
    const second = addStructure(ui, "workspaces", "Pipeline editor", ns);
    openStructure(ui, "workspaces", second.id);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="configure-pipeline"][data-id="' + pipelineId + '"]');
    ui.field("#new-pipeline-name", "Pending rename", "input");
    chooseWorkspace(ui, first);
    savePipeline(ui);
    const published = ui
      .saved()
      .definitions.find((item) => item.id === pipelineId);
    chooseWorkspace(ui, second.id);
    ui.click('[data-action="config-save"]');
    assert.match(
      ui.get(".config-error").textContent,
      /changed in another design workspace/,
    );
    assert.deepEqual(
      ui.saved().definitions.find((item) => item.id === pipelineId),
      published,
    );
  });
  // ---- Design 0.14 additions: engine selection, jobs, connection tests,
  // bundles and progress (FR012, FR031, FR039, FR040, FR042, FR046).

  test("automatic engine selection records its use case, shape and sizes", async (t) => {
    const ui = workspace(t);
    ui.field("#engine-select", "Automatic");
    assert.match(ui.get(".summary-items").textContent, /Earlier preview/);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.match(ui.get(".summary-items").textContent, /Automatic → SQLite \(SEL-04\)/);
    const run = ui.saved().runs[0];
    assert.equal(run.selection.mode, "Automatic");
    assert.equal(run.engine, "SQLite");
    assert.equal(run.selection.useCase, "SEL-04");
    assert.equal(run.selection.shape, "MULTI_JOIN");
    assert.ok(run.selection.records > 0 && run.selection.records <= 10000);
    assert.equal(run.selection.sizeMethod, "supplied-count");
    ui.click('[data-action="navigate"][data-view="runs"]');
    const latest = ui.get(".list-table tbody tr");
    assert.match(latest.textContent, /Preview.*Completed.*SQLite \(auto\)/s);
    latest.click();
    assert.match(ui.get("[data-engine-selection]").textContent, /Automatic: SEL-04.*selected SQLite.*MULTI_JOIN/s);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="workspace"]');
    assert.equal(reload.get("#engine-select").value, "Automatic");
  });

  test("functional design 0.15: the engine choice is saved with the pipeline and survives a reload", (t) => {
    const ui = workspace(t);
    ui.field("#engine-select", "SQLite");
    assert.match(ui.get("h1").parentElement.textContent, /Unsaved changes/);
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    const saved = ui.saved();
    const pipeline = saved.definitions.find((d) => d.id === saved.pipelineId);
    assert.equal(JSON.parse(pipeline.content).engine, "SQLite");
    const reload = workspace(t, ui.stored());
    assert.equal(reload.get("#engine-select").value, "SQLite");
  });

  test("functional design 0.15: readers carry no connection; bindings choose one", (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.NoConnection");
    assert.equal(ui.d.querySelector("#config-connection"), null);
    ui.field('[data-config-field="fileName"]', "rows.json");
    ui.field("#config-source-text", '[{"code":"A"}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers.find((p) => p.name === "Files.NoConnection");
    assert.ok(provider, "reader saved without a connection");
    assert.equal(Object.hasOwn(provider, "defaultConnection"), false);
    assert.equal(Object.hasOwn(provider.sourceConfiguration, "connectionId"), false);
    ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
    ui.click('[data-action="bind-provider"]');
    ui.field("#config-connection", "reference-files");
    ui.click('[data-action="confirm-binding"]');
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    const binding = ui.saved().bindings.find((b) => b.providerId === provider.id);
    assert.equal(binding.connectionId, "reference-files");
  });

  test("functional design 0.15: a new pipeline asks to save or discard unsaved changes", (t) => {
    const ui = workspace(t);
    const pipelines = () =>
      ui.saved().definitions.filter((d) => d.kind === "Pipeline").length;
    const before = pipelines();
    ui.field("#panel-stage-name", "Calculate exposure (edited)");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    assert.match(ui.get('[role="dialog"]').textContent, /Save or discard your changes/);
    ui.click('[data-action="discard-pipeline-draft"]');
    assert.match(ui.get("h1").textContent, /Configure pipeline/);
    ui.click('[data-action="config-back"]');
    assert.equal(ui.get("#panel-stage-name").value, "Calculate exposure");
    ui.field("#panel-stage-name", "Calculate exposure (kept)");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="new-pipeline"]');
    ui.click('[data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.match(ui.get("h1").textContent, /Configure pipeline/);
    assert.equal(pipelines(), before, "no extra pipeline definition is stored");
  });

  test("functional design 0.15: renaming a result rewrites later SQL through the parser and shows it", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="join"]');
    ui.field("#panel-stage-output", "CleanHoldings");
    const dialog = ui.get('[role="dialog"]').textContent;
    assert.match(dialog, /Queries updated/);
    assert.match(dialog, /FROM CleanHoldings AS h/);
    ui.click('[data-action="close-modal"]');
    ui.click('[data-action="select-stage"][data-id="query"]');
    const sql = ui.get("#sql-editor").value;
    assert.match(sql, /FROM CleanHoldings AS h/);
    assert.doesNotMatch(sql, /EnrichedHoldings/);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(ui.rows() > 0, true);
  });

  test("functional design 0.15: join defaults suggest editable prefixed names for collisions", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="join"]');
    ui.click('[data-action="config-section"][data-section="fields"]');
    const names = [
      ...ui.d.querySelectorAll('[data-config-list="projection"][data-key="name"]'),
    ].map((input) => input.value);
    assert.ok(names.includes("right_isin"));
    assert.ok(names.includes("name"));
    assert.equal(names.includes("instrument"), false);
  });

  test("functional design 0.15: catalogue names are unique regardless of letter case", (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "files.holdings");
    ui.field('[data-config-field="fileName"]', "rows.json");
    ui.field("#config-source-text", '[{"code":"A"}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /already exists/);
  });

  test("an explicit engine choice is recorded as explicit", async (t) => {
    const ui = workspace(t);
    ui.field("#engine-select", "DuckDB");
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.deepEqual(
      [ui.saved().runs[0].selection.mode, ui.saved().runs[0].engine],
      ["Explicit", "DuckDB"],
    );
  });

  test("only a matching full preview can qualify a draft for execution", async (t) => {
    const ui = workspace(t);
    const canRun = () => enabled(ui, '[data-action="execute-pipeline"]');
    assert.equal(canRun(), false);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.ok(canRun());
    ui.click('[data-action="sort-result"]');
    assert.ok(canRun());
    ui.field("#sql-editor", ui.get("#sql-editor").value + " ", "input");
    assert.equal(canRun(), false);
    assert.match(ui.get(".results-card").textContent, /Earlier preview/);
    assert.equal(enabled(ui, '[data-action="export-csv"]'), false);
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.equal(canRun(), false);
  });

  test("source caps apply independently to the three bound samples", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="previewLimit"]', "10");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.match(ui.get(".results-card").textContent, /Holdings 10 of 12.*Instruments 10 of 10.*FxRates 6 of 6/s);
    assert.match(ui.get(".results-card").textContent, /provisional/i);
  });

  test("executions run as background jobs, can be repeated, and are abandoned by a restart", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    ui.click('[data-action="execute-pipeline"]');
    ui.click('[data-action="confirm-execution"]');
    const submitted = ui.saved().runs[0];
    assert.equal(submitted.kind, "Execution");
    assert.equal(submitted.status, "Queued");
    assert.equal(submitted.principal, "demo.user");
    const deadline = Date.now() + 3000;
    while (ui.saved().runs[0].status !== "Completed" && Date.now() < deadline)
      await wait(25);
    const finished = ui.saved().runs[0];
    assert.equal(finished.status, "Completed");
    assert.equal(finished.destination, "Committed (simulated)");
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="new-pipeline"]');
      ui.field("#new-pipeline-name", "A different design");
      ui.click('[data-action="config-save"]');
      assert.equal(ui.saved().name, "A different design");
    ui.click('[data-action="navigate"][data-view="runs"]');
    ui.get(".list-table tbody tr").click();
    ui.click('[data-action="repeat-run"]');
    assert.match(ui.get('[role="dialog"]').textContent, /duplicate/i);
    ui.click('[data-action="confirm-execution"]');
    const repeat = ui.saved().runs[0];
      assert.equal(repeat.name, finished.name, "repeat pins the original design after opening another pipeline");
    assert.equal(repeat.repeatOf, finished.id);
    assert.equal(repeat.status, "Queued");
    // A reload stands in for the service instance stopping mid-job.
    const restarted = workspace(t, ui.stored());
    const abandoned = restarted.saved().runs[0];
    assert.equal(abandoned.id, repeat.id);
    assert.equal(abandoned.status, "Abandoned");
    assert.equal(abandoned.destination, "Not started");
    restarted.click('[data-action="navigate"][data-view="runs"]');
    assert.match(restarted.get(".list-table tbody tr").textContent, /Execution.*Abandoned/s);
    restarted.get(".list-table tbody tr").click();
    assert.match(restarted.get('[role="dialog"]').textContent, /repeat of/);
  });

  test("saved execution review and the Pipelines row agree when a different draft is open", (t) => {
    const ui = workspace(t);
    ui.field("#engine-select", "SQLite");
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field('[data-config-setting="format"]', "JSON");
    ui.field("#binding-param-0", "draft.json");
    ui.click('.inline-apply [data-action="config-save"]');
    asRole(ui, "Operator");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    const row = ui.get('tr[data-pipeline-id="daily-holdings"]');
    assert.match(row.textContent, /unsaved.*CSV.*DuckDB/s);
    row.querySelector('[data-action="run-saved"]').click();
    const review = ui.get('[role="dialog"]').textContent;
    assert.match(review, /Saved v3.*DuckDB.*ValidatedExposure.*holdings-enriched.csv/s);
    assert.doesNotMatch(review, /draft.json|SQLite/);
    ui.click('[data-action="confirm-execution"]');
    const run = ui.saved().runs[0];
    assert.equal(run.engine, "DuckDB");
    assert.equal(run.output, null);
    assert.equal(ui.saved().structure.sessions[ui.saved().structure.activeWorkspaceId]
      .contexts[ui.saved().structure.activeNamespaceId].draft.output.name, "draft.json");
  });

  test("an Operator cannot dirty the draft by changing the Workbench engine", (t) => {
    const ui = workspace(t);
    asRole(ui, "Operator");
    const previous = ui.stored();
    ui.field("#engine-select", "SQLite");
    assert.equal(ui.get("#engine-select").value, "DuckDB");
    assert.equal(ui.stored(), previous);
  });

  test("a saved execution cannot borrow missing SQL from the current pipeline", (t) => {
    const draft = workspace(t);
    const snapshot = draft.saved();
    const broken = {
      id: "missing-query", name: "Missing query", kind: "Pipeline", version: 1,
      content: JSON.stringify({
        pipelineId: "missing-query", version: 1, bindings: snapshot.bindings,
        stages: D.stages, output: snapshot.output,
      }),
    };
    const ui = workspace(t, JSON.stringify({ definitions: [...D.definitions, broken] }));
    asRole(ui, "Operator");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    const count = ui.saved().runs.length;
    ui.click('[data-action="run-saved"][data-id="missing-query"]');
    assert.match(ui.get("#toast-root").textContent, /Missing SQL for Calculate exposure/);
    assert.equal(ui.d.querySelector('[data-action="confirm-execution"]'), null);
    assert.equal(ui.saved().runs.length, count);
  });

  test("execution review keeps Ctrl+Enter local and reports sample limits and the actual dataset", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="config-runtime"]');
    ui.field('[data-config-setting="previewLimit"]', "10");
    ui.field('[data-config-setting="resultLimit"]', "4");
    ui.click('[data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    ui.click('[data-action="execute-pipeline"]');
    key(ui, { key: "Enter", ctrlKey: true });
    assert.equal(ui.d.querySelector(".progress-strip"), null, "shortcut must not preview behind the dialog");
    assert.match(ui.get(".modal").textContent, /ValidatedExposure.*Holdings 10 of 12.*Result capped at 4/s);
    ui.click('[data-action="confirm-execution"]');
    assert.equal(ui.saved().runs[0].kind, "Execution");
  });

  test("draft execution history retains the original target after restart without storing the query", async (t) => {
    const ui = workspace(t);
    ui.field("#sql-editor", D.sql.replace(">= ?", "> ?"), "input");
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.field("#binding-param-0", "checked.csv");
    ui.click('.inline-apply [data-action="config-save"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    ui.click('[data-action="execute-pipeline"]');
    ui.click('[data-action="confirm-execution"]');
    const run = ui.saved().runs[0];
    assert.doesNotMatch(JSON.stringify(run), /SELECT |"parameters"|"rows"|credential/i);
    const again = workspace(t, ui.stored());
    again.click('[data-action="navigate"][data-view="runs"]');
    again.get(".list-table tbody tr").click();
    assert.match(again.get(".modal").textContent, /Draft based on v3.*ValidatedExposure.*checked.csv.*CREATE_NEW/s);
    assert.match(again.get(".modal").textContent, /sample estimates/i);
    assert.equal(enabled(again, '[data-action="repeat-run"]'), false);
  });

  test("failed preview history locates the failing SQL step and distinguishes unstarted work", async (t) => {
    const ui = workspace(t);
    ui.field("#sql-editor", "SELECT * FROM MissingData WHERE units > ?", "input");
    ui.click('[data-action="select-stage"][data-id="output"]');
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.match(ui.get(".preview-strip").textContent, /Failed at Calculate exposure/);
    assert.doesNotMatch(ui.get(".results-summary").textContent, /ValidatedExposure|PortfolioExposure/);
    ui.click('[data-action="jump-error"]');
    assert.equal(ui.d.activeElement, ui.get("#sql-editor"));
    ui.field("#sql-editor", D.sql, "input");
    assert.match(ui.get(".preview-strip").textContent, /Earlier issue/);
    assert.equal(ui.saved().runs[0].output, null);
    assert.ok(ui.saved().runs[0].input > 0);
    ui.click('[data-action="navigate"][data-view="runs"]');
    ui.get(".list-table tbody tr").click();
    const detail = ui.get(".modal");
    assert.match(detail.textContent, /Full pipeline.*Draft based on v3/s);
    assert.deepEqual([...detail.querySelectorAll(".history-step small")].map(s => s.textContent),
      ["Completed", "Completed", "Completed", "Failed", "Not started", "Not started"]);
  });

  test("the seeded history includes an abandoned execution with an unknown outcome", (t) => {
    const ui = workspace(t);
    asRole(ui, "Operator");
    ui.click('[data-action="navigate"][data-view="runs"]');
    const row = [...ui.d.querySelectorAll(".list-table tbody tr")].find((r) =>
      /DEMO-1037/.test(r.textContent),
    );
    assert.ok(row, "abandoned seed run listed");
    assert.match(row.textContent, /Execution.*Abandoned.*Unknown/s);
    row.click();
    assert.equal(enabled(ui, '[data-action="repeat-run"]'), false);
    assert.equal(ui.w.getComputedStyle(ui.get("#toast-root .toast")).visibility, "hidden");
    assert.match(ui.get('[role="dialog"]').textContent, /unavailable/i);
    assert.match(ui.get(".modal").textContent, /check the destination.*duplicate/i);
    assert.doesNotMatch(ui.get(".modal").textContent, /repeat it from history/i);
  });

  test("connection settings validation is separate from an explicit, simulated live test", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="sources"]');
    ui.click('[data-action="new-source"]');
    ui.field("#new-source-name", "Rates API");
    ui.field("#new-source-format", "HTTP JSON");
    ui.field("#new-source-location", "https://example.invalid/rates");
    ui.click('[data-action="config-validate-connection"]');
    assert.equal(ui.d.querySelector("[data-connection-test]"), null, "validation runs no test");
    ui.click('[data-action="config-test-connection"]');
    assert.match(ui.get("[data-connection-test]").textContent, /UNREACHABLE/);
    ui.field("#new-source-location", "https://rates.example.com/v1");
    ui.click('[data-action="config-test-connection"]');
    assert.match(ui.get("[data-connection-test]").textContent, /REACHABLE.*handshake completed; no request sent/s);
    ui.click('[data-action="config-test-connection-get"]');
    assert.match(ui.get("[data-connection-test]").textContent, /GET returned 200; the body was not read/);
    ui.field("#new-source-format", "JDBC");
    assert.equal(ui.d.querySelector('[data-action="config-test-connection-get"]'), null);
  });

  test("a Viewer can inspect and expand the saved configuration without changing the open draft", (t) => {
    const ui = workspace(t);
    ui.field("#sql-editor", "SELECT * FROM Holdings", "input");
    ui.field("#role-select", "Viewer");
    const before = ui.stored();
    ui.click('[data-action="visualize"]');
    assert.match(ui.get(".uv-flow").textContent, /SELECT \* FROM Holdings/);
    assert.equal(ui.d.querySelector(".uv input, .uv textarea, .uv button, .uv select"), null);
    const summary = ui.get(".uv-flow summary");
    summary.focus();
    assert.equal(ui.d.activeElement, summary);
    summary.click();
    assert.ok(summary.parentElement.open);
    ui.click('[data-action="close-modal"]');
    assert.equal(ui.stored(), before);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    const saved = ui.stored();
    ui.click('[data-action="visualize"][data-id="daily-holdings"]');
    assert.match(ui.get(".uv-flow").textContent, /LEFT JOIN FxRates/);
    assert.equal(ui.stored(), saved);
  });

  test("a Workbench download runs without UI state and escapes file content in the visualizer", async (t) => {
    const ui = workspace(t), files = captureDownloads(t);
    ui.click('[data-action="versions"]');
    ui.click('[data-action="export-design"]');
    const text = await files[0].blob.text();
    const result = UnifyPipeline.run(text, {
      read({ provider }) {
        const fixture = D.sources.find(s => s.id === provider.fixtureId);
        return UnifyConfig.serialize(UnifyConfig.good(provider.columns, fixture.rows),
          { format: provider.format === "CSV" ? "CSV" : "JSON" });
      },
    });
    assert.equal(result.rows.length, 12);
    assert.equal(result.stages.length, 6);
    const doc = JSON.parse(text);
    doc.resources[0].name = "<img src=x>";
    const view = document.createElement("div");
    view.innerHTML = UnifyVisualizer.render(doc);
    assert.equal(view.querySelector("img"), null);
    assert.match(view.textContent, /<img src=x>/);
    assert.ok(doc.resources[0].content.operationSettings.maxInputRecords > 0);
  });

  test("bundle export and import reports name conflicts and imports only with new names", async (t) => {
    const ui = workspace(t);
    let exported = null;
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      exported = blob;
      return "blob:captured";
    };
    t.after(() => {
      URL.createObjectURL = createObjectURL;
    });
    ui.click('[data-action="versions"]');
    ui.click('[data-action="export-design"]');
    URL.createObjectURL = createObjectURL;
    const text = await exported.text();
    const bundle = JSON.parse(text);
    assert.equal(bundle.bundleVersion, 1);
    assert.ok(bundle.resources.some((r) => r.kind === "Pipeline"));
    assert.ok(bundle.resources.some((r) => r.kind === "Provider"));
    assert.ok(!/"rows"|"runs"/.test(text), "no records or run history in the bundle");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    const providersBefore = ui.saved().providers.length;
    const input = ui.get("#bundle-file");
    bundle.resources.find(r => r.kind === "Pipeline").content.operationSettings.maxGeneratedRows = 5432;
    Object.defineProperty(input, "files", {
      value: [new File([JSON.stringify(bundle)], "unify-bundle.json", { type: "application/json" })],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const deadline = Date.now() + 3000;
    while (!ui.d.querySelector("[data-bundle-rename]") && Date.now() < deadline) await wait(15);
    const renames = [...ui.d.querySelectorAll("[data-bundle-rename]")];
    assert.equal(renames.length, bundle.resources.length, "every resource clashes in its own namespace");
    ui.click('[data-action="confirm-bundle-import"]');
    assert.match(ui.get("#modal-error").textContent, /Nothing was imported/);
    assert.equal(ui.saved().providers.length, providersBefore);
    renames[0].value = renames[0].dataset.bundleRename.split(":").slice(1).join(":") + " (imported)";
    ui.click('[data-action="confirm-bundle-import"]');
    assert.match(ui.get("#modal-error").textContent, /Nothing was imported/, "a partial rename still rejects");
    for (const field of ui.d.querySelectorAll("[data-bundle-rename]"))
      field.value = field.dataset.bundleRename.split(":").slice(1).join(":") + " (imported)";
    ui.click('[data-action="confirm-bundle-import"]');
    const saved = ui.saved();
    const pipeline = saved.definitions.find((d) => d.kind === "Pipeline" && / \(imported\)$/.test(d.name));
    assert.ok(pipeline, "pipeline imported under its new name");
    assert.equal(saved.providers.length, providersBefore + bundle.resources.filter((r) => r.kind === "Provider").length);
    const providerIds = new Set(saved.providers.map((p) => p.id));
    for (const binding of JSON.parse(pipeline.content).bindings)
      if (binding.providerId) assert.ok(providerIds.has(binding.providerId), "references remapped to imported providers");
    const schema = saved.definitions.find(d => d.name === "Holdings input schema (imported)");
    const reader = saved.providers.find(p => p.name === "Files.Holdings (imported)");
    assert.equal(reader.dependencies[0].id, schema.id);
    ui.click('[data-action="open-pipeline"][data-id="' + pipeline.id + '"]');
    ui.field("#sql-editor", "SELECT * FROM Holdings", "input");
    const reopened = workspace(t, ui.stored());
    assert.equal(reopened.get("#sql-editor").value, "SELECT * FROM Holdings");
    assert.equal(reopened.saved().pipelineId, pipeline.id);
    assert.equal(reopened.saved().operationSettings.maxGeneratedRows, 5432);
    const structure = reopened.saved().structure;
    assert.equal(structure.namespaceData[structure.activeNamespaceId].operationSettings.maxGeneratedRows, 10000);
  });

  // ---- Simulated sign-in and roles (FR044, FR045).
  const enabled = (ui, selector) => {
    const el = ui.get(selector);
    return !el.disabled && !el.classList.contains("denied");
  };
  const asRole = (ui, role) => ui.field("#role-select", role);

  test("Save version by click and keyboard follows the active role", t => {
    const ui = workspace(t);
    for (const role of ["Administrator", "Operator", "Publisher", "Editor", "Viewer"]) {
      asRole(ui, role);
      const edit = ["Administrator", "Publisher", "Editor"].includes(role);
      for (const keyboard of [false, true]) {
        const before = ui.stored();
        if (keyboard) key(ui, { key: "s", ctrlKey: true });
        else ui.click('[data-action="save-version"]');
        assert.equal(!!ui.d.querySelector("#save-name"), edit, role);
        if (edit) key(ui, { key: "Escape" });
        else assert.ok(before === ui.stored(), role + " cannot save");
      }
    }
    ui.click('[data-action="sign-out"]');
    const before = ui.stored();
    const button = ui.d.createElement("button");
    button.dataset.action = "save-version";
    ui.get("#main-content").append(button);
    button.click();
    key(ui, { key: "s", ctrlKey: true });
    assert.equal(ui.d.querySelector(".modal"), null);
    assert.ok(before === ui.stored());
  });

  test("Viewer field events and Enter on a restricted row leave the draft unchanged", t => {
    const ui = workspace(t);
    asRole(ui, "Viewer");
    const before = ui.stored();
    ui.field("#sql-editor", "SELECT 999", "input");
    const row = ui.d.createElement("tr");
    row.dataset.action = "save-version";
    ui.get("#main-content").append(row);
    key(ui, { key: "Enter" }, row);
    assert.equal(ui.d.querySelector(".modal"), null);
    assert.ok(before === ui.stored());
    asRole(ui, "Editor");
    assert.equal(ui.get("#sql-editor").value, D.sql);
  });

  test("a replacement reviewed before a SQL edit cannot overwrite the newer query", t => {
    const ui = workspace(t);
    ui.click('[data-action="reset-query"]');
    const sql = "SELECT 42 AS answer";
    ui.field("#sql-editor", sql, "input");
    const before = ui.stored();
    ui.click('[data-action="confirm-replacement"]');
    assert.equal(ui.get("#sql-editor").value, sql);
    assert.ok(before === ui.stored());
  });

  for (const publication of ["provider", "view"]) {
    test("an Editor cannot finish a Publisher's " + publication + " save by shortcut or click", t => {
      const ui = workspace(t);
      asRole(ui, "Publisher");
      if (publication === "provider") {
        newReader(ui, "JSON", "Files.Reviewed");
        ui.field('[data-config-field="fileName"]', "sample.json");
        ui.field("#config-source-text", '[{"count":1}]', "input");
        ui.click('[data-action="config-analyze"]');
      } else {
        ui.click('[data-action="navigate"][data-view="catalog"]');
        ui.click('[data-action="definition"][data-id="exposure-query"]');
        ui.click('[data-action="publish-view"]');
        ui.field("#definition-name", "Views.Reviewed");
        ui.click('[data-action="config-section"][data-section="preview"]');
      }
      const save = '[data-action="config-save"]';
      assert.ok(enabled(ui, save));
      asRole(ui, "Editor");
      const before = ui.stored();
      key(ui, { key: "s", ctrlKey: true });
      assert.ok(before === ui.stored(), "Ctrl+S must not publish after a downgrade");
      assert.ok(ui.get(save).disabled);
      assert.match(ui.get(save).title, /needs Publisher, Administrator/);
      ui.get(save).disabled = false;
      ui.click(save);
      assert.ok(before === ui.stored(), "recheck even if the button was enabled");
      assert.match(ui.get(".toast").textContent, /Editor role cannot/);
    });
  }

  test("a Viewer can discover and inspect but cannot edit, preview, execute or administer", (t) => {
    const ui = workspace(t);
    asRole(ui, "Viewer");
    assert.match(ui.get("[data-role-notice]").textContent, /Viewer.*Not available: editing; previewing; executing/s);
    assert.equal(enabled(ui, '[data-action="run-pipeline"]'), false);
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false);
    assert.equal(enabled(ui, '[data-action="save-version"]'), false);
    assert.equal(ui.get("#sql-editor").disabled, true);
    assert.equal(ui.get("#engine-select").disabled, true);
    assert.match(ui.get('[data-action="run-pipeline"]').title, /needs Editor, Publisher, Administrator/);
    // Inspection still works.
    ui.click('[data-action="navigate"][data-view="runs"]');
    ui.get(".list-table tbody tr").click();
    assert.ok(ui.get('[role="dialog"]'));
    ui.click('[data-action="close-modal"]');
    // Keyboard shortcuts are denied too, and change nothing.
    const runsBefore = ui.saved().runs.length;
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.d.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    ui.d.body.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    assert.equal(ui.d.querySelector(".progress-strip"), null);
    assert.match(ui.get(".toast").textContent, /Viewer role cannot do this.*Nothing was changed/);
    assert.equal(ui.saved().runs.length, runsBefore);
  });

  test("an Editor can edit and preview but cannot execute, publish or administer", (t) => {
    const ui = workspace(t);
    asRole(ui, "Editor");
    assert.equal(enabled(ui, '[data-action="run-pipeline"]'), true);
    assert.equal(enabled(ui, '[data-action="save-version"]'), true);
    assert.equal(ui.get("#sql-editor").disabled, false);
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false);
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.equal(enabled(ui, '[data-action="register-provider"]'), false);
    assert.equal(enabled(ui, '[data-action="config-new-provider"]'), false);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.equal(enabled(ui, '[data-action="import-bundle"]'), false);
    assert.equal(enabled(ui, '[data-action="new-pipeline"]'), true);
    ui.click('[data-action="manage-structure"][data-kind="organisations"]');
    assert.ok(ui.d.querySelectorAll('[data-action="structure-new"]').length > 0);
    for (const button of ui.d.querySelectorAll('[data-action="structure-new"]'))
      assert.equal(button.disabled, true);
  });

  test("a Publisher can also register providers and import bundles, but not execute", (t) => {
    const ui = workspace(t);
    asRole(ui, "Publisher");
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false);
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.equal(enabled(ui, '[data-action="register-provider"]'), true);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.equal(enabled(ui, '[data-action="import-bundle"]'), true);
  });

  test("an Operator can execute and repeat runs but cannot edit or preview", async (t) => {
    const ui = workspace(t);
    asRole(ui, "Operator");
    assert.equal(enabled(ui, '[data-action="run-pipeline"]'), false);
    assert.equal(ui.get("#sql-editor").disabled, true);
    assert.equal(ui.get("#engine-select").disabled, true, "the draft engine is an edit, saved execution uses the saved engine");
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), true);
    ui.click('[data-action="execute-pipeline"]');
    ui.click('[data-action="confirm-execution"]');
    assert.equal(ui.saved().runs[0].kind, "Execution");
    const deadline = Date.now() + 3000;
    while (ui.saved().runs[0].status !== "Completed" && Date.now() < deadline) await wait(25);
    ui.click('[data-action="navigate"][data-view="runs"]');
    ui.get(".list-table tbody tr").click();
    assert.equal(enabled(ui, '[data-action="repeat-run"]'), true);
  });

  test("an Administrator can use every action, including structure management", (t) => {
    const ui = workspace(t);
    asRole(ui, "Administrator");
    assert.equal(ui.d.querySelector("[data-role-notice]"), null);
    assert.equal(enabled(ui, '[data-action="run-pipeline"]'), true);
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false, "a stage sample is not a full preview");
    ui.click('[data-action="manage-structure"][data-kind="organisations"]');
    assert.equal(ui.d.querySelector('[data-action="structure-new"]').disabled, false);
  });

  test("signing out shows the sign-in page; signing in records the principal and persists the role", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="sign-out"]');
    assert.match(ui.get("h1").textContent, /Sign in to Unify/);
    assert.equal(ui.d.querySelector(".shell"), null);
    assert.equal(ui.saved().session, null);
    const signedOut = workspace(t, ui.stored());
    assert.match(signedOut.get("h1").textContent, /Sign in to Unify/, "sign-out survives a reload");
    signedOut.field("#sign-in-name", "Jane Doe");
    signedOut.field("#sign-in-role", "Operator");
    signedOut.click('[data-action="sign-in"]');
    assert.match(signedOut.get("[data-session-user]").textContent, /Jane Doe/);
    assert.equal(signedOut.get("#role-select").value, "Operator");
    signedOut.click('[data-action="execute-pipeline"]');
    signedOut.click('[data-action="confirm-execution"]');
    assert.equal(signedOut.saved().runs[0].principal, "jane.doe");
    const reloaded = workspace(t, signedOut.stored());
    assert.equal(reloaded.get("#role-select").value, "Operator");
    assert.match(reloaded.get("[data-session-user]").textContent, /Jane Doe/);
  });

  test(
    "the automated demo passes every scenario on its own data and leaves saved data untouched",
    { timeout: 120000 },
    async (t) => {
      let before = null;
      try {
        before = localStorage.getItem(STORAGE);
      } catch (_) {
        /* storage may be unavailable */
      }
      t.after(() => window.UnifyDemo.close());
      const results = await window.UnifyDemo.run({ speed: 0.03 });
      assert.equal(results.length, window.UnifyDemo.scenarios.length, "every scenario ran");
      const failures = [];
      for (const r of results) {
        if (r.error) failures.push(r.title + " · " + r.error);
        else if (!r.checks.length) failures.push(r.title + " made no checks");
        for (const c of r.checks)
          if (!c.pass) failures.push(r.title + " › " + c.label + (c.note ? " (" + c.note + ")" : ""));
      }
      assert.equal(failures.length, 0, failures.join("\n"));
      const published = JSON.parse(document.getElementById("demo-results").dataset.results);
      assert.equal(published.length, results.length, "results published as data");
      let after = null;
      try {
        after = localStorage.getItem(STORAGE);
      } catch (_) {
        /* storage may be unavailable */
      }
      assert.equal(after, before, "the browser's saved data is untouched");
      assert.equal(document.querySelector(".demo-shield"), null, "the shield is removed");
      assert.equal(document.getElementById("app").innerHTML, "", "no demo instance left running");
    },
  );

  test(
    "the demo waits for a running execution, then reopens the page's app from its own saved state",
    { timeout: 60000 },
    async (t) => {
      const store = memoryStorage();
      let page = window.UnifyApp.start({
        storage: store,
        jobTiming: { running: 20000, publishing: 20000, completed: 20000 },
      });
      window.UnifyApp.page = page;
      t.after(() => {
        window.UnifyApp.page?.stop();
        window.UnifyApp.page = null;
        window.UnifyDemo.close();
      });
      document.querySelector('[data-action="run-pipeline"]').click();
      await finishPreview({ d: document });
      document.querySelector('[data-action="execute-pipeline"]').click();
      document.querySelector('[data-action="confirm-execution"]').click();
      assert.equal(page.hasActiveJobs(), true);
        const blockedLesson = window.UnifyDemo.learn("watch", .01);
        assert.match(blockedLesson.error, /execution to finish/);
        assert.equal(document.querySelector("#lesson"), null);
      const blocked = await window.UnifyDemo.run({ ids: ["catalogue"], speed: 0.03 });
      assert.deepEqual(blocked, []);
      assert.match(document.getElementById("demo-caption").textContent, /Wait for your execution/);
      assert.equal(window.UnifyApp.page, page, "the page's app keeps running");
      page.stop();
      page = window.UnifyApp.start({ storage: store });
      window.UnifyApp.page = page;
      document.querySelector('[data-action="navigate"][data-view="runs"]').click();
      const results = await window.UnifyDemo.run({ ids: ["catalogue"], speed: 0.03 });
      assert.equal(results.length, 1);
      assert.equal(results[0].error, "");
      assert.notEqual(window.UnifyApp.page, page, "a fresh page app was started");
      assert.equal(window.UnifyApp.page.options.storage, store, "with the page's own storage");
      assert.match(
        document.querySelector(".global-header").textContent,
        /Run history/,
        "reopened on the page that was open",
      );
    },
  );

  test("data browser categories collapse, survive a restart and open for matches while searching", (t) => {
    const ui = workspace(t);
    const group = (app, name) =>
      app.d.querySelector('#explorer-items details[data-browser-group="' + name + '"]');
    let files = group(ui, "Files");
    assert.equal(files.open, true);
    assert.match(files.querySelector("summary").textContent, /Files\s*\d+/);
    assert.ok(files.querySelector(".provider-tree-item"));
    files.open = false;
    files.dispatchEvent(new ui.w.Event("toggle"));
    files = group(ui, "Files");
    assert.equal(files.querySelector(".provider-tree-item"), null, "a collapsed category renders no entries");
    assert.match(files.querySelector("summary").textContent, /Files\s*\d+/, "the count stays visible");
    assert.ok(group(ui, "Reference").querySelector(".provider-tree-item"), "other categories stay open");
    // A search opens every category with matches; clearing it restores the collapsed state.
    ui.field("#source-search", "Holdings", "input");
    assert.equal(group(ui, "Files").open, true);
    assert.match(group(ui, "Files").textContent, /Holdings/);
    ui.field("#source-search", "", "input");
    assert.equal(group(ui, "Files").open, false);
    // Kept separately from the Catalogue page's categories.
    ui.click('[data-action="navigate"][data-view="providers"]');
    assert.equal(ui.get('details[data-catalogue-group="Files"]').open, true);
    const reload = workspace(t, ui.stored());
    // The restart reopens on Catalogue; the data browser is on the workbench.
    reload.click('[data-action="navigate"][data-view="workspace"]');
    assert.equal(group(reload, "Files").open, false, "the collapsed state survives a restart");
    files = group(reload, "Files");
    files.open = true;
    files.dispatchEvent(new reload.w.Event("toggle"));
    assert.ok(group(reload, "Files").querySelector(".provider-tree-item"));
  });

  test("connections offer a list view that filters, persists and is available to a Viewer", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="sources"]');
    assert.ok(ui.d.querySelector(".connection-card"), "cards are the default");
    ui.click('[data-action="connection-mode"][data-mode="list"]');
    assert.equal(ui.d.querySelector(".connection-card"), null);
    const table = ui.get('table[aria-label="Connections"]');
    assert.deepEqual(
      [...table.querySelectorAll("th")].map((th) => th.textContent.trim()),
      ["Name", "Connector", "Endpoint", "Credential reference", "Actions"],
    );
    assert.equal(table.querySelectorAll("tbody tr").length, ui.saved().connections.length);
    ui.field("#sources-filter", "rates", "input");
    assert.equal(ui.d.querySelectorAll('table[aria-label="Connections"] tbody tr').length, 1);
    assert.match(ui.get('table[aria-label="Connections"]').textContent, /Rates service.*workspace\/rates-reader/s);
    ui.click('table[aria-label="Connections"] [data-action="connection-detail"]');
    // Inspect opens the connection's full-page configuration.
    assert.match(ui.get("h1").textContent, /Configure connection/);
    assert.equal(ui.get("#new-source-name").value, "Rates service");
    ui.click('[data-action="navigate"][data-view="sources"]');
    ui.field("#sources-filter", "no such connection", "input");
    assert.match(ui.get("#source-grid").textContent, /No matching connections/);
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="sources"]');
    assert.ok(reload.d.querySelector('table[aria-label="Connections"]'), "the list choice survives a restart");
    asRole(reload, "Viewer");
    reload.click('[data-action="navigate"][data-view="sources"]');
    reload.click('[data-action="connection-mode"][data-mode="cards"]');
    assert.ok(reload.d.querySelector(".connection-card"), "a Viewer can switch views");
  });

  test("the organisations tree shows namespace and workspace branches and opens across organisations", (t) => {
    const ui = workspace(t);
    const first = structure(ui),
      firstOrg = first.activeOrganisationId,
      firstWorkspace = first.activeWorkspaceId,
      sandbox = addStructure(ui, "namespaces", "Sandbox"),
      other = addStructure(ui, "organisations", "Second organisation"),
      model = structure(ui),
      otherNamespace = model.namespaces.find((ns) => ns.organisationId === other.id);
    manage(ui, "organisations");
    const tree = ui.get('ul.structure-tree[role="tree"]');
    assert.equal(tree.children.length, model.organisations.length);
    const firstNode = [...tree.children].find((li) =>
      li.querySelector('[data-action="structure-open"][data-kind="organisations"][data-id="' + firstOrg + '"]'),
    );
    const namespaces = model.namespaces.filter((ns) => ns.organisationId === firstOrg),
      workspaces = model.workspaces.filter((w) => w.organisationId === firstOrg),
      defaultNamespace = namespaces.find((ns) => ns.name === "default"),
      referencing = workspaces.filter((w) => model.sessions[w.id]?.namespaceId === defaultNamespace.id).length;
    assert.match(firstNode.textContent, /Current/);
    assert.match(firstNode.textContent, new RegExp("Namespaces\\s*" + namespaces.length));
    assert.match(firstNode.textContent, new RegExp("Design workspaces\\s*" + workspaces.length));
    assert.match(firstNode.textContent, /Selected namespace: default/);
    assert.match(firstNode.textContent, new RegExp(referencing + " design workspaces referencing"));
    // Collapsing a branch hides its children; expanding shows them again.
    const sandboxOpen = '[data-action="structure-open"][data-kind="namespaces"][data-id="' + sandbox.id + '"]';
    assert.ok(ui.d.querySelector(sandboxOpen));
    ui.click('[data-action="structure-tree-toggle"][data-key="ns:' + firstOrg + '"]');
    assert.equal(ui.d.querySelector(sandboxOpen), null);
    assert.equal(
      ui.get('[data-action="structure-tree-toggle"][data-key="ns:' + firstOrg + '"]').getAttribute("aria-expanded"),
      "false",
    );
    ui.click('[data-action="structure-tree-toggle"][data-key="ns:' + firstOrg + '"]');
    assert.ok(ui.d.querySelector(sandboxOpen));
    // Delete stays disabled with its reason.
    const deleteFirst = ui.get('[data-action="structure-delete"][data-kind="organisations"][data-id="' + firstOrg + '"]');
    assert.equal(deleteFirst.disabled, true);
    assert.match(deleteFirst.closest(".structure-actions").textContent, /Contains namespace resources/);
    // Open in the current organisation keeps the current workspace.
    ui.click(sandboxOpen);
    assert.equal(structure(ui).activeNamespaceId, sandbox.id);
    assert.equal(structure(ui).activeWorkspaceId, firstWorkspace);
    // Open in another organisation switches to it.
    manage(ui, "organisations");
    ui.click('[data-action="structure-open"][data-kind="namespaces"][data-id="' + otherNamespace.id + '"]');
    assert.equal(structure(ui).activeOrganisationId, other.id);
    assert.equal(structure(ui).activeNamespaceId, otherNamespace.id);
  });

  test("the header shows the current context and switches it from a menu", (t) => {
    const ui = workspace(t);
    const model = structure(ui),
      sandbox = addStructure(ui, "namespaces", "Sandbox"),
      org = model.organisations.find((o) => o.id === model.activeOrganisationId),
      ws = model.workspaces.find((w) => w.id === model.activeWorkspaceId),
      menu = () => ui.get("#context-menu"),
      toggle = () => ui.get(".context-switch");
    assert.equal(ui.d.querySelector(".context-bar"), null, "the context bar row is gone");
    assert.match(toggle().textContent, new RegExp(org.name + " / default / " + ws.name));
    assert.equal(menu().hidden, true);
    toggle().click();
    assert.equal(menu().hidden, false);
    assert.equal(toggle().getAttribute("aria-expanded"), "true");
    ui.d.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(menu().hidden, true, "Escape closes it");
    toggle().click();
    ui.get(".page").click();
    assert.equal(menu().hidden, true, "an outside click closes it");
    toggle().click();
    ui.field("#scope-namespace", sandbox.id);
    assert.equal(menu().hidden, true, "a completed switch closes it");
    assert.match(toggle().textContent, /\/ Sandbox \//);
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.field("#scope-namespace", model.activeNamespaceId);
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="run-pipeline"]');
    assert.equal(toggle().disabled, true, "unavailable while a preview runs");
    ui.click('[data-action="cancel-run"]');
    assert.equal(toggle().disabled, false);
  });

  test("the pipelines page lists saved pipelines and opens them with the unsaved-changes prompt", async (t) => {
    const ui = workspace(t);
    const firstId = ui.saved().pipelineId;
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.equal(ui.d.querySelector(".stat-box"), null, "no count boxes");
    const rowOf = (id) => ui.get('table[aria-label="Saved pipelines"] tr[data-pipeline-id="' + id + '"]');
    assert.match(rowOf(firstId).textContent, /Open in workbench/);
    assert.match(rowOf(firstId).textContent, /stages →/);
    assert.match(ui.get(".page-heading").textContent, /open in the workbench/);
    // A second pipeline, then edit it without saving.
    ui.click('[data-action="new-pipeline"]');
    ui.field("#new-pipeline-name", "Second pipeline");
    ui.click('[data-action="config-save"]');
    const secondId = ui.saved().pipelineId;
    assert.notEqual(secondId, firstId);
    ui.field("#panel-stage-name", "Edited but unsaved");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.match(rowOf(secondId).textContent, /Open in workbench · unsaved/);
    assert.doesNotMatch(rowOf(firstId).textContent, /Open in workbench/);
    assert.match(ui.get(".page-heading").textContent, /with unsaved changes/);
    assert.doesNotMatch(ui.get('table[aria-label="Saved pipelines"]').textContent, /Configured local pipeline/);
    // Opening another pipeline asks first; discarding switches to it.
    ui.click('[data-action="open-pipeline"][data-id="' + firstId + '"]');
    assert.match(ui.get('[role="dialog"]').textContent, /Save or discard your changes/);
    assert.match(ui.get('[role="dialog"]').textContent, /Opening “/);
    ui.click('[data-action="discard-pipeline-draft"]');
    assert.equal(ui.saved().pipelineId, firstId);
    assert.match(ui.get(".global-header").textContent, /Design workspace/);
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    // Without unsaved changes, Open switches directly.
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="open-pipeline"][data-id="' + secondId + '"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    assert.equal(ui.saved().pipelineId, secondId);
    assert.notEqual(ui.get("#panel-stage-name").value, "Edited but unsaved", "the discarded edit is gone");
    // Save version first, then continue to the pipeline.
    ui.field("#panel-stage-name", "Saved before switching");
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    ui.click('[data-action="open-pipeline"][data-id="' + firstId + '"]');
    ui.click('[role="dialog"] [data-action="save-version"]');
    ui.click('[data-action="confirm-save"]');
    assert.equal(ui.saved().pipelineId, firstId);
    const second = ui.saved().definitions.find((d) => d.id === secondId);
    assert.match(second.content, /Saved before switching/);
    // Last run comes from this pipeline's runs.
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    assert.equal(ui.saved().runs[0].pipelineId, firstId);
    ui.click('[data-action="navigate"][data-view="pipelines"]');
    assert.match(rowOf(firstId).textContent, /Preview · Completed/);
    assert.match(rowOf(secondId).textContent, /Never run/);
    // Configure on the open pipeline edits the workbench's design.
    ui.click('[data-action="configure-pipeline"][data-id="' + firstId + '"]');
    assert.ok(ui.get('table[aria-label="Pipeline inputs and outputs"]'));
  });

  test("info icons open help popovers for screens and actions, for every role", (t) => {
    const ui = workspace(t);
    const entries = Object.entries(window.UnifyApp.help || {});
    assert.ok(entries.length > 30, "help entries are published");
    for (const [key, entry] of entries) {
      assert.ok(entry.title, key + " has a title");
      assert.ok(entry.text, key + " has text");
    }
    const views = ["workspace", "providers", "catalog", "pipelines", "runs", "sources"];
    for (const view of views) {
      ui.click('[data-action="navigate"][data-view="' + view + '"]');
      assert.ok(ui.d.querySelector('.page-heading [data-help="screen-' + view + '"]'), view + " has screen help");
    }
    ui.click('[data-action="navigate"][data-view="workspace"]');
    for (const key of ["run-pipeline", "execute-pipeline", "save-version", "versions", "engine", "data-browser", "add-stage"])
      assert.ok(ui.d.querySelector('[data-action="show-help"][data-help="' + key + '"]'), key + " has an info icon");
    const runsBefore = ui.saved().runs.length;
    ui.click('[data-action="show-help"][data-help="run-pipeline"]');
    const popover = ui.get("#help-popover");
    assert.match(popover.textContent, /Preview pipeline.*sample rows/s);
    assert.equal(ui.d.querySelector(".progress-strip"), null, "opening help never runs the action");
    assert.equal(ui.saved().runs.length, runsBefore);
    ui.click('#help-popover [data-action="close-help"]');
    assert.equal(ui.d.querySelector("#help-popover"), null, "the close button closes it");
    ui.click('[data-action="show-help"][data-help="execute-pipeline"]');
    assert.match(ui.get("#help-popover").textContent, /Queued, Running and Publishing/);
    ui.d.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(ui.d.querySelector("#help-popover"), null, "Escape closes it");
    ui.click('[data-action="show-help"][data-help="engine"]');
    ui.get(".page-heading h1").click();
    assert.equal(ui.d.querySelector("#help-popover"), null, "an outside click closes it");
    // Help stays available for an action the role cannot use.
    asRole(ui, "Viewer");
    assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false);
    ui.click('[data-action="show-help"][data-help="execute-pipeline"]');
    assert.ok(ui.get("#help-popover"));
    ui.click('#help-popover [data-action="close-help"]');
  });

  test("progress shows the current stage out of the total", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="run-pipeline"]');
    assert.match(ui.get(".progress-strip").textContent, /stage 1 of \d+/);
    ui.click('[data-action="cancel-run"]');
  });

  // ---- Coverage additions: features no earlier test reached.

  // Downloads are captured instead of saved: each entry has the file name and
  // its Blob.
  function captureDownloads(t) {
    const files = [];
    const create = URL.createObjectURL,
      click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (blob) => {
      files.push({ name: null, blob });
      return "blob:captured-" + files.length;
    };
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && files.length) files.at(-1).name = this.download;
      else click.call(this);
    };
    t.after(() => {
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = click;
    });
    return files;
  }
  const stageNames = (ui) =>
    [...ui.d.querySelectorAll('[data-action="select-stage"]')].map((b) => b.dataset.id);

  test("Stage settings open as a dialog from the stage editor, which is how narrow screens reach them", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    // Hidden by CSS on wide screens; the only way to the settings at 1200 pixels or less.
    assert.match(ui.get('.editor-card [data-action="stage-settings"]').textContent, /Stage settings/);
    ui.click('.editor-card [data-action="stage-settings"]');
    assert.match(ui.get(".modal").textContent, /Normalize fields/);
    ui.field("#dialog-stage-name", "Normalised holdings");
    assert.ok(ui.get(".modal #dialog-stage-name"), "the dialog stays open while editing");
    ui.click('.modal [data-action="close-modal"]');
    assert.equal(ui.d.querySelector(".modal"), null);
    assert.match(ui.get('[data-action="select-stage"][data-id="normalize"]').textContent, /Normalised holdings/);
    assert.match(ui.get(".page-heading").textContent, /Unsaved changes/);
    // Without a pipeline the settings refuse to open.
    const empty = workspace(t);
    const ns = addStructure(empty, "namespaces", "Empty");
    chooseNamespace(empty, ns.id);
    empty.click('[data-action="navigate"][data-view="workspace"]');
    assert.equal(empty.d.querySelector('[data-action="stage-settings"]'), null);
  });

  test("SQL dependencies are reviewed before moving or removing a producer, and independent stages move directly", (t) => {
    const ui = workspace(t);
    const order = stageNames(ui);
    ui.click('[data-action="select-stage"][data-id="join"]');
    ui.click('[data-action="move-stage-down"]');
    assert.match(ui.get(".modal").textContent, /Calculate exposure.*EnrichedHoldings.*Join instruments/s);
    key(ui, {key:"Escape"});
    assert.deepEqual(stageNames(ui), order);
    ui.click('[data-action="remove-stage"]');
    assert.match(ui.get(".modal").textContent, /EnrichedHoldings.*Calculate exposure/s);
    key(ui, {key:"Escape"});
    ui.click('[data-action="select-stage"][data-id="query"]');
    ui.field("#sql-editor", "SELECT * FROM", "input");
    ui.click('[data-action="move-stage-up"]');
    assert.match(ui.get(".modal").textContent, /unresolved/);
    key(ui, {key:"Escape"});
    ui.field("#sql-editor", D.branchSQL, "input");
    ui.click('[data-action="move-stage-up"]');
    assert.equal(ui.d.querySelector(".modal"), null);
    assert.deepEqual(stageNames(ui), ["load", "normalize", "query", "join", "validate", "output"]);
  });

  test("stages move later only between Source and Output, and boundary stages cannot move or be removed", (t) => {
    const ui = workspace(t);
    const order = stageNames(ui);
    assert.deepEqual(order, ["load", "normalize", "join", "query", "validate", "output"]);
    ui.click('[data-action="select-stage"][data-id="normalize"]');
    ui.click('[data-action="move-stage-down"]');
    assert.match(ui.get(".modal").textContent, /Join instruments.*NormalizedHoldings/);
    ui.click('[data-action="confirm-move-stage"]');
    assert.deepEqual(stageNames(ui), ["load", "join", "normalize", "query", "validate", "output"]);
    assert.match(ui.get(".page-heading").textContent, /Unsaved changes/);
    // The stage before Output cannot move later; Source and Output cannot move at all.
    ui.click('[data-action="select-stage"][data-id="validate"]');
    assert.equal(enabled(ui, '[data-action="move-stage-down"]'), false);
    ui.click('[data-action="move-stage-down"]');
    assert.deepEqual(stageNames(ui), ["load", "join", "normalize", "query", "validate", "output"]);
    for (const id of ["load", "output"]) {
      ui.click('[data-action="select-stage"][data-id="' + id + '"]');
      for (const action of ["move-stage-up", "move-stage-down"]) {
        ui.click('[data-action="' + action + '"]');
        assert.deepEqual(stageNames(ui), ["load", "join", "normalize", "query", "validate", "output"], id + " " + action);
      }
      ui.click('[data-action="remove-stage"]');
      assert.equal(ui.d.querySelector(".modal"), null, id + " cannot be removed");
      assert.equal(stageNames(ui).length, 6);
    }
  });

  test("result tabs show schema, issues, lineage and activity, and Activity works with no run history", async (t) => {
    const ui = workspace(t);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    const tab = (id) => {
      ui.click('[data-action="result-tab"][data-tab="' + id + '"]');
      assert.equal(ui.get('[data-action="result-tab"][data-tab="' + id + '"]').getAttribute("aria-selected"), "true");
      return ui.get(".results-card");
    };
    assert.ok(tab("schema").querySelector('table[aria-label="Result schema"]'));
    assert.match(tab("lineage").textContent, /contributing sampled records/);
    assert.ok(ui.d.querySelectorAll(".lineage-node").length >= 1);
    const activity = tab("logs");
    assert.equal(activity.querySelectorAll(".log-line").length, 4);
    assert.match(activity.textContent, new RegExp(ui.saved().runs[0].id));
    tab("issues");
    tab("results");
    assert.ok(ui.get('table[aria-label="Preview data"]'));
    // A design with no run history still opens Activity.
    const stored = JSON.parse(ui.stored());
    stored.runs = [];
    const fresh = workspace(t, JSON.stringify(stored));
    fresh.click('[data-action="result-tab"][data-tab="logs"]');
    assert.ok(fresh.get(".results-card .log-line"));
  });

  test("sorting a result column toggles ascending and descending, and the preview export follows the shown order", async (t) => {
    const downloads = captureDownloads(t);
    const ui = workspace(t);
    ui.click('[data-action="run-pipeline"]');
    await finishPreview(ui);
    const header = () => ui.get('table[aria-label="Preview data"] [data-action="sort-result"][data-key="units"]').closest("th");
    const units = () => {
      const index = [...ui.d.querySelectorAll('table[aria-label="Preview data"] thead th')].indexOf(header());
      return [...ui.d.querySelectorAll('table[aria-label="Preview data"] tbody tr')].map((row) =>
        Number(row.children[index].textContent.replace(/,/g, "")),
      );
    };
    assert.equal(header().getAttribute("aria-sort"), "none");
    ui.click('[data-action="sort-result"][data-key="units"]');
    assert.equal(header().getAttribute("aria-sort"), "ascending");
    const ascending = units();
    assert.deepEqual(ascending, [...ascending].sort((a, b) => a - b));
    ui.click('[data-action="sort-result"][data-key="units"]');
    assert.equal(header().getAttribute("aria-sort"), "descending");
    assert.deepEqual(units(), [...ascending].reverse());
    ui.click('[data-action="export-csv"]');
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].name, "unify-preview.csv");
    const lines = (await downloads[0].blob.text()).trim().split(/\r\n/);
    // Every value is quoted; an unquoted \N is null.
    const fields = (line) =>
      line.match(/"(?:[^"]|"")*"|\\N/g).map((f) => (f === "\\N" ? null : f.slice(1, -1).replace(/""/g, '"')));
    const columns = fields(lines[0]);
    assert.ok(columns.includes("units"));
    const exported = lines.slice(1).map((line) => Number(fields(line)[columns.indexOf("units")]));
    assert.deepEqual(exported, [...ascending].reverse(), "the export uses the sorted order");
    assert.equal(lines.length - 1, ui.d.querySelectorAll('table[aria-label="Preview data"] tbody tr').length);
  });

  const key = (ui, init, target) =>
    (target || ui.d.activeElement || ui.d.body).dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    );

  test("Save stays reachable with the keyboard at 200% desktop zoom", async (t) => {
    const ui = workspace(t);
    const root = ui.d.documentElement;
    const original = root.style.zoom;
    t.after(() => { root.style.zoom = original; });
    root.style.zoom = "2";
    const opener = ui.get('[data-action="navigate"][data-view="workspace"]');
    opener.focus();
    key(ui, { key: "s", ctrlKey: true });
    const modal = ui.get(".modal");
    await Promise.all(modal.getAnimations().map((a) => a.finished));
    const bounds = modal.getBoundingClientRect();
    assert.ok(bounds.top >= 0 && bounds.bottom <= innerHeight + 1, "dialog fits the viewport");
    const controls = modal.querySelectorAll("button:not([disabled]), input:not([disabled]), textarea");
    const last = controls[controls.length - 1];
    last.focus();
    key(ui, { key: "Tab" });
    assert.equal(ui.d.activeElement, controls[0]);
    key(ui, { key: "Tab", shiftKey: true });
    assert.equal(ui.d.activeElement, last);
    assert.ok(last.getBoundingClientRect().bottom <= innerHeight + 1, "last control is visible");
    key(ui, { key: "Escape" });
    assert.ok(!ui.d.querySelector(".modal"));
    assert.equal(ui.d.activeElement, opener);
  });

  test("the data browser widens and narrows, follows the keyboard within 200–640 pixels, resets on double-click and keeps its width", (t) => {
    const ui = workspace(t);
    const width = (app = ui) => app.get(".workbench").style.getPropertyValue("--browser-width");
    const handle = (app = ui) => app.get(".browser-resizer");
    assert.equal(handle().getAttribute("aria-valuenow"), "226", "the standard width");
    assert.equal(width(), "");
    ui.click('[data-action="browser-width"]');
    assert.equal(width(), "420px");
    assert.equal(ui.get('[data-action="browser-width"]').getAttribute("aria-pressed"), "true");
    ui.click('[data-action="browser-width"]');
    assert.equal(width(), "", "the toggle returns to the standard width");
    key(ui, { key: "End" }, handle());
    assert.equal(handle().getAttribute("aria-valuenow"), "640");
    assert.equal(width(), "640px");
    assert.equal(ui.get('[data-action="browser-width"]').getAttribute("aria-pressed"), "true");
    key(ui, { key: "Home" }, handle());
    assert.equal(handle().getAttribute("aria-valuenow"), "200");
    key(ui, { key: "ArrowLeft" }, handle());
    assert.equal(handle().getAttribute("aria-valuenow"), "200", "never below the minimum");
    key(ui, { key: "End" }, handle());
    // The width survives a restart.
    const reload = workspace(t, ui.stored());
    assert.equal(width(reload), "640px");
    assert.equal(handle(reload).getAttribute("aria-valuenow"), "640");
    handle(reload).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    assert.equal(width(reload), "", "double-click restores the standard width");
    assert.equal(workspace(t, reload.stored()).get(".workbench").style.getPropertyValue("--browser-width"), "");
  });

  test("Ctrl+K searches the workspace, Ctrl+S opens Save version, Escape closes, and Tab stays inside a dialog", (t) => {
    const ui = workspace(t);
    key(ui, { key: "k", ctrlKey: true });
    assert.ok(ui.get(".command-modal #command-search"));
    ui.field("#command-search", "run hist", "input");
    const hit = [...ui.d.querySelectorAll('#command-results [data-action="navigate"]')];
    assert.equal(hit.length, 1);
    assert.match(hit[0].textContent, /Run history/);
    ui.field("#command-search", "instruments", "input");
    assert.ok(ui.get('#command-results [data-action="provider-detail"][data-id="instruments-reader"]'), "catalogue entries are found");
    ui.field("#command-search", "run hist", "input");
    ui.click('#command-results [data-action="navigate"]');
    assert.match(ui.get("h1").textContent, /Run history/);
    assert.equal(ui.d.querySelector(".modal"), null);
    key(ui, { key: "k", metaKey: true });
    assert.ok(ui.get(".command-modal"), "Cmd+K works as well");
    key(ui, { key: "Escape" });
    assert.equal(ui.d.querySelector(".modal"), null);
    ui.click('[data-action="navigate"][data-view="workspace"]');
    key(ui, { key: "s", ctrlKey: true });
    assert.match(ui.get(".modal").textContent, /Save version/);
    // Focus wraps from the last control to the first and back.
    const focusable = [...ui.d.querySelectorAll(".modal button:not([disabled]), .modal input:not([disabled]), .modal textarea")];
    focusable.at(-1).focus();
    key(ui, { key: "Tab" });
    assert.equal(ui.d.activeElement, focusable[0], "Tab from the last control goes to the first");
    key(ui, { key: "Tab", shiftKey: true });
    assert.equal(ui.d.activeElement, focusable.at(-1), "Shift+Tab from the first goes to the last");
    key(ui, { key: "Escape" });
    assert.equal(ui.d.querySelector(".modal"), null);
    // A role that cannot edit gets no Save version dialog.
    asRole(ui, "Viewer");
    key(ui, { key: "s", ctrlKey: true });
    assert.equal(ui.d.querySelector(".modal"), null);
  });

  test("Tab in the SQL editor indents, and leaving the page with unsaved changes asks the browser to confirm", (t) => {
    const ui = workspace(t);
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    assert.equal(leave(), false, "nothing to lose");
    ui.click('[data-action="select-stage"][data-id="query"]');
    const editor = ui.get("#sql-editor");
    editor.focus();
    editor.setSelectionRange(0, 0);
    key(ui, { key: "Tab" }, editor);
    assert.equal(editor.value.slice(0, 2), "  ");
    assert.equal(ui.d.activeElement, editor, "focus stays in the editor");
    const indented = editor.value;
    assert.ok(key(ui, { key: "Tab", shiftKey: true }, editor), "Shift+Tab can move back");
    key(ui, { key: "Escape" }, editor);
    assert.ok(key(ui, { key: "Tab" }, editor), "Escape then Tab can move forward");
    assert.equal(editor.value, indented);
    assert.match(ui.get(".page-heading").textContent, /Unsaved changes/);
    assert.equal(leave(), true);
  });

  test("typing SQL shows Unsaved changes in the heading at once", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="query"]');
    assert.match(ui.get(".page-heading [data-status-badge]").textContent, /^v\d+$/);
    ui.get("#sql-editor").focus();
    ui.field("#sql-editor", ui.get("#sql-editor").value + " ", "input");
    assert.equal(ui.get(".page-heading [data-status-badge]").textContent, "Unsaved changes");
    assert.equal(ui.d.activeElement, ui.get("#sql-editor"));
  });

  test("Run history opens a run's details from its row by click or by Enter", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="runs"]');
    const rows = [...ui.d.querySelectorAll('tr[data-action="run-detail"]')];
    assert.ok(rows.length >= 1, "the seeded runs are listed");
    const run = ui.saved().runs.find((r) => r.id === rows[0].dataset.id);
    rows[0].click();
    assert.match(ui.get(".modal").textContent, new RegExp(run.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    key(ui, { key: "Escape" });
    assert.equal(ui.d.querySelector(".modal"), null);
    const row = ui.get('tr[data-action="run-detail"]');
    row.focus();
    key(ui, { key: "Enter" }, row);
    assert.ok(ui.get(".modal"), "Enter on a focused row opens it");
    key(ui, { key: "Escape" });
    // A run that no longer exists opens nothing.
    ui.click('[data-action="navigate"][data-view="runs"]');
    const stale = ui.get('tr[data-action="run-detail"]');
    stale.dataset.id = "run-that-was-removed";
    stale.click();
    assert.equal(ui.d.querySelector(".modal"), null);
  });

  test("catalogue capability filters show only matching entries, and the choice survives a restart", (t) => {
    const ui = workspace(t);
    const byId = Object.fromEntries(window.UnifyData.providers.map((p) => [p.id, p]));
    ui.click('[data-action="navigate"][data-view="providers"]');
    const shown = (app = ui) =>
      [...new Set([...app.d.querySelectorAll('.page [data-action="provider-detail"]')].map((b) => b.dataset.id))];
    const all = shown();
    assert.ok(all.length >= 5);
    const expect = {
      Read: (p) => p.capability === "Read",
      Write: (p) => p.capability === "Write",
      Views: (p) => p.kind === "View",
    };
    for (const [filter, keep] of Object.entries(expect)) {
      ui.click('[data-action="provider-filter"][data-filter="' + filter + '"]');
      assert.match(ui.get('[data-action="provider-filter"].active').textContent, new RegExp(filter));
      const ids = shown();
      assert.deepEqual(ids, all.filter((id) => keep(byId[id])), filter);
      assert.ok(ids.length >= 1 || filter === "Views", filter + " shows something");
    }
    ui.click('[data-action="provider-filter"][data-filter="Write"]');
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="providers"]');
    assert.match(reload.get('[data-action="provider-filter"].active').textContent, /Write/);
    assert.ok(shown(reload).every((id) => byId[id].capability === "Write"));
    reload.click('[data-action="provider-filter"][data-filter="All"]');
    assert.deepEqual(shown(reload), all);
  });

  test("the definition library filters by kind and remembers the filter", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="navigate"][data-view="catalog"]');
    const shown = (app = ui) =>
      [...app.d.querySelectorAll('#definition-grid [data-action="definition"]')].map((b) => b.dataset.id);
    const kindOf = Object.fromEntries(ui.saved().definitions.map((d) => [d.id, d.kind]));
    const all = shown();
    const kinds = [...new Set(all.map((id) => kindOf[id]))];
    assert.ok(kinds.length >= 3);
    for (const kind of kinds) {
      ui.click('[data-action="library-filter"][data-kind="' + kind + '"]');
      assert.deepEqual(shown(), all.filter((id) => kindOf[id] === kind), kind);
    }
    ui.click('[data-action="library-filter"][data-kind="SQL query"]');
    const reload = workspace(t, ui.stored());
    reload.click('[data-action="navigate"][data-view="catalog"]');
    assert.ok(shown(reload).every((id) => kindOf[id] === "SQL query"));
    reload.click('[data-action="library-filter"][data-kind="All"]');
    assert.deepEqual(shown(reload), all);
  });
  // ---- Coverage: the demo panel and runner.
  {
    const panel = () => document.querySelector(".demo-panel");
    const demoButton = (name) => panel().querySelector(`[data-demo='${name}']`);
    const ticked = () => [...panel().querySelectorAll(".demo-list input")].filter((i) => i.checked).length;
    const until = async (test, what, ms = 10000) => {
      const end = Date.now() + ms;
      while (!test()) {
        if (Date.now() > end) throw new Error("Timed out waiting for " + what);
        await wait(20);
      }
    };

      const training = (t) => {
        const store = memoryStorage();
        window.UnifyApp.page = window.UnifyApp.start({ storage: store });
        t.after(() => {
          window.UnifyDemo.exitLesson();
          window.UnifyDemo.close();
          window.UnifyApp.page.stop();
          window.UnifyApp.page = null;
        });
        return store;
      };
      const lessonButton = name => document.querySelector('[data-lesson="' + name + '"]');
      const rail = () => document.getElementById("lesson");
      const waitLesson = async (result, condition, label) => {
        await until(() => result.error || condition(), label, 20000);
        assert.equal(result.error, "");
      };
      test("learning: Watch builds and reopens one pipeline from empty, pauses and restores the exact original draft", { timeout: 30000 }, async t => {
        const store = training(t), files = captureDownloads(t);
        const sql = document.querySelector("#sql-editor");
        sql.value = "SELECT * FROM Holdings";
        sql.dispatchEvent(new Event("input", { bubbles: true }));
        const before = store.getItem(STORAGE);
        const result = window.UnifyDemo.learn("watch", .01);
        const label = document.querySelector(".demo-pointer .demo-bubble");
        const captions = new Set();
        const observer = new MutationObserver(() => {
          if (label.getClientRects().length) captions.add(label.textContent);
        });
        observer.observe(label, { childList: true });
        t.after(() => observer.disconnect());
        assert.equal(document.querySelectorAll(".stage-card").length, 0);
        assert.equal(document.querySelector("#role-select").value, "Publisher");
        lessonButton("pause").click();
        await wait(125);
        assert.equal(result.checks.length, 0);
        lessonButton("pause").click();
        await waitLesson(result, () => result.complete, "end of Watch");
        for (const cue of ["Open Catalogue", "Enter “Position files”", "Choose “CSV”",
          "Load bundled holdings.csv", "Check 12 mapped records", "Capture preview-holdings.json in memory"])
          assert.ok(captions.has(cue), "Missing visible pointer cue: " + cue);
        assert.equal(label.getClientRects().length, 0, "pointer hidden on completion");
        assert.equal(result.source, "Bundled sample");
        assert.equal(files.length, 0);
        assert.equal(result.file.name, "preview-holdings.json");
        assert.equal(JSON.parse(result.file.text).length, 12);
        assert.equal(new Set(result.checks.map(c => c.split(" ")[0])).size, 19);
        assert.equal(document.querySelectorAll(".stage-card").length, 2);
        assert.match(document.querySelector("h1").textContent, /Daily holdings/);
        lessonButton("exit").click();
        assert.equal(document.querySelector("#sql-editor"), sql);
        assert.equal(sql.value, "SELECT * FROM Holdings");
        assert.equal(store.getItem(STORAGE), before);
        assert.equal(document.querySelector("#lesson, .demo-pointer, .demo-shield"), null);
      });
      test("learning: Follow along waits for a valid FileReader result and a separate download click", { timeout: 30000 }, async t => {
        training(t);
        const files = captureDownloads(t), result = window.UnifyDemo.learn("follow", .01);
        lessonButton("next").click();
        lessonButton("previous").click();
        lessonButton("next").click();
        assert.equal(result.checks.length, 1);
        lessonButton("hint").click();
        assert.match(rail().querySelector(".lesson-message").textContent, /Catalogue/);
        lessonButton("show").click();
        await waitLesson(result, () => result.checks.length === 2, "one assisted click");
        lessonButton("assist").click();
        await waitLesson(result, () => rail()?.dataset.kind === "file", "file step");
        assert.equal(document.querySelector(".demo-pointer").hidden, true, "the learner controls file selection");
        const frame = document.createElement("iframe");
        frame.style.cssText = "position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none";
        document.body.append(frame);
        t.after(() => frame.remove());
        const page = frame.contentDocument;
        await loadPageStyles(page);
        page.body.classList.add("learning");
        page.body.append(document.querySelector("#app").cloneNode(true), rail().cloneNode(true));
        const viewports = [[1600,1000], [1366,768], [1100,800]];
        if (!desktopOnly) viewports.push([390,844]);
        for (const [width, height] of viewports) {
          frame.width = width;
          frame.height = height;
          frame.getBoundingClientRect();
          const input = page.querySelector("#csv-file");
          input.scrollIntoView({ block: "center", inline: "nearest" });
          const box = input.getBoundingClientRect(), guide = page.querySelector("#lesson").getBoundingClientRect();
          assert.ok(box.width > 0 && box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height,
            "File control clipped at " + width + " " + JSON.stringify(box));
          assert.ok(box.right <= guide.left || box.bottom <= guide.top, "File control under guide at " + width);
          const exit = page.querySelector("[data-lesson=exit]").getBoundingClientRect();
          assert.ok(exit.right <= width && exit.bottom <= height && exit.width > 0, "Exit clipped at " + width);
        }
        frame.remove();
        const select = (text, name = "holdings.csv", selector = "#csv-file") => {
          const node = document.querySelector(selector), data = new DataTransfer();
          if (text !== null) data.items.add(new File([text], name));
          node.files = data.files;
          node.dispatchEvent(new Event("change", { bubbles: true }));
        };
        select(null);
        assert.equal(rail().dataset.kind, "file");
        for (const [text, name, issue] of [
          [D.lessonCSV, "other.csv", "Select holdings.csv"],
          ["Private header\nsecret", "holdings.csv", "header must"],
          [D.lessonCSV.replace("12.50", "24.50"), "holdings.csv", "unchanged"],
          ["x".repeat(1048577), "large.csv", "1 MiB"],
        ]) {
          select(text, name);
          await waitLesson(result, () => rail().querySelector(".lesson-message").textContent.includes(issue), issue);
          assert.equal(document.querySelector("#csv-source-text").value, "");
          assert.equal(result.source, "");
        }
        select("\ufeff" + D.lessonCSV.replaceAll("\n", "\r\n"));
        await waitLesson(result, () => result.source, "CSV loaded");
        assert.equal(result.source, "File input");
        assert.ok(!JSON.stringify(result.checks).includes("secret"));
        lessonButton("next").click();
        lessonButton("next").click();
        assert.match(rail().querySelector(".lesson-message").textContent, /Files.Holdings/);
        const name = document.querySelector("#csv-provider-name");
        name.value = "Files.Holdings";
        name.dispatchEvent(new Event("input", { bubbles: true }));
        name.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
        assert.equal(rail().dataset.step, "2.4");
        lessonButton("assist").click();
        await waitLesson(result, () => rail()?.dataset.kind === "download", "download step");
        assert.equal(files.length, 0);
        assert.equal(lessonButton("show"), null);
        const download = document.querySelector('[data-action="config-download"]');
        download.click();
        download.click();
        await waitLesson(result, () => rail()?.dataset.kind === "read", "download");
        assert.equal(files.length, 1);
        assert.equal(files[0].name, "preview-holdings.json");
        const text = await files[0].blob.text();
        assert.equal(text, document.querySelector(".config-serialized").textContent);
        const records = JSON.parse(text);
        assert.equal(records.length, 12);
        assert.deepEqual(records[0], { portfolio: "Growth, Europe", isin: "GB0001000002", units: 100, price: 12.5, currency: "GBP" });
        select(text.replace('"units": 100', '"units": "100"').replace("24.25", "25.25"), "changed.json", "#lesson-json");
        await waitLesson(result, () => rail().textContent.includes("did not match"), "wrong JSON");
        assert.equal(result.verified, false);
        select(text, files[0].name, "#lesson-json");
        await waitLesson(result, () => result.verified, "checking downloaded JSON");
        lessonButton("assist").click();
        await waitLesson(result, () => result.complete, "reopened pipeline");
      });
      test("learning: interactive fields and navigation work without autoplay, and the original CSV remains open", { timeout: 30000 }, async t => {
        const store = training(t);
        document.querySelector('[data-action="navigate"][data-view="providers"]').click();
        document.querySelector('[data-action="register-provider"]').click();
        const original = document.querySelector("#csv-source-text");
        original.value = "Code,Value\nLocal,12";
        original.dispatchEvent(new Event("input", { bubbles: true }));
        const before = store.getItem(STORAGE);
        const files = captureDownloads(t);
        const result = window.UnifyDemo.learn("follow");
        const fields = ["Position files", "CSV", "/demo-data", "CSV", "Files.Holdings",
          "portfolio", "isin", "units", "INT32", "price", "DOUBLE", "currency",
          "Position files", "holdings.csv", "Holdings", "h", "Holdings", "JSON",
          "holdings.json", "CREATE_NEW", "Daily holdings"];
        for (let i = 0; !result.complete && i < 75; i++) {
          const at = rail().dataset.index, kind = rail().dataset.kind;
          const el = document.querySelector(".lesson-target");
          if (kind === "read") lessonButton("next").click();
          else if (kind === "file") lessonButton("sample").click();
          else if (kind === "field") {
            const value = fields.shift();
            if (el.id === "new-source-format") {
              el.value = "JSON";
              el.dispatchEvent(new Event("change", { bubbles: true }));
              assert.match(rail().querySelector(".lesson-message").textContent, /CSV/);
            }
            el.value = value === "Position files" && el.options ?
              [...el.options].find(o => o.textContent === value).value : value;
            if (!el.options) el.dispatchEvent(new Event("input", { bubbles: true }));
            el.dispatchEvent(new Event("change", { bubbles: true }));
            if (el.dataset.configField !== "format") lessonButton("next").click();
          } else el.click();
          await waitLesson(result, () => rail()?.dataset.index !== at, "manual action " + at);
        }
        assert.equal(result.complete, true);
        assert.equal(fields.length, 0);
        assert.equal(files.length, 1);
        lessonButton("exit").click();
        assert.equal(document.querySelector("#csv-source-text"), original);
        assert.equal(original.value, "Code,Value\nLocal,12");
        assert.equal(store.getItem(STORAGE), before);
      });
      test("learning: sample fallback is labelled and exit during a lesson leaves no timer or resource behind", { timeout: 15000 }, async t => {
        const store = training(t), before = store.getItem(STORAGE);
        const result = window.UnifyDemo.learn("follow", .01);
        lessonButton("assist").click();
        await waitLesson(result, () => !!lessonButton("sample"), "sample option");
        lessonButton("sample").click();
        await waitLesson(result, () => result.source, "sample loaded");
        assert.equal(result.source, "Bundled sample");
        lessonButton("assist").click();
        lessonButton("exit").click();
        await wait(100);
        assert.equal(store.getItem(STORAGE), before);
        document.querySelector("[data-open-demo]").click();
        demoButton("follow").click();
        assert.equal(rail().dataset.step, "1.1");
        assert.equal(document.querySelectorAll(".stage-card").length, 0);
        const missing = document.querySelector('.navigation [data-view="providers"]');
        missing.remove();
        document.querySelector('.scope-empty [data-view="providers"]')?.remove();
        lessonButton("next").click();
        assert.equal(rail(), null);
        assert.match(panel().textContent, /Training stopped/);
        assert.ok(document.querySelector('.navigation [data-view="providers"]'));
        assert.equal(store.getItem(STORAGE), before);
      });
    test("the demo panel opens from the sidebar, selects scenarios, asks for one before running, minimises and closes", (t) => {
      const ui = workspace(t);
      t.after(() => window.UnifyDemo.close());
      ui.get("[data-open-demo]").click();
      assert.ok(panel(), "Run demo opens the panel");
      const total = window.UnifyDemo.scenarios.length;
      assert.match(panel().textContent, new RegExp(total + " scenarios"));
      assert.equal(ticked(), total, "every scenario is ticked at first");
      demoButton("new").click();
      const highlights = [...panel().querySelectorAll(".demo-list input:checked")].map(i => i.value);
      assert.deepEqual(highlights, [
        "guided", "preview", "limits", "recovery", "reader", "bind", "join-sql",
        "execute", "roles", "bundle", "workspaces",
      ], "What’s new selects the updated workflows in tour order");
      assert.match(panel().querySelector("#demo-caption").textContent, new RegExp(highlights.length + " scenarios selected"));
      demoButton("none").click();
      assert.equal(ticked(), 0);
      demoButton("run").click();
      assert.equal(document.getElementById("demo-caption").textContent, "Tick at least one scenario.");
      assert.equal(document.querySelector(".demo-shield"), null, "nothing ran");
      demoButton("all").click();
      assert.equal(ticked(), total);
      demoButton("min").click();
      assert.ok(panel().classList.contains("min"));
      demoButton("min").click();
      assert.ok(!panel().classList.contains("min"));
      demoButton("min").click();
      window.UnifyDemo.open();
      assert.ok(!panel().classList.contains("min"), "opening again restores a minimised panel");
      demoButton("close").click();
      assert.equal(panel(), null);
    });

    test("Pause holds the demo, Resume continues, Stop ends it and marks the scenario stopped; Run while running returns the same run", { timeout: 60000 }, async (t) => {
      t.after(() => window.UnifyDemo.close());
      const running = window.UnifyDemo.run({ ids: ["catalogue", "signin"], speed: 1 });
      await until(() => document.querySelector(".demo-shield"), "the demo to start");
      assert.equal(demoButton("run").disabled, true);
      assert.ok(panel().classList.contains("playing"));
      assert.match(panel().querySelector(".demo-head").textContent, /1 of 2/);
      const again = await window.UnifyDemo.run({ ids: ["signin"] });
      demoButton("pause").click();
      assert.equal(demoButton("pause").textContent, "Resume");
      const caption = document.getElementById("demo-caption").textContent;
      await wait(1500);
      assert.equal(document.getElementById("demo-caption").textContent, caption, "nothing advances while paused");
      demoButton("pause").click();
      assert.equal(demoButton("pause").textContent, "Pause");
      demoButton("stop").click();
      const results = await running;
      assert.ok(again === results, "a second Run during a run returns that run's results");
      assert.equal(results.length, 1, "the remaining scenarios do not run");
      assert.equal(results[0].error, "Stopped by you");
      assert.match(panel().querySelector(".sc").textContent, /\(stopped\)/);
      assert.match(document.getElementById("demo-results").textContent, /✗ Stopped by you/);
      assert.match(panel().querySelector(".sum").className, /fail/);
      assert.equal(document.querySelector(".demo-shield"), null, "the shield is removed");
      assert.equal(demoButton("run").disabled, false);
      assert.ok(!panel().classList.contains("playing"));
      assert.equal(panel().querySelector("#demo-speed").disabled, false);
      assert.equal(demoButton("pause").disabled, true);
      assert.equal(demoButton("stop").disabled, true);
    });

    test("demo scenarios report thrown and failed checks and failed steps, and block the keyboard outside the panel", { timeout: 30000 }, async (t) => {
      t.after(() => window.UnifyDemo.close());
      let blocked = null,
        allowed = null;
      const results = await window.UnifyDemo.run({
        speed: 0.03,
        ids: ["probe"],
        scenarios: [
          {
            id: "probe",
            title: "Probe",
            run: async ({ check, click, type, choose }) => {
              check("passes", () => true);
              check("fails", () => false);
              check("throws", () => {
                throw new Error("boom");
              });
              const outside = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
              document.body.dispatchEvent(outside);
              blocked = outside.defaultPrevented;
              const inside = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
              panel().querySelector("#demo-speed").dispatchEvent(inside);
              allowed = !inside.defaultPrevented;
              // Helpers name the control themselves when no label is given.
              await click('[data-action="navigate"][data-view="sources"]');
              await type("#sources-filter", "rates");
              await choose("#role-select", "Viewer");
              await click("#no-such-control");
            },
          },
        ],
      });
      assert.equal(results.length, 1);
      assert.deepEqual(
        results[0].checks.map((c) => [c.label, c.pass, c.note]),
        [
          ["passes", true, ""],
          ["fails", false, ""],
          ["throws", false, "boom"],
        ],
      );
      assert.match(results[0].error, /^Step failed: Couldn't find #no-such-control$/);
      assert.equal(blocked, true, "keys outside the panel are blocked while the demo runs");
      assert.equal(allowed, true, "keys inside the panel still work");
      const text = document.getElementById("demo-results").textContent;
      assert.match(text, /✓ passes/);
      assert.match(text, /✗ fails/);
      assert.match(text, /✗ throws \(boom\)/);
      assert.match(text, /1 of 3 checks passed/);
      const after = new KeyboardEvent("keydown", { key: "x", bubbles: true, cancelable: true });
      document.body.dispatchEvent(after);
      assert.equal(after.defaultPrevented, false, "the keyboard is released afterwards");
    });

    test("on narrow screens the demo reaches stage settings through the Stage settings dialog", { timeout: 60000 }, async (t) => {
      // Reproduce the 1200-pixel layout: the side panel hidden, its button shown.
      const style = document.createElement("style");
      style.textContent = ".inspector{display:none!important}.stage-settings-button{display:inline-flex!important}";
      document.head.appendChild(style);
      t.after(() => {
        style.remove();
        window.UnifyDemo.close();
      });
      const results = await window.UnifyDemo.run({ ids: ["preview", "join-sql"], speed: 0.03 });
      for (const r of results) {
        assert.equal(r.error, "", r.title);
        for (const c of r.checks) assert.ok(c.pass, r.title + " › " + c.label);
      }
    });
  }
  {
    // ---- Coverage: structure
    // Start-up and saved state, persistence, organisations, namespaces and
    // design workspaces, the context menu, the organisation tree, bundles,
    // the Pipelines page and Ctrl+K search.
    const toastText = () => document.querySelector("#toast-root .toast")?.textContent || "";
    // A stored document built from a fresh start, changed by `edit`.
    const storedWith = (t, edit) => {
      const base = workspace(t).saved();
      edit(base, base.structure);
      return JSON.stringify(base);
    };
    const flowOf = (ui, id) => ui.get('tr[data-pipeline-id="' + id + '"] .pipeline-flow-cell').textContent.replace(/\s+/g, " ").trim();
    const engineOf = (ui, id) => ui.get('tr[data-pipeline-id="' + id + '"]').children[3].textContent.trim();
    const pipelineAction = (ui, action, id) => ui.click('tr[data-pipeline-id="' + id + '"] [data-action="' + action + '"]');
    const contextOf = (model, workspaceId = model.activeWorkspaceId, namespaceId = model.activeNamespaceId) =>
      model.sessions[workspaceId].contexts[namespaceId];

    test("pipeline editor storage keeps binding pins without copying sample rows, including after reload", t => {
      const ui = workspace(t);
      ui.click('[data-action="config-pipeline"]');
      const draft = contextOf(ui.saved().structure).editorDraft;
      assert.ok(draft.bindings.length > 0);
      for (const binding of draft.bindings) {
        assert.ok(binding.providerId && binding.providerVersion);
        assert.ok(!Object.hasOwn(binding, "rows"), "editor bindings must not persist rows");
      }
      const restored = workspace(t, ui.stored());
      restored.click('[data-action="config-save"]');
      assert.ok(restored.get(".workbench"));
    });

    test("startup refuses a draft from a different namespace before writing storage", t => {
      const original = storedWith(t, (_, model) => {
        contextOf(model).draft.namespaceId = "other-namespace";
      });
      current?.stop();
      const store = memoryStorage();
      store.setItem(STORAGE, original);
      assert.throws(() => window.UnifyApp.start({ storage: store }).stop(), /different namespace/);
      assert.ok(store.getItem(STORAGE) === original);
    });

    test("without a storage option the app keeps its design in the browser's localStorage, and starts with a warning when localStorage is blocked", (t) => {
      let before = null;
      try {
        before = localStorage.getItem(STORAGE);
      } catch (_) {
        /* storage may be unavailable */
      }
      const own = Object.getOwnPropertyDescriptor(window, "localStorage");
      let app = null;
      t.after(() => {
        app?.stop();
        if (own) Object.defineProperty(window, "localStorage", own);
        else delete window.localStorage;
        if (before === null) localStorage.removeItem(STORAGE);
        else localStorage.setItem(STORAGE, before);
      });
      localStorage.setItem(STORAGE, JSON.stringify({ name: "Browser-stored pipeline", version: 4 }));
      app = window.UnifyApp.start();
      assert.match(document.querySelector("h1").textContent, /Browser-stored pipeline/);
      const kept = JSON.parse(localStorage.getItem(STORAGE));
      assert.equal(kept.structure.formatVersion, 2, "the migrated design is written back to localStorage");
      assert.equal(kept.name, "Browser-stored pipeline");
      app.stop();
      app = null;
      // Some browsers throw when a page reads localStorage (blocked site data).
      Object.defineProperty(window, "localStorage", {
        configurable: true,
        get() {
          throw new DOMException("Blocked", "SecurityError");
        },
      });
      app = window.UnifyApp.start();
      assert.match(document.querySelector("h1").textContent, /Daily holdings enrichment/, "the sample design opens");
      assert.match(toastText(), /Browser storage is unavailable\. Export the design JSON to keep your changes\./);
    });

    test("storage that cannot be read or written starts the sample design, warns once and says each save is for this session only", (t) => {
      const failing = {
        getItem() {
          throw Error("read denied");
        },
        setItem() {
          throw Error("write denied");
        },
        removeItem() {},
      };
      const app = window.UnifyApp.start({ storage: failing });
      t.after(() => app.stop());
      assert.match(document.querySelector("h1").textContent, /Daily holdings enrichment/);
      assert.match(toastText(), /Browser storage is unavailable/);
      document.getElementById("toast-root").innerHTML = "";
      document.querySelector('[data-action="save-version"]').click();
      document.querySelector('[data-action="confirm-save"]').click();
      assert.equal(document.querySelector(".modal"), null, "the version is created for this session");
      assert.match(document.querySelector(".workspace-footer").textContent, /Saved for this session/);
      // The storage warning was already given; the save says what happened to this version.
      assert.match(toastText(), /Version created for this session; export it to keep a copy/);
      assert.doesNotMatch(toastText(), /Browser storage is unavailable/);
    });

  test("malformed browser storage is never silently replaced", (t) => {
    current?.stop();
    for (const raw of ["{ this is not JSON", "", "null", "[]"]) {
      const store = memoryStorage();
      store.setItem(STORAGE, raw);
      assert.throws(() => window.UnifyApp.start({ storage: store }), /stored configuration/);
      assert.equal(store.getItem(STORAGE), raw);
    }
  });

    test("a saved organisation structure that is incomplete or has mismatched ownership is refused at start-up and left unchanged", (t) => {
      const base = workspace(t).saved();
      const attempt = (edit) => {
        const copy = JSON.parse(JSON.stringify(base));
        edit(copy.structure);
        const store = memoryStorage(),
          text = JSON.stringify(copy);
        store.setItem(STORAGE, text);
        let error = null;
        try {
          window.UnifyApp.start({ storage: store }).stop();
        } catch (e) {
          error = e;
        }
        assert.equal(store.getItem(STORAGE), text, "the saved data is not overwritten");
        return error?.message || "";
      };
      assert.match(attempt((s) => (s.workspaces = [])), /The saved organisation structure is incomplete\./);
      assert.match(attempt((s) => (s.namespaces = [])), /incomplete/);
      assert.match(
        attempt((s) => {
          s.organisations.push({ id: "organisation-other", name: "Other" });
          s.namespaces[0].organisationId = "organisation-other";
        }),
        /The saved editing context has invalid ownership\./,
      );
      assert.match(attempt((s) => (s.activeWorkspaceId = "workspace-missing")), /invalid ownership/);
    });

    test("a saved structure without namespace data or editing sessions starts an empty design workspace", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          delete s.namespaceData;
          s.sessions = {};
        }),
      );
      assert.match(ui.get("h1").textContent, /Design workspace: Demo workspace/);
      assert.match(ui.get(".scope-empty").textContent, /Start configuring this namespace/);
      const model = structure(ui);
      assert.equal(model.namespaceData[model.activeNamespaceId].providers.length, 0, "no resources were invented");
      assert.equal(contextOf(model).view, "workspace", "an editing session is recorded for the workspace");
      assert.equal(contextOf(model).draft.stages.length, 0);
    });

    test("an editing session saved without preferences or view opens its draft on the workbench", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const context = contextOf(s);
          s.sessions[s.activeWorkspaceId].contexts[s.activeNamespaceId] = {
            draft: { ...context.draft, name: "Draft from an older session" },
          };
        }),
      );
      assert.match(ui.get("h1").textContent, /Draft from an older session/);
      assert.ok(ui.get(".pipeline-flow"), "the workbench is shown");
      assert.equal(ui.rows(), 12);
    });

    test("an engine saved as a session preference by older versions is used when the pipeline records none", (t) => {
      const stored = storedWith(t, (_, s) => {
        const context = contextOf(s);
        delete context.draft.engine;
        context.preferences = { ...context.preferences, engine: "SQLite" };
      });
      const ui = workspace(t, stored);
      assert.equal(ui.get("#engine-select").value, "SQLite");
      assert.equal(ui.saved().engine, "SQLite");
    });

    test("structure identifiers stay unique where crypto.randomUUID is unavailable", (t) => {
      const own = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
      Object.defineProperty(crypto, "randomUUID", { configurable: true, value: undefined });
      t.after(() => {
        if (own) Object.defineProperty(crypto, "randomUUID", own);
        else delete crypto.randomUUID;
      });
      const ui = workspace(t),
        first = addStructure(ui, "organisations", "Fallback one"),
        second = addStructure(ui, "organisations", "Fallback two");
      assert.match(first.id, /^organisations-[a-z0-9]+-\d+$/);
      assert.match(second.id, /^organisations-[a-z0-9]+-\d+$/);
      assert.notEqual(first.id, second.id);
      const namespaces = structure(ui).namespaces.filter((ns) => [first.id, second.id].includes(ns.organisationId));
      assert.equal(new Set(namespaces.map((ns) => ns.id)).size, 2);
      assert.ok(namespaces.every((ns) => /^namespace-[a-z0-9]+-\d+$/.test(ns.id)));
    });

    // A second namespace, a design workspace whose session was saved by an
    // older version, and a design workspace that has never been opened.
    const olderSessions = (t) => {
      return storedWith(t, (base, s) => {
        const org = s.activeOrganisationId,
          design = contextOf(s).draft;
        s.namespaces.push({ id: "namespace-archive", organisationId: org, name: "archive" });
        s.workspaces.push(
          { id: "workspace-older", organisationId: org, name: "Older workspace" },
          { id: "workspace-unvisited", organisationId: org, name: "Unvisited workspace" },
        );
        s.namespaceData["namespace-archive"] = {
          providers: base.providers,
          connections: base.connections,
          definitions: [
            { id: "archive-broken", name: "Broken archive pipeline", kind: "Pipeline", version: 1, icon: "workflow", content: "{broken" },
          ],
          runs: null,
        };
        const archived = { ...design, namespaceId: "namespace-archive", name: "Archived pipeline", pipelineId: "archived-pipeline", version: 2 };
        delete archived.engine;
        delete archived.bindings;
        s.sessions["workspace-older"] = {
          namespaceId: "namespace-archive",
          contexts: {
            "namespace-archive": {
              savedRevision: archived,
              draft: null,
              dirty: false,
              preferences: { engine: "SQLite", selectedStage: "a-removed-stage" },
            },
            [s.activeNamespaceId]: { savedRevision: null, draft: null },
          },
        };
      });
    };

    test("design workspaces and namespaces saved by older versions list their defaults and open with what they recorded", (t) => {
      const ui = workspace(t, olderSessions(t));
      manage(ui, "workspaces");
      const rows = [...ui.d.querySelectorAll('table[aria-label="Design workspaces"] tbody tr')].map((tr) => tr.textContent);
      assert.ok(rows.some((text) => /Older workspace.*archive.*0 unsaved/s.test(text)), rows.join(" | "));
      assert.ok(rows.some((text) => /Unvisited workspace.*default.*0 unsaved/s.test(text)), "a workspace without a session shows the default namespace");
      manage(ui, "namespaces");
      assert.match(ui.get('table[aria-label="Namespaces"]').textContent, /archive.*0 runs/s);
      manage(ui, "organisations");
      assert.match(ui.get(".structure-tree").textContent, /Unvisited workspace.*Selected namespace: default · 0 unsaved/s);
      ui.click('[data-action="navigate"][data-view="workspace"]');
      // A session with only a saved revision, an engine preference and a
      // selected stage that no longer exists.
      chooseWorkspace(ui, "workspace-older");
      assert.equal(structure(ui).activeNamespaceId, "namespace-archive");
      assert.match(ui.get("h1").textContent, /Archived pipeline/);
      assert.equal(ui.get("#engine-select").value, "SQLite");
      assert.equal(ui.d.querySelector(".stage-card.active"), null);
      assert.match(ui.get(".inspector-meta").textContent, /Stage 1 of 6/, "the first stage is inspected");
      ui.click('[data-action="navigate"][data-view="runs"]');
      assert.equal(ui.d.querySelectorAll('.list-table tbody tr[data-action="run-detail"]').length, 0, "no runs in the archive namespace");
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      assert.match(ui.get("#app").textContent, /“Archived pipeline” open in the workbench \(not saved yet\)/);
      ui.click('[data-action="navigate"][data-view="workspace"]');
      // A context with neither a draft nor a saved revision.
      chooseNamespace(ui, structure(ui).namespaces[0].id);
      assert.match(ui.get("h1").textContent, /Design workspace: Older workspace/);
      assert.match(ui.get(".scope-empty").textContent, /Ready to build a pipeline|Start configuring/);
      // A design workspace never opened: its organisation's default namespace
      // and that namespace's first saved pipeline.
      chooseWorkspace(ui, "workspace-unvisited");
      const model = structure(ui);
      assert.equal(model.activeNamespaceId, model.namespaces[0].id);
      assert.equal(model.sessions["workspace-unvisited"].namespaceId, model.namespaces[0].id);
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      // A namespace whose first saved pipeline cannot be read opens an empty
      // design; the pipeline is reported as unreadable on the Pipelines page.
      chooseNamespace(ui, "namespace-archive");
      assert.match(ui.get("h1").textContent, /Design workspace: Unvisited workspace/);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      assert.equal(flowOf(ui, "archive-broken"), "Configuration unavailable");
    });

    test("a design workspace whose saved view has no editor to restore opens on the workbench", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const org = s.activeOrganisationId,
            ns = s.activeNamespaceId,
            design = contextOf(s).draft;
          s.workspaces.push(
            { id: "workspace-lost-editor", organisationId: org, name: "Lost editor" },
            { id: "workspace-no-view", organisationId: org, name: "No view" },
          );
          s.sessions["workspace-lost-editor"] = {
            namespaceId: ns,
            contexts: { [ns]: { savedRevision: design, draft: { ...design, name: "Lost editor draft" }, view: "configuration", editorDraft: null } },
          };
          s.sessions["workspace-no-view"] = {
            namespaceId: ns,
            contexts: { [ns]: { savedRevision: design, draft: { ...design, name: "No view draft", engine: "Spark" } } },
          };
        }),
      );
      ui.field("#engine-select", "SQLite");
      newReader(ui, "JSON", "Readers.Pending");
      assert.ok(ui.get("#provider-name"));
      chooseWorkspace(ui, "workspace-lost-editor");
      assert.match(ui.get("h1").textContent, /Lost editor draft/);
      assert.ok(ui.get(".pipeline-flow"));
      newReader(ui, "JSON", "Readers.Pending");
      chooseWorkspace(ui, "workspace-no-view");
      assert.match(ui.get("h1").textContent, /No view draft/);
      assert.ok(ui.get(".pipeline-flow"));
      assert.equal(ui.get("#engine-select").value, "DuckDB", "an unknown saved engine falls back to DuckDB");
    });

    test("after a reload, reopening a design workspace returns to its unfinished configuration or CSV draft", (t) => {
      const ui = workspace(t),
        ns = structure(ui).activeNamespaceId,
        first = structure(ui).activeWorkspaceId,
        second = addStructure(ui, "workspaces", "CSV draft holder", ns),
        third = addStructure(ui, "workspaces", "Neutral session", ns);
      newReader(ui, "JSON", "Readers.Unfinished");
      chooseWorkspace(ui, second.id);
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="register-provider"]');
      ui.click('[data-action="csv-example"]');
      ui.field("#csv-provider-name", "Files.Unfinished", "input");
      chooseWorkspace(ui, third.id);
      const reload = workspace(t, ui.stored());
      assert.equal(structure(reload).activeWorkspaceId, third.id);
      openStructure(reload, "workspaces", first);
      assert.equal(reload.get("#provider-name").value, "Readers.Unfinished", "Open returns to the configuration draft");
      assert.match(reload.get("#app").textContent, /Reload the sample/);
      chooseWorkspace(reload, second.id);
      assert.match(reload.get("h1").textContent, /Configure CSV provider/);
      assert.equal(reload.get("#csv-provider-name").value, "Files.Unfinished");
    });

    test("editing the current design workspace to select another namespace switches the editing context to it", (t) => {
      const ui = workspace(t),
        before = structure(ui),
        other = addStructure(ui, "namespaces", "Second namespace");
      manage(ui, "workspaces");
      ui.click('[data-action="structure-edit"][data-kind="workspaces"][data-id="' + before.activeWorkspaceId + '"]');
      assert.equal(ui.get("#structure-namespace").value, before.activeNamespaceId, "the form shows the selected namespace");
      ui.field("#structure-namespace", other.id);
      ui.click('[data-action="structure-save"]');
      assert.match(toastText(), /Structure saved/);
      const after = structure(ui);
      assert.equal(after.activeNamespaceId, other.id);
      assert.equal(after.sessions[before.activeWorkspaceId].namespaceId, other.id);
      ui.click('[data-action="navigate"][data-view="workspace"]');
      assert.match(ui.get("h1").textContent, /Design workspace: Demo workspace/);
      assert.match(ui.get(".scope-empty").textContent, /Start configuring/);
    });

    test("Open on an organisation in the tree switches to it, and a visited organisation can then be deleted", (t) => {
      const ui = workspace(t),
        before = structure(ui),
        org = addStructure(ui, "organisations", "Visited organisation");
      openStructure(ui, "organisations", org.id);
      let model = structure(ui);
      assert.equal(model.activeOrganisationId, org.id);
      const workspaceId = model.activeWorkspaceId;
      assert.equal(model.workspaces.find((w) => w.id === workspaceId).organisationId, org.id);
      ui.click('[data-action="navigate"][data-view="workspace"]');
      assert.match(ui.get("h1").textContent, /Design workspace: Design workspace/);
      ui.field("#scope-organisation", before.activeOrganisationId);
      assert.equal(structure(ui).activeOrganisationId, before.activeOrganisationId);
      removeStructure(ui, "organisations", org.id);
      model = structure(ui);
      assert.equal(model.organisations.some((o) => o.id === org.id), false);
      assert.equal(model.workspaces.some((w) => w.id === workspaceId), false);
      assert.equal(Object.hasOwn(model.sessions, workspaceId), false);
      assert.match(toastText(), /Structure removed/);
    });

    test("the organisation tree collapses an organisation and shows None for an organisation without namespaces or workspaces", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => s.organisations.push({ id: "organisation-hollow", name: "Hollow organisation" })),
      );
      manage(ui, "organisations");
      const hollow = () =>
        ui.get('[data-action="structure-tree-toggle"][data-key="org:organisation-hollow"]').closest("li");
      assert.equal(hollow().querySelectorAll(".tree-empty").length, 2, "both branches say None");
      assert.match(hollow().textContent, /0 namespaces · 0 design workspaces/);
      const orgId = structure(ui).activeOrganisationId,
        toggle = '[data-action="structure-tree-toggle"][data-key="org:' + orgId + '"]';
      ui.click(toggle);
      assert.equal(ui.get(toggle).getAttribute("aria-expanded"), "false");
      const own = ui.get(toggle).closest("li");
      assert.equal(own.querySelector("ul"), null, "a collapsed organisation hides its branches");
      assert.match(own.textContent, /Default organisation/);
      ui.click(toggle);
      assert.ok(ui.get(toggle).closest("li").querySelector("ul"));
    });

    test("Manage structure in the context menu opens the organisations page and closes the menu", (t) => {
      const ui = workspace(t);
      ui.click(".context-switch");
      assert.equal(ui.get("#context-menu").hidden, false);
      ui.click('#context-menu [data-action="manage-structure"]');
      assert.match(ui.get("h1").textContent, /Manage organisations/);
      assert.ok(ui.get(".structure-tree"));
      assert.equal(ui.get("#context-menu").hidden, true);
    });

    test("structure forms reject a renamed default namespace and a namespace from another organisation, even from altered controls", (t) => {
      const ui = workspace(t),
        model = structure(ui),
        org = addStructure(ui, "organisations", "Other owner"),
        foreignNs = structure(ui).namespaces.find((ns) => ns.organisationId === org.id);
      manage(ui, "namespaces");
      ui.click('[data-action="structure-edit"][data-kind="namespaces"][data-id="' + model.activeNamespaceId + '"]');
      assert.ok(ui.get("#structure-name").readOnly, "the default namespace name is read-only");
      ui.field("#structure-name", "renamed", "input");
      ui.click('[data-action="structure-save"]');
      assert.match(ui.get(".config-error").textContent, /The default namespace keeps its name\./);
      assert.equal(structure(ui).namespaces.find((ns) => ns.id === model.activeNamespaceId).name, "default");
      ui.click('[data-action="structure-cancel"]');
      manage(ui, "workspaces");
      ui.click('[data-action="structure-new"][data-kind="workspaces"]');
      ui.field("#structure-name", "Cross-owner session", "input");
      const select = ui.get("#structure-namespace"),
        foreign = ui.d.createElement("option");
      foreign.value = foreignNs.id;
      select.append(foreign);
      ui.field("#structure-namespace", foreignNs.id);
      ui.click('[data-action="structure-save"]');
      assert.match(ui.get(".config-error").textContent, /Select a namespace owned by this organisation\./);
      assert.equal(structure(ui).workspaces.some((w) => w.name === "Cross-owner session"), false);
    });

    test("role and engine choices outside the offered options are ignored", (t) => {
      const ui = workspace(t);
      const inject = (selector, value) => {
        const option = ui.d.createElement("option");
        option.value = option.textContent = value;
        ui.get(selector).append(option);
        ui.field(selector, value);
      };
      inject("#engine-select", "Spark");
      assert.equal(ui.saved().engine, "DuckDB");
      assert.equal(ui.get("#engine-select").value, "Spark", "nothing re-rendered");
      assert.equal(ui.saved().structure.sessions[structure(ui).activeWorkspaceId].contexts[structure(ui).activeNamespaceId].dirty, false);
      inject("#role-select", "Superuser");
      assert.equal(ui.saved().session.role, "Administrator");
      assert.equal(toastText(), "");
    });

    // ---- The Pipelines page and saved pipelines.

    test("the Pipelines page describes partial, reconstructed and unreadable saved pipelines, and opens what can be opened", (t) => {
      let design = null;
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const context = contextOf(s);
          design = context.draft;
          for (const key of ["draft", "savedRevision"])
            Object.assign(context[key], { pipelineId: "current-pipeline", name: "Current pipeline" });
          const { name: _name, ...unnamed } = design.bindings[0];
          const defs = s.namespaceData[s.activeNamespaceId].definitions;
          delete defs.find((d) => d.id === "daily-holdings").content;
          const pipeline = (id, name, extra) => ({ id, name, kind: "Pipeline", version: 1, icon: "workflow", ...extra });
          defs.push(
            pipeline("earlier-snapshot", "Earlier snapshot", {
              description: "Snapshot of the earlier local pipeline.",
              content: JSON.stringify({ stages: design.stages, sql: design.sql }),
            }),
            pipeline("undocumented", "Undocumented", {
              version: 2,
              content: JSON.stringify({
                stages: [design.stages[0]],
                bindings: [{ ...unnamed, alias: "Positions" }],
                output: { format: "JSON", name: "positions.json", mode: "CREATE_NEW" },
                engine: "SQLite",
              }),
            }),
            pipeline("unreadable", "Unreadable", { description: "Edited by hand.", content: "{broken" }),
            pipeline("foreign", "Foreign", {
              content: JSON.stringify({ namespaceId: "namespace-elsewhere", stages: design.stages }),
            }),
            pipeline("no-stages", "No stages", { content: JSON.stringify({ stages: [] }) }),
            pipeline("reconstructed", "Reconstructed", { version: 5 }),
            pipeline("reconstructed-copy", "Reconstructed copy", {
              content: JSON.stringify({ pipelineId: "reconstructed", version: 5, stages: design.stages, bindings: [design.bindings[0]] }),
            }),
            pipeline("lost", "Lost"),
          );
        }),
      );
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      assert.match(ui.get('tr[data-pipeline-id="current-pipeline"]').textContent, /Migrated.*Open in workbench/s);
      assert.equal(flowOf(ui, "earlier-snapshot"), "No inputs → 6 stages → CSV");
      assert.equal(engineOf(ui, "earlier-snapshot"), "Automatic");
      assert.match(ui.get('tr[data-pipeline-id="earlier-snapshot"]').textContent, /Snapshot/);
      assert.equal(flowOf(ui, "undocumented"), "Positions → 1 stages → JSON");
      assert.equal(engineOf(ui, "undocumented"), "SQLite");
      assert.equal(ui.get('tr[data-pipeline-id="undocumented"] td').querySelector("small"), null, "no description line");
      assert.match(ui.get('tr[data-pipeline-id="unreadable"] td').textContent, /Edited by hand\./);
      for (const id of ["unreadable", "foreign", "no-stages", "lost"])
        assert.equal(flowOf(ui, id), "Configuration unavailable", id);
      assert.equal(flowOf(ui, "reconstructed"), design.bindings[0].name + " → 6 stages → CSV", "rebuilt from a saved copy of the same version");
      assert.equal(
        flowOf(ui, "daily-holdings"),
        D.initialBindings.map((b) => b.name).join(" + ") + " → 6 stages → CSV",
        "the sample pipeline is rebuilt from the sample",
      );
      assert.equal(engineOf(ui, "daily-holdings"), "Automatic");
      pipelineAction(ui, "open-pipeline", "unreadable");
      assert.match(toastText(), /This saved pipeline has an invalid configuration\./);
      pipelineAction(ui, "open-pipeline", "foreign");
      assert.match(toastText(), /This saved pipeline has an invalid configuration\./, "a pipeline from another namespace is refused");
      pipelineAction(ui, "open-pipeline", "lost");
      assert.match(toastText(), /This pipeline has no saved configuration to reopen\./);
      assert.match(ui.get("h1").textContent, /Pipelines/);
      assert.equal(ui.saved().pipelineId, "current-pipeline");
      pipelineAction(ui, "configure-pipeline", "reconstructed");
      assert.match(ui.get("h1").textContent, /Configure pipeline/);
      assert.equal(ui.get("#new-pipeline-name").value, "Reconstructed");
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      pipelineAction(ui, "open-pipeline", "daily-holdings");
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      assert.equal(ui.saved().pipelineId, "daily-holdings");
      assert.equal(contextOf(structure(ui)).draft.bindings.length, D.initialBindings.length);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      pipelineAction(ui, "open-pipeline", "earlier-snapshot");
      assert.match(ui.get("h1").textContent, /Earlier snapshot/);
      let draft = contextOf(structure(ui)).draft;
      assert.equal(draft.output.name, "output.csv", "a snapshot without output settings gets the default output");
      assert.deepEqual(draft.bindings, []);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      pipelineAction(ui, "open-pipeline", "undocumented");
      assert.match(ui.get("h1").textContent, /Undocumented/);
      draft = contextOf(structure(ui)).draft;
      assert.equal(draft.sql, "");
      assert.equal(draft.engine, "SQLite");
      assert.equal(draft.bindings[0].alias, "Positions");
      assert.equal(ui.get(".stage-card.active").dataset.id, design.stages[0].id, "without a SQL stage the first stage is selected");
    });

    test("a pipeline recorded as open but without stages reopens from its saved configuration", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          contextOf(s).draft.stages = [];
        }),
      );
      assert.match(ui.get(".scope-empty").textContent, /Ready to build a pipeline/);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      assert.match(ui.get("#app").textContent, /No pipeline is open in Demo workspace\./);
      assert.doesNotMatch(ui.get('tr[data-pipeline-id="daily-holdings"]').textContent, /Open in workbench/);
      pipelineAction(ui, "open-pipeline", "daily-holdings");
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      assert.equal(ui.saved().stages.length, 6);
    });

    // ---- Configuration bundles.
    const loadBundle = async (ui, text) => {
      document.getElementById("toast-root").innerHTML = "";
      const input = ui.get("#bundle-file");
      Object.defineProperty(input, "files", {
        configurable: true,
        value: text === null ? [] : [new File([text], "bundle.json", { type: "application/json" })],
      });
      input.dispatchEvent(new Event("change", { bubbles: true }));
      if (text === null) return;
      const deadline = Date.now() + 3000;
      while (!/Imported|not a Unify|role cannot/.test(toastText()) && !ui.d.querySelector(".modal") && Date.now() < deadline) await wait(15);
    };

    test("a downgrade invalidates an import review and a pending automatic import", async t => {
      const ui = workspace(t), files = captureDownloads(t);
      asRole(ui, "Publisher");
      ui.click('[data-action="versions"]');
      ui.click('[data-action="export-design"]');
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      await loadBundle(ui, await files[0].blob.text());
      const confirm = ui.get('[data-action="confirm-bundle-import"]');
      asRole(ui, "Editor");
      const before = ui.stored();
      ui.get("#main-content").append(confirm);
      confirm.click();
      assert.ok(before === ui.stored());
      assert.equal(ui.d.querySelector(".modal"), null);
      asRole(ui, "Publisher");
      const pending = loadBundle(ui, JSON.stringify({ bundleVersion: 1, resources: [
        { kind: "Pipeline", id: "late", name: "Late pipeline", version: 1, content: { stages: D.stages, sql: D.sql } },
      ] }));
      asRole(ui, "Editor");
      const downgraded = ui.stored();
      await pending;
      assert.ok(downgraded === ui.stored(), "read completion must recheck permission");
    });

    test("bundle review stops the entire import for missing input dependencies", async (t) => {
      const ui = workspace(t), files = captureDownloads(t);
      ui.click('[data-action="versions"]');
      ui.click('[data-action="export-design"]');
      const bundle = JSON.parse(await files[0].blob.text());
      bundle.resources = bundle.resources.filter(r => r.kind !== "Provider");
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      const before = ui.saved().definitions.length;
      await loadBundle(ui, JSON.stringify(bundle));
      assert.match(ui.get('[role="dialog"]').textContent, /missing reader/);
      assert.ok(ui.get('[data-action="confirm-bundle-import"]').disabled);
      assert.equal(ui.saved().definitions.length, before);
    });

    test("a bundle without name clashes imports at once under its own names, including a pipeline saved without bindings", async (t) => {
      const ui = workspace(t),
        files = captureDownloads(t);
      ui.click('[data-action="versions"]');
      ui.click('[data-action="export-design"]');
      const bundle = JSON.parse(await files[0].blob.text());
      const imports = addStructure(ui, "namespaces", "Imports");
      chooseNamespace(ui, imports.id);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      await loadBundle(ui, null);
      assert.equal(toastText(), "", "choosing no file does nothing");
      assert.equal(ui.d.querySelector(".modal"), null);
      await loadBundle(ui, JSON.stringify(bundle));
      assert.equal(ui.d.querySelector(".modal"), null, "nothing to rename");
      assert.match(toastText(), new RegExp("Imported " + bundle.resources.length + " resources into namespace Imports\\."));
      const saved = ui.saved();
      for (const r of bundle.resources.filter((r) => r.kind === "Provider"))
        assert.ok(saved.providers.some((p) => p.name === r.name), r.name);
      const pipeline = saved.definitions.find((d) => d.kind === "Pipeline");
      assert.equal(pipeline.name, bundle.resources.find((r) => r.kind === "Pipeline").name);
      assert.match(ui.get('tr[data-pipeline-id="' + pipeline.id + '"]').textContent, /Imported/);
      const handmade = {
        bundleVersion: 1,
        resources: [{ kind: "Pipeline", id: "handmade", name: "Handmade pipeline", version: 1, content: { stages: D.stages, sql: D.sql } }],
      };
      await loadBundle(ui, JSON.stringify(handmade));
      assert.match(toastText(), /Imported 1 resources into namespace Imports\./);
      const imported = ui.saved().definitions.find((d) => d.name === "Handmade pipeline"),
        content = JSON.parse(imported.content);
      assert.equal(content.namespaceId, imports.id);
      assert.equal(content.pipelineId, imported.id);
      assert.equal(content.bindings, undefined);
      assert.equal(flowOf(ui, imported.id), "No inputs → 6 stages → CSV");
    });

    // ---- Ctrl+K search, definitions and older data.
    test("Ctrl+K search says when nothing matches", (t) => {
      const ui = workspace(t);
      key(ui, { key: "k", ctrlKey: true });
      ui.field("#command-search", "no-such-thing-anywhere", "input");
      assert.equal(ui.d.querySelectorAll("#command-results .command-result").length, 0);
      assert.match(ui.get("#command-results").textContent, /No matching providers, bindings, definitions, or connections\./);
      ui.field("#command-search", "connection", "input");
      assert.ok(ui.d.querySelectorAll('#command-results [data-action="connection-detail"]').length > 0);
    });

    test("revising the sample output mapping starts from the exposure view's columns", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="output-mapping"]');
      ui.click('[data-action="revise-definition"]');
      if (ui.d.querySelector('[data-action="config-section"][data-section="fields"]'))
        ui.click('[data-action="config-section"][data-section="fields"]');
      const names = [...ui.d.querySelectorAll('[data-config-column="name"]')].map((input) => input.value);
      assert.deepEqual(names, D.providers.find((p) => p.id === "exposure-view").columns.map((c) => c.name));
    });

    test("inspecting a pinned definition version that is no longer saved closes the dialog and changes nothing", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const data = s.namespaceData[s.activeNamespaceId];
          data.definitions.find((d) => d.id === "normalize-rules").version = 3;
          data.snapshots = [];
        }),
      );
      const before = ui.stored();
      ui.click('[data-action="provider-detail"][data-id="exposure-view"]');
      ui.click('[data-action="provider-section"][data-section="Dependencies"]');
      ui.click('[data-action="definition"][data-id="exposure-query"][data-version="3"]');
      assert.match(ui.get('[role="dialog"]').textContent, /Pinned version/, "an available version opens");
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="provider-detail"][data-id="exposure-view"]');
      ui.click('[data-action="provider-section"][data-section="Dependencies"]');
      ui.click('[data-action="definition"][data-id="normalize-rules"][data-version="2"]');
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.equal(ui.stored(), before);
    });

    test("bindings saved without a provider snapshot take the catalogue's current contract", (t) => {
      const legacy = {
        name: "Older bindings",
        bindings: D.initialBindings.map(({ providerSnapshot, ...binding }) => binding),
      };
      const ui = workspace(t, JSON.stringify(legacy));
      assert.match(ui.get("h1").textContent, /Older bindings/);
      assert.equal(ui.rows(), 12);
      const bindings = contextOf(structure(ui)).draft.bindings;
      assert.deepEqual(
        bindings.map((b) => b.providerSnapshot.id),
        D.initialBindings.map((b) => b.providerId),
      );
      assert.equal(bindings[0].providerSnapshot.version, D.providers.find((p) => p.id === "holdings-reader").version);
    });

    test("a provider's detail dialog switches between its saved versions", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const data = s.namespaceData[s.activeNamespaceId],
            current = data.providers.find((p) => p.id === "instruments-reader");
          data.providerVersions = [{ ...current, version: current.version - 1, description: "The first instrument contract." }];
        }),
      );
      ui.click('[data-action="provider-detail"][data-id="instruments-reader"]');
      const current = D.providers.find((p) => p.id === "instruments-reader");
      assert.equal(ui.get("#provider-version").value, String(current.version));
      assert.doesNotMatch(ui.get('[role="dialog"]').textContent, /The first instrument contract\./);
      ui.field("#provider-version", String(current.version - 1));
      assert.equal(ui.get("#provider-version").value, String(current.version - 1));
      assert.match(ui.get('[role="dialog"]').textContent, /The first instrument contract\./);
    });

    test("older saved source definitions without a display name become connections named after the source", (t) => {
      const legacy = {
        name: "Older sources",
        sourceDefinitions: [
          { id: "legacy-plain", name: "plain_source", format: "CSV", location: "/data/plain.csv", description: "Plain source." },
        ],
      };
      const ui = workspace(t, JSON.stringify(legacy));
      const connection = ui.saved().connections.find((c) => c.id === "legacy-plain");
      assert.equal(connection.name, "plain_source");
      assert.equal(connection.connector, "CSV");
      ui.click('[data-action="navigate"][data-view="sources"]');
      assert.match(ui.get("#source-grid").textContent, /plain_source/);
    });

    test("a job saved while publishing is reported as abandoned with an unknown destination outcome", (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const runs = s.namespaceData[s.activeNamespaceId].runs;
          runs.unshift({ ...runs[0], id: "run-interrupted", status: "Running", phase: "publishing", destination: "Writing" });
        }),
      );
      const run = ui.saved().runs.find((r) => r.id === "run-interrupted");
      assert.equal(run.status, "Abandoned");
      assert.equal(run.destination, "Unknown");
      assert.match(run.error, /was not restarted/);
      ui.click('[data-action="navigate"][data-view="runs"]');
      ui.click('[data-action="run-detail"][data-id="run-interrupted"]');
      assert.match(ui.get('[role="dialog"]').textContent, /Destination outcome\s*Unknown/);
    });

    // ---- Page-level controls handled at start-up.
    test("signing in with a blank name uses Demo User, and a name without letters or digits gets the principal user", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="sign-out"]');
      ui.field("#sign-in-name", "   ");
      ui.click('[data-action="sign-in"]');
      assert.deepEqual(ui.saved().session, { principal: "demo.user", name: "Demo User", role: "Editor" });
      assert.match(ui.get("[data-session-user]").textContent, /Demo User/);
      ui.click('[data-action="sign-out"]');
      ui.field("#sign-in-name", "!!!");
      ui.field("#sign-in-role", "Viewer");
      ui.click('[data-action="sign-in"]');
      assert.deepEqual(ui.saved().session, { principal: "user", name: "!!!", role: "Viewer" });
      assert.match(toastText(), /Signed in as !!! with the Viewer role \(simulated\)\./);
    });

    test("actions redrawn by a catalogue search stay disabled for a Viewer, and a forced click is still refused", (t) => {
      const ui = workspace(t);
      asRole(ui, "Viewer");
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="catalogue-mode"][data-mode="list"]');
      ui.field("#provider-search", "Holdings", "input");
      const before = ui.stored();
      // The redrawn list keeps the role's restrictions.
      const configure = ui.get('#provider-directory [data-action="config-provider"]');
      assert.equal(configure.disabled, true);
      assert.match(configure.title, /The Viewer role cannot do this: registering providers/);
      // Even a control forced back on is refused by the click handler.
      configure.disabled = false;
      configure.click();
      assert.match(toastText(), /The Viewer role cannot do this: registering providers.* needs .*Publisher.*Nothing was changed\./);
      assert.match(ui.get("h1").textContent, /Catalogue/);
      assert.equal(ui.stored(), before);
    });

    test("a click inside a dialog does not close it; a click on the backdrop does", (t) => {
      const ui = workspace(t);
      key(ui, { key: "k", ctrlKey: true });
      ui.click(".command-modal");
      ui.click("#command-search");
      assert.ok(ui.get(".command-modal"), "the dialog stays open");
      ui.click(".backdrop");
      assert.equal(ui.d.querySelector(".modal"), null);
    });

    test("while a preview runs, design changes are refused with a message", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="run-pipeline"]');
      assert.ok(ui.get(".progress-strip"));
      const selected = ui.get(".stage-card.active").dataset.id;
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      assert.match(toastText(), /Cancel or finish the current local preview before changing the design\./);
      assert.equal(ui.get(".stage-card.active").dataset.id, selected);
      await finishPreview(ui);
    });

    test("scrolling the SQL editor keeps the highlighted copy and line numbers aligned", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      const lines = Array.from({ length: 200 }, (_, i) => "-- line " + i).join("\n");
      ui.field("#sql-editor", D.sql + "\n" + lines, "input");
      const editor = ui.get("#sql-editor");
      editor.scrollTop = 400;
      assert.ok(editor.scrollTop > 0, "the editor scrolls");
      editor.dispatchEvent(new Event("scroll"));
      assert.equal(ui.get("#code-highlight").scrollTop, editor.scrollTop);
      assert.equal(ui.get("#line-numbers").scrollTop, editor.scrollTop);
    });

    test("stage settings reject an invalid parameter value, stage name or result alias, and rename an alias nothing queries", (t) => {
      const ui = workspace(t);
      const query = () => ui.saved().structure.sessions[structure(ui).activeWorkspaceId].contexts[structure(ui).activeNamespaceId].draft.stages;
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.field('[name="minimum-units"]', "2.5");
      assert.equal(ui.get('[name="minimum-units"]').getAttribute("aria-invalid"), "true");
      assert.match(toastText(), /INT32|whole|integer|number/i);
      assert.equal(query().find((s) => s.id === "query").parameters[0].value, 0);
      ui.field('[name="stage-name"]', "   ");
      assert.equal(ui.get('[name="stage-name"]').getAttribute("aria-invalid"), "true");
      assert.ok(/name/i.test(toastText()), toastText());
      ui.field('[name="stage-name"]', D.stages.find((s) => s.id === "normalize").name);
      assert.match(toastText(), /name/i);
      assert.equal(query().find((s) => s.id === "query").name, D.stages.find((s) => s.id === "query").name);
      ui.field('[name="stage-output"]', "1 bad alias");
      assert.match(toastText(), /Use a unique result alias containing letters, numbers, and underscores\./);
      ui.field('[name="stage-output"]', "EnrichedHoldings");
      assert.match(toastText(), /unique result alias/, "an alias used by another stage is refused");
      assert.equal(query().find((s) => s.id === "query").output, "PortfolioExposure");
      ui.click('[data-action="select-stage"][data-id="validate"]');
      ui.field('[name="stage-output"]', "CheckedExposure");
      assert.equal(ui.d.querySelector(".modal"), null, "no query refers to the alias");
      const stages = query();
      assert.equal(stages.find((s) => s.id === "validate").output, "CheckedExposure");
      assert.equal(stages.find((s) => s.id === "output").input, "CheckedExposure", "the Output stage reads the new alias");
      assert.equal(ui.get('[name="stage-output"]').value, "CheckedExposure");
    });

    test("Ctrl+Enter previews only on the workbench, and Ctrl+Enter or Ctrl+S stop when unapplied stage edits fail their check", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      key(ui, { key: "k", ctrlKey: true });
      key(ui, { key: "Enter", ctrlKey: true });
      assert.equal(ui.d.querySelector(".progress-strip"), null, "no preview from the Pipelines page");
      key(ui, { key: "Escape" });
      ui.click('[data-action="navigate"][data-view="workspace"]');
      ui.click('[data-action="select-stage"][data-id="validate"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.field('[data-config-list="rules"][data-index="0"][data-key="operation"]', "allowed");
      ui.field('[data-config-list="rules"][data-index="0"][data-key="value"]', "not a JSON array");
      const runs = ui.saved().runs.length;
      key(ui, { key: "Enter", ctrlKey: true });
      assert.match(toastText(), /Fix the stage configuration first/);
      assert.equal(ui.d.querySelector(".progress-strip"), null, "no preview");
      assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
      document.getElementById("toast-root").innerHTML = "";
      key(ui, { key: "s", ctrlKey: true });
      assert.match(toastText(), /Fix the stage configuration first/);
      assert.equal(ui.d.querySelector(".modal"), null, "no Save version dialog");
      assert.equal(ui.saved().runs.length, runs);
    });

    test("the data browser resizes by dragging, by Shift+arrow in larger steps, ignores other keys and resets only on its handle", (t) => {
      const ui = workspace(t);
      const handle = () => ui.get(".browser-resizer"),
        width = (app = ui) => app.get(".workbench").style.getPropertyValue("--browser-width");
      handle().setPointerCapture = () => {};
      const left = ui.get(".explorer").getBoundingClientRect().left;
      handle().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: left + 226 }));
      assert.ok(ui.get(".workbench").classList.contains("resizing"));
      handle().dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: left + 300 }));
      assert.equal(width(), "300px");
      handle().dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: left + 300 }));
      assert.equal(ui.get(".workbench").classList.contains("resizing"), false);
      assert.equal(handle().getAttribute("aria-valuenow"), "300");
      assert.equal(width(workspace(t, ui.stored())), "300px", "the dragged width is kept");
      const app = workspace(t);
      const resizer = app.get(".browser-resizer"),
        start = Math.round(app.get(".explorer").getBoundingClientRect().width);
      key(app, { key: "ArrowRight", shiftKey: true }, resizer);
      assert.equal(app.get(".browser-resizer").getAttribute("aria-valuenow"), String(start + 80));
      key(app, { key: "a" }, app.get(".browser-resizer"));
      assert.equal(app.get(".browser-resizer").getAttribute("aria-valuenow"), String(start + 80), "other keys change nothing");
      app.get(".explorer-head").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      assert.equal(width(app), start + 80 + "px", "a double-click elsewhere keeps the width");
      // A right-button press does not start a drag.
      app.get(".browser-resizer").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2, pointerId: 1 }));
      assert.equal(app.get(".workbench").classList.contains("resizing"), false);
    });

    test("collapsing a data browser category during a search lasts only for that search", (t) => {
      const ui = workspace(t);
      const group = (name) => ui.d.querySelector('#explorer-items details[data-browser-group="' + name + '"]');
      ui.field("#source-search", "Holdings", "input");
      const files = group("Files");
      assert.equal(files.open, true);
      files.open = false;
      files.dispatchEvent(new Event("toggle"));
      assert.equal(group("Files").querySelector(".provider-tree-item, .browser-group-items"), null, "its entries are hidden");
      ui.field("#source-search", "", "input");
      assert.equal(group("Files").open, true, "the saved state is unchanged");
      ui.field("#source-search", "Holdings", "input");
      assert.equal(group("Files").open, true, "a new search opens it again");
      assert.equal(workspace(t, ui.stored()).d.querySelector('#explorer-items details[data-browser-group="Files"]').open, true);
    });

    test("an older saved minimum-units value seeds the query parameter", (t) => {
      const ui = workspace(t, JSON.stringify({ name: "Older parameters", minimumUnits: 100 }));
      assert.equal(ui.rows(), 10);
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.equal(ui.get('[name="minimum-units"]').value, "100");
    });

    test("a design that was never saved as a pipeline exports its bundle with a draft identifier", async (t) => {
      const ui = workspace(
        t,
        storedWith(t, (_, s) => {
          const ns = s.activeNamespaceId,
            design = contextOf(s).draft;
          s.workspaces.push({ id: "workspace-unsaved", organisationId: s.activeOrganisationId, name: "Unsaved design" });
          s.sessions["workspace-unsaved"] = {
            namespaceId: ns,
            contexts: { [ns]: { savedRevision: null, draft: { ...design, name: "Never saved", pipelineId: null } } },
          };
        }),
      );
      chooseWorkspace(ui, "workspace-unsaved");
      assert.match(ui.get("h1").textContent, /Never saved/);
      const files = captureDownloads(t);
      ui.click('[data-action="versions"]');
      ui.click('[data-action="export-design"]');
      const bundle = JSON.parse(await files[0].blob.text()),
        pipeline = bundle.resources.find((r) => r.kind === "Pipeline");
      assert.equal(pipeline.id, "draft");
      assert.equal(pipeline.name, "Never saved");
    });
  }
  {
    // ---- Coverage: workbench
    const waitFor = async (condition, message, ms = 3000) => {
      const deadline = Date.now() + ms;
      while (!condition() && Date.now() < deadline) await wait(15);
      assert.ok(condition(), message);
    };
    const toastText = (ui) => ui.d.querySelector("#toast-root .toast")?.textContent || "";
    const sqlEditor = (ui, sql) => {
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.field("#sql-editor", sql, "input");
    };

    test("workbench: the header search button opens workspace search; only a click on the backdrop itself closes it", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="command"]');
      assert.ok(ui.get(".command-modal"));
      assert.equal(ui.d.activeElement, ui.get("#command-search"), "the search field has focus");
      ui.click("#command-search");
      assert.ok(ui.d.querySelector(".command-modal"), "a click inside the dialog keeps it open");
      ui.click(".backdrop");
      assert.equal(ui.d.querySelector(".command-modal"), null, "a click on the backdrop closes it");
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    });

    test("workbench: Run history's Open workbench returns to the pipeline workbench", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="runs"]');
      assert.match(ui.get("h1").textContent, /Run history/);
      ui.click('[data-action="open-workspace"]');
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      assert.ok(ui.get("#sql-editor"));
    });

    test("workbench: unmatched join records are reported, and Inspect opens the Issues tab", async (t) => {
      const ui = workspace(t);
      sqlEditor(ui, D.branchSQL.replace("ON h.isin = i.isin", "ON h.portfolio = i.isin"));
      ui.click('[data-action="run-pipeline"]');
      await finishPreview(ui);
      assert.match(ui.get(".results-message").textContent, /input records did not match a joined dataset/);
      ui.click('[data-action="show-issues"]');
      assert.equal(ui.get('[data-action="result-tab"][data-tab="issues"]').getAttribute("aria-selected"), "true");
      assert.match(ui.get("#result-content").textContent, /no matching instrument|did not match|unmatched/i);
    });

    test("workbench: Open in workbench loads a saved SQL query definition into the SQL stage", (t) => {
      const ui = workspace(t);
      sqlEditor(ui, "SELECT h.portfolio FROM NormalizedHoldings AS h;");
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="exposure-query"]');
      ui.click('[data-action="use-query"]');
      ui.click('[data-action="confirm-replacement"]');
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      assert.equal(ui.get('[data-action="select-stage"][data-id="query"]').getAttribute("aria-pressed"), "true");
      assert.equal(ui.get("#sql-editor").value, D.sql);
      assert.match(ui.get("[data-status-badge]").textContent, /Unsaved changes/);
    });

    test("workbench: a data browser field is inserted into the SQL select list", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
      if (!ui.d.querySelector('[data-action="insert-field"][data-source="holdings"]'))
        ui.click('[data-action="source-toggle"][data-id="holdings"]');
      ui.click('[data-action="insert-field"][data-source="holdings"][data-field="price"]');
      assert.equal(ui.get('[data-action="select-stage"][data-id="query"]').getAttribute("aria-pressed"), "true");
      assert.match(ui.get("#sql-editor").value, /AS marketValue, h\.price\nFROM EnrichedHoldings/);
      assert.match(toastText(ui), /Inserted h\.price\. Use AS/);
    });

    test("workbench: the guide's query-error example previews a failing query; without a SQL stage it only warns", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="guide"]');
      ui.click('[data-action="invalid-example"]');
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.match(ui.get("#sql-editor").value, /InstrumentMaster AS i/);
      await finishPreview(ui);
      assert.equal(ui.get('[data-action="result-tab"][data-tab="issues"]').getAttribute("aria-selected"), "true");
      assert.match(ui.get("#result-content").textContent, /InstrumentMaster/);
      // Without a SQL query stage the example has nowhere to go.
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="remove-stage"]');
      ui.click('[data-action="confirm-remove-stage"]');
      assert.equal(stageNames(ui).includes("query"), false);
      const before = ui.saved().runs.length;
      ui.click('[data-action="guide"]');
      ui.click('[data-action="invalid-example"]');
      assert.match(toastText(ui), /Open a SQL pipeline before using this example/);
      assert.ok(ui.d.querySelector('[role="dialog"]'), "the guide stays open");
      assert.equal(ui.d.querySelector(".progress-strip"), null, "no preview starts");
      assert.equal(ui.saved().runs.length, before);
    });

    test("workbench: Check query reports passing checks, or the first issue on the Issues tab", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="validate-query"]');
      assert.match(toastText(ui), /Local query and input checks passed/);
      assert.match(ui.get("#query-status").textContent, /Prototype checks passed/);
      assert.ok(ui.get("#query-status").classList.contains("valid"));
      sqlEditor(ui, D.sql.replace("FROM EnrichedHoldings", "FROM MissingDataset"));
      assert.doesNotMatch(ui.get("#query-status").textContent, /Prototype checks passed/, "an edit clears the check");
      ui.click('[data-action="validate-query"]');
      assert.match(toastText(ui), /MissingDataset/);
      assert.equal(ui.get('[data-action="result-tab"][data-tab="issues"]').getAttribute("aria-selected"), "true");
      assert.match(ui.get("#result-content").textContent, /MissingDataset/);
      assert.doesNotMatch(ui.get("#query-status").textContent, /Prototype checks passed/);
      assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false, "a failed check is not executable");
    });

    // A legacy (pre-structure) saved design, which every start migrates.
    const legacyDesign = (overrides = {}) =>
      JSON.stringify({
        name: "Daily holdings enrichment",
        version: 3,
        pipelineId: "daily-holdings",
        sql: D.sql,
        stages: D.stages,
        bindings: D.initialBindings,
        providers: D.providers,
        connections: D.connections,
        ...overrides,
      });

    test("workbench: a stage added while Output is selected goes before Output; new stages start with default rules and keys", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Transform"]');
      assert.match(toastText(ui), /Stage added/);
      const saveDraft = () => {
        ui.click('[data-action="save-version"]');
        ui.click('[data-action="confirm-save"]');
        return ui.saved().stages;
      };
      let stages = saveDraft();
      assert.equal(stages.at(-1).kind, "Output", "Output stays last");
      const transform = stages.at(-2);
      assert.equal(transform.kind, "Transform");
      assert.equal(transform.input, "ValidatedExposure", "it reads the result before Output");
      assert.deepEqual(transform.rules, [], "a new Transform starts without rules");
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Validation"]');
      ui.click('[data-action="save-version"]');
      ui.click('[data-action="confirm-save"]');
      const validation = ui.saved().stages.at(-2);
      assert.equal(validation.kind, "Validation");
      assert.deepEqual(validation.rules, [], "a new Validation starts without rules");
      ui.click('[data-action="select-stage"][data-id="' + validation.id + '"]');
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Join"]');
      assert.ok(ui.get(".editor-card .inline-config"), "the Join opens in its inline editor");
      stages = saveDraft();
      const join = stages.at(-2);
      assert.equal(join.kind, "Join");
      assert.equal(join.input, validation.output, "it follows the selected stage");
      assert.equal(join.joinType, "LEFT");
      assert.equal(join.rightInput, "Instruments");
      assert.deepEqual(join.keys, [{ left: "isin", right: "isin" }]);
      assert.equal(join.cardinality, "many-to-one");
      assert.equal(ui.get('[data-action="select-stage"][data-id="' + join.id + '"]').getAttribute("aria-pressed"), "true");
    });

    test("workbench: saving a version needs a pipeline name", (t) => {
      const ui = workspace(t);
      const version = ui.saved().version;
      ui.click('[data-action="save-version"]');
      ui.field("#save-name", "   ", "input");
      ui.click('[data-action="confirm-save"]');
      assert.equal(ui.get("#modal-error").textContent, "Give the pipeline a name.");
      assert.ok(ui.get('[role="dialog"]'), "the dialog stays open");
      assert.equal(ui.saved().version, version, "no version is saved");
    });

    test("workbench: without browser storage a saved version still exists for the session and the user is told to export", (t) => {
      const ui = workspace(t);
      current?.stop();
      const broken = {
        length: 0,
        key: () => null,
        getItem: () => null,
        setItem: () => {
          throw new Error("QuotaExceededError");
        },
        removeItem: () => {},
        clear: () => {},
      };
      const instance = window.UnifyApp.start({ storage: broken });
      t.after(() => instance.stop());
      ui.click('[data-action="save-version"]');
      ui.click('[data-action="confirm-save"]');
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.match(ui.get("[data-status-badge]").textContent, /^v4$/, "the version exists in this session");
      assert.match(toastText(ui), /export/i, "the user is told to export to keep it");
    });

    test("workbench: a toast clears itself after a few seconds", { timeout: 10000 }, async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="validate-query"]');
      assert.match(toastText(ui), /checks passed/);
      const shown = Date.now();
      await waitFor(() => !ui.d.querySelector("#toast-root .toast"), "the toast is removed", 6000);
      assert.ok(Date.now() - shown >= 4000, "it stays long enough to read");
    });

    test("workbench: Run history and an open run dialog follow a background execution without a click", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="run-pipeline"]');
      await finishPreview(ui);
      ui.click('[data-action="execute-pipeline"]');
      ui.click('[data-action="confirm-execution"]');
      ui.click('[data-action="navigate"][data-view="runs"]');
      const firstRow = () => ui.get(".list-table tbody tr");
      assert.match(firstRow().textContent, /Queued/);
      assert.ok(firstRow().querySelector(".badge.blue"), "a waiting job has a blue badge");
      await waitFor(() => /Running/.test(firstRow().textContent), "the list shows the job running");
      await waitFor(() => /Completed/.test(firstRow().textContent), "the list shows the job completed");
      assert.ok(firstRow().querySelector(".badge.green"));
      // A run dialog open on another page follows the job as well.
      ui.click('[data-action="navigate"][data-view="workspace"]');
      ui.click('[data-action="execute-pipeline"]');
      ui.click('[data-action="confirm-execution"]');
      const id = ui.saved().runs[0].id;
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="run-detail"][data-id="' + id + '"]');
      assert.match(ui.get('[role="dialog"]').textContent, /Queued|Running/);
      await waitFor(() => /Completed/.test(ui.d.querySelector('[role="dialog"]')?.textContent || ""), "the dialog shows the job completed");
    });

    test("workbench: Ctrl+Enter while a preview runs starts nothing new; on an empty workbench it asks for a pipeline", async (t) => {
      const ui = workspace(t);
      const before = ui.saved().runs.length;
      ui.click('[data-action="run-pipeline"]');
      assert.ok(ui.get(".progress-strip"));
      key(ui, { key: "Enter", ctrlKey: true }, ui.d.body);
      await finishPreview(ui);
      assert.equal(ui.saved().runs.length, before + 1, "only the first preview ran");
      const empty = workspace(t, legacyDesign({ stages: [] }));
      assert.equal(empty.d.querySelector('[data-action="run-pipeline"]'), null);
      key(empty, { key: "Enter", ctrlKey: true }, empty.d.body);
      assert.match(toastText(empty), /Create or open a pipeline in this namespace first/);
      assert.equal(empty.d.querySelector(".progress-strip"), null);
    });

    test("workbench: invalid preview settings stop a preview before it starts and show the issue", (t) => {
      const ui = workspace(t, legacyDesign({ operationSettings: { previewLimit: 0 } }));
      const before = ui.saved().runs.length;
      ui.click('[data-action="run-pipeline"]');
      assert.equal(ui.d.querySelector(".progress-strip"), null, "no preview starts");
      assert.equal(ui.get('[data-action="result-tab"][data-tab="issues"]').getAttribute("aria-selected"), "true");
      assert.match(ui.get("#result-content").textContent, /previewLimit must be a positive integer/);
      assert.equal(ui.saved().runs.length, before, "no run is recorded");
    });

    test("workbench: an Operator may cancel a running preview; a Viewer sees which roles may", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="run-pipeline"]');
      asRole(ui, "Viewer");
      const cancel = '.progress-strip [data-action="cancel-run"]';
      assert.equal(enabled(ui, cancel), false);
      assert.match(ui.get(cancel).title, /Viewer role cannot do this: cancelling runs needs Editor, Publisher, Operator, Administrator/);
      asRole(ui, "Operator");
      assert.equal(enabled(ui, cancel), true, "an Operator can cancel, though it cannot preview");
      ui.click(cancel);
      assert.equal(ui.d.querySelector(".progress-strip"), null);
      assert.equal(ui.saved().runs[0].status, "Cancelled");
      assert.match(toastText(ui), /Run cancelled/);
    });

    test("workbench: Import bundle opens the bundle file chooser", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      let opened = 0;
      ui.get("#bundle-file").addEventListener("click", (event) => {
        opened++;
        event.preventDefault();
      });
      ui.click('[data-action="import-bundle"]');
      assert.equal(opened, 1);
    });

    test("workbench: a definition saved without an icon is shown with the generic file icon", (t) => {
      const definitions = D.definitions.map((d) => (d.id === "holdings-schema" ? { ...d, icon: undefined } : d));
      const ui = workspace(t, legacyDesign({ definitions }));
      key(ui, { key: "k", ctrlKey: true });
      ui.field("#command-search", "Holdings input schema", "input");
      const hit = ui.get('#command-results [data-action="definition"][data-id="holdings-schema"]');
      assert.match(hit.querySelector("svg path").getAttribute("d"), /^M6 3h8l4 4v14H6z M14 3v5h5/);
    });

    test("workbench: SQL comments and string literals are highlighted", (t) => {
      const ui = workspace(t);
      sqlEditor(ui, "-- exposure\nSELECT 'GBP' AS currency FROM NormalizedHoldings AS h");
      assert.equal(ui.get("#code-highlight .sql-comment").textContent, "-- exposure");
      assert.equal(ui.get("#code-highlight .sql-string").textContent, "'GBP'");
      assert.equal(ui.get("#line-numbers").textContent, "1\n2");
    });

    test("workbench: a minimum-units parameter saved without a value shows an empty field", (t) => {
      const stages = D.stages.map((s) =>
        s.id === "query" ? { ...s, sql: D.sql, parameters: [{ name: "minimumUnits", type: "INT32", required: false }] } : s,
      );
      const ui = workspace(t, legacyDesign({ stages }));
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.equal(ui.get("#panel-minimum-units").value, "");
    });

    test("workbench: a Source stage whose binding is missing falls back to the stage summary", (t) => {
      const stages = D.stages.map((s) => (s.id === "load" ? { ...s, bindingId: "missing-binding" } : s));
      const ui = workspace(t, legacyDesign({ stages }));
      ui.click('[data-action="select-stage"][data-id="load"]');
      assert.equal(ui.d.querySelector(".editor-card .inline-config"), null, "no inline editor for a missing binding");
      assert.match(ui.get('.editor-card [data-action="config-stage"]').textContent, /Configure source/);
      assert.ok(ui.get(".editor-card #source-binding-select"), "a binding can be chosen");
    });

    test("workbench: legacy Join stages without keys default to matching isin against Instruments", (t) => {
      const stages = D.stages.map((s) => {
        if (s.id !== "join") return s;
        const { leftKey, rightKey, right, ...rest } = s;
        return rest;
      });
      const ui = workspace(t, legacyDesign({ stages }));
      ui.click('[data-action="save-version"]');
      ui.click('[data-action="confirm-save"]');
      const join = ui.saved().stages.find((s) => s.id === "join");
      assert.deepEqual(join.keys, [{ left: "isin", right: "isin" }]);
      assert.equal(join.rightInput, "Instruments");
    });

    test("workbench: renaming a result keeps aliases and qualified references valid, and leaves unparsable SQL alone", (t) => {
      const ui = workspace(t);
      sqlEditor(
        ui,
        "SELECT n.portfolio\nFROM NormalizedHoldings n\nJOIN NormalizedHoldings ON n.isin = NormalizedHoldings.isin",
      );
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.field("#panel-stage-output", "CleanHoldings");
      assert.match(ui.get('[role="dialog"]').textContent, /Queries updated/);
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.equal(
        ui.get("#sql-editor").value,
        "SELECT n.portfolio\nFROM CleanHoldings n\nJOIN CleanHoldings AS NormalizedHoldings ON n.isin = NormalizedHoldings.isin",
      );
      const unparsable = "SELECT 'unfinished FROM CleanHoldings";
      sqlEditor(ui, unparsable);
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.field("#panel-stage-output", "TidyHoldings");
      assert.equal(ui.d.querySelector('[role="dialog"]'), null, "no query was changed");
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.equal(ui.get("#sql-editor").value, unparsable);
    });

    test("workbench: renaming a legacy result with a quoted name keeps it as the quoted alias", (t) => {
      const stages = D.stages.map((s) =>
        s.id === "normalize" ? { ...s, output: "Normalized Holdings" } : s.id === "join" ? { ...s, input: "Normalized Holdings" } : s,
      );
      const ui = workspace(t, legacyDesign({ stages, sql: 'SELECT * FROM "Normalized Holdings" WHERE units >= ?' }));
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.field("#panel-stage-output", "CleanHoldings");
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.equal(ui.get("#sql-editor").value, 'SELECT * FROM CleanHoldings AS "Normalized Holdings" WHERE units >= ?');
    });

    test("workbench: renaming a result also renames it in a SQL stage's declared inputs", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      ui.check('[data-config-query-input="Instruments"]', false);
      ui.check('[data-config-query-input="Instruments"]', true);
      ui.click('.inline-apply [data-action="config-save"]');
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.field("#panel-stage-output", "CleanHoldings");
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      assert.equal(ui.get('[data-config-query-input="CleanHoldings"]').checked, true);
      assert.equal(ui.d.querySelector('[data-config-query-input="EnrichedHoldings"]'), null);
    });

    test("workbench: a SQL stage whose query cannot be parsed starts with no inputs selected", (t) => {
      const ui = workspace(t);
      sqlEditor(ui, "SELECT FROM WHERE");
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      const inputs = [...ui.d.querySelectorAll("[data-config-query-input]")];
      assert.ok(inputs.length > 0);
      assert.deepEqual(inputs.filter((i) => i.checked).map((i) => i.dataset.configQueryInput), []);
    });

    test("workbench: dragging the data browser edge resizes it live and saves the width when released", (t) => {
      const ui = workspace(t);
      const handle = ui.get(".browser-resizer");
      const left = ui.get(".explorer").getBoundingClientRect().left;
      handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: left + 226, pointerId: 1 }));
      assert.ok(ui.get(".workbench").classList.contains("resizing"));
      handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: left + 300, pointerId: 1 }));
      assert.equal(ui.get(".workbench").style.getPropertyValue("--browser-width"), "300px");
      assert.equal(handle.getAttribute("aria-valuenow"), "300");
      const before = ui.saved().structure;
      handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, clientX: left + 300, pointerId: 1 }));
      assert.equal(ui.get(".workbench").classList.contains("resizing"), false);
      assert.ok(before);
      const reload = workspace(t, ui.stored());
      assert.equal(reload.get(".workbench").style.getPropertyValue("--browser-width"), "300px", "the width is saved");
    });

    test("workbench: a preview with no rows says so in Results, Lineage and Activity", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.field('[name="minimum-units"]', "1000000");
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.match(ui.get("#result-content").textContent, /No matching row/);
      ui.click('[data-action="result-tab"][data-tab="lineage"]');
      assert.match(ui.get("#result-content").textContent, /No individual source record is represented/);
      ui.click('[data-action="result-tab"][data-tab="logs"]');
      assert.match(ui.get("#result-content").textContent, /0 result rows/);
    });

    test("workbench: Automatic engine selection classifies aggregate, joined-aggregate and sorted pipelines; a clean preview has no issues", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.click('[data-action="remove-stage"]');
      ui.click('[data-action="confirm-remove-stage"]');
      ui.field("#engine-select", "Automatic");
      const shapeOf = async (sql) => {
        sqlEditor(ui, sql);
        ui.click('[data-action="preview-stage"]');
        await finishPreview(ui);
        assert.equal(ui.saved().runs[0].status, "Completed", sql + ": " + ui.saved().runs[0].error);
        return ui.saved().runs[0].selection.shape;
      };
      assert.equal(await shapeOf("SELECT h.portfolio, SUM(h.units) AS units FROM NormalizedHoldings AS h WHERE h.units >= ? GROUP BY h.portfolio"), "AGGREGATE");
      ui.click('[data-action="result-tab"][data-tab="lineage"]');
      assert.match(ui.get("#result-content").textContent, /Aggregate rows represent multiple contributing records/);
      assert.equal(
        await shapeOf("SELECT i.assetClass, SUM(h.units) AS units FROM NormalizedHoldings AS h LEFT JOIN Instruments AS i ON h.isin = i.isin WHERE h.units >= ? GROUP BY i.assetClass"),
        "JOIN_AGGREGATE",
      );
      assert.equal(await shapeOf("SELECT h.portfolio, h.isin FROM NormalizedHoldings AS h WHERE h.units >= ? ORDER BY h.isin"), "SORT");
      ui.click('[data-action="result-tab"][data-tab="issues"]');
      assert.match(ui.get("#result-content").textContent, /No issues in this sample/);
    });

    test("workbench: runs saved without a kind are listed as previews or executions by their mode", (t) => {
      const base = { name: "Daily holdings enrichment", status: "Completed", engine: "DuckDB", date: "2026-01-02T03:04:05.000Z", duration: 5, input: 1, output: 1, version: 3, destination: "Not started", stageNames: [] };
      const ui = workspace(t, legacyDesign({ runs: [
        { ...base, id: "LEGACY-2", mode: "Execution (simulated)" },
        { ...base, id: "LEGACY-1", mode: "Preview" },
      ] }));
      ui.click('[data-action="navigate"][data-view="runs"]');
      const rowOf = (id) => [...ui.d.querySelectorAll(".list-table tbody tr")].find((r) => r.textContent.includes(id));
      assert.match(rowOf("LEGACY-2").textContent, /Execution/);
      assert.match(rowOf("LEGACY-1").textContent, /Preview/);
    });

    test("workbench: a pipeline without an Output stage previews its configured final result", async (t) => {
      const stages = D.stages.filter((s) => s.kind !== "Output");
      const ui = workspace(t, legacyDesign({ stages, finalResult: "RawHoldings" }));
      ui.click('[data-action="run-pipeline"]');
      await finishPreview(ui);
      const headers = [...ui.d.querySelectorAll('table[aria-label="Preview data"] thead th')].map((th) => th.textContent);
      assert.equal(enabled(ui, '[data-action="execute-pipeline"]'), false);
      assert.ok(headers.some((h) => /Price/.test(h)), "the raw holdings are shown: " + headers.join("|"));
      assert.ok(!headers.some((h) => /Market value/.test(h)));
    });

    test("workbench: a structure item without a description lists only its counts", (t) => {
      const ui = workspace(t);
      manage(ui, "namespaces");
      ui.click('[data-action="structure-new"][data-kind="namespaces"]');
      ui.field("#structure-name", "bare", "input");
      ui.click('[data-action="structure-save"]');
      assert.equal(ui.d.querySelector(".config-error"), null);
      manage(ui, "organisations");
      const label = [...ui.d.querySelectorAll(".structure-tree .tree-label")].find((l) => l.querySelector("strong")?.textContent === "bare");
      assert.ok(label, "the namespace is in the tree");
      assert.doesNotMatch(label.querySelector("small").textContent, / · Configuration| · $/);
      assert.doesNotMatch(label.querySelector("small").textContent, /undefined/);
    });

    test("workbench: a just-opened pipeline has no schema, issues or lineage until it is previewed", (t) => {
      const ui = workspace(t);
      const firstId = ui.saved().pipelineId;
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="new-pipeline"]');
      ui.field("#new-pipeline-name", "Second pipeline");
      ui.click('[data-action="config-save"]');
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="open-pipeline"][data-id="' + firstId + '"]');
      assert.equal(ui.d.querySelector('table[aria-label="Preview data"]'), null);
      ui.click('[data-action="result-tab"][data-tab="schema"]');
      assert.equal(ui.get('table[aria-label="Result schema"]').querySelectorAll("tbody tr").length, 0);
      ui.click('[data-action="result-tab"][data-tab="issues"]');
      assert.match(ui.get("#result-content").textContent, /No issues in this sample/);
      ui.click('[data-action="result-tab"][data-tab="lineage"]');
      assert.match(ui.get("#result-content").textContent, /No individual source record is represented/);
      assert.equal(ui.get('[data-action="export-csv"]').disabled, true, "there is nothing to export");
    });

    test("workbench: a help popover toggles on its icon, omits steps and notes it does not have, and opens above an icon near the bottom", (t) => {
      const ui = workspace(t);
      const entry = (el) => window.UnifyApp.help[el.dataset.help];
      const tips = [...ui.d.querySelectorAll(".help-tip[data-help]")];
      const plain = tips.find((el) => !entry(el).note);
      assert.ok(plain, "a help entry without a note is shown");
      plain.click();
      assert.equal(ui.get("#help-popover").querySelector(".help-note"), null, "no empty note");
      const tip = tips.find((el) => !entry(el).steps);
      assert.ok(tip, "a help entry without steps is shown");
      tip.click();
      const popover = ui.get("#help-popover");
      assert.equal(popover.querySelector("ol"), null, "no empty step list");
      assert.equal(ui.get("#help-title").textContent, window.UnifyApp.help[tip.dataset.help].title);
      assert.equal(tip.getAttribute("aria-expanded"), "true");
      tip.click();
      assert.equal(ui.d.getElementById("help-popover"), null, "a second click closes it");
      assert.equal(tip.getAttribute("aria-expanded"), "false");
      // Near the bottom of the window the popover opens above its icon.
      const steps = ui.get('.help-tip[data-help="screen-workspace"]');
      steps.style.position = "fixed";
      steps.style.top = window.innerHeight - 30 + "px";
      steps.click();
      const anchor = steps.getBoundingClientRect(),
        box = ui.get("#help-popover").getBoundingClientRect();
      assert.ok(ui.get("#help-popover ol"), "an entry with steps lists them");
      assert.ok(box.height + 16 < anchor.top, "precondition: there is room above the icon");
      assert.ok(box.bottom <= anchor.top, `opens above: popover bottom ${box.bottom}, icon top ${anchor.top}`);
    });

    test("workbench: Open in workbench with a query definition that has no content loads the sample SQL", (t) => {
      const definitions = D.definitions.map((d) => (d.id === "exposure-query" ? { ...d, content: "" } : d));
      const ui = workspace(t, legacyDesign({ definitions }));
      sqlEditor(ui, "SELECT h.portfolio FROM NormalizedHoldings AS h;");
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="exposure-query"]');
      ui.click('[data-action="use-query"]');
      ui.click('[data-action="confirm-replacement"]');
      assert.equal(ui.get("#sql-editor").value, D.sql);
    });

    test("workbench: a field whose name is not a plain identifier is inserted as a quoted reference", (t) => {
      const bindings = D.initialBindings.map((b) =>
        b.id === "holdings" ? { ...b, schema: [...(b.schema || D.providers.find((p) => p.id === b.providerId).columns), { name: 'unit "net" price', type: "DOUBLE" }] } : b,
      );
      const ui = workspace(t, legacyDesign({ bindings }));
      ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
      if (!ui.d.querySelector('[data-action="insert-field"][data-source="holdings"]'))
        ui.click('[data-action="source-toggle"][data-id="holdings"]');
      ui.get('[data-action="insert-field"][data-source="holdings"][data-field=\'unit "net" price\']').click();
      assert.match(ui.get("#sql-editor").value, /, h\."unit ""net"" price"\nFROM/);
    });
  }
  {
    // ---- Coverage: sources
    // Reading samples, sample reload workspaces, cached provider samples,
    // temporary bindings, preview budgets, connection settings validation,
    // and the settings and fields/mapping grids.

    // Records every FileReader.readAsText call so a test can wait for the
    // read (and the app's onload/onerror handler) to finish.
    function trackReads(t) {
      const proto = window.FileReader.prototype,
        original = proto.readAsText,
        readers = [];
      proto.readAsText = function (...args) {
        readers.push(this);
        return original.apply(this, args);
      };
      t.after(() => {
        proto.readAsText = original;
      });
      return {
        readers,
        async done() {
          const reader = readers.at(-1);
          assert.ok(reader, "No file read was started");
          if (reader.readyState !== 2)
            await new Promise((resolve) =>
              reader.addEventListener("loadend", resolve, { once: true }),
            );
        },
      };
    }
    function chooseFile(ui, selector, content, name) {
      const input = ui.get(selector),
        transfer = new DataTransfer();
      if (content !== null) transfer.items.add(new File([content], name));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    const sourceText = (ui) => ui.get("#config-source-text").value;
    const configError = (ui) =>
      ui.d.querySelector(".config-error")?.textContent || "";
    function jsonReader(ui, name, rows, fileName = "rows.json") {
      newReader(ui, "JSON", name);
      ui.field('[data-config-field="fileName"]', fileName);
      ui.field(
        "#config-source-text",
        typeof rows === "string" ? rows : JSON.stringify(rows),
        "input",
      );
    }
    function saveReader(ui, name) {
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-save"]');
      const provider = ui.saved().providers.find((p) => p.name === name);
      assert.ok(provider, "Reader " + name + " was not saved");
      return provider;
    }
    function openBindingEditor(ui, provider) {
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
      ui.click('[role="dialog"] [data-action="bind-provider"]');
      assert.match(ui.get("h1").textContent, /Configure input binding/);
    }
    function bindReader(ui, provider, name, values = []) {
      openBindingEditor(ui, provider);
      ui.field("#binding-name", name);
      ui.field("#binding-alias", name.toLowerCase());
      values.forEach((value, i) => ui.field("#binding-param-" + i, value));
      ui.click('[data-action="confirm-binding"]');
      assert.equal(configError(ui), "");
    }
    function openReload(ui, selector) {
      ui.click(selector);
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.match(ui.get("h1").textContent, /Reload source sample/);
    }

    test("a reader sample loaded from a file fills the sample text and its source filename", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t),
        text = JSON.stringify([{ code: "A", units: 2 }]);
      newReader(ui, "JSON", "Files.FromFile");
      chooseFile(ui, "#config-sample-file", text, "codes.json");
      await reads.done();
      assert.equal(sourceText(ui), text);
      assert.equal(ui.get('[data-config-field="fileName"]').value, "codes.json");
      assert.equal(configError(ui), "");
      ui.click('[data-action="config-analyze"]');
      assert.match(
        ui.get('table[aria-label="Source records"]').textContent,
        /A.*2/s,
      );
    });

    test("a reader sample file is rejected when it is too large, ignored when none is chosen, and reported when unreadable", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t);
      jsonReader(ui, "Files.Guarded", [{ code: "A" }]);
      const before = sourceText(ui);
      chooseFile(ui, "#config-sample-file", null);
      assert.equal(reads.readers.length, 0, "no read starts without a file");
      assert.equal(sourceText(ui), before);
      assert.equal(configError(ui), "");
      chooseFile(ui, "#config-sample-file", new Uint8Array(1048577), "big.json");
      assert.equal(reads.readers.length, 0, "an oversized file is not read");
      assert.match(configError(ui), /at most 1 MiB/);
      assert.equal(sourceText(ui), before);
      // A read that fails, as when the file is removed after it is chosen.
      const proto = window.FileReader.prototype,
        tracked = proto.readAsText;
      proto.readAsText = function () {
        reads.readers.push(this);
        setTimeout(() => {
          this.onerror?.(new ProgressEvent("error"));
          this.dispatchEvent(new ProgressEvent("loadend"));
        });
      };
      try {
        chooseFile(ui, "#config-sample-file", "[]", "broken.json");
        await reads.done();
      } finally {
        proto.readAsText = tracked;
      }
      assert.match(configError(ui), /The selected sample file could not be read/);
      assert.equal(sourceText(ui), before);
    });

    test("a reader sample file that finishes reading after another configuration opens is discarded", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t);
      newReader(ui, "JSON", "Files.Abandoned");
      chooseFile(ui, "#config-sample-file", '[{"late":1}]', "late.json");
      ui.click('[data-action="config-back"]');
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-new-provider"]');
      await reads.done();
      assert.equal(sourceText(ui), "");
      assert.equal(ui.get('[data-config-field="fileName"]').value, "");
    });

    test("the source-record budget stops a reader preview that reads more records than allowed", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="config-runtime"]');
      ui.field('[data-config-setting="maxInputRecords"]', "5");
      ui.click('[data-action="config-save"]');
      jsonReader(
        ui,
        "Files.OverBudget",
        Array.from({ length: 8 }, (_, i) => ({ n: i })),
      );
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(configError(ui), /Source-record limit exceeded/);
      assert.equal(ui.d.querySelector('table[aria-label="Configured preview"]'), null);
    });

    test("validating connection settings reports a missing name, missing location, embedded credentials and a wrong JDBC URL", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="new-source"]');
      const validate = () =>
        ui.click('[data-action="config-validate-connection"]');
      ui.field("#new-source-location", "/data");
      validate();
      assert.match(configError(ui), /Give the connection a name/);
      ui.field("#new-source-name", "Checked");
      ui.field("#new-source-location", "  ");
      validate();
      assert.match(configError(ui), /Enter a base directory, JDBC URL, or HTTP endpoint/);
      ui.field("#new-source-format", "HTTP JSON");
      ui.field("#new-source-location", "https://user:secret@example.com/api");
      validate();
      assert.match(configError(ui), /Use a credential reference instead of embedding credentials/);
      ui.field("#new-source-location", "https://example.com/api?api_key=abc");
      validate();
      assert.match(configError(ui), /Use a credential reference/);
      ui.field("#new-source-format", "JDBC");
      ui.field('[data-config-setting="driver"]', "H2");
      ui.field("#new-source-location", "jdbc:sqlite:sample.db");
      validate();
      assert.match(configError(ui), /Use a H2 JDBC URL beginning jdbc:h2:/);
      ui.field("#new-source-location", "jdbc:h2:");
      validate();
      assert.match(configError(ui), /beginning jdbc:h2:/);
      ui.field("#new-source-location", "jdbc:h2:mem:positions");
      validate();
      assert.equal(configError(ui), "");
      assert.match(ui.get(".config-main").textContent, /Settings are locally valid/);
      ui.click('[data-action="confirm-source"]');
      const saved = ui.saved().connections.find((c) => c.name === "Checked");
      assert.equal(saved.driver, "H2");
      assert.equal(saved.location, "jdbc:h2:mem:positions");
    });

    // The explorer lists each input binding by name; this finds its id.
    function bindingId(ui, name) {
      ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
      const head = [
        ...ui.d.querySelectorAll('[data-action="source-toggle"]'),
      ].find((el) => el.querySelector("strong")?.textContent === name);
      assert.ok(head, "No explorer entry for " + name);
      return head.dataset.id;
    }
    function reloadBinding(ui, name) {
      inspectBinding(ui, { id: bindingId(ui, name) });
      openReload(ui, '[role="dialog"] [data-action="reload-provider-sample"]');
    }
    async function exportedBundle(ui, downloads) {
      ui.click('[data-action="versions"]');
      ui.click('[data-action="export-design"]');
      return JSON.parse(await downloads.at(-1).blob.text());
    }

    test("importing a bundle file rejects files that are not Unify configuration bundles", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      const before = ui.stored();
      for (const text of [
        "not json",
        JSON.stringify({ bundleVersion: 2, resources: [] }),
        JSON.stringify({ bundleVersion: 1 }),
      ]) {
        ui.d.getElementById("toast-root").innerHTML = "";
        chooseFile(ui, "#bundle-file", text, "bundle.json");
        await reads.done();
        assert.match(
          ui.get(".toast").textContent,
          /This file is not a Unify configuration bundle/,
        );
        assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      }
      assert.equal(ui.stored(), before);
    });

    test("a bundle whose resource names are all new is imported at once into the active namespace", async (t) => {
      const downloads = captureDownloads(t),
        ui = workspace(t),
        reads = trackReads(t);
      const bundle = await exportedBundle(ui, downloads);
      for (const resource of bundle.resources) resource.name += " copy";
      const pipelineName = bundle.resources.find((r) => r.kind === "Pipeline").name,
        readers = bundle.resources.filter((r) => r.kind === "Provider").length;
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      const providers = ui.saved().providers.length;
      chooseFile(ui, "#bundle-file", JSON.stringify(bundle), "copy.json");
      await reads.done();
      assert.equal(ui.d.querySelector('[role="dialog"]'), null);
      assert.match(
        ui.get(".toast").textContent,
        new RegExp("Imported " + bundle.resources.length + " resources into namespace "),
      );
      const saved = ui.saved();
      assert.equal(saved.providers.length, providers + readers);
      assert.ok(
        saved.definitions.some((d) => d.kind === "Pipeline" && d.name === pipelineName),
      );
      assert.match(ui.get(".pipeline-list").textContent, new RegExp(pipelineName));
    });

    test("a bundle file that finishes reading after the app has stopped imports nothing", async (t) => {
      const downloads = captureDownloads(t),
        ui = workspace(t),
        reads = trackReads(t);
      const bundle = await exportedBundle(ui, downloads);
      for (const resource of bundle.resources) resource.name += " late";
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      const before = ui.stored();
      chooseFile(ui, "#bundle-file", JSON.stringify(bundle), "late.json");
      workspace(t); // A simulated page load stops the first instance.
      await reads.done();
      assert.equal(ui.stored(), before);
      assert.doesNotMatch(
        document.getElementById("toast-root")?.textContent || "",
        /Imported/,
      );
    });

    test("a wide mapping can filter changed fields, review a bulk change and undo it", (t) => {
      const ui = workspace(t);
      const row = Object.fromEntries(Array.from({length:100}, (_,i) => ["Code" + i, " x "]));
      jsonReader(ui, "Files.Wide", [row]);
      ui.click('[data-action="config-analyze"]');
      const nullable = '[data-config-column="nullable"][data-index="99"]';
      ui.check(nullable, false);
      ui.check('[data-config-column="trim"][data-index="99"]', true);
      ui.field('[data-grid="filter"]', "changed");
      assert.equal(ui.get("[data-grid-count]").textContent, "1 of 100");
      assert.match(ui.get('[data-sample-row="99"]').textContent, /→ x$/);
      ui.click('[data-action="bulk-nullable"]');
      assert.equal(ui.get(nullable).checked, false);
      ui.click('[data-action="confirm-replacement"]');
      assert.equal(ui.get(nullable).checked, true);
      ui.click('[data-action="undo-edit"]');
      assert.equal(ui.get(nullable).checked, false);
      assert.equal(ui.get('[data-config-column="trim"][data-index="99"]').checked, true);
      ui.field('[data-grid="filter"]', "all");
      const move = ui.get('[data-action="config-move-row"][data-index="99"][data-direction="-1"]');
      move.focus();
      move.click();
      assert.equal(ui.d.activeElement.dataset.index, "98");
      assert.match(ui.d.activeElement.getAttribute("aria-label"), /Code99/);
    });

    function csvReader(ui, name, body, fileName) {
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="register-provider"]');
      ui.field("#csv-provider-name", name);
      ui.field("#csv-file-name", fileName);
      ui.field("#csv-source-text", body, "input");
      ui.click('[data-action="csv-read"]');
      ui.click('[data-action="csv-map"]');
      ui.click('[data-action="csv-preview"]');
      ui.click('[data-action="csv-save"]');
      const provider = ui.saved().providers.find((p) => p.name === name);
      assert.ok(provider, "CSV reader " + name + " was not saved");
      return provider;
    }

    for (const guided of [false, true]) {
      test((guided ? "guided" : "direct") + " CSV to JSON from an empty namespace preserves both sample records", async (t) => {
        const ui = workspace(t);
        const ns = addStructure(ui, "namespaces", "First transfer");
        chooseNamespace(ui, ns.id);
        ui.click('[data-action="navigate"][data-view="pipelines"]');
        if (guided) ui.click('[data-action="setup-start"]');
        csvReader(ui, "Files.Positions", "Code,Quantity\nAlpha,8\nBravo,2", "positions.csv");
        ui.click('.next-step [data-action="bind-provider"]');
        ui.field("#binding-name", "Positions");
        ui.click('[data-action="config-new-connection"]');
        ui.field("#new-source-name", "Position files");
        ui.field("#new-source-location", "./positions");
        ui.click('[data-action="confirm-source"]');
        assert.equal(ui.get("#binding-name").value, "Positions");
        ui.click('[data-action="confirm-binding"]');
        if (guided) {
          ui.click('.setup-bar [data-step="5"]');
        } else {
          ui.click('[data-action="new-pipeline"]');
          ui.field("#new-pipeline-name", "Transfer", "input");
          ui.click('[data-action="config-save"]');
          ui.click('[data-action="select-stage"][data-id="output"]');
          ui.field('[data-config-setting="format"]', "JSON");
          ui.field("#binding-param-0", "output.json");
        }
        ui.click('[data-action="config-save"]');
        ui.click('[data-action="run-pipeline"]');
        await finishPreview(ui);
        assert.equal(ui.rows(), 2);
        assert.match(ui.get(".results-card").textContent, /Alpha.*8.*Bravo.*2/s);
        ui.click('[data-action="review-output"]');
        const records = JSON.parse(ui.get(".config-serialized").textContent);
        assert.deepEqual(records.map(r => [r.Code, Number(r.Quantity)]), [["Alpha", 8], ["Bravo", 2]]);
        ui.click('[data-action="config-back"]');
        ui.click('[data-action="save-version"]');
        ui.field("#save-name", "Transfer");
        ui.click('[data-action="confirm-save"]');
        const saved = ui.saved();
        assert.equal(saved.providers.length, 1);
        assert.equal(saved.connections.length, 1);
        assert.equal(saved.bindings.length, 1);
        assert.equal(saved.definitions.filter(d => d.kind === "Pipeline").length, 1);
        assert.equal(saved.version, guided ? 1 : 2);
        assert.equal(saved.output.format, "JSON");
        assert.equal(saved.runs.length, 1);
        assert.equal(saved.runs[0].kind, "Preview");
        assert.doesNotMatch(ui.stored(), /Alpha,8/);
      });
    }

    test("guided CSV registration hands off to a binding and full JSON preview", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="setup-start"]');
      const reader = csvReader(ui, "Files.GuidedCsv", "Code,Quantity\nAlpha,8\nBravo,2", "input.csv");
      ui.click('.next-step [data-action="bind-provider"]');
      ui.field("#binding-name", "Entries");
      ui.field("#binding-alias", "entries");
      ui.click('[data-action="confirm-binding"]');
      ui.click('.setup-bar [data-step="5"]');
      ui.click('[data-action="config-save"]');
      ui.click('.setup-bar [data-action="run-pipeline"]');
      await finishPreview(ui);
      assert.equal(ui.rows(), 2);
      assert.equal(ui.saved().providers.filter(p => p.id === reader.id).length, 1);
      assert.match(ui.get(".setup-bar").textContent, /Create pipeline v1/);
      assert.doesNotMatch(ui.stored(), /Alpha,8/);
    });

    test("reloading a CSV reader's sample from the catalogue starts from this session's sample and accepts only the expected file", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t),
        body = "Account,Quantity\nFirst,3\nSecond,5\n";
      const provider = csvReader(ui, "Files.SessionCsv", body, "session.csv");
      ui.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
      openReload(ui, '[role="dialog"] [data-action="reload-provider-sample"]');
      assert.match(
        ui.get(".config-main").textContent,
        /Expected filename\s*session\.csv/,
      );
      assert.equal(sourceText(ui), body);
      chooseFile(ui, "#config-sample-file", body, "other.csv");
      assert.equal(reads.readers.length, 0, "a file with another name is not read");
      assert.match(configError(ui), /Use the expected sample filename: session\.csv\./);
      const replacement = "Account,Quantity\nThird,7\n";
      chooseFile(ui, "#config-sample-file", replacement, "session.csv");
      await reads.done();
      assert.equal(sourceText(ui), replacement);
      assert.equal(configError(ui), "");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.equal(configError(ui), "");
      assert.match(ui.get(".config-main").textContent, /Third/);
      assert.doesNotMatch(ui.get(".config-main").textContent, /Second/);
      // A different file parameter needs a sample loaded for that file.
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#binding-param-0", "other.csv");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(configError(ui), /Use the expected sample filename: other\.csv\./);
    });

    test("a JDBC result sample recorded with its reader is offered on reload only to bindings with the same parameter values", (t) => {
      const ui = workspace(t),
        body = JSON.stringify([{ units: 3 }, { units: 9 }]);
      addJdbcConnection(ui);
      newReader(ui, "JDBC", "Warehouse.Ranged");
      ui.field('[data-config-field="fileName"]', "ranged.json");
      ui.field("#config-source-text", body, "input");
      ui.field('[data-config-setting="readMode"]', "query");
      ui.field(
        '[data-config-setting="query"]',
        "SELECT * FROM positions WHERE units >= ? AND units <= ?",
      );
      ui.click('[data-action="config-add-param"]');
      ui.click('[data-action="config-add-param"]');
      ui.field('[data-config-list="parameters"][data-index="0"][data-key="name"]', "low");
      ui.field('[data-config-list="parameters"][data-index="0"][data-key="value"]', "1");
      ui.field('[data-config-list="parameters"][data-index="1"][data-key="name"]', "high");
      ui.field('[data-config-list="parameters"][data-index="1"][data-key="value"]', "10");
      const provider = saveReader(ui, "Warehouse.Ranged");
      bindReader(ui, provider, "SameRange", ["1", "10"]);
      bindReader(ui, provider, "OtherRange", ["2", "10"]);
      reloadBinding(ui, "SameRange");
      assert.equal(sourceText(ui), body);
      ui.click('[data-action="config-back"]');
      reloadBinding(ui, "OtherRange");
      assert.equal(sourceText(ui), "");
      assert.match(ui.get(".config-main").textContent, /low\s*2/);
    });

    function httpReader(ui, name, pairs) {
      newReader(ui, "HTTP JSON", name);
      ui.click('[data-action="config-example"]');
      pairs.forEach(([key, value], i) => {
        ui.click('[data-action="config-add-pair"][data-list="queryParams"]');
        ui.field(`[data-config-pair="queryParams"][data-index="${i}"][data-key="name"]`, key);
        ui.field(`[data-config-pair="queryParams"][data-index="${i}"][data-key="value"]`, value);
      });
      return saveReader(ui, name);
    }

    test("an HTTP JSON response recorded with its reader is offered on reload only to bindings with the same query values", (t) => {
      const ui = workspace(t),
        body = D.configurationSamples["HTTP JSON"].text;
      const provider = httpReader(ui, "Rates.Daily", [["date", "2026-11-23"]]);
      bindReader(ui, provider, "SameDay", ["2026-11-23"]);
      bindReader(ui, provider, "OtherDay", ["2026-11-24"]);
      reloadBinding(ui, "SameDay");
      assert.equal(sourceText(ui), body);
      ui.click('[data-action="config-back"]');
      reloadBinding(ui, "OtherDay");
      assert.equal(sourceText(ui), "");
    });

    test("an HTTP JSON reader saved with a blank query-parameter row reloads and previews a response for its binding", async (t) => {
      const ui = workspace(t),
        body = D.configurationSamples["HTTP JSON"].text;
      const provider = httpReader(ui, "Rates.Blank", [
        ["date", "2026-11-23"],
        ["", ""],
      ]);
      assert.deepEqual(provider.parameters.map((p) => p.name), ["date"]);
      bindReader(ui, provider, "BlankRow", ["2026-11-23"]);
      reloadBinding(ui, "BlankRow");
      // The blank row is not a parameter, so the recorded response is
      // offered as for any binding with the same query values.
      assert.equal(sourceText(ui), body, "the recorded response is offered");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.equal(configError(ui), "");
      assert.match(ui.get(".config-main").textContent, /matches the existing reader configuration/);
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".toast").textContent, /Sample loaded for the existing binding/);
    });

    test("a reloaded sample that breaks the binding's own field rules is reported and not used", (t) => {
      const ui = workspace(t);
      jsonReader(ui, "Files.Bounded", [{ qty: 7 }], "bounded.json");
      const provider = saveReader(ui, "Files.Bounded");
      openBindingEditor(ui, provider);
      ui.field("#binding-name", "Bounded");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.field('[data-config-column="min"][data-index="0"]', "5");
      ui.click('[data-action="confirm-binding"]');
      assert.equal(configError(ui), "");
      reloadBinding(ui, "Bounded");
      ui.field("#config-source-text", '[{"qty":2}]', "input");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(configError(ui), /qty/);
      ui.click('[data-action="config-save"]');
      assert.match(ui.get("h1").textContent, /Reload source sample/);
      assert.match(configError(ui), /qty/);
    });

    const tableCells = (ui, label) =>
      [...ui.get(`table[aria-label="${label}"]`).querySelectorAll("tbody tr")].map(
        (row) => [...row.children].slice(1).map((cell) => cell.textContent),
      );

    test("reader source records show nested and missing values, and trim, empty-to-null and missing defaults apply in the preview", (t) => {
      const ui = workspace(t);
      jsonReader(ui, "Files.Shapes", [
        { code: "  A  ", note: "", detail: { size: 1 } },
        { code: "B", detail: { size: 2 } },
      ]);
      ui.click('[data-action="config-analyze"]');
      assert.deepEqual(tableCells(ui, "Source records"), [
        ["  A  ", "", "[Nested value]"],
        ["B", "MISSING", "[Nested value]"],
      ]);
      assert.ok(
        [...ui.d.querySelectorAll('[data-config-column="source"][data-index="2"] option')]
          .map((option) => option.textContent)
          .includes("detail (nested)"),
      );
      assert.equal(ui.get('[data-config-column="include"][data-index="2"]').checked, false);
      ui.check('[data-config-column="trim"][data-index="0"]', true);
      ui.check('[data-config-column="emptyAsNull"][data-index="1"]', true);
      ui.check('[data-config-column="defaultEnabled"][data-index="1"]', true);
      ui.field('[data-config-column="defaultValue"][data-index="1"]', "none");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.equal(configError(ui), "");
      assert.deepEqual(tableCells(ui, "Configured preview"), [
        ["A", "NULL"],
        ["B", "none"],
      ]);
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get('[data-config-column="trim"][data-index="0"]').checked, true);
      assert.equal(ui.get('[data-config-column="emptyAsNull"][data-index="1"]').checked, true);
      assert.equal(ui.get('[data-config-column="defaultEnabled"][data-index="1"]').checked, true);
      assert.equal(ui.get('[data-config-column="trim"][data-index="1"]').checked, false);
    });

    test("permitted values for a reader field must be a JSON array and restrict the previewed records", (t) => {
      const ui = workspace(t),
        allowed = '[data-config-column="allowedText"][data-index="1"]',
        preview = () =>
          ui.click('[data-action="config-section"][data-section="preview"]');
      jsonReader(ui, "Files.Permitted", [
        { code: "A", units: 1 },
        { code: "B", units: 2 },
      ]);
      ui.click('[data-action="config-analyze"]');
      ui.field(allowed, "not json");
      preview();
      assert.match(configError(ui), /Permitted values for units must be a JSON array/);
      ui.field(allowed, '{"units":1}');
      preview();
      assert.match(configError(ui), /Permitted values must be an array/);
      ui.field(allowed, "[2]");
      preview();
      assert.match(ui.get(".config-main").textContent, /outside the permitted set/);
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.field(allowed, "");
      preview();
      assert.equal(configError(ui), "", "a cleared permitted-values list sets no restriction");
      assert.equal(tableCells(ui, "Configured preview").length, 2);
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.field(allowed, "[1, 2]");
      preview();
      assert.equal(configError(ui), "");
      assert.deepEqual(tableCells(ui, "Configured preview"), [
        ["A", "1"],
        ["B", "2"],
      ]);
      ui.click('[data-action="config-save"]');
      const provider = ui.saved().providers.find((p) => p.name === "Files.Permitted");
      assert.deepEqual(provider.sourceConfiguration.mapping[1].allowed, [1, 2]);
    });

    test("a reader's first and last record settings select a sample range and reject an invalid one", (t) => {
      const ui = workspace(t),
        first = '[data-config-setting="firstRecord"]',
        last = '[data-config-setting="lastRecord"]',
        read = () => ui.click('[data-action="config-analyze"]'),
        settings = () =>
          ui.click('[data-action="config-section"][data-section="settings"]');
      jsonReader(ui, "Files.Ranged", [{ n: 1 }, { n: 2 }, { n: 3 }]);
      ui.field(first, "");
      ui.field(last, "2");
      read();
      assert.equal(configError(ui), "");
      assert.deepEqual(tableCells(ui, "Source records"), [["1"], ["2"]]);
      settings();
      ui.field(first, "3");
      read();
      assert.match(configError(ui), /Choose a valid first\/last record range/);
      ui.field(first, "4");
      ui.field(last, "3");
      read();
      assert.equal(configError(ui), "");
      assert.match(ui.get('table[aria-label="Source records"]').textContent, /No records/);
      settings();
      ui.field(first, "2");
      ui.field(last, "");
      read();
      assert.deepEqual(tableCells(ui, "Source records"), [["2"], ["3"]]);
    });

    test("an empty reader sample needs an explicit schema, and reading it again restores the schema's fields", (t) => {
      const ui = workspace(t);
      jsonReader(ui, "Files.Empty", "[]");
      ui.click('[data-action="config-analyze"]');
      assert.match(configError(ui), /An empty source needs an explicit schema/);
      ui.field('[data-config-setting="schemaId"]', "holdings-schema");
      ui.click('[data-action="config-analyze"]');
      assert.equal(configError(ui), "");
      const names = () =>
        [...ui.d.querySelectorAll('[data-config-column="name"]')].map((el) => el.value);
      const schemaFields = ["portfolio", "isin", "currency", "units", "price"];
      assert.deepEqual(names(), schemaFields);
      for (let i = schemaFields.length - 1; i >= 0; i--)
        ui.click(`[data-action="config-remove-row"][data-list="fields"][data-index="${i}"]`);
      assert.deepEqual(names(), []);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.click('[data-action="config-analyze"]');
      assert.equal(configError(ui), "");
      assert.deepEqual(names(), schemaFields);
      ui.click('[data-action="config-section"][data-section="preview"]');
      ui.click('[data-action="config-save"]');
      const provider = ui.saved().providers.find((p) => p.name === "Files.Empty");
      assert.deepEqual(provider.columns.map((c) => c.name), schemaFields);
    });

    test("a reader query parameter can be made optional and stays optional when the reader is reopened", (t) => {
      const ui = workspace(t),
        required = '[data-config-list="parameters"][data-index="0"][data-key="required"]';
      addJdbcConnection(ui);
      newReader(ui, "JDBC", "Warehouse.Optional");
      ui.field('[data-config-field="fileName"]', "optional.json");
      ui.field("#config-source-text", '[{"units":3}]', "input");
      ui.field('[data-config-setting="readMode"]', "query");
      ui.click('[data-action="config-add-param"]');
      assert.equal(ui.get(required).checked, true);
      ui.field('[data-config-list="parameters"][data-index="0"][data-key="value"]', "0");
      ui.check(required, false);
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-section"][data-section="settings"]');
      assert.equal(ui.get(required).checked, false);
      ui.click('[data-action="config-save"]');
      const provider = ui.saved().providers.find((p) => p.name === "Warehouse.Optional");
      assert.equal(provider.parameters[0].required, false);
      ui.click('[data-action="config-provider"][data-id="' + provider.id + '"]');
      assert.equal(ui.get(required).checked, false);
    });

    test("saving an input binding checks its names and connection, and keeps the declared output when no fields are selected", (t) => {
      const ui = workspace(t),
        save = () => ui.click('[data-action="confirm-binding"]');
      jsonReader(ui, "Files.Bindable", [{ code: "A", units: 1 }], "bindable.json");
      const provider = saveReader(ui, "Files.Bindable");
      openBindingEditor(ui, provider);
      ui.field("#binding-name", "Bad name");
      save();
      assert.match(configError(ui), /Use simple dataset names and SQL aliases/);
      ui.field("#binding-name", "Bindable");
      ui.field("#binding-alias", "9b");
      save();
      assert.match(configError(ui), /Use simple dataset names and SQL aliases/);
      ui.field("#binding-alias", "bd");
      ui.field("#config-connection", "");
      save();
      assert.match(configError(ui), /Choose a compatible connection/);
      ui.field("#config-connection", "reference-files");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.check('[data-config-column="include"][data-index="0"]', false);
      ui.check('[data-config-column="include"][data-index="1"]', false);
      save();
      assert.equal(configError(ui), "");
      assert.match(ui.get(".toast").textContent, /Input binding configured/);
      savePipeline(ui);
      const binding = ui.saved().bindings.find((b) => b.name === "Bindable");
      assert.equal(binding.connectionId, "reference-files");
      assert.equal("mapping" in binding, false);
      assert.deepEqual(binding.schema.map((c) => c.name), ["code", "units"]);
    });

    test("binding a reader whose columns are declared at binding requires an input schema", (t) => {
      const ui = workspace(t);
      openBindingEditor(ui, { id: "csv-reader" });
      ui.field("#binding-param-0", "positions.csv");
      ui.field('[data-config-setting="schemaId"]', "");
      ui.click('[data-action="confirm-binding"]');
      assert.match(configError(ui), /Choose an input schema for this provider/);
      ui.field('[data-config-setting="schemaId"]', "holdings-schema");
      ui.click('[data-action="confirm-binding"]');
      assert.equal(configError(ui), "");
      savePipeline(ui);
      const binding = ui.saved().bindings.find((b) => b.providerId === "csv-reader");
      assert.equal(binding.schemaRef.id, "holdings-schema");
      assert.equal(binding.schema.length, 5);
    });

    test("a saved field mapping with a field that has no source asks for one in the fields grid", (t) => {
      const ui = workspace(
        t,
        JSON.stringify({
          definitions: [
            {
              id: "unsourced",
              name: "Unsourced mapping",
              kind: "Mapping",
              version: 1,
              description: "A field without a source.",
              content: "",
              mapping: [{ name: "label", type: "STRING", nullable: true, include: true }],
            },
          ],
        }),
      );
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="unsourced"]');
      ui.click('[data-action="revise-definition"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      const source = ui.get('[data-config-column="source"][data-index="0"]');
      assert.equal(source.value, "");
      assert.equal(source.selectedOptions[0].textContent, "Missing: select field");
      ui.field('[data-config-column="source"][data-index="0"]', "portfolio");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.equal(configError(ui), "");
      assert.match(ui.get('table[aria-label="Configured preview"]').textContent, /Global Equity/);
    });

    test("a Source stage whose input binding is missing is reconfigured in the full-page source stage settings", (t) => {
      const stages = JSON.parse(JSON.stringify(D.stages));
      stages[0].bindingId = "missing-binding";
      const ui = workspace(t, JSON.stringify({ name: "Orphan source", stages }));
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.click('[data-action="config-stage"][data-id="load"]');
      assert.match(ui.get("h1").textContent, /Configure source stage/);
      ui.click('[data-action="config-preview"]');
      assert.match(configError(ui), /Choose an input binding/);
      ui.field('[data-config-setting="bindingId"]', "holdings");
      ui.click('[data-action="config-preview"]');
      assert.equal(configError(ui), "");
      assert.match(ui.get('table[aria-label="Configured preview"]').textContent, /Global Equity/);
      ui.click('[data-action="config-save"]');
      assert.equal(configError(ui), "");
      assert.ok(ui.get(".inline-config #source-binding-select"));
      assert.equal(ui.get("#source-binding-select").value, "holdings");
    });

    test("adding a mapping field when the input data cannot be computed explains why and uses a placeholder source", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.field("#source-binding-select", "instruments");
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="output-mapping"]');
      ui.click('[data-action="revise-definition"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      const count = ui.d.querySelectorAll('[data-config-column="name"]').length;
      ui.click('[data-action="config-add-field"]');
      assert.equal(ui.d.querySelectorAll('[data-config-column="name"]').length, count + 1);
      assert.equal(ui.get(`[data-config-column="source"][data-index="${count}"]`).value, "newField");
      assert.match(
        configError(ui),
        /Transformation field “portfolio” is not present in the selected input/,
      );
    });

    test("a JSON sample recorded with its reader is offered on reload only to bindings of the same source file", (t) => {
      const ui = workspace(t),
        body = JSON.stringify([{ code: "A" }]);
      jsonReader(ui, "Files.Named", body, "named.json");
      const provider = saveReader(ui, "Files.Named");
      bindReader(ui, provider, "SameFile");
      bindReader(ui, provider, "OtherFile", ["other.json"]);
      reloadBinding(ui, "SameFile");
      assert.equal(sourceText(ui), body);
      ui.click('[data-action="config-back"]');
      reloadBinding(ui, "OtherFile");
      assert.equal(sourceText(ui), "");
      assert.match(ui.get(".config-main").textContent, /Expected filename\s*other\.json/);
    });

    test("a saved SQL stage parameter without a value is shown blank and must be supplied before preview", async (t) => {
      const stages = JSON.parse(JSON.stringify(D.stages));
      const query = stages.find((s) => s.kind === "SQL query");
      query.parameters = [{ name: "minimumUnits", type: "INT32", required: true }];
      const ui = workspace(t, JSON.stringify({ name: "Legacy parameters", stages }));
      ui.click('[data-action="select-stage"][data-id="' + query.id + '"]');
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      assert.equal(ui.get("#binding-param-0").value, "");
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.match(
        ui.get("#result-content").textContent,
        /Parameter minimumUnits is required/,
      );
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      ui.field("#binding-param-0", "0");
      ui.click('[data-action="config-save"]');
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.equal(ui.rows(), 12, "every holding has at least 0 units");
    });

    test("reloading a CSV reader whose saved mapping matches columns by position names each source by its column number", (t) => {
      const legacy = {
        id: "legacy-csv",
        name: "Files.LegacyCsv",
        version: 1,
        kind: "Reader",
        capability: "Read",
        format: "CSV",
        schemaMode: "Declared",
        columns: [{ name: "account", type: "STRING", nullable: false }],
        parameters: [
          { name: "file", type: "STRING", required: true, defaultValue: "legacy.csv" },
        ],
        description: "A CSV reader saved with position-matched columns.",
        documentation: "",
        dependencies: [],
        available: true,
        csvMapping: {
          fileName: "legacy.csv",
          options: { encoding: "UTF-8" },
          mappings: [
            { include: true, sourceIndex: 0, outputName: "account", type: "STRING", nullable: false },
          ],
        },
      };
      const ui = workspace(t, JSON.stringify({ providers: [...D.providers, legacy] }));
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="provider-detail"][data-id="legacy-csv"]');
      openReload(ui, '[role="dialog"] [data-action="reload-provider-sample"]');
      assert.deepEqual(
        [...ui.get('table[aria-label="Saved sample mapping"] tbody tr').children].map(
          (cell) => cell.textContent,
        ),
        ["Column 1", "account", "STRING"],
      );
      assert.match(ui.get(".config-main").textContent, /Expected filename\s*legacy\.csv/);
    });
  }
  {
  // ---- Coverage: catalogue
  const openContract = (ui, id) => {
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="provider-detail"][data-id="' + id + '"]');
  };
  const contractSection = (ui, section) => {
    ui.click('[role="dialog"] [data-action="provider-section"][data-section="' + section + '"]');
    return ui.get('[role="dialog"] .provider-contract-body');
  };
  const parameterRows = (ui) =>
    [...ui.d.querySelectorAll('[role="dialog"] table[aria-label="Provider parameters"] tbody tr')].map((row) =>
      [...row.cells].map((cell) => cell.textContent),
    );
  const openCsv = (ui) => {
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="register-provider"]');
  };
  const csvStep = (ui) => Number(ui.get('.csv-step[aria-current="step"]').dataset.step);
  const csvError = (ui) => ui.d.querySelector(".csv-error")?.textContent || "";
  const mappedExample = (ui) => {
    openCsv(ui);
    ui.click('[data-action="csv-example"]');
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-preview"]');
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false, "the example previews cleanly");
  };

  test("contracts without parameters or dependencies say so, and the Usage tab explains how to bind a reader", (t) => {
    const ui = workspace(t);
    openContract(ui, "warehouse-reader");
    assert.match(ui.get("#modal-title").textContent, /Warehouse.Positions/);
    assert.match(contractSection(ui, "Parameters").textContent, /^No scalar parameters\.$/);
    assert.equal(ui.d.querySelector('[role="dialog"] table[aria-label="Provider parameters"]'), null);
    assert.match(contractSection(ui, "Dependencies").textContent, /No reusable-definition dependencies declared/);
    const usage = contractSection(ui, "Usage").textContent;
    assert.match(usage, /Choose this exact provider version.*Choose a logical dataset name and supply typed parameter values.*Add the binding to Pipeline data, then insert a query or join/s);
    assert.doesNotMatch(usage, /publication/);
    assert.equal(ui.get('[role="dialog"] [data-action="provider-section"][data-section="Usage"]').getAttribute("aria-selected"), "true");
  });

  test("the Parameters tab marks optional parameters and parameters without a default", (t) => {
    const ui = workspace(t);
    openContract(ui, "csv-reader");
    contractSection(ui, "Parameters");
    const file = D.providers.find((p) => p.id === "csv-reader").parameters[0];
    assert.deepEqual(parameterRows(ui), [["file", file.type, "Yes", "—", file.description]]);
    ui.click('[role="dialog"] [data-action="close-modal"]');
    openContract(ui, "exposure-view");
    contractSection(ui, "Parameters");
    const minimum = D.providers.find((p) => p.id === "exposure-view").parameters[0];
    assert.deepEqual(parameterRows(ui), [["minimumUnits", minimum.type, "No", String(minimum.defaultValue), minimum.description]]);
  });

  test("a writer's contract explains that its columns come from the prepared input and how it is published", (t) => {
    const ui = workspace(t);
    openContract(ui, "csv-output");
    assert.match(contractSection(ui, "Columns").textContent, /This writer consumes a prepared input table\. Select its output schema and mapping in the publication stage\./);
    const usage = contractSection(ui, "Usage").textContent;
    assert.match(usage, /Configure an output destination and publication mode.*Preview the pipeline, then review publication separately/s);
    assert.doesNotMatch(usage, /logical dataset name/);
    assert.match(ui.get('[role="dialog"] [data-action="bind-provider"]').textContent, /Configure output/);
  });

  test("a view's provider dependencies open their pinned contracts and its definition dependencies open the definition", (t) => {
    const ui = workspace(t);
    openContract(ui, "exposure-view");
    const deps = contractSection(ui, "Dependencies");
    const view = D.providers.find((p) => p.id === "exposure-view");
    assert.equal(deps.querySelectorAll("li").length, view.dependencies.length);
    assert.equal(deps.querySelectorAll('[data-action="provider-detail"]').length, view.dependencies.filter((d) => d.kind === "Provider").length);
    ui.click('[role="dialog"] [data-action="provider-detail"][data-id="instruments-reader"]');
    assert.match(ui.get("#modal-title").textContent, /^Reference\.Instruments$/);
    assert.equal(ui.get("#provider-version").value, "2", "the pinned version is shown");
    ui.click('[role="dialog"] [data-action="close-modal"]');
    openContract(ui, "exposure-view");
    contractSection(ui, "Dependencies");
    ui.click('[role="dialog"] [data-action="definition"][data-id="normalize-rules"]');
    assert.match(ui.get("#modal-title").textContent, /^Normalize holding fields$/);
    assert.match(ui.get('[role="dialog"]').textContent, /v2.*Pinned version/s);
  });

  test("catalogue and data browser searches that match nothing say so", (t) => {
    const ui = workspace(t);
    ui.field("#source-search", "no such provider", "input");
    assert.match(ui.get("#explorer-items").textContent, /No matching providers or published views\./);
    assert.equal(ui.d.querySelector('#explorer-items [data-action="provider-detail"]'), null);
    ui.field("#source-search", "Instruments", "input");
    assert.ok(ui.get('#explorer-items [data-action="provider-detail"][data-id="instruments-reader"]'));
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.field("#provider-search", "no such provider", "input");
    const directory = ui.get("#provider-directory").textContent;
    assert.match(directory, /No matching entries/);
    assert.match(directory, /Change the search or filters\./);
    assert.doesNotMatch(directory, /No catalogue entries in this namespace/);
  });

  test("the data browser's Open catalogue button opens the Catalogue page", (t) => {
    const ui = workspace(t);
    ui.click('.explorer [data-action="open-provider-directory"]');
    assert.match(ui.get("h1").textContent, /Catalogue/);
    assert.ok(ui.get("#provider-directory"));
    assert.equal(ui.d.querySelector(".explorer"), null);
  });

  test("the versions dialog lists the current saved version, its previous revision and illustrative seed versions", (t) => {
    const ui = workspace(t);
    savePipeline(ui);
    const version = ui.saved().version;
    ui.click('[data-action="versions"]');
    const rows = [...ui.d.querySelectorAll('[role="dialog"] .version-row')].map((row) => row.textContent);
    assert.match(rows[0], new RegExp("Version " + version + "Current local snapshotCurrent"));
    assert.match(rows[1], new RegExp("Version " + (version - 1) + "Previous saved revisionPinned"));
    // The illustrative seed versions follow, without repeating a saved one.
    assert.deepEqual(rows.slice(2).sort(), [1, 2].filter((v) => v < version - 1).map((v) => "Version " + v + "Illustrative earlier versionPinned"));
    assert.match(ui.get('[role="dialog"]').textContent, /Seed history is illustrative/);
  });

  test("history never substitutes demo stages for runs with missing stage names", (t) => {
    // Runs stored by earlier versions of the prototype have no stepCount or stageNames.
    const legacy = { ...D.seedRuns[0], id: "DEMO-LEGACY" };
    delete legacy.stepCount;
    const longer = { ...D.seedRuns[0], id: "DEMO-LONG", stepCount: 8 };
    const ui = workspace(t, JSON.stringify({ runs: [legacy, longer] }));
    ui.click('[data-action="navigate"][data-view="runs"]');
    ui.click('[data-action="run-detail"][data-id="DEMO-LEGACY"]');
    const steps = () => [...ui.d.querySelectorAll('[role="dialog"] .history-step span')].map((s) => s.textContent);
    assert.deepEqual(steps(), []);
    assert.match(ui.get(".modal").textContent, /progress were not recorded/);
    ui.click('[role="dialog"] .modal-footer [data-action="close-modal"]');
    ui.click('[data-action="run-detail"][data-id="DEMO-LONG"]');
    assert.deepEqual(steps(), []);
    assert.match(ui.get(".modal").textContent, /progress were not recorded/);
  });

  test("result row details show NULL values and an aggregate row's contributor count", async (t) => {
    const ui = workspace(t);
    const rows = [...ui.d.querySelectorAll('table[aria-label="Preview data"] tbody tr[data-action="row-detail"]')];
    const unmatched = rows.find((row) => row.querySelector(".null-value"));
    assert.ok(unmatched, "the sample has an unmatched instrument");
    unmatched.click();
    const dialog = ui.get('[role="dialog"]');
    assert.match(ui.get("#modal-title").textContent, new RegExp("Result row " + (Number(unmatched.dataset.index) + 1)));
    assert.ok(dialog.querySelector(".detail-field .null-value"), "a null value is shown as NULL");
    assert.doesNotMatch(dialog.textContent, /Aggregate result/);
    ui.click('[role="dialog"] .modal-footer [data-action="close-modal"]');
    ui.click('[data-action="select-stage"][data-id="query"]');
    ui.field("#sql-editor", "SELECT h.portfolio, COUNT(*) AS holdings FROM NormalizedHoldings AS h WHERE h.units >= ? GROUP BY h.portfolio ORDER BY h.portfolio", "input");
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    assert.ok(ui.d.querySelector('tr[data-action="row-detail"]'), ui.get(".results-card").textContent.slice(0, 400));
    ui.click('tr[data-action="row-detail"][data-index="0"]');
    const count = ui.get('[role="dialog"] .detail-field:nth-child(2) strong').textContent;
    assert.match(ui.get('[role="dialog"]').textContent, new RegExp("Aggregate result: " + count + " contributing records; no single source row\\."));
  });

  test("CSV text that cannot be parsed stays on the source step with the record number of the error", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", 'Code,Note\nA,"unfinished\nB,x', "input");
    ui.click('[data-action="csv-read"]');
    assert.equal(csvStep(ui), 1);
    assert.match(csvError(ui), /Source record 2: Unterminated quoted field\./);
    ui.click('[data-action="csv-step"][data-step="3"]');
    assert.equal(csvStep(ui), 1, "mapping cannot start from unreadable text");
    assert.match(csvError(ui), /Unterminated quoted field/);
    assert.equal(ui.d.querySelector('[aria-label="CSV column mapping"]'), null);
    ui.field("#csv-source-text", "Code,Note\nA,x", "input");
    ui.click('[data-action="csv-read"]');
    assert.equal(csvStep(ui), 2);
    assert.equal(csvError(ui), "");
  });

  test("CSV mapping cannot start while the record selection is invalid", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Note\nA,x", "input");
    ui.click('[data-action="csv-read"]');
    ui.field("#csv-header-record", "5");
    assert.match(csvError(ui), /Header record is outside this sample\./);
    ui.click('[data-action="csv-map"]');
    assert.equal(csvStep(ui), 2);
    assert.match(csvError(ui), /Header record is outside this sample\./);
    assert.equal(ui.d.querySelector('[aria-label="CSV column mapping"]'), null);
  });

  test("a CSV sample with only a header maps to an empty table", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Note", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    assert.equal(csvStep(ui), 3);
    assert.match(ui.get(".csv-preview-panel").textContent, /No records in this selection\./);
    ui.click('[data-action="csv-preview"]');
    const output = ui.get('table[aria-label="Mapped CSV preview"]');
    assert.match(output.querySelector("tbody").textContent, /^No valid mapped records\.$/);
    assert.equal(output.querySelector("tbody td").colSpan, 3);
    assert.match(ui.get(".csv-preview-panel:last-child .table-footer").textContent, /0 valid records · 0 invalid records · 2 output columns/);
  });

  test("the mapped CSV preview shows empty values converted to null as NULL", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Note\nA,\nB,x", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.check('[data-csv-map="nullable"][data-index="1"]', true);
    ui.check('[data-csv-map="emptyAsNull"][data-index="1"]', true);
    ui.click('[data-action="csv-preview"]');
    const cells = [...ui.get('table[aria-label="Mapped CSV preview"]').querySelectorAll("tbody tr")].map((row) =>
      [...row.cells].map((cell) => (cell.querySelector(".null-value") ? "<null>" : cell.textContent)),
    );
    assert.deepEqual(cells, [["2", "A", "<null>"], ["3", "B", "x"]]);
  });

  test("Add output column adds another mapping of the first source column under an unused name", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Note\nA,x", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-preview"]');
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false);
    ui.click('[data-action="csv-add-column"]');
    ui.click('[data-action="csv-add-column"]');
    const names = [...ui.d.querySelectorAll('[data-csv-map="outputName"]')].map((input) => input.value);
    assert.deepEqual(names, ["Code", "Note", "Code2", "Code3"]);
    assert.equal(ui.get('[data-csv-map="sourceIndex"][data-index="3"]').value, "0");
    assert.equal(ui.get('[data-action="csv-save"]').disabled, true, "the mapping changed, so it must be previewed again");
    ui.click('[data-action="csv-preview"]');
    const head = [...ui.d.querySelectorAll('table[aria-label="Mapped CSV preview"] thead th')].map((th) => th.firstChild.textContent);
    assert.deepEqual(head, ["Source record", "Code", "Note", "Code2", "Code3"]);
    assert.match(ui.get('table[aria-label="Mapped CSV preview"] tbody').textContent, /^2AxAA$/);
  });

  test("Download CSV saves the mapped preview", async (t) => {
    const files = captureDownloads(t);
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Quantity\nA,3\nB,5", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.field('[data-csv-map="outputName"][data-index="0"]', "code", "input");
    ui.field('[data-csv-map="type"][data-index="1"]', "INT32");
    assert.equal(ui.get('[data-action="csv-export"]').disabled, true, "nothing to download before a preview");
    ui.click('[data-action="csv-preview"]');
    ui.click('[data-action="csv-export"]');
    assert.equal(files.length, 1);
    assert.equal(files[0].name, "mapped-preview.csv");
    assert.deepEqual((await files[0].blob.text()).trim().split(/\r?\n/), ['"code","Quantity"', '"A","3"', '"B","5"']);
  });

  test("Back to catalogue leaves the CSV workspace for the Catalogue page", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.click('[data-action="csv-catalogue"]');
    assert.match(ui.get("h1").textContent, /Catalogue/);
    assert.ok(ui.get("#provider-directory"));
    assert.equal(ui.d.querySelector(".csv-workspace"), null);
  });

  test("saving a CSV provider requires a Category.Name, a new catalogue name and a source filename", (t) => {
    const ui = workspace(t);
    mappedExample(ui);
    const before = ui.saved()?.providers?.length;
    const attempt = (name, fileName, message) => {
      ui.click('[data-action="csv-step"][data-step="1"]');
      ui.field("#csv-provider-name", name, "input");
      ui.field("#csv-file-name", fileName, "input");
      ui.click('[data-action="csv-step"][data-step="3"]');
      ui.click('[data-action="csv-preview"]');
      ui.click('[data-action="csv-save"]');
      assert.equal(csvStep(ui), 1, "the source step shows the problem");
      assert.match(csvError(ui), message);
      assert.ok(ui.get(".csv-workspace"), "the CSV workspace stays open");
      assert.equal(ui.d.querySelector("#provider-directory"), null);
    };
    attempt("Holdings", "holdings.csv", /Give the provider a category and name, for example Files\.MyHoldings\./);
    attempt("files.holdings", "holdings.csv", /That catalogue name already exists\. Choose a new name for this CSV mapping\./);
    attempt("Files.Unique", "  ", /Enter the source filename\./);
    assert.equal(ui.saved()?.providers?.length, before, "nothing was saved");
    assert.equal((ui.saved()?.providers || []).some((p) => /^(Holdings|Files\.Unique)$/.test(p.name)), false);
  });

  test("Open CSV mapping starts from a supplied fixture's data, file name and description", (t) => {
    const ui = workspace(t);
    openContract(ui, "holdings-reader");
    ui.click('[role="dialog"] [data-action="configure-csv"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null);
    const fixture = D.sources.find((s) => s.id === D.providers.find((p) => p.id === "holdings-reader").fixtureId);
    const text = ui.get("#csv-source-text").value;
    assert.equal(text.split(/\r?\n/)[0], fixture.schema.map((c) => '"' + c.name + '"').join(","));
    assert.equal(text.trim().split(/\r?\n/).length, fixture.rows.length + 1);
    assert.equal(ui.get("#csv-file-name").value, "holdings.csv");
    assert.equal(ui.get("#csv-provider-name").value, "Files.HoldingsCopy");
    assert.equal(ui.get("#csv-description").value, D.providers.find((p) => p.id === "holdings-reader").description);
  });

  test("after a reload, Open CSV mapping on a provider saved from the example reloads the example text", (t) => {
    const ui = workspace(t);
    mappedExample(ui);
    ui.click('[data-action="csv-step"][data-step="1"]');
    ui.field("#csv-file-name", "example-holdings.csv", "input");
    ui.click('[data-action="csv-step"][data-step="3"]');
    ui.click('[data-action="csv-preview"]');
    ui.click('[data-action="csv-save"]');
    const provider = ui.saved().providers.find((p) => p.csvMapping);
    assert.equal(JSON.stringify(ui.saved()).includes(D.csvExample.text.split("\n")[1]), false, "the sample text is not stored");
    const reload = workspace(t, ui.stored());
    openContract(reload, provider.id);
    reload.click('[role="dialog"] [data-action="configure-csv"]');
    assert.equal(reload.get("#csv-source-text").value, D.csvExample.text);
    assert.equal(reload.get("#csv-file-name").value, "example-holdings.csv");
  });

  test("skipping blank CSV records reports how many were skipped and keeps the choice selected", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code\nA\n\nB", "input");
    ui.click('[data-action="csv-read"]');
    assert.match(csvError(ui), /Source record 3: Blank data record/);
    ui.field("#csv-blank-records", "skip");
    assert.equal(csvError(ui), "");
    assert.equal(ui.get("#csv-blank-records").value, "skip");
    assert.match(ui.get(".csv-selection-summary").textContent, /2 selected data records · 1 source columns · 1 blank records explicitly skipped/);
  });

  test("CSV header settings keep the first data record just after the header and re-enable matching by name", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Exported report\nCode,Note\nA,x\nB,y", "input");
    ui.click('[data-action="csv-read"]');
    ui.field("#csv-header-record", "2");
    assert.equal(ui.get("#csv-first-record").value, "3", "the first data record follows the header");
    assert.equal(csvError(ui), "");
    ui.field("#csv-first-record", "4");
    ui.field("#csv-header-record", "1");
    assert.equal(ui.get("#csv-first-record").value, "4", "an explicitly chosen first record is kept");
    ui.field("#csv-header-record", "2");
    ui.check("#csv-has-header", false);
    assert.equal(ui.get("#csv-first-record").value, "1");
    ui.check("#csv-has-header", true);
    assert.equal(ui.get("#csv-first-record").value, "3");
    ui.click('[data-action="csv-map"]');
    assert.equal(ui.get("#csv-match-by").value, "name");
    assert.deepEqual([...ui.d.querySelectorAll('[data-csv-map="outputName"]')].map((i) => i.value), ["Code", "Note"]);
  });

  test("switching a CSV mapping to match by position maps a replaced sample's columns by their place", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code,Note\nA,x", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    ui.click('[data-action="csv-step"][data-step="1"]');
    ui.field("#csv-source-text", "Identifier,Note\nB,y", "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    assert.match(ui.get('[data-csv-map="sourceIndex"][data-index="0"]').textContent, /Missing: Code/);
    ui.field("#csv-match-by", "position");
    assert.equal(ui.get("#csv-match-by").value, "position");
    assert.doesNotMatch(ui.get('[data-csv-map="sourceIndex"][data-index="0"]').textContent, /Missing/);
    ui.click('[data-action="csv-preview"]');
    assert.match(ui.get('table[aria-label="Mapped CSV preview"] tbody').textContent, /^2By$/);
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false);
    ui.field("#csv-match-by", "name");
    assert.match(ui.get('[data-csv-map="sourceIndex"][data-index="0"]').textContent, /Missing: Code/);
  });

  test("CSV option fields apply on change, and workspace search works over the CSV workspace", (t) => {
    const ui = workspace(t);
    mappedExample(ui);
    const draft = ui.get("#csv-null-token");
    draft.value = "NA";
    draft.dispatchEvent(new ui.w.Event("input", { bubbles: true }));
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false, "typing alone does not change the mapping");
    assert.match(ui.get("#csv-preview-state").textContent, /Preview matches the current mapping/);
    draft.dispatchEvent(new ui.w.Event("change", { bubbles: true }));
    assert.equal(ui.get('[data-action="csv-save"]').disabled, true);
    assert.match(ui.get("#csv-preview-state").textContent, /Settings changed/);
    ui.click('[data-action="csv-preview"]');
    ui.click('[data-action="command"]');
    ui.field("#command-search", "Instruments", "input");
    assert.match(ui.get("#command-results").textContent, /Instruments/);
    assert.doesNotMatch(ui.get("#command-results").textContent, /FxRates/);
    ui.field("#command-search", "Instruments", "change");
    ui.click('[role="dialog"] [data-action="close-modal"]');
    assert.ok(ui.get(".csv-workspace"));
    assert.equal(csvStep(ui), 3);
    assert.equal(ui.get('[data-action="csv-save"]').disabled, false, "searching leaves the CSV draft unchanged");
  });

  test("a CSV file larger than 1 MiB is refused, and a file selection without a file changes nothing", (t) => {
    const ui = workspace(t);
    openCsv(ui);
    ui.field("#csv-source-text", "Code\nA", "input");
    const choose = (files) => {
      const input = ui.get("#csv-file");
      const dt = new DataTransfer();
      for (const file of files) dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    choose([]);
    assert.equal(csvError(ui), "");
    assert.equal(ui.get("#csv-source-text").value, "Code\nA");
    choose([new File(["x".repeat(1048577)], "large.csv")]);
    assert.match(csvError(ui), /Use a CSV sample of at most 1 MiB\./);
    assert.equal(ui.get("#csv-source-text").value, "Code\nA", "the current text is kept");
    assert.equal(ui.get("#csv-file-name").value, "");
  });
  
  // Pipeline bindings: creating them through the catalogue and previewing them.
  function bindProvider(ui, providerId, name, parameters = []) {
    ui.click('[data-action="navigate"][data-view="providers"]');
    ui.click('[data-action="provider-detail"][data-id="' + providerId + '"]');
    ui.click('[role="dialog"] [data-action="bind-provider"]');
    if (ui.d.querySelector("#binding-name")) ui.field("#binding-name", name);
    if (ui.d.querySelector("#binding-alias")) ui.field("#binding-alias", name.toLowerCase());
    parameters.forEach((value, i) => ui.field("#binding-param-" + i, value));
    ui.click('[data-action="confirm-binding"]');
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    const entry = [...ui.d.querySelectorAll('[data-action="source-toggle"]')].find((b) => b.querySelector("strong").textContent === name);
    assert.ok(entry, "the binding " + name + " was added");
    return entry.dataset.id;
  }
  async function previewBinding(ui, id) {
    inspectBinding(ui, { id });
    ui.click('[role="dialog"] [data-action="use-source"]');
    ui.click('[data-action="confirm-replacement"]');
    ui.click('[data-action="preview-stage"]');
    await finishPreview(ui);
    return ui.get(".results-card").textContent;
  }
  function saveCsvProvider(ui, name, fileName, text, types = {}) {
    openCsv(ui);
    ui.field("#csv-provider-name", name);
    ui.field("#csv-file-name", fileName);
    ui.field("#csv-source-text", text, "input");
    ui.click('[data-action="csv-read"]');
    ui.click('[data-action="csv-map"]');
    for (const [index, type] of Object.entries(types))
      ui.field('[data-csv-map="type"][data-index="' + index + '"]', type);
    ui.click('[data-action="csv-preview"]');
    ui.click('[data-action="csv-save"]');
    const provider = ui.saved().providers.find((p) => p.name === name);
    assert.ok(provider, "the CSV provider was saved");
    return provider;
  }
  function runtimeSettings(ui, settings) {
    ui.click('[data-action="navigate"][data-view="workspace"]');
    ui.click('[data-action="config-runtime"]');
    for (const [key, value] of Object.entries(settings))
      ui.field('[data-config-setting="' + key + '"]', value);
    ui.click('[data-action="config-save"]');
  }
  const positions = "Code,Quantity\nA,3\nB,5\nC,7";

  test("inspecting a view binding names its declared dependencies instead of a connection", (t) => {
    const ui = workspace(t);
    const id = bindProvider(ui, "exposure-view", "ExposureInput");
    inspectBinding(ui, { id });
    const dialog = ui.get('[role="dialog"]').textContent;
    assert.match(dialog, /Connection\s*Declared view dependencies/);
    assert.match(dialog, /Views\.PortfolioExposure/);
  });

  test("inspecting a binding without parameters says it has none", (t) => {
    const ui = workspace(t);
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Warehouse.TablePositions");
    ui.field("#config-source-text", '[{"label":"First","units":3}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers.find((p) => p.name === "Warehouse.TablePositions");
    assert.deepEqual(provider.parameters, []);
    const id = bindProvider(ui, provider.id, "TablePositions");
    inspectBinding(ui, { id });
    assert.match(ui.get('[role="dialog"]').textContent, /Bound parameter values\s*No parameters\.\s*Binding schema/);
  });

  test("an earlier result whose stage fails shows the failure instead of a schema", (t) => {
    const ui = workspace(t);
    ui.click('[data-action="select-stage"][data-id="load"]');
    ui.field("#source-binding-select", "instruments");
    ui.click('[data-action="select-stage"][data-id="query"]');
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    ui.click('[data-action="inspect-stage-result"][data-id="normalize"]');
    const dialog = ui.get('[role="dialog"]');
    assert.match(ui.get("#modal-title").textContent, /NormalizedHoldings/);
    assert.match(dialog.querySelector(".notice").textContent, /portfolio.*not present/);
    assert.equal(dialog.querySelector(".schema-table, table"), null);
  });

  test("an earlier result reports runtime settings that cannot be used", (t) => {
    const ui = workspace(t, JSON.stringify({ operationSettings: { previewLimit: 5000 } }));
    ui.click('[data-action="select-stage"][data-id="query"]');
    ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    ui.click('[data-action="inspect-stage-result"][data-id="join"]');
    assert.match(ui.get('[role="dialog"] .notice').textContent, /The local preview supports at most 1,000 sampled records\./);
  });

  test("a supplied fixture binding refuses parameter values other than its defaults", async (t) => {
    const ui = workspace(t);
    inspectBinding(ui, { id: "holdings" });
    ui.click('[role="dialog"] [data-action="config-binding"]');
    ui.field("#binding-param-0", "other-holdings.csv");
    ui.click('[data-action="confirm-binding"]');
    assert.match(
      await previewBinding(ui, "holdings"),
      /This supplied fixture supports only its declared connection and default parameters\. Configure a source sample for other settings\./,
    );
  });

  test("a CSV binding whose file name differs from the loaded sample asks for a matching sample", async (t) => {
    const ui = workspace(t);
    const provider = saveCsvProvider(ui, "Files.Positions", "positions.csv", positions, { 1: "INT32" });
    const id = bindProvider(ui, provider.id, "Positions", ["other.csv"]);
    assert.match(await previewBinding(ui, id), /The bound filename does not match the loaded CSV sample\./);
    const same = bindProvider(ui, provider.id, "SamePositions", ["positions.csv"]);
    await previewBinding(ui, same);
    assert.equal(ui.rows(), 3);
  });

  test("CSV binding previews respect the preview record limit and the source-record budget", async (t) => {
    const ui = workspace(t);
    const provider = saveCsvProvider(ui, "Files.Positions", "positions.csv", positions, { 1: "INT32" });
    const id = bindProvider(ui, provider.id, "Positions");
    runtimeSettings(ui, { previewLimit: "2" });
    const capped = await previewBinding(ui, id);
    assert.equal(ui.rows(), 2);
    assert.match(capped, /Positions: CSV source sample was capped before mapping\./);
    runtimeSettings(ui, { previewLimit: "100", maxInputRecords: "2" });
    assert.match(await previewBinding(ui, id), /Source-record limit exceeded\./);
    runtimeSettings(ui, { maxInputRecords: "10000" });
    const full = await previewBinding(ui, id);
    assert.equal(ui.rows(), 3);
    assert.doesNotMatch(full, /capped/);
  });

  test("a reloaded CSV sample with invalid values fails the binding, or skips the records within the rejection limit", async (t) => {
    const ui = workspace(t);
    const provider = saveCsvProvider(ui, "Files.Positions", "positions.csv", positions, { 1: "INT32" });
    const id = bindProvider(ui, provider.id, "Positions");
    const reload = (text) => {
      inspectBinding(ui, { id });
      ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
      ui.field("#config-source-text", text, "input");
      ui.click('[data-action="config-save"]');
    };
    reload("Code,Quantity\nA,3\nB,many\nC,7");
    assert.match(ui.get(".config-error").textContent, /Source record 3, Quantity: Expected a whole number/);
    ui.click('[data-action="config-back"]');
    runtimeSettings(ui, { policy: "skip", maxRejected: "1" });
    reload("Code,Quantity\nA,3\nB,many\nC,7");
    assert.equal(ui.d.querySelector(".config-error"), null);
    const result = await previewBinding(ui, id);
    assert.equal(ui.rows(), 2, "the invalid record is skipped");
    assert.doesNotMatch(ui.get('table[aria-label="Preview data"]').textContent, /many/);
    assert.match(result, /2 of 2 sample rows/);
  });

  test("after a reload, a reader saved from the example sample previews the example records", async (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.ExampleInstruments");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers.find((p) => p.name === "Files.ExampleInstruments");
    const reload = workspace(t, ui.stored());
    const id = bindProvider(reload, provider.id, "ExampleInstruments");
    await previewBinding(reload, id);
    assert.equal(reload.rows(), JSON.parse(D.configurationSamples.JSON.text).length);
    assert.match(reload.get('table[aria-label="Preview data"]').textContent, /Aster Technologies/);
  });

  test("a JSON binding for a file other than the captured sample asks for a matching sample", async (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.ExampleInstruments");
    ui.click('[data-action="config-example"]');
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers.find((p) => p.name === "Files.ExampleInstruments");
    const id = bindProvider(ui, provider.id, "OtherInstruments", ["other.json"]);
    assert.match(await previewBinding(ui, id), /Load a matching sample for the bound source filename\./);
  });

  test("JDBC and HTTP bindings with other query values than the captured sample ask for a matching sample", async (t) => {
    const ui = workspace(t);
    addJdbcConnection(ui);
    newReader(ui, "JDBC", "Warehouse.Minimum");
    ui.field('[data-config-setting="readMode"]', "query");
    ui.click('[data-action="config-add-param"]');
    ui.field('[data-config-list="parameters"][data-key="name"]', "minimum");
    ui.field('[data-config-list="parameters"][data-key="type"]', "INT32");
    ui.field('[data-config-list="parameters"][data-key="value"]', "0");
    ui.field("#config-source-text", '[{"label":"Initial","units":0}]', "input");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const jdbc = ui.saved().providers.find((p) => p.name === "Warehouse.Minimum");
    const other = bindProvider(ui, jdbc.id, "MinimumOne", ["1"]);
    assert.match(await previewBinding(ui, other), /The supplied JDBC result sample belongs to different query parameters\. Supply a matching result sample\./);
    const same = bindProvider(ui, jdbc.id, "MinimumZero", ["0"]);
    await previewBinding(ui, same);
    assert.equal(ui.rows(), 1);

    newReader(ui, "HTTP JSON", "Reference.DailyRates");
    ui.field("#config-source-text", D.configurationSamples["HTTP JSON"].text, "input");
    ui.click('[data-action="config-add-pair"][data-list="queryParams"]');
    ui.field('[data-config-pair="queryParams"][data-key="name"]', "date");
    ui.field('[data-config-pair="queryParams"][data-key="value"]', "2026-11-23");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const http = ui.saved().providers.find((p) => p.name === "Reference.DailyRates");
    const later = bindProvider(ui, http.id, "LaterRates", ["2026-11-24"]);
    assert.match(await previewBinding(ui, later), /The supplied HTTP response belongs to different query parameters\. Supply a matching response sample\./);
  });

  test("a reloaded sample with fewer records than the reader's record range is refused", async (t) => {
    const ui = workspace(t);
    newReader(ui, "JSON", "Files.Ranged");
    ui.field('[data-config-field="fileName"]', "ranged.json");
    ui.field("#config-source-text", '[{"code":"A","units":1},{"code":"B","units":2},{"code":"C","units":3}]', "input");
    ui.field('[data-config-setting="firstRecord"]', "2");
    ui.field('[data-config-setting="lastRecord"]', "3");
    ui.click('[data-action="config-analyze"]');
    ui.click('[data-action="config-save"]');
    const provider = ui.saved().providers.find((p) => p.name === "Files.Ranged");
    const id = bindProvider(ui, provider.id, "Ranged");
    await previewBinding(ui, id);
    assert.equal(ui.rows(), 2, "records 2 and 3 are read");
    inspectBinding(ui, { id });
    ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
    ui.field("#config-source-text", '[{"code":"A","units":1}]', "input");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /Source sample record range is invalid\./);
    ui.field("#config-source-text", '[{"code":"A","units":1},{"code":"B","units":"two"},{"code":"C","units":3}]', "input");
    ui.click('[data-action="config-save"]');
    assert.match(ui.get(".config-error").textContent, /units/);
  });

  test("a binding with a saved input schema maps its records through that schema", async (t) => {
    const ui = workspace(t);
    inspectBinding(ui, { id: "instruments" });
    ui.click('[role="dialog"] [data-action="config-binding"]');
    ui.field('[data-config-setting="schemaId"]', "holdings-schema");
    ui.click('[data-action="confirm-binding"]');
    const text = await previewBinding(ui, "instruments");
    assert.match(text, /portfolio/);
    assert.equal(ui.d.querySelector('table[aria-label="Preview data"]'), null);
  });

  // Stored data from earlier prototype versions or other tools can hold
  // entries no current editor produces.
  const storedProvider = (base, changes) => ({ ...JSON.parse(JSON.stringify(D.providers.find((p) => p.id === base))), ...changes });

  test("stored catalogue entries without a category are listed under Providers, and equal names are ordered by identifier", (t) => {
    const reader = (id, name) => storedProvider("instruments-reader", { id, name, description: "Stored " + id });
    const ui = workspace(t, JSON.stringify({ providers: [...D.providers, reader("plain-b", "Plain"), reader("twin-b", "Files.Twin"), reader("twin-a", "Files.Twin")] }));
    const group = ui.get('#explorer-items details[data-browser-group="Providers"]');
    assert.match(group.textContent, /Plain/);
    ui.click('[data-action="navigate"][data-view="providers"]');
    const category = ui.get('#provider-directory details[data-catalogue-group="Providers"]');
    assert.match(category.textContent, /Plain/);
    ui.click('[data-action="catalogue-mode"][data-mode="list"]');
    const ids = [...ui.d.querySelectorAll('table[aria-label="Catalogue Files"] [data-action="provider-detail"]')].map((b) => b.dataset.id);
    const twins = [...new Set(ids.filter((id) => id.startsWith("twin-")))];
    assert.deepEqual(twins, ["twin-a", "twin-b"]);
  });

  test("stored dependencies without a name show their identifier, and pinned versions that no longer exist do not open", (t) => {
    const view = storedProvider("exposure-view", {
      dependencies: [
        { kind: "Transform", id: "normalize-rules", version: 2 },
        { kind: "Transform", id: "normalize-rules", name: "Retired rules", version: 1 },
      ],
    });
    const ui = workspace(t, JSON.stringify({ providers: D.providers.map((p) => (p.id === view.id ? view : p)) }));
    openContract(ui, "exposure-view");
    const deps = contractSection(ui, "Dependencies");
    assert.match(deps.querySelector("li strong").textContent, /^normalize-rules$/);
    ui.click('[role="dialog"] [data-action="definition"][data-version="1"]');
    assert.equal(ui.d.querySelector('[role="dialog"]'), null, "no dialog for a version that is not stored");
  });

  test("stored bindings to a writer, an unavailable provider or a self-referencing view fail with a clear message", async (t) => {
    const loop = storedProvider("exposure-view", {
      id: "loop-view",
      name: "Views.Loop",
      sqlSnapshot: "SELECT * FROM LoopInput",
      parameters: [],
      inputBindings: [{ id: "loop-input", name: "LoopInput", alias: "l", providerId: "loop-view", providerVersion: 1, connectionId: null, parameters: {} }],
      preparationStages: [],
    });
    const binding = (id, providerId, connectionId, parameters) => ({ id, name: id, alias: id.toLowerCase(), providerId, providerVersion: 1, connectionId, parameters });
    const ui = workspace(
      t,
      JSON.stringify({
        providers: [...D.providers, loop],
        bindings: [
          ...D.initialBindings,
          binding("Published", "csv-output", "positions-files", { file: "out.csv" }),
          binding("Warehouse", "warehouse-reader", null, {}),
          binding("Loop", "loop-view", null, {}),
        ],
      }),
    );
    assert.match(await previewBinding(ui, "Published"), /Select a readable provider for Published\./);
    assert.match(await previewBinding(ui, "Warehouse"), /Provider Warehouse\.Positions is unavailable\./);
    assert.match(await previewBinding(ui, "Loop"), /View inputs contain a cycle\./);
  });

  test("a stored view without recorded inputs or stages reads the sample pipeline with its parameter defaults", async (t) => {
    const legacy = storedProvider("exposure-view", {});
    delete legacy.inputBindings;
    delete legacy.preparationStages;
    const current = workspace(t);
    const id = bindProvider(current, "exposure-view", "Exposure");
    await previewBinding(current, id);
    const expected = current.get('table[aria-label="Preview data"]').textContent;
    const ui = workspace(
      t,
      JSON.stringify({
        providers: D.providers.map((p) => (p.id === legacy.id ? legacy : p)),
        bindings: [...D.initialBindings, { id: "Exposure", name: "Exposure", alias: "e", providerId: "exposure-view", providerVersion: 1, connectionId: null, parameters: {} }],
      }),
    );
    await previewBinding(ui, "Exposure");
    assert.equal(ui.get('table[aria-label="Preview data"]').textContent, expected);
  });


  test("a reader saved without a first data record reads from the first record, and a range starting just past the sample is empty", async (t) => {
    const ui = workspace(t);
    const reader = (name, settings) => {
      newReader(ui, "JSON", name);
      ui.field('[data-config-field="fileName"]', "records.json");
      ui.field("#config-source-text", '[{"code":"A","units":1},{"code":"B","units":2}]', "input");
      for (const [key, value] of Object.entries(settings)) ui.field('[data-config-setting="' + key + '"]', value);
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-save"]');
      return ui.saved().providers.find((p) => p.name === name);
    };
    const all = reader("Files.AllRecords", { firstRecord: "" });
    assert.equal(all.sourceConfiguration.settings.firstRecord, "");
    await previewBinding(ui, bindProvider(ui, all.id, "AllRecords"));
    assert.equal(ui.rows(), 2);
    const second = reader("Files.FromSecond", { firstRecord: "2" });
    const id = bindProvider(ui, second.id, "FromSecond");
    await previewBinding(ui, id);
    assert.equal(ui.rows(), 1);
    inspectBinding(ui, { id });
    ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
    ui.field("#config-source-text", '[{"code":"A","units":1}]', "input");
    ui.click('[data-action="config-save"]');
    assert.equal(ui.d.querySelector(".config-error"), null, "an empty selection is not an error");
    const text = await previewBinding(ui, id);
    assert.match(text, /No matching rows/);
    assert.match(text, /0 of 0 sample rows/);
    assert.doesNotMatch(text, /record range is invalid/);
  });

  test("a stored snapshot without a note is listed as an earlier local snapshot", (t) => {
    const ui = workspace(t, JSON.stringify({ snapshots: [{ version: 2, date: "2026-11-20T10:00:00Z", name: "Daily holdings enrichment", stages: D.stages }] }));
    ui.click('[data-action="versions"]');
    const rows = [...ui.d.querySelectorAll('[role="dialog"] .version-row')].map((row) => row.textContent);
    assert.deepEqual(rows, [
      "Version 3Current sample pipelineCurrent",
      "Version 2Earlier local snapshotPinned",
      "Version 1Illustrative earlier versionPinned",
    ]);
  });

  test("stored source readers whose settings have no parameter lists still preview their samples", async (t) => {
    const ui = workspace(t);
    addJdbcConnection(ui);
    const reader = (format, name) => {
      newReader(ui, format, name);
      ui.click('[data-action="config-example"]');
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-save"]');
      return ui.saved().providers.find((p) => p.name === name);
    };
    const jdbc = reader("JDBC", "Warehouse.ExampleTable"),
      http = reader("HTTP JSON", "Reference.ExampleRates");
    const expected = {};
    for (const provider of [jdbc, http]) {
      await previewBinding(ui, bindProvider(ui, provider.id, provider.name.split(".")[1]));
      expected[provider.id] = ui.get('table[aria-label="Preview data"]').textContent;
    }
    const legacy = [jdbc, http].map((provider) => {
      const copy = JSON.parse(JSON.stringify(provider));
      delete copy.sourceConfiguration.settings.parameters;
      delete copy.sourceConfiguration.settings.queryParams;
      return copy;
    });
    const connection = (format) => ui.saved().connections.find((c) => c.connector === format).id;
    const stored = workspace(
      t,
      JSON.stringify({
        providers: [...D.providers, ...legacy],
        connections: ui.saved().connections,
        bindings: [
          ...D.initialBindings,
          { id: "StoredTable", name: "StoredTable", alias: "st", providerId: jdbc.id, providerVersion: 1, connectionId: connection("JDBC"), parameters: {} },
          { id: "StoredRates", name: "StoredRates", alias: "sr", providerId: http.id, providerVersion: 1, connectionId: connection("HTTP JSON"), parameters: {} },
        ],
      }),
    );
    await previewBinding(stored, "StoredTable");
    assert.equal(stored.get('table[aria-label="Preview data"]').textContent, expected[jdbc.id]);
    await previewBinding(stored, "StoredRates");
    assert.equal(stored.get('table[aria-label="Preview data"]').textContent, expected[http.id]);
  });
  }
  {
    // ---- Coverage: stages
    const clone = (value) => JSON.parse(JSON.stringify(value));
    // Stored designs built from the sample stages with one change each.
    const storedStages = (change) => {
      const stages = clone(D.stages);
      change(stages);
      return stages;
    };
    const stageOf = (stages, id) => stages.find((s) => s.id === id);
    async function previewStored(t, stored) {
      const ui = workspace(t, JSON.stringify(stored));
      ui.click('[data-action="run-pipeline"]');
      await finishPreview(ui);
      return ui;
    }
    const toastText = (ui) => ui.d.querySelector(".toast")?.textContent || "";

    test("runtime settings reject non-positive limits, previews above 1,000 records and skip mode without a rejection limit", (t) => {
      const ui = workspace(t);
      const before = ui.saved().operationSettings;
      ui.click('[data-action="config-runtime"]');
      ui.field('[data-config-setting="previewLimit"]', "0");
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /previewLimit must be a positive integer/);
      ui.field('[data-config-setting="previewLimit"]', "1001");
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /at most 1,000 sampled records/);
      ui.field('[data-config-setting="previewLimit"]', "100");
      ui.field('[data-config-setting="policy"]', "skip");
      ui.field('[data-config-setting="maxRejected"]', "0");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Skip-record mode requires a positive rejection limit/);
      assert.deepEqual(ui.saved().operationSettings, before);
    });

    test("applying query parameters on the Calculate exposure tab keeps SQL edited meanwhile on the SQL tab and updates minimum units", async (t) => {
      const ui = workspace(t);
      const sql = "SELECT h.portfolio, h.isin, h.units\nFROM NormalizedHoldings AS h\nWHERE h.units >= ?\nORDER BY h.portfolio, h.isin;";
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      ui.field('[data-config-list="parameters"][data-index="0"][data-key="value"]', "500");
      assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
      ui.click('[data-action="editor-mode"][data-mode="sql"]');
      ui.field("#sql-editor", sql, "input");
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      ui.click('.inline-apply [data-action="config-save"]');
      assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
      assert.match(toastText(ui), /Changes applied to the stage/);
      ui.click('[data-action="editor-mode"][data-mode="sql"]');
      assert.equal(ui.get("#sql-editor").value, sql);
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      assert.ok(ui.get('[data-config-query-input="NormalizedHoldings"]').checked);
      assert.equal(ui.get('[data-config-query-input="Instruments"]').checked, false, "inputs follow the SQL now applied");
      assert.equal(ui.get('[name="minimum-units"]').value, "500");
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.equal(ui.rows(), D.holdings.filter((h) => h.units >= 500).length);
    });

    test("a Source stage whose binding is gone offers the full-page source configuration, which validates and saves the binding and propagates a result rename", (t) => {
      const stages = storedStages((stages) => {
        const load = stageOf(stages, "load");
        load.bindingId = "retired";
        delete load.input;
        stages.splice(1, 0, {
          id: "peek",
          name: "Peek raw rows",
          kind: "SQL query",
          icon: "code",
          input: "RawHoldings",
          output: "PeekRows",
          sql: "SELECT * FROM RawHoldings",
          version: 1,
        });
      });
      const ui = workspace(t, JSON.stringify({ stages }));
      ui.click('[data-action="select-stage"][data-id="load"]');
      assert.match(ui.get(".editor-card .designer-caption").textContent, /Input: Select input/);
      ui.click('.editor-card [data-action="config-stage"]');
      assert.match(ui.get("h1").textContent, /Configure source stage/);
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /Choose an input binding/);
      ui.field('[data-config-setting="bindingId"]', "holdings");
      ui.field('[data-config-field="output"]', "Raw rows");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Use a stage name and a unique result name/);
      ui.field('[data-config-field="output"]', "RawRows");
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Stage configuration saved/);
      assert.match(ui.get(".modal").textContent, /Peek raw rows/);
      ui.click('.modal [data-action="close-modal"]');
      savePipeline(ui);
      const saved = ui.saved().stages;
      assert.equal(stageOf(saved, "load").bindingId, "holdings");
      assert.equal(stageOf(saved, "load").output, "RawRows");
      assert.match(stageOf(saved, "peek").sql, /RawRows/);
      assert.equal(stageOf(saved, "normalize").input, "RawRows");
    });

    test("a Source stage without a recorded input name shows the name of the binding it reads", (t) => {
      const stages = storedStages((stages) => delete stageOf(stages, "load").input);
      const ui = workspace(t, JSON.stringify({ stages }));
      ui.click('[data-action="select-stage"][data-id="load"]');
      assert.match(ui.get(".inline-config .designer-caption").textContent, /Input: Holdings/);
    });

    test("pipeline preview reads a Source stage by its input name when its binding id is unknown, and reports a stage with neither", async (t) => {
      const byName = await previewStored(t, {
        stages: storedStages((stages) => (stageOf(stages, "load").bindingId = "retired")),
      });
      assert.equal(byName.rows(), D.holdings.length);
      const neither = await previewStored(t, {
        stages: storedStages((stages) => {
          stageOf(stages, "load").bindingId = "retired";
          stageOf(stages, "load").input = "Nowhere";
        }),
      });
      assert.match(neither.get(".results-card").textContent, /Load holdings: Select an input binding/);
    });

    test("pipeline preview treats a stored join without a join type as a LEFT join", async (t) => {
      const ui = await previewStored(t, {
        stages: storedStages((stages) => delete stageOf(stages, "join").joinType),
      });
      assert.equal(ui.rows(), D.holdings.length);
      assert.match(ui.get('table[aria-label="Preview data"]').textContent, /Aster Technologies/);
    });

    test("pipeline preview rejects SQL reading a dataset the query stage does not declare", async (t) => {
      const ui = await previewStored(t, {
        stages: storedStages((stages) => (stageOf(stages, "query").inputs = ["Instruments", "FxRates"])),
      });
      assert.match(ui.get(".results-card").textContent, /Calculate exposure: Dataset EnrichedHoldings is not declared for this query/);
    });

    test("pipeline preview reports a stage that rejects records, by stage name", async (t) => {
      const ui = await previewStored(t, {
        stages: storedStages((stages) => (stageOf(stages, "validate").rules = [{ field: "portfolio", operation: "minLength", value: "50" }])),
      });
      assert.match(ui.get(".results-card").textContent, /Validate output: .*shorter than 50/);
    });

    test("pipeline preview reports an unsupported stored stage kind", async (t) => {
      const ui = await previewStored(t, {
        stages: storedStages((stages) =>
          stages.splice(4, 0, { id: "pivot", name: "Pivot rows", kind: "Pivot", icon: "code", input: "PortfolioExposure", output: "Pivoted", version: 1 }),
        ),
      });
      assert.match(ui.get(".results-card").textContent, /Pivot rows: Unsupported stage kind Pivot/);
    });

    test("output preparation rejects an append mode for files and a mapping that fails a record", async (t) => {
      const mode = await previewStored(t, {
        output: { format: "CSV", name: "out.csv", mode: "APPEND", nullToken: "\\N" },
      });
      assert.match(mode.get(".results-card").textContent, /Choose a supported file publication mode/);
      const mapping = await previewStored(t, {
        output: {
          format: "CSV",
          name: "out.csv",
          mode: "CREATE_NEW",
          nullToken: "\\N",
          mapping: [{ include: true, source: "portfolio", name: "portfolio", type: "INT32", nullable: false }],
        },
      });
      assert.match(mapping.get(".results-card").textContent, /Publish output: Record 1/);
    });

    test("Review output reports a JDBC destination without a connection and shows no prepared result", (t) => {
      const ui = workspace(t, JSON.stringify({ output: { format: "JDBC", table: "positions", name: "positions", mode: "APPEND" } }));
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.click('.editor-card [data-action="review-output"]');
      assert.match(ui.get("h1").textContent, /Configure output/);
      assert.match(ui.get(".config-error").textContent, /Choose a JDBC connection for the destination/);
      assert.match(ui.get(".config-main .empty-state").textContent, /Run preview to inspect configured results/);
    });

    test("the output tab configures XML elements, and Review output downloads the prepared XML sample", async (t) => {
      const downloads = captureDownloads(t);
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.field('.inline-config [data-config-setting="format"]', "XML");
      ui.field('.inline-config [data-config-setting="rootName"]', "positions");
      ui.field('.inline-config [data-config-setting="rowName"]', "position");
      ui.click('.inline-apply [data-action="config-save"]');
      savePipeline(ui);
      assert.equal(ui.saved().output.rootName, "positions");
      ui.click('.editor-card [data-action="review-output"]');
      assert.match(ui.get(".config-serialized").textContent, /<positions[^>]*>\s*<position>/);
      ui.click('[data-action="config-download"]');
      assert.equal(downloads.length, 1);
      assert.equal(downloads[0].name, "preview-output.xml");
      assert.match(await downloads[0].blob.text(), /<positions[^>]*>/);
    });

    test("a JDBC output selects its connection and destination schema, which qualifies the table name", (t) => {
      const ui = workspace(t);
      addJdbcConnection(ui);
      const connection = ui.saved().connections.find((c) => c.name === "Local JDBC");
      ui.click('[data-action="navigate"][data-view="workspace"]');
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.field('.inline-config [data-config-setting="format"]', "JDBC");
      ui.field("#config-connection", connection.id);
      ui.field('.inline-config [data-config-setting="schema"]', "reporting");
      ui.click('[data-action="config-destination-from-input"]');
      ui.click('.inline-apply [data-action="config-save"]');
      savePipeline(ui);
      const output = ui.saved().output;
      assert.equal(output.connectionId, connection.id);
      assert.equal(output.name, "reporting.positions");
      assert.equal(output.mode, "APPEND");
    });

    test("a connection opened from the Source stage's binding settings starts with the reader's format and Back returns to the stage tab", (t) => {
      const ui = workspace(t);
      const format = D.providers.find((p) => p.id === D.initialBindings[0].providerId).format;
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.click('.inline-config [data-action="config-new-connection"]');
      assert.match(ui.get("h1").textContent, /Configure connection/);
      assert.equal(ui.get("#new-source-format").value, format);
      ui.click('[data-action="config-back"]');
      assert.ok(ui.get(".workbench .inline-config"));
      assert.match(ui.get('.editor-tabs .tab.active').textContent, /Binding settings/);
    });
      test("an existing connection is revised in place, and the live test reports file and JDBC endpoints", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="connection-detail"][data-id="positions-files"]');
      ui.click('[data-action="config-test-connection"]');
      assert.match(ui.get("[data-connection-test]").textContent, /REACHABLE.*directory exists and is readable/s);
      ui.field("#new-source-description", "Revised position files");
      ui.click('[data-action="confirm-source"]');
      assert.match(toastText(ui), /Connection settings saved/);
      const connections = ui.saved().connections;
      assert.equal(connections.filter((c) => c.id === "positions-files").length, 1);
      assert.equal(connections.find((c) => c.id === "positions-files").description, "Revised position files");
      assert.equal(connections.length, D.connections.length);
      addJdbcConnection(ui);
      const jdbc = ui.saved().connections.find((c) => c.name === "Local JDBC");
      ui.click('[data-action="connection-detail"][data-id="' + jdbc.id + '"]');
      ui.click('[data-action="config-test-connection"]');
      assert.match(ui.get("[data-connection-test]").textContent, /REACHABLE.*SQLite connection opened/s);
    });

    test("a new connection cannot reuse another connection's name", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="new-source"]');
      ui.field("#new-source-name", D.connections[0].name.toUpperCase());
      ui.field("#new-source-location", "/other-data");
      ui.click('[data-action="confirm-source"]');
      assert.match(ui.get(".config-error").textContent, /A connection already uses that name/);
      assert.equal(ui.saved().connections.length, D.connections.length);
    });

    test("a connection edited in another design workspace cannot be overwritten by an older edit", (t) => {
      const ui = workspace(t),
        model = structure(ui),
        first = model.activeWorkspaceId;
      const second = addStructure(ui, "workspaces", "Connection editor", model.activeNamespaceId);
      openStructure(ui, "workspaces", second.id);
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="connection-detail"][data-id="positions-files"]');
      ui.field("#new-source-description", "Older edit");
      chooseWorkspace(ui, first);
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="connection-detail"][data-id="positions-files"]');
      ui.field("#new-source-description", "Newer edit");
      ui.click('[data-action="confirm-source"]');
      chooseWorkspace(ui, second.id);
      ui.click('[data-action="confirm-source"]');
      assert.match(ui.get(".config-error").textContent, /This connection changed in another design workspace/);
      assert.equal(ui.saved().connections.find((c) => c.id === "positions-files").description, "Newer edit");
    });

    test("a reader edited in another design workspace cannot be overwritten by an older edit", (t) => {
      const ui = workspace(t),
        model = structure(ui),
        first = model.activeWorkspaceId;
      newReader(ui, "JSON", "Files.Shared");
      ui.click('[data-action="config-example"]');
      ui.click('[data-action="config-save"]');
      const reader = ui.saved().providers.find((p) => p.name === "Files.Shared");
      const second = addStructure(ui, "workspaces", "Reader editor", model.activeNamespaceId);
      openStructure(ui, "workspaces", second.id);
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="' + reader.id + '"]');
      ui.field('[data-config-field="description"]', "Older edit");
      chooseWorkspace(ui, first);
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="' + reader.id + '"]');
      ui.field('[data-config-field="description"]', "Newer edit");
      ui.click('[data-action="config-save"]');
      chooseWorkspace(ui, second.id);
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /This reader changed in another design workspace/);
      const saved = ui.saved().providers.find((p) => p.id === reader.id);
      assert.equal(saved.version, 2);
      assert.equal(saved.description, "Newer edit");
    });

    test("a reader needs a category-qualified name and a source filename, and an unnamed reader's preview qualifications call it Configured source", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="config-runtime"]');
      ui.field('[data-config-setting="previewLimit"]', "1");
      ui.click('[data-action="config-save"]');
      newReader(ui, "JSON", "");
      ui.click('[data-action="config-example"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(ui.get(".config-main").textContent, /Configured source: read 1/);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#provider-name", "Unqualified");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Use a category and provider name such as Reference\.MyData/);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#provider-name", "Files.Example");
      ui.field('[data-config-field="fileName"]', "  ");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Enter a source filename/);
      assert.equal(ui.saved().providers.some((p) => p.name === "Files.Example"), false);
    });

    test("removing a permitted header from an HTTP JSON reader removes it from the request", (t) => {
      const ui = workspace(t);
      newReader(ui, "HTTP JSON", "Reference.Rates");
      assert.equal(ui.d.querySelectorAll('[data-config-pair="headers"][data-key="name"]').length, 1);
      ui.click('[data-action="config-add-pair"][data-list="headers"]');
      ui.field('[data-config-pair="headers"][data-index="1"][data-key="name"]', "X-Trace");
      ui.click('[data-action="config-remove-pair"][data-list="headers"][data-index="0"]');
      const names = [...ui.d.querySelectorAll('[data-config-pair="headers"][data-key="name"]')].map((input) => input.value);
      assert.deepEqual(names, ["X-Trace"]);
    });

    test("reopening a saved reader after a reload restores its example sample and blank parameter values", (t) => {
      const ui = workspace(t);
      newReader(ui, "JSON", "Files.Example");
      ui.click('[data-action="config-example"]');
      ui.click('[data-action="config-save"]');
      newReader(ui, "JDBC", "Warehouse.Query");
      ui.field('[data-config-setting="readMode"]', "query");
      ui.click('[data-action="config-example"]');
      ui.click('[data-action="config-add-param"]');
      ui.field('[data-config-list="parameters"][data-index="0"][data-key="value"]', "100");
      ui.click('[data-action="config-save"]');
      const json = ui.saved().providers.find((p) => p.name === "Files.Example");
      const jdbc = ui.saved().providers.find((p) => p.name === "Warehouse.Query");
      assert.ok(jdbc, ui.d.querySelector(".config-error")?.textContent);
      const reload = workspace(t, ui.stored());
      reload.click('[data-action="navigate"][data-view="providers"]');
      reload.click('[data-action="config-provider"][data-id="' + json.id + '"]');
      assert.equal(reload.get("#config-source-text").value, D.configurationSamples.JSON.text);
      reload.click('[data-action="navigate"][data-view="providers"]');
      reload.click('[data-action="config-provider"][data-id="' + jdbc.id + '"]');
      const value = reload.get('[data-config-list="parameters"][data-index="0"][data-key="value"]');
      assert.equal(value.value, String(jdbc.parameters[0].defaultValue ?? ""));
    });

    test("Configure output on a catalogue writer opens the output configuration for that writer", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="csv-output"]');
      assert.match(ui.get("h1").textContent, /Configure output/);
      assert.equal(ui.get('[data-config-setting="name"]').value, "holdings-enriched.csv");
      const providers = clone(D.providers);
      delete providers.find((p) => p.id === "csv-output").parameters[0].defaultValue;
      const plain = workspace(t, JSON.stringify({ providers, output: { format: "CSV", name: "kept.csv", mode: "CREATE_NEW", nullToken: "\\N" } }));
      plain.click('[data-action="navigate"][data-view="providers"]');
      plain.click('[data-action="config-provider"][data-id="csv-output"]');
      assert.equal(plain.get('[data-config-setting="name"]').value, "kept.csv", "a writer without a default filename keeps the configured one");
    });

    test("configuring a writer in a pipeline without an output stage prepares the first declared input", (t) => {
      const stages = storedStages((stages) => stages.splice(1));
      const ui = workspace(t, JSON.stringify({ stages }));
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="csv-output"]');
      assert.equal(ui.get('[data-config-field="input"]').value, D.initialBindings[0].name);
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Output mapping and serialization settings configured/);
      savePipeline(ui);
      assert.equal(ui.saved().finalResult, D.initialBindings[0].name);
      assert.equal(ui.saved().output.name, "holdings-enriched.csv");
    });

    test("an input binding edited from its detail opens the full-page binding configuration and previews its records", (t) => {
      const ui = workspace(t);
      inspectBinding(ui, D.initialBindings[0]);
      ui.click('.modal [data-action="config-binding"]');
      assert.match(ui.get("h1").textContent, /Configure input binding/);
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(ui.get(".config-table-note").textContent, new RegExp(D.holdings.length + " sampled result records"));
    });

    test("a binding schema applied on the Source stage stays selected when the tab is reopened", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field('.inline-config [data-config-setting="schemaId"]', "holdings-schema");
      ui.click('.inline-apply [data-action="config-save"]');
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.click('[data-action="config-section"][data-section="settings"]');
      assert.equal(ui.get('.inline-config [data-config-setting="schemaId"]').value, "holdings-schema");
    });
      const reviseDefinition = (ui, id) => {
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="' + id + '"]');
      ui.click('[data-action="revise-definition"]');
    };
    const newDefinition = (ui, kind, name) => {
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="new-definition"]');
      if (kind !== "schema") ui.field('[data-config-field="definitionKind"]', kind);
      ui.field("#definition-name", name);
    };
    const exposureColumns = D.providers.find((p) => p.id === "exposure-view").columns.map((c) => c.name);

    test("revising the legacy exposure mapping starts from the exposure columns on the output stage's input", (t) => {
      const ui = workspace(t);
      reviseDefinition(ui, "output-mapping");
      assert.match(ui.get("h1").textContent, /Configure field mapping/);
      assert.equal(ui.get('[data-config-field="input"]').value, "ValidatedExposure");
      ui.click('[data-action="config-section"][data-section="fields"]');
      const names = [...ui.d.querySelectorAll('table[aria-label="Field mappings"] [data-config-column="name"]')].map((input) => input.value);
      assert.deepEqual(names, exposureColumns);
      const withoutOutput = workspace(t, JSON.stringify({ stages: storedStages((stages) => stages.pop()) }));
      reviseDefinition(withoutOutput, "output-mapping");
      assert.equal(withoutOutput.get('[data-config-field="input"]').value, D.initialBindings[0].name);
    });

    test("revising the legacy instrument join matches on ISIN, previews its match counts and saves the join as a revision", (t) => {
      const ui = workspace(t);
      reviseDefinition(ui, "instrument-join");
      assert.match(ui.get("h1").textContent, /Configure join/);
      assert.equal(ui.get('[data-config-setting="rightInput"]').value, "Instruments");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="left"]').value, "isin");
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="right"]').value, "isin");
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.ok(ui.get(".config-counts").children.length > 0);
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Validated configuration saved in the definition library/);
      const join = ui.saved().definitions.find((d) => d.id === "instrument-join");
      assert.equal(join.version, 2);
      assert.deepEqual(join.join.keys, [{ left: "isin", right: "isin" }]);
      assert.equal(join.join.leftInput, D.initialBindings[0].name);
      assert.equal(join.join.rightInput, "Instruments");
      reviseDefinition(ui, "instrument-join");
      assert.equal(ui.get('[data-config-field="input"]').value, join.join.leftInput);
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.d.querySelectorAll('table[aria-label="Join key pairs"] tbody tr').length, 1);
      assert.equal(ui.d.querySelectorAll('table[aria-label="Join projection"] tbody tr').length, join.join.projection.length);
    });

    test("revising the legacy normalization rules starts from the Normalize fields stage's rules", (t) => {
      const ui = workspace(t);
      reviseDefinition(ui, "normalize-rules");
      assert.match(ui.get("h1").textContent, /Configure transformations/);
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.d.querySelectorAll('table[aria-label="Transformation rules"] tbody tr').length, 4);
      const withoutStage = workspace(t, JSON.stringify({ stages: storedStages((stages) => stages.splice(1, 1)) }));
      reviseDefinition(withoutStage, "normalize-rules");
      withoutStage.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(withoutStage.d.querySelectorAll('table[aria-label="Transformation rules"] tbody tr').length, 0);
    });

    test("transformation and validation definitions need at least one rule before preview", (t) => {
      const ui = workspace(t);
      newDefinition(ui, "transform", "Empty transform");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(ui.get(".config-error").textContent, /Add at least one transformation rule/);
      newDefinition(ui, "validation", "Empty validation");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(ui.get(".config-error").textContent, /Add at least one validation rule/);
    });

    test("a validation definition that rejects records cannot be saved, and its preview lists the record diagnostics", (t) => {
      const ui = workspace(t);
      newDefinition(ui, "validation", "US dollars only");
      ui.field('[data-config-field="input"]', "Holdings");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-add-rule"]');
      ui.field('[data-config-list="rules"][data-index="0"][data-key="field"]', "currency");
      ui.field('[data-config-list="rules"][data-index="0"][data-key="operation"]', "allowed");
      ui.field('[data-config-list="rules"][data-index="0"][data-key="value"]', '["USD"]');
      ui.click('[data-action="config-save"]');
      assert.match(ui.get('.config-navigation [aria-current="step"]').textContent, /Preview and errors/);
      assert.match(ui.get(".config-error").textContent, /Record \d+/);
      assert.ok(ui.get(".config-diagnostics"));
      assert.equal(ui.saved().definitions.some((d) => d.name === "US dollars only"), false);
    });

    test("under the skip policy a validation definition reports rejected records, saves, and reopens as validation", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="config-runtime"]');
      ui.field('[data-config-setting="policy"]', "skip");
      ui.field('[data-config-setting="maxRejected"]', "20");
      ui.click('[data-action="config-save"]');
      newDefinition(ui, "validation", "US dollars only");
      ui.field('[data-config-field="input"]', "Holdings");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-add-rule"]');
      ui.field('[data-config-list="rules"][data-index="0"][data-key="field"]', "currency");
      ui.field('[data-config-list="rules"][data-index="0"][data-key="operation"]', "allowed");
      ui.field('[data-config-list="rules"][data-index="0"][data-key="value"]', '["USD"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      const usd = D.holdings.filter((h) => h.currency === "USD").length;
      assert.match(
        ui.get(".config-table-note").textContent,
        new RegExp(usd + " sampled result records .* " + (D.holdings.length - usd) + " rejected"),
      );
      ui.click('[data-action="config-save"]');
      const saved = ui.saved().definitions.find((d) => d.name === "US dollars only");
      assert.equal(saved.ruleKind, "validation");
      reviseDefinition(ui, saved.id);
      assert.match(ui.get("h1").textContent, /Configure validation/);
    });

    test("a schema definition needs a unique name and validates without sample data", (t) => {
      const ui = workspace(t);
      newDefinition(ui, "schema", "");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-add-field"]');
      ui.click('[data-action="config-section"][data-section="preview"]');
      assert.match(ui.get('table[aria-label="Configured preview"] tbody').textContent, /No records/);
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Give this definition a name/);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#definition-name", "holdings INPUT schema");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /A definition already uses that name/);
      assert.equal(ui.saved().definitions.length, D.definitions.length);
    });

    test("a definition revised in another design workspace cannot be overwritten by an older revision", (t) => {
      const ui = workspace(t),
        model = structure(ui),
        first = model.activeWorkspaceId;
      const second = addStructure(ui, "workspaces", "Definition editor", model.activeNamespaceId);
      openStructure(ui, "workspaces", second.id);
      reviseDefinition(ui, "holdings-schema");
      ui.field('[data-config-field="description"]', "Older revision");
      chooseWorkspace(ui, first);
      reviseDefinition(ui, "holdings-schema");
      ui.field('[data-config-field="description"]', "Newer revision");
      ui.click('[data-action="config-save"]');
      chooseWorkspace(ui, second.id);
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /This definition changed in another design workspace/);
      const saved = ui.saved().definitions.find((d) => d.id === "holdings-schema");
      assert.equal(saved.version, 2);
      assert.equal(saved.description, "Newer revision");
    });

    test("a transformation over a failing stage result reports that input's error and adds rules without a field", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Transform"]');
      const added = ui.d.querySelector(".stage-card.active strong").textContent;
      newDefinition(ui, "transform", "Over a failing stage");
      const choice = [...ui.get('[data-config-field="input"]').options].find((o) => o.textContent.includes(added));
      ui.field('[data-config-field="input"]', choice.value);
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-add-rule"]');
      assert.match(ui.get(".config-main > .config-error").textContent, new RegExp(added + ": Add at least one transformation rule"));
      const field = ui.get('[data-config-list="rules"][data-index="0"][data-key="field"]');
      assert.equal(field.value, "");
      assert.match(field.textContent, /Missing:/);
    });

    test("declared-data choices say when the namespace has no data", (t) => {
      const ui = workspace(t);
      const empty = addStructure(ui, "namespaces", "Empty namespace");
      chooseNamespace(ui, empty.id);
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="new-definition"]');
      const options = [...ui.get('[data-config-field="input"]').options].map((o) => o.textContent);
      assert.deepEqual(options, ["Validate definition without sample data", "No declared data"]);
    });

    test("the catalogue view's query configuration binds its parameter default and keeps view names category-qualified and distinct from readers", (t) => {
      const ui = workspace(t);
      const before = ui.saved();
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="exposure-view"]');
      assert.match(ui.get("h1").textContent, /Configure SQL query/);
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="name"]').value, "minimumUnits");
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="value"]').value, "0");
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#definition-name", "PortfolioExposure");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /Use a category and view name such as Views\.MyQuery/);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field("#definition-name", "files.holdings");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get(".config-error").textContent, /That name belongs to a reader or writer/);
      assert.deepEqual(ui.saved().definitions, before.definitions);
      assert.deepEqual(ui.saved().providers, before.providers);
    });
      test("pipeline preview reports an added validation stage without rules", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Validation"]');
      const added = ui.d.querySelector(".stage-card.active strong").textContent;
      ui.click('[data-action="run-pipeline"]');
      await finishPreview(ui);
      assert.match(ui.get(".results-card").textContent, new RegExp(added + ": Add at least one validation rule"));
    });

    test("a stored join without a join type opens as a LEFT join", (t) => {
      const ui = workspace(t, JSON.stringify({ stages: storedStages((stages) => delete stageOf(stages, "join").joinType) }));
      ui.click('[data-action="select-stage"][data-id="join"]');
      assert.equal(ui.get('.inline-config [data-config-setting="joinType"]').value, "LEFT");
    });

    test("the join's match tab reports a left input moved out of scope instead of key pairs", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.ok(ui.get('table[aria-label="Join key pairs"]'));
      ui.click('.inspector [data-action="move-stage-up"]');
      ui.click('[data-action="confirm-move-stage"]');
      assert.match(ui.get(".inline-config .config-error").textContent, /Unknown dataset “NormalizedHoldings”/);
      assert.equal(ui.d.querySelector('table[aria-label="Join key pairs"]'), null);
    });

    test("a new key pair matches the right input's field of the same name when there is one", (t) => {
      const ui = workspace(t);
      newDefinition(ui, "join", "Self match");
      ui.field('[data-config-field="input"]', "Holdings");
      ui.field('[data-config-setting="rightInput"]', "RawHoldings");
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.click('[data-action="config-add-key"]');
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="left"]').value, "portfolio");
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="right"]').value, "portfolio");
    });

    // Reusable definitions as stored by the library, without the legacy fallbacks.
    const reusable = [
      { id: "isin-join", name: "ISIN join", kind: "Join", version: 1, description: "", icon: "join", join: { leftInput: "NormalizedHoldings", rightInput: "Instruments", joinType: "INNER", cardinality: "many-to-one", keys: [{ left: "isin", right: "isin" }], projection: [] } },
      { id: "legacy-rules", name: "Legacy rules", kind: "Transform", version: 1, description: "", icon: "sliders", content: "Trim everything" },
      { id: "instrument-list", name: "Instrument list", kind: "SQL query", version: 1, description: "", icon: "code", content: "SELECT i.isin FROM Instruments AS i" },
      { id: "large-holdings", name: "Large holdings", kind: "SQL query", version: 1, description: "", icon: "code", content: "SELECT h.portfolio FROM NormalizedHoldings AS h WHERE h.units >= ?", parameters: [{ name: "minimumUnits", type: "INT32", required: true }] },
    ];

    test("a join stage loads a stored reusable join with its type and keys", (t) => {
      const ui = workspace(t, JSON.stringify({ definitions: [...clone(D.definitions), ...reusable] }));
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "isin-join");
      assert.equal(ui.get('.inline-config [data-config-setting="joinType"]').value, "INNER");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.d.querySelectorAll('table[aria-label="Join key pairs"] tbody tr').length, 1);
      ui.click('.inline-apply [data-action="config-save"]');
      savePipeline(ui);
      assert.equal(stageOf(ui.saved().stages, "join").joinType, "INNER");
    });

    test("a query stage loads stored reusable queries with no parameters, or with a parameter that has no default", (t) => {
      const ui = workspace(t, JSON.stringify({ definitions: [...clone(D.definitions), ...reusable] }));
      const rows = () => ui.d.querySelectorAll('table[aria-label="Typed parameters"] tbody tr').length;
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "instrument-list");
      ui.click('[data-action="confirm-replacement"]');
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      assert.equal(rows(), 0);
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "large-holdings");
      ui.click('[data-action="confirm-replacement"]');
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      assert.equal(rows(), 1);
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="value"]').value, "");
    });

    test("a writer configured for an output stage without an input starts from the result before the output", (t) => {
      const ui = workspace(t, JSON.stringify({ stages: storedStages((stages) => delete stageOf(stages, "output").input) }));
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="config-provider"][data-id="csv-output"]');
      assert.equal(ui.get('[data-config-field="input"]').value, "ValidatedExposure");
    });

    test("a nullable conversion rule stays checked when the Rules tab is shown again", (t) => {
      const ui = workspace(t);
      const nullable = '[data-config-list="rules"][data-index="2"][data-key="nullable"]';
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get(nullable).checked, false);
      ui.check(nullable, true);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get(nullable).checked, true);
      ui.click('.inline-apply [data-action="config-save"]');
      savePipeline(ui);
      assert.equal(stageOf(ui.saved().stages, "normalize").rules[2].nullable, true);
    });

    test("a join stage loads a reusable join, takes a new left input, adds a key pair and excludes an output field", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "instrument-join");
      ui.field('.inline-config [data-config-field="input"]', "RawHoldings");
      ui.click('[data-action="config-section"][data-section="fields"]');
      const keys = () => ui.d.querySelectorAll('table[aria-label="Join key pairs"] tbody tr').length;
      const before = keys();
      ui.click('[data-action="config-add-key"]');
      assert.equal(keys(), before + 1);
      const last = keys() - 1;
      ui.field('[data-config-list="keys"][data-index="' + last + '"][data-key="left"]', "isin");
      ui.field('[data-config-list="keys"][data-index="' + last + '"][data-key="right"]', "isin");
      const include = '[data-config-list="projection"][data-index="0"][data-key="include"]';
      ui.check(include, false);
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get(include).checked, false);
      ui.click('.inline-apply [data-action="config-save"]');
      assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
      savePipeline(ui);
      const join = stageOf(ui.saved().stages, "join");
      assert.equal(join.leftInput, "RawHoldings");
      assert.equal(join.projection[0].include, false);
      assert.ok(join.keys.some((k) => k.left === "isin" && k.right === "isin"));
    });

    test("a query stage loads the reusable exposure query with its parameter, and clearing the expected schema removes the schema reference", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.click('[data-action="editor-mode"][data-mode="inputs"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "exposure-query");
      ui.click('[data-action="confirm-replacement"]');
      for (const name of ["EnrichedHoldings", "FxRates"])
        assert.ok(ui.get('[data-config-query-input="' + name + '"]').checked, name);
      ui.click('[data-action="editor-mode"][data-mode="parameters"]');
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="name"]').value, "minimumUnits");
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="value"]').value, "0");
      ui.field('.inline-config [data-config-setting="resultSchemaId"]', "holdings-schema");
      ui.field('.inline-config [data-config-setting="resultSchemaId"]', "");
      ui.click('.inline-apply [data-action="config-save"]');
      assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
      savePipeline(ui);
      const query = stageOf(ui.saved().stages, "query");
      assert.equal(query.resultSchemaRef, undefined);
      assert.deepEqual(query.parameters.map((p) => [p.name, p.type]), [["minimumUnits", "INT32"]]);
    });

    test("a new transform stage loads the reusable normalization rules, which are empty when the Normalize stage is gone or a stored definition has none", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="Transform"]');
      ui.field('.inline-config [data-config-setting="reuseDefinitionId"]', "normalize-rules");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.d.querySelectorAll('table[aria-label="Transformation rules"] tbody tr').length, 4);
      const without = workspace(t, JSON.stringify({ stages: storedStages((stages) => stages.splice(1, 1)), definitions: [...clone(D.definitions), ...reusable] }));
      without.click('[data-action="add-stage"]');
      without.click('[data-action="choose-stage-type"][data-kind="Transform"]');
      without.field('.inline-config [data-config-setting="reuseDefinitionId"]', "normalize-rules");
      without.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(without.d.querySelectorAll('table[aria-label="Transformation rules"] tbody tr').length, 0);
      without.click('[data-action="config-section"][data-section="settings"]');
      without.field('.inline-config [data-config-setting="reuseDefinitionId"]', "legacy-rules");
      without.click('[data-action="confirm-replacement"]');
      without.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(without.d.querySelectorAll('table[aria-label="Transformation rules"] tbody tr').length, 0);
    });

    test("the output tab loads the saved legacy exposure mapping", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.field('.inline-config [data-config-setting="mappingId"]', "output-mapping");
      ui.click('[data-action="config-section"][data-section="fields"]');
      const names = () => [...ui.d.querySelectorAll('.inline-config [data-config-column="name"]')].map((input) => input.value);
      assert.deepEqual(names(), exposureColumns);
      ui.click('.inline-apply [data-action="config-save"]');
      savePipeline(ui);
      assert.deepEqual(ui.saved().output.mapping.map((f) => f.name), exposureColumns);
    });

    test("an input event on a configuration select changes nothing until the select's change event", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.field('.inline-config [data-config-setting="format"]', "XML", "input");
      assert.match(ui.get(".inline-apply").textContent, /Changes are applied/);
      assert.equal(ui.d.querySelector('.inline-config [data-config-setting="rootName"]'), null);
      ui.field('.inline-config [data-config-setting="format"]', "XML");
      assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
      assert.ok(ui.get('.inline-config [data-config-setting="rootName"]'));
    });

    test("a prepared output without a destination filename downloads under a format-derived name", async (t) => {
      const downloads = captureDownloads(t);
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="output"]');
      ui.click('.editor-card [data-action="review-output"]');
      ui.click('[data-action="config-section"][data-section="settings"]');
      ui.field('[data-config-setting="name"]', "");
      ui.click('[data-action="config-section"][data-section="preview"]');
      ui.click('[data-action="config-download"]');
      assert.equal(downloads[0].name, "preview-output.csv");
      assert.match(await downloads[0].blob.text(), /portfolio/);
    });

    test("a JDBC connection without a recorded product reports a generic database on the live test", (t) => {
      const connections = [
        ...clone(D.connections),
        { id: "warehouse-db", name: "Warehouse DB", connector: "JDBC", location: "jdbc:sqlite:warehouse.db", credentialRef: "", driver: "", description: "" },
      ];
      const ui = workspace(t, JSON.stringify({ connections }));
      ui.click('[data-action="navigate"][data-view="sources"]');
      ui.click('[data-action="connection-detail"][data-id="warehouse-db"]');
      ui.click('[data-action="config-test-connection"]');
      assert.match(ui.get("[data-connection-test]").textContent, /REACHABLE.*Database connection opened/s);
    });

    test("a join definition in a namespace with one binding leaves the right input for the user to choose", (t) => {
      const ui = workspace(t, JSON.stringify({ bindings: [clone(D.initialBindings[0])], stages: storedStages((stages) => stages.splice(1)) }));
      newDefinition(ui, "join", "Self join");
      assert.equal(ui.get('[data-config-setting="rightInput"]').querySelector("option[selected]"), null);
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.match(ui.get(".config-main .config-error").textContent, /Unknown dataset “”/);
    });

    test("a revised query definition keeps its parameter contract without a preview value", (t) => {
      const ui = workspace(t);
      reviseDefinition(ui, "exposure-query");
      ui.click('[data-action="config-save"]');
      const saved = ui.saved().definitions.find((d) => d.id === "exposure-query");
      assert.equal(saved.version, 4);
      assert.deepEqual(saved.parameters.map((p) => p.name), ["minimumUnits"]);
      reviseDefinition(ui, "exposure-query");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get('[data-config-list="parameters"][data-index="0"][data-key="value"]').value, "");
    });

    test("Configure pipeline validates its name and result names and rewires a join's left input", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="config-pipeline"]');
      ui.field("#new-pipeline-name", "");
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /Give the pipeline a name/);
      ui.field("#new-pipeline-name", "Daily holdings enrichment");
      ui.field('[data-config-pipeline="output"][data-index="1"]', "Normalized holdings");
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /Stage result names must be simple and unique/);
      ui.field('[data-config-pipeline="output"][data-index="1"]', "NormalizedHoldings");
      ui.field('[data-config-pipeline="input"][data-index="2"]', "RawHoldings");
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Pipeline inputs and final result configured/);
      savePipeline(ui);
      const join = stageOf(ui.saved().stages, "join");
      assert.equal(join.input, "RawHoldings");
      assert.equal(join.leftInput, "RawHoldings");
    });

    test("a new pipeline switches between the source-and-output template and a copy of the current pipeline", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="new-pipeline"]');
      const rows = () => ui.d.querySelectorAll('table[aria-label="Pipeline inputs and outputs"] tbody tr').length;
      assert.equal(rows(), D.stages.length);
      ui.field('[data-config-field="startTemplate"]', "empty");
      assert.equal(rows(), 2);
      ui.field('[data-config-field="startTemplate"]', "current");
      assert.equal(rows(), D.stages.length);
      assert.equal(ui.get('[data-config-setting="finalResult"]').value, "ValidatedExposure");
    });

    test("configuring a saved pipeline that is not open uses its stored stages, with sample SQL and default output when the snapshot has none", (t) => {
      const stages = storedStages((stages) => delete stageOf(stages, "output").input);
      const archive = {
        id: "pipeline-archive",
        name: "Archived enrichment",
        kind: "Pipeline",
        version: 1,
        description: "Older snapshot.",
        icon: "workflow",
        content: JSON.stringify({ pipelineId: "pipeline-archive", name: "Archived enrichment", version: 1, stages, bindings: clone(D.initialBindings) }),
      };
      const empty = {
        ...archive,
        id: "pipeline-unbound",
        name: "Unbound enrichment",
        content: JSON.stringify({ pipelineId: "pipeline-unbound", name: "Unbound enrichment", version: 1, stages, bindings: [] }),
      };
      const ui = workspace(t, JSON.stringify({ definitions: [...clone(D.definitions), archive, empty] }));
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="configure-pipeline"][data-id="pipeline-unbound"]');
      ui.click('[data-action="config-preview"]');
      assert.match(ui.get(".config-error").textContent, /Add an input binding before configuring a pipeline/);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="configure-pipeline"][data-id="pipeline-archive"]');
      assert.equal(ui.get("#new-pipeline-name").value, "Archived enrichment");
      assert.equal(ui.get('[data-config-setting="finalResult"]').value, "ValidatedExposure");
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Pipeline inputs and final result configured/);
      savePipeline(ui);
      const saved = ui.saved();
      assert.equal(saved.pipelineId, "pipeline-archive");
      assert.equal(saved.sql, D.sql);
      assert.equal(saved.output.name, "holdings-enriched.csv");
      assert.equal(saved.finalResult, "ValidatedExposure");
    });
    test("discarding a draft of a pipeline opened from a snapshot without bindings restores it without bindings", (t) => {
      const archive = {
        id: "pipeline-archive",
        name: "Archived enrichment",
        kind: "Pipeline",
        version: 1,
        description: "Snapshot saved before bindings were recorded.",
        icon: "workflow",
        content: JSON.stringify({ pipelineId: "pipeline-archive", name: "Archived enrichment", version: 1, sql: D.sql, stages: clone(D.stages) }),
      };
      const bindings = () => {
        ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
        return ui.d.querySelectorAll('[data-action="source-toggle"]').length;
      };
      const ui = workspace(t, JSON.stringify({ definitions: [...clone(D.definitions), archive] }));
      assert.equal(bindings(), D.initialBindings.length);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="open-pipeline"][data-id="pipeline-archive"]');
      assert.equal(bindings(), 0);
      // Binding a reader makes the draft dirty and enables New pipeline.
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="provider-detail"][data-id="instruments-reader"]');
      ui.click('[data-action="bind-provider"]');
      ui.click('[data-action="confirm-binding"]');
      assert.equal(bindings(), 1);
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="new-pipeline"]');
      ui.click('.modal [data-action="discard-pipeline-draft"]');
      assert.match(ui.get("h1").textContent, /Configure pipeline/);
      ui.field('[data-config-field="startTemplate"]', "empty");
      assert.match(ui.get(".config-error").textContent, /Add an input binding before configuring a pipeline/);
      ui.click('[data-action="config-back"]');
      assert.match(ui.get("h1").textContent, /Archived enrichment/);
      assert.equal(bindings(), 0);
    });
  }
  {
    // ---- Coverage: fixes
    // Regression tests for the fixes in the coverage effort, and tests that
    // reach the remaining guards through stored data or real UI paths.
    const toastText = (ui) => ui.d.querySelector("#toast-root .toast")?.textContent || "";
    const clearToast = () => (document.getElementById("toast-root").innerHTML = "");
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const configError = (ui) => ui.d.querySelector(".config-error")?.textContent || "";
    const orphan = {
      id: "orphan",
      name: "Orphan",
      alias: "o",
      providerId: "deleted-provider",
      providerVersion: 1,
      parameters: {},
    };
    const withOrphan = (extra = {}) =>
      JSON.stringify({ name: "Orphan bindings", bindings: [...clone(D.initialBindings), orphan], ...extra });
    // The design being edited (saved data holds the last saved version).
    const draft = (ui) => {
      const model = ui.saved().structure;
      return model.sessions[model.activeWorkspaceId].contexts[model.activeNamespaceId].draft;
    };
    const savedStage = (ui, id) => draft(ui).stages.find((s) => s.id === id);
    const pipelineData = (ui) => ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
    // A pipeline with only a Source and an Output stage: no SQL query stage.
    function sourceAndOutputPipeline(ui) {
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="new-pipeline"]');
      ui.field('[data-config-field="startTemplate"]', "empty");
      ui.field("#new-pipeline-name", "Pass through");
      ui.click('[data-action="config-save"]');
      assert.match(ui.get("h1").textContent, /Pass through/);
      assert.deepEqual(draft(ui).stages.map((s) => s.kind), ["Source", "Output"]);
    }
    // Waits for each FileReader.readAsText started from now on.
    function trackReads(t) {
      const proto = window.FileReader.prototype,
        original = proto.readAsText,
        readers = [];
      proto.readAsText = function (...args) {
        readers.push(this);
        return original.apply(this, args);
      };
      t.after(() => {
        proto.readAsText = original;
      });
      return {
        readers,
        async all() {
          for (const reader of readers)
            if (reader.readyState !== 2)
              await new Promise((resolve) => reader.addEventListener("loadend", resolve, { once: true }));
          await wait(0);
        },
      };
    }
    function chooseFile(ui, selector, content, name) {
      const input = ui.get(selector),
        transfer = new DataTransfer();
      transfer.items.add(new File([content], name));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
    function openCsv(ui) {
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="register-provider"]');
    }
    function saveCsvProvider(ui, name, fileName, text, types = {}) {
      openCsv(ui);
      ui.field("#csv-provider-name", name);
      ui.field("#csv-file-name", fileName);
      ui.field("#csv-source-text", text, "input");
      ui.click('[data-action="csv-read"]');
      ui.click('[data-action="csv-map"]');
      for (const [index, type] of Object.entries(types))
        ui.field('[data-csv-map="type"][data-index="' + index + '"]', type);
      ui.click('[data-action="csv-preview"]');
      ui.click('[data-action="csv-save"]');
      const provider = ui.saved().providers.find((p) => p.name === name);
      assert.ok(provider, "the CSV provider was saved");
      return provider;
    }
    function bindProvider(ui, providerId, name) {
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="provider-detail"][data-id="' + providerId + '"]');
      ui.click('[role="dialog"] [data-action="bind-provider"]');
      ui.field("#binding-name", name);
      ui.field("#binding-alias", name.toLowerCase());
      ui.click('[data-action="confirm-binding"]');
      return draft(ui).bindings.find((b) => b.name === name).id;
    }
    function runtimeSettings(ui, settings) {
      ui.click('[data-action="navigate"][data-view="workspace"]');
      ui.click('[data-action="config-runtime"]');
      for (const [key, value] of Object.entries(settings))
        ui.field('[data-config-setting="' + key + '"]', value);
      ui.click('[data-action="config-save"]');
    }

    // ---- Regressions for fixes made earlier without a test.

    test("a stored binding whose provider was deleted starts the app, shows an unavailable provider and fails its preview with a clear message", async (t) => {
      const ui = workspace(t, withOrphan());
      assert.match(ui.get("h1").textContent, /Orphan bindings/);
      pipelineData(ui);
      const entry = ui.get('[data-action="source-toggle"][data-id="orphan"]').closest(".tree-source");
      assert.match(entry.textContent, /Unavailable provider deleted-provider · pinned v1/);
      ui.click('[data-action="select-stage"][data-id="load"]');
      ui.field("#source-binding-select", "orphan");
      ui.click('[data-action="preview-stage"]');
      await finishPreview(ui);
      assert.match(ui.get(".results-card").textContent, /This provider reference is unavailable in the selected namespace\./);
      assert.equal(ui.saved().runs[0].status, "Failed");
    });

    test("a stored draft without stages lists its pipeline by the rebuilt sample design, shows that design in the library, and Open loads it", (t) => {
      const shell = { id: "pipeline-shell", name: "Empty shell", kind: "Pipeline", version: 1, description: "", icon: "workflow" };
      const ui = workspace(t, JSON.stringify({ pipelineId: "daily-holdings", stages: [], definitions: [...clone(D.definitions), shell] }));
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      assert.match(ui.get('[data-pipeline-id="daily-holdings"] .pipeline-flow-cell').textContent, /→ 6 stages →/);
      // FIXES A12: the definition shows its own design, not the open one.
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="daily-holdings"]');
      const design = JSON.parse(ui.get('[role="dialog"] .definition-detail-code').textContent);
      assert.deepEqual(design.stages.map((s) => s.name), D.stages.map((s) => s.name));
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="definition"][data-id="pipeline-shell"]');
      assert.equal(ui.d.querySelector('[role="dialog"] .definition-detail-code'), null);
      assert.match(ui.get('[role="dialog"]').textContent, /No stored design: This pipeline has no saved configuration to reopen\./);
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="navigate"][data-view="pipelines"]');
      ui.click('[data-action="open-pipeline"][data-id="daily-holdings"]');
      assert.match(ui.get("h1").textContent, /Daily holdings enrichment/);
      assert.equal(ui.d.querySelectorAll('[data-action="select-stage"]').length, 6);
      // FIXES A5: a pipeline just opened has not been previewed.
      assert.match(ui.get("#result-content").textContent, /No preview yet/);
      assert.doesNotMatch(ui.get(".results-card").textContent, /Resolve the query issue|Preview needs attention/);
      assert.match(ui.get(".results-summary").textContent, /Not previewed yet/);
      assert.equal(ui.d.querySelector('#result-content [data-action="reset-query"]'), null);
      // Open, and with an unsaved stage name, the definition shows the open design.
      ui.click('[data-action="select-stage"][data-id="normalize"]');
      ui.field('[name="stage-name"]', "Tidy fields");
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="daily-holdings"]');
      assert.match(ui.get('[role="dialog"] .definition-detail-code').textContent, /Tidy fields/);
    });

    test("while signed out, Ctrl+K, Ctrl+S and Ctrl+Enter do nothing and raise no error", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="sign-out"]');
      clearToast();
      for (const init of [{ key: "k", ctrlKey: true }, { key: "s", ctrlKey: true }, { key: "Enter", ctrlKey: true }]) {
        const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
        ui.d.body.dispatchEvent(event);
        assert.equal(event.defaultPrevented, false, init.key + " is left to the browser");
      }
      assert.equal(ui.d.querySelector(".modal"), null);
      assert.equal(toastText(ui), "");
      assert.match(ui.get("h1").textContent, /Sign in to Unify/);
      assert.equal(ui.saved().runs.length, D.seedRuns.length, "no preview ran");
    });

    test("the SQL highlighter marks a quoted '--x' as a string and a following -- note as a comment", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="query"]');
      ui.field("#sql-editor", "SELECT '--x' AS a -- note\nFROM Holdings", "input");
      const pre = ui.get("#code-highlight");
      assert.deepEqual([...pre.querySelectorAll(".sql-string")].map((s) => s.textContent), ["'--x'"]);
      assert.deepEqual([...pre.querySelectorAll(".sql-comment")].map((s) => s.textContent), ["-- note"]);
    });

    // ---- A. Bugs

    test("Restore sample query restores the SQL query stage when another stage is selected, and is unavailable without one", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="guide"]');
      ui.click('[data-action="invalid-example"]');
      await finishPreview(ui);
      ui.click('[data-action="select-stage"][data-id="validate"]');
      ui.click('[data-action="result-tab"][data-tab="results"]');
      ui.click('#result-content [data-action="reset-query"]');
      ui.click('[data-action="confirm-replacement"]');
      assert.match(toastText(ui), /Sample SQL restored/);
      assert.equal(ui.get(".stage-card.active").dataset.id, "query", "the SQL query stage is selected");
      assert.equal(ui.get("#sql-editor").value, D.sql);
      assert.equal(draft(ui).sql, D.sql);
      assert.equal(savedStage(ui, "validate").sql, undefined, "the Validation stage gets no SQL");
      // Without a SQL query stage nothing changes.
      const app = workspace(t, withOrphan());
      sourceAndOutputPipeline(app);
      app.field("#source-binding-select", "orphan");
      assert.equal(app.d.querySelector('[data-action="validate-query"]'), null);
      const before = JSON.stringify(draft(app));
      app.click('[data-action="preview-stage"]');
      await finishPreview(app);
      app.click('[data-action="result-tab"][data-tab="results"]');
      assert.match(app.get("#result-content").textContent, /Preview needs attention/);
      assert.equal(app.d.querySelector('[data-action="reset-query"]'), null);
      assert.equal(JSON.stringify(draft(app)), before);
    });

    test("a preview records who started it, even when its user signs out before it finishes", async (t) => {
      const ui = workspace(t);
      ui.click('[data-action="sign-out"]');
      ui.field("#sign-in-name", "Alice Smith");
      ui.field("#sign-in-role", "Editor");
      ui.click('[data-action="sign-in"]');
      const runs = ui.saved().runs.length;
      ui.click('[data-action="run-pipeline"]');
      ui.click('[data-action="sign-out"]');
      const deadline = Date.now() + 5000;
      while (ui.saved().runs.length === runs && Date.now() < deadline) await wait(25);
      assert.equal(ui.saved().runs[0].status, "Completed");
      assert.equal(ui.saved().runs[0].principal, "alice.smith");
      // Cancelling records the starter too.
      ui.field("#sign-in-name", "Bob Jones");
      ui.click('[data-action="sign-in"]');
      ui.click('[data-action="run-pipeline"]');
      ui.click('[data-action="cancel-run"]');
      assert.equal(ui.saved().runs[0].status, "Cancelled");
      assert.equal(ui.saved().runs[0].principal, "bob.jones");
    });

    test("without a SQL query stage, Open in workbench, inserting a field and Query binding warn and change nothing", (t) => {
      const ui = workspace(t);
      sourceAndOutputPipeline(ui);
      const before = JSON.stringify(draft(ui));
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="exposure-query"]');
      ui.click('[role="dialog"] [data-action="use-query"]');
      assert.match(toastText(ui), /Open a SQL pipeline before opening this query in the workbench\./);
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="navigate"][data-view="workspace"]');
      pipelineData(ui);
      if (!ui.d.querySelector('[data-action="insert-field"][data-source="holdings"]'))
        ui.click('[data-action="source-toggle"][data-id="holdings"]');
      ui.click('[data-action="insert-field"][data-source="holdings"][data-field="units"]');
      assert.match(toastText(ui), /Open a SQL pipeline before inserting a field\./);
      ui.click('[data-action="use-source"][data-id="holdings"]');
      assert.match(toastText(ui), /Open a SQL pipeline before querying a binding\./);
      assert.equal(JSON.stringify(draft(ui)), before, "the design is unchanged");
    });

    test("query actions write to the selected SQL query stage, Tab indents that stage, and an earlier result is offered only to a SQL query stage", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="validate"]');
      ui.click('[data-action="add-stage"]');
      ui.click('[data-action="choose-stage-type"][data-kind="SQL query"]');
      const added = draft(ui).stages.find((s) => s.id.startsWith("stage-")).id;
      // Tab indents the selected stage's SQL, not the sample query.
      const editor = ui.get("#sql-editor");
      editor.focus();
      editor.setSelectionRange(0, 0);
      key(ui, { key: "Tab" }, editor);
      assert.equal(savedStage(ui, added).sql.slice(0, 2), "  ");
      assert.equal(draft(ui).sql, D.sql, "the sample query is unchanged");
      // Inserting a field goes to the selected SQL stage.
      pipelineData(ui);
      if (!ui.d.querySelector('[data-action="insert-field"][data-source="holdings"]'))
        ui.click('[data-action="source-toggle"][data-id="holdings"]');
      ui.click('[data-action="insert-field"][data-source="holdings"][data-field="units"]');
      assert.match(savedStage(ui, added).sql, /, h\.units\nFROM/);
      assert.equal(draft(ui).sql, D.sql);
      // Earlier results: only a SQL query stage can insert a query on one.
      ui.click('[data-action="select-stage"][data-id="validate"]');
      pipelineData(ui);
      ui.click('[data-action="inspect-stage-result"][data-id="join"]');
      assert.equal(ui.d.querySelector('[role="dialog"] [data-action="query-stage-result"]'), null);
      ui.click('[data-action="close-modal"]');
      ui.click('[data-action="select-stage"][data-id="' + added + '"]');
      pipelineData(ui);
      ui.click('[data-action="inspect-stage-result"][data-id="join"]');
      ui.click('[role="dialog"] [data-action="query-stage-result"]');
      ui.click('[data-action="confirm-replacement"]');
      assert.equal(savedStage(ui, added).sql, "SELECT *\nFROM EnrichedHoldings;");
      assert.deepEqual(savedStage(ui, added).inputs, ["EnrichedHoldings"]);
      assert.equal(savedStage(ui, "validate").sql, undefined);
      assert.equal(draft(ui).sql, D.sql);
    });

    test("dragging the data browser past its left edge stops at the minimum width and saves it", (t) => {
      const ui = workspace(t);
      const handle = ui.get(".browser-resizer");
      handle.setPointerCapture = () => {};
      const left = ui.get(".explorer").getBoundingClientRect().left;
      handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerId: 1, clientX: left + 226 }));
      handle.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: left - 50 }));
      assert.equal(ui.get(".workbench").style.getPropertyValue("--browser-width"), "200px");
      handle.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: left - 50 }));
      assert.equal(handle.getAttribute("aria-valuenow"), "200");
      const reload = workspace(t, ui.stored());
      assert.equal(reload.get(".workbench").style.getPropertyValue("--browser-width"), "200px", "the minimum width is saved");
    });

    test("an input that cannot be read is reported above the fields when the Fields step first opens", (t) => {
      const ui = workspace(t, withOrphan());
      ui.click('[data-action="navigate"][data-view="catalog"]');
      ui.click('[data-action="definition"][data-id="output-mapping"]');
      ui.click('[role="dialog"] [data-action="revise-definition"]');
      ui.field('[data-config-field="input"]', "Orphan");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.match(configError(ui), /This provider reference is unavailable in the selected namespace\./);
      assert.ok(ui.get('table[aria-label="Field mappings"]'), "the fields are still shown");
    });

    test("Configure pipeline lets a renamed result be saved: later inputs, queries and the final result follow it", (t) => {
      const ui = workspace(t, JSON.stringify({ sql: D.branchSQL }));
      ui.click('[data-action="config-pipeline"]');
      const output = (i) => '[data-config-pipeline="output"][data-index="' + i + '"]';
      // Typing alone changes nothing; the name is applied when committed.
      ui.field(output(1), "Clean", "input");
      assert.equal(ui.get('[data-config-pipeline="input"][data-index="2"]').value, "NormalizedHoldings");
      ui.field(output(1), "CleanHoldings");
      assert.equal(ui.get('[data-config-pipeline="input"][data-index="2"]').value, "CleanHoldings", "the join's input follows");
      ui.field(output(4), "CheckedExposure");
      assert.equal(ui.get('[data-config-setting="finalResult"]').value, "CheckedExposure", "the final result follows");
      ui.click('[data-action="config-save"]');
      assert.match(toastText(ui), /Pipeline inputs and final result configured/);
      const dialog = ui.get('[role="dialog"]');
      assert.match(dialog.textContent, /Queries updated for the rename/);
      assert.match(dialog.textContent, /Dataset references in later queries were updated/);
      assert.match(dialog.textContent, /Calculate exposure · NormalizedHoldings → CleanHoldings/);
      assert.match(dialog.querySelector("pre").textContent, /FROM CleanHoldings AS h/);
      ui.click('[data-action="close-modal"]');
      savePipeline(ui);
      const saved = ui.saved();
      assert.equal(savedStage(ui, "normalize").output, "CleanHoldings");
      assert.equal(savedStage(ui, "join").input, "CleanHoldings");
      assert.match(saved.sql, /FROM CleanHoldings AS h/);
      assert.equal(saved.finalResult, "CheckedExposure");
      assert.equal(savedStage(ui, "output").input, "CheckedExposure");
    });

    test("preview, add a stage and replace with undo are separate input actions", (t) => {
      const ui = workspace(t);
      const inspect = () => {
        ui.click('[data-action="explorer-tab"][data-tab="pipeline"]');
        ui.click('[data-action="source-detail"][data-id="holdings"]');
      };
      const original = clone(savedStage(ui, "query"));
      inspect();
      ui.click('[role="dialog"] [data-action="preview-binding"]');
      assert.ok(ui.get('table[aria-label="Input sample"]'));
      ui.click('[data-action="close-modal"]');
      inspect();
      ui.click('[role="dialog"] [data-action="use-source"]');
      ui.click('[data-action="close-modal"]');
      assert.deepEqual(savedStage(ui, "query"), original);
      inspect();
      ui.click('[role="dialog"] [data-action="use-source"]');
      ui.click('[data-action="confirm-replacement"]');
      assert.notEqual(savedStage(ui, "query").sql, original.sql);
      ui.click('[data-action="undo-edit"]');
      assert.deepEqual(savedStage(ui, "query"), original);
      inspect();
      ui.click('[role="dialog"] [data-action="add-binding-query"]');
      assert.equal(draft(ui).stages.length, 7);
      assert.deepEqual(savedStage(ui, "query"), original);
    });

    test("the stage picker navigates 25 long names and reveals the selected card", (t) => {
      const ui = workspace(t);
      for (let n = 7; n <= 25; n++) {
        ui.click('[data-action="add-stage"]');
        ui.click('[data-action="choose-stage-type"][data-kind="Transform"]');
        ui.field("#panel-stage-name", "Standardise account identifiers and exchange codes " + n);
      }
      const picker = ui.get("#stage-picker");
      assert.equal(picker.options.length, 25);
      ui.field("#stage-picker", picker.options[21].value);
      const card = ui.get(".stage-card.active");
      assert.equal(card.dataset.id, picker.options[21].value);
      assert.ok(card.getBoundingClientRect().right <= card.parentElement.getBoundingClientRect().right + 1);
    });

    test("a stage tab whose Apply fails its check keeps the edits unapplied and stops preview and stage changes", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="validate"]');
      ui.click('[data-action="config-section"][data-section="fields"]');
      ui.field('[data-config-list="rules"][data-index="3"][data-key="operation"]', "min");
      ui.field('[data-config-list="rules"][data-index="3"][data-key="value"]', "1000000");
      assert.match(ui.get('.field-sample.invalid[data-sample-row="3"]').textContent, /units.*below 1000000/);
      const rules = clone(savedStage(ui, "validate").rules);
      ui.click('.inline-apply [data-action="config-save"]');
      assert.match(toastText(ui), /Fix the stage configuration first: Record 1, units/);
      assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/);
      assert.equal(ui.get('[data-config-list="rules"][data-index="3"][data-key="operation"]').value, "min", "the edit is kept");
      assert.match(ui.get(".inline-config .config-error").textContent, /Record 1, units/);
      ui.click('[data-action="fix-edits"]');
      assert.equal(ui.d.activeElement, ui.get('[data-config-list="rules"][data-index="3"][data-key="value"]'));
      assert.deepEqual(savedStage(ui, "validate").rules, rules, "the stage is unchanged");
      clearToast();
      key(ui, { key: "Enter", ctrlKey: true });
      assert.match(toastText(ui), /Fix the stage configuration first/);
      assert.equal(ui.d.querySelector(".progress-strip"), null, "no preview");
      ui.click('[data-action="select-stage"][data-id="query"]');
      assert.match(ui.get(".inline-apply").textContent, /Unapplied changes/, "the stage stays selected");
      assert.ok(ui.get('[data-config-list="rules"][data-index="3"][data-key="value"]'));
      ui.click('[data-action="park-edits"]');
      const reload = workspace(t, ui.stored());
      reload.click('[data-action="resume-edits"]');
      assert.equal(reload.get('[data-config-list="rules"][data-index="3"][data-key="value"]').value, "1000000");
      assert.deepEqual(savedStage(reload, "validate").rules, rules);
      reload.click('[data-action="config-revert"]');
      assert.equal(reload.d.querySelector('[data-action="resume-edits"]'), null);
    });

    test("loading the legacy Instrument enrichment join on a join stage keeps its ISIN key", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="select-stage"][data-id="join"]');
      ui.field('[data-config-setting="reuseDefinitionId"]', "instrument-join");
      ui.click('[data-action="config-section"][data-section="fields"]');
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="left"]').value, "isin");
      assert.equal(ui.get('[data-config-list="keys"][data-index="0"][data-key="right"]').value, "isin");
      ui.click('.inline-apply [data-action="config-save"]');
      assert.deepEqual(savedStage(ui, "join").keys, [{ left: "isin", right: "isin" }]);
    });

    test("CSV records skipped under the rejection policy are reported in the pipeline result's Issues and summary", async (t) => {
      const ui = workspace(t);
      const provider = saveCsvProvider(ui, "Files.Positions", "positions.csv", "Code,Quantity\nA,3\nB,5\nC,7", { 1: "INT32" });
      const id = bindProvider(ui, provider.id, "Positions");
      const reload = (text) => {
        ui.click('[data-action="navigate"][data-view="workspace"]');
        inspectBinding(ui, { id });
        ui.click('[role="dialog"] [data-action="reload-provider-sample"]');
        ui.field("#config-source-text", text, "input");
        ui.click('[data-action="config-save"]');
        assert.equal(ui.d.querySelector(".config-error"), null);
      };
      const preview = async () => {
        inspectBinding(ui, { id });
        ui.click('[role="dialog"] [data-action="use-source"]');
        ui.click('[data-action="confirm-replacement"]');
        ui.click('[data-action="preview-stage"]');
        await finishPreview(ui);
      };
      runtimeSettings(ui, { policy: "skip", maxRejected: "5" });
      reload("Code,Quantity\nA,3\nB,many\nC,7");
      await preview();
      assert.equal(ui.rows(), 2);
      assert.match(ui.get(".results-card").textContent, /Positions: 1 invalid source record was skipped under the rejection policy; see Issues\./);
      assert.equal(ui.get('[data-action="result-tab"][data-tab="issues"] .tab-count').textContent, "1");
      ui.click('[data-action="result-tab"][data-tab="issues"]');
      const issue = ui.get("#result-content .issue-row");
      assert.match(issue.textContent, /Positions/);
      assert.match(issue.textContent, /Source record 3, Quantity/);
      assert.match(issue.textContent, /Record skipped/);
      reload("Code,Quantity\nA,3\nB,many\nC,lots");
      await preview();
      assert.match(ui.get(".results-card").textContent, /Positions: 2 invalid source records were skipped/);
    });

    test("a dependency pinned to a provider version that no longer exists says so and offers the current version", (t) => {
      const pinned = { ...clone(D.initialBindings.find((b) => b.id === "instruments")), id: "pinned-old", name: "OldInstruments", alias: "oi", providerVersion: 9 };
      const ui = workspace(t, withOrphan({ bindings: [...clone(D.initialBindings), orphan, pinned] }));
      inspectBinding(ui, { id: "pinned-old" });
      ui.click('[role="dialog"] [data-action="provider-detail"]');
      assert.match(ui.get("#modal-title").textContent, /This version is no longer available/);
      assert.match(ui.get('[role="dialog"]').textContent, /Reference\.Instruments v9 is not in this namespace's catalogue\./);
      ui.click('[role="dialog"] [data-action="provider-detail"][data-id="instruments-reader"]');
      assert.match(ui.get("#modal-title").textContent, /Reference\.Instruments/);
      ui.click('[data-action="close-modal"]');
      inspectBinding(ui, { id: "orphan" });
      ui.click('[role="dialog"] [data-action="provider-detail"]');
      assert.match(ui.get("#modal-title").textContent, /This version is no longer available/);
      assert.match(ui.get('[role="dialog"]').textContent, /The provider is not in this namespace's catalogue\./);
      assert.equal(ui.d.querySelector('[role="dialog"] [data-action="provider-detail"]'), null);
    });

    test("the versions dialog lists every version newest first", (t) => {
      const ui = workspace(t);
      savePipeline(ui);
      ui.click('[data-action="versions"]');
      const versions = [...ui.d.querySelectorAll('[role="dialog"] .version-row strong')].map((s) => Number(s.textContent.replace("Version ", "")));
      assert.deepEqual(versions, [4, 3, 2, 1]);
    });

    test("a stored structure the app refuses leaves the data untouched and starts from the sample only when confirmed", (t) => {
      current?.stop();
      const base = workspace(t).saved();
      current?.stop();
      const broken = clone(base);
      broken.structure.workspaces = [];
      const store = memoryStorage(),
        text = JSON.stringify(broken);
      store.setItem(STORAGE, text);
      t.after(() => {
        window.UnifyApp.page?.stop();
        window.UnifyApp.page = null;
        document.getElementById("app").innerHTML = "";
      });
      assert.throws(() => window.UnifyApp.start({ storage: store }), /The saved organisation structure is incomplete\./, "start() still throws");
      assert.equal(window.UnifyApp.boot({ storage: store }), null);
      const app = document.getElementById("app");
      assert.match(app.textContent, /Unify could not start/);
      assert.match(app.textContent, /The saved organisation structure is incomplete\./);
      assert.match(app.textContent, /has not been changed/);
      app.querySelector("h1").click();
      assert.ok(app.querySelector('[data-startup="reset"]'), "a click elsewhere changes nothing");
      app.querySelector('[data-startup="reset"]').click();
      assert.match(app.textContent, /Replace the stored data with the sample design\?/);
      app.querySelector('[data-startup="cancel"]').click();
      assert.equal(app.querySelector('[data-startup="confirm"]'), null);
      assert.equal(store.getItem(STORAGE), text, "nothing is replaced without confirmation");
      app.querySelector('[data-startup="reset"]').click();
      app.querySelector('[data-startup="confirm"]').click();
      assert.ok(window.UnifyApp.page, "the app started");
      assert.match(app.querySelector("h1").textContent, /Daily holdings enrichment/);
      assert.equal(JSON.parse(store.getItem(STORAGE)).structure.workspaces.length, 1, "the sample design replaced the stored data");
    });

    // ---- C. Guards reached through stored data and real UI paths.

    test("a sample file that finishes reading after the app stopped is ignored", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t);
      newReader(ui, "JSON", "Files.Late");
      chooseFile(ui, "#config-sample-file", '[{"code":"A"}]', "late.json");
      const next = workspace(t);
      await reads.all();
      assert.match(next.get("h1").textContent, /Daily holdings enrichment/, "the running app's page is untouched");
      assert.equal(next.d.querySelector("#config-source-text"), null);
    });

    test("a CSV file read that is overtaken by a newer selection is discarded, and a failed read is reported", async (t) => {
      const ui = workspace(t),
        reads = trackReads(t);
      openCsv(ui);
      chooseFile(ui, "#csv-file", "Code\nOLD", "old.csv");
      chooseFile(ui, "#csv-file", "Code\nNEW", "new.csv");
      await reads.all();
      assert.equal(ui.get("#csv-source-text").value, "Code\nNEW");
      assert.equal(ui.get("#csv-file-name").value, "new.csv");
      // Reads that fail: the overtaken one is ignored, the latest reported.
      const proto = window.FileReader.prototype,
        tracked = proto.readAsText;
      proto.readAsText = function () {
        reads.readers.push(this);
        setTimeout(() => {
          this.onerror?.(new ProgressEvent("error"));
          this.dispatchEvent(new ProgressEvent("loadend"));
        });
      };
      try {
        chooseFile(ui, "#csv-file", "Code\nA", "a.csv");
        chooseFile(ui, "#csv-file", "Code\nB", "b.csv");
        await reads.all();
      } finally {
        proto.readAsText = tracked;
      }
      assert.match(ui.get(".csv-error").textContent, /The selected file could not be read\./);
      assert.equal(ui.get("#csv-source-text").value, "Code\nNEW", "the last text read is kept");
    });

    test("Configure on a CSV reader in the catalogue list opens the CSV mapping workspace", (t) => {
      const ui = workspace(t);
      ui.click('[data-action="navigate"][data-view="providers"]');
      ui.click('[data-action="catalogue-mode"][data-mode="list"]');
      ui.click('#provider-directory [data-action="config-provider"][data-id="csv-reader"]');
      assert.match(ui.get("h1").textContent, /Configure CSV provider/);
      assert.equal(ui.get("#csv-provider-name").value, "Files.CsvCopy");
    });

    test("a query configuration restored without its result schema reference resolves the chosen schema, or reports it missing", (t) => {
      const base = workspace(t).saved(),
        model = base.structure;
      const draftEditor = (resultSchemaId) => ({
        kind: "query",
        section: "settings",
        name: "Legacy positions",
        description: "",
        input: "",
        settings: {
          sql: "SELECT h.portfolio, h.isin, h.currency, h.units, h.price FROM NormalizedHoldings AS h",
          inputs: ["NormalizedHoldings"],
          resultSchemaId,
        },
        fields: [],
        rules: [],
        keys: [],
        projection: [],
        parameters: [],
        error: "",
        message: "",
        dirty: false,
        view: false,
        ownerScope: { organisationId: model.activeOrganisationId, namespaceId: model.activeNamespaceId },
      });
      const restored = (resultSchemaId) => {
        const copy = clone(base),
          context = copy.structure.sessions[model.activeWorkspaceId].contexts[model.activeNamespaceId];
        context.editorDraft = draftEditor(resultSchemaId);
        context.view = "configuration";
        return workspace(t, JSON.stringify(copy));
      };
      const ui = restored("holdings-schema");
      assert.match(ui.get("h1").textContent, /Configure SQL query/);
      ui.click('[data-action="config-save"]');
      assert.equal(configError(ui), "");
      const saved = ui.saved().definitions.find((d) => d.name === "Legacy positions");
      assert.deepEqual(saved.resultSchemaRef, { id: "holdings-schema", version: 1 });
      const missing = restored("deleted-schema");
      missing.click('[data-action="config-save"]');
      assert.match(configError(missing), /The expected result schema is unavailable\./);
      assert.equal(missing.saved().definitions.some((d) => d.name === "Legacy positions"), false);
    });

    test("a stored HTTP reader whose sample is its built-in example compares bindings with its own query values", async (t) => {
      const ui = workspace(t);
      newReader(ui, "HTTP JSON", "Reference.DailyRates");
      ui.field("#config-source-text", D.configurationSamples["HTTP JSON"].text, "input");
      ui.click('[data-action="config-add-pair"][data-list="queryParams"]');
      ui.field('[data-config-pair="queryParams"][data-key="name"]', "date");
      ui.field('[data-config-pair="queryParams"][data-key="value"]', "2026-11-23");
      ui.click('[data-action="config-analyze"]');
      ui.click('[data-action="config-save"]');
      const stored = ui.saved(),
        model = stored.structure;
      const provider = model.namespaceData[model.activeNamespaceId].providers.find(
        (p) => p.name === "Reference.DailyRates",
      );
      // Stored by an earlier version: the sample is the built-in example,
      // which records no query values.
      provider.sourceConfiguration.sampleKey = "HTTP JSON";
      const reload = workspace(t, JSON.stringify(stored));
      const bind = (name, date) => {
        reload.click('[data-action="navigate"][data-view="providers"]');
        reload.click('[data-action="provider-detail"][data-id="' + provider.id + '"]');
        reload.click('[role="dialog"] [data-action="bind-provider"]');
        reload.field("#binding-name", name);
        reload.field("#binding-alias", name.toLowerCase());
        reload.field("#binding-param-0", date);
        reload.click('[data-action="confirm-binding"]');
        return draft(reload).bindings.find((b) => b.name === name).id;
      };
      const preview = async (id) => {
        inspectBinding(reload, { id });
        reload.click('[role="dialog"] [data-action="use-source"]');
        reload.click('[data-action="confirm-replacement"]');
        reload.click('[data-action="preview-stage"]');
        await finishPreview(reload);
        return reload.get(".results-card").textContent;
      };
      const same = bind("SameDay", "2026-11-23");
      await preview(same);
      assert.ok(reload.rows() > 0, "the example serves the reader's own query values");
      const other = bind("OtherDay", "2026-11-24");
      assert.match(await preview(other), /The supplied HTTP response belongs to different query parameters\./);
    });
  }
  {
    // ---- Coverage: libraries and demo
    test("closing the demo panel during a run leaves it open until the run finishes", { timeout: 30000 }, async (t) => {
      t.after(() => window.UnifyDemo.close());
      let attempted = false;
      const results = await window.UnifyDemo.run({
        speed: 0.03,
        ids: ["close-probe"],
        scenarios: [
          {
            id: "close-probe",
            title: "Close probe",
            run: async ({ check }) => {
              window.UnifyDemo.close();
              document.querySelector(".demo-panel [data-demo='close']").click();
              attempted = true;
              check("the panel is still open", () => !!document.querySelector(".demo-panel"));
            },
          },
        ],
      });
      assert.equal(attempted, true);
      assert.deepEqual(results[0].checks.map((c) => c.pass), [true]);
      assert.equal(results[0].error, "");
      window.UnifyDemo.close();
      assert.equal(document.querySelector(".demo-panel"), null, "it closes once the run is over");
    });
    // Demo helpers and download capture driven directly by test scenarios.
    const panel = () => document.querySelector(".demo-panel");

    test("clicking the demo panel away from its buttons changes nothing", (t) => {
      t.after(() => window.UnifyDemo.close());
      const opened = window.UnifyDemo.open();
      const ticked = () => opened.querySelectorAll(".demo-list input:checked").length;
      const before = [opened.outerHTML, ticked()];
      opened.querySelector("#demo-caption").click();
      assert.equal(panel(), opened, "the panel stays open");
      assert.deepEqual([opened.outerHTML, ticked()], before);
    });

    test("demo helpers time out, stop while waiting, and name controls and choices that have no label", { timeout: 30000 }, async (t) => {
      const probe = document.createElement("div");
      probe.innerHTML =
        "<button type='button' id='demo-probe-button'></button>" +
        "<select id='demo-probe-select'><option value='a'>Alpha</option></select>" +
        "<input id='demo-probe-input'>";
      document.body.appendChild(probe);
      t.after(() => {
        probe.remove();
        window.UnifyDemo.close();
      });
      const bubble = () => document.querySelector(".demo-bubble").textContent;
      const seen = {};
      const results = await window.UnifyDemo.run({
        speed: 0.03,
        ids: ["helpers"],
        scenarios: [
          {
            id: "helpers",
            title: "Helpers",
            run: async ({ click, choose, until }) => {
              await click("#demo-probe-button");
              seen.click = bubble();
              await choose("#demo-probe-select", "b");
              seen.select = [bubble(), document.getElementById("demo-probe-select").value];
              await choose("#demo-probe-input", "typed");
              seen.input = [bubble(), document.getElementById("demo-probe-input").value];
              seen.timeout = await until(() => false, "a condition that never holds", 80).catch((e) => e.message);
              setTimeout(() => panel().querySelector("[data-demo='stop']").click(), 100);
              seen.stopped = await until(() => false, "Stop", 60000).catch((e) => e.message);
              // Once stopped, looking for a control ends the scenario.
              await click("#demo-probe-button");
              seen.after = true;
            },
          },
        ],
      });
      assert.equal(seen.click, "Click: control", "a control without text or label is called a control");
      assert.deepEqual(seen.select, ["Choose b", ""], "a value with no option is named by the value");
      assert.deepEqual(seen.input, ["Choose typed", "typed"], "a field without options is named by the value");
      assert.equal(seen.timeout, "Timed out waiting for a condition that never holds");
      assert.equal(seen.stopped, "Demo stopped", "Stop ends a wait for a condition");
      assert.equal(seen.after, undefined, "Stop ends a wait for a control");
      assert.equal(results.length, 1);
      assert.equal(results[0].error, "Stopped by you");
    });

    test("while the demo captures a download, an ordinary link still runs, and a download that never happens fails the checks", { timeout: 30000 }, async (t) => {
      const nativeClick = HTMLAnchorElement.prototype.click;
      const link = document.createElement("a");
      let linkClicked = false,
        throughCapture = null;
      link.addEventListener("click", () => (linkClicked = true));
      // Replace the output download with a click on an ordinary link.
      const intercept = (event) => {
        if (!event.target.closest?.('[data-action="config-download"]')) return;
        event.stopImmediatePropagation();
        throughCapture = HTMLAnchorElement.prototype.click !== nativeClick;
        document.body.appendChild(link);
        link.click();
        link.remove();
      };
      window.addEventListener("click", intercept, true);
      t.after(() => {
        window.removeEventListener("click", intercept, true);
        window.UnifyDemo.close();
      });
      const results = await window.UnifyDemo.run({ ids: ["output"], speed: 0.03 });
      assert.equal(throughCapture, false, "download capture leaves ordinary anchor clicks untouched");
      assert.equal(linkClicked, true, "the ordinary link runs its own click");
      assert.equal(HTMLAnchorElement.prototype.click, nativeClick, "the capture is undone afterwards");
      assert.equal(results[0].error, "");
      const checks = Object.fromEntries(results[0].checks.map((c) => [c.label, c]));
      assert.equal(checks["The download is named as a preview sample"].pass, false);
      assert.equal(checks["It holds the prepared records"].pass, false, "no file means no records");
      assert.match(checks["It holds the prepared records"].note, /JSON/);
      assert.equal(checks["No execution was started"].pass, true);
    });
  }
})();

const requested = new URLSearchParams(location.search).get("tests");
UnifyTests.run(["logic", "ui"].includes(requested) ? requested : null);
