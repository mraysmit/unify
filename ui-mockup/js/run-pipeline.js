#!/usr/bin/env node
"use strict";
const fs = require("node:fs");
const { run, engine: { UnifyConfig } } = require("./runtime");

function main([file, ...args]) {
  if (!file || file === "--help") {
    console.error("Usage: node js/run-pipeline.js bundle.json [--pipeline ID] [--input Dataset=path]... [--demo] [--output new-file]");
    process.exitCode = file ? 0 : 2;
    return;
  }
  const files = new Map();
  let output, pipelineId, demo;
  while (args.length) {
    const flag = args.shift();
    if (flag === "--demo") {
      demo = require("./data");
      continue;
    }
    const value = args.shift();
    if (!value || value.startsWith("--")) throw Error("Expected a value for " + flag);
    if (flag === "--output") output = value;
    else if (flag === "--pipeline") pipelineId = value;
    else if (flag === "--input") {
      const pos = value.indexOf("=");
      if (pos <= 0 || pos === value.length - 1) throw Error("Use --input Dataset=path");
      const key = value.slice(0, pos);
      if (files.has(key)) throw Error("Duplicate input: " + key);
      files.set(key, value.slice(pos + 1));
    } else throw Error("Unknown option " + flag);
  }
  const result = run(fs.readFileSync(file, "utf8"), {
    pipelineId,
    read({ binding, provider }) {
      if (files.has(binding.name)) return fs.readFileSync(files.get(binding.name), "utf8");
      const fixture = demo?.sources.find(s => s.id === provider.fixtureId);
      if (!fixture) throw Error("Supply --input " + binding.name + "=path");
      if (provider.parameters.some(p => binding.parameters[p.name] !== p.defaultValue))
        throw Error("Demo records require the default parameters for " + binding.name);
      return UnifyConfig.serialize(UnifyConfig.good(provider.columns, fixture.rows),
        { format: provider.format === "CSV" ? "CSV" : "JSON", header: true });
    },
  });
  if (output) fs.writeFileSync(output, result.text, { flag: "wx" });
  else process.stdout.write(result.text);
  console.error(result.inputRecords + " input records, " + result.rows.length + " output rows, " +
    result.rejected + " rejected.");
}

try { main(process.argv.slice(2)); }
catch (error) {
  console.error("Unify: " + error.message);
  process.exitCode = 1;
}
