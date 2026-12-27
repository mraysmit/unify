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
  inspect: (entry: Page['entries'][number]) => void
}

export function Navigator({ blocked, open, show, draft, client, scope, preview, save, go, jump, inspect }: Props) {
  const [q, search] = useState('')
  const [results, setResults] = useState<Page['entries']>([])
  const [cursor, setCursor] = useState('')
  const [next, setNext] = useState<string>()
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle')
  const { org, ns, ws } = scope
  useEffect(() => {
    if (open !== 'search' || !q.trim()) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      client.listing({ org, ns, ws, catalogue: false, kind: '', cursor, category: '', q: q.trim() }, controller.signal)
        .then(page => {
          if (controller.signal.aborted) return
          setResults(previous => cursor ? [...previous, ...page.entries] : page.entries)
          setNext(page.next ?? undefined)
          setStatus('done')
        })
        .catch(() => { if (!controller.signal.aborted) setStatus('error') })
    }, cursor ? 0 : 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [q, cursor, client, org, ns, ws, open])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || e.ctrlKey === e.metaKey) return
      const key = e.key.toLowerCase()
      if (!['k', 'enter', 's'].includes(key)) return
      e.preventDefault()
      if (blocked || e.repeat || document.querySelector('dialog[open], [role="dialog"], .scopeSwitch[aria-expanded="true"]')) return
      if (key === 'k') show('search')
      if (key === 'enter') preview?.()
      if (key === 's') save?.()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [blocked, preview, save, show])
  function changeQuery(text: string) {
    search(text)
    setCursor('')
    setNext(undefined)
    setResults([])
    setStatus(text.trim() ? 'loading' : 'idle')
  }
  function close() {
    show(undefined)
    changeQuery('')
  }
  const choose = (action: () => void) => () => { close(); action() }
  const match = (text: string) => text.toLowerCase().includes(q.trim().toLowerCase())
  const recipe = draft?.design.recipe
  const stages = [...(recipe?.bindings.map((b, i) => ({ title: b.alias, kind: (b.source?.format ?? 'CSV') + ' source', index: -1 - i })) ?? []),
    ...(recipe?.stages.map((s, i) => ({ title: s.name, kind: 'Stage ' + (recipe.bindings.length + i + 1), index: i })) ?? [])]
  const matchingPages = pages.filter(page => match(page.label))
  const matchingStages = stages.filter(stage => match(stage.title))
  const result = (key: string | number, icon: React.ReactNode, title: string, kind: string, action: () => void) =>
    <button key={key} type="button" className="found" onClick={choose(action)}>{icon}<span><strong>{title}</strong><small>{kind}</small></span></button>
  return <>
    <Dialog palette title="Search workspace" open={open === 'search'} close={close}
      footer={<><span className="footNote">Pages, bindings, stages, providers, definitions and connections</span><Button onClick={close}>Close</Button></>}>
      <input type="search" aria-label="Search datasets, definitions or pages" placeholder="Search datasets, definitions or pages…"
        value={q} maxLength={200} onChange={e => changeQuery(e.target.value)}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close() } }} />
      <div className="foundList">
        {matchingPages.map(p => result(p.path, p.icon, p.label, 'Page', () => go(p.path)))}
        {matchingStages.map(s => result(s.index, <PartitionOutlined />, s.title, s.kind, () => jump(s.index)))}
        {results.map(r => result(r.id, r.kind === 'VIEW' ? <CodeOutlined /> : <DatabaseOutlined />, r.name, kinds[r.kind] ?? r.kind, () => inspect(r)))}
        {status === 'loading' && <p role="status">Searching…</p>}
        {status === 'error' && <p role="alert">Definition search is unavailable.</p>}
        {status === 'done' && !results.length && !matchingPages.length && !matchingStages.length &&
          <p role="status">No matches in this namespace.</p>}
        {next && status === 'done' && <Button onClick={() => { setStatus('loading'); setCursor(next) }}>More results</Button>}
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
