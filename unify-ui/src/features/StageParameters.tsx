import { Button } from 'antd'
import { types, type Recipe } from '../api/configuration'

type Parameter = NonNullable<Recipe['stages'][number]['parameters']>[number]

export function ParameterInput({ label, nullLabel, value, change }: {
  label: string, nullLabel: string, value: string | null | undefined, change: (value: string | null) => void
}) {
  return <>
    <label>{label}<input disabled={value == null} value={value ?? ''} maxLength={4096}
      onChange={e => change(e.target.value)} /></label>
    <label className="inline">Null<input type="checkbox" aria-label={nullLabel} checked={value == null}
      onChange={e => change(e.target.checked ? null : '')} /></label>
  </>
}

export function StageParameters({ value, change, declarationsOnly }: {
  value: Parameter[], change: (next: Parameter[]) => void, declarationsOnly?: boolean
}) {
  const patch = (index: number, next: Partial<Parameter>) => change(value.map((p, i) => i === index ? { ...p, ...next } : p))
  return <>
    <p className="hint">Each ? in the SQL takes the next parameter in this list.{declarationsOnly && ' Set values in Stage settings.'} Mark a parameter sensitive to enter its value for each operation. Use connection settings for credentials.</p>
    {value.map((p, i) => <div key={i} className="fieldRow" role="group" aria-label={'Parameter ' + (i + 1)}>
      <label>Name of parameter {i + 1}<input value={p.name} maxLength={100} onChange={e => patch(i, { name: e.target.value })} /></label>
      <label>Type of parameter {i + 1}<select value={p.type} onChange={e => {
        const type = types.find(t => t === e.target.value)
        if (type) patch(i, { type })
      }}>{types.map(t => <option key={t}>{t}</option>)}</select></label>
      <label className="inline">Sensitive<input type="checkbox" checked={!!p.sensitive} aria-label={'Sensitive parameter ' + (i + 1)}
        onChange={e => patch(i, { sensitive: e.target.checked, value: e.target.checked ? null : '' })} /></label>
      {!declarationsOnly && !p.sensitive && <ParameterInput label={'Value of parameter ' + (i + 1)} nullLabel={'Parameter ' + (i + 1) + ' is null'}
        value={p.value} change={value => patch(i, { value })} />}
      <Button aria-label={'Remove parameter ' + (i + 1)} onClick={() => change(value.filter((_, n) => n !== i))}>Remove</Button>
    </div>)}
    <Button disabled={value.length >= 32} onClick={() => change([...value, { name: 'parameter' + (value.length + 1), type: 'STRING', value: '' }])}>
      Add parameter</Button>
  </>
}
