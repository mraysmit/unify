import {
  CodeOutlined, ColumnWidthOutlined, DownOutlined, FolderOutlined, PlusOutlined, TableOutlined,
} from './icons'
import { useRef } from 'react'
import type { Recipe } from '../api/configuration'
import { useWorkspace } from '../state/workspace'
import { iconFor } from './Catalogue'
import { SearchField, Tabs } from './Controls'
import { HelpTip } from './HelpTip'
import { Outcome, Pager, panelKey, useEntries, type Entry, type Source } from './Listing'
import { kinds } from './Navigator'

const narrow = 226, wide = 420, least = 200, most = 640
const glyphs: Record<string, string> = { STRING: 'T', INT32: '#', DOUBLE: '#', BOOLEAN: '?' }

type Props = Source & {
  recipe?: Recipe, selected: number, blocked: boolean
  bind?: (entry: Entry) => void
  inspect: (entry: Entry) => void
  select: (index: number) => void
}

/** The catalogue and the open pipeline's own data, beside the stage editor. */
export function DataBrowser({ recipe, selected, blocked, bind, inspect, select, ...source }: Props) {
  const key = panelKey(source.scope, 'workbench')
  const { panels, panel } = useWorkspace()
  const width = panels[key]?.width ?? narrow
  const tab = panels[key]?.browserTab ?? 'catalogue'
  const setTab = (browserTab: 'catalogue' | 'data') => panel(key, { browserTab })
  const entries = useEntries(source, 'browser')
  const { data, collapsed } = entries
  const start = useRef<{ x: number, width: number } | undefined>(undefined)
  const resize = (value: number) => panel(key, { width: Math.round(Math.min(most, Math.max(least, value))) })
  const groups = new Map<string, Entry[]>()
  for (const entry of data?.entries ?? []) {
    const group = entry.category || (entry.kind === 'VIEW' ? 'Views' : 'Other')
    groups.set(group, [...groups.get(group) ?? [], entry])
  }
  const earlier = recipe?.stages.slice(0, Math.max(0, selected)).map((s, i) => ({ name: s.name, index: i })) ?? []
  return <section className="card browser" aria-label="Data browser">
    <div className="browserHead"><div className="titled"><h2>Data browser</h2><HelpTip about="browser" /></div>
      <button type="button" className="iconButton" aria-label={width >= wide ? 'Use the standard width' : 'Use a wide browser'}
        onClick={() => resize(width >= wide ? narrow : wide)}><ColumnWidthOutlined /></button></div>
    <Tabs label="Data browser" value={tab} change={setTab} items={[{ key: 'catalogue', label: 'Catalogue' }, { key: 'data', label: 'Pipeline data' }]} />
    {tab === 'catalogue' ? <div className="browserBody" role="tabpanel" aria-label="Catalogue">
      <SearchField label="Search this scope" value={entries.q} change={entries.search} />
      <Outcome entries={entries} empty="No readers yet. Register one in the Catalogue." />
      {[...groups].map(([group, items]) => <details key={group} open={!!entries.q || !collapsed.includes(group)}>
        <summary onClick={e => {
          e.preventDefault()
          if (!entries.q) entries.collapse(collapsed.includes(group) ? collapsed.filter(s => s !== group) : [...collapsed, group])
        }}><FolderOutlined /><strong>{group}</strong><span className="badge">{items.length}</span><DownOutlined /></summary>
        <ul>{items.map(item => <li key={item.id}>{iconFor(item.kind)}
          <button type="button" className="treeName" disabled={blocked} title={'Inspect ' + item.name} onClick={() => inspect(item)}>
            <strong>{item.name}</strong><small>{kinds[item.kind]} · v{item.version}</small></button>
          {item.kind === 'WRITER_PROVIDER' && <span className="badge amber">Write</span>}
          {bind && item.kind === 'READER_PROVIDER' && <button type="button" className="iconButton" disabled={blocked}
            aria-label={'Bind ' + item.name} title="Bind as another input" onClick={() => bind(item)}><PlusOutlined /></button>}</li>)}</ul>
      </details>)}
      <Pager entries={entries} blocked={blocked} />
    </div> : <div className="browserBody" role="tabpanel" aria-label="Pipeline data">
      {!recipe && <p className="hint">This pipeline copies its input as text. It has no typed fields.</p>}
      {recipe && <>
        <h3>Bound inputs <span className="count">{recipe.bindings.length}</span></h3>
        {recipe.bindings.map((b, i) => <details key={b.alias} open={i === 0}>
          <summary><TableOutlined /><strong>{b.alias}</strong><DownOutlined /></summary>
          <small>{b.source?.format ?? 'CSV'} · pinned v{b.version}</small>
          <ul className="columns">{b.fields.map(f => <li key={f.name} title={f.type + (f.nullable ? ' · nullable' : '')}>
            <span aria-hidden="true">{glyphs[f.type] ?? '◷'}</span><code>{f.name}</code></li>)}</ul>
          <button type="button" className="linkButton" disabled={blocked} onClick={() => select(-i - 1)}>Edit {b.alias}</button>
        </details>)}
        <h3>Earlier stage results <span className="count">{earlier.length}</span></h3>
        <ul>{earlier.map(s => <li key={s.index}><CodeOutlined /><button type="button" className="treeName" disabled={blocked}
          onClick={() => select(s.index)}><strong>{s.name}</strong></button></li>)}</ul>
      </>}
    </div>}
    <div className="resizer" role="separator" tabIndex={0} aria-orientation="vertical" aria-label="Data browser width"
      aria-valuemin={least} aria-valuemax={most} aria-valuenow={width}
      onKeyDown={e => {
        const step = e.key === 'ArrowRight' ? 20 : e.key === 'ArrowLeft' ? -20 : 0
        if (step) { e.preventDefault(); resize(width + step) }
      }}
      onPointerDown={e => { start.current = { x: e.clientX, width }; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={e => { if (start.current) resize(start.current.width + e.clientX - start.current.x) }}
      onPointerUp={() => { start.current = undefined }} />
  </section>
}
