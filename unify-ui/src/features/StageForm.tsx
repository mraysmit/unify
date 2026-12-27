import { Button } from 'antd'
import { useEffect, useRef, useState } from 'react'
import { useWorkspace } from '../state/workspace'
import { panelKey } from './Listing'
import { Tabs, type TabItem } from './Controls'
import type { Outline, Recipe, StageForm } from '../api/configuration'
import type { EditorTools } from './StageEditor'

type Dataset = Outline['datasets'][number]
type Field = NonNullable<StageForm['fields']>[number]
type Operation = NonNullable<Field['operations']>[number]
type Rule = NonNullable<StageForm['rules']>[number]
type Key = NonNullable<StageForm['keys']>[number]

const operations: Record<Operation['kind'], string> = {
  TRIM: 'Trim spaces', LOWER: 'Lower case', UPPER: 'Upper case', EMPTY_TO_NULL: 'Empty text to null',
  TO_DOUBLE: 'Whole number to decimal', DEFAULT: 'Replace null with',
}
const checks: Record<Rule['kind'], string> = {
  REQUIRED: 'Is present', NOT_EMPTY: 'Is not empty', MIN: 'At least', MAX: 'At most', MIN_LENGTH: 'Length at least',
  MAX_LENGTH: 'Length at most', ONE_OF: 'Is one of', EXPRESSION: 'Meets a condition',
}
const joins = { INNER: 'Matched records only', LEFT: 'All left records', RIGHT: 'All right records', FULL: 'All records from both' } as const

function suited(type: string | undefined): Rule['kind'][] {
  if (type === 'STRING') return ['REQUIRED', 'NOT_EMPTY', 'MIN_LENGTH', 'MAX_LENGTH', 'ONE_OF']
  return type === 'INT32' || type === 'DOUBLE' ? ['REQUIRED', 'MIN', 'MAX', 'ONE_OF'] : ['REQUIRED']
}

function replaced<T>(items: T[], index: number, value: T) { return items.map((item, i) => i === index ? value : item) }
function without<T>(items: T[], index: number) { return items.filter((_, i) => i !== index) }
function raised<T>(items: T[], index: number) {
  const next = [...items]
  next.splice(index - 1, 0, ...next.splice(index, 1))
  return next
}

function Fields({ value, datasets, change, suggest }: { value: Field[], datasets: Dataset[], change: (next: Field[]) => void, suggest?: () => void }) {
  const joined = datasets.length > 1
  const sources = datasets.flatMap(d => d.fields.map(f => ({ input: d.alias, column: f.name, label: joined ? d.alias + '.' + f.name : f.name })))
  const position = (field: Field) => sources.findIndex(s => s.column === field.column && (!joined || s.input === field.input))
  return <>
    {value.map((field, i) => {
      const patch = (next: Partial<Field>) => change(replaced(value, i, { ...field, ...next }))
      const rules = field.operations ?? []
      const title = 'field ' + (i + 1)
      return <div key={i} className="ruleRow" role="group" aria-label={'Result ' + title}>
        <div className="fieldRow">
          <label>Name of {title}<input value={field.name} maxLength={128} onChange={e => patch({ name: e.target.value })} /></label>
          <label>Source of {title}<select value={field.column == null ? 'expression' : position(field)} onChange={e => {
            const source = sources[Number(e.target.value)]
            patch(source ? { input: source.input, column: source.column, expression: null }
              : { input: null, column: null, operations: [], expression: '' })
          }}>
            {field.column != null && position(field) < 0 && <option value={-1}>{field.column} · unavailable</option>}
            {sources.map((s, n) => <option key={n} value={n}>{s.label}</option>)}
            <option value="expression">Expression</option>
          </select></label>
          <Button aria-label={'Move ' + title + ' up'} disabled={i === 0} onClick={() => change(raised(value, i))}>Up</Button>
          <Button aria-label={'Remove ' + title} disabled={value.length === 1} onClick={() => change(without(value, i))}>Remove</Button>
        </div>
        {field.column == null ? <label>Expression for {title}<input value={field.expression ?? ''} spellCheck={false}
          onChange={e => patch({ expression: e.target.value })} /></label> : <div className="row">
          {rules.map((rule, n) => <span key={n} className="chip">
            {n + 1}. {operations[rule.kind]}
            {rule.kind === 'DEFAULT' && <input aria-label={'Replacement ' + (n + 1) + ' for ' + title} value={rule.value ?? ''}
              onChange={e => patch({ operations: replaced(rules, n, { ...rule, value: e.target.value }) })} />}
            <Button size="small" aria-label={'Remove rule ' + (n + 1) + ' from ' + title}
              onClick={() => patch({ operations: without(rules, n) })}>Remove</Button>
          </span>)}
          <label>Add rule to {title}<select value="" onChange={e => {
            const kind = (Object.keys(operations) as Operation['kind'][]).find(k => k === e.target.value)
            if (kind) patch({ operations: [...rules, { kind, value: kind === 'DEFAULT' ? '' : null }] })
          }}>
            <option value="">Choose a rule</option>
            {Object.entries(operations).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
          </select></label>
        </div>}
      </div>
    })}
    <div className="row"><Button disabled={value.length >= 128} onClick={() => {
      const source = sources[0]
      let n = value.length + 1
      while (value.some(f => f.name === 'field' + n)) n++
      change([...value, source ? { name: 'field' + n, input: source.input, column: source.column, operations: [] }
        : { name: 'field' + n, expression: '', operations: [] }])
    }}>Add result field</Button>
    {suggest && <Button onClick={suggest}>Suggest all fields again</Button>}</div>
  </>
}

function Rules({ value, fields, change }: { value: Rule[], fields: Dataset['fields'], change: (next: Rule[]) => void }) {
  return <>
    {!value.length && <p className="hint">No rules yet. Every record passes.</p>}
    {value.map((rule, i) => {
      const patch = (next: Partial<Rule>) => change(replaced(value, i, { ...rule, ...next }))
      const title = 'rule ' + (i + 1)
      const available = suited(fields.find(f => f.name === rule.column)?.type)
      return <div key={i} className="fieldRow" role="group" aria-label={'Validation ' + title}>
        {rule.kind !== 'EXPRESSION' && <label>Field for {title}<select value={rule.column ?? ''} onChange={e => {
          const next = suited(fields.find(f => f.name === e.target.value)?.type)
          patch({ column: e.target.value, ...(!next.includes(rule.kind) && { kind: 'REQUIRED', values: [] }) })
        }}>
          {!fields.some(f => f.name === rule.column) && <option value={rule.column ?? ''}>{rule.column} · unavailable</option>}
          {fields.map(f => <option key={f.name}>{f.name}</option>)}
        </select></label>}
        <label>Check for {title}<select value={rule.kind} onChange={e => {
          const kind = (Object.keys(checks) as Rule['kind'][]).find(k => k === e.target.value)
          if (kind) patch({ kind, values: [], column: kind === 'EXPRESSION' ? null : rule.column ?? fields[0]?.name })
        }}>
          {[...available, ...(available.includes(rule.kind) || rule.kind === 'EXPRESSION' ? [] : [rule.kind]), 'EXPRESSION' as const]
            .map(k => <option key={k} value={k}>{checks[k]}</option>)}
        </select></label>
        {!['REQUIRED', 'NOT_EMPTY', 'ONE_OF'].includes(rule.kind) && <label>
          {rule.kind === 'EXPRESSION' ? 'Condition' : 'Value'} for {title}
          <input value={rule.values?.[0] ?? ''} spellCheck={false} onChange={e => patch({ values: [e.target.value] })} /></label>}
        {rule.kind === 'ONE_OF' && <label>Permitted values for {title}, one per line
          <textarea rows={3} value={(rule.values ?? []).join('\n')}
            onChange={e => patch({ values: e.target.value ? e.target.value.split('\n') : [] })} /></label>}
        <Button aria-label={'Move ' + title + ' up'} disabled={i === 0} onClick={() => change(raised(value, i))}>Up</Button>
        <Button aria-label={'Remove ' + title} onClick={() => change(without(value, i))}>Remove</Button>
      </div>
    })}
    <Button disabled={value.length >= 128} onClick={() => change([...value, { kind: 'REQUIRED', column: fields[0]?.name, values: [] }])}>Add rule</Button>
  </>
}

function Keys({ value, left, right, change }: { value: Key[], left?: Dataset, right?: Dataset, change: (next: Key[]) => void }) {
  return <>
    {value.map((key, i) => <div key={i} className="fieldRow" role="group" aria-label={'Key pair ' + (i + 1)}>
      {([['left', left], ['right', right]] as const).map(([side, dataset]) => <label key={side}>
        {dataset?.alias ?? side} key {i + 1}
        <select value={key[side]} onChange={e => change(replaced(value, i, { ...key, [side]: e.target.value }))}>
          {!dataset?.fields.some(f => f.name === key[side]) && <option value={key[side]}>{key[side]} · unavailable</option>}
          {dataset?.fields.map(f => <option key={f.name} value={f.name}>{f.name} · {f.type}</option>)}
        </select></label>)}
      <Button aria-label={'Remove key pair ' + (i + 1)} disabled={value.length === 1} onClick={() => change(without(value, i))}>Remove</Button>
    </div>)}
    <Button disabled={value.length >= 16} onClick={() => change([...value,
      { left: left?.fields[0]?.name ?? '', right: right?.fields[0]?.name ?? '' }])}>Add key pair</Button>
  </>
}

type Tab = 'settings' | 'fields' | 'sql' | 'inputs' | 'parameters'
type Parts = { editor: React.ReactNode, inputs: React.ReactNode, parameters: React.ReactNode, count: number }
type Props = {
  recipe: Recipe, index: number, tools: EditorTools
  /** Settings kept beside the statement, such as the expected relationship or the destination. */
  settings?: React.ReactNode
  actions?: React.ReactNode
  sql: (datasets: Dataset[], typing: () => void, result: Outline['result']) => Parts
}
type Loaded = { key: string, value?: Outline }
type Held = { key: string, form: StageForm, inputs: string[] }

/** Java reads the form from the saved statement and writes it back. Unwritten form edits are held for the next apply.
    Mount one editor per stage position. */
export function StageFormEditor({ recipe, index, tools, settings, actions, sql }: Props) {
  const { client, scope, signal, hold, epoch } = tools
  const step = recipe.stages[index]
  const [loaded, setLoaded] = useState<Loaded>()
  const [held, setHeld] = useState<Held>()
  const tabKey = panelKey(scope, 'stage/' + index + '/' + step?.kind)
  const picked = useWorkspace(state => state.panels[tabKey]?.stageTab)
  const pick = (stageTab: Tab) => useWorkspace.getState().panel(tabKey, { stageTab })
  const latest = useRef(recipe)
  useEffect(() => { latest.current = recipe })
  // Only what the form is read from. Other stage settings can change while form edits are held.
  const key = JSON.stringify([epoch, index, recipe.bindings.map(b => [b.alias, b.fields]), recipe.stages.slice(0, index),
    step && [step.kind, step.inputs, step.statement, step.parameters, step.expectedSchema]])
  const { org, ns } = scope
  useEffect(() => {
    const controller = new AbortController()
    hold(undefined)
    const timer = setTimeout(() => {
      client.outline({ org, ns }, latest.current, index, AbortSignal.any([signal, controller.signal])).then(value => {
        if (!controller.signal.aborted) setLoaded({ key, value })
      }).catch(() => { if (!controller.signal.aborted) setLoaded({ key }) })
    }, 120)
    return () => { clearTimeout(timer); controller.abort() }
  }, [client, org, ns, signal, index, key, hold])
  if (!step) return null
  // Keep showing the previous form of this stage until its new reading arrives.
  const draft = held && (held.key === key || loaded?.key !== key) ? held : undefined
  const form = draft?.form ?? loaded?.value?.form ?? undefined
  const datasets = loaded?.value?.datasets ?? []
  const inputs = draft?.inputs ?? step.inputs
  const own = datasets.filter(d => inputs.includes(d.alias))
  function edit(patch: Partial<StageForm>, from = inputs) {
    if (!form || !step) return
    const next = { ...form, ...patch }
    setHeld({ key, form: next, inputs: from })
    hold(async current => {
      const written = await client.compose(scope, { recipe: current, position: index, kind: step.kind, inputs: from, form: next }, signal)
      return { ...current, stages: replaced(current.stages, index,
        { ...step, ...current.stages[index], statement: written.statement, inputs: written.inputs }) }
    })
  }
  const left = datasets.find(d => d.alias === form?.left)
  const right = datasets.find(d => d.alias === form?.right)
  const usable = form && step.kind !== 'SQL' && !step.viewId
  function input(side: 'left' | 'right', alias: string) {
    const other = side === 'left' ? 'right' : 'left'
    const chosen = datasets.find(d => d.alias === alias)
    const rest = datasets.find(d => d.alias === form?.[other])
    const pair = { [side]: chosen, [other]: rest }
    const a = pair.left?.fields.find(f => pair.right?.fields.some(g => g.name === f.name && g.type === f.type))
    // The previous fields belong to the previous input. Java suggests names for the new pair.
    edit({ [side]: alias, fields: null, keys: [{ left: a?.name ?? pair.left?.fields[0]?.name ?? '', right: a?.name ?? pair.right?.fields[0]?.name ?? '' }] })
  }
  const { result, problem } = loaded?.value ?? {}
  const items = tabs(step.kind, step.parameters?.length ?? 0, !!step.viewId, loaded && !usable)
  const tab = items.find(i => i.key === picked && !i.disabled)?.key ??
    (loaded && !usable && step.kind !== 'OUTPUT' ? 'sql' : items[0]?.key ?? 'sql')
  function choose(next: Tab) {
    if (next === 'sql' && usable) void tools.run(async () => {
      await tools.compose()
      pick('sql')
    })
    else pick(next)
  }
  const parts = sql(own, () => pick('sql'), loaded?.key === key ? result : undefined)
  return <>
    <div className="editorBar"><Tabs label="Stage editor" items={items} value={tab} change={choose} />{actions}</div>
    <div className="editorBody" role="tabpanel" aria-label={items.find(i => i.key === tab)?.label}>
      {!loaded && <p className="hint" role="status">Reading stage…</p>}
      {loaded && !loaded.value && <p className="hint">Correct the earlier stages to see the available fields.</p>}
      {tab === 'settings' && <>
        {settings}
        {usable && <div className="fields">
          {step.kind === 'JOIN' && <>
            {(['left', 'right'] as const).map(side => <label key={side}>{side === 'left' ? 'Left' : 'Right'} input
              <select value={form[side] ?? ''} onChange={e => input(side, e.target.value)}>
                {datasets.filter(d => d.alias !== form[side === 'left' ? 'right' : 'left']).map(d => <option key={d.alias}>{d.alias}</option>)}
              </select></label>)}
            <label>Records to keep<select value={form.join ?? 'INNER'} onChange={e => {
              const join = (Object.keys(joins) as (keyof typeof joins)[]).find(k => k === e.target.value)
              if (join) edit({ join })
            }}>{Object.entries(joins).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select></label>
          </>}
          {step.kind !== 'JOIN' && <label>Stage input<select value={inputs[0]} onChange={e => edit({ fields: form.fields?.map(f =>
            f.column == null ? f : { ...f, input: e.target.value }) ?? null }, [e.target.value])}>
            {datasets.map(d => <option key={d.alias}>{d.alias}</option>)}
          </select></label>}
          {step.kind !== 'VALIDATION' && <>
            <label>Keep records where<input value={form.filter ?? ''} spellCheck={false} placeholder="All records"
              onChange={e => edit({ filter: e.target.value })} /></label>
            <label>Sort by<input value={form.order ?? ''} spellCheck={false} placeholder="Input order"
              onChange={e => edit({ order: e.target.value })} /></label>
          </>}
        </div>}
      </>}
      {tab === 'fields' && usable && <>
        {step.kind === 'JOIN' && <>
          <h3>Key pairs</h3>
          <Keys value={form.keys ?? []} left={left} right={right} change={keys => edit({ keys })} />
          <h3>Result fields</h3>
          {form.fields ? <Fields value={form.fields} datasets={[left, right].filter(d => !!d)} change={fields => edit({ fields })}
            suggest={() => edit({ fields: null })} />
            : <p>Every field from both inputs. Repeated names on the right start with right_. Apply to see and edit them.</p>}
        </>}
        {step.kind === 'VALIDATION' && <>
          <p>A record must pass every rule. Null passes the listed checks unless you add Is present. A condition must be true.</p>
          <Rules value={form.rules ?? []} fields={own[0]?.fields ?? []} change={rules => edit({ rules })} />
        </>}
        {(step.kind === 'TRANSFORMATION' || step.kind === 'OUTPUT') && <>
          <label className="inline"><input type="checkbox" checked={!form.fields} onChange={e => edit({ fields: e.target.checked ? null
            : (own[0]?.fields ?? []).map(f => ({ name: f.name, input: own[0]?.alias, column: f.name, operations: [] })) })} />
            Pass every field through</label>
          {form.fields && <Fields value={form.fields} datasets={own} change={fields => edit({ fields })} />}
        </>}
      </>}
      {tab === 'sql' && <>
        {loaded?.value && !form && step.kind !== 'SQL' && !step.viewId && <p className="hint">This statement can be edited as SQL only.</p>}
        {step.kind !== 'SQL' && parts.inputs}
        {parts.editor}
        {step.kind !== 'SQL' && <details open={!!parts.count}><summary>Typed parameters ({parts.count})</summary>{parts.parameters}</details>}
      </>}
      {tab === 'inputs' && parts.inputs}
      {tab === 'parameters' && parts.parameters}
      {problem && !draft && <p className="problem">{problem}</p>}
      {result && !draft && <details><summary>Expected result fields ({result.length})</summary>
        <ul className="plain">{result.map(f => <li key={f.name}>{f.name} · {f.type}{f.nullable ? ' · nullable' : ''}</li>)}</ul></details>}
    </div>
  </>
}

/** The same tabs, in the same order, for a stage kind in every product. */
function tabs(kind: Recipe['stages'][number]['kind'], parameters: number, pinned: boolean, textOnly = false): TabItem<Tab>[] {
  const statement: TabItem<Tab> = { key: 'sql', label: 'SQL' }
  if (kind === 'SQL') return [statement, { key: 'inputs', label: 'Inputs and result' }, { key: 'parameters', label: 'Parameters', count: parameters || undefined }]
  const [first, second] = kind === 'JOIN' ? ['Inputs and settings', 'Match keys and fields'] : kind === 'OUTPUT'
    ? ['Destination and format', 'Field mapping'] : ['Input and settings', 'Rules']
  return [{ key: 'settings', label: first, disabled: pinned }, { key: 'fields', label: second, disabled: pinned || textOnly }, statement]
}
