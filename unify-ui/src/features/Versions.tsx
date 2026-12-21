import { Button } from 'antd'
import { useState } from 'react'
import type { Page, Revision, Selection, Version } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

type Props = {
  client: Workbench['client']
  scope: Selection
  item: Page['entries'][number]
  signal: AbortSignal
  run: (task: () => Promise<void>) => Promise<void>
  busy: boolean
  published?: (message: string) => void
}

export function Versions({ client, scope, item, signal, run, busy, published }: Props) {
  const [list, setList] = useState<Revision[]>([])
  const [detail, setDetail] = useState<Version>()
  const [compare, setCompare] = useState<Version>()
  const [name, setName] = useState('')
  function load(before?: number) {
    void run(async () => {
      const results = await client.versions(scope, item.id, signal, before)
      setList(before ? [...list, ...results] : results)
    })
  }
  const recipe = detail?.recipe
  const changed = compare?.recipe
  return <div className="versions">
    <Button disabled={busy} onClick={() => load()}>List versions</Button>
    {list.map(v => <div key={v.version}>
      <p>v{v.version} · {v.createdBy} · {new Date(v.createdAt).toLocaleString()}</p>
      {v.note && <p>{v.note}</p>}
      <Button disabled={busy} onClick={() => run(async () => {
        setDetail(await client.version(scope, item.id, v.version, signal))
        setCompare(undefined)
      })}>Inspect v{v.version}</Button>
      {detail && detail.version !== v.version && <Button disabled={busy} onClick={() => run(async () =>
        setCompare(await client.version(scope, item.id, v.version, signal)))}>Compare v{v.version}</Button>}
    </div>)}
    {!!list.length && list.length % 25 === 0 && <Button disabled={busy} onClick={() => load(list.at(-1)?.version)}>Older versions</Button>}
    {detail && <>
      <h3>{detail.name} · v{detail.version}</h3>
      <p>{detail.description}</p>
      {recipe && <p>{recipe.bindings.length} {recipe.bindings.length === 1 ? 'input' : 'inputs'} · {recipe.stages.length + 1} stages · {recipe.engine} · {recipe.output?.format ?? 'CSV'}</p>}
      {recipe?.stages.map((stage, i) => <div key={i}>
        <strong>{stage.name} · {stage.kind}</strong><pre>{stage.statement}</pre>
        {published && stage.kind === 'SQL' && !stage.viewId && <>
          <label>View name for {stage.name}<input disabled={busy} value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>
          <Button disabled={busy || !name.trim()} onClick={() => run(async () => {
            const view = await client.publish(scope, { name, pipelineId: item.id, version: detail.version,
              stage: stage.name, baseVersion: 0 }, signal)
            published('Published ' + name + ' · v' + view.version)
            setName('')
          })}>Publish {stage.name} as view</Button>
        </>}
      </div>)}
      {compare && <>
        <h3>Compared with v{compare.version}</h3>
        {detail.description !== compare.description && <p>Description · {compare.description}</p>}
        {(['engine', 'bindings', 'stages', 'output'] as const).map(k => JSON.stringify(recipe?.[k]) !== JSON.stringify(changed?.[k]) &&
          <details key={k}><summary>Changed {k}</summary><pre>{JSON.stringify(changed?.[k], null, 2)}</pre></details>)}
        {JSON.stringify(recipe) === JSON.stringify(changed) && <p>Same processing definition</p>}
      </>}
    </>}
  </div>
}
