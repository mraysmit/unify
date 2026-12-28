import { Button } from 'antd'
import { Fragment, useEffect, useState } from 'react'
import type { Endpoint, Recipe, Revision, Selection, Version } from '../api/configuration'
import { uses } from './Connections'
import { Dialog } from './Controls'
import type { Entry } from './Listing'
import { kinds } from './Navigator'
import type { Workbench } from '../store/api/workbench'

type Props = {
  client: Workbench['client']
  scope: Selection
  item: Entry
  signal: AbortSignal
  run: (task: () => Promise<void>) => Promise<void>
  busy: boolean
  published?: (message: string) => void
  target?: Recipe
  selected: number
  reuse?: (replace: (current: Recipe) => Recipe) => Promise<void>
  bindView?: (item: Entry, version: number, input?: string) => Promise<void>
}

function PublishView({ stage, views, busy, publish }: {
  stage: string, views: Entry[], busy: boolean, publish: (name: string, baseVersion: number) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [selected, select] = useState('')
  const existing = views.find(v => v.id === selected)
  return <>
    {!!views.length && <label>Publish {stage} to<select disabled={busy} value={selected} onChange={e => select(e.target.value)}>
      <option value="">New view</option>
      {views.map(view => <option key={view.id} value={view.id}>{view.name} · v{view.version}</option>)}
    </select></label>}
    {!existing && <label>View name for {stage}<input disabled={busy} value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>}
    <Button disabled={busy || (!existing && !name.trim())}
      onClick={() => publish(existing?.name ?? name.trim(), existing?.version ?? 0)}>
      {existing ? 'Publish ' + existing.name + ' v' + (existing.version + 1) : 'Publish ' + stage + ' as view'}
    </Button>
  </>
}

function settings(endpoint: Endpoint): [string, string][] {
  const timed = ['HTTP_JSON', 'ORACLE', 'SQLSERVER'].includes(endpoint.connector)
  return [['Endpoint', endpoint.location], ['Credential reference', endpoint.credential ?? 'None'],
    ['Used for', uses[endpoint.usage] ?? endpoint.usage],
    ...(timed ? [['Connect timeout', (endpoint.connectTimeoutMs ?? 10000) + ' ms'], ['Read timeout', (endpoint.readTimeoutMs ?? 30000) + ' ms']] as [string, string][] : [])]
}

type WindowProps = Omit<Props, 'item'> & {
  item?: Entry
  close: () => void
  /** The outcome of an action taken here. The page behind cannot show it. */
  outcome: React.ReactNode
  probe?: (entry: Entry, mode: 'validate' | 'test' | 'get') => void
  revise?: (entry: Entry) => void
  download?: (entry: Entry) => void
  connect?: (entry: Entry) => void
}

/** One definition and its saved versions. */
export function DefinitionWindow({ item, close, outcome, probe, revise, download, connect, ...rest }: WindowProps) {
  const { busy } = rest
  return <Dialog wide open={!!item} close={close} title={item?.name ?? ''} subtitle={item && (kinds[item.kind] ?? item.kind) + ' · v' + item.version}
    footer={item && <>
      {download && item.kind !== 'CONNECTION' && item.kind !== 'WRITER_PROVIDER' && <Button disabled={busy} onClick={() => download(item)}>Export bundle</Button>}
      {revise && item.kind === 'READER_PROVIDER' && <Button disabled={busy} onClick={() => revise(item)}>Revise reader</Button>}
      {connect && item.kind === 'CONNECTION' && <Button disabled={busy} onClick={() => connect(item)}>Edit connection</Button>}
      <Button type="primary" onClick={close}>Close</Button></>}>
    {item && <>
      {outcome}
      {item.description && <p>{item.description}</p>}
      <dl className="pairs"><dt>Identifier</dt><dd><code>{item.id}</code></dd>
        {item.connector && <><dt>Connector</dt><dd>{item.connector}</dd></>}
        {item.category && <><dt>Category</dt><dd>{item.category}</dd></>}</dl>
      {probe && item.kind === 'READER_PROVIDER' && <div className="row">
        <Button disabled={busy} onClick={() => probe(item, 'validate')}>Validate format</Button>
        <Button disabled={busy} onClick={() => probe(item, 'test')}>Test connection</Button>
        {item.connector === 'HTTP_JSON' && <Button disabled={busy} onClick={() => probe(item, 'get')}>Test GET</Button>}
      </div>}
      <h3>Versions</h3>
      <Versions key={item.id + item.version} item={item} {...rest} />
    </>}
  </Dialog>
}

function Versions({ client, scope, item, signal, run, busy, published, target, bindView, selected, reuse }: Props) {
  const [input, chooseInput] = useState('')
  const [list, setList] = useState<Revision[]>([])
  const [detail, setDetail] = useState<Version>()
  const [compare, setCompare] = useState<Version>()
  const index = detail?.viewIndex ?? -1
  const following = target?.stages[index]
  const query = detail?.recipe?.stages[index]
  const matches = following && !following.viewId && query ? following.inputs.filter(alias => query.inputs.includes(alias)) : []
  const choose = matches.length > 1
  const [views, setViews] = useState<Entry[]>([])
  const [failed, setFailed] = useState(false)
  const { org, ns } = scope
  useEffect(() => {
    const controller = new AbortController()
    client.versions({ org, ns }, item.id, AbortSignal.any([signal, controller.signal]))
      .then(results => { if (!controller.signal.aborted) setList(results) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [client, org, ns, item.id, signal])
  function older(before: number) {
    void run(async () => setList([...list, ...await client.versions(scope, item.id, signal, before)]))
  }
  const recipe = detail?.recipe
  const source = target?.bindings[-selected - 1]
  const step = target?.stages[selected]
  const changed = compare?.recipe
  return <div className="versions">
    {failed && <p className="failure" role="alert">Unable to load the versions. Close this window and try again.</p>}
    <ol className="history">{list.map(v => <li key={v.version}>
      <div><strong>v{v.version}</strong> <small>{v.createdBy} · {new Date(v.createdAt).toLocaleString()}</small>{v.note && <p>{v.note}</p>}</div>
      <div className="row"><Button size="small" disabled={busy} onClick={() => run(async () => {
        const saved = await client.version(scope, item.id, v.version, signal)
        if (published && item.kind === 'PIPELINE' && saved.recipe?.stages.some(s => s.kind === 'SQL' && !s.viewId))
          setViews(await client.views(scope, signal))
        chooseInput('')
        setDetail(saved)
        setCompare(undefined)
      })}>Inspect v{v.version}</Button>
      {detail && detail.version !== v.version && <Button size="small" disabled={busy} onClick={() => run(async () =>
        setCompare(await client.version(scope, item.id, v.version, signal)))}>Compare v{v.version}</Button>}</div>
    </li>)}</ol>
    {!!list.length && list.length % 25 === 0 && <Button disabled={busy} onClick={() => older(list.at(-1)?.version ?? 0)}>Older versions</Button>}
    {detail && <>
      <h3>{detail.name} · v{detail.version}</h3>
      <p>{detail.description}</p>
      {item.kind === 'VIEW' && (bindView
        ? <>
          {choose && <label>Replace input of {following?.name}
            <select disabled={busy} value={input} onChange={e => chooseInput(e.target.value)}>
              <option value="">Choose an input</option>
              {matches.map(alias => <option key={alias}>{alias}</option>)}
            </select>
          </label>}
          <Button type="primary" disabled={busy || (choose && !matches.includes(input))}
            onClick={() => run(() => bindView(item, detail.version, choose ? input : undefined))}>Use view v{detail.version}</Button>
        </>
        : <p className="hint">Open an editable pipeline with matching inputs to use this version.</p>)}
      {detail.endpoint && <dl className="pairs">{settings(detail.endpoint).map(([label, value]) =>
        <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>}
      {recipe && <p>{recipe.bindings.length} {recipe.bindings.length === 1 ? 'input' : 'inputs'} · {recipe.stages.length + 1} stages · {recipe.engine} · {recipe.output?.format ?? 'CSV'}</p>}
      {recipe && item.kind === 'PIPELINE' && reuse && (source || step && !step.viewId) && <div>
        <p>Copy to {source?.alias ?? step?.name} in the open pipeline. Its name and connections stay the same.</p>
        {source && recipe.bindings.map(b => (b.source?.format ?? 'CSV') === (source.source?.format ?? 'CSV') &&
          <Button key={b.alias} disabled={busy} onClick={() => run(() => reuse(current => ({
            ...current, bindings: current.bindings.map((binding, i) => i === -selected - 1 ? { ...binding, fields: b.fields } : binding),
          })))}>Reuse fields from {b.alias}</Button>)}
        {step && recipe.stages.map(s => !s.viewId && s.kind === step.kind && JSON.stringify(s.inputs) === JSON.stringify(step.inputs) &&
          <Button key={s.name} disabled={busy} onClick={() => run(() => reuse(current => ({
            ...current, stages: current.stages.map((stage, i) => i === selected ? {
              ...stage, statement: s.statement, rejectInvalid: s.rejectInvalid, parameters: s.parameters,
              expectedSchema: s.expectedSchema, relationship: s.relationship,
            } : stage),
          })))}>Reuse settings from {s.name}</Button>)}
      </div>}
      {recipe?.stages.map((stage, i) => <div key={i}>
        <strong>{stage.name} · {stage.kind}</strong><pre>{stage.statement}</pre>
        {published && item.kind === 'PIPELINE' && stage.kind === 'SQL' && !stage.viewId &&
          <PublishView key={detail.version + '/' + stage.name} stage={stage.name} views={views} busy={busy}
            publish={(name, baseVersion) => run(async () => {
              const view = await client.publish(scope, { name, pipelineId: item.id, version: detail.version,
                stage: stage.name, baseVersion }, signal)
              published('Published ' + name + ' · v' + view.version)
              setViews(await client.views(scope, signal))
            })} />}
      </div>)}
      {compare && <>
        <h3>Compared with v{compare.version}</h3>
        {detail.description !== compare.description && <p>Description · {compare.description}</p>}
        {(['engine', 'bindings', 'stages', 'output', 'outputConnection'] as const).map(k => JSON.stringify(recipe?.[k]) !== JSON.stringify(changed?.[k]) &&
          <details key={k}><summary>Changed {k}</summary><pre>{JSON.stringify(changed?.[k], null, 2)}</pre></details>)}
        {compare.endpoint && settings(compare.endpoint).map(([label, value]) =>
          (!detail.endpoint || !settings(detail.endpoint).some(([l, v]) => l === label && v === value)) && <p key={label}>{label} · {value}</p>)}
        {recipe && JSON.stringify(recipe) === JSON.stringify(changed) && <p>Same processing definition</p>}
      </>}
    </>}
  </div>
}
