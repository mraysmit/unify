import { Button } from 'antd'
import { useState } from 'react'
import type { Context, Grant, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

interface Props {
  client: Workbench['client']
  scope: Selection
  contexts: Context[]
  signal: AbortSignal
  run: (task: () => Promise<void>) => Promise<void>
  busy: boolean
  reload: () => void
}

export function Administration({ client, scope, contexts, signal, run, busy, reload }: Props) {
  const [grants, setGrants] = useState<Grant[]>()
  const [group, setGroup] = useState('')
  const [role, setRole] = useState('VIEWER')
  const orgs = new Map(contexts.map(c => [c.organisation.id, c.organisation.name]))
  async function refresh() { setGrants(await client.grants(scope, signal)) }
  return <details className="permissions administration">
    <summary>Structure and access</summary>
    {Array.from(orgs, ([id, name]) => {
      const visible = contexts.filter(c => c.organisation.id === id)
      const namespaces = new Map(visible.map(c => [c.namespace.id, c.namespace.name]))
      return <details key={id}><summary>{name}</summary>
        {Array.from(namespaces, ([ns, title]) => <details key={ns}><summary>{title}</summary>
          <ul>{visible.filter(c => c.namespace.id === ns).map(c => <li key={c.workspace.id}>{c.workspace.name}</li>)}</ul>
        </details>)}
      </details>
    })}
    <h2>Namespace grants</h2>
    <p>Changes affect everyone in the named identity group. Organisation grants still apply.</p>
    <Button disabled={busy} onClick={() => run(refresh)}>List grants</Button>
    {grants?.length === 0 && <p>No direct grants in this namespace.</p>}
    {grants?.map(g => <article key={g.id}>{g.group} · {g.role}
      <Button disabled={busy} onClick={() => {
        if (window.confirm('Remove ' + g.role + ' from ' + g.group + ' in this namespace?')) void run(async () => {
          await client.revoke(scope, g.id, signal)
          await refresh()
          reload()
        })
      }}>Revoke</Button></article>)}
    <div className="toolbar">
      <label>Identity group<input value={group} disabled={busy} onChange={e => setGroup(e.target.value)} /></label>
      <label>Grant role<select value={role} disabled={busy} onChange={e => setRole(e.target.value)}>
        {['VIEWER', 'EDITOR', 'PUBLISHER', 'OPERATOR', 'ADMINISTRATOR'].map(r => <option key={r}>{r}</option>)}
      </select></label>
      <Button disabled={!group.trim() || busy} onClick={() => {
        if (window.confirm('Grant ' + role + ' to ' + group + ' in this namespace?')) void run(async () => {
          await client.grant(scope, group.trim(), role, signal)
          setGroup('')
          await refresh()
          reload()
        })
      }}>Add grant</Button>
    </div>
  </details>
}
