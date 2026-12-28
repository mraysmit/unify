import { useState } from 'react'
import { bundleFile, type Bundle, type Recipe } from '../api/configuration'
import { utf8 } from './BundleExchange'
import { Dialog } from './Controls'

function Flow({ recipe }: { recipe: Recipe }) {
  return <ol>
    {recipe.bindings.map(b => <li key={b.alias}><strong>{b.alias}</strong> · {b.source?.format ?? 'CSV'} · reader v{b.version}
      <p>{b.fields.map(field => field.name).join(', ')}</p></li>)}
    {recipe.stages.map(stage => <li key={stage.name}>
      {stage.inputs.join(' + ')} → <strong>{stage.name}</strong> · {stage.kind}
      {stage.viewId && ' · view v' + stage.viewVersion}
    </li>)}
    <li>Output · {recipe.output?.format ?? 'CSV'}</li>
  </ol>
}

const key = (pin: Bundle['root']) => pin.id + '/' + pin.version

export function ConfigurationVisualizer({ recipe, close }: { recipe?: Recipe, close: () => void }) {
  const [bundle, setBundle] = useState<Bundle>()
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  async function view(file: File) {
    setBusy(true)
    setError(false)
    setBundle(undefined)
    try {
      const next = bundleFile.parse(JSON.parse(await utf8(file, 2097152)))
      const keys = new Set(next.resources.map(r => key(r.pin)))
      if (keys.size !== next.resources.length || !keys.has(key(next.root)) ||
        next.resources.some(r => r.dependencies.some(p => !keys.has(key(p))))) throw Error('Invalid references')
      setBundle(next)
    } catch { setError(true) }
    finally { setBusy(false) }
  }
  const names = new Map(bundle?.resources.map(r => [key(r.pin), r.name + ' · v' + r.pin.version]))
  return <Dialog open wide title="Configuration visualizer" close={close}
    subtitle={recipe ? 'Current pipeline · ' + recipe.engine : 'Inspect a local file without uploading or importing it.'}>
    {recipe ? <Flow recipe={recipe} /> : <label>Bundle file<input type="file" accept=".json" disabled={busy} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (file) void view(file)
    }} /></label>}
    {error && <p role="alert" className="failure">Choose a valid Unify bundle up to 2 MiB with all its dependencies.</p>}
    {bundle?.resources.map(resource => <section key={key(resource.pin)}>
      <h3>{names.get(key(resource.pin))}</h3>
      <p>{resource.kind}{key(bundle.root) === key(resource.pin) && ' · Root'}</p>
      {!!resource.dependencies.length && <p>Uses {resource.dependencies.map(p => names.get(key(p))).join(', ')}</p>}
      {resource.recipe && <Flow recipe={resource.recipe} />}
    </section>)}
  </Dialog>
}
