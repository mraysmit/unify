import { createServer } from 'node:http'
import { URLSearchParams as NodeSearchParams } from 'node:url'
import { once } from 'node:events'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { discover, settings } from '../src/api/client'
import { configuration, type Draft, type Recipe } from '../src/api/configuration'
import { useWorkspace, keyOf, selection } from '../src/state/workspace'
import { identity } from '../src/api/identity'
import { createWorkbench } from '../src/store/api/workbench'

declare const jsdom: { reconfigure(options: { url: string }): void }
const org = crypto.randomUUID()
const ns = crypto.randomUUID()
const correlationId = crypto.randomUUID()
const ws = crypto.randomUUID()
const structure = { id: org, name: 'Demo', description: '', org, revision: 1 }
const current = {
  organisation: { ...structure, kind: 'ORGANISATION' }, namespace: { ...structure, kind: 'NAMESPACE', id: ns },
  workspace: { ...structure, kind: 'WORKSPACE', id: ws }, layout: 'list', preferenceRevision: 1, manageOrganisation: true,
}
const changed: Draft = { revision: 2, subject: 'new:' + crypto.randomUUID(), baseVersion: 0, dirty: true,
  design: { name: 'Report', description: '' } }
/** What Java sends when it has nothing to explain about a sample. */
const unexplained = { sources: [], origins: [], issues: [], joins: [] }
const listingRequests: URL[] = []
const cancelled: string[] = []
const previewRequests: string[] = []
const record = { id: crypto.randomUUID(), mode: 'EXECUTION', readerId: ws, readerVersion: 1, actor: 'u1',
  status: 'COMPLETED', cancelRequested: false, destination: 'COMMITTED', engine: 'SQLite',
  pipelineName: 'Holdings', repeatOf: ws, stageRows: { Trades: 12 }, joins: [{ stage: 'Named',
    left: 'Trades', leftRecords: 12, leftUnmatched: 0, right: 'Desks', rightRecords: 2, rightUnmatched: 1, reported: 0 }],
  recordsRead: 12, recordsWritten: 12, rejected: 0, submittedAt: '2026-01-01T00:00:00Z' }
const viewRequests: string[] = []
const structureRequests: string[][] = []
const output: Recipe = { engine: 'sqlite', bindings: [{ alias: 'Source', providerId: org, version: 1,
  fields: [{ name: 'id', type: 'STRING', nullable: false }] }],
  stages: [{ kind: 'OUTPUT', name: 'Report', inputs: ['Source'], statement: 'select id from Source', rejectInvalid: false }] }
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.url === '/ui/config.json') {
    res.end(JSON.stringify({ org, ns, clientId: 'test', issuer: location.origin }))
  } else if (req.url === '/.well-known/openid-configuration') {
    res.end(JSON.stringify({ issuer: location.origin, authorization_endpoint: location.origin + '/authorize',
      token_endpoint: location.origin + '/token' }))
  } else if (req.url === '/token') {
    const claims = Buffer.from(JSON.stringify({ sub: 'u1' })).toString('base64url')
    res.end(JSON.stringify({ token_type: 'Bearer', access_token: 'grant', expires_in: 60,
      id_token: 'e30.' + claims + '.fixture' }))
  } else if (req.url === '/api/v1/contexts') {
    res.end(JSON.stringify([current]))
  } else if (req.url === '/api/v1/orgs/' + org + '/structure/WORKSPACE/' + ws) {
    let body = ''
    req.on('data', chunk => { body += String(chunk) })
    req.on('end', () => {
      structureRequests.push([req.method ?? '', req.headers['if-match'] ?? '', body])
      res.end(JSON.stringify({ ...current.workspace, name: 'Review', description: 'Closing', revision: 2 }))
    })
  } else if (req.url?.endsWith('/plans/bind-view') && req.method === 'POST') {
    let body = ''
    req.on('data', chunk => { body += String(chunk) })
    req.on('end', () => {
      viewRequests.push(body)
      res.end(JSON.stringify({ ...output, stages: [
        { ...output.stages[0], name: 'Picked', kind: 'SQL', viewId: ws, viewVersion: 3 },
        { ...output.stages[0], inputs: ['Picked'], statement: 'select id from Picked' },
      ] }))
    })
  } else if (req.url?.includes('/catalogue?') || req.url?.includes('/definitions?')) {
    const url = new URL(req.url, location.origin)
    listingRequests.push(url)
    const late = url.pathname.includes(ns)
    const result = JSON.stringify({ entries: [], total: late ? 11 : 3, categoryTotals: { Files: 3 }, next: null })
    if (late) setTimeout(() => res.end(result), 75)
    else res.end(result)
  } else if (req.url?.endsWith('/events')) {
    if (req.headers.authorization !== 'Bearer grant') { res.writeHead(401); res.end(); return }
    res.setHeader('Content-Type', 'text/event-stream')
    res.write(': keepalive\n\ndata: ' + JSON.stringify(record).slice(0, 15))
    if (req.url.includes('/' + org + '/events')) setTimeout(() => res.destroy(), 10)
    else setTimeout(() => res.end(JSON.stringify(record).slice(15) + '\n\n'), 10)
  } else if (req.url?.endsWith('/bundle')) {
    const pin = { id: ws, version: 1 }
    res.end(JSON.stringify({ formatVersion: 1, root: pin, resources: [{ pin, kind: 'READER_PROVIDER',
      name: 'Market', description: '', category: 'Files', connector: 'XML', dependencies: [] }] }))
  } else if (req.url?.includes('/bundles/')) {
    res.end(JSON.stringify({ root: { id: ws, version: 1 }, versions: 1, conflicts: [ws], imported: {} }))
  } else if (req.url?.endsWith('/connection?live=true&get=false')) {
    res.end(JSON.stringify({ operation: 'TEST', successful: true, detail: 'Connected' }))
  } else if (req.url?.endsWith('/preview-events')) {
    let text = ''
    req.on('data', chunk => { text += String(chunk) })
    req.on('end', () => previewRequests.push(text))
    res.setHeader('Content-Type', 'text/event-stream')
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer grant') {
      res.writeHead(401)
      res.end()
      return
    }
    const event = JSON.stringify({ progress: { phase: 'stage-Report', stage: 'Report', completed: 1, total: 2, read: 2, written: 0 } })
    res.write('data: ' + event.slice(0, 10))
    res.write(event.slice(10) + '\r\n\r\n')
    if (req.url.includes('/workspaces/' + org)) res.end()
    else if (req.url.includes('/workspaces/' + ns)) res.end('data: ' + JSON.stringify({
      problem: { status: 412, code: 'stale-revision', title: 'Reload the draft', correlationId },
    }) + '\n\n')
    else if (req.url.includes('/workspaces/' + correlationId)) res.end('data: ' + JSON.stringify({ problem: { status: 422,
      code: 'invalid-sample', title: 'A key repeats in Desks. (Desks)', correlationId, issues: [
        { code: 'invalid-sample', location: 'Desks', message: 'A key repeats in Desks.' }] } }) + '\n\n')
    else res.end('data: ' + JSON.stringify({ preview: { id: record.id, sample: { ...unexplained,
      columns: ['amount'], rows: [['12']], limit: 5, limitReached: false, engineVersion: '3',
    } } }) + '\n\n')
  } else if (req.url?.endsWith('/previews')) {
    let text = ''
    req.on('data', chunk => { text += String(chunk) })
    req.on('end', () => previewRequests.push(text))
    res.end(JSON.stringify({ id: record.id, sample: { ...unexplained, columns: ['id'], rows: [[null]], limit: 5,
      limitReached: false, csv: 'id\n\\N\n', engineVersion: '3' } }))
  } else if (req.url?.includes('/previews/')) {
    cancelled.push(req.url)
    if (req.url.includes(record.id)) res.writeHead(204)
    else {
      res.writeHead(404)
      res.write(JSON.stringify({ title: 'This preview is not running here', code: 'not-found', correlationId }))
    }
    res.end()
  } else if (req.url?.includes('/runs?')) {
    const params = new URL(req.url, location.origin).searchParams
    res.end(JSON.stringify(params.get('pipelineId') === ns && params.get('status') === 'COMPLETED'
      && params.get('from') === record.submittedAt && params.get('before') === ws ? [record] : []))
  } else if (req.url?.endsWith('/runs/' + ws + '/repeat') && req.method === 'POST') {
    let body = ''
    req.on('data', chunk => { body += String(chunk) })
    req.on('end', () => res.end(JSON.stringify(JSON.parse(body).submissionKey === ns ? record : {})))
  } else if (req.url?.endsWith('/workspaces/' + ws + '/samples')) {
    if (req.method === 'DELETE') { res.writeHead(204); res.end() }
    else {
      let body = ''
      req.on('data', chunk => { body += String(chunk) })
      req.on('end', () => {
        previewRequests.push(body)
        res.end(JSON.stringify({ id: ns, revision: changed.revision }))
      })
    }
  } else if (req.url?.endsWith('/runs')) {
    res.end(JSON.stringify([record]))
  } else if (req.url?.includes('/runs/') || req.url?.endsWith('/executions')) {
    res.end(JSON.stringify(record))
  } else if (req.url?.includes('/drafts/')) {
    if (req.method === 'PUT' && req.headers['if-match'] !== '"1"') {
      res.writeHead(412)
      res.end(JSON.stringify({ title: 'Reload this draft', code: 'stale-revision', correlationId }))
    } else res.end(JSON.stringify(changed))
  } else if (req.url?.endsWith('/preferences')) {
    res.end(JSON.stringify({ layout: 'cards', revision: 2 }))
  } else if (req.url === '/api/v1/orgs/' + org + '/namespaces/' + ns + '/capabilities') {
    switch (req.headers.authorization) {
      case 'Bearer grant': res.end(JSON.stringify({ displayName: 'Alex', actions: ['DISCOVER'] })); return
      case 'Bearer invalid': res.end('{}'); return
      case 'Bearer late': setTimeout(() => res.end('{}'), 100); return
      default: res.writeHead(401); res.end(JSON.stringify({ status: 401, correlationId, code: 'expired' }))
    }
  } else { res.writeHead(403); res.end() }
})
beforeAll(async () => {
  // Use Fetch's native form type across the jsdom realm boundary.
  Object.assign(globalThis, { URLSearchParams: NodeSearchParams })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No fixture port')
  jsdom.reconfigure({ url: 'http://127.0.0.1:' + address.port + '/ui/' })
})
afterAll(() => { server.close(); server.closeAllConnections() })

test.each(['settings', 'progress'])('releases an unfinished %s error response', async route => {
  let disconnected = false
  const stalled = createServer((_req, res) => {
    res.once('close', () => { disconnected = true })
    res.writeHead(503, { 'Content-Type': 'application/problem+json' })
    res.write('{"status":503,')
  })
  const original = location.href
  try {
    stalled.listen(0, '127.0.0.1')
    await once(stalled, 'listening')
    const address = stalled.address()
    if (!address || typeof address === 'string') throw Error('No fixture port')
    jsdom.reconfigure({ url: 'http://127.0.0.1:' + address.port + '/ui/' })
    if (route === 'settings') {
      await expect(settings()).rejects.toThrow('Configuration unavailable')
    } else {
      const client = configuration(() => 'grant', () => { throw Error('Unexpected sign-out') })
      await expect(client.events({ org, ns }, record.id, new AbortController().signal,
        () => { throw Error('Unexpected event') })).rejects.toMatchObject({ status: 503 })
    }
    await expect.poll(() => disconnected, { timeout: 2500 }).toBe(true)
  } finally {
    jsdom.reconfigure({ url: original })
    stalled.close()
    stalled.closeAllConnections()
  }
})

test('binding sends the chosen view version and returns a new pinned recipe without changing the original', async () => {
  const client = configuration(() => 'grant', () => {})
  const result = await client.bindView({ org, ns }, output, ws, 3, new AbortController().signal)
  expect(viewRequests.map(request => JSON.parse(request))).toEqual([{ recipe: output, viewId: ws, version: 3 }])
  expect(result.stages[0]).toMatchObject({ viewId: ws, viewVersion: 3 })
  expect(result.stages[1]?.inputs).toEqual(['Picked'])
  expect(output.stages).toHaveLength(1)
})

test('only validated payloads and safe errors reach the cache', async () => {
  const scope = { org, ns }
  const signal = new AbortController().signal
  expect((await discover(scope, 'grant', signal)).data?.displayName).toBe('Alex')
  expect((await discover(scope, 'expired', signal)).error).toEqual({ status: 401, correlationId })
  expect((await discover({ org, ns: 'other' }, 'grant', signal)).error?.status).toBe(403)
  await expect(discover(scope, 'invalid', signal)).rejects.toThrow()
})

test('PKCE uses code flow and rejects responses for unknown transactions', async () => {
  const login = identity(await settings())
  const url = new URL(await login.requestUrl())
  expect(url.searchParams.get('code_challenge_method')).toBe('S256')
  expect(url.searchParams.get('response_type')).toBe('code')
  expect(url.searchParams.has('code_verifier')).toBe(false)
  await expect(login.finish(location.origin + '/ui/?state=unknown&code=ignored')).rejects.toThrow()
  const callback = location.origin + '/ui/?code=sample&state=' + url.searchParams.get('state')
  expect(await login.finish(callback)).toEqual({ bearer: 'grant', lifetime: 60000 })
  await expect(login.finish(callback)).rejects.toThrow()
})

test('clearing the session cancels in-flight requests and discards all metadata', async () => {
  const { store, api, clear } = createWorkbench(() => 'late')
  const pending = store.dispatch(api.endpoints.capabilities.initiate({ org, ns }))
  clear()
  await pending
  expect(store.getState().api.queries).toEqual({})
})

test('structure updates use the owner and revision of the item originally opened', async () => {
  const client = configuration(() => 'grant', () => { throw Error('Unexpected logout') })
  const signal = new AbortController().signal
  const [context] = await client.contexts(signal)
  if (!context) throw Error('Missing scope')
  const changed = await client.renameStructure(context.workspace, 'Review', 'Closing', signal)
  await client.removeStructure(changed, signal)
  expect(structureRequests).toEqual([
    ['PUT', '"1"', JSON.stringify({ kind: 'WORKSPACE', name: 'Review', description: 'Closing' })],
    ['DELETE', '"2"', ''],
  ])
})

test('validated workspace preferences are scoped and cleared on exit', async () => {
  const client = configuration(() => 'grant', end)
  function end() { throw Error('Unexpected logout') }
  const signal = new AbortController().signal
  const [context] = await client.contexts(signal)
  if (!context) throw Error('Missing scope')
  expect(selection(context)).toEqual({ org, ns, ws })
  const key = keyOf(context)
  const state = useWorkspace.getState()
  state.select(key)
  const value = await client.prefer({ org, ns, ws }, 'cards', 1, signal)
  state.remember(key, value.layout, value.revision)
  expect(useWorkspace.getState().preferences[key]?.layout).toBe('cards')
  state.reset()
  expect(useWorkspace.getState().selected).toBe('')
  expect(useWorkspace.getState().preferences).toEqual({})
})

test('a stale revision is recoverable and a denial ends access', async () => {
  const lost: number[] = []
  const client = configuration(() => 'grant', status => lost.push(status))
  const signal = new AbortController().signal
  const scope = { org, ns, ws }
  await expect(client.apply(scope, changed, signal)).rejects.toMatchObject({ status: 412 })
  expect(lost).toEqual([])
  expect(await client.apply(scope, { ...changed, revision: 1 }, signal)).toEqual(changed)
  expect(await client.open(scope, changed.subject, signal)).toEqual(changed)
  expect(await client.save(scope, changed, signal, 'id\n1')).toEqual(changed)
  expect(await client.discard(scope, changed, signal)).toEqual(changed)
  await expect(client.drafts(scope, signal)).rejects.toMatchObject({ status: 403 })
  expect(lost).toEqual([403])
})

test('inspect a pinned bundle and test a reader without a GET', async () => {
  const client = configuration(() => 'grant', () => { throw Error('Unexpected logout') })
  const scope = { org, ns }
  const signal = new AbortController().signal
  const bundle = await client.bundle(scope, ws, 1, signal)
  expect(bundle.resources[0]?.connector).toBe('XML')
  expect((await client.exchange(scope, 'inspect', bundle, {}, signal)).conflicts).toEqual([ws])
  expect((await client.connection(scope, ws, 1, 'test', signal)).successful).toBe(true)
})

test('stage streams handle fragmented progress, stale revisions, incomplete replies and cancellation', async () => {
  const client = configuration(() => 'grant', () => { throw Error('Unexpected logout') })
  const controller = new AbortController()
  const events: string[] = []
  const preview = (workspace: string, cancel = false) =>
    client.previewEvents({ org, ns, ws: workspace }, changed, controller.signal, { id: record.id, sample: 'id\n1', target: 'Report' }, event => {
      events.push(event.stage + ' ' + (event.completed + 1) + '/' + event.total)
      if (cancel) controller.abort()
    })
  expect((await preview(ws)).rows).toEqual([['12']])
  expect(events).toEqual(['Report 2/2'])
  await expect(preview(ns)).rejects.toMatchObject({ status: 412 })
  await expect(preview(correlationId)).rejects.toMatchObject({ status: 422, message: 'A key repeats in Desks. (Desks)',
    issues: [{ severity: 'ERROR', stage: 'Desks', message: 'A key repeats in Desks.' }] })
  await expect(preview(org)).rejects.toThrow('Incomplete preview')
  await expect(preview(ws, true)).rejects.toMatchObject({ name: 'AbortError' })
  const { signal } = new AbortController()
  await client.cancelPreview({ org, ns, ws }, record.id, signal)
  await expect(client.cancelPreview({ org, ns, ws }, ws, signal)).rejects.toMatchObject({ status: 404 })
  expect(cancelled[0]).toBe('/api/v1/orgs/' + org + '/namespaces/' + ns + '/workspaces/' + ws + '/previews/' + record.id + '/cancel')
})

test('a binding reload and both previews use the same parameter values and returned handle', async () => {
  const client = configuration(() => 'grant', () => {})
  const scope = { org, ns, ws }
  const signal = new AbortController().signal
  const parameters = [{ stage: 'Prices', name: 'lower', value: '4' }]
  const upload = { binding: 'Prices', parameters, sample: 'id\n5' }
  const handle = await client.supplySample(scope, changed, signal, upload)
  const source = { sampleIds: { Prices: handle.id }, parameters }
  const id = crypto.randomUUID()
  await client.preview(scope, changed, signal, source)
  await client.previewEvents(scope, changed, signal, { id, ...source }, () => {})
  const draft = { subject: changed.subject, revision: changed.revision }
  expect(previewRequests.slice(-3).map(text => JSON.parse(text))).toEqual([
    { ...draft, ...upload }, { ...draft, ...source }, { ...draft, ...source, id },
  ])
})

test('both preview routes send the source and result limits without modifying the draft', async () => {
  const client = configuration(() => 'grant', () => {})
  const scope = { org, ns, ws }
  const signal = new AbortController().signal
  const sample = 'id\n1'
  const before = structuredClone(changed)
  const id = crypto.randomUUID()
  const expected = { subject: changed.subject, revision: changed.revision, sample, limit: 8, resultLimit: 2 }
  await client.preview(scope, changed, signal, sample, 8, 2)
  await client.previewEvents(scope, changed, signal, { id, sample, target: 'Report', limit: 8, resultLimit: 2 }, () => {})
  expect(previewRequests.slice(-2).map(text => JSON.parse(text))).toEqual([expected, { ...expected, id, target: 'Report' }])
  expect(changed).toEqual(before)
})

test('preview, execution and fragmented authenticated progress use validated payloads', async () => {
  const lost: number[] = []
  const client = configuration(() => 'grant', code => lost.push(code))
  const signal = new AbortController().signal
  const scope = { org, ns, ws }
  const { id } = record
  const preview = await client.preview(scope, changed, signal, 'id\n\\N\n')
  expect(preview.sample.rows).toEqual([[null]])
  expect(await client.execute(scope, { submissionKey: ws, pipelineId: ns, version: 1 }, signal)).toEqual(record)
  expect(await client.snapshot(scope, id, signal)).toEqual(record)
  expect(await client.history(scope, signal)).toEqual([record])
  expect(await client.history(scope, signal, ws, {
    pipelineId: ns, status: 'COMPLETED', from: record.submittedAt,
  })).toEqual([record])
  expect(await client.repeat(scope, ws, { submissionKey: ns }, signal)).toEqual(record)
  expect(await client.supplySample(scope, changed, signal, 'id\n1\n')).toEqual({ id: ns, revision: 2 })
  expect(await client.clearSamples(scope, signal)).toBeNull()
  expect(await client.cancel(scope, id, signal)).toEqual(record)
  const ids: string[] = []
  await client.events(scope, id, signal, value => ids.push(value.id))
  expect(ids).toEqual([id])
  await expect(client.events(scope, ws, signal, value => ids.push(value.id))).rejects.toThrow('Unexpected run')
  await expect(client.events(scope, org, signal, value => ids.push(value.id))).rejects.toThrow()
  const expired = configuration(() => 'expired', code => lost.push(code))
  await expect(expired.events(scope, id, signal, value => ids.push(value.id))).rejects.toMatchObject({ status: 401 })
  expect(lost).toEqual([401])
  expect(ids).toEqual([id])
})

test('catalogue requests carry the connector across category pages and retain full counts', async () => {
  const { store, api, clear } = createWorkbench(() => 'grant')
  const query = { org, ns: crypto.randomUUID(), ws, catalogue: true, connector: 'HTTP_JSON', q: 'A & B',
    cursor: 'after+one', kind: 'READER_PROVIDER', category: 'Files' }
  const result = await store.dispatch(api.endpoints.listing.initiate(query)).unwrap()
  expect(Object.fromEntries(listingRequests.at(-1)!.searchParams)).toEqual({
    q: query.q, connector: query.connector, kind: query.kind, category: query.category, cursor: query.cursor, limit: '50',
  })
  expect(result.categoryTotals).toEqual({ Files: 3 })
  await store.dispatch(api.endpoints.listing.initiate({ ...query, catalogue: false })).unwrap()
  expect(listingRequests.at(-1)!.searchParams.has('connector')).toBe(false)
  clear()
})

test('a late catalogue result cannot replace another namespace', async () => {
  const { store, api, clear } = createWorkbench(() => 'grant')
  const request = { org, ns, ws, catalogue: true, q: '', cursor: '', kind: '', category: '' }
  const next = { ...request, ns: crypto.randomUUID(), catalogue: false, cursor: 'second' }
  const first = store.dispatch(api.endpoints.listing.initiate(request))
  const second = store.dispatch(api.endpoints.listing.initiate(next))
  expect((await second.unwrap()).total).toBe(3)
  expect((await first.unwrap()).total).toBe(11)
  expect(api.endpoints.listing.select(next)(store.getState()).data?.total).toBe(3)
  clear()
})
