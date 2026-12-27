import { Button } from 'antd'
import {
  ArrowDownOutlined, ArrowUpOutlined, CodeOutlined, DeleteOutlined, FileTextOutlined, FullscreenExitOutlined, FullscreenOutlined,
  MergeCellsOutlined, PlusOutlined, SafetyCertificateOutlined, SlidersOutlined, UploadOutlined,
} from './icons'
import { Fragment, useEffect, useRef, useState } from 'react'
import { types, type Outline, type Page, type Recipe, type Selection } from '../api/configuration'
import { ConnectionPicker, withConnection, type ConnectionTarget } from './Connections'
import { useWorkspace } from '../state/workspace'
import { panelKey } from './Listing'
import { Dialog, Tabs } from './Controls'
import { HelpTip } from './HelpTip'
import { CsvEncoding, stageNames } from './Processing'
import { adopt, ReaderVersion } from './Readers'
import { StageFormEditor } from './StageForm'
import { ParameterInput, StageParameters } from './StageParameters'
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
  /** Writes held form edits, applies the draft and returns the applied definition. A failure keeps every edit. */
  settle: () => Promise<Recipe>
  compose: () => Promise<unknown>
  hold: (work: ((current: Recipe) => Promise<Recipe>) | undefined) => void
  held: () => boolean
  changed: boolean
  epoch: number
  refresh: number
  connections: Page['entries']
  connect: (target: ConnectionTarget, format: string | undefined, existing?: Page['entries'][number]) => void
}

function Fields({ source, update }: { source: Binding, update: (value: Binding) => void }) {
  function patch(index: number, value: Partial<Field>) {
    update({ ...source, fields: source.fields.map((f, i) => i === index ? { ...f, ...value } : f) })
  }
  return <>
    {source.fields.map((field, index) => <div key={index} className="fieldRow">
      <label>Field {index + 1}<input value={field.name} onChange={e => patch(index, { name: e.target.value })} /></label>
      <label>Type<select value={field.type} onChange={e => patch(index, { type: e.target.value as Field['type'] })}>
        {types.map(t => <option key={t}>{t}</option>)}
      </select></label>
      <label className="inline"><input type="checkbox" checked={field.nullable}
        onChange={e => patch(index, { nullable: e.target.checked })} />Null allowed</label>
      <Button disabled={source.fields.length === 1} onClick={() =>
        update({ ...source, fields: source.fields.filter((_, i) => i !== index) })}>Remove field</Button>
    </div>)}
    <Button disabled={source.fields.length >= 128} onClick={() => update({ ...source, fields: [...source.fields,
      { name: 'field' + (source.fields.length + 1), type: 'STRING', nullable: true }] })}>Add field</Button>
  </>
}

function SqlEditor({ value, change, datasets }: {
  value: string, change: (text: string) => void, datasets: Outline['datasets']
}) {
  const editor = useRef<HTMLTextAreaElement>(null)
  const overlay = useRef<HTMLPreElement>(null)
  const gutter = useRef<HTMLPreElement>(null)
  const tokens = value.split(/('[^']*'|"[^"]*"|\b(?:select|from|as|where|order|group|by|and|or|case|when|then|else|end|join|left|right|inner|outer|on|is|null|not|desc|asc|having|limit|with|union|all)\b|\?)/ig)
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
        <span key={i} className={t === '?' ? 'parameter' : /^['"]/.test(t) ? 'literal' : 'keyword'}>{t}</span> : t)}{'\n'}</pre>
      <textarea aria-label="Stage SQL" spellCheck={false} wrap="off" ref={editor} value={value}
        onChange={e => change(e.target.value)} onScroll={e => {
          if (overlay.current) { overlay.current.scrollTop = e.currentTarget.scrollTop; overlay.current.scrollLeft = e.currentTarget.scrollLeft }
          if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop
        }} />
    </div>
    <div className="editorStatus"><span><CodeOutlined /> Portable SQL</span><span>Ctrl + Enter to preview · Tab to leave · {value.split('\n').length} {value.includes('\n') ? 'lines' : 'line'}</span></div>
    <details><summary>Insert query or field</summary>
      {datasets.map(({ alias, fields }) => <div className="row" key={alias}>
        <Button onClick={() => insert('SELECT * FROM "' + alias + '"')}>{alias} · query</Button>
        {fields.map((f, i) =>
          <Button key={i} onClick={() => insert('"' + alias + '"."' + f.name.replaceAll('"', '""') + '"')}>{f.name}</Button>)}
      </div>)}
    </details>
  </>
}

const relationships = [['ONE_TO_ONE', 'Each key once on both sides'], ['ONE_TO_MANY', 'Each key once on the left'],
  ['MANY_TO_ONE', 'Each key once on the right']] as const

const stageKinds: Record<Stage['kind'], { label: string, text: string, icon: React.ReactNode }> = {
  SQL: { label: stageNames.SQL, text: 'Write a statement over the results so far.', icon: <CodeOutlined /> },
  TRANSFORMATION: { label: stageNames.TRANSFORMATION, text: 'Choose, rename and clean fields.', icon: <SlidersOutlined /> },
  JOIN: { label: stageNames.JOIN, text: 'Match two inputs on their keys.', icon: <MergeCellsOutlined /> },
  VALIDATION: { label: stageNames.VALIDATION, text: 'Keep the records that pass your rules.', icon: <SafetyCertificateOutlined /> },
  OUTPUT: { label: stageNames.OUTPUT, text: 'Write the final result.', icon: <UploadOutlined /> },
}
const insertable = ['SQL', 'TRANSFORMATION', 'JOIN', 'VALIDATION'] as const

type Props = {
  value: Recipe, update: (recipe: Recipe) => void, tools: EditorTools, busy: boolean
  /** Around the editor: what was previewed, what is not applied yet, and the last result. */
  strip?: React.ReactNode, footer?: React.ReactNode, results?: React.ReactNode
  limits?: { limit: number, resultLimit: number } | undefined
  configure?: () => void, format?: React.ReactNode
}

export function StageEditor({ value, update, tools, busy, strip, footer, results, configure, format, limits }: Props) {
  const { bindings, stages } = value
  const { client, scope, signal, run, settle, select, selected, enlarge, enlarged } = tools
  const [proposal, propose] = useState<{ base: Recipe, next: Recipe }>()
  const [name, setName] = useState('')
  const [adding, setAdding] = useState(false)
  const [settingsOpen, openSettings] = useState(false)
  const sourceKey = panelKey(scope, 'source/' + selected)
  const sourceTab = useWorkspace(state => state.panels[sourceKey]?.sourceTab) ?? 'input'
  const setSourceTab = (next: 'input' | 'fields') => useWorkspace.getState().panel(sourceKey, { sourceTab: next })
  const flow = useRef<HTMLDivElement>(null)
  const index = selected >= stages.length || selected < -bindings.length ? -1 : selected
  const step = stages[index]
  // A long pipeline scrolls sideways. Keep the selected stage in view.
  useEffect(() => {
    const strip = flow.current
    const item = strip?.querySelector<HTMLElement>('[aria-pressed=true]')
    if (!strip || !item) return
    const left = item.offsetLeft - strip.offsetLeft
    if (left < strip.scrollLeft || left + item.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = left - 24
  }, [index, stages.length])
  const source = bindings[-index - 1]
  const aliases = [...bindings.map(b => b.alias), ...stages.map(s => s.name)]
  const earlier = aliases.slice(0, bindings.length + Math.max(0, index))
  const fixed = !step || step.kind === 'OUTPUT'
  // The output stays last, so a stage added there goes in front of it.
  const anchor = source?.alias ?? (step?.kind === 'OUTPUT' ? step.inputs[0] : step?.name)
  const position = step?.kind === 'OUTPUT' ? index : Math.max(0, index + 1)
  const second = aliases.slice(0, bindings.length + position).find(a => a !== anchor)
  const pinned = !!step?.viewId
  const full = stages.length >= 24
  function go(i: number) {
    if (tools.changed) void run(async () => { await settle(); choose(i) })
    else choose(i)
  }
  function choose(i: number) {
    propose(undefined)
    setName('')
    select(i)
  }
  function patch(fields: Partial<Stage>) {
    update({ ...value, stages: stages.map((s, i) => index === i ? { ...s, ...fields } : s) })
  }
  async function redirect(base: Recipe, s: Stage, from: string, to: string) {
    if (!s.inputs.includes(from)) return s
    const { after } = await client.rewire(scope, base, s.name, from, to, signal)
    return { ...s, statement: after, inputs: s.inputs.map(input => input === from ? to : input) }
  }
  function add(kind: Stage['kind']) {
    setAdding(false)
    if (!anchor || (kind === 'JOIN' && !second)) return
    void run(async () => {
      const base = await settle()
      let number = 1
      while (aliases.includes('Step' + number)) number++
      const result = 'Step' + number
      const inputs = kind === 'JOIN' && second ? [anchor, second] : [anchor]
      const { statement } = await client.compose(scope, { recipe: base, position, kind, inputs }, signal)
      const next = [...base.stages]
      const successor = next[position]
      if (successor) next[position] = await redirect(base, successor, anchor, result)
      next.splice(position, 0, { kind, rejectInvalid: false, name: result, inputs, statement })
      update({ ...base, stages: next })
      choose(position)
    })
  }
  function move(offset: number) {
    void run(async () => {
      const base = await settle()
      const next = [...base.stages]
      next.splice(index + offset, 0, ...next.splice(index, 1))
      update({ ...base, stages: next })
      choose(index + offset)
    })
  }
  function remove() {
    const input = step?.inputs[0]
    if (!step || !input || !window.confirm('Remove ' + step.name + ' and reconnect its consumers to ' + input + '?')) return
    void run(async () => {
      const base = await settle()
      const next: Stage[] = []
      for (const [i, s] of base.stages.entries()) if (i !== index) next.push(await redirect(base, s, step.name, input))
      const proposed = { ...base, stages: next }
      await client.check(scope, proposed, signal)
      update(proposed)
      choose(index - 1)
    })
  }
  const prior = stages[index - 1]
  const later = stages[index + 1]
  const up = !fixed && prior && !step.inputs.includes(prior.name)
  const down = !fixed && later && later.kind !== 'OUTPUT' && !later.inputs.includes(step.name)
  function connection(target: ConnectionTarget) {
    const output = target === 'output'
    const binding = output ? undefined : bindings[target.binding]
    const format = output ? value.output?.format : binding?.source?.format
    return <ConnectionPicker name={output ? 'output' : binding?.alias ?? ''} format={format} usage={output ? 'WRITE' : 'READ'}
      value={output ? value.outputConnection : binding?.connection} entries={tools.connections} busy={busy}
      change={pin => update(withConnection(value, target, pin))} create={() => tools.connect(target, format)}
      edit={entry => tools.connect(target, format, entry)} />
  }
  const pending = proposal && JSON.stringify(proposal.base) === JSON.stringify(value) ? proposal.next : undefined
  const result = source?.alias ?? step?.name ?? ''
  const consumers = stages.filter(s => s.inputs.includes(result)).map(s => s.name)
  const label = step ? stageKinds[step.kind].label : 'Source'
  const actions = <div className="editorTools">
    <Button type="text" size="small" className="settingsButton" icon={<SlidersOutlined />} aria-expanded={settingsOpen}
      onClick={() => openSettings(!settingsOpen)}>Stage settings</Button>
    <button type="button" className="iconButton" aria-label={enlarged ? 'Restore layout' : 'Expand editor'} aria-pressed={enlarged}
      title={enlarged ? 'Restore layout' : 'Expand editor'} onClick={() => enlarge(!enlarged)}>
      {enlarged ? <FullscreenExitOutlined /> : <FullscreenOutlined />}</button>
  </div>
  return <>
    <section className="card stages" aria-labelledby="stages-title">
      <div className="stagesHead"><h2 id="stages-title">Pipeline stages</h2>
        {configure && <Button icon={<SlidersOutlined />} disabled={busy} onClick={configure}>Configure pipeline</Button>}
        <Button icon={<PlusOutlined />} disabled={busy || full} onClick={() => setAdding(true)}>Add stage</Button><HelpTip about="stage" /></div>
      <fieldset disabled={busy}>
        <div className="flow" ref={flow} aria-label="Stage order" role="group">
          {bindings.map((b, i) => <Fragment key={'b' + i}>{i > 0 && <span className="stageGap" aria-hidden="true" />}
            <button type="button" aria-pressed={index === -i - 1} onClick={() => go(-i - 1)}>
              <small><FileTextOutlined /> Source · v{b.version}</small><strong>{b.displayName || b.alias}</strong></button></Fragment>)}
          {stages.map((s, i) => <Fragment key={i}><span className="stageLink" aria-hidden="true" />
            <button type="button" aria-pressed={index === i} onClick={() => go(i)}>
              <small>{stageKinds[s.kind].icon} {stageKinds[s.kind].label}</small><strong>{s.displayName || s.name}</strong></button></Fragment>)}
        </div>
        <div className="stageSummary">
          <select aria-label="Go to stage" value={index} onChange={e => go(Number(e.target.value))}>
            {bindings.map((b, i) => <option key={'b' + i} value={-i - 1}>{i + 1}. {b.displayName || b.alias}</option>)}
            {stages.map((s, i) => <option key={i} value={i}>{bindings.length + i + 1}. {s.displayName || s.name}</option>)}
          </select>
          <span>Reads <b>{step ? step.inputs.join(' + ') || 'nothing yet' : 'its reader'}</b> → {result}</span>
          <details><summary>Dependencies</summary>Used by {consumers.join(', ') || (step?.kind === 'OUTPUT' ? 'the destination' : 'no later stage')}</details>
        </div>
      </fieldset>
    </section>
    <div className="editorLayout">
      <div className="stageWork">
        <section className="card editor" aria-label="Stage editor">
          {strip}
          <fieldset className="stageEditor" disabled={busy}>
            {pending && <div className="proposal">
              <h3>Rename {step?.name} to {name}</h3>
              {pending.stages.map((s, i) => s.statement !== stages[i]?.statement && <div key={i}>
                <strong>{s.name}</strong><pre>{stages[i]?.statement}</pre><pre>{s.statement}</pre>
              </div>)}
              <div className="row"><Button type="primary" disabled={busy} onClick={() => { update(pending); choose(index) }}>Accept rename</Button>
                <Button disabled={busy} onClick={() => choose(index)}>Keep original</Button></div>
            </div>}
            {source && <>
              <div className="editorBar"><Tabs label="Stage editor" value={sourceTab} change={setSourceTab}
                items={[{ key: 'input', label: 'Input' }, { key: 'fields', label: 'Fields', count: source.fields.length }]} />{actions}</div>
              <div className="editorBody" role="tabpanel" aria-label={sourceTab === 'input' ? 'Input' : 'Fields'}>
                {sourceTab === 'input' ? <>
                  {connection({ binding: -index - 1 })}
                  {(source.source?.format ?? 'CSV') === 'CSV' && <CsvEncoding name={source.alias} busy={busy}
                    value={source.source?.encoding} change={encoding => update({ ...value, bindings: bindings.map(b =>
                      b === source ? { ...b, source: { ...b.source, format: 'CSV', encoding } } : b) })} />}
                  <ReaderVersion client={client} scope={scope} signal={signal} run={run} busy={busy} refresh={tools.refresh}
                    key={source.providerId} id={source.providerId} version={source.version}
                    use={(version, format) => update(adopt(value, -index - 1, version, format))} />
                  <p>Input: <strong>{source.source?.format ?? 'CSV'} reader · v{source.version}</strong> → Result: <strong>{source.alias}</strong></p>
                  <p className="hint">Reader <code>{source.providerId}</code></p>
                </> : <Fields source={source} update={b => update({ ...value, bindings: bindings.map(v => v === source ? b : v) })} />}
              </div>
            </>}
            {step && <fieldset disabled={pinned}>
              <StageFormEditor key={index} recipe={value} index={index} tools={tools} actions={actions}
                settings={step.kind === 'JOIN' ? <label>Expected relationship<select value={step.relationship ?? ''} onChange={e =>
                  patch({ relationship: relationships.find(r => r[0] === e.target.value)?.[0] })}>
                  <option value="">Any number of matches</option>
                  {relationships.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select></label> : step.kind === 'VALIDATION' ? <label className="inline">
                  <input type="checkbox" checked={!!step.rejectInvalid} onChange={e => patch({ rejectInvalid: e.target.checked })} />
                  Reject invalid rows and continue</label> : step.kind === 'OUTPUT' ? <>{format}{connection('output')}</> : undefined}
                sql={(datasets, typing, fields) => ({
                  count: step.parameters?.length ?? 0,
                  inputs: <div className="row" role="group" aria-label="Declared inputs"><span className="hint">Declared inputs</span>{earlier.map((input, i) =>
                    <label className="inline" key={i}><input type="checkbox" checked={step.inputs.includes(input)} onChange={e =>
                      patch({ inputs: e.target.checked ? [...step.inputs, input] : step.inputs.filter(v => v !== input) })} />{input}</label>)}</div>,
                  editor: <SqlEditor value={step.statement} datasets={datasets} change={statement => { typing(); patch({ statement }) }} />,
                  parameters: <>
                    <StageParameters declarationsOnly value={step.parameters ?? []} change={parameters => patch({ parameters })} />
                    {step.kind === 'SQL' && <>
                      <h3>Expected schema</h3>
                      {step.expectedSchema?.length ? <>
                        <ol>{step.expectedSchema.map((f, i) => <li key={i}>{f.name} · {f.type} · {f.nullable ? 'nullable' : 'required'}</li>)}</ol>
                        <Button onClick={() => patch({ expectedSchema: undefined })}>Clear expected schema</Button>
                      </> : <>
                        <p className="hint">Check the column order, names, types and nullability whenever the query changes.</p>
                        <Button disabled={!fields?.length} onClick={() => patch({ expectedSchema: fields })}>Use result as expected schema</Button>
                      </>}
                    </>}
                  </>,
                })} />
            </fieldset>}
          </fieldset>
          {footer}
        </section>
        {results}
      </div>
      <aside className={'card inspector' + (settingsOpen ? ' open' : '')} aria-labelledby="settings-title">
        <div className="cardHead"><div className="titled"><h2 id="settings-title">Stage settings</h2><HelpTip about="inspector" /></div>
          {(source || pinned) && <span className="badge" title="Stage version">v{source?.version ?? step?.viewVersion}</span>}</div>
        <fieldset disabled={busy} className="inspectorBody">
          <div className="row"><span className="badge">{label}</span>
            <small>Stage {step ? bindings.length + index + 1 : -index} of {bindings.length + stages.length}</small></div>
          <h3>This stage</h3>
          <label>Stage name<input maxLength={100} placeholder={result} value={source?.displayName ?? step?.displayName ?? ''}
            onChange={e => {
              const displayName = e.target.value || undefined
              if (source) update({ ...value, bindings: bindings.map(b => b === source ? { ...b, displayName } : b) })
              else patch({ displayName })
            }} /></label>
          <label>Result alias<input disabled={!step || pinned} value={step ? name || step.name : result}
            onChange={e => { propose(undefined); setName(e.target.value) }} /></label>
          <p className="hint">{step?.kind === 'OUTPUT' ? 'Output writes the final result, so no later stage reads it by alias.'
            : <>Later stages read this result as <code>{result}</code>. Used by {consumers.join(', ') || 'no later stage'}.</>}</p>
          {step && <Button disabled={busy || !name || name === step.name || pinned} onClick={() => run(async () => {
            const base = await settle()
            propose({ base, next: await client.rename(scope, base, step.name, name, signal) })
          })}>Review rename</Button>}
          {!!step?.parameters?.length && <fieldset disabled={pinned}>
            <h3>Parameter values</h3>
            {step.parameters.map((p, i) => <div key={i}>
              <strong>{p.name} · {p.type}</strong>
              {p.sensitive ? <p className="hint">Sensitive · Enter a value for each preview, save or run.</p>
                : <ParameterInput label={'Value of parameter ' + (i + 1)} nullLabel={'Parameter ' + (i + 1) + ' is null'}
                  value={p.value} change={value => patch({ parameters: step.parameters?.map((a, j) => i === j ? { ...a, value } : a) })} />}
            </div>)}
          </fieldset>}
          {pinned && <p className="hint">Pinned view <code>{step.viewId}</code></p>}
          {!fixed && <>
            <h3 className="groupLabel">Position in pipeline</h3>
            <div className="row stretch"><Button icon={<ArrowUpOutlined />} disabled={busy || !up} onClick={() => move(-1)}>Move earlier</Button>
              <Button icon={<ArrowDownOutlined />} disabled={busy || !down} onClick={() => move(1)}>Move later</Button></div>
            {(!up || !down) && <p className="hint">Sources stay first, the output last, and inputs before the stages that read them.</p>}
            <Button type="text" icon={<DeleteOutlined />} disabled={busy} onClick={remove}>Remove stage</Button>
          </>}
        </fieldset>
        <div className="inspectorNote"><div className="titled"><h3>Pipeline preview settings</h3><HelpTip about="limits" /></div>
          <p className="hint">Applies to every stage</p>
          <dl className="pairs"><dt>Source limit</dt><dd>{limits ? limits.limit + ' per input' : 'Check settings'}</dd>
            <dt>Result limit</dt><dd>{limits?.resultLimit ?? 'Check settings'}</dd>
            <dt>Invalid records</dt><dd>Fail operation{stages.some(s => s.rejectInvalid) &&
              ' except where rejected by ' + stages.filter(s => s.rejectInvalid).map(s => s.name).join(', ')}</dd></dl></div>
      </aside>
    </div>
    <Dialog title="Add stage" subtitle={anchor && 'Reads ' + anchor + (step?.kind === 'OUTPUT' ? ' and feeds the output.' : ' and goes after it.')}
      open={adding} close={() => setAdding(false)} footer={<Button onClick={() => setAdding(false)}>Cancel</Button>}>
      <div className="stageTypes">{insertable.map(kind => <button key={kind} type="button" disabled={kind === 'JOIN' && !second} onClick={() => add(kind)}>
        {stageKinds[kind].icon}<span><strong>{stageKinds[kind].label}</strong><small>{kind === 'JOIN' && !second
          ? 'Bind another reader to join two inputs.' : stageKinds[kind].text}</small></span></button>)}</div>
    </Dialog>
  </>
}
