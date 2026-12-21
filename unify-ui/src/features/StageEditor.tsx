import { Button } from 'antd'
import { useRef, useState } from 'react'
import type { Recipe, Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

type Stage = Recipe['stages'][number]
type Binding = Recipe['bindings'][number]
type Field = Binding['fields'][number]
export type EditorTools = {
  client: Workbench['client']
  scope: Selection
  signal: AbortSignal
  run: (work: () => Promise<void>) => Promise<void>
  selected: number
  select: (index: number) => void
  enlarged: boolean
  enlarge: (value: boolean) => void
}

function Fields({ source, update }: { source: Binding, update: (value: Binding) => void }) {
  function patch(index: number, value: Partial<Field>) {
    update({ ...source, fields: source.fields.map((f, i) => i === index ? { ...f, ...value } : f) })
  }
  return <>
    <p><strong>{source.alias}</strong> · {source.source?.format ?? 'CSV'} · v{source.version}</p>
    <code>{source.providerId}</code>
    {source.fields.map((field, index) => <div key={index} className="fieldRow">
      <label>Field {index + 1}<input value={field.name} onChange={e => patch(index, { name: e.target.value })} /></label>
      <label>Type<select value={field.type} onChange={e => patch(index, { type: e.target.value as Field['type'] })}>
        {['STRING', 'INT32', 'DOUBLE', 'BOOLEAN', 'DATE', 'TIME', 'LOCAL_DATETIME'].map(t => <option key={t}>{t}</option>)}
      </select></label>
      <label>Null allowed<input type="checkbox" checked={field.nullable}
        onChange={e => patch(index, { nullable: e.target.checked })} /></label>
      <Button disabled={source.fields.length === 1} onClick={() =>
        update({ ...source, fields: source.fields.filter((_, i) => i !== index) })}>Remove field</Button>
    </div>)}
    <Button disabled={source.fields.length >= 128} onClick={() => update({ ...source, fields: [...source.fields,
      { name: 'field' + (source.fields.length + 1), type: 'STRING', nullable: true }] })}>Add field</Button>
  </>
}

function SqlEditor({ value, change, sources, bindings }: {
  value: string, change: (text: string) => void, sources: string[], bindings: Binding[]
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const overlay = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLPreElement>(null)
  const tokens = value.split(/('[^']*'|"[^"]*"|\b(?:select|from|as|where|order|group|by|and|or|case|when|then|else|end|join|left|right|inner|outer|on|is|null|not|desc|asc|having|limit|with|union|all)\b)/ig)
  function insert(text: string) {
    const el = editor.current
    if (!el) return
    const pos = el.selectionStart
    change(value.slice(0, pos) + text + value.slice(el.selectionEnd))
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos + text.length, pos + text.length) })
  }
  return <>
    <div className="sqlBox">
      <pre aria-hidden="true" ref={gutter}>{value.split('\n').map((_, i) => i + 1).join('\n')}</pre>
      <pre aria-hidden="true" ref={overlay}>{tokens.map((t, i) => i % 2 ?
        <span key={i} className={/^['"]/.test(t) ? 'literal' : 'keyword'}>{t}</span> : t)}{'\n'}</pre>
      <textarea aria-label="Stage SQL" spellCheck={false} wrap="off" ref={editor} value={value}
        onChange={e => change(e.target.value)} onScroll={e => {
          if (overlay.current) { overlay.current.scrollTop = e.currentTarget.scrollTop; overlay.current.scrollLeft = e.currentTarget.scrollLeft }
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop
        }} />
    </div>
    <details><summary>Insert query or field</summary>
      {sources.map(alias => <div className="toolbar" key={alias}>
        <Button onClick={() => insert('SELECT * FROM "' + alias + '"')}>{alias} · query</Button>
        {bindings.find(b => b.alias === alias)?.fields.map((f, i) =>
          <Button key={i} onClick={() => insert('"' + alias + '"."' + f.name.replaceAll('"', '""') + '"')}>{f.name}</Button>)}
      </div>)}
    </details>
  </>
}

export function StageEditor({ value, update, tools, busy }: {
  value: Recipe, update: (recipe: Recipe) => void, tools: EditorTools, busy: boolean
}) {
  const { bindings, stages } = value
  const { client, scope, signal, run, select, selected, enlarge, enlarged } = tools
  const [kind, setKind] = useState<Stage['kind']>('SQL')
  const [proposal, propose] = useState<{ base: Recipe, next: Recipe }>()
  const [name, setName] = useState('')
  const index = selected >= stages.length || selected < -bindings.length ? -1 : selected
  const step = stages[index]
  const source = bindings[-index - 1]
  const aliases = [...bindings.map(b => b.alias), ...stages.map(s => s.name)]
  const earlier = aliases.slice(0, bindings.length + Math.max(0, index))
  const anchor = source?.alias ?? step?.name
  const position = Math.max(0, index + 1)
  const second = earlier.find(a => a !== anchor)
  const fixed = !step || step.kind === 'OUTPUT'
  const pinned = !!step?.viewId
  function choose(i: number) {
    propose(undefined)
    setName('')
    select(i)
  }
  function patch(fields: Partial<Stage>) {
    update({ ...value, stages: stages.map((s, i) => index === i ? { ...s, ...fields } : s) })
  }
  async function redirect(s: Stage, from: string, to: string) {
    if (!s.inputs.includes(from)) return s
    const { after } = await client.rewire(scope, value, s.name, from, to, signal)
    return { ...s, statement: after, inputs: s.inputs.map(input => input === from ? to : input) }
  }
  function add() {
    if (!anchor || (kind === 'JOIN' && !second)) return
    void run(async () => {
      let number = 1
      while (aliases.includes('Step' + number)) number++
      const result = 'Step' + number
      const next = [...stages]
      const successor = next[position]
      if (successor) next[position] = await redirect(successor, anchor, result)
      const table = '"' + anchor + '"'
      const join = kind === 'JOIN' && second
      next.splice(position, 0, { kind, rejectInvalid: false, name: result, inputs: join ? [anchor, second] : [anchor],
        statement: join ? 'SELECT a.* FROM ' + table + ' a JOIN "' + second + '" b ON a.id = b.id' :
          'SELECT * FROM ' + table + (kind === 'VALIDATION' ? ' WHERE 1 = 1' : '') })
      update({ ...value, stages: next })
      choose(position)
    })
  }
  function move(offset: number) {
    const next = [...stages]
    if (!step) return
    next.splice(index, 1)
    next.splice(index + offset, 0, step)
    update({ ...value, stages: next })
    choose(index + offset)
  }
  function remove() {
    const input = step?.inputs[0]
    if (!step || !input || !window.confirm('Remove ' + step.name + ' and reconnect its consumers to ' + input + '?')) return
    void run(async () => {
      const next: Stage[] = []
      for (const s of stages) if (s !== step) next.push(await redirect(s, step.name, input))
      const proposed = { ...value, stages: next }
      await client.check(scope, proposed, signal)
      update(proposed)
      choose(index - 1)
    })
  }
  const prior = stages[index - 1]
  const later = stages[index + 1]
  const up = !fixed && prior && !step.inputs.includes(prior.name)
  const down = !fixed && later && later.kind !== 'OUTPUT' && !later.inputs.includes(step.name)
  const pending = proposal && JSON.stringify(proposal.base) === JSON.stringify(value) ? proposal.next : undefined
  return <fieldset className="stageEditor" disabled={busy}>
    <legend>Pipeline stages</legend>
    <div className="flow" aria-label="Stage order" role="group">
      {bindings.map((b, i) => <button key={'b' + i} type="button" aria-pressed={index === -i - 1}
        onClick={() => choose(-i - 1)}><small>SOURCE · v{b.version}</small>{b.alias}</button>)}
      {stages.map((s, i) => <button key={i} type="button" aria-pressed={index === i}
        onClick={() => choose(i)}><small>{i + 1} · {s.kind}</small>{s.name}</button>)}
    </div>
    <div className="toolbar">
      <Button disabled={busy} onClick={() => enlarge(!enlarged)}>{enlarged ? 'Restore panels' : 'Enlarge editor'}</Button>
      {!fixed && <>
        <Button disabled={busy || !up} onClick={() => move(-1)}>Move earlier</Button>
        <Button disabled={busy || !down} onClick={() => move(1)}>Move later</Button>
        <Button disabled={busy} onClick={remove}>Remove stage</Button>
      </>}
    </div>
    {!fixed && (!up || !down) && <p>Moves must keep sources first, output last and inputs before their consumers.</p>}
    {source && <Fields source={source} update={b => update({ ...value, bindings: bindings.map(v => v === source ? b : v) })} />}
    {step && <>
      <div className="toolbar">
        <label>Result alias<input value={name || step.name} onChange={e => { propose(undefined); setName(e.target.value) }} /></label>
        <Button disabled={busy || !name || name === step.name || pinned} onClick={() => run(async () => {
          const next = await client.rename(scope, value, step.name, name, signal)
          propose({ base: value, next })
        })}>Review rename</Button>
      </div>
      {pending && <div className="proposal">
        <h3>Rename {step.name} to {name}</h3>
        {pending.stages.map((s, i) => s.statement !== stages[i]?.statement && <div key={i}>
          <strong>{s.name}</strong><pre>{stages[i]?.statement}</pre><pre>{s.statement}</pre>
        </div>)}
        <Button disabled={busy} onClick={() => { update(pending); choose(index) }}>Accept rename</Button>
        <Button disabled={busy} onClick={() => choose(index)}>Keep original</Button>
      </div>}
      {pinned && <p>Pinned view v{step.viewVersion} · {step.viewId}</p>}
      <fieldset disabled={pinned}>
        <legend>Declared inputs</legend>
        <div className="toolbar">{earlier.map((input, i) => <label className="inline" key={i}>
          <input type="checkbox" checked={step.inputs.includes(input)} onChange={e =>
            patch({ inputs: e.target.checked ? [...step.inputs, input] : step.inputs.filter(v => v !== input) })} />{input}
        </label>)}</div>
        {step.kind === 'VALIDATION' && <label className="inline">
          <input type="checkbox" checked={!!step.rejectInvalid} onChange={e => patch({ rejectInvalid: e.target.checked })} />
          Reject invalid rows and continue</label>}
        {step.kind === 'JOIN' && <p>Use two inputs. Set the join type and key pairs in the ON clause. Give duplicate fields unique aliases.</p>}
        {step.kind === 'OUTPUT' && <p>Choose the final columns and their order in SELECT. Destination · {value.output?.format ?? 'CSV'}.</p>}
        <SqlEditor value={step.statement} sources={step.inputs} bindings={bindings} change={statement => patch({ statement })} />
      </fieldset>
    </>}
    {step?.kind !== 'OUTPUT' && <div className="toolbar addStage">
      <label>Stage to insert<select value={kind} onChange={e => setKind(e.target.value as Stage['kind'])}>
        {['SQL', 'TRANSFORMATION', 'JOIN', 'VALIDATION'].map(k => <option key={k}>{k}</option>)}
      </select></label>
      <Button disabled={busy || stages.length >= 24 || (kind === 'JOIN' && !second)} onClick={add}>Add after selection</Button>
      {kind === 'JOIN' && !second && <span>Bind another reader to join two inputs.</span>}
    </div>}
  </fieldset>
}
