import { createServer } from 'node:http'
import { URLSearchParams as NodeSearchParams } from 'node:url'
import { once } from 'node:events'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { configuration, type ConnectionSettings, type Page, type Recipe, type Version } from '../src/api/configuration'
import { compatible, ConnectionEditor, ConnectionPicker, withConnection, type ConnectionTarget, type ConnectionTask } from '../src/features/Connections'
import { exampleRecipe, processing } from '../src/features/Processing'
import { StageEditor } from '../src/features/StageEditor'

declare const jsdom: { reconfigure(options: { url: string }): void }
const scope = { org: crypto.randomUUID(), ns: crypto.randomUUID(), ws: crypto.randomUUID() }
const root = '/api/v1/orgs/' + scope.org + '/namespaces/' + scope.ns
const requests: { method?: string, url?: string, match?: string, body: Partial<ConnectionSettings> }[] = []

function entry(name: string, connector: string, usage: string): Page['entries'][number] {
  return { id: crypto.randomUUID(), kind: 'CONNECTION', name, description: '', version: 1, revision: 1, connector,
    endpoint: { connector, usage, location: connector === 'FILE' ? 'feeds' : 'jdbc:h2:file:ledger' } }
}
const feed = entry('Feed', 'FILE', 'READ')
const archive = entry('Archive', 'FILE', 'WRITE')
const shared = entry('Shared', 'FILE', 'BOTH')
const ledger = entry('Ledger', 'H2', 'BOTH')

// The fixture refuses parent steps and embedded passwords, as Java does, and answers over HTTP.
const server = createServer((req, res) => {
  let text = ''
  req.on('data', part => { text += String(part) })
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'GET') {
      const second = req.url?.includes('cursor=next')
      res.end(JSON.stringify({ entries: [second ? archive : feed], total: 2, next: second ? null : 'next' }))
      return
    }
    // A stage form may ask for its outline while a connection is being chosen. This fixture only knows connections.
    if (!req.url?.startsWith(root + '/connections')) { res.writeHead(404); res.end('{}'); return }
    const body = JSON.parse(text) as ConnectionSettings
    requests.push({ method: req.method, url: req.url, match: req.headers['if-match'], body })
    if (/\.\.|:.+@/.test(body.endpoint.location)) {
      res.writeHead(422)
      res.end(JSON.stringify({ title: 'Enter a folder in this namespace', code: 'invalid-connection', correlationId: crypto.randomUUID() }))
    } else if (req.url?.startsWith(root + '/connections/check')) {
      const live = req.url.includes('live=true')
      res.end(JSON.stringify({ operation: live ? 'TEST' : 'VALIDATE', successful: !live, detail: live ? 'Connection test failed' : 'Settings are valid' }))
    } else res.end(JSON.stringify({ ...feed, ...body, version: req.method === 'PUT' ? 2 : 1, createdBy: 'u1', createdAt: '2026-12-22T00:00:00Z' }))
  })
})
const client = configuration(() => 'grant', () => { throw Error('Unexpected logout') })
beforeAll(async () => {
  Object.assign(globalThis, { URLSearchParams: NodeSearchParams })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No fixture port')
  jsdom.reconfigure({ url: 'http://127.0.0.1:' + address.port + '/ui/' })
})
afterAll(() => { server.close(); server.closeAllConnections() })
afterEach(() => { cleanup(); requests.length = 0 })

test('a connection is offered only for its format and direction', () => {
  const all = [feed, archive, shared, ledger]
  expect(compatible(all, 'JSON', 'READ')).toEqual([feed, shared])
  expect(compatible(all, undefined, 'WRITE')).toEqual([archive, shared])
  expect(compatible(all, 'H2', 'READ')).toEqual([ledger])
  expect(compatible(all, 'SQLITE', 'READ')).toEqual([])
})

test('selecting a connection changes one target and survives the definition text', () => {
  const plan = exampleRecipe(crypto.randomUUID(), 1)
  const first = plan.bindings[0]
  if (!first) throw Error('No binding')
  const base: Recipe = { ...plan, bindings: [first, { ...first, alias: 'Other' }] }
  const pin = { id: shared.id, version: 1 }
  const changed = withConnection(withConnection(base, { binding: 1 }, pin), 'output', pin)
  expect(changed.bindings.map(b => b.connection)).toEqual([undefined, pin])
  expect(changed.outputConnection).toEqual(pin)
  expect(processing(JSON.stringify(changed))).toEqual(changed)
  expect(JSON.stringify(withConnection(changed, { binding: 1 }, undefined))).not.toContain('"connection"')
})

test('the client follows every page of connections', async () => {
  expect((await client.connections(scope, new AbortController().signal)).map(c => c.name)).toEqual(['Feed', 'Archive'])
})

function Editor({ task, saved }: { task: ConnectionTask, saved: (value: Version) => void }) {
  const [status, setStatus] = useState({ text: '', failed: false })
  const report = (text: string, failed = false) => setStatus({ text, failed })
  return <><div role={status.failed ? 'alert' : 'status'}>{status.text}</div>
    <ConnectionEditor client={client} scope={scope} signal={new AbortController().signal} busy={false} report={report}
      task={task} saved={saved} close={() => { throw Error('Unexpected close') }} run={async work => {
        report('')
        try { await work() } catch (error) { report(error instanceof Error ? error.message : 'Failed', true) }
      }} /></>
}

test('a failed check keeps the edits and saves nothing', async () => {
  const user = userEvent.setup()
  const saved: Version[] = []
  render(<Editor task={{ connector: 'FILE', usage: 'READ', target: { binding: 0 } }} saved={value => saved.push(value)} />)
  expect(document.activeElement?.textContent).toBe('Configure connection')
  await user.click(screen.getByText('Save connection'))
  expect(requests).toEqual([])
  await user.type(screen.getByLabelText('Connection name'), 'Market')
  expect(screen.getByLabelText<HTMLInputElement>('Credential reference').disabled).toBe(true)
  expect(screen.queryByLabelText('Read timeout (ms)')).toBeNull()
  const location = screen.getByLabelText<HTMLInputElement>('Base directory')
  await user.type(location, '../market')
  await user.click(screen.getByText('Save connection'))
  expect((await screen.findByRole('alert')).textContent).toBe('Enter a folder in this namespace')
  expect(saved).toEqual([])
  expect(location.value).toBe('../market')
  await user.clear(location)
  expect(screen.queryByRole('alert')).toBeNull()
  await user.type(location, 'feeds/market')
  await user.click(screen.getByText('Test connection'))
  expect((await screen.findByRole('alert')).textContent).toBe('Connection test failed')
  await user.click(screen.getByText('Validate settings'))
  await screen.findByText('Settings are valid')
  expect(screen.queryByText('Test with GET request')).toBeNull()
  await user.click(screen.getByText('Save connection'))
  await waitFor(() => expect(saved).toHaveLength(1))
  expect(requests.at(-1)).toEqual({ method: 'POST', url: root + '/connections', match: undefined,
    body: { name: 'Market', description: '', endpoint: { connector: 'FILE', usage: 'READ', location: 'feeds/market' } } })
})

test('revising states the version it was based on and keeps the identity', async () => {
  const user = userEvent.setup()
  const saved: Version[] = []
  const existing: Version = { ...feed, createdBy: 'u1', createdAt: '2026-12-22T00:00:00Z' }
  render(<Editor task={{ connector: 'FILE', usage: 'READ', existing }} saved={value => saved.push(value)} />)
  expect(screen.getByLabelText<HTMLInputElement>('Connection name').disabled).toBe(true)
  expect(screen.getByLabelText<HTMLSelectElement>('Connector').disabled).toBe(true)
  await user.type(screen.getByLabelText('Base directory'), '/daily')
  await user.click(screen.getByText('Save connection'))
  await waitFor(() => expect(saved.map(v => v.version)).toEqual([2]))
  expect(requests.at(-1)).toMatchObject({ method: 'PUT', url: root + '/connections/' + feed.id, match: '"1"', body: { endpoint: { location: 'feeds/daily', usage: 'READ' } } })
})

test('each connection type asks for its own settings and starts with a clean location', async () => {
  const user = userEvent.setup()
  const saved: Version[] = []
  render(<Editor task={{ connector: 'FILE', usage: 'WRITE' }} saved={value => saved.push(value)} />)
  await user.type(screen.getByLabelText('Base directory'), 'feeds')
  const kind = screen.getByLabelText<HTMLSelectElement>('Connector')
  await user.selectOptions(kind, 'H2')
  expect(screen.getByLabelText<HTMLInputElement>('JDBC URL').value).toBe('')
  expect(screen.getByLabelText<HTMLInputElement>('Credential reference').disabled).toBe(false)
  for (const [product, label] of Object.entries({ ORACLE: 'Oracle Database', SQLSERVER: 'Microsoft SQL Server' })) {
    await user.selectOptions(kind, product)
    expect(kind.selectedOptions[0]?.text).toBe(label)
    expect(screen.getByLabelText<HTMLInputElement>('JDBC URL').value).toBe('')
    expect(screen.getByLabelText<HTMLInputElement>('Credential reference').required).toBe(true)
    expect(screen.getByLabelText('Connect timeout (ms)')).toBeDefined()
    expect(screen.getByLabelText('Read timeout (ms)')).toBeDefined()
    expect(screen.getByLabelText<HTMLSelectElement>('Used for').value).toBe('WRITE')
  }
  await user.selectOptions(kind, 'HTTP_JSON')
  expect(screen.getByLabelText<HTMLSelectElement>('Used for').value).toBe('READ')
  expect(screen.getByLabelText<HTMLSelectElement>('Used for').disabled).toBe(true)
  await user.type(screen.getByLabelText('Connection name'), 'Rates')
  await user.type(screen.getByLabelText('Base URL'), 'https://rates.example.com/v1')
  await user.type(screen.getByLabelText('Credential reference'), 'workspace/rates')
  await user.type(screen.getByLabelText('Read timeout (ms)'), '5000')
  await user.click(screen.getByLabelText('Accept-Language'))
  expect(screen.queryByLabelText('Authorization')).toBeNull()
  expect(screen.getByText('Test connection (handshake)')).toBeTruthy()
  await user.click(screen.getByText('Test with GET request'))
  await waitFor(() => expect(requests.at(-1)?.url).toBe(root + '/connections/check?live=true&get=true'))
  await user.click(screen.getByText('Save connection'))
  await waitFor(() => expect(saved).toHaveLength(1))
  expect(requests.at(-1)?.body.endpoint).toEqual({ connector: 'HTTP_JSON', usage: 'READ', location: 'https://rates.example.com/v1',
    credential: 'workspace/rates', readTimeoutMs: 5000, headers: ['Accept-Language'] })
})

const ignore = () => undefined

test('a source query retains ordered parameters when the connection version changes', async () => {
  const user = userEvent.setup()
  let latest: Recipe | undefined
  function Input() {
    const [value, set] = useState(() => withConnection(exampleRecipe(crypto.randomUUID(), 1, 'H2'),
      { binding: 0 }, { id: ledger.id, version: 1, resource: 'prices' }))
    latest = value
    return <ConnectionPicker name="Prices" format="H2" usage="READ" entries={[{ ...ledger, version: 2 }]}
      value={value.bindings[0]?.connection} busy={false} create={ignore} edit={ignore}
      change={pin => set(withConnection(value, { binding: 0 }, pin))} />
  }
  render(<Input />)
  await user.selectOptions(screen.getByLabelText('Source type for Prices'), 'query')
  expect(screen.queryByLabelText('Table for Prices')).toBeNull()
  const statement = 'SELECT id, name FROM prices WHERE id > ?'
  await user.type(screen.getByLabelText('SQL for Prices'), statement)
  await user.click(screen.getByText('Add parameter'))
  await user.selectOptions(screen.getByLabelText('Type of parameter 1'), 'INT32')
  await user.type(screen.getByLabelText('Value of parameter 1'), '3')
  await user.selectOptions(screen.getByLabelText('Connection for Prices'), 'Ledger · v2')
  expect(latest?.bindings[0]?.connection).toEqual({ id: ledger.id, version: 2,
    query: { statement, parameters: [{ name: 'parameter1', type: 'INT32', value: '3' }] } })
  expect(processing(JSON.stringify(latest))).toEqual(latest)
  await user.selectOptions(screen.getByLabelText('Source type for Prices'), 'table')
  expect(latest?.bindings[0]?.connection?.query).toBeUndefined()
})

test.each(['ORACLE', 'SQLSERVER'])('%s needs a named connection and offers table or query inputs', async product => {
  const user = userEvent.setup()
  const database = entry('Accounts', product, 'BOTH')
  function Input() {
    const [value, set] = useState(() => exampleRecipe(crypto.randomUUID(), 1, product))
    return <ConnectionPicker name="Accounts" format={product} usage="READ" entries={[database, ledger]}
      value={value.bindings[0]?.connection} busy={false} create={ignore} edit={ignore}
      change={pin => set(withConnection(value, { binding: 0 }, pin))} />
  }
  render(<Input />)
  const selector = screen.getByLabelText<HTMLSelectElement>('Connection for Accounts')
  expect([...selector.options].map(o => o.text)).toEqual(['Choose a connection', 'Accounts · v1'])
  await user.selectOptions(selector, 'Accounts · v1')
  expect(screen.getByLabelText('Table for Accounts')).toBeDefined()
  await user.selectOptions(screen.getByLabelText('Source type for Accounts'), 'query')
  expect(screen.getByLabelText('SQL for Accounts')).toBeDefined()
})

test('source and output stages choose and create their own connections', async () => {
  const user = userEvent.setup()
  const opened: [ConnectionTarget, string | undefined, string | undefined][] = []
  let latest: Recipe | undefined
  function Stages() {
    const [value, update] = useState<Recipe>(() => exampleRecipe(crypto.randomUUID(), 1, 'JSON'))
    const [selected, select] = useState(-1)
    latest = value
    return <StageEditor value={value} update={update} busy={false} tools={{ client, scope, signal: new AbortController().signal,
      run: action => action(), selected, select, enlarged: false, enlarge: () => undefined,
      settle: () => Promise.resolve(value), compose: () => Promise.resolve(value), hold: ignore, held: () => false, changed: false, epoch: 0, refresh: 0,
      connections: [feed, archive, { ...shared, version: 2 }],
      connect: (target, format, existing) => opened.push([target, format, existing?.name]) }} />
  }
  render(<Stages />)
  const input = screen.getByLabelText<HTMLSelectElement>('Connection for SourceRows')
  expect(within(input).getAllByRole('option').map(o => o.textContent)).toEqual(['Deployment default', 'Feed · v1', 'Shared · v2'])
  await user.selectOptions(input, 'Feed · v1')
  expect(latest?.bindings[0]?.connection).toEqual({ id: feed.id, version: 1 })
  expect(screen.queryByLabelText('File name for output')).toBeNull()
  await user.type(screen.getByLabelText('File name for SourceRows'), 'daily/a.json')
  await user.selectOptions(input, 'Shared · v2')
  expect(latest?.bindings[0]?.connection).toEqual({ id: shared.id, version: 2, resource: 'daily/a.json' })
  await user.selectOptions(input, 'Feed · v1')
  await user.click(screen.getByText('New connection for SourceRows'))
  await user.click(screen.getByText('Edit connection for SourceRows'))
  await user.click(within(screen.getByRole('group', { name: 'Stage order' })).getByText('Report'))
  const output = screen.getByLabelText<HTMLSelectElement>('Connection for output')
  expect(within(output).getAllByRole('option').map(o => o.textContent)).toEqual(['Deployment default', 'Archive · v1', 'Shared · v2'])
  await user.selectOptions(output, 'Archive · v1')
  expect(latest?.outputConnection).toEqual({ id: archive.id, version: 1 })
  await user.type(screen.getByLabelText('File name for output'), 'a')
  await user.clear(screen.getByLabelText('File name for output'))
  expect(JSON.stringify(latest?.outputConnection)).toBe(JSON.stringify({ id: archive.id, version: 1 }))
  await user.click(screen.getByText('New connection for output'))
  expect(opened).toEqual([[{ binding: 0 }, 'JSON', undefined], [{ binding: 0 }, 'JSON', 'Feed'], ['output', undefined, undefined]])
})
