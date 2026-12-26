import { Button } from 'antd'
import { InfoCircleOutlined } from './icons'
import { useEffect, useState } from 'react'
import { formats, type Page, type Recipe, type Selection } from '../api/configuration'
import type { Workbench } from '../store/api/workbench'
import { connectorFor, formatLabel } from './Connections'
import { EditorPage } from './Controls'
import { exampleRecipe } from './Processing'

type Entry = Page['entries'][number]
const categories: Record<string, string> = { HTTP_JSON: 'HTTP', H2: 'Databases', SQLITE: 'Databases', ORACLE: 'Databases', SQLSERVER: 'Databases' }

type EditorProps = {
  busy: boolean
  existing?: Entry
  submit: (input: { name: string, description: string, category: string, connector: string }) => void
  close: () => void
  place?: string
}

export function ReaderEditor({ busy, existing, submit, close, place }: EditorProps) {
  const [name, setName] = useState(existing?.name ?? '')
  const [connector, setConnector] = useState(existing?.connector ?? 'CSV')
  const [category, setCategory] = useState(existing?.category ?? '')
  const [description, setDescription] = useState(existing?.description ?? '')
  return <EditorPage title="Configure reader" about="reader" subtitle={place} busy={busy} close={close} back="Back to Catalogue"
    save={existing ? 'Save reader version' : 'Create reader'}
    badge={<span className="badge">{existing ? existing.name + ' · v' + existing.version : 'New'}</span>}
    submit={() => submit({ name, description, connector, category: category.trim() || categories[connector] || 'Files' })}>
    <div className="fields">
      <label>{existing ? 'Reader name' : 'New reader name'}<input required maxLength={100} disabled={busy || !!existing} value={name}
        onChange={e => setName(e.target.value)} /></label>
      <label>Reader format<select disabled={busy} value={connector} onChange={e => setConnector(e.target.value)}>
        {formats.map(format => <option key={format} value={format}>{formatLabel(format)}</option>)}
      </select></label>
      <label>Category<input maxLength={100} disabled={busy} value={category} placeholder={categories[connector] ?? 'Files'}
        onChange={e => setCategory(e.target.value)} /></label>
      <label>Reader description<textarea rows={2} maxLength={2000} disabled={busy} value={description}
        onChange={e => setDescription(e.target.value)} /></label>
    </div>
    <p className="notice"><InfoCircleOutlined /><span>A reader names a source and its format. It stores no connection. Choose the connection in each pipeline.
      {existing && ' Pipelines keep v' + existing.version + ' until you choose the new version in the Workbench.'}
      {existing && connector !== existing.connector && ' A new format starts the source settings and fields again and needs a new sample.'}</span></p>
  </EditorPage>
}

/** Move one input to another reader version. A changed format cannot keep settings made for the old one. */
export function adopt(recipe: Recipe, index: number, version: number, format: string): Recipe {
  return { ...recipe, bindings: recipe.bindings.map((b, i) => {
    if (i !== index) return b
    if ((b.source?.format ?? 'CSV') === format) return { ...b, version }
    const fresh = exampleRecipe(b.providerId, version, format).bindings[0]
    return { ...b, version, source: fresh?.source, fields: fresh?.fields ?? b.fields,
      connection: connectorFor(format) === connectorFor(b.source?.format) ? b.connection : undefined }
  }) }
}

type VersionProps = {
  client: Workbench['client']
  scope: Selection
  signal: AbortSignal
  busy: boolean
  refresh: number
  id: string
  version: number
  use: (version: number, format: string) => void
  run: (work: () => Promise<void>) => Promise<void>
}

/** Offers a newer reader version. Nothing changes until the author selects it. */
export function ReaderVersion({ client, scope, signal, busy, refresh, id, version, use, run }: VersionProps) {
  const [latest, setLatest] = useState(version)
  const { org, ns } = scope
  useEffect(() => {
    const controller = new AbortController()
    client.versions({ org, ns }, id, AbortSignal.any([signal, controller.signal])).then(list => {
      if (!controller.signal.aborted) setLatest(list[0]?.version ?? 0)
    }).catch(() => { if (!controller.signal.aborted) setLatest(0) })
    return () => controller.abort()
  }, [client, org, ns, id, signal, refresh])
  if (latest <= version) return null
  return <div className="notice"><span>Reader version {latest} is available. This pipeline keeps v{version}.</span>
    <Button disabled={busy} onClick={() => run(async () => {
      const next = await client.version(scope, id, latest, signal)
      use(latest, next.connector ?? 'CSV')
    })}>Use reader v{latest}</Button></div>
}
