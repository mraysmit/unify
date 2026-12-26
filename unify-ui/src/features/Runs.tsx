import { Button } from 'antd'
import { CodeOutlined, InfoCircleOutlined, ReloadOutlined, RightOutlined, WarningOutlined } from './icons'
import { useEffect, useState } from 'react'
import { databases, type HistoryFilters, type Page, type Run } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { Dialog, PageHeading } from './Controls'
import { engineName, StageRecords } from './Results'

const outcomes = {
  QUEUED: ['Queued', 'blue'], RUNNING: ['Running', 'blue'], COMPLETED: ['Completed', 'green'], FAILED: ['Failed', 'red'],
  CANCELLED: ['Cancelled', 'amber'], ABANDONED: ['Abandoned', 'red'],
} as const
const destinations = { NOT_STARTED: 'Not started', COMMITTED: 'Committed', UNKNOWN: 'Unknown' } as const

const kind = (item: Run) => item.mode === 'PREVIEW' ? 'Preview' : 'Execution'
const when = (item: Run) => new Date(item.startedAt ?? item.submittedAt).toLocaleString()

export function Status({ run }: { run: Pick<Run, 'status'> }) {
  const [label, colour] = outcomes[run.status]
  return <span className={'badge ' + colour}>{label}</span>
}

function written(run: Run) {
  if (run.destination !== 'COMMITTED') return undefined
  if (run.outputName) return run.outputName
  return databases.some(product => product === run.outputFormat) ? undefined
    : (run.replaces ? 'output' : run.id) + '.' + (run.outputFormat ?? 'CSV').toLowerCase()
}

interface Props {
  client: Workbench['client']
  org: string
  ns: string
  executable: boolean
  refresh: number
  repeat?: (item: Run) => void
  workbench: () => void
}

function Filters({ client, org, ns, apply }: Pick<Props, 'client' | 'org' | 'ns'> & { apply: (filters: HistoryFilters) => void }) {
  const [pipelines, setPipelines] = useState<Page['entries']>([])
  const [failed, setFailed] = useState(false)
  const [invalid, setInvalid] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    client.pipelines({ org, ns }, controller.signal).then(setPipelines).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [client, org, ns])
  return <form className="card cardBody" aria-label="Run filters" onReset={() => { setInvalid(false); apply({}) }}
    onSubmit={e => {
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      const from = String(data.get('from') || '')
      const to = String(data.get('to') || '')
      if (from && to && new Date(from) >= new Date(to)) { setInvalid(true); return }
      setInvalid(false)
      const status = Object.keys(outcomes).find(value => value === data.get('status')) as Run['status'] | undefined
      const pipelineId = String(data.get('pipeline') || '')
      apply({ ...(pipelineId && { pipelineId }), ...(status && { status }),
        ...(from && { from: new Date(from).toISOString() }), ...(to && { to: new Date(to).toISOString() }) })
    }}>
    <div className="fields">
      <label>Filter by pipeline<select name="pipeline" disabled={failed}>
        <option value="">All pipelines</option>
        {pipelines.map(p => <option value={p.id} key={p.id}>{p.name}</option>)}
      </select></label>
      <label>Filter by status<select name="status">
        <option value="">All statuses</option>
        {Object.entries(outcomes).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
      </select></label>
      <label>Submitted from<input name="from" type="datetime-local" /></label>
      <label>Submitted before<input name="to" type="datetime-local" /></label>
    </div>
    {invalid && <p role="alert" className="failure">The end time must be later than the start time.</p>}
    {failed && <p role="alert" className="failure">Pipeline names could not be loaded. The other filters are available.</p>}
    <div className="row end"><span className="hint">Times are local.</span>
      <Button htmlType="reset">Clear filters</Button><Button htmlType="submit" type="primary">Apply filters</Button></div>
  </form>
}

export function RunHistory({ client, org, ns, executable, refresh, workbench, repeat }: Props) {
  const [filters, setFilters] = useState<HistoryFilters>({})
  const [loading, setLoading] = useState(true)
  const [items, setItems] = useState<Run[]>([])
  const [error, setError] = useState('')
  const [cursors, setCursors] = useState<string[]>([])
  const before = cursors.at(-1)
  const [revision, reload] = useState(0)
  const [opened, open] = useState<string>()
  const [lifetime] = useState(() => new AbortController())
  useEffect(() => () => lifetime.abort(), [lifetime])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const scope = { org, ns }
    let retry: number | undefined
    async function load() {
      try {
        const current = await client.history(scope, signal, before, filters)
        if (signal.aborted) return
        setLoading(false)
        setItems(current)
        setError('')
        const active = current.find(value => !value.endedAt)
        if (!active) return
        const update = (value: Run) => {
          if (!signal.aborted) setItems(list => list.map(row => row.id === value.id ? value : row))
        }
        try {
          await client.events(scope, active.id, signal, update)
        } catch {
          if (signal.aborted) return
          update(await client.snapshot(scope, active.id, signal))
        }
        if (!signal.aborted) retry = window.setTimeout(load, 1000)
      } catch {
        if (!signal.aborted) setError('Could not refresh run history. Check the latest status before retrying a run.')
      }
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(retry) }
  }, [client, org, ns, refresh, revision, before, filters])

  async function cancel(id: string) {
    try {
      await client.cancel({ org, ns }, id, lifetime.signal)
      reload(n => n + 1)
    } catch {
      if (!lifetime.signal.aborted) setError('Cancellation was not confirmed. Refresh history to check the outcome.')
    }
  }
  const total = (...statuses: Run['status'][]) => items.filter(item => statuses.includes(item.status)).length
  const cancelling = (item: Run) => !item.endedAt && executable && <Button disabled={item.cancelRequested} onClick={() => cancel(item.id)}>
    {item.cancelRequested ? 'Cancellation requested' : 'Cancel run'}</Button>
  const detail = items.find(item => item.id === opened)

  return <>
    <PageHeading title="Run history" about="runs" description="Inspect outcomes, record counts and the definitions used for each run.">
      <Button icon={<ReloadOutlined />} onClick={() => { setCursors([]); reload(n => n + 1) }}>Refresh history</Button>
      <Button icon={<CodeOutlined />} onClick={workbench}>Open Workbench</Button>
    </PageHeading>
    <Filters client={client} org={org} ns={ns} apply={value => {
      setCursors([])
      setLoading(true)
      setItems([])
      setError('')
      setFilters(value)
    }} />
    {error && <div className="failure" role="alert">{error}</div>}
    <dl className="stats">{([['Runs on this page', items.length], ['Queued or running', total('QUEUED', 'RUNNING')], ['Completed', total('COMPLETED')],
      ['Failed or abandoned', total('FAILED', 'ABANDONED')], ['Cancelled', total('CANCELLED')]] as const).map(([label, value]) =>
      <div key={label} className="card"><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {loading && !error && <p role="status">Loading runs…</p>}
    {!loading && !items.length && !error && <p className="notice"><InfoCircleOutlined />
      <span>{before ? 'No older runs.' : Object.keys(filters).length ? 'No runs match these filters.'
        : 'No runs in this namespace yet. Previews and executions appear here.'}</span></p>}
    {!!items.length && <div className="card tableWrap listing runs"><table>
      <thead><tr><th scope="col">Operation</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col">Engine</th><th scope="col">Result rows</th>
        <th scope="col">Started</th><th scope="col">Submitted by</th><th scope="col">Destination</th><th scope="col"><span className="unseen">Actions</span></th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td><strong>{item.pipelineName || (item.pipelineId ? 'Pipeline' : 'Workspace draft')}</strong>
          <small><code>{item.id.slice(0, 8)}</code>{item.pipelineVersion ? ' · v' + item.pipelineVersion : ' · Draft'}</small></td>
        <td>{kind(item)}</td><td><Status run={item} /></td><td>{engineName(item.engine)}</td><td>{item.recordsWritten}</td>
        <td>{when(item)}</td><td>{item.actor}</td><td>{destinations[item.destination]}</td>
        <td><div className="row">{cancelling(item)}<button type="button" className="iconButton" aria-label={'Inspect run ' + item.id.slice(0, 8)}
          onClick={() => open(item.id)}><RightOutlined /></button></div></td></tr>)}</tbody>
    </table></div>}
    {(before || items.length === 25) && <div className="row pager">
      <Button disabled={!before} onClick={() => setCursors(cursors.slice(0, -1))}>Newer runs</Button>
      <Button disabled={items.length < 25} onClick={() => {
        const last = items.at(-1)
        if (last) setCursors([...cursors, last.id])
      }}>Older runs</Button>
    </div>}
    <RunDetails detail={detail} close={() => open(undefined)}>
      {detail && <>{cancelling(detail)}
        {executable && repeat && detail.mode === 'EXECUTION' && detail.endedAt && detail.pipelineId && detail.pipelineVersion &&
          <Button type="primary" onClick={() => { open(undefined); repeat(detail) }}>Repeat original run</Button>}
      </>}
    </RunDetails>
  </>
}

export function RunDetails({ detail, close, children }: { detail?: Run, close: () => void, children?: React.ReactNode }) {
  return <Dialog wide open={!!detail} close={close} title={detail ? kind(detail) + ' · ' + (detail.pipelineName || 'Pipeline') + (detail.pipelineVersion ? ' v' + detail.pipelineVersion : '') : ''}
      subtitle={detail && when(detail) + ' · submitted by ' + detail.actor}
      footer={<>{children}<Button onClick={close}>Close</Button></>}>
      {detail && <>
        <div className="row"><Status run={detail} /><span className="badge">{kind(detail)}</span><span className="badge blue">{engineName(detail.engine)} {detail.engineVersion}</span></div>
        <dl className="stats small">{([['Records read', detail.recordsRead], ['Records prepared', detail.recordsWritten], ['Rejected', detail.rejected],
          ['Skipped', detail.skipped ?? 0]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <StageRecords stageRows={detail.stageRows} joins={detail.joins} />
        {detail.issue && <p className="failure">{detail.issue}</p>}
        <dl className="pairs"><dt>Destination outcome</dt><dd>{destinations[detail.destination]}</dd>
          {written(detail) && <><dt>Output</dt><dd><code>{written(detail)}</code></dd></>}
          <dt>Output format</dt><dd>{detail.outputFormat ?? 'CSV'}</dd>
          {detail.phase && <><dt>Last phase</dt><dd>{detail.phase}</dd></>}
          <dt>Run</dt><dd><code>{detail.id}</code></dd>
          {detail.repeatOf && <><dt>Repeat of</dt><dd><code>{detail.repeatOf}</code></dd></>}
          {detail.pipelineId && <><dt>Pipeline</dt><dd><code>{detail.pipelineId}</code> · v{detail.pipelineVersion}</dd></>}
          <dt>Reader</dt><dd><code>{detail.readerId}</code> · v{detail.readerVersion}</dd></dl>
        {detail.destination === 'UNKNOWN' && <p className="notice amber"><WarningOutlined /><span>Check the destination before repeating this run.</span></p>}
      </>}
    </Dialog>
}
