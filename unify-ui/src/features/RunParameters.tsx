import { Button } from 'antd'
import { useState } from 'react'
import type { Recipe, Run } from '../api/configuration'
import { Dialog } from './Controls'
import { ParameterInput } from './StageParameters'

export function declarations(recipe: Recipe | null | undefined) {
  if (!recipe) return []
  return [
    ...recipe.bindings.flatMap(b => (b.connection?.query?.parameters ?? []).map(p => ({ ...p, stage: b.alias }))),
    ...recipe.stages.flatMap(s => (s.parameters ?? []).map(p => ({ ...p, stage: s.name }))),
  ]
}

type Fields = ReturnType<typeof declarations>
type Props = {
  operation?: 'Preview' | 'Save'
  original?: Run | undefined
  retry?: boolean | undefined
  title: string, fields: Fields, cancel: () => void
  submit: (values: Omit<Fields[number], 'type'>[]) => void
}

export function RunParameters({ title, fields, cancel, submit, original, retry, operation }: Props) {
  const [values, setValues] = useState(() => fields.map(p => p.sensitive ? '' : p.value ?? null))
  const missing = fields.some((p, i) => p.sensitive && !values[i])
  function run() {
    submit(fields.flatMap(({ stage, name, value }, i) =>
      (value ?? null) === values[i] ? [] : [{ stage, name, value: values[i] }]))
  }
  return <Dialog open title={operation ? operation + ' parameters' : original ? 'Repeat run' : 'Run parameters'} subtitle={title} close={cancel} footer={<>
    <Button onClick={cancel}>Cancel</Button>
    <Button type="primary" disabled={missing} onClick={run}>{operation ?? (retry ? 'Retry submission' : original ? 'Submit repeat' : 'Run now')}</Button>
  </>}>
    {original && <>
      <dl className="pairs"><dt>Original run</dt><dd><code>{original.id}</code></dd>
        <dt>Destination</dt><dd>{original.outputFormat ?? 'CSV'} · {original.outputName ||
          (original.replaces ? 'Default output' : 'New output for this run')}</dd>
        <dt>Write mode</dt><dd>{original.replaces ? 'Replace existing output' : 'Create new output'}</dd></dl>
      {original.destination === 'UNKNOWN' && <p className="notice amber">Check the destination first. The previous write was not confirmed.</p>}
      {retry ? <p className="notice">The previous request was not confirmed. Retry with the same submission key and values.</p>
        : <p>This run reads current data with the original pipeline version. It starts with the saved defaults.</p>}
    </>}
    {!!fields.length && <p className="hint">Values apply to this operation only. Use connection settings for credentials.</p>}
    {operation && <p className="hint">Sensitive previews show only the schema and counts. These values are never saved.</p>}
    {fields.map((p, i) => {
      const name = p.stage + ' · ' + p.name
      if (p.sensitive) return <label key={i}>{name + ' (' + p.type + ')'}
        <input type="password" required maxLength={4096} autoComplete="new-password" value={values[i] ?? ''}
          onChange={e => { const text = e.target.value; setValues(current => current.map((v, j) => i === j ? text : v)) }} />
      </label>
      return <div className="fieldRow" key={i}>
        <ParameterInput label={name + ' (' + p.type + ')'} nullLabel={name + ' is null'} value={values[i]}
          change={next => setValues(current => current.map((v, j) => i === j ? next : v))} />
      </div>
    })}
  </Dialog>
}
