import { Button } from 'antd'
import {
  CodeOutlined, DatabaseOutlined, DownOutlined, ExportOutlined, EyeOutlined, FolderOutlined, InfoCircleOutlined, LinkOutlined,
  PartitionOutlined, PlayCircleOutlined, PlusOutlined, UploadOutlined,
} from './icons'
import { useState } from 'react'
import type { Context, Draft } from '../api/configuration'
import { Choices, PageHeading, SearchField } from './Controls'
import { HelpTip } from './HelpTip'
import { LayoutSwitch, Outcome, Pager, useEntries, type Entry, type Source } from './Listing'
import { kinds } from './Navigator'
import { engineName } from './Results'
import { Status } from './Runs'

type Layout = { layout: Context['layout'], setLayout: (layout: Context['layout']) => void }
type Common = Source & { blocked: boolean, inspect: (entry: Entry) => void }

export function iconFor(kind: string) {
  return kind === 'WRITER_PROVIDER' ? <UploadOutlined /> : kind === 'VIEW' ? <CodeOutlined /> : kind === 'PIPELINE' ? <PartitionOutlined />
    : kind === 'CONNECTION' ? <LinkOutlined /> : <DatabaseOutlined />
}

type CatalogueProps = Common & Layout & {
  context: Context, start?: (entry: Entry) => void, register?: () => void
}

export function CataloguePage({ context, layout, setLayout, blocked, inspect, start, register, ...source }: CatalogueProps) {
  const entries = useEntries(source, 'catalogue')
  const { data, q, collapsed } = entries
  const groups = new Map<string, Entry[]>()
  for (const entry of data?.entries ?? []) {
    const group = entry.category || 'Other'
    groups.set(group, [...groups.get(group) ?? [], entry])
  }
  const actions = (item: Entry) => <>
    {start && item.kind === 'READER_PROVIDER' &&
      <Button type="primary" disabled={blocked} aria-label={'Start pipeline from ' + item.name} onClick={() => start(item)}>Start pipeline</Button>}
    <Button icon={<EyeOutlined />} disabled={blocked} aria-label={'Inspect ' + item.name} onClick={() => inspect(item)}>Inspect</Button>
  </>
  const mode = (item: Entry) => item.kind === 'WRITER_PROVIDER' ? <span className="badge amber">Write</span> : <span className="badge blue">Read</span>
  return <>
    <PageHeading title="Catalogue" about="catalogue" description={'Providers and views owned by namespace ' + context.namespace.name + '.'}>
      {register && <Button type="primary" icon={<PlusOutlined />} disabled={blocked} onClick={register}>New reader</Button>}{register && <HelpTip about="newReader" />}
    </PageHeading>
    <p className="notice explanation"><InfoCircleOutlined /><span>Organisation: {context.organisation.name} · Namespace: {context.namespace.name}.
      Categories such as Files group its entries.</span></p>
    <div className="filterBar">
      <Choices label="Show" value={entries.kind} change={entries.filter} disabled={blocked}
        items={[['', 'All'], ['READER_PROVIDER', 'Read'], ['WRITER_PROVIDER', 'Write'], ['VIEW', 'Views']]} />
      <LayoutSwitch layout={layout} blocked={blocked} change={setLayout} />
      <SearchField label="Find providers or views" value={q} change={entries.search} disabled={blocked} />
    </div>
    {data && <p className="hint" role="status">{data.total} matching {data.total === 1 ? 'entry' : 'entries'} in namespace {context.namespace.name}</p>}
    <Outcome entries={entries} empty="This namespace has no readers yet. Add a connection, then register a reader." />
    <div className="catalogue">{[...groups].map(([group, items]) => <details key={group} className="card category" open={!!q || !collapsed.includes(group)}>
      <summary onClick={e => {
        e.preventDefault()
        if (!q) entries.collapse(collapsed.includes(group) ? collapsed.filter(s => s !== group) : [...collapsed, group])
      }}><FolderOutlined /><h2>{group}</h2><span className="badge">{items.length} {items.length === 1 ? 'entry' : 'entries'}</span><DownOutlined /></summary>
      {layout === 'cards' ? <div className="cards">{items.map(item => <article key={item.id} className="card">
        <div className="cardTop"><span className={'glyph ' + item.kind}>{iconFor(item.kind)}</span><span className="badge">{item.connector ?? 'SQL'}</span></div>
        <h3>{item.name}</h3>
        <p>{item.description || 'No description.'}</p>
        <div className="row"><span className="badge">{kinds[item.kind]}</span>{mode(item)}<span className="badge">v{item.version}</span></div>
        <div className="cardActions">{actions(item)}</div>
      </article>)}</div> : <div className="categoryList"><div className="tableWrap framed listing"><table>
        <thead><tr><th scope="col">Name</th><th scope="col">Kind</th><th scope="col">Connector</th><th scope="col">Version</th><th scope="col">Actions</th></tr></thead>
        <tbody>{items.map(item => <tr key={item.id}><td><button type="button" className="linkButton" disabled={blocked} onClick={() => inspect(item)}>{item.name}</button>
          <small>{item.description}</small></td><td>{kinds[item.kind]}</td><td>{item.connector ?? 'SQL'}</td><td>v{item.version}</td><td><div className="row">{actions(item)}</div></td></tr>)}</tbody>
      </table></div></div>}
    </details>)}</div>
    <Pager entries={entries} blocked={blocked} />
  </>
}

type ConnectionsProps = Common & Layout & { context: Context, create?: () => void, edit?: (entry: Entry) => void }

export function ConnectionsPage({ context, layout, setLayout, blocked, inspect, create, edit, ...source }: ConnectionsProps) {
  const entries = useEntries(source, 'connections', 'CONNECTION')
  const { data } = entries
  const actions = (item: Entry) => <>
    <Button icon={<EyeOutlined />} disabled={blocked} aria-label={'Inspect connection ' + item.name} onClick={() => inspect(item)}>Inspect connection</Button>
    {edit && <Button disabled={blocked} aria-label={'Edit connection ' + item.name} onClick={() => edit(item)}>Edit connection</Button>}
  </>
  return <>
    <PageHeading title="Connections" about="connections" description="Manage endpoint settings and credential references independently of provider contracts.">
      {create && <Button type="primary" icon={<PlusOutlined />} disabled={blocked} onClick={create}>New connection</Button>}{create && <HelpTip about="newConnection" />}
    </PageHeading>
    <div className="filterBar">
      <span className="hint" role="status">{data ? data.total + (data.total === 1 ? ' connection' : ' connections') + ' in namespace ' + context.namespace.name : ''}</span>
      <div className="row"><LayoutSwitch layout={layout} blocked={blocked} change={setLayout} />
        <SearchField label="Search connections" value={entries.q} change={entries.search} disabled={blocked} /></div>
    </div>
    <Outcome entries={entries} empty="No connections yet. Add one for the folder, database or web address your pipelines use." />
    {!!data?.total && (layout === 'cards' ? <div className="cards large">{data.entries.map(item => <article key={item.id} className="card">
      <div className="cardTop"><span className="glyph"><DatabaseOutlined /></span><span className="badge">{item.connector}</span></div>
      <h2>{item.name}</h2>
      <p>{item.description || 'No description.'}</p>
      <dl className="pairs"><dt>Endpoint</dt><dd><code>{item.endpoint?.location}</code></dd>
        <dt>Credential reference</dt><dd>{item.endpoint?.credential ?? 'None'}</dd></dl>
      <div className="cardActions">{actions(item)}</div>
    </article>)}</div> : <div className="card tableWrap listing"><table>
      <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Endpoint</th><th scope="col">Credential reference</th><th scope="col">Actions</th></tr></thead>
      <tbody>{data.entries.map(item => <tr key={item.id}><td><strong>{item.name}</strong><small>{item.description}</small></td><td>{item.connector}</td>
        <td><code>{item.endpoint?.location}</code></td><td>{item.endpoint?.credential ?? 'None'}</td><td><div className="row">{actions(item)}</div></td></tr>)}</tbody>
    </table></div>)}
    <Pager entries={entries} blocked={blocked} />
    <p className="note"><InfoCircleOutlined /> Connection definitions contain endpoint metadata and credential references. Data records and processing rules belong to their own scopes.</p>
  </>
}

export function DefinitionsPage({ blocked, inspect, ...source }: Common) {
  const entries = useEntries(source, 'definitions')
  return <>
    <PageHeading title="Definition library" about="definitions" description="Define once. Pin a version. Reuse it across sources and pipelines." />
    <div className="filterBar">
      <Choices label="Show" value={entries.kind} change={entries.filter} disabled={blocked} items={[['', 'All definitions'], ['PIPELINE', 'Pipelines'],
        ['VIEW', 'SQL views'], ['READER_PROVIDER', 'Readers'], ['WRITER_PROVIDER', 'Writers'], ['CONNECTION', 'Connections']]} />
      <SearchField label="Search definitions" value={entries.q} change={entries.search} disabled={blocked} />
    </div>
    <Outcome entries={entries} empty="No saved definitions of this kind yet." />
    <div className="cards large">{entries.data?.entries.map(item => <article key={item.id} className="card pick">
      <div className="cardTop"><span className={'glyph ' + item.kind}>{iconFor(item.kind)}</span><span className="badge">v{item.version}</span></div>
      <h2><button type="button" disabled={blocked} onClick={() => inspect(item)}>{item.name}</button></h2>
      <p>{item.description || 'No description.'}</p>
      <small className="cardFoot">{kinds[item.kind] ?? item.kind}</small>
    </article>)}</div>
    <Pager entries={entries} blocked={blocked} />
  </>
}

type PipelinesProps = Common & {
  context: Context, active?: string, drafts: Draft[]
  create?: () => void, open?: (subject: string, configure?: boolean) => void, resume?: (draft: Draft) => void
  execute?: (entry: Entry) => void, download?: (entry: Entry) => void
  lastRun?: (id: string) => void
  /** The import panel, for people who can publish. */
  exchange?: (close: () => void) => React.ReactNode
}

export function PipelinesPage({ context, active, drafts, blocked, inspect, create, open, resume, execute, download, exchange, lastRun, ...source }: PipelinesProps) {
  const entries = useEntries(source, 'pipelines', 'PIPELINE')
  const [importing, setImporting] = useState(false)
  const { data } = entries
  const current = drafts.find(d => d.subject === active)
  return <>
    <PageHeading title="Pipelines" about="pipelines" description={'Saved in namespace ' + context.namespace.name + '.' +
      (current ? ' ' + context.workspace.name + ' has “' + current.design.name + '” open in the Workbench.' : '')}>
      {exchange && <Button icon={<UploadOutlined />} disabled={blocked} aria-expanded={importing} onClick={() => setImporting(!importing)}>Import bundle</Button>}{exchange && <HelpTip about="importing" />}
      {create && <Button type="primary" icon={<PlusOutlined />} disabled={blocked} onClick={create}>New pipeline</Button>}{create && <HelpTip about="newPipeline" />}
    </PageHeading>
    {importing && exchange?.(() => setImporting(false))}
    <div className="filterBar"><span className="hint" role="status">{data ? data.total + (data.total === 1 ? ' saved pipeline' : ' saved pipelines') : ''}</span>
      <SearchField label="Search pipelines" value={entries.q} change={entries.search} disabled={blocked} /></div>
    <Outcome entries={entries} empty="No saved pipelines yet. Start one from a reader in the Catalogue." />
    {!!data?.total && <div className="card tableWrap listing pipelines"><table>
      <thead><tr><th scope="col">Name</th><th scope="col">Version</th><th scope="col">Flow</th>
        <th scope="col">Engine</th><th scope="col">Last run</th><th scope="col">Actions <HelpTip about="actions" /></th></tr></thead>
      <tbody>{data.entries.map(item => <tr key={item.id}>
        <td><strong>{item.name}</strong> {active === 'pipeline:' + item.id && <span className="badge blue">Open in Workbench</span>}<small>{item.description}</small></td>
        <td><span className="badge">v{item.version}</span></td>
        <td>{item.pipeline && [item.pipeline.inputs.join(' + '), item.pipeline.stageCount + ' stages', item.pipeline.outputFormat].join(' → ')}</td>
        <td>{engineName(item.pipeline?.engine)}</td>
        <td>{item.pipeline?.lastRun ? <button className="linkButton" type="button" aria-label={'Last run of ' + item.name}
          disabled={blocked || !lastRun} onClick={() => item.pipeline?.lastRun && lastRun?.(item.pipeline.lastRun.id)}>
          <Status run={item.pipeline.lastRun} />
          <small>{item.pipeline.lastRun.mode === 'PREVIEW' ? 'Preview' : 'Execution'} · v{item.pipeline.lastRun.pipelineVersion} · {new Date(item.pipeline.lastRun.submittedAt).toLocaleString()}</small>
        </button> : 'Never run'}</td>
        <td><div className="row">
          <Button icon={<EyeOutlined />} disabled={blocked} aria-label={'View ' + item.name} onClick={() => inspect(item)}>View</Button>
          {open && <Button type="primary" icon={<CodeOutlined />} disabled={blocked} aria-label={'Open ' + item.name}
            onClick={() => open('pipeline:' + item.id)}>Open</Button>}
          {open && <Button disabled={blocked} aria-label={'Configure ' + item.name}
            onClick={() => open('pipeline:' + item.id, true)}>Configure</Button>}
          {execute && <Button icon={<PlayCircleOutlined />} disabled={blocked} aria-label={'Run saved version ' + item.version + ' of ' + item.name}
            onClick={() => execute(item)}>Run saved version</Button>}
          {download && <Button type="text" icon={<ExportOutlined />} disabled={blocked} aria-label={'Export bundle for ' + item.name}
            onClick={() => download(item)}>Export bundle</Button>}
        </div></td></tr>)}</tbody>
    </table></div>}
    <Pager entries={entries} blocked={blocked} />
    {resume && !!drafts.length && <section className="card tableWrap listing pipelines" aria-labelledby="drafts-title">
      <div className="cardHead"><h2 id="drafts-title">In this workspace</h2></div>
      <table><thead><tr><th scope="col">Name</th><th scope="col">State</th><th scope="col">Actions</th></tr></thead>
        <tbody>{drafts.map(d => <tr key={d.subject}><td><strong>{d.design.name}</strong><small>{d.design.description}</small></td>
          <td>{d.dirty ? <span className="badge amber">Draft</span> : <span className="badge">v{d.baseVersion}</span>}</td>
          <td><Button disabled={blocked} aria-label={'Continue ' + d.design.name} onClick={() => resume(d)}>Continue</Button></td></tr>)}</tbody></table>
    </section>}
  </>
}
