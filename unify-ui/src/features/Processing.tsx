import { StageEditor, type EditorTools } from './StageEditor'
import { Button } from 'antd'
import { formats, recipe, type Design, type Inspection, type Recipe } from '../api/configuration'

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

export function Origins({ columns }: Pick<Inspection, 'columns'>) {
  return <dl className="origins">{columns.map(field => <div key={field.name}>
    <dt>{field.name} · {field.type}{field.nullable ? ' · nullable' : ''}</dt>
    <dd>{field.origins.map(o => o.alias + ' v' + o.version + ' / ' + o.column).join(', ') || 'Calculated'}</dd>
  </div>)}</dl>
}

export function exampleRecipe(id: string, version: number, format = 'CSV'): Recipe {
  const source = formats.find(item => item === format)
  if (!source) throw Error('Unknown reader')
  return { engine: 'sqlite', bindings: [{ alias: 'SourceRows', providerId: id, version, source: { format: source },
    fields: [{ name: 'id', type: 'STRING', nullable: false }, { name: 'name', type: 'STRING', nullable: true }] }],
    stages: [{ kind: 'OUTPUT', name: 'Report', inputs: ['SourceRows'], rejectInvalid: false, statement: 'select id, name from SourceRows order by id' }] }
}

interface Props {
  tools: EditorTools
  design: Design
  text: string
  change: (text: string) => void
  busy: boolean
  inspection?: Inspection
  check: (value: Recipe) => void
}

export function Processing({ tools, design, text, change, busy, inspection, check }: Props) {
  const current = processing(text)
  const valid = current && typeof current !== 'string' ? current : undefined
  const update = (value: Recipe) => change(JSON.stringify(value, null, 2))
  function example() {
    if (!design.readerId || !design.readerVersion) return
    update(exampleRecipe(design.readerId, design.readerVersion))
  }
  return <details id="processing" className="processing">
    <summary>Processing · {valid?.engine === 'duckdb' ? 'DuckDB' : 'SQLite'}</summary>
    <p>Leave this blank to copy CSV as text. For typed stages, start with the two-column example and match its fields to your header.</p>
    <div className="toolbar">
      {!text && <Button disabled={busy || !design.readerId} onClick={example}>Use id and name example</Button>}
      {valid && <label>Execution engine
        <select value={valid.engine} disabled={busy}
          onChange={e => update({ ...valid, engine: e.target.value === 'duckdb' ? 'duckdb' : 'sqlite' })}>
          <option value="sqlite">SQLite</option><option value="duckdb">DuckDB</option>
        </select>
      </label>}
      {valid && <label>Output format
        <select value={valid.output?.format ?? 'CSV'} disabled={busy} onChange={e => {
          const format = formats.find(f => f === e.target.value)
          if (format) update({ ...valid, output: { format } })
        }}>
          {formats.filter(f => f !== 'HTTP_JSON').map(f => <option key={f}>{f}</option>)}
        </select>
      </label>}
    </div>
    {valid?.output?.replace && <p role="alert">Execution replaces the existing output file.</p>}
    {valid && <StageEditor value={valid} busy={busy} update={update} tools={tools} />}
    <details open={!!text && !valid}><summary>Advanced definition</summary>
    <label>Processing definition
      <textarea spellCheck={false} rows={12} value={text} disabled={busy} onChange={e => change(e.target.value)} />
    </label></details>
    {typeof current === 'string' && <p role="alert">{current}</p>}
    {valid && <>
      <p>{valid.stages.length + 1} stages · Preview up to five rows per input · Destination unchanged</p>
      <Button disabled={busy} onClick={() => check(valid)}>Check plan</Button>
      {inspection && <>
        <p role="status">Plan checked · {inspection.shape}</p>
        <Origins columns={inspection.columns} />
      </>}
    </>}
  </details>
}
