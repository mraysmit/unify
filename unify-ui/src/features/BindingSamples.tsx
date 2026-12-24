import { Button } from 'antd'
import type { Recipe } from '../api/configuration'
import { exampleSample } from './sampleData'

type Props = {
  recipe: Recipe, text: string, disabled: boolean, change: (next: string) => void
  reload: (alias: string, input: File | string, merge: (value: string) => string) => void
}

export function BindingSamples({ recipe, text, disabled, change, reload }: Props) {
  let current: Record<string, unknown> = {}
  if (text.trim()) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error()
      current = parsed as Record<string, unknown>
    } catch {
      return <p className="failure" role="alert">Correct or clear the combined sample JSON to edit one input at a time.</p>
    }
  }
  function sample(alias: string) {
    const value = current[alias]
    return typeof value === 'string' ? value : ''
  }
  const entries = recipe.bindings.map(({ alias }) => [alias, sample(alias)])
  return <details open><summary>Samples by binding</summary>
    {recipe.bindings.map(b => {
      const merge = (value: string) => JSON.stringify({ ...Object.fromEntries(entries), [b.alias]: value }, null, 2)
      return <div key={b.alias}>
        <label>{b.alias} · v{b.version} · {b.source?.format ?? 'CSV'}
          <textarea rows={4} disabled={disabled} value={sample(b.alias)} onChange={e => change(merge(e.target.value))} />
        </label>
        <div className="row end">
          <label>Load records for {b.alias}<input type="file" disabled={disabled} onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) reload(b.alias, file, merge)
          }} /></label>
          <Button disabled={disabled} onClick={() => reload(b.alias, exampleSample(b), merge)}>Use example for {b.alias}</Button>
        </div>
      </div>
    })}
  </details>
}
