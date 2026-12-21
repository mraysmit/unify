# Portable pipeline configurations

The Workbench, Node.js runner and read-only visualizer share one versioned JSON bundle. The browser uses local files. Only the standalone runner requires Node.js.

Keep the [offline assets](UI_MOCKUP.md#offline-files) with the pages. The two views share an [inspection query](../../../ui-mockup/js/application.js) and a [renderer](../../../ui-mockup/js/presentation.js). The standalone page uses the shared runtime file and initializes only the engine and document parser. It leaves the evaluator and pipeline runner inactive. Its execution limits include the effective defaults for omitted settings. Incomplete SQL is labelled **Unresolved inputs** so a draft can still be inspected.

## Save, inspect and edit

1. Open the [Workbench](../../../ui-mockup/index.html). Apply pending stage edits, then choose **Versions → Export configuration**. The download is `unify-bundle.json`. **Save version** also keeps a revision in the current browser.
2. Choose **Visualize** to inspect the current design or **Pipelines → View** to inspect a saved version. To review a file independently, open the [visualizer](../../../ui-mockup/visualizer.html) and choose the JSON file. Tab to a step and press Enter or Space to expand its settings. This page has no editor, storage, input reader or execution action.
3. For reuse, choose **Pipelines → Import bundle** as a Publisher or Administrator. Resolve any name conflicts, then **Open** the imported copy. Edit its stages and **Save version**. Export again to create a new portable file. Reattach local data for browser previews.

Each bundle has `bundleVersion: 1` and a `resources` array. Each resource has a kind, ID, name, content and, where applicable, version. The pipeline stores ordered stages, bindings, mappings, SQL and parameter values, destination, engine preference and operation limits. Export follows reader and writer references, view inputs and preparation stages, schemas, reusable queries, catalogue dependencies and connections. Import assigns fresh IDs and updates references, including nested ones. Distinct pinned versions get separate resources.

Samples, preview data, run history and credentials do not belong in the document. Use credential references. The exporter rejects common embedded credential fields. Review free text, SQL and parameter values before sharing a file.

## Run outside the editor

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

## Embed the middleware

The [runtime](../../../ui-mockup/js/runtime.js) exposes `parse`, `serialize` and `run` as a CommonJS module and as `UnifyPipeline` in the Workbench. The host supplies synchronous adapters. An optional `now` function returns milliseconds. An optional `signal` with an `aborted` flag is checked during evaluation and before publication. The host controls cancellation during its own synchronous reads and writes. Only grant access to authorized connections and destinations. Resolve credential references in the host.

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

## Check the implementation

```powershell
npm test --prefix ui-mockup
.\scripts\run-ui-mockup-tests.ps1 -Desktop
```

### Offline verification on 20 December

A Workbench download passed through all six stages and produced 12 rows. Importing the bundle under fresh names, opening it and exporting it again yielded identical serialized output. The CLI refused to replace an existing output file and created no file on a failed read. The standalone visualizer loaded the same bundle with networking disabled. The [implementation record](UI_MODULARISATION_TASKS.md#implementation-record) covers keyboard, recovery and lesson checks.
