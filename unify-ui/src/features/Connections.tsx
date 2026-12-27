import { Button } from 'antd'
import { InfoCircleOutlined, LinkOutlined, PlusOutlined, SafetyCertificateOutlined } from './icons'
import { useState } from 'react'
import { connectors, databases, type Endpoint, type ConnectionPin, type ConnectionSettings, type Page, type Recipe, type Selection, type Version } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { EditorPage } from './Controls'
import { HelpTip } from './HelpTip'
import { StageParameters } from './StageParameters'

type Entry = Page['entries'][number]
type Direction = 'READ' | 'WRITE'
/** Where a saved connection returns to. Without a target it only updates the library. */
export type ConnectionTarget = { binding: number } | 'output'
export type ConnectionTask = { connector: string, usage: string, existing?: Version, target?: ConnectionTarget, settings?: ConnectionSettings }

const files = ['CSV', 'JSON', 'XML']
const remoteDatabase = (kind: string) => kind === 'ORACLE' || kind === 'SQLSERVER'
export const connectorFor = (format = 'CSV') => files.includes(format) ? 'FILE' : format
const labels: Record<string, string> = { FILE: 'Files (CSV, JSON or XML)', H2: 'H2 database', SQLITE: 'SQLite database',
  ORACLE: 'Oracle Database', SQLSERVER: 'Microsoft SQL Server', HTTP_JSON: 'HTTP JSON' }
export const formatLabel = (format: string) => remoteDatabase(format) ? labels[format] : format
const locations: Record<string, readonly [string, string]> = {
  FILE: ['Base directory', 'A folder in this namespace\'s data directory, such as feeds/daily. Enter . for the directory itself.'],
  H2: ['JDBC URL', 'Starts with jdbc:h2: and names a database in this namespace\'s data directory, such as jdbc:h2:file:ledger.'],
  SQLITE: ['JDBC URL', 'Starts with jdbc:sqlite: and names a database in this namespace\'s data directory, such as jdbc:sqlite:ledger.db.'],
  ORACLE: ['JDBC URL', 'Use the approved service URL, such as jdbc:oracle:thin:@tcps://db.example.org:2484/ledger.'],
  SQLSERVER: ['JDBC URL', 'Use the approved database URL, such as jdbc:sqlserver://db.example.org:1433;databaseName=Ledger.'],
  HTTP_JSON: ['Base URL', 'Starts with https://, such as https://rates.example.com/v1. Each source adds its own path and query.'],
}
export const uses: Record<string, string> = { READ: 'Reading', WRITE: 'Writing', BOTH: 'Reading and writing' }

export function chosen(recipe: Recipe, target: ConnectionTarget) {
  return target === 'output' ? recipe.outputConnection : recipe.bindings[target.binding]?.connection
}

export function withConnection(recipe: Recipe, target: ConnectionTarget, pin: ConnectionPin | undefined): Recipe {
  if (target === 'output') return { ...recipe, outputConnection: pin }
  return { ...recipe, bindings: recipe.bindings.map((b, i) => i === target.binding ? { ...b, connection: pin } : b) }
}

export function compatible(entries: Entry[], format: string | undefined, usage: Direction) {
  return entries.filter(c => c.connector === connectorFor(format) && (c.endpoint?.usage === 'BOTH' || c.endpoint?.usage === usage))
}

const keyOf = (pin: ConnectionPin) => pin.id + '/' + pin.version

interface PickerProps {
  name: string
  format?: string
  usage: Direction
  value?: ConnectionPin | null
  entries: Entry[]
  busy: boolean
  change: (pin: ConnectionPin | undefined) => void
  create: () => void
  edit: (entry: Entry) => void
}

export function ConnectionPicker({ name, format, usage, value, entries, busy, change, create, edit }: PickerProps) {
  const choices = compatible(entries, format, usage).map(c => ({ id: c.id, version: c.version, name: c.name }))
  const known = value && entries.find(c => c.id === value.id)
  const listed = value && choices.some(c => keyOf(c) === keyOf(value))
  const kind = connectorFor(format)
  const remote = remoteDatabase(kind)
  const database = usage === 'READ' && databases.some(product => product === kind)
  const query = database && value?.query
  const extension = '.' + (format ?? 'CSV').toLowerCase()
  const [label, hint] = kind === 'HTTP_JSON' ? ['Path and query', 'Added to the base URL, such as rates?date=2026-12-01. Leave blank for the base URL alone.']
    : kind !== 'FILE' ? ['Table', usage === 'WRITE' ? 'An existing table. New rows are added to it.' : 'An existing table with a column for each field.']
      : ['File name', 'Below the base directory, such as daily/holdings' + extension + '.' +
        (usage === 'WRITE' ? ' Leave blank to name each file after its run.' : '')]
  const help = 'resource-' + name
  return <div className="connection">
    <div className="row">
      <label>Connection for {name}<select disabled={busy} value={value ? keyOf(value) : ''} onChange={e => {
        const next = choices.find(c => keyOf(c) === e.target.value)
        change(next && { ...value, id: next.id, version: next.version })
      }}>
        <option value="" disabled={remote}>{remote ? 'Choose a connection' : 'Deployment default'}</option>
        {value && !listed && <option value={keyOf(value)}>{known?.name ?? 'Unavailable connection'} · v{value.version}</option>}
        {choices.map(c => <option key={keyOf(c)} value={keyOf(c)}>{c.name} · v{c.version}</option>)}
      </select></label>
      <Button icon={<PlusOutlined />} disabled={busy} onClick={create}>New connection for {name}</Button>
      {known && <Button disabled={busy} onClick={() => edit(known)}>Edit connection for {name}</Button>}
    </div>
    {value && known && known.version > value.version &&
      <p className="hint">Version {known.version} is available. This pipeline keeps v{value.version} until you select another.</p>}
    {value && <>
      {database && <label>Source type for {name}<select disabled={busy} value={query ? 'query' : 'table'}
        onChange={e => change({ id: value.id, version: value.version,
          query: e.target.value === 'query' ? { statement: '', parameters: [] } : undefined })}>
        <option value="table">Table</option><option value="query">Source query</option>
      </select></label>}
      {query ? <fieldset disabled={busy}>
        <legend>Source query for {name}</legend>
        <label>SQL for {name}<textarea rows={4} maxLength={8192} spellCheck={false} aria-describedby={help}
          placeholder="SELECT id, name FROM prices WHERE id > ? ORDER BY id"
          value={query.statement} onChange={e => change({ ...value, query: { ...query, statement: e.target.value } })} /></label>
        <p id={help} className="hint">Select columns from one table. Use AS to match the reader fields in order.
          WHERE compares columns to parameters. ORDER BY is optional. Preview uses the sample. The database runs the query during execution.</p>
        <StageParameters value={query.parameters ?? []} change={parameters => change({ ...value, query: { ...query, parameters } })} />
      </fieldset> : <>
        <label>{label} for {name}<input disabled={busy} maxLength={1000} spellCheck={false} autoComplete="off" aria-describedby={help}
          value={value.resource ?? ''} onChange={e => change({ ...value, resource: e.target.value || undefined })} /></label>
        <p id={help} className="hint">{hint}{remote && ' Use the exact case of the table name or schema.table.'}</p>
      </>}
    </>}
  </div>
}

interface EditorProps {
  client: Workbench['client']
  scope: Selection
  signal: AbortSignal
  busy: boolean
  run: (work: () => Promise<void>) => Promise<void>
  report: (message: string, failed?: boolean) => void
  task: ConnectionTask
  back?: string
  changed?: (settings: ConnectionSettings) => void
  saved: (version: Version) => void
  close: () => void
  /** Whose configuration is being edited. */
  place?: string
}

export function ConnectionEditor({ client, scope, signal, busy, run, report, task, back, changed, saved, close, place }: EditorProps) {
  const { existing, target } = task
  const [value, setValue] = useState<ConnectionSettings>(task.settings ?? {
    name: existing?.name ?? '', description: existing?.description ?? '',
    endpoint: existing?.endpoint ?? { connector: existing?.connector ?? task.connector, usage: task.usage, location: '' },
  })
  const { endpoint } = value
  function edit(patch: Partial<ConnectionSettings>) {
    report('')
    const next = { ...value, ...patch }
    setValue(next)
    changed?.(next)
  }
  const point = (patch: Partial<Endpoint>) => edit({ endpoint: { ...endpoint, ...patch } })
  const milliseconds = (text: string) => text === '' ? undefined : Number(text)
  function check(mode: 'validate' | 'test' | 'get') {
    void run(async () => {
      const result = await client.checkConnection(scope, value, mode, signal)
      report(result.detail, !result.successful)
    })
  }
  const http = endpoint.connector === 'HTTP_JSON'
  const headers = endpoint.headers ?? []
  const remote = remoteDatabase(endpoint.connector)
  const secured = http || remote || endpoint.connector === 'H2'
  const [location, example] = locations[endpoint.connector] ?? ['Location', '']
  return <EditorPage title="Configure connection" about="connection" saveHelp="saveConnection" subtitle={place} busy={busy} save="Save connection" close={close}
    back={back ?? (target ? 'Back to Workbench' : 'Back to Connections')}
    badge={<span className="badge">{existing ? existing.name + ' · v' + existing.version : 'New'}</span>}
    submit={() => run(async () => saved(await client.saveConnection(scope, value, signal, existing)))}>
    <div className="fields">
      <label>Connection name<input required maxLength={100} disabled={busy || !!existing} value={value.name}
        onChange={e => edit({ name: e.target.value })} /></label>
      <label>Connector<select disabled={busy || !!existing || !!target} value={endpoint.connector} onChange={e =>
        edit({ endpoint: { connector: e.target.value, usage: e.target.value === 'HTTP_JSON' ? 'READ' : endpoint.usage, location: '' } })}>
        {connectors.map(c => <option key={c} value={c}>{labels[c]}</option>)}
      </select></label>
      <label>Used for<select disabled={busy || http} value={endpoint.usage} onChange={e => point({ usage: e.target.value })}>
        {Object.entries(uses).filter(([key]) => target === undefined || key === 'BOTH' || key === task.usage)
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <div className="described"><label>{location}<input required maxLength={1000} disabled={busy} spellCheck={false} autoComplete="off"
        aria-describedby="location-help" value={endpoint.location} onChange={e => point({ location: e.target.value })} /></label>
        <p id="location-help" className="hint">{example} Never enter a password, token or key here.</p></div>
      <div className="described"><label>Credential reference<input required={remote} maxLength={200} disabled={busy || !secured} spellCheck={false} autoComplete="off"
        aria-describedby="credential-help" value={endpoint.credential ?? ''}
        onChange={e => point({ credential: e.target.value || undefined })} /></label>
        <p id="credential-help" className="hint">{remote ? 'Enter the credential reference approved for this JDBC URL in the namespace.'
          : secured ? 'Names a secret held on the server for this namespace, such as workspace/rates-reader. Leave blank if the endpoint needs none.'
          : 'Files and SQLite databases need no credential.'}</p></div>
      <label>Connection description<textarea rows={2} maxLength={2000} disabled={busy} value={value.description}
        onChange={e => edit({ description: e.target.value })} /></label>
      {http && <>
        <fieldset disabled={busy}>
          <legend>Request headers</legend>
          <p className="hint">Select names only. The server supplies values from headers.properties in this namespace.
            Accept defaults to application/json. Use the credential reference for authorisation.</p>
          {['Accept', 'Accept-Language', 'User-Agent', 'X-Request-ID'].map(header => {
            const other = headers.filter(h => h.toLowerCase() !== header.toLowerCase())
            return <label key={header}><input type="checkbox" checked={other.length !== headers.length}
              onChange={e => point({ headers: e.target.checked ? [...other, header] : other })} />{header}</label>
          })}
        </fieldset>
      </>}
      {(http || remote) && <>
        <label>Connect timeout (ms)<input type="number" min={1} max={30000} placeholder="10000" disabled={busy}
          value={endpoint.connectTimeoutMs ?? ''} onChange={e => point({ connectTimeoutMs: milliseconds(e.target.value) })} /></label>
        <label>Read timeout (ms)<input type="number" min={1} max={60000} placeholder="30000" disabled={busy}
          value={endpoint.readTimeoutMs ?? ''} onChange={e => point({ readTimeoutMs: milliseconds(e.target.value) })} /></label>
      </>}
    </div>
    <p className="notice"><InfoCircleOutlined /><span>A connection says where an endpoint is. Each pipeline chooses the file, table, source query or path to use there.
      {target && ' Your pipeline edits are kept while you work here.'} Validate settings checks required fields and syntax without contacting
      anything. Test connection contacts the endpoint without reading records.{http && ' Test with GET request sends one request.'} A
      test is optional and is not stored.</span></p>
    <div className="row">
      <Button icon={<SafetyCertificateOutlined />} disabled={busy} onClick={() => check('validate')}>Validate settings</Button><HelpTip about="validate" />
      <Button icon={<LinkOutlined />} disabled={busy} onClick={() => check('test')}>{http ? 'Test connection (handshake)' : 'Test connection'}</Button>
      {http && <Button disabled={busy} onClick={() => check('get')}>Test with GET request</Button>}
    </div>
  </EditorPage>
}
