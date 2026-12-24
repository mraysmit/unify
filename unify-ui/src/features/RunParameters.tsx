import { Button } from 'antd'
import { useState } from 'react'
import type { Recipe } from '../api/configuration'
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
  title: string, fields: Fields, cancel: () => void
  submit: (values: Omit<Fields[number], 'type'>[]) => void
}

export function RunParameters({ title, fields, cancel, submit }: Props) {
  const [values, setValues] = useState(() => fields.map(p => p.value ?? null))
  function run() {
    submit(fields.flatMap(({ stage, name, value }, i) =>
      (value ?? null) === values[i] ? [] : [{ stage, name, value: values[i] }]))
  }
  return <Dialog open title="Run parameters" subtitle={title} close={cancel} footer={<>
    <Button onClick={cancel}>Cancel</Button>
    <Button type="primary" onClick={run}>Run now</Button>
  </>}>
    <p className="hint">Changes apply to this run only. Leave out passwords and tokens.</p>
    {fields.map((p, i) => {
      const name = p.stage + ' · ' + p.name
      return <div className="fieldRow" key={i}>
        <ParameterInput label={name + ' (' + p.type + ')'} nullLabel={name + ' is null'} value={values[i]}
          change={next => setValues(current => current.map((v, j) => i === j ? next : v))} />
      </div>
    })}
  </Dialog>
}
