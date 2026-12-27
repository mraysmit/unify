import { Button } from 'antd'
import { AppstoreOutlined, CloseOutlined, SaveOutlined, SearchOutlined } from './icons'
import { useEffect, useId, useRef } from 'react'
import type { HelpKey } from './help'
import { HelpTip } from './HelpTip'

type DialogProps = {
  title: string, subtitle?: string, open: boolean, wide?: boolean
  /** The search window. Its first field takes the place of the heading. */
  palette?: boolean
  close: () => void, children: React.ReactNode, footer?: React.ReactNode
}

/** A modal window with the suite's heading, body and actions. Escape and Close do the same thing. */
export function Dialog({ title, subtitle, open, wide, palette, close, children, footer }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal()
      dialog.current?.querySelector<HTMLElement>('.dialogBody > input, .dialogBody > label input, .dialogBody > label textarea')?.focus()
    }
    if (!open && dialog.current?.open) dialog.current.close()
  }, [open])
  return <dialog ref={dialog} aria-labelledby={palette ? undefined : id} aria-label={palette ? title : undefined}
    className={palette ? 'palette' : wide ? 'wide' : undefined} onClose={event => {
      // Native close events are queued. The same element may already be open again.
      if (open && !event.currentTarget.open) close()
    }}>
    {open && <>
      {!palette && <div className="dialogHead"><div><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
        <button type="button" className="iconButton" aria-label="Close" onClick={close}><CloseOutlined /></button></div>}
      <div className="dialogBody">{children}</div>
      {footer && <div className="dialogFoot">{footer}</div>}
    </>}
  </dialog>
}

export type TabItem<K extends string> = { key: K, label: string, count?: number, disabled?: boolean }

/** Arrow keys, Home and End move between tabs. Tab moves on to the panel. */
export function Tabs<K extends string>({ label, items, value, change }: {
  label: string, items: TabItem<K>[], value: K, change: (key: K) => void
}) {
  function move(e: React.KeyboardEvent<HTMLDivElement>) {
    const enabled = items.filter(i => !i.disabled)
    const at = enabled.findIndex(i => i.key === value)
    const next = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 + enabled.length : e.key === 'Home' ? 0
      : e.key === 'End' ? enabled.length - 1 : undefined
    const target = next === undefined ? undefined : enabled[next % enabled.length]
    if (!target) return
    e.preventDefault()
    change(target.key)
    e.currentTarget.querySelectorAll<HTMLElement>('[role=tab]')[items.indexOf(target)]?.focus()
  }
  return <div className="tabs" role="tablist" aria-label={label} onKeyDown={move}>
    {items.map(({ key, label: text, count, disabled }) => <button key={key} type="button" role="tab" className="tab" disabled={disabled}
      aria-selected={key === value} tabIndex={key === value ? 0 : -1} onClick={() => change(key)}>
      {text}{count !== undefined && <span className="count">{count}</span>}</button>)}
  </div>
}

/** One choice from a short list, such as a filter or a layout. */
export function Choices<K extends string>({ label, items, value, disabled, change }: {
  label: string, items: (readonly [K, string])[], value: K, disabled?: boolean, change: (key: K) => void
}) {
  return <div className="choices" role="group" aria-label={label}>{items.map(([key, text]) =>
    <button key={key} type="button" className="choice" disabled={disabled} aria-pressed={key === value} onClick={() => change(key)}>{text}</button>)}</div>
}

export function SearchField({ label, value, change, id, disabled }: {
  label: string, value: string, change: (text: string) => void, id?: string, disabled?: boolean
}) {
  return <div className="search"><SearchOutlined /><input id={id} type="search" aria-label={label} placeholder={label + '…'} maxLength={200}
    disabled={disabled} value={value} onChange={e => change(e.target.value)} /></div>
}

export function PageHeading({ title, about, description, badge, children }: {
  title: string, about: HelpKey, description?: React.ReactNode, badge?: React.ReactNode, children?: React.ReactNode
}) {
  return <div className="pageHeading">
    <div><div className="titleLine"><h1 tabIndex={-1}>{title}</h1><HelpTip about={about} />{badge}</div>{description && <p>{description}</p>}</div>
    {children && <div className="actions">{children}</div>}
  </div>
}

/** A full-page editor. Its heading takes focus, and both ways out sit in the heading. */
export function EditorPage({ title, about, subtitle, badge, back, save, saveHelp, busy, submit, close, children }: {
  title: string, about: HelpKey, saveHelp?: HelpKey, subtitle?: string, badge?: React.ReactNode, back: string, save: string, busy: boolean
  submit: () => void, close: () => void, children: React.ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const id = useId()
  useEffect(() => heading.current?.focus(), [])
  return <form className="editorPage" aria-labelledby={id} onSubmit={e => { e.preventDefault(); submit() }}>
    <div className="pageHeading">
      <div><div className="titleLine"><h1 id={id} ref={heading} tabIndex={-1}>{title}</h1><HelpTip about={about} />{badge}</div>{subtitle && <p>{subtitle}</p>}</div>
      <div className="actions"><Button icon={<AppstoreOutlined />} disabled={busy} onClick={close}>{back}</Button>
        <Button type="primary" htmlType="submit" icon={<SaveOutlined />} disabled={busy}>{save}</Button>{saveHelp && <HelpTip about={saveHelp} />}</div>
    </div>
    <div className="editorPageBody"><ol className="steps"><li aria-current="step"><span>1</span> Settings</li></ol>
      <div className="card cardBody">{children}</div></div>
  </form>
}
