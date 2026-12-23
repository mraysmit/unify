import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

function inspect(dir, check) {
  for (const name of readdirSync(dir, { recursive: true })) {
    if (!/\.(tsx?|jsx?|css|java)$/.test(name)) continue
    check(name.replaceAll('\\', '/'), readFileSync(join(dir, name), 'utf8'))
  }
}

inspect('src', (name, code) => {
  // Engine labels are part of the server contract. No engine library or WASM asset may enter the client.
  if (/(?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"`][^'"`]*(?:duckdb|sqlite|sql\.js)|\.wasm\b/i.test(code))
    throw Error('Processing engines belong on the server in ' + name)
  if (/ui-mockup|sql\.js|executePipeline|runPipeline|indexedDB|localStorage/i.test(code))
    throw Error('Forbidden production dependency or persistence in ' + name)
  if (!name.startsWith('api/') && /\b(fetch|fetchBaseQuery|EventSource|XMLHttpRequest|WebSocket|axios|oidc-client-ts|sessionStorage)\b/.test(code))
    throw Error('Transport belongs in src/api — ' + name)
  if (/^(store|state)\//.test(name) && /token|credential|password|previewRows|upload|download|secret/i.test(code))
    throw Error('Sensitive shared state in ' + name)
})
inspect('../unify-api/src/main/java', (name, code) => {
  if (/import (java\.sql|javax\.sql|dev\.mars\.jtable\.(?!host\.|definitions\.))/.test(code))
    throw Error('Direct infrastructure access in ' + name)
})
inspect('../unify-core/src/main/java', (name, code) => {
  if (/import (?:static )?(io\.quarkus|jakarta\.ws|jakarta\.enterprise|dev\.mars\.unify|dev\.mars\.jtable\.engine\.)/.test(code))
    throw Error('Core must run without the server or concrete engines — ' + name)
})
