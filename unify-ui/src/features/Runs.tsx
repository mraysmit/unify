import { Origins } from './Processing'
import { Button } from 'antd'
import { useEffect, useState } from 'react'
import type { Run, Sample } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

export function downloadFile(name: string, content: string, mime: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function SampleTable({ sample, name }: { sample: Sample, name: string }) {
  const [order, sort] = useState<{ index: number, ascending: boolean }>()
  const [selected, select] = useState<number>()
  const rows = sample.rows.map((row, index) => ({ row, index }))
  if (order) {
    const type = sample.lineage?.[order.index]?.type
    rows.sort((a, b) => {
      const left = a.row[order.index]
      const right = b.row[order.index]
      const result = left == null ? right == null ? 0 : -1 : right == null ? 1 :
        type === 'DOUBLE' || type === 'INT32' ? Number(left) - Number(right) : left.localeCompare(right)
      return order.ascending ? result : -result
    })
  }
  const detail = selected === undefined ? undefined : sample.rows[selected]
  const content = sample.prepared ?? sample.csv
  const format = sample.format ?? 'CSV'
  const ext = format.toLowerCase()
  return <>
    <h3>{name} · Preview</h3>
    <p>Destination unchanged. {sample.limitReached && 'A capped sample can omit matches and change totals.'}</p>
    <p role="status">{sample.rows.length} rows · {sample.limitReached ? 'Preview limit reached' : 'End of sample'}
      {' · '}{sample.engine === 'duckdb' ? 'DuckDB' : 'SQLite'} {sample.engineVersion}</p>
    <div className="sample" role="region" aria-label="Preview rows" tabIndex={0}>
      <table>
        <thead><tr>{sample.columns.map((column, i) => <th key={column} scope="col"
          aria-sort={order?.index === i ? order.ascending ? 'ascending' : 'descending' : 'none'}>
          <button onClick={() => sort({ index: i, ascending: order?.index !== i || !order.ascending })}>
            {column}{order?.index === i ? order.ascending ? ' ↑' : ' ↓' : ''}
          </button></th>)}</tr></thead>
        <tbody>{rows.map(({ row, index }) => <tr key={index} onClick={() => select(index)}>
          {row.map((cell, j) => <td key={j}>{j === 0 ?
            <button aria-label={'Inspect row ' + (index + 1)} aria-pressed={selected === index}
              onClick={() => select(index)}>{cell ?? 'NULL'}{cell === '' && '(empty)'}</button> :
            cell === null ? <em>NULL</em> : cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    {detail && <div className="rowDetail">
      <h3>Row {(selected ?? 0) + 1}</h3>
      <dl>{sample.columns.map((column, i) => <div key={column}>
        <dt>{column}</dt><dd>{detail[i] === '' ? '(empty)' : detail[i] ?? 'NULL'}</dd>
        <dd>{sample.lineage?.[i]?.origins.map(o => o.alias + ' v' + o.version + ' / ' + o.column).join(', ')}</dd>
      </div>)}</dl>
      <Button onClick={() => select(undefined)}>Close row details</Button>
    </div>}
    {!!sample.lineage?.length && <details>
      <summary>Field origins and stage counts</summary>
      <Origins columns={sample.lineage} />
      {Object.entries(sample.stageRows ?? {}).map(([key, value]) => <p key={key}>{key} · {value} rows</p>)}
    </details>}
    <p>{sample.skipped ?? 0} skipped · {format}</p>
    {content != null && <Button onClick={() => downloadFile('preview.' + ext, content,
      ext === 'csv' ? 'text/csv' : 'application/' + ext)}>Download preview {format}</Button>}
  </>
}

interface Props {
  client: Workbench['client']
  org: string
  ns: string
  executable: boolean
  refresh: number
}

export function RunHistory({ client, org, ns, executable, refresh }: Props) {
  const [items, setItems] = useState<Run[]>([])
  const [error, setError] = useState('')
  const [cursors, setCursors] = useState<string[]>([])
  const before = cursors.at(-1)
  const [revision, reload] = useState(0)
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

  return <div className="runs">
    <div className="toolbar">
      <h2>Run history</h2>
      <Button onClick={() => { setCursors([]); reload(n => n + 1) }}>Refresh history</Button>
    </div>
    {error && <p role="alert">{error}</p>}
    {!items.length && !error && <p>No runs to display in this namespace.</p>}
    {!!items.length && <p>On this page · {Array.from(new Set(items.map(item => item.status))).map(status =>
      status.toLowerCase() + ' ' + items.filter(item => item.status === status).length).join(' · ')}</p>}
    {items.map(item => <article key={item.id}>
      <div>
        <strong>{item.mode === 'PREVIEW' ? 'Preview' : 'Execution · v' + item.pipelineVersion} · {item.status}</strong>
        <p>{new Date(item.startedAt ?? item.submittedAt).toLocaleString()} · {item.actor} · {item.engine} {item.engineVersion}</p>
        <div>{item.recordsRead} read · {item.recordsWritten} prepared · {item.rejected} rejected</div>
        <div>{item.skipped ?? 0} skipped · {item.outputFormat} {item.phase}</div>
        {item.mode === 'EXECUTION' && <div>Destination · <strong>{item.destination}</strong>
          {item.destination === 'COMMITTED' && !['H2', 'SQLITE'].includes(item.outputFormat ?? '') &&
            <code> {item.replaces ? 'output' : item.id}.{(item.outputFormat ?? 'CSV').toLowerCase()}</code>}
          {item.destination === 'UNKNOWN' && ' · Check the destination before repeating this run.'}</div>}
        {item.issue && <p>{item.issue}</p>}
        <details><summary>Run details</summary>
          <p>Run {item.id}</p>
          {item.pipelineId && <p>Pipeline {item.pipelineId} · v{item.pipelineVersion}</p>}
          <p>Reader {item.readerId} · v{item.readerVersion}</p>
        </details>
      </div>
      {!item.endedAt && executable && <Button disabled={item.cancelRequested} onClick={() => cancel(item.id)}>
        {item.cancelRequested ? 'Cancellation requested' : 'Cancel run'}
      </Button>}
    </article>)}
    {(before || items.length === 25) && <div className="toolbar">
      <Button disabled={!before} onClick={() => setCursors(cursors.slice(0, -1))}>Newer runs</Button>
      <Button disabled={items.length < 25} onClick={() => {
        const last = items.at(-1)
        if (last) setCursors([...cursors, last.id])
      }}>Older runs</Button>
    </div>}
  </div>
}
