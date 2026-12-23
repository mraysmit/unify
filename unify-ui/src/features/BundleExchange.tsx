import { Button } from 'antd'
import { useState } from 'react'
import { bundleFile, type Bundle, type Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'

export async function utf8(file: File, limit: number) {
  if (!file.size || file.size > limit) throw Error('File size')
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
}

interface Props {
  client: Workbench['client']
  scope: Selection
  signal: AbortSignal
  busy: boolean
  run: (action: () => Promise<void>) => Promise<void>
  imported: (count: number) => void
  close: () => void
}

export function BundleExchange({ client, scope, signal, busy, run, imported, close }: Props) {
  const [bundle, setBundle] = useState<Bundle>()
  const [names, setNames] = useState<Record<string, string>>({})
  const [conflicts, setConflicts] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [invalid, setInvalid] = useState(false)
  async function inspect(value: Bundle, overrides: Record<string, string>) {
    setReady(false)
    const result = await client.exchange(scope, 'inspect', value, overrides, signal)
    setConflicts(result.conflicts)
    setReady(result.conflicts.length === 0)
  }
  return <section className="card" aria-labelledby="bundle-title">
    <div className="cardHead"><h2 id="bundle-title">Import bundle</h2><Button size="small" onClick={close}>Close import</Button></div>
    <div className="cardBody">
    <p>Inspect a UTF-8 JSON file up to 2 MiB. Import creates new definitions in this namespace.</p>
    <label>Bundle file<input type="file" accept=".json" disabled={busy} onChange={e => {
      const file = e.target.files?.[0]
      e.target.value = ''
      if (!file) return
      void run(async () => {
        setBundle(undefined)
        setNames({})
        setConflicts([])
        setInvalid(false)
        let value: Bundle
        try { value = bundleFile.parse(JSON.parse(await utf8(file, 2097152))) }
        catch { setInvalid(true); return }
        setBundle(value)
        await inspect(value, {})
      })
    }} /></label>
    {invalid && <p className="failure" role="alert">Check the bundle size, encoding and format version.</p>}
    {bundle && <>
      <ul className="plain">{bundle.resources.map(r => <li key={r.pin.id + '/' + r.pin.version}>
        {r.kind} · {names[r.pin.id] ?? r.name} · v{r.pin.version}
      </li>)}</ul>
      {conflicts.map(id => <label key={id}>New name for {bundle.resources.find(r => r.pin.id === id)?.name}
        <input disabled={busy} maxLength={100} value={names[id] ?? ''} onChange={e => {
          setReady(false)
          setNames({ ...names, [id]: e.target.value })
        }} />
      </label>)}
      {ready ? <Button disabled={busy} onClick={() => run(async () => {
        setReady(false)
        const report = await client.exchange(scope, 'import', bundle, names, signal)
        setBundle(undefined)
        imported(report.versions)
      })}>Import {bundle.resources.length} versions</Button> :
        <Button disabled={busy || conflicts.some(id => !names[id]?.trim())}
          onClick={() => run(() => inspect(bundle, names))}>Check names</Button>}
    </>}
    </div>
  </section>
}
