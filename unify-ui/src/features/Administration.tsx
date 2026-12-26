import { Button } from 'antd'
import { DeleteOutlined, EditOutlined, PlusOutlined } from './icons'
import { Fragment, useEffect, useState } from 'react'
import { RequestFailure, type Context, type Grant, type Selection, type Structure } from '../api/configuration'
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
  reload: () => Promise<Context[]>
  open: (key: string) => void
  unsaved: boolean
  updated: (message: string, next?: string) => void
}

type Kind = Structure['kind']
type Task = { mode: 'New', kind: Kind } | { mode: 'Edit' | 'Remove', item: Structure }
const labels = { ORGANISATION: 'Organisation', NAMESPACE: 'Namespace', WORKSPACE: 'Workspace' }
const removal = {
  ORGANISATION: 'Only an empty organisation can be removed. Its namespaces, workspaces and grants will also be removed.',
  NAMESPACE: 'Only an empty namespace can be removed. Workspaces using it will return to default.',
  WORKSPACE: 'Save or discard pending drafts in every namespace first. Saved resources stay in their namespaces.',
}

function replacement(kind: Kind, contexts: Context[], scope: Selection) {
  if (kind === 'ORGANISATION') return contexts.find(c => c.organisation.id !== scope.org)
  if (kind === 'WORKSPACE') return contexts.find(c => c.namespace.id === scope.ns && c.workspace.id !== scope.ws)
  return contexts.find(c => c.workspace.id === scope.ws && c.namespace.name === 'default')
    ?? contexts.find(c => c.namespace.id !== scope.ns)
}

/** Organisations own namespaces and design workspaces. Everyone sees where they are; administrators change it. */
export function StructurePage(props: Props) {
  const { client, scope, context, contexts, granted, signal, run, busy, reload, open } = props
  const [task, setTask] = useState<Task>()
  const administrator = granted.includes('ADMINISTER_STRUCTURE')
  return <>
    <PageHeading title="Organisation structure" about="structure" description="Organisation → Namespace → resources. Design workspaces manage editing sessions.">
      {administrator && context.manageOrganisation && <>
        {(['ORGANISATION', 'NAMESPACE', 'WORKSPACE'] as const).map(kind =>
          <Button key={kind} type={kind === 'WORKSPACE' ? 'primary' : 'default'} icon={<PlusOutlined />} disabled={busy}
            onClick={() => setTask({ mode: 'New', kind })}>New {labels[kind].toLowerCase()}</Button>)}
        <HelpTip about="newStructure" /></>}
    </PageHeading>
    {administrator && <section className="card" aria-labelledby="current-structure">
      <div className="cardHead"><h2 id="current-structure">Current selection</h2></div>
      <div className="cardBody"><dl className="pairs selectionDetails">
        {[context.organisation, context.namespace, context.workspace].map(item => {
          const kind = labels[item.kind].toLowerCase()
          const fixed = item.kind === 'NAMESPACE' && item.name === 'default'
          const last = item.kind === 'WORKSPACE' && !replacement(item.kind, contexts, scope)
          return <Fragment key={item.id}>
            <dt>{labels[item.kind]}</dt>
            <dd><div className="row"><strong>{item.name}</strong>
              {(context.manageOrganisation || item.kind === 'NAMESPACE') && <>
                <Button size="small" icon={<EditOutlined />} disabled={busy} aria-label={'Edit ' + kind}
                  onClick={() => setTask({ mode: 'Edit', item })}>Edit</Button>
                <Button size="small" danger icon={<DeleteOutlined />} disabled={busy || fixed || last}
                  aria-label={'Remove ' + kind} onClick={() => setTask({ mode: 'Remove', item })}>Remove</Button>
              </>}
            </div>{item.description && <p>{item.description}</p>}
            {fixed && <p className="hint">The default namespace cannot be renamed or removed.</p>}
            {last && <p className="hint">Keep at least one workspace in this organisation.</p>}</dd>
          </Fragment>
        })}
      </dl></div>
    </section>}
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
    {task && <StructureDialog {...props} task={task} close={() => setTask(undefined)} />}
  </>
}

function StructureDialog({ task, close, client, scope, context, contexts, run, reload, updated, busy, signal, unsaved }:
  Props & { task: Task, close: () => void }) {
  const [item, setItem] = useState(task.mode === 'New' ? undefined : task.item)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const kind = task.mode === 'New' ? task.kind : task.item.kind
  const label = labels[kind]
  const name = label.toLowerCase()
  const removing = task.mode === 'Remove'
  const fixed = kind === 'NAMESPACE' && item?.name === 'default'
  function refresh() {
    void run(async () => {
      const latest = (await reload()).find(c => keyOf(c) === keyOf(context))
      if (!latest) return close()
      setItem(kind === 'WORKSPACE' ? latest.workspace : kind === 'NAMESPACE' ? latest.namespace : latest.organisation)
      setError('')
      setStale(false)
    })
  }
  async function submit(data: FormData) {
    const field = (key: string) => String(data.get(key) ?? '').trim()
    if (removing && unsaved) {
      setError('Save or discard your changes in the Workbench before removing this ' + name + '.')
      return
    }
    setError('')
    try {
      const result = !item
        ? await client.create(scope.org, { kind, name: field('name'), description: field('description'),
          ...(kind === 'ORGANISATION' && { adminGroup: field('group') }) }, signal)
        : removing ? await client.removeStructure(item, signal)
          : await client.renameStructure(item, field('name'), field('description'), signal)
      const next = removing && replacement(kind, contexts, scope)
      updated((removing ? 'Removed ' : item ? 'Updated ' : 'Created ') + result.name + '.', next ? keyOf(next) : undefined)
      close()
      await reload()
    } catch (reason) {
      if (!(reason instanceof RequestFailure)) {
        setError('Unable to confirm the change. Check the current selection before trying again.')
        return
      }
      setStale(reason.status === 412)
      setError(removing && reason.status === 409 ? removal[kind] : reason.message)
    }
  }
  return <Dialog title={task.mode + ' ' + name} open close={close}>
    <form key={item?.revision} className="cardForm" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      if (!busy && !stale) void run(() => submit(data))
    }}>
      {removing ? <>
        <p>Remove <strong>{item?.name}</strong>?</p>
        <p>{removal[kind]}</p>
      </> : <>
        <label>{item ? label : 'New ' + name} name<input name="name" required maxLength={100}
          readOnly={fixed} defaultValue={item?.name} /></label>
        <label>{label} description<textarea name="description" maxLength={2000} defaultValue={item?.description} /></label>
        {!item && kind === 'ORGANISATION' && <label>Administrator group<input name="group" required maxLength={100} /></label>}
      </>}
      {error && <p className="failure" role="alert">{error}</p>}
      <div className="row">
        {stale ? <Button disabled={busy} onClick={refresh}>Reload details</Button>
          : <Button disabled={busy} type="primary" danger={removing} htmlType="submit">
            {removing ? 'Confirm removal' : item ? 'Save changes' : 'Create ' + name}</Button>}
        <Button disabled={busy} onClick={close}>Cancel</Button>
      </div>
    </form>
  </Dialog>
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
