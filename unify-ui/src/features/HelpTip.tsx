import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { help, type HelpKey } from './help'
import { CloseOutlined, InfoCircleOutlined } from './icons'

/** An information button. Its window closes on Close, Escape, a click elsewhere or a second press. */
export function HelpTip({ about }: { about: HelpKey }) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const id = useId()
  const entry: { title: string, text: string, steps?: string[], note?: string } = help[about]
  useEffect(() => {
    const box = popover.current
    if (!open || !box || !button.current) return
    const anchor = button.current.getBoundingClientRect()
    const { offsetWidth, offsetHeight } = box
    const below = anchor.bottom + 8
    const above = anchor.top - offsetHeight - 8
    box.style.left = Math.max(8, Math.min(anchor.left - 12, window.innerWidth - offsetWidth - 8)) + 'px'
    box.style.top = Math.max(8, below + offsetHeight > window.innerHeight - 8 && above > 8 ? above : below) + 'px'
    box.querySelector('button')?.focus()
    function outside(e: PointerEvent) {
      if (e.target instanceof Node && !box?.contains(e.target) && !button.current?.contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [open])
  function close() {
    setOpen(false)
    button.current?.focus()
  }
  return <>
    <button type="button" ref={button} className="helpTip" aria-label={'About ' + entry.title} title={'About ' + entry.title}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}><InfoCircleOutlined /></button>
    {open && createPortal(<div ref={popover} className="helpPopover" role="dialog" aria-labelledby={id}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <div className="helpHead"><strong id={id}>{entry.title}</strong>
        <button type="button" className="iconButton" aria-label="Close help" onClick={close}><CloseOutlined /></button></div>
      <p>{entry.text}</p>
      {entry.steps && <ol>{entry.steps.map(step => <li key={step}>{step}</li>)}</ol>}
      {entry.note && <p className="helpNote"><InfoCircleOutlined /><span>{entry.note}</span></p>}
    </div>, document.body)}
  </>
}
