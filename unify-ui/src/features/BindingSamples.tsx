import type { Recipe } from '../api/configuration'

type Props = { recipe: Recipe, text: string, disabled: boolean, change: (next: string) => void }

export function BindingSamples({ recipe, text, disabled, change }: Props) {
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
    {recipe.bindings.map(b => <label key={b.alias}>{b.alias} · v{b.version} · {b.source?.format ?? 'CSV'}
      <textarea rows={4} disabled={disabled} value={sample(b.alias)}
        onChange={e => change(JSON.stringify({ ...Object.fromEntries(entries), [b.alias]: e.target.value }, null, 2))} />
    </label>)}
  </details>
}
