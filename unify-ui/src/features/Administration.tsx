import { Button } from 'antd'
import { PlusOutlined } from './icons'
import { useEffect, useState } from 'react'
import type { Context, Grant, Selection } from '../api/configuration'
import { keyOf } from '../state/workspace'
import type { Workbench } from '../store/api/workbench'
import { Dialog, PageHeading } from './Controls'
import { HelpTip } from './HelpTip'

interface Props {
  client: Workbench['client']
  scope: Selection
  context: Context
  contexts: Context[]
  granted: string[]
  signal: AbortSignal
  run: (task: () => Promise<void>) => Promise<void>
  busy: boolean
  reload: () => void
  open: (key: string) => void
  create: (kind: 'WORKSPACE' | 'NAMESPACE', name: string) => void
}

/** Organisations own namespaces and design workspaces. Everyone sees where they are; administrators change it. */
export function StructurePage({ client, scope, context, contexts, granted, signal, run, busy, reload, open, create }: Props) {
  const [adding, setAdding] = useState<'WORKSPACE' | 'NAMESPACE'>()
  const administrator = granted.includes('ADMINISTER_STRUCTURE')
  const kind = adding === 'WORKSPACE' ? 'workspace' : 'namespace'
  return <>
    <PageHeading title="Organisation structure" about="structure" description="Organisation → Namespace → resources. Design workspaces manage editing sessions.">
      {administrator && context.manageOrganisation && <>
        <Button icon={<PlusOutlined />} disabled={busy} onClick={() => setAdding('NAMESPACE')}>New namespace</Button>
        <Button type="primary" icon={<PlusOutlined />} disabled={busy} onClick={() => setAdding('WORKSPACE')}>New workspace</Button><HelpTip about="newStructure" /></>}
    </PageHeading>
    <section className="card tableWrap listing structure" aria-labelledby="structure-title">
      <div className="cardHead"><h2 id="structure-title">Design workspaces</h2></div>
      <table><thead><tr><th scope="col">Workspace</th><th scope="col">Namespace</th><th scope="col">Organisation</th><th scope="col">Actions</th></tr></thead>
        <tbody>{contexts.map(c => {
          const current = keyOf(c) === keyOf(context)
          return <tr key={keyOf(c)}><td><strong>{c.workspace.name}</strong> {current && <span className="badge blue">Current</span>}<small>{c.workspace.description}</small></td>
            <td>{c.namespace.name}</td><td>{c.organisation.name}</td>
            <td><Button disabled={busy || current} aria-label={'Open ' + c.workspace.name + ' in ' + c.namespace.name} onClick={() => open(keyOf(c))}>Open</Button></td></tr>
        })}</tbody></table>
    </section>
    {administrator && <Grants client={client} scope={scope} signal={signal} run={run} busy={busy} reload={reload} />}
    <section className="card" aria-labelledby="access-title">
      <div className="cardHead"><h2 id="access-title">Permissions and scope IDs</h2></div>
      <div className="cardBody"><dl className="pairs"><dt>Organisation</dt><dd><code>{scope.org}</code></dd><dt>Namespace</dt><dd><code>{scope.ns}</code></dd>
        <dt>Allowed actions</dt><dd>{granted.join(', ')}</dd></dl></div>
    </section>
    <Dialog title={'New ' + kind} open={!!adding} close={() => setAdding(undefined)}>
      <form className="cardForm" onSubmit={e => {
        e.preventDefault()
        const name = new FormData(e.currentTarget).get('name')
        setAdding(undefined)
        if (adding && typeof name === 'string') create(adding, name)
      }}>
        <label>New {kind} name<input name="name" required maxLength={100} /></label>
        <div className="row"><Button type="primary" htmlType="submit">Create {kind}</Button><Button onClick={() => setAdding(undefined)}>Cancel</Button></div>
      </form>
    </Dialog>
  </>
}

function Grants({ client, scope, signal, run, busy, reload }: Pick<Props, 'client' | 'scope' | 'signal' | 'run' | 'busy' | 'reload'>) {
  const [grants, setGrants] = useState<Grant[]>()
  const [group, setGroup] = useState('')
  const [role, setRole] = useState('VIEWER')
  const { org, ns } = scope
  useEffect(() => {
    const controller = new AbortController()
    client.grants({ org, ns }, AbortSignal.any([signal, controller.signal]))
      .then(list => { if (!controller.signal.aborted) setGrants(list) }).catch(() => undefined)
    return () => controller.abort()
  }, [client, org, ns, signal])
  async function refresh() { setGrants(await client.grants(scope, signal)) }
  return <section className="card administration" aria-labelledby="grants-title">
    <div className="cardHead"><h2 id="grants-title">Namespace grants</h2><Button size="small" disabled={busy} onClick={() => run(refresh)}>List grants</Button></div>
    <div className="cardBody">
      <p className="hint">Changes affect everyone in the named identity group. Organisation grants still apply.</p>
      {grants?.length === 0 && <p>No direct grants in this namespace.</p>}
      {!!grants?.length && <div className="tableWrap framed listing"><table>
        <thead><tr><th scope="col">Identity group</th><th scope="col">Role</th><th scope="col">Actions</th></tr></thead>
        <tbody>{grants.map(g => <tr key={g.id}><td><strong>{g.group}</strong></td><td>{g.role}</td>
          <td><Button danger size="small" disabled={busy} aria-label={'Revoke ' + g.role + ' from ' + g.group} onClick={() => {
            if (window.confirm('Remove ' + g.role + ' from ' + g.group + ' in this namespace?')) void run(async () => {
              await client.revoke(scope, g.id, signal)
              await refresh()
              reload()
            })
          }}>Revoke</Button></td></tr>)}</tbody></table></div>}
      <div className="row end">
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
    </div>
  </section>
}
