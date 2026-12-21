import { Lesson } from './Lesson'
import { Button } from 'antd'
import { InfoCircleOutlined, SearchOutlined } from '@ant-design/icons'
import { useEffect, useRef, useState } from 'react'
import type { Draft, Page, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

type Props = {
  granted: string[]
  blocked: boolean
  draft?: Draft
  scope: Selection
  client: Workbench['client']
  preview?: () => void
  save?: () => void
  jump: (index: number) => void
  find: (q: string, kind: string) => void
}

const permissions = [
  ['SAVE', 'Edit and preview', 'Editor, Publisher or Administrator'],
  ['PUBLISH', 'Register readers and publish views', 'Publisher or Administrator'],
  ['EXECUTE', 'Run saved pipelines', 'Operator or Administrator'],
  ['ADMINISTER_STRUCTURE', 'Manage structure and grants', 'Administrator'],
] as const
const pages = [
  ['Catalogue and connections', '.catalogue'], ['Pipeline drafts', '.editor'], ['Run history', '.runs'],
  ['Structure and access', '.administration'], ['Permissions', '.permissions:last-child'],
]

export function Navigator({ granted, blocked, draft, client, scope, preview, save, jump, find }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'search' | 'help'>()
  const [q, search] = useState('')
  const [results, setResults] = useState<Page['entries']>([])
  const [error, setError] = useState(false)
  const { org, ns, ws } = scope
  function open(value: 'search' | 'help') {
    setMode(value)
    search('')
    dialog.current?.showModal()
    requestAnimationFrame(() => dialog.current?.querySelector('input')?.focus())
  }
  useEffect(() => {
    const controller = new AbortController()
    if (!q.trim()) return
    const timer = setTimeout(() => {
      client.listing({ org, ns, ws, catalogue: false, kind: '', cursor: '', category: '', q }, controller.signal)
        .then(page => { if (!controller.signal.aborted) setResults(page.entries) })
        .catch(() => { if (!controller.signal.aborted) setError(true) })
    }, 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [q, client, org, ns, ws])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.repeat || !(e.ctrlKey || e.metaKey) || dialog.current?.open) return
      const key = e.key.toLowerCase()
      if (!['k', 'enter', 's'].includes(key)) return
      e.preventDefault()
      if (blocked) return
      if (key === 'k') open('search')
      if (key === 'enter') preview?.()
      if (key === 's') save?.()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [blocked, preview, save])
  const missing = permissions.filter(([action]) => !granted.includes(action))
  const match = (text: string) => text.toLowerCase().includes(q.toLowerCase())
  const recipe = draft?.design.recipe
  const stages = [...(recipe?.bindings.map((b, i) => ({ title: b.alias + ' · ' + (b.source?.format ?? 'CSV'), index: -1 - i })) ?? []),
    ...(recipe?.stages.map((s, i) => ({ title: s.name + ' · ' + s.kind, index: i })) ?? [])]
  return <div className="toolbar">
    <Button icon={<SearchOutlined />} disabled={blocked} onClick={() => open('search')}>Search workspace · Ctrl+K</Button>
    <Button icon={<InfoCircleOutlined />} onClick={() => open('help')}>Workbench help</Button>
    <Lesson client={client} scope={scope} disabled={blocked} />
    {!!missing.length && <details><summary>Unavailable actions ({missing.length})</summary>
      {missing.map(([key, action, roles]) => <p key={key}>{action} requires {roles}.</p>)}
    </details>}
    <dialog ref={dialog} aria-labelledby="navigation-title" onClose={() => { setMode(undefined); search(''); setResults([]); setError(false) }}>
      <div className="toolbar"><h2 id="navigation-title">{mode === 'help' ? 'Workbench help' : 'Search workspace'}</h2>
        <Button onClick={() => dialog.current?.close()}>Close</Button></div>
      {mode && (mode === 'help' ? <>
        <h3>Prepare a pipeline</h3>
        <p>Register a reader, then choose Start pipeline. Definition details contains the ID needed for the server connection.
          Validate checks the format. Test connection contacts the server source. Test GET sends an HTTP request.</p>
        <h3>Build and check</h3>
        <p>Open Processing, select the example and match fields to your sample. Select a source or result to insert a stage.
          Use Bind input to add a reader. Check plan verifies SQL without reading rows. Review rename lists affected queries.</p>
        <h3>Preview and save</h3>
        <p>Apply draft stores your changes in this workspace. Load or paste a sample and use Ctrl+Enter to preview the selected stage.
          Inspect rows, field origins and limits. Ctrl+S focuses the version note. Save version checks the sample again.</p>
        <h3>Publish and run</h3>
        <p>In Saved pipelines, inspect versions to publish a SQL view. Operators run a saved version against live server inputs.
          Check destination status in Run history before repeating any run. Use Ctrl+K for search. Escape closes this window.</p>
      </> : <>
        <label>Page, binding, result or definition<input type="search" value={q} maxLength={200} onChange={e => {
          setResults([]); setError(false); search(e.target.value)
        }} /></label>
        <div className="searchResults">
          {pages.map(([title, selector]) => title && selector && match(title) && document.querySelector(selector) &&
            <Button key={title} onClick={() => {
              dialog.current?.close()
              const el = document.querySelector<HTMLElement>(selector)
              if (el instanceof HTMLDetailsElement) el.open = true
              if (el) { el.tabIndex = -1; el.focus(); el.scrollIntoView() }
            }}>{title}</Button>)}
          {stages.filter(s => match(s.title)).map(s => <Button key={s.index} onClick={() => {
            dialog.current?.close()
            document.getElementById('processing')?.setAttribute('open', '')
            jump(s.index)
          }}>{s.title}</Button>)}
          {results.map(r => <Button key={r.id} onClick={() => {
            dialog.current?.close()
            find(r.name, r.kind)
          }}>{r.name} · {r.kind}</Button>)}
          {error && <p role="alert">Definition search is unavailable.</p>}
        </div>
      </>)}
    </dialog>
  </div>
}
