import { useWorkspace } from '../state/workspace'
import { Versions } from './Versions'
import { Button } from 'antd'
import { useState } from 'react'
import type { Context, Page, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

type Entry = Page['entries'][number]
interface Props {
  workbench: Workbench
  scope: Selection
  layout: Context['layout']
  setLayout: (layout: Context['layout']) => void
  blocked: boolean
  locked: boolean
  bind?: (entry: Entry) => void
  signal: AbortSignal
  run: (task: () => Promise<void>) => Promise<void>
  published?: (message: string) => void
  active?: string
  download?: (entry: Entry) => void
  probe?: (entry: Entry, mode: 'validate' | 'test' | 'get') => void
  execute?: (entry: Entry) => void
  start?: (entry: Entry) => void
  open: (key: string) => void
  refresh: number
}

export function Catalogue({ workbench, scope, layout, setLayout, blocked, locked, bind, signal, run, published, active, start, download, probe, execute, open, refresh }: Props) {
  const key = [scope.org, scope.ns, scope.ws].join('/')
  const { panels, panel } = useWorkspace()
  const state = panels[key]
  const q = state?.search ?? ''
  const filter = state?.filter ?? (execute && !start ? 'PIPELINE' : '')
  const collapsed = state?.collapsed ?? []
  const search = (value: string) => panel(key, { search: value })
  const setFilter = (value: string) => panel(key, { filter: value })
  const [history, setHistory] = useState<string[]>([])
  const request = { ...scope, catalogue: !['PIPELINE', 'VIEW'].includes(filter), q, cursor: history.at(-1) ?? '',
    kind: filter, category: '', refresh }
  const { currentData, error, refetch } = workbench.api.useListingQuery(request)
  const groups = new Map<string, Entry[]>()
  for (const entry of currentData?.entries ?? []) {
    const group = entry.category || 'Pipelines'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)?.push(entry)
  }
  return <div className="catalogue">
    <div className="toolbar">
      <h2>Catalogue</h2>
      {(['cards', 'list'] as const).map(mode =>
        <Button key={mode} disabled={blocked} aria-pressed={layout === mode} onClick={() => setLayout(mode)}>
          {mode === 'cards' ? 'Cards' : 'List'}
        </Button>)}
    </div>
    <div className="toolbar filters">
      <label>Search catalogue<input id="catalogue-search" type="search" disabled={locked} value={q} maxLength={200}
        onChange={e => { search(e.target.value); setHistory([]) }} /></label>
      <label>Show<select disabled={locked} value={filter} onChange={e => { setFilter(e.target.value); setHistory([]) }}>
        <option value="">All providers</option><option value="READER_PROVIDER">Readers</option>
        <option value="WRITER_PROVIDER">Writers</option><option value="PIPELINE">Saved pipelines</option><option value="VIEW">Published views</option>
      </select></label>
    </div>
    {error ? <Button onClick={refetch}>Retry catalogue</Button> : !currentData ?
      <p role="status">Searching…</p> : <>
      <p role="status">{currentData.total} results · Page {history.length + 1}</p>
      {!currentData.total && <p>No matches in this namespace. Try another filter or register a reader.</p>}
      {[...groups].map(([group, items]) => <details key={group} open={!!q || !collapsed.includes(group)}>
        <summary onClick={e => {
          e.preventDefault()
          if (!q) panel(key, { collapsed: collapsed.includes(group) ? collapsed.filter(s => s !== group) : [...collapsed, group] })
        }}>{group} ({items.length})</summary>
        <div className={layout}>
          {items.map(item => <article key={item.id}>
            <div><strong>{item.name}</strong>{active === 'pipeline:' + item.id && <small> · Open</small>}<div>{item.connector} {item.kind.toLowerCase().replace('_provider', '')} · v{item.version}</div>
              {item.description && <p>{item.description}</p>}
              <details><summary>Definition details</summary><code>{item.id}</code>
                {probe && item.kind === 'READER_PROVIDER' && <div className="toolbar">
                  <Button disabled={blocked} onClick={() => probe(item, 'validate')}>Validate format</Button>
                  <Button disabled={blocked} onClick={() => probe(item, 'test')}>Test connection</Button>
                  {item.connector === 'HTTP_JSON' && <Button disabled={blocked} onClick={() => probe(item, 'get')}>Test GET</Button>}
                </div>}
                {download && <Button disabled={blocked} onClick={() => download(item)}>Export bundle</Button>}
                <Versions key={item.version} client={workbench.client} scope={scope} item={item}
                  signal={signal} run={run} busy={blocked} published={published} />
              </details>
            </div>
            {start && item.kind === 'READER_PROVIDER' &&
              <Button disabled={blocked} onClick={() => start(item)}>Start pipeline</Button>}
            {bind && item.kind === 'READER_PROVIDER' && <Button onClick={() => bind(item)}>Bind input</Button>}
            {start && item.kind === 'PIPELINE' &&
              <Button disabled={blocked} onClick={() => open('pipeline:' + item.id)}>Open pipeline</Button>}
            {execute && item.kind === 'PIPELINE' &&
              <Button type="primary" disabled={blocked} onClick={() => execute(item)}>Run version {item.version}</Button>}
          </article>)}
        </div>
      </details>)}
      <div className="toolbar">
        <Button disabled={locked || !history.length} onClick={() => setHistory(history.slice(0, -1))}>Previous</Button>
        <Button disabled={locked || !currentData.next} onClick={() => {
          if (currentData.next) setHistory([...history, currentData.next])
        }}>Next</Button>
      </div>
    </>}
  </div>
}
