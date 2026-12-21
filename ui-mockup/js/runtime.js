// The viewer only needs the engine and the portable document operations.
(function (createRuntime) {
  if (typeof module !== "undefined") {
    const runtime = createRuntime();
    const { bundle, engine, createPipeline } = runtime;
    // Parsing an exported document does not initialize execution services.
    module.exports = {
      parse: bundle.parse, decode: bundle.decode, problems: bundle.problems, inputs: bundle.inputs,
      get pack() { return createPipeline().pack; },
      get serialize() { return createPipeline().serialize; },
      get relocate() { return createPipeline().relocate; },
      get run() { return createPipeline().run; },
      engine, bundle,
      get evaluator() {
        createPipeline();
        return engine;
      },
    };
  } else UnifyModules.define("runtime", [], createRuntime);
})(function createRuntime() {
  "use strict";

  const engine = {};
  rows(engine);
  csv(engine);
  formats(engine, transforms);
  sql(engine);
  const bundle = createBundle(engine);
  let pipeline;
  function createPipeline() {
    if (!pipeline) pipeline = createRunner(installEvaluator(engine, bundle), bundle);
    return pipeline;
  }
  return { engine, bundle, createPipeline };

  function rows(root) {
    "use strict";
    const clone = (value) => JSON.parse(JSON.stringify(value));
    // Rows are keyed by column name, and a column may have any nonblank
    // name (FR001). Internal row metadata therefore uses symbol keys, and
    // column values are read and written as own properties only, so names
    // such as "__proto__" or "constructor" are ordinary columns.
    const ROW = {
      LINEAGE: Symbol.for("unify.lineage"),
      AGGREGATE: Symbol.for("unify.aggregate"),
      CONTRIBUTORS: Symbol.for("unify.contributors"),
      get(row, name) {
        return row != null && Object.prototype.hasOwnProperty.call(row, name)
          ? row[name]
          : undefined;
      },
      put(row, name, value) {
        Object.defineProperty(row, name, {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        });
        return row;
      },
    };
    root.UnifyRow = ROW;
    const L = ROW.LINEAGE;
    function splitExpressions(text) {
      const out = [];
      let start = 0,
        depth = 0,
        quote = "";
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quote) {
          if (c === quote && text[i + 1] === quote) i++;
          else if (c === quote) quote = "";
        } else if (c === "'" || c === '"') quote = c;
        else if (c === "(") depth++;
        else if (c === ")") depth--;
        else if (c === "," && depth === 0) {
          out.push(text.slice(start, i).trim());
          start = i + 1;
        }
      }
      out.push(text.slice(start).trim());
      return out;
    }
    function scrubSQL(sql) {
      return sql
        .replace(/--[^\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/'(?:''|[^'])*'/g, "''");
    }
    function validateSQL(sql, options = {}) {
      const clean = scrubSQL(sql).trim();
      const issues = [];
      if (!/^SELECT\b/i.test(clean))
        issues.push({
          line: 1,
          message:
            "Start with SELECT. This prototype previews the supplied sample SELECT queries.",
        });
      if (
        /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA|COPY|INSTALL|LOAD)\b/i.test(
          clean,
        )
      )
        issues.push({
          line: 1,
          message:
            "Query stages are read-only. Configure publication through the output stage.",
        });
      if (clean.replace(/;\s*$/, "").includes(";"))
        issues.push({ line: 1, message: "Use a single query per stage." });
      if (!/\bFROM\b/i.test(clean))
        issues.push({
          line: 1,
          message:
            "Select a named dataset, for example FROM NormalizedHoldings AS h.",
        });
      const known = new Set([
        "NormalizedHoldings",
        "Holdings",
        "RawHoldings",
        "Instruments",
        "FxRates",
        "EnrichedHoldings",
        "PortfolioExposure",
        "ValidatedExposure",
      ]);
      for (const name of options.datasets || []) known.add(name);
      for (const match of clean.matchAll(
        /\b(?:FROM|JOIN)\s+([A-Za-z_]\w*)/gi,
      )) {
        if (!known.has(match[1]))
          issues.push({
            line: sql.slice(0, match.index).split("\n").length,
            message: `Unknown dataset “${match[1]}”. Use a source or stage result from the catalogue.`,
          });
      }
      if (
        /\b(GROUP\s+BY|UNION|HAVING|DISTINCT)\b|\b(COUNT|SUM|AVG|MIN|MAX)\s*\(/i.test(
          clean,
        )
      )
        issues.push({
          line: 1,
          message:
            "This local prototype implements the sample projection, joins, units filter, and ordering. Full SQL execution belongs to the Calcite/backend integration.",
        });
      return {
        valid: issues.length === 0,
        issues,
        parameterCount: (clean.match(/\?/g) || []).length,
      };
    }
    function preview(sql, minimumUnits, data, options = {}) {
      const checked = validateSQL(sql, options);
      if (!checked.valid)
        return { ok: false, issues: checked.issues, columns: [], rows: [] };
      const parameter = Number(minimumUnits);
      if (!Number.isInteger(parameter) || parameter < 0)
        return {
          ok: false,
          issues: [
            {
              line: 7,
              message: "Minimum units must be a non-negative integer.",
            },
          ],
          columns: [],
          rows: [],
        };
      const clean = sql.replace(/--[^\n]*/g, "").trim();
      const select = clean.match(/^\s*SELECT\s+([\s\S]+?)\s+FROM\b/i);
      if (!select)
        return {
          ok: false,
          issues: [{ line: 1, message: "Choose columns before FROM." }],
          columns: [],
          rows: [],
        };
      const baseName = clean.match(/\bFROM\s+(\w+)/i)?.[1];
      const baseAlias =
        baseName === "Instruments"
          ? "i"
          : baseName === "FxRates"
            ? "fx"
            : "h";
      const refs = (value) =>
        value.includes(".") ? value : `${baseAlias}.${value}`;
      const hasInstruments =
        /\b(?:LEFT|INNER)\s+JOIN\s+Instruments\s+AS\s+i\s+ON\s+h\.isin\s*=\s*i\.isin\b/i.test(
          clean,
        );
      const hasRates =
        /\bLEFT\s+JOIN\s+FxRates\s+AS\s+fx\s+ON\s+h\.currency\s*=\s*fx\.currency\b/i.test(
          clean,
        );
      const joins = [...clean.matchAll(/\bJOIN\b/gi)].length;
      const fail = (message) => ({
        ok: false,
        issues: [{ line: 1, message }],
        columns: [],
        rows: [],
      });
      if (
        joins !== Number(hasInstruments) + Number(hasRates) ||
        /\b(?:RIGHT|FULL|CROSS|NATURAL)\b/i.test(clean)
      )
        return fail(
          "The sample preview supports the supplied LEFT/INNER instrument join and LEFT currency-rate join. Other relationships need a real query backend.",
        );
      if (baseAlias !== "h" && joins)
        return fail(
          "Start with the holdings sample to preview the supplied joins.",
        );
      const fromAlias = clean.match(/\bFROM\s+\w+\s+AS\s+(\w+)/i)?.[1];
      if (fromAlias && fromAlias !== baseAlias)
        return fail(
          `Use the sample alias ${baseAlias} for ${baseName}. Arbitrary SQL aliases need a real query backend.`,
        );
      const all = data.holdings.map((h) => {
        const instrument =
          data.instruments.find((i) => i.isin === h.isin) || null;
        const fx =
          data.rates.find((r) => r.currency === h.currency) || null;
        return {
          h,
          i: hasInstruments ? instrument : null,
          fx: hasRates ? fx : null,
          [L]: {
            Holdings: h._ordinal,
            ...(hasInstruments
              ? { Instruments: instrument?._ordinal ?? null }
              : {}),
            ...(hasRates ? { FxRates: fx?._ordinal ?? null } : {}),
          },
        };
      });
      let contexts = all;
      if (baseName === "Instruments")
        contexts = data.instruments.map((i) => ({
          i,
          h: i,
          fx: null,
          [L]: { Instruments: i._ordinal },
        }));
      if (baseName === "FxRates")
        contexts = data.rates.map((fx) => ({
          fx,
          h: fx,
          i: null,
          [L]: { FxRates: fx._ordinal },
        }));
      const input = contexts.length;
      const predicate = clean
        .match(
          /\bWHERE\s+([\s\S]+?)(?=\bORDER\s+BY\b|\bLIMIT\b|;?\s*$)/i,
        )?.[1]
        .trim();
      const unitFilter = predicate?.match(
        /^(?:h\.)?units\s*(>=|>|=|<=|<)\s*(\?|\d+)$/i,
      );
      if (/\bWHERE\b/i.test(clean) && (!unitFilter || baseAlias !== "h"))
        return fail(
          "The demonstration filter supports WHERE h.units >= ? (and numeric comparisons). Other predicates need a real query backend.",
        );
      if (unitFilter) {
        const n = unitFilter[2] === "?" ? parameter : Number(unitFilter[2]);
        contexts = contexts.filter(
          (c) =>
            ({
              ">=": c.h.units >= n,
              ">": c.h.units > n,
              "=": c.h.units === n,
              "<=": c.h.units <= n,
              "<": c.h.units < n,
            })[unitFilter[1]],
        );
      }
      if (
        /\bINNER\s+JOIN\s+Instruments/i.test(clean) ||
        options.joinType === "INNER"
      )
        contexts = contexts.filter((c) => c.i);
      let expressions = splitExpressions(select[1]);
      if (
        expressions.length === 1 &&
        /^(?:\w+\.)?\*$/.test(expressions[0])
      ) {
        const source =
          baseName === "Instruments"
            ? data.sources[1]
            : baseName === "FxRates"
              ? data.sources[2]
              : data.sources[0];
        const alias =
          baseName === "Instruments"
            ? "i"
            : baseName === "FxRates"
              ? "fx"
              : "h";
        expressions = source.schema.map((f) => `${alias}.${f.name}`);
      }
      const fields = [];
      const get = (context, ref) => {
        const [alias, key] = refs(ref).split(".");
        return context[alias]?.[key] ?? null;
      };
      for (const text of expressions) {
        const aliased = text.match(/^([\s\S]+?)\s+AS\s+([A-Za-z_]\w*)$/i);
        const expression = (aliased ? aliased[1] : text).trim();
        const name = aliased ? aliased[2] : expression.split(".").at(-1);
        if (!/^[A-Za-z_]\w*$/.test(name))
          return {
            ok: false,
            issues: [
              {
                line: 1,
                message: `Give the expression “${expression}” a simple AS alias.`,
              },
            ],
            columns: [],
            rows: [],
          };
        if (fields.some((f) => f.name === name))
          return {
            ok: false,
            issues: [
              {
                line: 1,
                message: `Duplicate result column “${name}”. Use explicit aliases.`,
              },
            ],
            columns: [],
            rows: [],
          };
        if (
          !/^(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*(?:\s*\*\s*(?:[A-Za-z_]\w*\.)?[A-Za-z_]\w*)*$/.test(
            expression,
          )
        )
          return {
            ok: false,
            issues: [
              {
                line: 1,
                message: `The local demonstration cannot execute “${expression}”. Restore the sample query or choose a sample dataset.`,
              },
            ],
            columns: [],
            rows: [],
          };
        const factors = expression.split(/\s*\*\s*/);
        const validRefs = new Set([
          ...(baseAlias === "h"
            ? ["h.portfolio", "h.isin", "h.currency", "h.units", "h.price"]
            : []),
          ...(hasInstruments || baseAlias === "i"
            ? ["i.isin", "i.name", "i.assetClass"]
            : []),
          ...(hasRates || baseAlias === "fx"
            ? ["fx.currency", "fx.rate"]
            : []),
        ]);
        if (factors.some((f) => !validRefs.has(refs(f))))
          return {
            ok: false,
            issues: [
              {
                line: 1,
                message: `Unknown column in “${expression}”. Inspect the source schema in the catalogue.`,
              },
            ],
            columns: [],
            rows: [],
          };
        fields.push({
          name,
          expression,
          factors,
          type:
            factors.length > 1
              ? "DOUBLE"
              : /(?:units)$/.test(expression)
                ? "INT32"
                : /(?:price|rate)$/.test(expression)
                  ? "DOUBLE"
                  : "STRING",
          nullable:
            hasInstruments &&
            !/\bINNER\s+JOIN\s+Instruments/i.test(clean) &&
            /\bi\./.test(expression),
        });
      }
      let rows = contexts.map((context) => {
        const row = { [L]: context[L] };
        for (const field of fields) {
          const values = field.factors.map((f) => get(context, f));
          row[field.name] =
            field.factors.length === 1
              ? values[0]
              : values.some((v) => v === null)
                ? null
                : values.reduce((a, b) => a * b, 1);
        }
        return row;
      });
      const order = clean.match(
        /\bORDER\s+BY\s+([\s\S]+?)(?=\bLIMIT\b|;?\s*$)/i,
      )?.[1];
      if (order) {
        const sorts = splitExpressions(order).map((s) => ({
          key: s.trim().split(/\s+/)[0].split(".").at(-1),
          desc: /\bDESC\b/i.test(s),
        }));
        if (sorts.some((s) => !fields.some((f) => f.name === s.key)))
          return fail(
            "For the local sample preview, ORDER BY must use selected column names or aliases.",
          );
        rows.sort((a, b) => {
          for (const sort of sorts) {
            const v = compare(a[sort.key], b[sort.key]);
            if (v) return sort.desc ? -v : v;
          }
          return 0;
        });
      }
      const limit = clean.match(/\bLIMIT\s+(\d+)/i);
      if (limit) rows = rows.slice(0, Number(limit[1]));
      const unmatched = hasInstruments
        ? contexts.filter((c) => c.i === null && c[L].Holdings).length
        : 0;
      return {
        ok: true,
        columns: fields.map(({ name, type, nullable }) => ({
          name,
          type,
          nullable,
        })),
        rows,
        input,
        unmatched,
        issues: unmatched
          ? [
              {
                severity: "warning",
                stage: "Join instruments",
                field: "isin",
                message: `${unmatched} holdings have no matching instrument. The left join retains them with null reference fields.`,
              },
            ]
          : [],
      };
    }
    function compare(a, b) {
      if (a === b) return 0;
      if (a == null) return -1;
      if (b == null) return 1;
      return typeof a === "number" && typeof b === "number"
        ? a - b
        : String(a).localeCompare(String(b), "en");
    }
    function csv(result) {
      const cell = (value) =>
        value == null
          ? "\\N"
          : '"' + String(value).replace(/"/g, '""') + '"';
      return [
        result.columns.map((c) => cell(c.name)).join(","),
        ...result.rows.map((row) =>
          result.columns.map((c) => cell(ROW.get(row, c.name))).join(","),
        ),
      ].join("\r\n");
    }
    function validateStageName(name, stages, currentId) {
      if (!String(name).trim()) return "Give the stage a name.";
      if (
        stages.some(
          (s) =>
            s.id !== currentId &&
            s.name.toLowerCase() === String(name).trim().toLowerCase(),
        )
      )
        return "A stage already uses that name.";
      return "";
    }
    const api = {
      clone,
      splitExpressions,
      validateSQL,
      preview,
      csv,
      compare,
      validateStageName,
    };
    if (typeof module !== "undefined" && module.exports) api.escapeHtml = require("./html");
    root.UnifyCore = api;
  }

  function csv(root) {
    "use strict";
    const ROW = root.UnifyRow;
    function fail(message, record) {
      const error = new Error(message);
      error.record = record;
      throw error;
    }
    function parse(text, options = {}, full = false) {
      if (!full && text.length > 1048576) fail("Use a CSV sample of at most 1 MiB.");
      const delimiter = options.delimiter ?? ",",
        quote = options.quote ?? '"';
      if (delimiter.length !== 1 || /[\r\n]/.test(delimiter))
        fail("Choose one delimiter character.");
      if (quote.length > 1 || /[\r\n]/.test(quote) || quote === delimiter)
        fail("Quote and delimiter must be different single characters.");
      const records = [];
      let cells = [],
        value = "",
        quoted = false,
        inQuote = false,
        closed = false,
        touched = false;
      function field() {
        cells.push({ value, quoted });
        value = "";
        quoted = false;
        closed = false;
      }
      function record() {
        field();
        records.push({
          ordinal: records.length + 1,
          cells,
          blank:
            cells.length === 1 && cells[0].value === "" && !cells[0].quoted,
        });
        cells = [];
        touched = false;
        if (!full && records.length > 1000)
          fail("Use a sample containing at most 1,000 CSV records.");
      }
      const input = text.replace(/^\uFEFF/, "");
      for (let i = 0; i < input.length; i++) {
        const c = input[i];
        if (inQuote) {
          if (c === quote) {
            if (input[i + 1] === quote) {
              value += quote;
              i++;
            } else {
              inQuote = false;
              closed = true;
            }
          } else value += c;
          continue;
        }
        if (closed && c !== delimiter && c !== "\r" && c !== "\n")
          fail(
            "Unexpected text after a closing quote.",
            records.length + 1,
          );
        if (quote && c === quote) {
          if (value.length || closed)
            fail(
              "A quote must start at the beginning of a field.",
              records.length + 1,
            );
          inQuote = true;
          quoted = true;
          touched = true;
        } else if (c === delimiter) {
          field();
          touched = true;
        } else if (c === "\r" || c === "\n") {
          record();
          if (c === "\r" && input[i + 1] === "\n") i++;
        } else {
          value += c;
          touched = true;
        }
        if (cells.length > 128)
          fail("Use at most 128 source columns.", records.length + 1);
      }
      if (inQuote) fail("Unterminated quoted field.", records.length + 1);
      if (touched || cells.length || value.length || quoted) record();
      if (records.some((r) => r.cells.length > 128))
        fail("Use at most 128 source columns.");
      return records;
    }
    function positive(value, label) {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1)
        fail(label + " must be a positive record number.");
      return n;
    }
    function select(records, options) {
      if (!records.length) fail("Load or paste a CSV sample first.");
      const headerRecord = options.hasHeader
        ? positive(options.headerRecord, "Header record")
        : null;
      if (headerRecord && headerRecord > records.length)
        fail("Header record is outside this sample.");
      const first = positive(options.firstRecord, "First data record");
      const last =
        options.lastRecord === "" || options.lastRecord == null
          ? records.length
          : positive(options.lastRecord, "Last data record");
      if (headerRecord && first <= headerRecord)
        fail("First data record must come after the header record.");
      if (first > records.length + 1)
        fail("First data record is outside this sample.");
      if (last > records.length)
        fail("Last data record is outside this sample.");
      if (
        last < first &&
        !(first === records.length + 1 && last === records.length)
      )
        fail("Last data record must not come before the first.");
      const header = headerRecord ? records[headerRecord - 1].cells : null;
      const selected = records.filter(
        (r) => r.ordinal >= first && r.ordinal <= last,
      );
      const example = header || selected.find((r) => !r.blank)?.cells;
      if (!example) fail("The selected records do not define any columns.");
      const names = header
        ? header.map((c) => c.value)
        : example.map((_, i) => "Column" + (i + 1));
      if (names.some((name) => name === ""))
        fail(
          "The header contains an empty column name. Select headerless input to map by position.",
        );
      if (new Set(names).size !== names.length)
        fail(
          "The header contains duplicate column names. Correct the header or select headerless input.",
        );
      let skippedBlank = 0;
      const rows = [];
      for (const record of selected) {
        if (record.blank) {
          if (options.blankRecords === "skip") {
            skippedBlank++;
            continue;
          }
          fail(
            "Blank data record. Explicitly choose “Skip blank records” to exclude it.",
            record.ordinal,
          );
        }
        if (record.cells.length !== names.length)
          fail(
            `Expected ${names.length} fields but found ${record.cells.length}.`,
            record.ordinal,
          );
        rows.push(record);
      }
      return {
        records,
        rows,
        columns: names.map((name, index) => ({ name, index })),
        headerRecord,
        first,
        last,
        skippedBlank,
      };
    }
    // Column names are kept exactly as they arrive (FR001).
    function nameFor(source, index) {
      return source.trim() ? source : "Column" + (index + 1);
    }
    function mappingsFor(columns) {
      const used = new Set();
      return columns.map((column) => {
        const base = nameFor(column.name, column.index);
        let outputName = base,
          n = 2;
        while (used.has(outputName)) outputName = base + n++;
        used.add(outputName);
        return {
          include: true,
          sourceIndex: column.index,
          sourceName: column.name,
          outputName,
          type: "STRING",
          nullable: false,
          trim: false,
          emptyAsNull: false,
        };
      });
    }
    function validDate(value) {
      const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!match) return false;
      const [year, month, day] = match.slice(1).map(Number),
        leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      return (
        month >= 1 &&
        month <= 12 &&
        day >= 1 &&
        day <=
          [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
            month - 1
          ]
      );
    }
    function convert(value, mapping) {
      if (mapping.trim && typeof value === "string") value = value.trim();
      if (mapping.emptyAsNull && value === "") value = null;
      if (value === null) {
        if (!mapping.nullable) throw Error("Null is not allowed.");
        return null;
      }
      switch (mapping.type) {
        case "STRING":
          return value;
        case "INT32": {
          if (!/^[+-]?\d+$/.test(value))
            throw Error("Expected a whole number.");
          const n = Number(value);
          if (!Number.isInteger(n) || n < -2147483648 || n > 2147483647)
            throw Error("Value is outside the INT32 range.");
          return n;
        }
        case "DOUBLE": {
          if (
            !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(
              value,
            ) ||
            !Number.isFinite(Number(value))
          )
            throw Error("Expected a finite decimal number.");
          return Number(value);
        }
        case "BOOLEAN":
          if (!/^(true|false)$/i.test(value))
            throw Error("Use true or false.");
          return value.toLowerCase() === "true";
        case "DATE":
          if (!validDate(value))
            throw Error("Use a valid YYYY-MM-DD date.");
          return value;
        case "TIME":
          if (!/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?$/.test(value))
            throw Error("Use HH:mm:ss with optional fractional seconds.");
          return value;
        case "DATETIME": {
          const parts = value.split("T");
          if (
            parts.length !== 2 ||
            !validDate(parts[0]) ||
            !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?$/.test(parts[1])
          )
            throw Error("Use YYYY-MM-DDTHH:mm:ss without a time zone.");
          return value;
        }
        default:
          throw Error("Choose a supported logical type.");
      }
    }
    function preview(selection, mappings, options = {}) {
      const included = mappings.filter((m) => m.include);
      if (!included.length) fail("Include at least one output column.");
      const names = new Set();
      const resolved = included.map((mapping) => {
        if (
          typeof mapping.outputName !== "string" ||
          !mapping.outputName.trim()
        )
          fail("Give every output column a nonblank name.");
        if (names.has(mapping.outputName))
          fail("Duplicate output column “" + mapping.outputName + "”.");
        names.add(mapping.outputName);
        const source =
          options.matchBy === "name"
            ? selection.columns.find((c) => c.name === mapping.sourceName)
            : selection.columns[mapping.sourceIndex];
        if (!source)
          fail("Missing source column “" + mapping.sourceName + "”.");
        return { ...mapping, sourceIndex: source.index };
      });
      const rows = [],
        issues = [];
      for (const record of selection.rows) {
        const row = {
          [ROW.LINEAGE]: { [options.fileName || "CSV"]: record.ordinal },
        };
        let invalid = false;
        for (const mapping of resolved) {
          const cell = record.cells[mapping.sourceIndex];
          const value =
            options.nullToken !== "" &&
            options.nullToken != null &&
            !cell.quoted &&
            cell.value === options.nullToken
              ? null
              : cell.value;
          try {
            ROW.put(row, mapping.outputName, convert(value, mapping));
          } catch (error) {
            invalid = true;
            if (issues.length < 100)
              issues.push({
                severity: "error",
                stage: "CSV mapping",
                record: record.ordinal,
                field: mapping.outputName,
                message:
                  "Source record " +
                  record.ordinal +
                  ", " +
                  mapping.outputName +
                  ": " +
                  error.message,
              });
          }
        }
        if (!invalid) rows.push(row);
      }
      return {
        ok: issues.length === 0,
        columns: resolved.map((m) => ({
          name: m.outputName,
          type: m.type,
          nullable: m.nullable,
        })),
        rows,
        input: selection.rows.length,
        unmatched: 0,
        issues,
        invalidRecords: selection.rows.length - rows.length,
        skippedBlank: selection.skippedBlank,
      };
    }
    const api = { parse, select, mappingsFor, preview, convert };
    root.UnifyCsv = api;
  }

  function transforms({ validateSchema, L, copy, ROW, convert, constraint, issue, types, good }) {
    function limits(context, rows) {
      if (!context) return;
      context.checkCancelled?.();
      if ((context.now || Date.now)() > context.deadline)
        throw Error("The operation deadline was exceeded.");
      if (
        Number(context.generated || 0) >
        Number(context.settings.maxGeneratedRows)
      )
        throw Error("Generated-record limit exceeded.");
      if (
        rows &&
        Array.from(JSON.stringify(rows)).reduce(
          (bytes, c) =>
            bytes +
            (c.codePointAt(0) <= 127
              ? 1
              : c.codePointAt(0) <= 2047
                ? 2
                : c.codePointAt(0) <= 65535
                  ? 3
                  : 4),
          0,
        ) > context.settings.maxPayloadBytes
      )
        throw Error("Working payload limit exceeded.");
    }
    function reserveGenerated(context, count = 1) {
      if (!context) return;
      limits(context);
      if (!Number.isInteger(count) || count < 0)
        throw Error(
          "Generated-record count must be a non-negative integer.",
        );
      const total = Number(context.generated || 0) + count;
      if (total > Number(context.settings.maxGeneratedRows))
        throw Error("Generated-record limit exceeded across join steps.");
      context.generated = total;
    }
    function map(table, rules, options = {}) {
      if (!table.ok) throw Error(table.issues[0].message);
      const selected = rules.filter((r) => r.include !== false);
      validateSchema(selected);
      for (const rule of selected)
        if (
          !table.columns.some((c) => c.name === rule.source) &&
          !rule.allowMissing &&
          !rule.defaultEnabled
        )
          throw Error("Source field “" + rule.source + "” does not exist.");
      const rows = [],
        issues = [];
      let rejected = 0;
      for (let i = 0; i < table.rows.length; i++) {
        limits(options.context);
        const original = table.rows[i],
          row = { [L]: copy(original[L] || { Record: i + 1 }) };
        if (original[ROW.AGGREGATE]) {
          row[ROW.AGGREGATE] = true;
          row[ROW.CONTRIBUTORS] = original[ROW.CONTRIBUTORS];
        }
        let bad = false;
        for (const rule of selected)
          try {
            const value = convert(ROW.get(original, rule.source), rule);
            constraint(value, rule);
            ROW.put(row, rule.name, value);
          } catch (error) {
            bad = true;
            if (issues.length < 100)
              issues.push(
                issue(
                  "Record " +
                    (i + 1) +
                    ", " +
                    rule.name +
                    ": " +
                    error.message,
                  i + 1,
                  rule.name,
                ),
              );
          }
        if (bad) rejected++;
        else rows.push(row);
      }
      const total = Number(options.context?.rejected || 0) + rejected;
      if (options.context) options.context.rejected = total;
      const skip =
        options.policy === "skip" && total <= Number(options.maxRejected);
      return {
        ok: rejected === 0 || skip,
        columns: selected.map(({ source, include, ...field }) => field),
        rows,
        input: table.rows.length,
        rejected,
        issues: [
          ...(table.issues || []),
          ...issues.map((i) => ({
            ...i,
            severity: skip ? "warning" : "error",
          })),
        ],
        unmatched: table.unmatched || 0,
        qualifications: table.qualifications || [],
      };
    }
    function transform(table, rules, options = {}) {
      if (!table.ok)
        throw Error(
          table.issues[0]?.message || "Select a valid input table.",
        );
      const columns = copy(table.columns),
        rows = table.rows.map((r) => ({
          ...r,
          [L]: copy(r[L] || {}),
        })),
        bad = new Set(),
        issues = [];
      for (const rule of rules) {
        const column = columns.find((c) => c.name === rule.field);
        if (!column)
          throw Error(
            "Transformation field “" +
              rule.field +
              "” is not present in the selected input.",
          );
        if (
          !["trim", "upper", "lower", "convert", "emptyAsNull"].includes(
            rule.operation,
          )
        )
          throw Error("Choose a supported transformation.");
        if (rule.operation === "convert") {
          if (!types.includes(rule.type))
            throw Error("Choose the conversion type.");
          column.type = rule.type;
          column.nullable = !!rule.nullable;
        } else if (rule.operation === "emptyAsNull") column.nullable = true;
        else if (column.type !== "STRING")
          throw Error(
            "Text operation requires a STRING field: " + rule.field + ".",
          );
        for (let i = 0; i < rows.length; i++) {
          limits(options.context);
          if (bad.has(i)) continue;
          let value = ROW.get(rows[i], rule.field);
          try {
            if (rule.operation === "convert")
              value = convert(value, {
                ...column,
                nullable: !!rule.nullable,
              });
            else if (rule.operation === "emptyAsNull")
              value = value === "" ? null : value;
            else if (value != null) {
              if (typeof value !== "string")
                throw Error("Text operation requires a STRING field.");
              value =
                rule.operation === "trim"
                  ? value.replace(/^ +| +$/g, "")
                  : rule.operation === "upper"
                    ? value.replace(/[a-z]/g, (c) => c.toUpperCase())
                    : value.replace(/[A-Z]/g, (c) => c.toLowerCase());
            }
            ROW.put(rows[i], rule.field, value);
          } catch (error) {
            bad.add(i);
            if (issues.length < 100)
              issues.push(
                issue(
                  "Record " +
                    (i + 1) +
                    ", " +
                    rule.field +
                    ": " +
                    error.message,
                  i + 1,
                  rule.field,
                ),
              );
          }
        }
      }
      const total = Number(options.context?.rejected || 0) + bad.size;
      if (options.context) options.context.rejected = total;
      const skip =
        options.policy === "skip" && total <= Number(options.maxRejected);
      return good(
        columns,
        rows.filter((_, i) => !bad.has(i)),
        {
          ok: !bad.size || skip,
          input: table.rows.length,
          rejected: bad.size,
          issues: [
            ...(table.issues || []),
            ...issues.map((i) => ({
              ...i,
              severity: skip ? "warning" : "error",
            })),
          ],
          qualifications: table.qualifications || [],
        },
      );
    }
    function validate(table, rules, options = {}) {
      const fields = table.columns.map((c) => ({
        ...c,
        source: c.name,
        include: true,
      }));
      for (const rule of rules) {
        const field = fields.find((f) => f.name === rule.field);
        if (!field)
          throw Error(
            "Validation field “" + rule.field + "” is not present.",
          );
        if (rule.operation === "required") field.nullable = false;
        else if (
          ["min", "max", "minLength", "maxLength"].includes(rule.operation)
        )
          field[rule.operation] = rule.value;
        else if (rule.operation === "allowed") {
          let values;
          try {
            values = JSON.parse(rule.value);
          } catch (_) {
            throw Error("Permitted values must be a JSON array.");
          }
          if (!Array.isArray(values) || !values.length)
            throw Error("Provide at least one permitted value.");
          field.allowed = values.map((value) => convert(value, field));
        } else throw Error("Choose a supported validation rule.");
      }
      return map(table, fields, options);
    }
      function joinIndex(table, side, keys) {
        const groups = new Map();
        table.rows.forEach((row, i) => {
          const values = keys.map((k) => ROW.get(row, k[side]));
          if (values.some((v) => v == null)) return;
          const key = JSON.stringify(values);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(i);
        });
        return groups;
      }
    function join(left, right, config, context) {
      if (!left.ok || !right.ok)
        throw Error("Both join inputs must be valid tables.");
      if (!config.keys?.length)
        throw Error("Add at least one join-key pair.");
      for (const key of config.keys) {
        const l = left.columns.find((c) => c.name === key.left),
          r = right.columns.find((c) => c.name === key.right);
        if (!l || !r) throw Error("Select existing join fields.");
        if (l.type !== r.type)
          throw Error(
            "Join key types differ; add an explicit conversion first.",
          );
      }
      if (!["INNER", "LEFT", "RIGHT", "FULL"].includes(config.joinType))
        throw Error("Choose a supported join type.");
    const li = joinIndex(left, "left", config.keys),
      ri = joinIndex(right, "right", config.keys);
      if (
        ["one-to-one", "one-to-many"].includes(config.cardinality) &&
        [...li.values()].some((g) => g.length > 1)
      )
        throw Error(
          "Left join key is not unique for the selected relationship.",
        );
      if (
        ["one-to-one", "many-to-one"].includes(config.cardinality) &&
        [...ri.values()].some((g) => g.length > 1)
      )
        throw Error(
          "Right join key is not unique for the selected relationship.",
        );
      const projected = (config.projection || []).filter(
        (p) => p.include !== false,
      );
      if (!projected.length)
        throw Error("Select output fields for the join.");
      const columns = projected.map((p) => {
        const field = (p.side === "left" ? left : right).columns.find(
          (c) => c.name === p.field,
        );
        if (!field) throw Error("Selected join field does not exist.");
        return {
          ...field,
          name: p.name,
          nullable:
            field.nullable ||
            (p.side === "left"
              ? ["RIGHT", "FULL"]
              : ["LEFT", "FULL"]
            ).includes(config.joinType),
        };
      });
      validateSchema(columns);
      const rows = [],
        seenRight = new Set(),
        seenLeft = new Set();
      const emit = (l, r) => {
        reserveGenerated(context);
        const row = { [L]: {} };
        if (l)
          for (const [key, value] of Object.entries(l[L] || {}))
            row[L]["left." + key] = value;
        if (r)
          for (const [key, value] of Object.entries(r[L] || {}))
            row[L]["right." + key] = value;
        for (const p of projected)
          ROW.put(
            row,
            p.name,
            ROW.get(p.side === "left" ? l : r, p.field) ?? null,
          );
        rows.push(row);
        limits(context, rows);
      };
      const keyOf = (row, side) => {
        const values = config.keys.map((k) => ROW.get(row, k[side]));
        return values.some((v) => v == null) ? null : JSON.stringify(values);
      };
      if (config.joinType === "RIGHT") {
        // FR028: a right outer join traverses right records in order and
        // emits their left matches in left encounter order.
        right.rows.forEach((r, i) => {
          limits(context);
          const key = keyOf(r, "right");
          const matches = key === null ? [] : li.get(key) || [];
          if (matches.length) seenRight.add(i);
          for (const j of matches) {
            seenLeft.add(j);
            emit(left.rows[j], r);
          }
          if (!matches.length) emit(null, r);
        });
      } else {
        left.rows.forEach((l, j) => {
          limits(context);
          const key = keyOf(l, "left");
          const matches = key === null ? [] : ri.get(key) || [];
          if (matches.length) seenLeft.add(j);
          for (const i of matches) {
            seenRight.add(i);
            emit(l, right.rows[i]);
          }
          if (!matches.length && ["LEFT", "FULL"].includes(config.joinType))
            emit(l, null);
        });
        if (config.joinType === "FULL")
          right.rows.forEach((r, i) => {
            if (!seenRight.has(i)) emit(null, r);
          });
      }
      const matchedLeft = seenLeft.size,
        unmatchedLeft = left.rows.length - matchedLeft,
        unmatchedRight = right.rows.length - seenRight.size;
      return good(columns, rows, {
        issues: [
          ...(left.issues || []),
          ...(right.issues || []),
          ...(unmatchedLeft
            ? [
                {
                  severity: "warning",
                  message:
                    unmatchedLeft +
                    " left records have no matching right record.",
                },
              ]
            : []),
        ],
        input: left.rows.length + right.rows.length,
        unmatched: unmatchedLeft,
        joinCounts: {
          left: left.rows.length,
          right: right.rows.length,
          matchedLeft,
          matchedRight: seenRight.size,
          unmatchedLeft,
          unmatchedRight,
          generated: rows.length,
        },
        qualifications: [
          ...(left.qualifications || []),
          ...(right.qualifications || []),
        ],
      });
    }
    return { limits, reserveGenerated, map, transform, validate, join, joinIndex };
  }

  function formats(root, transforms) {
    "use strict";
    const CS = root.UnifyCsv;
    const ROW = root.UnifyRow,
      L = ROW.LINEAGE;
    const types = [
      "STRING",
      "INT32",
      "DOUBLE",
      "BOOLEAN",
      "DATE",
      "TIME",
      "DATETIME",
    ];
    const copy = (value) => JSON.parse(JSON.stringify(value));
    const own = (object, key) =>
      Object.prototype.hasOwnProperty.call(object, key);
    const issue = (message, record, field) => ({
      severity: "error",
      message,
      record,
      field,
    });
    function failure(message) {
      return { ok: false, columns: [], rows: [], issues: [issue(message)] };
    }
    function good(columns, rows, extra = {}) {
      return {
        ok: true,
        columns,
        rows,
        input: rows.length,
        unmatched: 0,
        issues: [],
        ...extra,
      };
    }
    function scalar(value) {
      return (
        value === null ||
        ["string", "number", "boolean", "undefined"].includes(typeof value)
      );
    }
    function convert(value, field) {
      if (value === undefined) {
        if (field.defaultEnabled) value = field.defaultValue;
        else if (field.nullable) value = null;
        else throw Error("Required value is missing.");
      }
      if (!scalar(value))
        throw Error(
          value?.unsupported ||
            "Selected values must be scalar; nested objects and arrays cannot be converted implicitly.",
        );
      if (field.trim && typeof value === "string") value = value.trim();
      if (field.emptyAsNull && value === "") value = null;
      if (value === null) {
        if (!field.nullable) throw Error("Null is not allowed.");
        return null;
      }
      if (typeof value === "number" && !Number.isFinite(value))
        throw Error("Number must be finite.");
      return CS.convert(String(value), {
        ...field,
        trim: false,
        emptyAsNull: false,
      });
    }
    // A constraint left blank (empty or only spaces) is not set.
    const isSet = (value) => value != null && String(value).trim() !== "";
    function constraint(value, field) {
      if (value == null) return;
      if (
        isSet(field.min) &&
        value < Number(field.min)
      )
        throw Error("Value is below " + field.min + ".");
      if (
        isSet(field.max) &&
        value > Number(field.max)
      )
        throw Error("Value exceeds " + field.max + ".");
      if (
        isSet(field.minLength) &&
        Array.from(String(value)).length < Number(field.minLength)
      )
        throw Error(
          "Text is shorter than " + field.minLength + " characters.",
        );
      if (
        isSet(field.maxLength) &&
        Array.from(String(value)).length > Number(field.maxLength)
      )
        throw Error("Text exceeds " + field.maxLength + " characters.");
      if (field.allowed?.length && !field.allowed.some((v) => v === value))
        throw Error("Value is outside the permitted set.");
    }
    function validateSchema(columns) {
      if (!columns?.length)
        throw Error("Declare at least one output column.");
      const names = new Set();
      for (const field of columns) {
        if (typeof field.name !== "string" || !field.name.trim())
          throw Error("Use a nonblank column name.");
        if (names.has(field.name))
          throw Error("Duplicate output column “" + field.name + "”.");
        names.add(field.name);
        if (!types.includes(field.type))
          throw Error("Unknown logical type for " + field.name + ".");
        for (const key of ["min", "max", "minLength", "maxLength"])
          if (
            isSet(field[key]) &&
            (!Number.isFinite(Number(field[key])) ||
              (["minLength", "maxLength"].includes(key) &&
                (!Number.isInteger(Number(field[key])) ||
                  Number(field[key]) < 0)))
          )
            throw Error(
              "Invalid " + key + " constraint on " + field.name + ".",
            );
        if (
          ((isSet(field.min)) ||
            (isSet(field.max))) &&
          !["INT32", "DOUBLE"].includes(field.type)
        )
          throw Error(
            "Numeric bounds require a numeric column: " + field.name + ".",
          );
        if (
          isSet(field.min) &&
          isSet(field.max) &&
          Number(field.min) > Number(field.max)
        )
          throw Error("Minimum exceeds maximum for " + field.name + ".");
        if (
          isSet(field.minLength) &&
          isSet(field.maxLength) &&
          Number(field.minLength) > Number(field.maxLength)
        )
          throw Error(
            "Minimum length exceeds maximum for " + field.name + ".",
          );
        // Permitted values take the column type first, so a default is
        // compared with them as values of that type.
        if (field.allowed)
          field.allowed = field.allowed.map((value) =>
            convert(value, field),
          );
        if (field.defaultEnabled) {
          const value = convert(field.defaultValue, {
            ...field,
            defaultEnabled: false,
          });
          constraint(value, field);
        }
      }
      return columns;
    }
    function schemaFromDefinition(definition) {
      if (definition?.schema)
        return validateSchema(copy(definition.schema));
      if (!definition?.content) throw Error("Select a saved schema.");
      const text = definition.content.trim();
      if (text.startsWith("[") || text.startsWith("{")) {
        const parsed = JSON.parse(text);
        return validateSchema(parsed.columns || parsed);
      }
      return validateSchema(
        text
          .split("\n")
          .filter((s) => s.trim())
          .map((line) => {
            const m = line
              .trim()
              .match(/^(\w+)\s+(\w+)(?:\s+(required|nullable))?$/i);
            if (!m) throw Error("Invalid schema column: " + line);
            return {
              name: m[1],
              type: m[2].toUpperCase(),
              nullable: m[3]?.toLowerCase() === "nullable",
            };
          }),
      );
    }
    function infer(rows, declared = []) {
      const names = [
        ...new Set(
          rows.flatMap((r) => Object.keys(r)),
        ),
      ];
      return names.map((name) => {
        const values = rows
          .map((r) => ROW.get(r, name))
          .filter((v) => v != null);
        let type =
          values.length && values.every((v) => typeof v === "boolean")
            ? "BOOLEAN"
            : values.length && values.every((v) => typeof v === "number")
              ? values.every(
                  (v) =>
                    Number.isInteger(v) &&
                    v >= -2147483648 &&
                    v <= 2147483647,
                )
                ? "INT32"
                : "DOUBLE"
              : "STRING";
        return {
          name,
          type,
          nullable: rows.some((r) => ROW.get(r, name) == null),
          nested: values.some((v) => !scalar(v)),
          ...(declared.find((c) => c.name === name) || {}),
        };
      });
    }
    function json(text, member = "", full = false) {
      if (!full && text.length > 1048576)
        throw Error("Use a sample of at most 1 MiB.");
      // Scan object keys before JSON.parse so duplicate members never disappear.
      // Integer literals outside the INT32 range are kept as their exact
      // text (FR002), because a JavaScript number would round them.
      let p = 0;
      const exactIntegers = [];
      const space = () => {
        while (/\s/.test(text[p] || "") && p < text.length) p++;
      };
      const string = () => {
        const start = p++;
        while (p < text.length) {
          if (text[p] === "\\") {
            p += 2;
            continue;
          }
          if (text[p++] === '"') return JSON.parse(text.slice(start, p));
        }
        throw Error("Unterminated JSON string.");
      };
      function value() {
        space();
        if (text[p] === "{") {
          p++;
          const keys = new Set();
          space();
          if (text[p] === "}") {
            p++;
            return;
          }
          while (p < text.length) {
            space();
            if (text[p] !== '"')
              throw Error("Expected a JSON object member.");
            const key = string();
            if (keys.has(key))
              throw Error("Duplicate JSON member “" + key + "”.");
            keys.add(key);
            space();
            if (text[p++] !== ":")
              throw Error("Expected a colon after " + key + ".");
            value();
            space();
            if (text[p] === "}") {
              p++;
              return;
            }
            if (text[p++] !== ",")
              throw Error("Expected a comma between JSON members.");
          }
          throw Error("Unterminated JSON object.");
        }
        if (text[p] === "[") {
          p++;
          space();
          if (text[p] === "]") {
            p++;
            return;
          }
          while (p < text.length) {
            value();
            space();
            if (text[p] === "]") {
              p++;
              return;
            }
            if (text[p++] !== ",")
              throw Error("Expected a comma between array values.");
          }
          throw Error("Unterminated JSON array.");
        }
        if (text[p] === '"') {
          string();
          return;
        }
        const m = text
          .slice(p)
          .match(
            /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/,
          );
        if (!m) throw Error("Invalid JSON value.");
        if (/^-?\d+$/.test(m[0])) {
          const n = Number(m[0]);
          if (n < -2147483648 || n > 2147483647)
            exactIntegers.push([p, p + m[0].length]);
        } else if (/^[-\d]/.test(m[0]) && !Number.isFinite(Number(m[0]))) {
          throw Error("JSON number is outside the finite DOUBLE range.");
        }
        p += m[0].length;
      }
      value();
      space();
      if (p !== text.length)
        throw Error("Unexpected text after JSON value.");
      let source = text;
      for (const [start, end] of exactIntegers.reverse())
        source =
          source.slice(0, start) +
          JSON.stringify(text.slice(start, end)) +
          source.slice(end);
      let data = JSON.parse(source);
      if (member) {
        if (!data || Array.isArray(data) || !own(data, member))
          throw Error("Response does not contain member “" + member + "”.");
        data = data[member];
      }
      if (!Array.isArray(data))
        throw Error(
          "Select a JSON array at the root or under one object member.",
        );
      if (!full && data.length > 1000)
        throw Error("Use at most 1,000 sample records.");
      const rows = data.map((row, index) => {
        if (!row || Array.isArray(row) || typeof row !== "object")
          throw Error("JSON record " + (index + 1) + " must be an object.");
        return { ...row, [L]: { JSON: index + 1 } };
      });
      return good(infer(rows), rows);
    }
    function xml(text, options = {}, Parser = root.DOMParser, full = false) {
      if (!full && text.length > 1048576)
        throw Error("Use a sample of at most 1 MiB.");
      if (/<!DOCTYPE|<!ENTITY/i.test(text))
        throw Error("DTD and external entities are not allowed.");
      if (!Parser) throw Error("An XML parser is unavailable.");
      const doc = new Parser().parseFromString(text, "application/xml");
      if (doc.getElementsByTagName("parsererror").length)
        throw Error("The XML sample is not well formed.");
      const rootElement = doc.documentElement,
        uri = options.namespaceURI || "";
      if (
        rootElement.localName !== options.rootName ||
        (rootElement.namespaceURI || "") !== uri
      )
        throw Error(
          "Root element or namespace does not match the configuration.",
        );
      const elements = [...rootElement.children].filter(
        (e) =>
          e.localName === options.rowName && (e.namespaceURI || "") === uri,
      );
      if (!full && elements.length > 1000)
        throw Error("Use at most 1,000 sample records.");
      const rows = elements.map((element, index) => {
        const row = { [L]: { XML: index + 1 } };
        if (
          [...element.childNodes].some(
            (n) => n.nodeType === 3 && n.textContent.trim(),
          )
        )
          throw Error("XML row " + (index + 1) + " contains mixed text.");
        for (const child of element.children) {
          const key =
            (child.namespaceURI || "") === uri
              ? child.localName
              : "{" + (child.namespaceURI || "") + "}" + child.localName;
          let value;
          const nil = child.getAttributeNS(
            "http://www.w3.org/2001/XMLSchema-instance",
            "nil",
          );
          if (nil === "true" || nil === "1") {
            if (child.children.length || child.textContent.trim())
              value = {
                unsupported: "A nil XML element contains a value.",
              };
            else value = null;
          } else if (child.children.length)
            value = {
              unsupported:
                "Selected XML children must contain scalar text.",
            };
          else value = child.textContent;
          ROW.put(
            row,
            key,
            own(row, key)
              ? { unsupported: "Repeated selected XML child “" + key + "”." }
              : value,
          );
        }
        return row;
      });
      return good(infer(rows), rows);
    }
    function readOnlyQuery(sql) {
      const clean = sql
        .replace(/'(?:''|[^'])*'/g, "''")
        .replace(/--[^\n]*/g, "")
        .trim();
      if (
        !/^SELECT\b/i.test(clean) ||
        /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA|COPY|INSTALL|LOAD|MERGE)\b/i.test(
          clean,
        ) ||
        clean.replace(/;\s*$/, "").includes(";")
      )
        throw Error("Use one read-only SELECT statement.");
      return clean;
    }
    function typedParameters(parameters) {
      const names = new Set();
      return (parameters || []).map((p) => {
        if (!/^[A-Za-z_]\w*$/.test(p.name) || names.has(p.name))
          throw Error("Parameter names must be simple and unique.");
        names.add(p.name);
        if (p.required && (p.value === "" || p.value == null))
          throw Error("Parameter " + p.name + " is required.");
        return convert(p.value, {
          name: p.name,
          type: p.type,
          nullable: !p.required,
        });
      });
    }
    function request(settings) {
      const url = new URL(settings.endpoint);
      if (!["https:", "http:"].includes(url.protocol))
        throw Error("Use an HTTP or HTTPS endpoint.");
      if (
        url.protocol === "http:" &&
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
        throw Error("Use HTTPS for a non-loopback endpoint.");
      if (url.username || url.password)
        throw Error(
          "Use a credential reference instead of URL credentials.",
        );
      for (const pair of settings.queryParams || [])
        if (pair.name) url.searchParams.append(pair.name, pair.value);
      const headers = [];
      for (const header of settings.headers || []) {
        if (!header.name) continue;
        if (
          !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header.name) ||
          /[\r\n]/.test(header.value)
        )
          throw Error("Invalid HTTP header.");
        if (
          /^(authorization|proxy-authorization|cookie)$/i.test(header.name)
        )
          throw Error(
            "Use a credential reference for authentication headers.",
          );
        headers.push(header);
      }
      for (const key of ["connectTimeout", "readTimeout"])
        if (
          !Number.isInteger(Number(settings[key])) ||
          Number(settings[key]) <= 0
        )
          throw Error("HTTP timeouts must be positive milliseconds.");
      return (
        "GET " +
        url.href +
        "\n" +
        headers.map((h) => h.name + ": " + h.value).join("\n") +
        (settings.credentialRef
          ? "\nCredential reference: " + settings.credentialRef
          : "")
      );
    }
    function source(configuration, text, Parser, full = false) {
      const format = configuration.format;
      if (format === "JSON") return json(text, configuration.member || "", full);
      if (format === "XML") return xml(text, configuration, Parser, full);
      if (format === "HTTP JSON") {
        request(configuration);
        if (
          !Number.isInteger(Number(configuration.status)) ||
          Number(configuration.status) < 200 ||
          Number(configuration.status) >= 300
        )
          throw Error(
            "HTTP response status " +
              configuration.status +
              " is not successful.",
          );
        if (
          !/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|\s*$)/i.test(
            configuration.contentType,
          )
        )
          throw Error("Expected a JSON response content type.");
        if (!text.trim())
          throw Error("A successful HTTP response has no body.");
        return json(text, configuration.member || "", full);
      }
      if (format === "JDBC") {
        if (configuration.readMode === "query") {
          const clean = readOnlyQuery(configuration.query);
          const values = typedParameters(configuration.parameters);
          if ((clean.match(/\?/g) || []).length !== values.length)
            throw Error(
              "Declare one parameter value for each ? in the source query.",
            );
        } else if (!/^[A-Za-z_]\w*$/.test(configuration.table || ""))
          throw Error("Select or enter a valid source table.");
        return json(text, configuration.member || "", full);
      }
      throw Error("Select a supported source format.");
    }
    function mappings(columns) {
      return columns.map((column, index) => ({
        include: !column.nested,
        source: column.name,
        name: column.name.replace(/^\{[^}]*\}/, "") || "Column" + (index + 1),
        type: column.type,
        nullable: column.nullable,
        trim: false,
        emptyAsNull: false,
        defaultEnabled: false,
        defaultValue: "",
        min: "",
        max: "",
        minLength: "",
        maxLength: "",
        allowed: [],
      }));
    }
    const { limits, reserveGenerated, map, transform, validate, join, joinIndex } = transforms({ validateSchema, L, copy, ROW, convert, constraint, issue, types, good });
    function xmlEscape(value) {
      // XML 1.0 cannot represent these characters, escaped or not.
      const invalid = String(value).match(
        /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/,
      );
      if (invalid)
        throw Error(
          "XML cannot contain the control character U+" +
            invalid[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0") +
            ".",
        );
      return String(value).replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&apos;",
          })[c],
      );
    }
    function serialize(table, settings) {
      if (!table.ok)
        throw Error("Prepare a valid result before serializing output.");
      const columns = table.columns;
      if (settings.format === "CSV") {
        const delimiter = settings.delimiter ?? ",",
          quote = settings.quote ?? '"';
        if (
          delimiter.length !== 1 ||
          quote.length !== 1 ||
          delimiter === quote ||
          /[\r\n]/.test(delimiter + quote)
        )
          throw Error(
            "CSV delimiter and quote must be different single characters.",
          );
        const token = settings.nullToken ?? "\\N";
        if (
          typeof token !== "string" ||
          token.includes(delimiter) ||
          token.includes(quote) ||
          /[\r\n]/.test(token)
        )
          throw Error(
            "CSV null token must not contain the delimiter, quote character, or a line break.",
          );
        const cell = (value) => {
          if (value == null) {
            if (!token)
              throw Error(
                "Configure a null token before exporting null values.",
              );
            return token;
          }
          return (
            quote +
            String(value)
              .split(quote)
              .join(quote + quote) +
            quote
          );
        };
        const records = [];
        if (settings.header !== false)
          records.push(columns.map((c) => cell(c.name)).join(delimiter));
        for (const row of table.rows)
          records.push(
            columns.map((c) => cell(ROW.get(row, c.name))).join(delimiter),
          );
        return records.join(settings.lineEnding === "CRLF" ? "\r\n" : "\n");
      }
      if (settings.format === "JSON")
        return JSON.stringify(
          table.rows.map((row) =>
            Object.fromEntries(
              columns.map((c) => [c.name, ROW.get(row, c.name) ?? null]),
            ),
          ),
          (key, value) => {
            if (typeof value === "number" && !Number.isFinite(value))
              throw Error("Cannot export a non-finite JSON number.");
            return value;
          },
          settings.pretty === false ? 0 : 2,
        );
      if (settings.format === "XML") {
        const valid = (name) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name);
        if (
          !valid(settings.rootName) ||
          !valid(settings.rowName) ||
          columns.some((c) => !valid(c.name))
        )
          throw Error("Use valid XML root, row, and output element names.");
        const ns = settings.namespaceURI
          ? ' xmlns="' + xmlEscape(settings.namespaceURI) + '"'
          : "";
        return (
          '<?xml version="1.0" encoding="UTF-8"?>\n<' +
          settings.rootName +
          ns +
          ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n' +
          table.rows
            .map(
              (row) =>
                "  <" +
                settings.rowName +
                ">" +
                columns
                  .map((c) =>
                    ROW.get(row, c.name) == null
                      ? "<" + c.name + ' xsi:nil="true"/>'
                      : "<" +
                        c.name +
                        ">" +
                        xmlEscape(ROW.get(row, c.name)) +
                        "</" +
                        c.name +
                        ">",
                  )
                  .join("") +
                "</" +
                settings.rowName +
                ">",
            )
            .join("\n") +
          "\n</" +
          settings.rootName +
          ">"
        );
      }
      if (settings.format === "JDBC") {
        if (settings.mode !== "APPEND")
          throw Error(
            "JDBC output supports APPEND to an existing table only.",
          );
        if (
          !/^[A-Za-z_]\w*$/.test(settings.table || "") ||
          (settings.schema && !/^[A-Za-z_]\w*$/.test(settings.schema))
        )
          throw Error("Choose a valid destination schema and table.");
        const metadata = settings.destinationColumns || [];
        validateSchema(metadata);
        for (const column of columns) {
          const target = metadata.find((c) => c.name === column.name);
          if (!target)
            throw Error(
              "Destination column “" + column.name + "” is unknown.",
            );
          if (target.type !== column.type)
            throw Error(
              "Destination type differs for " + column.name + ".",
            );
          if (target.generated)
            throw Error(
              "Do not map a generated destination column: " +
                column.name +
                ".",
            );
          for (let i = 0; i < table.rows.length; i++)
            try {
              const value = convert(
                ROW.get(table.rows[i], column.name),
                target,
              );
              constraint(value, target);
            } catch (error) {
              throw Error(
                "Destination record " +
                  (i + 1) +
                  ", " +
                  column.name +
                  ": " +
                  error.message,
              );
            }
        }
        for (const target of metadata)
          if (
            !columns.some((c) => c.name === target.name) &&
            !target.nullable &&
            !target.generated &&
            !target.hasDefault
          )
            throw Error(
              "Required destination column “" +
                target.name +
                "” is not mapped.",
            );
        const target =
          (settings.schema ? '"' + settings.schema + '".' : "") +
          '"' +
          settings.table +
          '"';
        return (
          "BEGIN TRANSACTION\nINSERT INTO " +
          target +
          " (" +
          columns
            .map((c) => '"' + c.name.replace(/"/g, '""') + '"')
            .join(", ") +
          ") VALUES (" +
          columns.map(() => "?").join(", ") +
          ");\n" +
          table.rows.length +
          " parameter sets prepared\nCOMMIT only after all rows succeed; otherwise ROLLBACK.\nNo database writes were executed."
        );
      }
      throw Error("Select an output format.");
    }
    const api = {
      types,
      copy,
      own,
      failure,
      good,
      convert,
      constraint,
      validateSchema,
      schemaFromDefinition,
      infer,
      json,
      xml,
      readOnlyQuery,
      typedParameters,
      request,
      source,
      mappings,
      limits,
      reserveGenerated,
      map,
      transform,
      validate,
      join,
    joinIndex,
      serialize,
      xmlEscape,
    };
    root.UnifyConfig = api;
  }

  function sql(root) {
    "use strict";
    const CF = root.UnifyConfig;
    const ROW = root.UnifyRow,
      L = ROW.LINEAGE;
    function tokens(sql) {
      const out = [];
      let i = 0;
      while (i < sql.length) {
        const c = sql[i];
        if (/\s/.test(c)) {
          i++;
          continue;
        }
        if (sql.slice(i, i + 2) === "--") {
          while (i < sql.length && sql[i] !== "\n") i++;
          continue;
        }
        if (sql.slice(i, i + 2) === "/*") {
          const end = sql.indexOf("*/", i + 2);
          if (end < 0) throw Error("Unterminated SQL comment.");
          i = end + 2;
          continue;
        }
        if (c === "'" || c === '"') {
          const quote = c,
            start = i++;
          let text = "",
            closed = false;
          while (i < sql.length) {
            if (sql[i] === quote) {
              if (sql[i + 1] === quote) {
                text += quote;
                i += 2;
                continue;
              }
              i++;
              closed = true;
              break;
            }
            text += sql[i++];
          }
          if (!closed)
            throw Error("Unterminated SQL string or identifier.");
          out.push({
            type: quote === "'" ? "literal" : "identifier",
            value: text,
            pos: start,
            end: i,
          });
          continue;
        }
        const number = sql
          .slice(i)
          .match(/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/);
        if (number) {
          out.push({
            type: "literal",
            value: Number(number[0]),
            numericType: /[.eE]/.test(number[0]) ? "DOUBLE" : "INT32",
            pos: i,
            end: i + number[0].length,
          });
          i += number[0].length;
          continue;
        }
        const word = sql.slice(i).match(/^[A-Za-z_]\w*/);
        if (word) {
          out.push({
            type: "word",
            value: word[0],
            pos: i,
            end: i + word[0].length,
          });
          i += word[0].length;
          continue;
        }
        const op = sql
          .slice(i)
          .match(/^(?:<=|>=|<>|!=|\|\||[(),.;?+\-*/=<>])/);
        if (op) {
          out.push({
            type: "symbol",
            value: op[0],
            pos: i,
            end: i + op[0].length,
          });
          i += op[0].length;
          continue;
        }
        throw Error(
          "Unsupported SQL character at position " + (i + 1) + ".",
        );
      }
      return out;
    }
    function parse(sql, parameters = []) {
      const ts = tokens(sql);
      let p = 0,
        paramCount = 0;
      const is = (value) =>
        ts[p]?.type !== "literal" &&
        ts[p]?.type !== "identifier" &&
        String(ts[p]?.value).toUpperCase() === value;
      const take = (value) => {
        if (is(value)) {
          p++;
          return true;
        }
        return false;
      };
      const expect = (value) => {
        if (!take(value))
          throw Error(
            "Expected " +
              value +
              " near " +
              (ts[p]?.value ?? "end of query") +
              ".",
          );
      };
      const identifier = () => {
        const t = ts[p++];
        if (!t || !["word", "identifier"].includes(t.type))
          throw Error("Expected a dataset, field, or alias.");
        return t.value;
      };
      function primary() {
        const t = ts[p];
        if (!t) throw Error("Incomplete expression.");
        if (t.type === "literal") {
          p++;
          return { kind: "literal", value: t.value, numericType: t.numericType };
        }
        if (take("?")) {
          if (paramCount >= parameters.length)
            throw Error("Supply a typed value for every ? parameter.");
          return { kind: "literal", value: parameters[paramCount++] };
        }
        if (take("NULL")) return { kind: "literal", value: null };
        if (take("TRUE")) return { kind: "literal", value: true };
        if (take("FALSE")) return { kind: "literal", value: false };
        if (take("(")) {
          const n = expression();
          expect(")");
          return n;
        }
        if (take("-")) {
          const node = primary();
          if (node.numericType === "INT32" && node.value === 2147483648)
            return { ...node, value: -2147483648 };
          return { kind: "unary", op: "-", node };
        }
        if (take("+")) return { kind: "unary", op: "+", node: primary() };
        // As in standard SQL, NOT applies to a whole comparison
        // (NOT a > 1 is NOT (a > 1)) and binds tighter than AND and OR.
        if (take("NOT"))
          return { kind: "unary", op: "NOT", node: expression(3) };
        if (take("*")) return { kind: "star" };
        if (take("CASE")) {
          const cases = [];
          while (take("WHEN")) {
            const when = expression();
            expect("THEN");
            const then = expression();
            cases.push({ when, then });
          }
          let otherwise = { kind: "literal", value: null };
          if (take("ELSE")) otherwise = expression();
          expect("END");
          return { kind: "case", cases, otherwise };
        }
        const name = identifier();
        if (take("(")) {
          if (name.toUpperCase() === "CAST") {
            const node = expression();
            expect("AS");
            const type = identifier().toUpperCase();
            expect(")");
            return {
              kind: "cast",
              node,
              type:
                {
                  INTEGER: "INT32",
                  INT: "INT32",
                  REAL: "DOUBLE",
                  VARCHAR: "STRING",
                  TEXT: "STRING",
                  BOOL: "BOOLEAN",
                }[type] || type,
            };
          }
          const args = [];
          if (!take(")")) {
            do {
              args.push(expression());
            } while (take(","));
            expect(")");
          }
          return { kind: "call", name: name.toUpperCase(), args };
        }
        if (take(".")) {
          if (take("*")) return { kind: "star", alias: name };
          return { kind: "ref", alias: name, name: identifier() };
        }
        return { kind: "ref", name };
      }
      function expression(min = 0) {
        let node = primary();
        while (p < ts.length) {
          let op = String(ts[p].value).toUpperCase();
          if (ts[p].type === "literal" || ts[p].type === "identifier")
            break;
          const precedence = {
            OR: 1,
            AND: 2,
            "=": 3,
            "!=": 3,
            "<>": 3,
            "<": 3,
            ">": 3,
            "<=": 3,
            ">=": 3,
            IS: 3,
            "||": 4,
            "+": 5,
            "-": 5,
            "*": 6,
            "/": 6,
          }[op];
          if (!precedence || precedence < min) break;
          p++;
          if (op === "IS") {
            const negate = take("NOT");
            expect("NULL");
            node = { kind: "isnull", node, negate };
            continue;
          }
          const right = expression(precedence + 1);
          node = { kind: "binary", op, left: node, right };
        }
        return node;
      }
      function table() {
        const name = identifier();
        let alias = name;
        if (take("AS")) alias = identifier();
        else if (
          ts[p] &&
          ["word", "identifier"].includes(ts[p].type) &&
          ![
            "INNER",
            "LEFT",
            "RIGHT",
            "FULL",
            "JOIN",
            "WHERE",
            "GROUP",
            "HAVING",
            "ORDER",
            "LIMIT",
            "UNION",
          ].includes(String(ts[p].value).toUpperCase())
        )
          alias = identifier();
        return { name, alias };
      }
      expect("SELECT");
      const distinct = take("DISTINCT"),
        select = [];
      do {
        const node = expression();
        let alias;
        if (take("AS")) alias = identifier();
        select.push({ node, alias });
      } while (take(","));
      expect("FROM");
      const from = table(),
        joins = [];
      while (
        is("JOIN") ||
        is("INNER") ||
        is("LEFT") ||
        is("RIGHT") ||
        is("FULL")
      ) {
        let type = "INNER";
        if (!is("JOIN")) {
          type = String(ts[p++].value).toUpperCase();
          take("OUTER");
        }
        expect("JOIN");
        const target = table();
        expect("ON");
        joins.push({ ...target, type, on: expression() });
      }
      const where = take("WHERE") ? expression() : null,
        group = [];
      if (take("GROUP")) {
        expect("BY");
        do {
          group.push(expression());
        } while (take(","));
      }
      const having = take("HAVING") ? expression() : null,
        order = [];
      if (take("ORDER")) {
        expect("BY");
        do {
          const node = expression();
          const desc = take("DESC");
          if (!desc) take("ASC");
          order.push({ node, desc });
        } while (take(","));
      }
      let limit;
      if (take("LIMIT")) {
        const value = ts[p++];
        if (
          value?.type !== "literal" ||
          !Number.isInteger(value.value) ||
          value.value < 0
        )
          throw Error("LIMIT must be a non-negative integer.");
        limit = value.value;
      }
      take(";");
      if (p !== ts.length)
        throw Error(
          "Unsupported or trailing SQL near " +
            ts[p].value +
            ". The local preview supports SELECT, joins, expressions, filters, grouping, ordering, and LIMIT.",
        );
      if (paramCount !== parameters.length)
        throw Error("Parameter count does not match the query.");
      return {
        select,
        distinct,
        from,
        joins,
        where,
        group,
        having,
        order,
        limit,
      };
    }
    function query(sql, resolve, parameters = [], context) {
      const plan = parse(sql, parameters),
        metadata = {},
        nullableAliases = new Set();
      const table = (reference) => {
        if (metadata[reference.alias])
          throw Error("Duplicate SQL alias “" + reference.alias + "”.");
        const t = resolve(reference.name);
        if (!t?.ok)
          throw Error(
            t?.issues?.[0]?.message ||
              "Unknown dataset “" + reference.name + "”.",
          );
        metadata[reference.alias] = t;
        return t;
      };
      const base = table(plan.from);
      let unmatched = 0;
      let contexts = base.rows.map((row) => ({ [plan.from.alias]: row }));
      const locate = (node) => {
        if (node.alias) {
          const t = metadata[node.alias];
          if (!t) throw Error("Unknown SQL alias “" + node.alias + "”.");
          const c = t.columns.find((c) => c.name === node.name);
          if (!c)
            throw Error(
              "Unknown field “" + node.alias + "." + node.name + "”.",
            );
          return { alias: node.alias, column: c };
        }
        const matches = Object.entries(metadata).filter(([, t]) =>
          t.columns.some((c) => c.name === node.name),
        );
        if (matches.length !== 1)
          throw Error(
            matches.length
              ? "Ambiguous field “" + node.name + "”."
              : "Unknown field “" + node.name + "”.",
          );
        return {
          alias: matches[0][0],
          column: matches[0][1].columns.find((c) => c.name === node.name),
        };
      };
      const aggregateNames = new Set(["COUNT", "SUM", "AVG", "MIN", "MAX"]);
      const children = (node) =>
        node.kind === "binary"
          ? [node.left, node.right]
          : node.kind === "case"
            ? [
                ...node.cases.flatMap((branch) => [
                  branch.when,
                  branch.then,
                ]),
                node.otherwise,
              ]
            : node.args || (node.node ? [node.node] : []);
      const isAggregate = (node) =>
        !!node &&
        ((node.kind === "call" && aggregateNames.has(node.name)) ||
          children(node).some(isAggregate));
      function checkedNumber(node, value) {
        if (!Number.isFinite(value))
          throw Error("Non-finite arithmetic result.");
        if (typeOf(node) === "INT32" && (value < -2147483648 || value > 2147483647))
          throw Error("Value is outside the INT32 range.");
        return value;
      }
      function evaluate(node, row, group) {
        if (node.kind === "literal") return node.value;
        if (node.kind === "ref") {
          const ref = locate(node);
          return ROW.get(row?.[ref.alias], node.name) ?? null;
        }
        if (node.kind === "cast")
          return CF.convert(evaluate(node.node, row, group), {
            type: node.type,
            nullable: true,
          });
        if (node.kind === "isnull")
          return node.negate
            ? evaluate(node.node, row, group) !== null
            : evaluate(node.node, row, group) === null;
        if (node.kind === "case") {
          for (const branch of node.cases)
            if (evaluate(branch.when, row, group) === true)
              return evaluate(branch.then, row, group);
          return evaluate(node.otherwise, row, group);
        }
        if (node.kind === "unary") {
          const value = evaluate(node.node, row, group);
          if (value == null) return null;
          if (node.op === "NOT") {
            if (typeof value !== "boolean")
              throw Error("NOT requires BOOLEAN.");
            return !value;
          }
          if (typeof value !== "number")
            throw Error("Arithmetic requires numeric inputs.");
          return checkedNumber(node, node.op === "-" ? -value : value);
        }
        if (node.kind === "binary") {
          const a = evaluate(node.left, row, group),
            b = evaluate(node.right, row, group),
            op = node.op;
          if (op === "AND" || op === "OR") {
            if (
              (a !== null && typeof a !== "boolean") ||
              (b !== null && typeof b !== "boolean")
            )
              throw Error("Boolean operators require BOOLEAN inputs.");
            return op === "AND"
              ? a === false || b === false
                ? false
                : a === null || b === null
                  ? null
                  : true
              : a === true || b === true
                ? true
                : a === null || b === null
                  ? null
                  : false;
          }
          if (a == null || b == null) return null;
          if (op === "||") return String(a) + String(b);
          if (["=", "!=", "<>", "<", ">", "<=", ">="].includes(op)) {
            if (typeof a !== typeof b)
              throw Error("Comparison types differ; use CAST explicitly.");
            return {
              "=": () => a === b,
              "!=": () => a !== b,
              "<>": () => a !== b,
              "<": () => a < b,
              ">": () => a > b,
              "<=": () => a <= b,
              ">=": () => a >= b,
            }[op]();
          }
          if (typeof a !== "number" || typeof b !== "number")
            throw Error("Arithmetic requires numeric fields.");
          if (op === "/" && b === 0) throw Error("Division by zero.");
          const value = {
            "+": () => a + b,
            "-": () => a - b,
            "*": () => a * b,
            "/": () => a / b,
          }[op]();
          return checkedNumber(node, value);
        }
        if (node.kind === "call") {
          if (["COUNT", "SUM", "AVG", "MIN", "MAX"].includes(node.name)) {
            if (!group)
              throw Error("Aggregate used outside an aggregate result.");
            if (node.args.length !== 1)
              throw Error(node.name + " requires one argument.");
            if (node.name === "COUNT" && node.args[0].kind === "star")
              return group.length;
            const values = group
              .map((r) => evaluate(node.args[0], r))
              .filter((v) => v !== null);
            if (node.name === "COUNT") return values.length;
            if (!values.length) return null;
            if (
              ["SUM", "AVG"].includes(node.name) &&
              values.some((v) => typeof v !== "number")
            )
              throw Error(node.name + " requires numeric values.");
            return node.name === "SUM"
              ? checkedNumber(node, values.reduce((a, b) => a + b, 0))
              : node.name === "AVG"
                ? checkedNumber(node, values.reduce((a, b) => a + b, 0) / values.length)
                : values.reduce((a, b) =>
                    node.name === "MIN" ? (a < b ? a : b) : a > b ? a : b,
                  );
          }
          const values = node.args.map((n) => evaluate(n, row, group));
          if (node.name === "COALESCE")
            return values.find((v) => v !== null) ?? null;
          if (node.name === "NULLIF") {
            if (values.length !== 2)
              throw Error("NULLIF requires two arguments.");
            return values[0] === values[1] ? null : values[0];
          }
          // validateExpression admits only supported functions, and every
          // clause is validated before it is evaluated, so this is TRIM,
          // LOWER, UPPER or LENGTH.
          if (values.length !== 1)
            throw Error(node.name + " requires one argument.");
          const value = values[0];
          if (value == null) return null;
          if (typeof value !== "string")
            throw Error(node.name + " requires STRING.");
          return node.name === "TRIM"
            ? value.replace(/^ +| +$/g, "")
            : node.name === "LOWER"
              ? value.replace(/[A-Z]/g, (c) => c.toLowerCase())
              : node.name === "UPPER"
                ? value.replace(/[a-z]/g, (c) => c.toUpperCase())
                : Array.from(value).length;
        }
      }
      function commonType(nodes) {
        const types = new Set(nodes.map(typeOf).filter(Boolean));
        if (types.size > 1) {
          if ([...types].every((t) => numeric.includes(t))) return "DOUBLE";
          throw Error("Expression types differ. Use CAST explicitly.");
        }
        return types.values().next().value || "STRING";
      }
      function typeOf(node) {
        if (node.numericType) return node.numericType;
        if (node.kind === "ref") return locate(node).column.type;
        if (node.kind === "literal")
          return node.value === null
            ? null
            : typeof node.value === "boolean"
              ? "BOOLEAN"
              : typeof node.value === "number"
                ? Number.isInteger(node.value)
                  ? "INT32"
                  : "DOUBLE"
                : "STRING";
        if (node.kind === "cast") return node.type;
        if (
          node.kind === "isnull" ||
          (node.kind === "unary" && node.op === "NOT") ||
          (node.kind === "binary" &&
            ["=", "!=", "<>", "<", ">", "<=", ">=", "AND", "OR"].includes(
              node.op,
            ))
        )
          return "BOOLEAN";
        if (node.kind === "binary")
          return node.op === "||"
            ? "STRING"
            : node.op === "/" ||
                typeOf(node.left) === "DOUBLE" ||
                typeOf(node.right) === "DOUBLE"
              ? "DOUBLE"
              : "INT32";
        if (node.kind === "unary") return typeOf(node.node);
        if (node.kind === "case") {
          return commonType([...node.cases.map((c) => c.then), node.otherwise]);
        }
        if (node.kind === "call") {
          if (["COUNT", "LENGTH"].includes(node.name)) return "INT32";
          if (node.name === "AVG") return "DOUBLE";
          if (node.name === "COALESCE")
            return commonType(node.args);
          if (["SUM", "MIN", "MAX", "NULLIF"].includes(node.name))
            return typeOf(node.args[0]);
          return "STRING";
        }
      }
      function requireType(node, allowed, message) {
        const type = typeOf(node);
        if (type && !allowed.includes(type)) throw Error(message);
      }
      const numeric = ["INT32", "DOUBLE"];
      function predicate(node, clause) {
        requireType(node, ["BOOLEAN"], clause + " requires BOOLEAN.");
      }
      function validateExpression(node) {
        if (node.kind === "literal" && typeof node.value === "number")
          checkedNumber(node, node.value);
        if (
          node.kind === "call" &&
          ![
            "COUNT",
            "SUM",
            "AVG",
            "MIN",
            "MAX",
            "TRIM",
            "LOWER",
            "UPPER",
            "LENGTH",
            "COALESCE",
            "NULLIF",
          ].includes(node.name)
        )
          throw Error("Unsupported function " + node.name + ".");
        // * stands for whole records: it is valid only as SELECT * (expanded
        // to fields before this check) and as COUNT(*), never as a value.
        if (
          node.kind === "call" &&
          node.name === "COUNT" &&
          node.args.length === 1 &&
          node.args[0].kind === "star"
        )
          return;
        if (node.kind === "star")
          throw Error("Use * only in SELECT * or COUNT(*).");
        if (node.kind === "ref") locate(node);
        if (node.kind === "binary") {
          validateExpression(node.left);
          validateExpression(node.right);
          if (["+", "-", "*", "/"].includes(node.op)) {
            for (const operand of [node.left, node.right])
              requireType(operand, numeric, "Arithmetic requires numeric fields.");
          } else if (["AND", "OR"].includes(node.op)) {
            predicate(node.left, node.op);
            predicate(node.right, node.op);
          } else if (node.op !== "||") {
            const a = typeOf(node.left), b = typeOf(node.right);
            if (a && b && a !== b && !(numeric.includes(a) && numeric.includes(b)))
              throw Error("Comparison types differ; use CAST explicitly.");
          }
        }
        if (node.node) validateExpression(node.node);
        if (node.kind === "unary") {
          if (node.op === "NOT") predicate(node.node, "NOT");
          else requireType(node.node, numeric, "Arithmetic requires numeric inputs.");
        }
        if (node.args) {
          node.args.forEach(validateExpression);
          const { name, args } = node;
          if (name === "NULLIF") {
            if (args.length !== 2) throw Error("NULLIF requires two arguments.");
            commonType(args);
          } else if (name === "COALESCE") {
            if (!args.length) throw Error("COALESCE requires an argument.");
            commonType(args);
          } else {
            if (args.length !== 1) throw Error(name + " requires one argument.");
            if (["AVG", "SUM"].includes(name))
              requireType(args[0], numeric, name + " requires numeric values.");
            if (["TRIM", "LOWER", "UPPER", "LENGTH"].includes(name))
              requireType(args[0], ["STRING"], name + " requires STRING.");
          }
        }
        if (node.kind === "case") {
          node.cases.forEach((c) => {
            validateExpression(c.when);
            predicate(c.when, "WHEN");
            validateExpression(c.then);
          });
          validateExpression(node.otherwise);
          typeOf(node);
        }
      }
      // FR032: a join condition is one or more equality key pairs, each
      // comparing a field of the joined dataset with a field of an earlier
      // one, combined with AND. Other conditions are outside the profile.
      function checkEqualityKeys(node, joinAlias, prior) {
        if (node?.kind === "binary" && node.op === "AND") {
          checkEqualityKeys(node.left, joinAlias, prior);
          checkEqualityKeys(node.right, joinAlias, prior);
          return;
        }
        const sides =
          node?.kind === "binary" &&
          node.op === "=" &&
          node.left.kind === "ref" &&
          node.right.kind === "ref"
            ? [locate(node.left).alias, locate(node.right).alias]
            : null;
        if (
          !sides ||
          !(
            (sides[0] === joinAlias && prior.includes(sides[1])) ||
            (sides[1] === joinAlias && prior.includes(sides[0]))
          )
        )
          throw Error(
            "Join conditions must be equality key pairs between the joined dataset and an earlier one, such as a.key = b.key, combined with AND.",
          );
      }
      // Checked before any record is joined or filtered, so the message
      // does not depend on whether the sample has rows.
      if (
        (plan.where && isAggregate(plan.where)) ||
        plan.joins.some((join) => isAggregate(join.on)) ||
        plan.group.some(isAggregate)
      )
        throw Error(
          "Aggregates are not allowed in WHERE, JOIN keys, or GROUP BY.",
        );
      for (const join of plan.joins) {
        const prior = Object.keys(metadata),
          right = table(join);
        validateExpression(join.on);
        checkEqualityKeys(join.on, join.alias, prior);
        const output = [],
          seen = new Set();
        const emit = (row) => {
          CF.reserveGenerated(context);
          output.push(row);
          CF.limits(context, output);
        };
        const nulls = Object.fromEntries(prior.map((alias) => [alias, null]));
        if (join.type === "RIGHT") {
          // FR028 order: traverse right records, emitting left matches in
          // left encounter order.
          const matchedLeft = new Set();
          right.rows.forEach((row) => {
            let matched = false;
            contexts.forEach((left, j) => {
              CF.limits(context);
              const candidate = { ...left, [join.alias]: row };
              if (evaluate(join.on, candidate) === true) {
                matched = true;
                matchedLeft.add(j);
                emit(candidate);
              }
            });
            if (!matched) emit({ ...nulls, [join.alias]: row });
          });
          unmatched += contexts.length - matchedLeft.size;
        } else {
          for (const left of contexts) {
            let matched = false;
            for (let i = 0; i < right.rows.length; i++) {
              CF.limits(context);
              const candidate = { ...left, [join.alias]: right.rows[i] };
              if (evaluate(join.on, candidate) === true) {
                matched = true;
                seen.add(i);
                emit(candidate);
              }
            }
            if (!matched) {
              unmatched++;
              if (["LEFT", "FULL"].includes(join.type))
                emit({ ...left, [join.alias]: null });
            }
          }
          if (join.type === "FULL")
            right.rows.forEach((row, i) => {
              if (!seen.has(i)) emit({ ...nulls, [join.alias]: row });
            });
        }
        contexts = output;
      }
      // Validated before filtering, so the error reported does not depend
      // on whether the sample has rows.
      if (plan.where) {
        validateExpression(plan.where);
        predicate(plan.where, "WHERE");
        contexts = contexts.filter(
          (row) => evaluate(plan.where, row) === true,
        );
      }
      const selected = [];
      for (const entry of plan.select) {
        if (entry.node.kind === "star") {
          const aliases = entry.node.alias
            ? [entry.node.alias]
            : Object.keys(metadata);
          for (const alias of aliases) {
            if (!metadata[alias])
              throw Error("Unknown SQL alias " + alias + ".");
            for (const column of metadata[alias].columns)
              selected.push({
                node: { kind: "ref", alias, name: column.name },
                alias: column.name,
              });
          }
        } else
          selected.push({
            ...entry,
            alias: entry.alias || entry.node.name,
          });
      }
      for (const entry of selected) {
        validateExpression(entry.node);
        if (!entry.alias) throw Error("Give the expression an AS alias.");
      }
      if (new Set(selected.map((s) => s.alias)).size !== selected.length)
        throw Error("Duplicate output columns; use explicit AS aliases.");
      if (plan.having) plan.having = expandOutputAliases(plan.having);
      for (const sort of plan.order)
        sort.node = expandOutputAliases(sort.node);
      for (const clause of [
        plan.having,
        ...plan.group,
        ...plan.order.map((sort) => sort.node),
      ])
        if (clause) validateExpression(clause);
      if (plan.having) predicate(plan.having, "HAVING");
      const aggregated =
        selected.some((s) => isAggregate(s.node)) ||
        plan.group.length > 0 ||
        plan.having;
      // Compare resolved references, so key and s.key denote the same grouping field.
      // Like expandOutputAliases, it copies a node, its arrays and objects
      // recursively and returns any other value unchanged.
      function canonical(node) {
        if (!node || typeof node !== "object") return node;
        if (Array.isArray(node)) return node.map(canonical);
        if (node.kind === "ref") {
          const ref = locate(node);
          return { kind: "ref", alias: ref.alias, name: ref.column.name };
        }
        return Object.fromEntries(
          Object.entries(node).map(([key, value]) => [
            key,
            canonical(value),
          ]),
        );
      }
      const groupKeys = plan.group.map((node) =>
        JSON.stringify(canonical(node)),
      );
      function validateGrouped(node) {
        if (
          node.kind === "literal" ||
          groupKeys.includes(JSON.stringify(canonical(node)))
        )
          return;
        if (node.kind === "call" && aggregateNames.has(node.name)) {
          if (node.args.some(isAggregate))
            throw Error("Nested aggregate functions are not supported.");
          return;
        }
        if (node.kind === "ref")
          throw Error(
            "Non-aggregate selected fields must appear in GROUP BY.",
          );
        children(node).forEach(validateGrouped);
      }
      function expandOutputAliases(node) {
        if (!node || typeof node !== "object") return node;
        if (Array.isArray(node)) return node.map(expandOutputAliases);
        if (node.kind === "ref" && !node.alias) {
          const output = selected.find(
            (entry) => entry.alias === node.name,
          );
          if (output) return output.node;
        }
        return Object.fromEntries(
          Object.entries(node).map(([key, value]) => [
            key,
            expandOutputAliases(value),
          ]),
        );
      }
      if (aggregated) {
        selected.forEach((entry) => validateGrouped(entry.node));
        if (plan.having) {
          plan.having = expandOutputAliases(plan.having);
          validateGrouped(plan.having);
        }
        for (const sort of plan.order) {
          sort.node = expandOutputAliases(sort.node);
          validateGrouped(sort.node);
        }
      }
      function nullable(node) {
        if (node.kind === "ref") {
          const ref = locate(node);
          return !!ref.column.nullable || nullableAliases.has(ref.alias);
        }
        if (node.kind === "literal") return node.value === null;
        if (node.kind === "isnull") return false;
        if (node.kind === "binary")
          return nullable(node.left) || nullable(node.right);
        if (node.kind === "case")
          return (
            node.cases.some((c) => nullable(c.then)) ||
            nullable(node.otherwise)
          );
        if (node.node) return nullable(node.node);
        if (node.kind === "call") {
          if (node.name === "COUNT") return false;
          if (node.name === "COALESCE") return node.args.every(nullable);
          if (["NULLIF", "SUM", "AVG", "MIN", "MAX"].includes(node.name))
            return true;
          return node.args.some(nullable);
        }
      }
      for (const join of plan.joins) {
        if (["LEFT", "FULL"].includes(join.type))
          nullableAliases.add(join.alias);
        if (["RIGHT", "FULL"].includes(join.type))
          for (const alias of Object.keys(metadata)) {
            if (alias === join.alias) break;
            nullableAliases.add(alias);
          }
      }
      const columns = selected.map((s) => ({
        name: s.alias,
        type: typeOf(s.node) || "STRING",
        nullable: nullable(s.node),
      }));
      let groups;
      if (plan.group.length) {
        const grouped = new Map();
        for (const row of contexts) {
          const key = JSON.stringify(
            plan.group.map((n) => evaluate(n, row)),
          );
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(row);
        }
        groups = [...grouped.values()];
      } else
        groups = aggregated ? [contexts] : contexts.map((row) => [row]);
      let items = [];
      for (const group of groups) {
        CF.limits(context);
        const first = group[0] || {};
        if (plan.having && evaluate(plan.having, first, group) !== true)
          continue;
        const row = { [L]: {} };
        if (aggregated) {
          row[ROW.AGGREGATE] = true;
          row[ROW.CONTRIBUTORS] = group.length;
        } else
          for (const [alias, data] of Object.entries(first))
            for (const [key, value] of Object.entries(data?.[L] || {}))
              row[L][alias + "." + key] = value;
        for (let i = 0; i < selected.length; i++) {
          const value = evaluate(
            selected[i].node,
            first,
            aggregated ? group : undefined,
          );
          ROW.put(
            row,
            selected[i].alias,
            CF.convert(value, {
              ...columns[i],
              nullable: true,
            }),
          );
        }
        items.push({ row, group, first });
      }
      if (plan.distinct) {
        const seen = new Set();
        items = items.filter((item) => {
          const key = JSON.stringify(
            columns.map((c) => ROW.get(item.row, c.name)),
          );
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }
      if (plan.order.length)
        items.sort((a, b) => {
          for (const sort of plan.order) {
            const value = (item) =>
              sort.node.kind === "ref" &&
              !sort.node.alias &&
              ownRow(item.row, sort.node.name)
                ? item.row[sort.node.name]
                : evaluate(
                    sort.node,
                    item.first,
                    aggregated ? item.group : undefined,
                  );
            const x = value(a),
              y = value(b);
            const compare =
              x === y ? 0 : x == null ? -1 : y == null ? 1 : x < y ? -1 : 1;
            if (compare) return sort.desc ? -compare : compare;
          }
          return 0;
        });
      if (plan.limit !== undefined) items = items.slice(0, plan.limit);
      const rows = items.map((i) => i.row);
      CF.limits(context, rows);
      return CF.good(columns, rows, {
        input: base.rows.length,
        unmatched: unmatched + (base.unmatched || 0),
        issues: [
          ...(base.issues || []),
          ...(unmatched ? [{
            severity: "warning",
            message: unmatched + " input records did not match a joined dataset.",
          }] : []),
        ],
        qualifications: Object.values(metadata).flatMap(
          (t) => t.qualifications || [],
        ),
      });
    }
    const ownRow = (row, key) =>
      Object.prototype.hasOwnProperty.call(row, key);
    Object.assign(CF, { query, parseQuery: parse, tokenize: tokens });
  }

  function createBundle(engine) {
    "use strict";
    const config = engine.UnifyConfig;
    function defaultOperationSettings() {
      return {
        previewLimit: 100,
        resultLimit: 100,
        maxInputRecords: 10000,
        maxGeneratedRows: 10000,
        maxPayloadBytes: 1048576,
        deadlineMs: 10000,
        policy: "fail",
        maxRejected: 0,
      };
    }
    function effectiveSettings(options = {}) {
      return {
        ...defaultOperationSettings(),
        ...options,
        resultLimit: options.resultLimit ?? options.previewLimit ?? 100,
      };
    }

    const kinds = new Set(["Pipeline", "Connection", "Provider", "Schema", "SQL query",
      "Transform", "Validation", "Mapping", "Join"]);
    const object = value => value && typeof value === "object" && !Array.isArray(value);
    const named = value => typeof value === "string" && !!value.trim();

    // Visit only structural references. Field names and user parameter keys are data.
    function visitReferences(resource, visit) {
      const body = resource.content;
      function reference(value, kind) {
        if (value) visit(value, "id", kind, value.version);
      }
      function connection(owner) {
        if (owner?.connectionId) visit(owner, "connectionId", "Connection");
      }
      for (const binding of body.bindings || body.inputBindings || []) {
        visit(binding, "providerId", "Provider", binding.providerVersion, binding.name);
        connection(binding);
        reference(binding.schemaRef, "Schema");
      }
      for (const stage of body.stages || body.preparationStages || []) {
        reference(stage.resultSchemaRef, "Schema");
        reference(stage.queryRef, "SQL query");
      }
      connection(body.output);
      reference(body.output?.providerRef, "Provider");
      reference(body.queryRef, "SQL query");
      reference(body.resultSchemaRef, "Schema");
      for (const dep of body.dependencies || []) reference(dep, dep.kind);
    }

    function references(resource, visit) {
      visitReferences(resource, (owner, field, kind, version, name) => visit(kind, owner[field], version, name));
    }

    function rewriteReferences(resource, resolve) {
      visitReferences(resource, (owner, field, kind, version, name) => {
        owner[field] = resolve(kind, owner[field], version, name);
      });
      for (const binding of resource.content.bindings || resource.content.inputBindings || []) {
        delete binding.providerSnapshot;
        delete binding.rows;
      }
    }

    function checkCredentials(key, value) {
      if (/^(password|passwd|secret|authorization|access[_-]?token|api[_-]?key|__proto__)$/i.test(key) && value ||
          /^(location|endpoint|url)$/i.test(key) &&
          /(?:password|access_token|api_key)=|:\/\/[^/\s]*:[^/\s]*@/i.test(value) ||
          /^(headers|queryParams)$/i.test(key) && Array.isArray(value) &&
          value.some(p => /^(authorization|cookie|x-api-key|api_key|access_token)$/i.test(p.name)))
        throw Error("Use credential references instead of embedded secrets.");
      return value;
    }

    function problems(bundle) {
      if (bundle?.bundleVersion !== 1 || !Array.isArray(bundle.resources) || !bundle.resources.length)
        throw Error("Expected a Unify configuration bundle, version 1.");
      const index = new Map(), issues = [], visiting = new Set(), complete = new Set();
      for (const r of bundle.resources) {
        if (!kinds.has(r?.kind) || !named(r.id) || !named(r.name) || !object(r.content))
          throw Error("Invalid configuration resource.");
        if (index.has(r.id)) issues.push("Duplicate resource identifier · " + r.id);
        const body = r.content;
        if (r.kind === "Pipeline" && (!Array.isArray(body.stages) || !body.stages.length))
          issues.push(r.name + " has no stages.");
        if (r.kind === "Provider" && (!Number.isInteger(r.version) || r.version < 1 ||
            r.version !== body.version || body.id !== r.id || !Array.isArray(body.columns) ||
            !Array.isArray(body.parameters) || !Array.isArray(body.dependencies)))
          issues.push("Invalid provider contract for " + r.name);
        if (r.kind === "Connection" && (body.id !== r.id || !named(body.connector)))
          issues.push("Invalid connection for " + r.name);
        for (const stage of body.stages || body.preparationStages || [])
          if (!named(stage?.id) || !named(stage.name) || !named(stage.kind))
            issues.push("Invalid stage in " + r.name);
        for (const binding of body.bindings || body.inputBindings || [])
          if (!named(binding?.id) || !named(binding.name) || !Number.isInteger(binding.providerVersion) ||
              !object(binding.parameters)) issues.push("Invalid input binding in " + r.name);
        index.set(r.id, r);
      }
      function visit(r) {
        if (complete.has(r.id)) return;
        if (visiting.has(r.id)) {
          issues.push("Circular dependency at " + r.name);
          return;
        }
        visiting.add(r.id);
        references(r, (kind, id, version, binding) => {
          const dep = index.get(id);
          if (!dep || dep.kind !== kind || (version != null && dep.version !== version))
            issues.push(r.name + " · missing " + (binding ? "reader " + binding : kind.toLowerCase() + " " + id) +
              (version != null ? " v" + version : ""));
          else visit(dep);
          return id;
        });
        visiting.delete(r.id);
        complete.add(r.id);
      }
      for (const r of bundle.resources) visit(r);
      return issues;
    }

    function decode(input) {
      const bundle = JSON.parse(typeof input === "string" ? input : JSON.stringify(input), checkCredentials);
      // The older demo listed catalogue provenance without exporting those
      // definitions. Only the embedded column contract was used for reading.
      if (bundle?.prototype === true && bundle.scope === "Direct pipeline bindings and connections only") {
        const ids = new Set(bundle.resources.map(r => r.id));
        for (const r of bundle.resources)
          if (r.kind === "Provider" && r.content.kind === "Reader")
            r.content.dependencies = r.content.dependencies.filter(d => ids.has(d.id));
      }
      return bundle;
    }
    function parse(input) {
      const bundle = decode(input), issues = problems(bundle);
      if (issues.length) throw Error(issues.join("\n"));
      return bundle;
    }
    function editingInputs(sql) {
      try {
        const count = (
          sql.replace(/'(?:''|[^'])*'/g, "''").match(/\?/g) || []
        ).length;
        const plan = config.parseQuery(sql, Array(count).fill(0));
        return [plan.from.name, ...plan.joins.map((j) => j.name)];
      } catch (_) {
        return [];
      }
    }
    function inputs(stage, bindings, mode = "strict") {
      if (mode === "editing" && stage.kind === "SQL query") return editingInputs(stage.sql || "");
      if (stage.kind === "Source")
        return [bindings.find(b => b.id === stage.bindingId)?.name || stage.input];
      if (stage.kind === "Join")
        return [stage.leftInput || stage.leftDataset || stage.input, stage.rightInput];
      if (stage.kind === "SQL query") {
        const plan = config.parseQuery(stage.sql, config.typedParameters(stage.parameters || []));
        return [plan.from.name, ...plan.joins.map(join => join.name)];
      }
      return [stage.input];
    }

    const api = { parse, decode, problems, inputs, editingInputs, references, rewriteReferences, named, defaultOperationSettings, effectiveSettings };
    return api;
  }

  function installEvaluator(root, bundle) {
    "use strict";
    const { UnifyCore: C, UnifyConfig: CF, UnifyCsv: CS, UnifyRow: ROW } = root;
    const { defaultOperationSettings, effectiveSettings } =
      bundle;
    function runtimeSampleKey(provider, binding) {
      return (
        provider.id +
        "@" +
        provider.version +
        ":" +
        JSON.stringify([
          binding.connectionId,
          Object.entries(binding.parameters).sort(([a], [b]) =>
            a.localeCompare(b),
          ),
        ])
      );
    }
    function compatibleConnection(connection, format) {
      return ["CSV", "JSON", "XML"].includes(format)
        ? ["CSV", "JSON", "XML", "Files"].includes(connection.connector)
        : connection.connector === format;
    }
    function defaultJoinProjection(left, right) {
      const used = new Set(left.columns.map((c) => c.name));
      return [
        ...left.columns.map((c) => ({
          side: "left",
          field: c.name,
          name: c.name,
          include: true,
        })),
        ...right.columns.map((c) => {
          // FR028: a colliding right-side name gets a visible, editable
          // suggested prefix; nothing is renamed silently.
          let name = c.name;
          while (used.has(name)) name = "right_" + name;
          used.add(name);
          return { side: "right", field: c.name, name, include: true };
        }),
      ];
    }
    function createEvaluator(state, { data: D, providerAt, definitionAt, read, Parser,
      mode = "preview", now = Date.now, signal }) {
      const execute = mode === "execute";
      if (!execute && mode !== "preview") throw Error("Invalid operation mode.");
      if (execute && typeof read !== "function") throw Error("Supply an input reader.");
      function checkCancelled() {
        if (signal?.aborted) throw Error("Operation cancelled.");
      }
      function configurationContext(options = state.pipelineSettings || state.operationSettings) {
        const settings = effectiveSettings(options);
        for (const key of [
          "previewLimit",
          "resultLimit",
          "maxInputRecords",
          "maxGeneratedRows",
          "maxPayloadBytes",
          "deadlineMs",
        ])
          if (
            !Number.isInteger(Number(settings[key])) ||
            Number(settings[key]) < 1
          )
            throw Error(key + " must be a positive integer.");
        if (Math.max(settings.previewLimit, settings.resultLimit) > 1000)
          throw Error(
            "The local preview supports at most 1,000 sampled records.",
          );
        if (
          settings.policy === "skip" &&
          (!Number.isInteger(Number(settings.maxRejected)) ||
            Number(settings.maxRejected) < 1)
        )
          throw Error(
            "Skip-record mode requires a positive rejection limit.",
          );
        return {
          settings,
          now, checkCancelled,
          deadline: now() + Number(settings.deadlineMs),
          bindingCache: new Map(),
          stageCache: new Map(),
          generated: 0,
          inputRecords: 0,
          coverage: [],
          active: new Set(),
          // Input bindings whose invalid records were skipped (AC08).
          skipped: [],
        };
      }
      function seedStageConfigurations(stages = state.stages, mainSQL = state.sql, minimumUnits = 0) {
        for (const stage of stages) {
          if (stage.kind === "SQL query" && !stage.sql)
            stage.sql =
              stage.id === "query"
                ? mainSQL
                : "SELECT * FROM " + stage.input;
          if (stage.kind === "SQL query" && !Array.isArray(stage.parameters))
            stage.parameters =
              stage.id === "query" && stage.sql.includes("?")
                ? [
                    {
                      name: "minimumUnits",
                      type: "INT32",
                      value: minimumUnits,
                      required: true,
                    },
                  ]
                : [];
          if (stage.kind === "Source" && !stage.bindingId)
            stage.bindingId = "holdings";
          if (stage.kind === "Transform" && !stage.rules)
            stage.rules =
              stage.id === "normalize"
                ? [
                    { field: "portfolio", operation: "trim" },
                    { field: "isin", operation: "trim" },
                    {
                      field: "units",
                      operation: "convert",
                      type: "INT32",
                      nullable: false,
                    },
                    {
                      field: "price",
                      operation: "convert",
                      type: "DOUBLE",
                      nullable: false,
                    },
                  ]
                : [];
          if (stage.kind === "Validation" && !stage.rules)
            stage.rules =
              stage.id === "validate"
                ? ["portfolio", "isin", "currency", "units"].map((field) => ({
                    field,
                    operation: "required",
                  }))
                : [];
          if (stage.kind === "Join" && !stage.keys)
            stage.keys = [
              {
                left: stage.leftKey || "isin",
                right: stage.rightKey || "isin",
              },
            ];
          if (stage.kind === "Join" && !stage.rightInput)
            stage.rightInput =
              stage.rightDataset || stage.right || "Instruments";
          if (stage.kind === "Join" && !stage.cardinality)
            stage.cardinality = "many-to-one";
        }
      }
      // Its sources are read successfully or throw.
      function sourcePreviewBudget(result, context, name) {
        const taken = execute ? result.rows.length : Math.min(result.rows.length, Number(context.settings.previewLimit));
        if (
          context.inputRecords + taken >
          Number(context.settings.maxInputRecords)
        )
          throw Error("Source-record limit exceeded.");
        context.inputRecords += taken;
        context.coverage.push({ name, taken, total: result.rows.length });
        const qualifications = [...(result.qualifications || [])];
        if (taken < result.rows.length)
          qualifications.push(
            name +
              ": read " +
              taken +
              " of " +
              result.rows.length +
              " available sample records; preview is capped.",
          );
        return {
          ...result,
          rows: result.rows.slice(0, taken),
          input: taken,
          totalSampleRecords: result.rows.length,
          qualifications,
        };
      }
      function bindingTable(binding, context) {
        checkCancelled();
        if (!providerAt(binding.providerId, binding.providerVersion))
          throw Error(
            "This provider reference is unavailable in the selected namespace.",
          );
        const bindingKey = JSON.stringify([
          binding.id,
          binding.providerId,
          binding.providerVersion,
          binding.connectionId,
          binding.parameters,
          binding.schemaRef,
          binding.mapping,
        ]);
        if (context.bindingCache.has(bindingKey))
          return context.bindingCache.get(bindingKey);
        if (context.active.has(bindingKey))
          throw Error("View inputs contain a cycle.");
        context.active.add(bindingKey);
        const provider = providerAt(
          binding.providerId,
          binding.providerVersion,
        );
        // Records rejected under the skip policy at any step of the read.
        let skipped = 0;
        if (!provider || provider.capability !== "Read")
          throw Error("Select a readable provider for " + binding.name + ".");
        if (!provider.available)
          throw Error("Provider " + provider.name + " is unavailable.");
        function supplied() {
          const text = read(binding, provider);
          if (typeof text !== "string") throw Error("Missing input for " + binding.name + ".");
          if (new TextEncoder().encode(text).length > context.settings.maxPayloadBytes)
            throw Error("Working payload limit exceeded for " + binding.name + ".");
          return { text };
        }
        let result;
        if (provider.kind === "View") {
          const sourceBindings = provider.inputBindings || D?.initialBindings;
          if (!sourceBindings) throw Error("Missing view bindings for " + binding.name);
          const stages = C.clone(provider.preparationStages || D?.stages || []);
          if (!execute) seedStageConfigurations(stages, D?.sql ?? "");
          const values = CF.typedParameters(
            provider.parameters.map((p) => ({
              name: p.name,
              type: p.type,
              required: p.required,
              value: binding.parameters[p.name] ?? p.defaultValue,
            })),
          );
          result = CF.query(
            provider.sqlSnapshot,
            (name) =>
              resolveConfiguredData(
                name,
                context,
                sourceBindings,
                stages,
                stages.length,
              ),
            values,
            context,
          );
          const viewSchema = provider.resultSchemaRef
            ? CF.schemaFromDefinition(
                definitionAt(
                  provider.resultSchemaRef.id,
                  provider.resultSchemaRef.version,
                ),
              )
            : provider.columns;
          result = CF.map(
            result,
            viewSchema.map((column) => ({
              ...column,
              source: column.name,
              include: true,
            })),
            {
              context,
              policy: context.settings.policy,
              maxRejected: context.settings.maxRejected,
            },
          );
        } else if (provider.csvMapping || (execute && provider.format === "CSV")) {
          const config = provider.csvMapping || {
            options: { hasHeader: true, headerRecord: 1, firstRecord: 2, matchBy: "name" },
            mappings: (provider.columns.length ? provider.columns : binding.schema).map(c => ({
              ...c, include: true, sourceName: c.name, outputName: c.name,
            })),
          };
          const sample = execute ? supplied() :
            state.csvSamples[runtimeSampleKey(provider, binding)] ||
            state.csvSamples[
              runtimeSampleKey(provider, { ...binding, connectionId: null })
            ] ||
            state.csvSamples[provider.id] ||
            (config.sampleKey === "example"
              ? { text: D.csvExample.text, fileName: config.fileName }
              : null);
          if (!sample)
            throw Error(
              "Reload the CSV sample for " +
                binding.name +
                ". Its mapping is saved; file contents are not stored.",
            );
          // A sample reloaded for a binding is keyed by its connection
          // (runtimeSampleKey); others have none.
          if (!execute && binding.parameters.file !== sample.fileName)
            throw Error(
              "The bound filename does not match the loaded CSV sample.",
            );
          const selection = CS.select(
            CS.parse(sample.text, config.options, !!execute),
            config.options,
          );
          const limited = sourcePreviewBudget(selection, context, binding.name);
          result = CS.preview(limited, config.mappings, {
            ...config.options,
            fileName: execute ? binding.parameters.file : sample.fileName,
          });
          context.rejected =
            Number(context.rejected || 0) + (result.invalidRecords || 0);
          if (
            !result.ok &&
            context.settings.policy === "skip" &&
            context.rejected <= context.settings.maxRejected
          )
            result = {
              ...result,
              ok: true,
              rejected: result.invalidRecords,
              issues: result.issues.map((i) => ({
                ...i,
                severity: "warning",
              })),
            };
          skipped += result.rejected || 0;
          result.totalSampleRecords = selection.rows.length;
          result.qualifications =
            selection.rows.length > limited.rows.length
              ? [
                  binding.name +
                    ": CSV source sample was capped before mapping.",
                ]
              : [];
          if (!result.ok)
            throw Error(
              result.issues.find((i) => i.severity === "error").message,
            );
        } else if (provider.sourceConfiguration) {
          const configuration = provider.sourceConfiguration;
          const sample = execute ? supplied() :
            state.providerSamples[runtimeSampleKey(provider, binding)] ||
            state.providerSamples[
              runtimeSampleKey(provider, { ...binding, connectionId: null })
            ] ||
            state.providerSamples[provider.id + "@" + provider.version] ||
            (configuration.sampleKey
              ? D.configurationSamples[configuration.sampleKey]
              : null);
          if (!sample)
            throw Error(
              "Reload the source/result sample for " +
                binding.name +
                ". Saved configuration is retained.",
            );
          // As for CSV, the sample is keyed by the binding's connection.
          const settings = C.clone(configuration.settings);
          if (
            !execute && ["JSON", "XML"].includes(provider.format) &&
            binding.parameters.file !== configuration.fileName
          )
            throw Error(
              "Load a matching sample for the bound source filename.",
            );
          if (!execute && provider.format === "JDBC")
            for (const param of settings.parameters || [])
              if (
                binding.parameters[param.name] !== undefined &&
                String(binding.parameters[param.name]) !==
                  String(
                    sample.captureParameters?.find(
                      (p) => p.name === param.name,
                    )?.value,
                  )
              )
                throw Error(
                  "The supplied JDBC result sample belongs to different query parameters. Supply a matching result sample.",
                );
          if (!execute && provider.format === "HTTP JSON")
            for (const param of settings.queryParams || [])
              if (
                binding.parameters[param.name] !== undefined &&
                String(binding.parameters[param.name]) !==
                  String(
                    sample.captureQueryParams?.find(
                      (p) => p.name === param.name,
                    )?.value ?? param.value,
                  )
              )
                throw Error(
                  "The supplied HTTP response belongs to different query parameters. Supply a matching response sample.",
                );
          settings.queryParams = (settings.queryParams || []).map((p) => ({
            ...p,
            value: binding.parameters[p.name] ?? p.value,
          }));
          settings.parameters = (settings.parameters || []).map((p) => ({
            ...p,
            value: binding.parameters[p.name],
          }));
          const raw = CF.source(
            { ...settings, format: provider.format },
            sample.text, Parser, !!execute,
          );
          const first = Number(settings.firstRecord || 1),
            last =
              settings.lastRecord === "" || settings.lastRecord == null
                ? raw.rows.length
                : Number(settings.lastRecord);
          if (
            !Number.isInteger(first) ||
            first < 1 ||
            !Number.isInteger(last) ||
            last < 0 ||
            last > raw.rows.length ||
            first > raw.rows.length + 1 ||
            (last < first &&
              !(first === raw.rows.length + 1 && last === raw.rows.length))
          )
            throw Error("Source sample record range is invalid.");
          const selected = { ...raw, rows: raw.rows.slice(first - 1, last) };
          const limited = sourcePreviewBudget(
            selected,
            context,
            binding.name,
          );
          result = CF.map(limited, configuration.mapping, {
            policy: context.settings.policy,
            maxRejected: context.settings.maxRejected,
            context,
          });
          skipped += result.rejected;
          if (!result.ok)
            throw Error(
              result.issues.find((i) => i.severity === "error").message,
            );
        } else if (execute) {
          // Contract-only readers receive typed JSON records from their host.
          const raw = CF.source({ format: "JSON" }, supplied().text, Parser, true);
          const limited = sourcePreviewBudget(raw, context, binding.name);
          const columns = provider.columns.length ? provider.columns : binding.schema;
          const fields = columns.map(c => ({ ...c, source: c.name, include: true }));
          result = CF.map(limited, fields, { context, policy: context.settings.policy, maxRejected: context.settings.maxRejected });
          skipped += result.rejected;
        } else {
          const fixture = D.sources.find((s) => s.id === binding.fixtureId);
          if (!fixture)
            throw Error(
              "Configure this provider and load a source sample before previewing it.",
            );
          if (
            provider.parameters.some(
              (p) => binding.parameters[p.name] !== p.defaultValue,
            )
          )
            throw Error(
              "This supplied fixture supports only its declared connection and default parameters. Configure a source sample for other settings.",
            );
          const rows = fixture.rows.map((row) => ({
            ...row,
            [ROW.LINEAGE]: { [binding.name]: row._ordinal },
          }));
          result = sourcePreviewBudget(
            CF.good(C.clone(binding.schema), rows),
            context,
            binding.name,
          );
        }
        // Contract-only readers report logical record ordinals by binding.
        // Configured readers keep their physical source coordinates.
        if (execute && provider.kind !== "View" && !provider.csvMapping && !provider.sourceConfiguration) {
          const headerRows = provider.format === "CSV" ? 1 : 0;
          for (const row of result.rows) {
            const record = Object.values(row[ROW.LINEAGE])[0];
            row[ROW.LINEAGE] = { [binding.name]: record - headerRows };
          }
        }
        if (binding.schemaRef) {
          const definition = definitionAt(
            binding.schemaRef.id,
            binding.schemaRef.version,
          );
          const schema = CF.schemaFromDefinition(definition);
          result = CF.map(
            result,
            schema.map((f) => ({ ...f, source: f.name, include: true })),
            {
              policy: context.settings.policy,
              maxRejected: context.settings.maxRejected,
              context,
            },
          );
          skipped += result.rejected;
        }
        if (binding.mapping) {
          result = CF.map(result, binding.mapping, {
            policy: context.settings.policy,
            maxRejected: context.settings.maxRejected,
            context,
          });
          skipped += result.rejected;
        }
        // AC08: no malformed data is silently skipped. The pipeline result
        // reports these records even when later stages drop the issues.
        if (skipped) {
          result.issues = result.issues.map(i => ({ ...i, stage: binding.name }));
          context.skipped.push({
            name: binding.name,
            count: skipped,
            issues: result.issues.filter((i) => i.severity === "warning"),
          });
        }
        if (execute && !result.ok) throw Error(result.issues.find(i => i.severity === "error")?.message || "Invalid input.");
        CF.limits(context, result.rows);
        context.active.delete(bindingKey);
        context.bindingCache.set(bindingKey, result);
        return result;
      }
      function resolveConfiguredData(
        name,
        context,
        bindings = state.sources,
        stages = state.stages,
        before = stages.length,
      ) {
        CF.limits(context);
        const binding = bindings.find((b) => b.name === name);
        if (binding) return bindingTable(binding, context);
        const index = stages.findIndex((s) => s.output === name);
        if (index < 0 || index >= before)
          throw Error(
            "Unknown dataset “" +
              name +
              "” in this stage’s declared scope. Choose a bound input or earlier result.",
          );
        return configuredStage(index, context, bindings, stages);
      }
      function configuredStage(
        index,
        context,
        bindings = state.sources,
        stages = state.stages,
      ) {
        checkCancelled();
        const stage = stages[index];
        if (!stage) throw Error("Select an existing stage.");
        // A stage reads only bindings and earlier stages, so stage inputs
        // cannot form a cycle.
        const cacheKey = stage;
        if (context.stageCache.has(cacheKey))
          return context.stageCache.get(cacheKey);
        const resolve = (name) =>
          resolveConfiguredData(name, context, bindings, stages, index);
        const options = {
          context,
          policy: context.settings.policy,
          maxRejected: context.settings.maxRejected,
        };
        let result;
        try {
          if (stage.kind === "Source") {
            const binding =
              bindings.find((b) => b.id === stage.bindingId) ||
              bindings.find((b) => b.name === stage.input);
            if (!binding) throw Error("Select an input binding.");
            result = bindingTable(binding, context);
          } else if (stage.kind === "Transform") {
            if (!stage.rules?.length)
              throw Error("Add at least one transformation rule.");
            result = CF.transform(resolve(stage.input), stage.rules, options);
          } else if (stage.kind === "Validation") {
            if (!stage.rules?.length)
              throw Error("Add at least one validation rule.");
            result = CF.validate(resolve(stage.input), stage.rules, options);
          } else if (stage.kind === "Join") {
            const left = resolve(
                stage.leftInput || stage.leftDataset || stage.input,
              ),
              // Seeded: rightInput, cardinality and keys.
              right = resolve(stage.rightInput);
            const projection =
              stage.projection || defaultJoinProjection(left, right);
            result = CF.join(
              left,
              right,
              {
                joinType: stage.joinType || "LEFT",
                cardinality: stage.cardinality,
                keys: stage.keys,
                projection,
              },
              context,
            );
          } else if (stage.kind === "SQL query") {
            const sql =
              stage.sql;
            const values = CF.typedParameters(stage.parameters);
            const permitted = Array.isArray(stage.inputs)
              ? stage.inputs
              : null;
            result = CF.query(
              sql,
              (name) => {
                if (permitted && !permitted.includes(name))
                  throw Error(
                    "Dataset " + name + " is not declared for this query.",
                  );
                return resolve(name);
              },
              values,
              context,
            );
            if (stage.resultSchemaRef) {
              const schema = CF.schemaFromDefinition(
                definitionAt(
                  stage.resultSchemaRef.id,
                  stage.resultSchemaRef.version,
                ),
              );
              result = CF.map(
                result,
                schema.map((f) => ({ ...f, source: f.name, include: true })),
                options,
              );
            }
          } else if (stage.kind === "Output") {
            result = resolve(stage.input);
            const output = prepareConfiguredOutput(result, context);
            result = {
              ...output.table,
              serialized: output.text,
              outputSettings: output.settings,
            };
          } else throw Error("Unsupported stage kind " + stage.kind + ".");
          if (!result.ok)
            throw Error(
              result.issues.find((i) => i.severity === "error").message,
            );
          CF.limits(context, result.rows);
          result = { ...result, issues: result.issues.map(issue =>
            issue.stage ? issue : { ...issue, stage: stage.name }) };
          context.stageCache.set(cacheKey, result);
          return result;
        } catch (error) {
          throw Error(stage.name + ": " + error.message);
        }
      }
      function prepareConfiguredOutput(
        input,
        context,
        settings = state.output,
      ) {
        const configured = {
          format: "CSV",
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
          table: "positions",
          schema: "",
          ...settings,
        };
        if (configured.format === "JDBC") configured.mode = "APPEND";
        if (
          configured.format === "JDBC" &&
          !state.connections.some(
            (c) =>
              c.id === configured.connectionId &&
              compatibleConnection(c, "JDBC"),
          )
        )
          throw Error("Choose a JDBC connection for the destination.");
        if (
          configured.format !== "JDBC" &&
          !["CREATE_NEW", "REPLACE"].includes(configured.mode)
        )
          throw Error("Choose a supported file publication mode.");
        let table = input;
        if (configured.mapping?.length)
          table = CF.map(input, configured.mapping, {
            policy: "fail",
            context,
          });
        if (!table.ok)
          throw Error(
            table.issues.find((issue) => issue.severity === "error").message,
          );
        if (
          configured.format === "JDBC" &&
          !configured.destinationColumns?.length
        )
          throw Error(
            "Configure destination table columns before preparing JDBC output.",
          );
        const rows = execute ? table.rows : table.rows.slice(0, Number(context.settings.resultLimit));
        const text = CF.serialize({ ...table, rows }, configured);
        CF.limits(context, [{ serialized: text }]);
        return { table, text, settings: configured };
      }
      return { configurationContext, seedStageConfigurations, configuredStage, bindingTable, sourcePreviewBudget, resolveConfiguredData, prepareConfiguredOutput };
    }
    return Object.assign(root, { createEvaluator, defaultOperationSettings, runtimeSampleKey, compatibleConnection, defaultJoinProjection });
  }

  function createRunner(engine, bundle) {
    "use strict";
    const { UnifyCore: { clone }, createEvaluator } = engine;
    const { parse, decode, problems, inputs, rewriteReferences, named } =
      bundle;

    function pack(design, { providerAt, definitionAt, connections, namespace, seedStages }) {
      const resources = [], pinned = new Map(), ids = new Set(), names = new Set();
      function include(kind, id, version, value) {
        const key = JSON.stringify([kind, id, version]);
        if (pinned.has(key)) return pinned.get(key);
        const source = value || (kind === "Provider" ? providerAt(id, version)
          : kind === "Connection" ? connections.find(c => c.id === id) : definitionAt(id, version));
        if (!source || (version != null && source.version !== version))
          throw Error("Missing " + kind + " " + id + " v" + version);
        const content = clone(source);
        if (content.preparationStages) seedStages?.(content.preparationStages, "");
        // Two pinned revisions can coexist as separate resources on import.
        let local = id, name = source.name;
        while (ids.has(local)) local += "@" + version;
        while (names.has(kind + ":" + name.toLowerCase())) name += " v" + version;
        ids.add(local);
        names.add(kind + ":" + name.toLowerCase());
        pinned.set(key, local);
        const resource = { kind, id: local, name, version: source.version, content };
        if (kind === "Pipeline") content.pipelineId = local;
        else content.id = local;
        content.name = name;
        resources.push(resource);
        rewriteReferences(resource, (kind, id, version) => include(kind, id, version));
        return local;
      }
      include("Pipeline", design.pipelineId || "draft", design.version, design);
      return parse({ bundleVersion: 1, sourceNamespace: namespace, resources });
    }

    function relocate(input, newId, nameOf) {
      const { resources } = parse(input);
      const ids = new Map(resources.map(r => [r.id, newId(r)]));
      for (const r of resources) {
        const content = r.content;
        r.name = nameOf(r);
        r.id = ids.get(r.id);
        content.name = r.name;
        if (r.kind === "Pipeline") content.pipelineId = r.id;
        else content.id = r.id;
        rewriteReferences(r, (_, id) => ids.get(id));
      }
      return resources;
    }

    function checkPlan(design) {
      const { stages, bindings, output } = design;
      if (!bindings?.length || !output || stages.at(-1).kind !== "Output")
        throw Error("Configure input bindings and one final Output stage.");
      if (!["CSV", "JSON", "XML", "JDBC"].includes(output.format))
        throw Error("Unsupported destination format.");
      const available = new Set(bindings.map(b => b.name));
      if (available.size !== bindings.length || new Set(bindings.map(b => b.id)).size !== bindings.length)
        throw Error("Duplicate input binding.");
      if (new Set(stages.map(s => s.id)).size !== stages.length) throw Error("Duplicate stage identifier.");
      for (const stage of stages) {
        if (!["Source", "Transform", "Validation", "Join", "SQL query", "Output"].includes(stage.kind))
          throw Error("Unsupported stage kind " + stage.kind);
        if (stage.kind === "Output" && stage !== stages.at(-1))
          throw Error("Only the final stage can write output.");
        if (stage.kind === "Source" && stage.bindingId && !bindings.some(b => b.id === stage.bindingId))
          throw Error(stage.name + ": missing input binding.");
        const dependencies = inputs(stage, bindings);
        for (const name of dependencies)
          if (!available.has(name) || (stage.kind === "SQL query" && stage.inputs && !stage.inputs.includes(name)))
            throw Error(stage.name + ": unknown or undeclared input " + name);
        if (stage.kind !== "Output") {
          if (!named(stage.output) || available.has(stage.output)) throw Error("Invalid or duplicate result: " + stage.output);
          available.add(stage.output);
        }
      }
    }

    // Only the host supplies bytes and performs publication. Bundle paths and
    // connection URLs are metadata, never instructions to access the machine.
    function run(input, { pipelineId, read, write, Parser, now, signal } = {}) {
      const { resources } = parse(input);
      const pipelines = resources.filter(r => r.kind === "Pipeline" && (!pipelineId || r.id === pipelineId));
      if (pipelines.length !== 1) throw Error("Select one pipeline by its id.");
      const design = pipelines[0].content;
      checkPlan(design);
      const index = new Map(resources.map(r => [r.id, r.content]));
      const lookup = id => index.get(id);
      if (typeof read !== "function") throw Error("Supply an input reader.");
      const state = { stages: design.stages, output: design.output, sources: design.bindings,
        operationSettings: design.operationSettings || {},
        connections: resources.filter(r => r.kind === "Connection").map(r => r.content) };
      if (state.output.format === "JDBC" && typeof write !== "function")
        throw Error("JDBC publication requires a host writer.");
      if (!Parser && typeof module !== "undefined" && module.exports &&
          resources.some(r => r.kind === "Provider" && r.content.format === "XML"))
        Parser = require("@xmldom/xmldom").DOMParser;
      const runtime = createEvaluator(state, {
        providerAt: lookup, definitionAt: lookup, Parser, mode: "execute", now, signal,
        read(binding, provider) {
          return read(clone({ binding, provider, connection: lookup(binding.connectionId) }));
        },
      });
      const context = runtime.configurationContext();
      if (!["fail", "skip"].includes(context.settings.policy)) throw Error("Unknown rejection policy.");
      let result;
      const stages = design.stages.map((stage, i) => {
        result = runtime.configuredStage(i, context);
        return { id: stage.id, name: stage.name, rows: result.rows.length };
      });
      const issues = [...result.issues];
      for (const skipped of context.skipped)
        for (const issue of skipped.issues)
          if (!issues.some(i => i.stage === issue.stage && i.message === issue.message)) issues.push(issue);
      const report = { stages, rows: result.rows, columns: result.columns, text: result.serialized,
        destination: result.outputSettings, inputRecords: context.inputRecords,
        rejected: context.rejected || 0, issues };
      context.checkCancelled();
      if (write) write(report, lookup(state.output.connectionId));
      return report;
    }

    const serialize = input => JSON.stringify(parse(input), null, 2);
    const api = { pack, problems, decode, parse, serialize, relocate, inputs, run };
    return api;
  }
});
