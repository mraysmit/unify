import { Button } from 'antd'
import { types, type Recipe } from '../api/configuration'

type Parameter = NonNullable<Recipe['stages'][number]['parameters']>[number]

export function StageParameters({ value, change }: { value: Parameter[], change: (next: Parameter[]) => void }) {
  const patch = (index: number, next: Partial<Parameter>) => change(value.map((p, i) => i === index ? { ...p, ...next } : p))
  return <>
    <p className="hint">Each ? in the SQL takes the next parameter in this list. Values are saved with the pipeline, so leave out passwords and tokens.</p>
    {value.map((p, i) => <div key={i} className="fieldRow" role="group" aria-label={'Parameter ' + (i + 1)}>
      <label>Name of parameter {i + 1}<input value={p.name} maxLength={100} onChange={e => patch(i, { name: e.target.value })} /></label>
      <label>Type of parameter {i + 1}<select value={p.type} onChange={e => {
        const type = types.find(t => t === e.target.value)
        if (type) patch(i, { type })
      }}>{types.map(t => <option key={t}>{t}</option>)}</select></label>
      <label>Value of parameter {i + 1}<input disabled={p.value == null} value={p.value ?? ''} maxLength={4096}
        onChange={e => patch(i, { value: e.target.value })} /></label>
      <label>Null<input type="checkbox" aria-label={'Parameter ' + (i + 1) + ' is null'} checked={p.value == null}
        onChange={e => patch(i, { value: e.target.checked ? null : '' })} /></label>
      <Button aria-label={'Remove parameter ' + (i + 1)} onClick={() => change(value.filter((_, n) => n !== i))}>Remove</Button>
    </div>)}
    <Button disabled={value.length >= 32} onClick={() => change([...value, { name: 'parameter' + (value.length + 1), type: 'STRING', value: '' }])}>
      Add parameter</Button>
  </>
}
