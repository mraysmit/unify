import { Button } from 'antd'
import {
  AppstoreOutlined, BookOutlined, CodeOutlined, DatabaseOutlined, HistoryOutlined, InfoCircleOutlined, LinkOutlined, MenuOutlined,
  PartitionOutlined, QuestionCircleOutlined, ReadOutlined, SearchOutlined, SlidersOutlined,
} from './icons'
import { useEffect, useRef, useState } from 'react'
import type { Context } from '../api/configuration'
import { HelpTip } from './HelpTip'
import { keyOf } from '../state/workspace'

export const pages = [
  { path: 'workbench', label: 'Workbench', icon: <CodeOutlined /> },
  { path: 'catalogue', label: 'Catalogue', icon: <DatabaseOutlined /> },
  { path: 'pipelines', label: 'Pipelines', icon: <PartitionOutlined /> },
  { path: 'connections', label: 'Connections', icon: <LinkOutlined /> },
  { path: 'definitions', label: 'Definition library', icon: <BookOutlined /> },
  { path: 'runs', label: 'Run history', icon: <HistoryOutlined /> },
  { path: 'structure', label: 'Organisation structure', icon: <AppstoreOutlined /> },
] as const

const permissions = [
  ['SAVE', 'edit and preview', 'Editor, Publisher or Administrator'],
  ['PUBLISH', 'register readers and publish views', 'Publisher or Administrator'],
  ['EXECUTE', 'run saved pipelines', 'Operator or Administrator'],
  ['ADMINISTER_STRUCTURE', 'manage structure and grants', 'Administrator'],
] as const

export function Mark() {
  return <svg className="mark" viewBox="0 0 28 30" fill="none" aria-hidden="true">
    <path d="M4 3v14a10 10 0 0 0 20 0V3" stroke="currentColor" strokeWidth="5" />
    <path d="M10.5 1v15a3.5 3.5 0 0 0 7 0V1" stroke="#fff" strokeWidth="2.6" />
  </svg>
}

type ScopeProps = { contexts: Context[], context: Context, disabled: boolean, choose: (key: string) => void, manage?: () => void }

function unique(items: { id: string, name: string }[]) {
  return [...new Map(items.map(({ id, name }) => [id, name]))]
}

function ScopeMenu({ contexts, context, disabled, choose, manage }: ScopeProps) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const { organisation, namespace, workspace } = context
  useEffect(() => {
    if (!open) return
    box.current?.querySelector('select')?.focus()
    function outside(e: PointerEvent) {
      if (e.target instanceof Element && e.target.closest('.helpPopover')) return
      if (e.target instanceof Node && !box.current?.contains(e.target) && !trigger.current?.contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open])
  const inOrganisation = contexts.filter(c => c.organisation.id === organisation.id)
  const inNamespace = inOrganisation.filter(c => c.namespace.id === namespace.id)
  function pick(candidates: Context[]) {
    const next = candidates.find(c => c.workspace.id === workspace.id) ?? candidates[0]
    if (next) choose(keyOf(next))
  }
  return <>
    <button type="button" ref={trigger} className="scopeSwitch" aria-expanded={open} aria-controls="scope-menu" disabled={disabled}
      title="Change organisation, namespace or design workspace" onClick={() => setOpen(!open)}>
      <MenuOutlined /><span>{organisation.name} / {namespace.name} / {workspace.name}</span></button>
    <div id="scope-menu" className="scopeMenu" ref={box} role="group" aria-label="Organisation and editing context" hidden={!open}
      onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); trigger.current?.focus() } }}>
      <div className="titled"><h2>Change context</h2><HelpTip about="context" /></div>
      <label>Organisation<select disabled={disabled} value={organisation.id}
        onChange={e => pick(contexts.filter(c => c.organisation.id === e.target.value))}>
        {unique(contexts.map(c => c.organisation)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Namespace · owns resources<select disabled={disabled} value={namespace.id}
        onChange={e => pick(inOrganisation.filter(c => c.namespace.id === e.target.value))}>
        {unique(inOrganisation.map(c => c.namespace)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <hr />
      <label>Design workspace · editing session<select disabled={disabled} value={workspace.id}
        onChange={e => pick(inNamespace.filter(c => c.workspace.id === e.target.value))}>
        {unique(inNamespace.map(c => c.workspace)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <Button icon={<SlidersOutlined />} disabled={!manage} onClick={() => { setOpen(false); manage?.() }}>Manage structure</Button>
    </div>
  </>
}

type Props = {
  page: string, go: (path: string) => void, contexts: Context[], context: Context
  /** While a full-page editor or a request is open, its edits would be lost by moving away. */
  locked: boolean
  scopeLocked: boolean
  name?: string, granted?: string[]
  choose: (key: string) => void, search: () => void, help: () => void, lesson: () => void, signOut: () => void
  children: React.ReactNode
}

export function Frame({ page, go, contexts, context, locked, scopeLocked, name, granted, choose, search, help, lesson, signOut, children }: Props) {
  const item = ({ path, label, icon }: { path: string, label: string, icon: React.ReactNode }) =>
    <button key={path} type="button" className="navItem" title={label} aria-label={label} aria-current={page === path ? 'page' : undefined}
      disabled={locked} onClick={() => go(path)}>{icon}<span>{label}</span></button>
  const missing = granted ? permissions.filter(([action]) => !granted.includes(action)) : []
  const can = granted ? permissions.filter(([action]) => granted.includes(action)) : []
  return <div className="shell">
    <nav className="sidebar" aria-label="Main navigation">
      <div className="brand"><Mark /><span>unify</span></div>
      <button type="button" className="workspaceSwitch" disabled={locked} title="Manage structure" onClick={() => go('structure')}>
        <span className="symbol" aria-hidden="true">{context.workspace.name.charAt(0).toUpperCase()}</span>
        <span className="wide">{context.workspace.name}</span></button>
      <p className="navLabel">Namespace resources</p>
      {pages.slice(0, -1).map(item)}
      <p className="navLabel">Organisation</p>
      {pages.slice(-1).map(item)}
      <div className="profile"><span className="avatar" aria-hidden="true">{(name ?? '').slice(0, 2).toUpperCase()}</span>
        <div>{context.namespace.name}<small>{context.organisation.name}</small></div></div>
      <div className="sidebarEnd">
        <button type="button" className="navItem" title="Holdings lesson" aria-label="Holdings lesson" disabled={locked} onClick={lesson}>
          <ReadOutlined /><span>Holdings lesson</span></button>
        <button type="button" className="navItem" title="Workbench help" aria-label="Workbench help" onClick={help}>
          <QuestionCircleOutlined /><span>Workbench help</span></button>
      </div>
    </nav>
    <div className="appBody">
      <header className="globalHeader">
        <ScopeMenu contexts={contexts} context={context} disabled={scopeLocked} choose={choose}
          manage={locked ? undefined : () => go('structure')} />
        <div className="globalActions">
          {name && <><span>Signed in as <strong>{name}</strong></span><HelpTip about="session" /></>}
          <button type="button" className="signOut" onClick={signOut}>Sign out</button>
          <button type="button" className="findButton" disabled={locked} aria-keyshortcuts="Control+K" onClick={search}>
            Find anything<SearchOutlined /></button>
        </div>
      </header>
      {!!missing.length && <aside className="roleNotice" aria-label="Your role"><InfoCircleOutlined /><span>You can discover and inspect this namespace
        {can.length ? ', and ' + can.map(([, action]) => action).join(', ') : ''}. You need additional permissions to {missing.map(([, action, roles]) =>
        action + ' (' + roles + ')').join(', ')}.
        {missing.some(([action]) => action === 'SAVE') && ' Preview stage (Ctrl+Enter) and Save version (Ctrl+S) are unavailable.'}</span></aside>}
      <main className="page">{children}</main>
    </div>
  </div>
}
