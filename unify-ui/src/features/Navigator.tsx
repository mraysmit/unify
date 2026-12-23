import { CodeOutlined, DatabaseOutlined, PartitionOutlined } from './icons'
import { useEffect, useState } from 'react'
import type { Draft, Page, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { Dialog } from './Controls'
import { pages } from './Frame'
import { Button } from 'antd'

export const kinds: Record<string, string> = {
  READER_PROVIDER: 'Reader', WRITER_PROVIDER: 'Writer', PIPELINE: 'Pipeline', VIEW: 'View', CONNECTION: 'Connection',
}

type Props = {
  blocked: boolean
  open?: 'search' | 'help'
  show: (mode: 'search' | 'help' | undefined) => void
  draft?: Draft
  scope: Selection
  client: Workbench['client']
  preview?: () => void
  save?: () => void
  go: (path: string) => void
  jump: (index: number) => void
  find: (q: string, kind: string) => void
}

export function Navigator({ blocked, open, show, draft, client, scope, preview, save, go, jump, find }: Props) {
  const [q, search] = useState('')
  const [results, setResults] = useState<Page['entries']>([])
  const [error, setError] = useState(false)
  const { org, ns, ws } = scope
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
      if (e.repeat || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]')) return
      const key = e.key.toLowerCase()
      if (!['k', 'enter', 's'].includes(key)) return
      e.preventDefault()
      if (blocked) return
      if (key === 'k') show('search')
      if (key === 'enter') preview?.()
      if (key === 's') save?.()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [blocked, preview, save, show])
  function close() {
    show(undefined)
    search('')
    setResults([])
    setError(false)
  }
  const choose = (action: () => void) => () => { close(); action() }
  const match = (text: string) => text.toLowerCase().includes(q.toLowerCase())
  const recipe = draft?.design.recipe
  const stages = [...(recipe?.bindings.map((b, i) => ({ title: b.alias, kind: (b.source?.format ?? 'CSV') + ' source', index: -1 - i })) ?? []),
    ...(recipe?.stages.map((s, i) => ({ title: s.name, kind: 'Stage ' + (recipe.bindings.length + i + 1), index: i })) ?? [])]
  const result = (key: string | number, icon: React.ReactNode, title: string, kind: string, action: () => void) =>
    <button key={key} type="button" className="found" onClick={choose(action)}>{icon}<span><strong>{title}</strong><small>{kind}</small></span></button>
  return <>
    <Dialog palette title="Search workspace" open={open === 'search'} close={close}
      footer={<><span className="footNote">Pages, stages and saved definitions</span><Button onClick={close}>Close</Button></>}>
      <input type="search" aria-label="Search datasets, definitions or pages" placeholder="Search datasets, definitions or pages…"
        value={q} maxLength={200} onChange={e => { setResults([]); setError(false); search(e.target.value) }} />
      <div className="foundList">
        {pages.filter(p => match(p.label)).map(p => result(p.path, p.icon, p.label, 'Page', () => go(p.path)))}
        {stages.filter(s => match(s.title)).map(s => result(s.index, <PartitionOutlined />, s.title, s.kind, () => jump(s.index)))}
        {results.map(r => result(r.id, r.kind === 'VIEW' ? <CodeOutlined /> : <DatabaseOutlined />, r.name, kinds[r.kind] ?? r.kind, () => find(r.name, r.kind)))}
        {error && <p role="alert">Definition search is unavailable.</p>}
      </div>
    </Dialog>
    <Dialog title="Workbench help" open={open === 'help'} close={close} wide footer={<Button onClick={close}>Close</Button>}>
      <h3>Prepare a pipeline</h3>
      <p>Add a connection to a folder, database or web address in Connections. Register a reader in Catalogue, then choose Start pipeline.
        Select the source or output stage to choose its connection, then enter the file, table or path to use there. New connection opens a
        full page and returns to that stage with your edits kept. Passwords and tokens stay on the server: enter their reference.</p>
      <p>Validate settings stays offline. Test connection contacts the endpoint. Test with GET request sends an HTTP request.
        Deployment default uses the settings your operator provisioned for the reader.</p>
      <h3>Build and check</h3>
      <p>Select a stage in the strip to edit it. Its tabs hold the inputs, rules and SQL. Stage settings renames, moves or removes it.
        Add stage inserts one after the selection. Bind another reader from the data browser. Check plan verifies SQL without reading rows.</p>
      <h3>Preview and save</h3>
      <p>Apply to draft stores your changes in this workspace. Previewing, saving, running or choosing another stage applies them first.
        If a check fails, your edits stay in the editor. Paste or load records in Sample data. Ctrl+Enter previews the selected stage and
        Ctrl+S opens Save version. Saving checks the sample again.</p>
      <h3>Publish and run</h3>
      <p>Open Versions to compare saved versions or publish a SQL stage as a view. Operators run a saved version from Pipelines against live
        inputs. Check the destination in Run history before repeating a run. Ctrl+K searches. Escape closes a menu or window.</p>
    </Dialog>
  </>
}
