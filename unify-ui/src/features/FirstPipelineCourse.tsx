import { Button } from 'antd'
import { useEffect, useState } from 'react'
import type { Sample, Selection } from '../api/configuration'
import { checkpoint, recordCheckpoint } from '../api/training'
import type { Workbench } from '../store/api/workbench'
import { utf8 } from './BundleExchange'
import { Dialog } from './Controls'
import { ReaderEditor, type ReaderSettings } from './Readers'
import { downloadFile, SampleTable } from './Results'

type Step = 'intro' | 'connection' | 'reader' | 'binding' | 'pipeline' | 'saved' | 'watch'
const titles = ['Empty training workspace', 'Position files', 'Files.Holdings v1', 'Daily holdings v1']
const resume: Step[] = ['connection', 'reader', 'binding', 'saved']
const emptyReader: ReaderSettings = { name: '', connector: 'CSV', category: '', description: '' }

// No live editor, publication or job client is available inside the course.
export function FirstPipelineCourse({ positions, scope, close }: {
  positions: Workbench['client']['positions'], scope: Selection, close: () => void
}) {
  const [controller] = useState(() => new AbortController())
  const { signal } = controller
  useEffect(() => () => controller.abort(), [controller])
  const [cp, setCp] = useState(() => checkpoint(scope))
  const [step, go] = useState<Step>('intro')
  const [busy, wait] = useState(false)
  const [error, warn] = useState('')
  const [temporary, setTemporary] = useState(false)
  const [reader, setReader] = useState(emptyReader)
  const [name, setName] = useState('')
  const [directory, setDirectory] = useState('')
  const [csv, setCsv] = useState('')
  const [alias, setAlias] = useState('')
  const [pipeline, setPipeline] = useState('')
  const [format, setFormat] = useState('CSV')
  const [result, display] = useState<Sample>()
  const [checked, verify] = useState(false)
  const [help, explain] = useState(false)
  const [inspect, show] = useState(false)

  function advance(next: 0 | 1 | 2 | 3) {
    setTemporary(!recordCheckpoint(scope, next))
    setCp(next)
    go(next ? resume[next] ?? 'intro' : 'intro')
    warn('')
    show(false)
  }
  function restart() {
    if (!window.confirm('Reset the course and discard unsaved practice settings? Your regular workspace stays unchanged.')) return
    setReader(emptyReader)
    setName(''); setDirectory(''); setAlias(''); setCsv(''); setPipeline(''); setFormat('CSV')
    display(undefined); verify(false)
    advance(0)
  }
  async function attempt(action: () => Promise<void>) {
    wait(true)
    warn('')
    try { await action() } catch {
      if (!signal.aborted) warn('Could not check this exercise. Retry with the original course files.')
    } finally { if (!signal.aborted) wait(false) }
  }
  function bundled(watch: boolean) {
    void attempt(async () => {
      const example = await positions(scope, signal)
      signal.throwIfAborted()
      if (watch) { go('watch'); display(example.preview) }
      else downloadFile('holdings.csv', example.csv, 'text/csv')
    })
  }
  function attach(file: File, json: boolean) {
    if (json) verify(false)
    else setCsv('')
    void attempt(async () => {
      const text = await utf8(file, 262144)
      signal.throwIfAborted()
      if (json) {
        if (text === result?.prepared) verify(true)
        else warn('Choose the unchanged JSON from this preview.')
      } else {
        const bundled = await positions(scope, signal)
        signal.throwIfAborted()
        if (text.replaceAll('\r\n', '\n') !== bundled.csv) warn('Use the five-column holdings.csv from Download course CSV.')
        else setCsv(text)
      }
    })
  }
  const file = (json: boolean) => <label>{json ? 'Check course JSON' : 'Course CSV'}
    <input type="file" disabled={busy} accept={json ? '.json' : '.csv'} onChange={e => {
      const selected = e.target.files?.[0]
      e.target.value = ''
      if (selected) attach(selected, json)
    }} /></label>
  function preview() {
    if (pipeline.trim() !== 'Daily holdings' || format !== 'JSON') {
      warn('Use Daily holdings and choose JSON output.'); return
    }
    void attempt(async () => {
      const answer = await positions(scope, signal, { csv, alias, format })
      signal.throwIfAborted()
      display(answer.preview)
      verify(false)
    })
  }
  return <Dialog wide open title="First pipeline course" subtitle="Simulated training workspace · Publisher practice · No live destinations"
    close={close} footer={<>
      <Button onClick={() => explain(!help)} aria-expanded={help}>Lesson help</Button>
      <Button onClick={() => show(!inspect)} aria-expanded={inspect}>Inspect starting configuration</Button>
      {cp > 0 && <Button disabled={busy} onClick={restart}>Build from scratch</Button>}
      {step !== 'intro' && step !== 'watch' && <Button onClick={close}>Pause lesson</Button>}
      <Button onClick={close}>Stop lesson</Button>
    </>}>
    <p role="status">CP{cp} · {titles[cp]}</p>
    <p className="hint">Pause or Stop keeps the last checkpoint in this tab. Unfinished fields and uploaded files are cleared. Reattach your CSV to continue a binding.</p>
    {temporary && <p className="notice">Browser storage is unavailable. Closing the lesson will clear progress.</p>}
    {error && <p className="failure" role="alert">{error}</p>}
    {busy && <p role="status">Checking course data…</p>}
    {help && <section className="card cardBody">
      <h2>From a folder to a saved pipeline</h2>
      <ol>
        <li>The connection locates holdings.csv. Use Position files and the positions directory.</li>
        <li>The Files.Holdings reader describes the five CSV columns. A reader version fixes their types.</li>
        <li>Choose the downloaded course CSV. The binding calls that input h in this pipeline.</li>
        <li>Daily holdings creates JSON. Preview prepares a download. Saving keeps the training configuration. Neither action executes a live run.</li>
      </ol>
      <p>To recover, correct the current field or pause and resume from the last checkpoint.</p>
    </section>}
    {inspect && <section className="card cardBody">
      <h2>Training resources</h2>
      <p>{cp >= 1 ? 'Position files reads from the positions folder.' : 'No connections yet. A connection locates a folder.'}</p>
      <p>{cp >= 2 ? 'Files.Holdings v1 describes the five CSV fields.' : 'No readers yet. Register a CSV reader in Catalogue.'}</p>
      <p>{cp >= 3 ? 'Daily holdings v1 reads h and prepares a new JSON file.' : 'No saved pipeline. Use holdings.csv from this lesson.'}</p>
    </section>}
    {step === 'intro' && <>
      <h2>From a position file to JSON</h2>
      <p>Find the header, the quoted comma in the first account and a numeric quantity. The target has 12 objects, with numbers for units and price.</p>
      <code>Account,ISIN,Quantity,Price,Currency<br />" A, Fund ",US001,2,10.00,usd</code>
      <p>Connections locate files. Catalogue readers describe their format. A binding gives an input an alias. Pipelines map records to an output.</p>
      <div className="row"><Button type="primary" onClick={() => go(resume[cp] ?? 'connection')} disabled={busy}>
        {cp ? 'Resume lesson' : 'Start this lesson'}</Button>
        <Button disabled={busy} onClick={() => bundled(true)}>Watch course</Button></div>
    </>}
    {(step === 'intro' || step === 'binding') && <Button disabled={busy} onClick={() => bundled(false)}>Download course CSV</Button>}
    {step === 'connection' && <>
      <h2>Connections · New connection</h2>
      <p>Create Position files for reading from the positions folder. This practice folder is isolated.</p>
      <div className="fields">
        <label>Connection name<input value={name} onChange={e => setName(e.target.value)} /></label>
        <label>Base directory<input value={directory} onChange={e => setDirectory(e.target.value)} /></label>
      </div>
      <Button type="primary" onClick={() => {
        if (name.trim() === 'Position files' && directory.trim() === 'positions') advance(1)
        else warn('Name the connection Position files and enter positions as the base directory.')
      }}>Save connection</Button>
    </>}
    {step === 'reader' && <>
      <p>Register the Holdings reader using CSV and the Files category. The connection belongs to the binding.</p>
      <ReaderEditor value={reader} change={setReader} busy={busy} close={() => go('intro')} submit={value => {
        if (value.name.trim() === 'Holdings' && value.connector === 'CSV' && value.category === 'Files') advance(2)
        else warn('Choose CSV and name the reader Holdings in Files.')
      }} />
    </>}
    {step === 'binding' && <>
      <h2>Catalogue · Bind input</h2>
      <p>Bind the Position files sample to Files.Holdings v1. Use h as the SQL alias.</p>
      {file(false)}
      {csv && <p role="status">Course file attached · 12 records</p>}
      <label>Input alias<input value={alias} onChange={e => setAlias(e.target.value)} /></label>
      <Button type="primary" disabled={busy || !csv} onClick={() => {
        if (alias !== 'h') { warn('Use h for the input alias.'); return }
        warn(''); go('pipeline')
      }}>Bind input</Button>
    </>}
    {(step === 'watch' || step === 'pipeline' || step === 'saved') && <>
      <h2>Source h → JSON output</h2>
      {step === 'watch' && <>
        <p>Bundled sample · The course CSV was loaded in memory. No disk file was opened.</p>
        <h3>Follow the four steps</h3>
        <ol>
          <li>Locate holdings.csv under positions using Position files.</li>
          <li>Register Files.Holdings v1 with the five field types shown below.</li>
          <li>Bind that version as h. The quoted comma stays inside the first account.</li>
          <li>Choose JSON in create-new mode. Check that units and price are numbers in all 12 rows.</li>
        </ol>
      </>}
      <div className="tableWrap"><table aria-label="Course field mapping"><thead><tr><th>Source</th><th>Output</th><th>Type</th></tr></thead>
        <tbody>{[['Account','portfolio','STRING'],['ISIN','isin','STRING'],['Quantity','units','INT32'],
          ['Price','price','DOUBLE'],['Currency','currency','STRING']].map(([source, output, type]) =>
          <tr key={source}><td>{source}</td><td>{output}</td><td>{type}</td></tr>)}</tbody>
      </table></div>
    </>}
    {step === 'pipeline' && <>
      <p>Name the pipeline Daily holdings. Choose JSON and preview the new file. Download and reopen it before saving the training version.</p>
      <div className="fields">
        <label>Pipeline name<input value={pipeline} disabled={busy} onChange={e => { setPipeline(e.target.value); display(undefined); verify(false) }} /></label>
        <label>Output format<select value={format} disabled={busy} onChange={e => { setFormat(e.target.value); display(undefined); verify(false) }}>
          <option>CSV</option><option>JSON</option></select></label>
      </div>
      <Button disabled={busy} onClick={preview}>Preview pipeline</Button>
    </>}
    {result && <SampleTable sample={result} name="Daily holdings" />}
    {step === 'pipeline' && result && <>
      {file(true)}
      {checked && <p role="status">All 12 JSON records matched.</p>}
      <Button type="primary" disabled={busy || !checked} onClick={() => { display(undefined); advance(3) }}>Save version</Button>
    </>}
    {step === 'saved' && <>
      <p>Training version saved. Reopen the mapping with the bundled course sample. No live file was written.</p>
      <Button disabled={busy} onClick={() => bundled(true)}>Reopen version</Button>
    </>}
    {step === 'watch' && <Button onClick={() => { display(undefined); go('intro') }}>Back to lesson</Button>}
  </Dialog>
}
