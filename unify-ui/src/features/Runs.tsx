import { Button } from 'antd'
import { CodeOutlined, InfoCircleOutlined, ReloadOutlined, RightOutlined, WarningOutlined } from './icons'
import { useEffect, useState } from 'react'
import type { Run } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { Dialog, PageHeading } from './Controls'
import { engineName } from './Results'

const outcomes = {
  QUEUED: ['Queued', 'blue'], RUNNING: ['Running', 'blue'], COMPLETED: ['Completed', 'green'], FAILED: ['Failed', 'red'],
  CANCELLED: ['Cancelled', 'amber'], ABANDONED: ['Abandoned', 'red'],
} as const
const destinations = { NOT_STARTED: 'Not started', COMMITTED: 'Committed', UNKNOWN: 'Unknown' } as const

function Status({ run }: { run: Run }) {
  const [label, colour] = outcomes[run.status]
  return <span className={'badge ' + colour}>{label}</span>
}

function written(run: Run) {
  if (run.destination !== 'COMMITTED') return undefined
  if (run.outputName) return run.outputName
  return ['H2', 'SQLITE'].includes(run.outputFormat ?? '') ? undefined
    : (run.replaces ? 'output' : run.id) + '.' + (run.outputFormat ?? 'CSV').toLowerCase()
}

interface Props {
  client: Workbench['client']
  org: string
  ns: string
  executable: boolean
  refresh: number
  workbench: () => void
}

export function RunHistory({ client, org, ns, executable, refresh, workbench }: Props) {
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
        const current = await client.history(scope, signal, before)
        if (signal.aborted) return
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
  }, [client, org, ns, refresh, revision, before])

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
  const kind = (item: Run) => item.mode === 'PREVIEW' ? 'Preview' : 'Execution'
  const when = (item: Run) => new Date(item.startedAt ?? item.submittedAt).toLocaleString()

  return <>
    <PageHeading title="Run history" about="runs" description="Inspect outcomes, record counts and the definitions used for each run.">
      <Button icon={<ReloadOutlined />} onClick={() => { setCursors([]); reload(n => n + 1) }}>Refresh history</Button>
      <Button icon={<CodeOutlined />} onClick={workbench}>Open Workbench</Button>
    </PageHeading>
    {error && <div className="failure" role="alert">{error}</div>}
    <dl className="stats">{([['Runs on this page', items.length], ['Queued or running', total('QUEUED', 'RUNNING')], ['Completed', total('COMPLETED')],
      ['Failed or abandoned', total('FAILED', 'ABANDONED')], ['Cancelled', total('CANCELLED')]] as const).map(([label, value]) =>
      <div key={label} className="card"><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {!items.length && !error && <p className="notice"><InfoCircleOutlined /><span>No runs in this namespace yet. Previews and executions appear here.</span></p>}
    {!!items.length && <div className="card tableWrap listing runs"><table>
      <thead><tr><th scope="col">Operation</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col">Engine</th><th scope="col">Result rows</th>
        <th scope="col">Started</th><th scope="col">Submitted by</th><th scope="col">Destination</th><th scope="col"><span className="unseen">Actions</span></th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td><strong>{item.pipelineVersion ? 'Pipeline v' + item.pipelineVersion : 'Workspace draft'}</strong><small><code>{item.id.slice(0, 8)}</code></small></td>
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
    <Dialog wide open={!!detail} close={() => open(undefined)} title={detail ? kind(detail) + (detail.pipelineVersion ? ' of pipeline v' + detail.pipelineVersion : '') : ''}
      subtitle={detail && when(detail) + ' · submitted by ' + detail.actor}
      footer={detail && <>{cancelling(detail)}<Button onClick={() => open(undefined)}>Close</Button></>}>
      {detail && <>
        <div className="row"><Status run={detail} /><span className="badge">{kind(detail)}</span><span className="badge blue">{engineName(detail.engine)} {detail.engineVersion}</span></div>
        <dl className="stats small">{([['Records read', detail.recordsRead], ['Records prepared', detail.recordsWritten], ['Rejected', detail.rejected],
          ['Skipped', detail.skipped ?? 0]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {detail.issue && <p className="failure">{detail.issue}</p>}
        <dl className="pairs"><dt>Destination outcome</dt><dd>{destinations[detail.destination]}</dd>
          {written(detail) && <><dt>Output</dt><dd><code>{written(detail)}</code></dd></>}
          <dt>Output format</dt><dd>{detail.outputFormat ?? 'CSV'}</dd>
          {detail.phase && <><dt>Last phase</dt><dd>{detail.phase}</dd></>}
          <dt>Run</dt><dd><code>{detail.id}</code></dd>
          {detail.pipelineId && <><dt>Pipeline</dt><dd><code>{detail.pipelineId}</code> · v{detail.pipelineVersion}</dd></>}
          <dt>Reader</dt><dd><code>{detail.readerId}</code> · v{detail.readerVersion}</dd></dl>
        {detail.destination === 'UNKNOWN' && <p className="notice amber"><WarningOutlined /><span>Check the destination before repeating this run.</span></p>}
      </>}
    </Dialog>
  </>
}
