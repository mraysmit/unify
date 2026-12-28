import { Button } from 'antd'
import { Fragment, useState } from 'react'
import type { PreviewIssue, Progress, Sample } from '../api/configuration'
import { Dialog, Tabs } from './Controls'
import {
  ArrowDownOutlined, ArrowUpOutlined, CheckCircleOutlined, DownloadOutlined, EditOutlined, EyeOutlined, InfoCircleOutlined, PlayCircleOutlined,
  StopOutlined, SwapOutlined, TableOutlined, WarningOutlined,
} from './icons'
import { originsOf } from './Processing'

export function downloadFile(name: string, content: string | Uint8Array, mime: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type: typeof content === 'string' ? mime + ';charset=utf-8' : mime }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

const engines: Record<string, string> = { duckdb: 'DuckDB', sqlite: 'SQLite' }
export const engineName = (engine = '') => engines[engine.toLowerCase()] ?? engine

/** The last preview: its rows, or the issues that stopped it. An edit since then makes it an earlier one. */
export interface PreviewOutcome {
  id: string
  name: string
  sample?: Sample
  issues: PreviewIssue[]
  earlier: boolean
}

export function previewStatus({ name, sample, issues: [first], earlier }: PreviewOutcome) {
  if (sample) return earlier ? 'Earlier preview · Preview again' : name + ' · ' + sample.rows.length + ' rows'
  if (earlier) return 'Earlier issue · Preview again'
  return first?.stage ? 'Failed at ' + first.stage : 'Preview needs attention'
}

const plural = (count: number, one: string) => count + ' ' + one + (count === 1 ? '' : 's')

function Value({ children }: { children: string | null | undefined }) {
  return children == null ? <span className="null">NULL</span> : children || '(empty)'
}

function Empty({ icon, title, children }: { icon: React.ReactNode, title: string, children?: React.ReactNode }) {
  return <div className="emptyState">{icon}<h3>{title}</h3>{children}</div>
}

function Summary({ status, sample, failed }: { status: string, sample?: Sample, failed?: boolean }) {
  return <div className="resultSummary" role="status">
    <span className={failed ? 'problem' : 'good'}>{failed ? <WarningOutlined /> : <CheckCircleOutlined />} {status}</span>
    {sample && <><span>{sample.rows.length} rows · {sample.limitReached ? 'Preview limit reached' : 'End of sample'} · {engineName(sample.engine ?? 'sqlite')} {sample.engineVersion}</span>
      <span>{sample.skipped ?? 0} skipped</span></>}
    <span>Destination unchanged</span></div>
}

function Coverage({ sample }: { sample: Sample }) {
  const capped = sample.sources.filter(source => source.capped).map(source => source.alias)
  return capped.length ? <p className="resultMessage">Source sample capped: {capped.join(', ')}. Missing matches, uniqueness and totals are provisional.</p> : null
}

function Rows({ sample }: { sample: Sample }) {
  const [order, sort] = useState<{ index: number, ascending: boolean }>()
  const [opened, open] = useState<number>()
  const rows = sample.rows.map((row, index) => ({ row, origin: sample.origins[index] }))
  const type = (i: number) => sample.lineage?.[i]?.type
  const numeric = (i: number) => type(i) === 'DOUBLE' || type(i) === 'INT32'
  if (order) {
    rows.sort((a, b) => {
      const left = a.row[order.index]
      const right = b.row[order.index]
      const result = left == null ? right == null ? 0 : -1 : right == null ? 1 :
        numeric(order.index) ? Number(left) - Number(right) : left.localeCompare(right)
      return order.ascending ? result : -result
    })
  }
  const detail = opened === undefined ? undefined : rows[opened]
  const close = () => open(undefined)
  return <>
    <div className="sample tableWrap" role="region" aria-label="Preview rows" tabIndex={0}>
      <table>
        <thead><tr><th scope="col" className="rowNumber"><span aria-hidden="true">#</span><span className="unseen">Row</span></th>
          {sample.columns.map((column, i) => <th key={column} scope="col" className={numeric(i) ? 'numeric' : undefined}
            aria-sort={order?.index === i ? order.ascending ? 'ascending' : 'descending' : 'none'}>
            <button type="button" onClick={() => sort({ index: i, ascending: order?.index !== i || !order.ascending })}>
              {column}{order?.index !== i ? <SwapOutlined /> : order.ascending ? <ArrowUpOutlined /> : <ArrowDownOutlined />}
              <small aria-hidden="true">{type(i) === 'STRING' ? 'T' : type(i) === 'INT32' ? '#' : '◇'}</small>
            </button></th>)}</tr></thead>
        <tbody>{rows.map(({ row }, position) => <tr key={position} onClick={() => open(position)}>
          <td className="rowNumber"><button type="button" aria-label={'Inspect row ' + (position + 1)} onClick={() => open(position)}>{position + 1}</button></td>
          {row.map((cell, i) => <td key={i} className={numeric(i) ? 'numeric' : undefined}><Value>{cell}</Value></td>)}
        </tr>)}</tbody>
      </table>
      {!rows.length && <Empty icon={<TableOutlined />} title="No matching rows"><p>The preview returned no rows. Check the conditions and join keys of each stage.</p></Empty>}
    </div>
    <p className="tableFooter">{plural(rows.length, 'sample row')} · click a row for lineage</p>
    <Dialog title={'Result row ' + ((opened ?? 0) + 1)} subtitle="Inspect logical values and contributing source records." open={!!detail} close={close}
      footer={<Button type="primary" onClick={close}>Done</Button>}>
      {detail && <>
        <dl className="detailFields">{sample.columns.map((column, i) => <div key={column}><dt>{column}</dt><dd><Value>{detail.row[i]}</Value></dd></div>)}</dl>
        <RecordLineage sample={sample} origin={detail.origin} />
      </>}
    </Dialog>
  </>
}

/** The source records behind one row, with the values that the preview read from them. */
function RecordLineage({ sample, origin }: { sample: Sample, origin?: Sample['origins'][number] }) {
  const found = origin?.sources ?? []
  const total = found.reduce((sum, { records }) => sum + records.length, 0)
  return <>
    {found.some(({ records }) => records.length > 1) && <p>Aggregate result: {total} contributing records; no single source row.</p>}
    <h3>Record lineage</h3>
    {!found.length && <p className="hint">{origin && !origin.partial ? 'No source record is behind this row.' : 'The source records behind this row could not be traced.'}</p>}
    {found.map(({ alias, records }) => {
      const source = sample.sources.find(s => s.alias === alias)
      return <Fragment key={alias}>
        <p className="keyValue"><span>{alias}</span><strong>Source record{records.length === 1 ? '' : 's'} {records.join(', ')}</strong></p>
        {source && <div className="framed tableWrap" role="region" aria-label={alias + ' records'} tabIndex={0}><table>
          <thead><tr><th scope="col" className="rowNumber"><span aria-hidden="true">#</span><span className="unseen">Record</span></th>
            {source.columns.map(column => <th key={column} scope="col">{column}</th>)}</tr></thead>
          <tbody>{records.map(record => <tr key={record}><td className="rowNumber">{record}</td>
            {source.rows[source.records.indexOf(record)]?.map((cell, i) => <td key={i}><Value>{cell}</Value></td>)}</tr>)}</tbody></table></div>}
      </Fragment>
    })}
    {!!found.length && origin?.partial && <p className="hint">More records contribute to this row than are listed here.</p>}
  </>
}

function Download({ sample, disabled }: { sample: Sample, disabled?: boolean }) {
  const content = sample.preparedBase64 == null ? sample.prepared ?? sample.csv
    : Uint8Array.from(atob(sample.preparedBase64), ch => ch.charCodeAt(0))
  const format = sample.format ?? 'CSV'
  const ext = format.toLowerCase()
  if (content == null) return null
  return <Button type="text" icon={<DownloadOutlined />} disabled={disabled} onClick={() => downloadFile('preview.' + ext, content,
    ext === 'csv' ? 'text/csv' : 'application/' + ext)}>Download preview {format}</Button>
}

function Schema({ sample }: { sample: Sample }) {
  return <><div className="tableWrap"><table aria-label="Result schema">
    <thead><tr><th scope="col">Column</th><th scope="col">Logical type</th><th scope="col">Nullability</th><th scope="col">Origin</th></tr></thead>
    <tbody>{(sample.lineage ?? []).map(field => <tr key={field.name}><td className="mono">{field.name}</td><td className="schemaType">{field.type}</td>
      <td><span className={field.nullable ? 'badge amber' : 'badge'}>{field.nullable ? 'Nullable' : 'Required'}</span></td><td>{originsOf(field)}</td></tr>)}</tbody>
  </table></div><p className="tableFooter">Schema is part of the portable pipeline contract.</p></>
}

type Locate = (name: string) => (() => void) | undefined

function Issues({ issues, sample, locate }: { issues: PreviewIssue[], sample?: Sample, locate: Locate }) {
  if (!issues.length) {
    return <Empty icon={<CheckCircleOutlined />} title="No issues in this sample"><p>A preview checks sample data, not every record in a future source.</p></Empty>
  }
  return <ul className="issues">{issues.map(({ severity, stage, message, records }, i) => {
    const go = stage ? locate(stage) : undefined
    // A warning comes from a join, from a check that leaves records out, or from the trace of the whole preview.
    const effect = severity === 'ERROR' ? 'Destination not started'
      : !stage || sample?.joins.some(join => join.stage === stage) ? 'No rows rejected' : 'Records left out'
    return <li key={i} className={severity === 'ERROR' ? 'issueRow error' : 'issueRow'}>
      {severity === 'ERROR' ? <WarningOutlined /> : <InfoCircleOutlined />}
      <div><strong>{stage ?? 'Preview'}</strong><p>{message}</p>
        <div className="issueMeta">{!!records.length && 'Source records: ' + records.map(r => r.alias + ' ' + r.records.join(', ')).join('; ') + ' · '}{effect}</div>
        {go && <Button size="small" icon={<EditOutlined />} onClick={go}>Go to {stage}</Button>}</div>
    </li>
  })}</ul>
}

export function StageRecords({ stageRows, joins = [] }: { stageRows: Sample['stageRows'], joins: Sample['joins'] | undefined }) {
  if (!stageRows || !Object.keys(stageRows).length) return null
  const matched = (alias: string, records: number, unmatched: number) => (records - unmatched) + ' of ' + records + ' ' + alias + ' matched'
  return <div className="tableWrap"><table aria-label="Stage records">
    <thead><tr><th scope="col">Dataset</th><th scope="col" className="numeric">Records</th><th scope="col">Matches</th></tr></thead>
    <tbody>{Object.entries(stageRows).map(([name, count]) => <tr key={name}><td>{name}</td><td className="numeric">{count}</td>
      <td>{joins.filter(join => join.stage === name).map(join => matched(join.left, join.leftRecords, join.leftUnmatched) + ', '
        + matched(join.right, join.rightRecords, join.rightUnmatched)).join('; ')}</td></tr>)}</tbody></table></div>
}

function Lineage({ sample }: { sample: Sample }) {
  const contributing = (alias: string) => new Set(sample.origins.flatMap(origin => origin.sources.find(s => s.alias === alias)?.records ?? [])).size
  return <>
    <div className="lineageGrid">{sample.sources.map(({ alias }) => <div key={alias} className="lineageNode"><TableOutlined /><h3>{alias}</h3>
      <p>{plural(contributing(alias), 'contributing sampled record')}</p></div>)}</div>
    {sample.origins.some(origin => origin.sources.some(s => s.records.length > 1)) &&
      <p className="resultMessage">Aggregate rows represent multiple contributing records. Inspect a result row for its contributor count.</p>}
    <StageRecords stageRows={sample.stageRows} joins={sample.joins} />
    <p className="tableFooter">Select a result row to inspect contributing source record numbers.</p>
  </>
}

export function SampleTable({ sample, name }: { sample: Sample, name: string }) {
  return <div className="card lessonResult"><Summary status={name + ' · Preview'} sample={sample} /><Coverage sample={sample} />
    <Rows sample={sample} /><div className="row"><Download sample={sample} /></div></div>
}

function ProgressStrip({ progress: { phase, stage, completed, total, read }, cancel }: { progress: Progress, cancel: () => void }) {
  const doing = stage ? (phase === 'input' ? 'Reading ' : 'Running ') + stage : completed ? 'Finishing' : 'Starting'
  return <div className="progressStrip"><span className="spinner" aria-hidden="true" />
    <span role="status">{doing}{total > 0 && ' · stage ' + Math.min(completed + 1, total) + ' of ' + total}</span><span>{plural(read, 'record')} read</span>
    <div className="progressTrack" aria-hidden="true"><div style={{ width: (total ? Math.round(100 * completed / total) : 0) + '%' }} /></div>
    <Button size="small" type="text" icon={<StopOutlined />} aria-label="Cancel preview" onClick={cancel}>Cancel</Button></div>
}

const panels = { results: 'Results', sample: 'Sample data', schema: 'Schema', issues: 'Issues', lineage: 'Lineage', activity: 'Activity' }
export type ResultTab = keyof typeof panels

export type Activity = { events: Progress[], counts?: Sample['stageRows'], status: string }

function PreviewActivity({ events, counts, status }: Activity) {
  return <>
    <p className="resultMessage">{status}</p>
    {(events.length > 0 || counts) && <div className="tableWrap"><table aria-label="Preview activity">
      <thead><tr><th>Stage</th><th>Phase</th><th>Read</th><th>Written</th></tr></thead>
      <tbody>
        {events.map(({ stage, phase, read, written }, i) =>
          <tr key={i}><td>{stage || 'Pipeline'}</td><td>{phase}</td><td>{read}</td><td>{written}</td></tr>)}
        {Object.entries(counts ?? {}).map(([name, rows]) =>
          <tr key={name}><td>{name}</td><td>Result</td><td>—</td><td>{rows}</td></tr>)}
      </tbody>
    </table></div>}
  </>
}

/** The last preview, its progress while it runs, and the sample records it reads. */
export function Results({ outcome, activity, progress, cancel, tab, show, records, locate }: {
  outcome?: PreviewOutcome, activity: Activity, progress?: Progress, cancel: () => void, tab: ResultTab, show: (tab: ResultTab) => void, records: React.ReactNode
  /** Opens a source or stage by name, if the pipeline still has it. */
  locate: Locate
}) {
  const sample = outcome?.sample
  const counts: Partial<Record<ResultTab, number>> = {
    results: sample?.rows.length ?? 0, schema: sample?.lineage?.length ?? 0, issues: outcome?.issues.length ?? 0,
  }
  const unmatched = sample?.joins.reduce((sum, join) => sum + join.reported, 0) ?? 0
  const body = () => {
    if (tab === 'activity') return <PreviewActivity {...activity} />
    if (tab === 'sample') return <div className="cardBody">{records}</div>
    if (!outcome) {
      return <Empty icon={<PlayCircleOutlined />} title="No preview yet">
        <p>Add records in Sample data, then preview the selected stage or the pipeline to see its result here. Previews read sample data only.</p></Empty>
    }
    if (tab === 'issues') return <Issues issues={outcome.issues} sample={sample} locate={locate} />
    if (!sample) {
      return <Empty icon={<WarningOutlined />} title="Preview needs attention">
        <Button icon={<WarningOutlined />} onClick={() => show('issues')}>Review issues</Button></Empty>
    }
    return tab === 'schema' ? <Schema sample={sample} /> : tab === 'lineage' ? <Lineage sample={sample} /> : <Rows key={outcome.id} sample={sample} />
  }
  return <section className="card results" aria-label="Results">
    <div className="editorBar">
      <Tabs label="Results" value={tab} change={show} items={(['results', 'sample', 'schema', 'issues', 'lineage', 'activity'] as const).map(key =>
        ({ key, label: panels[key], count: counts[key] }))} />
      {sample && <Download sample={sample} disabled={outcome.earlier || !!progress} />}
    </div>
    {progress && <ProgressStrip progress={progress} cancel={cancel} />}
    {outcome && <>
      {!progress && <Summary sample={sample} failed={!sample} status={sample && !outcome.earlier ? outcome.name + ' · Preview' : previewStatus(outcome)} />}
      {!sample && !progress && <div key={outcome.id} className="resultMessage error" role="alert"><WarningOutlined /><span>{outcome.issues[0]?.message}</span></div>}
      {unmatched > 0 && tab === 'results' && <div className="resultMessage"><InfoCircleOutlined />
        <span>{plural(unmatched, 'input record')} did not match a joined dataset.</span>
        <Button size="small" type="text" icon={<EyeOutlined />} onClick={() => show('issues')}>Inspect</Button></div>}
      {sample && <Coverage sample={sample} />}
    </>}
    <div role="tabpanel" aria-label={panels[tab]}>{body()}</div>
  </section>
}
