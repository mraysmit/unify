import { Button } from 'antd'
import { CopyOutlined, DeleteOutlined, InfoCircleOutlined } from './icons'
import { csvEncodings, databases, formats, recipe, type Design, type Draft, type Inspection, type Recipe } from '../api/configuration'
import { connectorFor, formatLabel } from './Connections'
import { EditorPage } from './Controls'
import type { EditorTools } from './StageEditor'

export const stageNames: Record<Recipe['stages'][number]['kind'], string> = {
  SQL: 'SQL query', TRANSFORMATION: 'Transform', JOIN: 'Join', VALIDATION: 'Validation', OUTPUT: 'Output',
}

export function processing(text: string) {
  if (!text.trim()) return undefined
  try {
    const result = recipe.safeParse(JSON.parse(text))
    if (result.success) return result.data
    return result.error.issues.map(issue => issue.path.join('.') + ' · ' + issue.message).join(' · ')
  } catch {
    return 'Check the JSON syntax in your processing definition.'
  }
}

/** The source fields behind a result field. */
export function originsOf(field: Inspection['columns'][number]) {
  return field.origins.map(o => o.alias + ' v' + o.version + ' / ' + o.column).join(', ') || 'Derived expression'
}

export function Origins({ columns }: Pick<Inspection, 'columns'>) {
  return <dl className="origins">{columns.map(field => <div key={field.name}>
    <dt>{field.name} · {field.type}{field.nullable ? ' · nullable' : ''}</dt>
    <dd>{originsOf(field)}</dd>
  </div>)}</dl>
}

export function exampleRecipe(id: string, version: number, format = 'CSV'): Recipe {
  const source = formats.find(item => item === format)
  if (!source) throw Error('Unknown reader')
  return { engine: 'sqlite', bindings: [{ alias: 'SourceRows', providerId: id, version, source: { format: source },
    fields: [{ name: 'id', type: 'STRING', nullable: false }, { name: 'name', type: 'STRING', nullable: true }] }],
    stages: [{ kind: 'OUTPUT', name: 'Report', inputs: ['SourceRows'], rejectInvalid: false, statement: 'select id, name from SourceRows order by id' }] }
}

/** Request settings for the open pipeline. An empty result bound follows the input bound. */
export const defaultPreviewRows = { input: '100', result: '' }

export function previewLimits(rows: typeof defaultPreviewRows) {
  const limit = Number(rows.input)
  const resultLimit = rows.result === '' ? limit : Number(rows.result)
  return [limit, resultLimit].every(n => Number.isInteger(n) && n >= 1 && n <= 1000)
    ? { limit, resultLimit } : undefined
}

interface Props {
  rows: typeof defaultPreviewRows
  changeRows: (next: typeof defaultPreviewRows) => void
  tools: Pick<EditorTools, 'held' | 'run' | 'compose'>
  edit: Draft
  name: (next: Partial<Design>) => void
  text: string
  change: (text: string) => void
  busy: boolean
  place: string
  apply: () => void
  close: () => void
  copy?: () => void
  discard?: () => void
}

export function CsvEncoding({ name, value, change, busy }: {
  name: string, value?: string | null, change: (value: typeof csvEncodings[number]) => void, busy: boolean
}) {
  return <label>CSV encoding for {name}
    <select value={value ?? 'UTF-8'} disabled={busy} onChange={e => {
      const next = csvEncodings.find(option => option === e.target.value)
      if (next) change(next)
    }}>{csvEncodings.map(option => <option key={option}>{option}</option>)}</select>
  </label>
}

type Source = NonNullable<Recipe['bindings'][number]['source']>

export function rangeIssue({ bindings }: Recipe) {
  for (const { alias, source } of bindings) {
    if (!source || !databases.some(db => db === source.format)) continue
    const first = source.first ?? 1
    if (first < 1 || first >= 2147483647) return alias + ' · First result row must be between 1 and 2147483646.'
    if (source.last != null && (source.last < first || source.last >= 2147483647))
      return alias + ' · Last result row must be at least the first row and at most 2147483646.'
  }
}

export function SourceOptions({ name, value, busy, change }: {
  name: string, value: Source, busy: boolean, change: (next: Source) => void
}) {
  if (value.format === 'CSV') return <>
    <CsvEncoding name={name} busy={busy} value={value.encoding} change={encoding => change({ ...value, encoding })} />
    <label><input type="checkbox" disabled={busy} checked={value.skipBlank ?? false}
      onChange={e => change({ ...value, skipBlank: e.target.checked })} />Skip blank records</label>
  </>
  if (!databases.some(db => db === value.format)) return null
  return <fieldset disabled={busy}><legend>Result rows</legend>
    <div className="fields">{(['first', 'last'] as const).map(field =>
      <label key={field}>{field === 'first' ? 'First result row' : 'Last result row'}
        <input type="number" min={1} max={2147483646} step={1} placeholder={field === 'first' ? '1' : 'End'}
          value={value[field] ?? ''} onChange={e => {
            const raw = e.target.value
            if (!raw || Number.isSafeInteger(Number(raw))) change({ ...value, [field]: raw ? Number(raw) : undefined })
          }} /></label>)}</div>
    <p className="hint">Both limits are inclusive. Count data rows from 1, excluding the sample header. Leave the last row blank to read to the end.</p>
  </fieldset>
}

/** The output format of a typed pipeline. A connection is kept only while its type still suits the format. */
export function OutputFormat({ recipe: valid, busy, update }: { recipe: Recipe, busy: boolean, update: (value: Recipe) => void }) {
  return <><label>Output format
    <select value={valid.output?.format ?? 'CSV'} disabled={busy} onChange={e => {
      const format = formats.find(f => f === e.target.value)
      if (format) update({ ...valid, output: { format }, outputConnection:
        connectorFor(format) === connectorFor(valid.output?.format) ? valid.outputConnection : undefined })
    }}>
      {formats.filter(f => f !== 'HTTP_JSON').map(f => <option key={f} value={f}>{formatLabel(f)}</option>)}
    </select>
  </label>
    {valid.output?.format === 'JSON' && <label>JSON formatting
      <select disabled={busy} value={valid.output.indented ? 'Indented' : 'Compact'}
        onChange={e => update({ ...valid, output: { ...valid.output, format: 'JSON', indented: e.target.value === 'Indented' } })}>
        <option>Compact</option><option>Indented</option>
      </select>
    </label>}
    {(valid.output?.format ?? 'CSV') === 'CSV' && <CsvEncoding name="output" busy={busy} value={valid.output?.encoding}
      change={encoding => update({ ...valid, output: { ...valid.output, format: 'CSV', encoding } })} />}
  </>
}

/** The whole pipeline on one page: its name, how its stages connect, and the definition as text. */
export function PipelineSettings({ tools, edit, name, text, change, busy, place, apply, close, copy, discard, rows, changeRows }: Props) {
  const current = processing(text)
  const valid = current && typeof current !== 'string' ? current : undefined
  const { design } = edit
  /** The definition text shows form edits only after Java has written them. */
  function write() {
    if (tools.held()) void tools.run(async () => { await tools.compose() })
  }
  return <EditorPage title="Configure pipeline" about="settings" subtitle={place} busy={busy} submit={apply} close={close} back="Back to Workbench" save="Apply to draft"
    badge={<span className="badge">{edit.baseVersion ? 'v' + edit.baseVersion : 'New'}</span>}>
    <div className="fields">
      <label>Pipeline name<input required maxLength={100} value={design.name} disabled={busy || edit.baseVersion > 0}
        onChange={e => name({ name: e.target.value })} /></label>
      <label>Description<textarea rows={2} maxLength={2000} disabled={busy} value={design.description}
        onChange={e => name({ description: e.target.value })} /></label>
    </div>
    <h2>Pipeline preview settings</h2>
    <div className="fields">
      <label>Preview rows per input
        <input type="number" required min={1} max={1000} step={1} disabled={busy} value={rows.input}
          aria-describedby="preview-bounds" onChange={e => changeRows({ ...rows, input: e.target.value })} /></label>
      <label>Final preview rows
        <input type="number" min={1} max={1000} step={1} disabled={busy} value={rows.result}
          placeholder={rows.input || 'Same as input'} aria-describedby="preview-bounds"
          onChange={e => changeRows({ ...rows, result: e.target.value })} /></label>
    </div>
    <p className="hint" id="preview-bounds">Choose 1 to 1,000 rows. Leave the final limit blank to match the input limit.
      These settings apply to previews and downloads while this pipeline is open. Full runs read all eligible records.</p>
    {!previewLimits(rows) && <p role="alert" className="failure">Use whole numbers from 1 to 1,000. The input limit is required.</p>}
    {valid && <>
      <div className="tableWrap framed listing"><table>
        <thead><tr><th scope="col">Stage</th><th scope="col">Kind</th><th scope="col">Input</th><th scope="col">Named result</th></tr></thead>
        <tbody>{valid.bindings.map(b => <tr key={b.alias}><td>{b.alias}</td><td>Source</td><td>{b.source?.format ?? 'CSV'} reader · v{b.version}</td><td><code>{b.alias}</code></td></tr>)}
          {valid.stages.map((s, i) => <tr key={i}><td>{s.name}</td><td>{stageNames[s.kind]}</td>
            <td>{s.inputs.join(' + ')}</td><td><code>{s.name}</code></td></tr>)}</tbody>
      </table></div>
      <p>Each stage can read the declared inputs and earlier results. Add and edit stages in the Workbench.</p>
    </>}
    {!text && <p className="notice"><InfoCircleOutlined /><span>This pipeline copies its input as text. Choose typed stages in the Workbench to check and change fields.</span></p>}
    <details open={!!text && !valid} onToggle={e => { if (e.currentTarget.open) write() }}><summary>Advanced definition</summary>
      <label>Processing definition
        <textarea spellCheck={false} rows={12} value={text} disabled={busy} onFocus={write} onChange={e => change(e.target.value)} />
      </label></details>
    {typeof current === 'string' && <p className="failure" role="alert">{current}</p>}
    {(copy || discard) && <div className="row">
      {copy && <Button icon={<CopyOutlined />} disabled={busy} onClick={copy}>Copy pipeline</Button>}
      {discard && <Button danger icon={<DeleteOutlined />} disabled={busy} onClick={discard}>Discard draft</Button>}
    </div>}
  </EditorPage>
}
