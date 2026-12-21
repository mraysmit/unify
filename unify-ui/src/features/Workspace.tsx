import { Button } from 'antd'
import { LogoutOutlined } from '@ant-design/icons'
import { useEffect, useRef, useState } from 'react'
import { formats, RequestFailure, type Context, type Draft, type Inspection, type Page, type Progress, type Sample, type Submission } from '../api/configuration'
import { endSession } from '../state/session'
import { keyOf, selection, useWorkspace } from '../state/workspace'
import type { Workbench } from '../store/api/workbench'
import { BundleExchange, utf8 } from './BundleExchange'
import { downloadFile, SampleTable, RunHistory } from './Runs'
import { exampleRecipe, Processing, processing } from './Processing'
import { Administration } from './Administration'
import { BindingSamples } from './BindingSamples'
import { Navigator } from './Navigator'
import { Catalogue } from './Catalogue'

type Props = { workbench: Workbench }

export function Workspace({ workbench }: Props) {
  const { currentData, error, refetch } = workbench.api.useContextsQuery()
  const selected = useWorkspace(state => state.selected)
  const context = currentData?.find(c => keyOf(c) === selected) ?? currentData?.[0]
  if (error) return <section><p role="alert">Unable to load workspaces.</p>
    <Button onClick={refetch}>Retry</Button>
    <Button onClick={() => endSession()}>Sign out of Unify</Button></section>
  if (!context || !currentData) return <p role="status">Opening workspace…</p>
  return <ScopedWorkspace key={keyOf(context)} workbench={workbench} context={context}
    contexts={currentData} reload={refetch} />
}

type ScopedProps = Props & { context: Context, contexts: Context[], reload: () => void }

function ScopedWorkspace({ workbench, context, contexts, reload }: ScopedProps) {
  const scope = selection(context)
  const key = keyOf(context)
  const { preferences, remember, select } = useWorkspace()
  const { layout, preferenceRevision } = preferences[key] ?? context
  const { client, api } = workbench
  const access = api.useCapabilitiesQuery(scope)
  const status = access.error && 'status' in access.error ? access.error.status : undefined
  const granted = access.currentData?.actions ?? []
  const editable = granted.includes('SAVE')
  const [lifetime] = useState(() => new AbortController())
  const signal = lifetime.signal
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failure, setFailure] = useState('')
  const [edit, setEdit] = useState<Draft>()
  const [definition, setDefinition] = useState('')
  const [inspection, setInspection] = useState<Inspection>()
  const [sample, setSample] = useState('')
  const accepted = useRef<{ text: string, result: Sample, name: string } | undefined>(undefined)
  const panels = useWorkspace(state => state.panels[key])
  const panel = useWorkspace(state => state.panel)
  const stage = panels?.stage ?? -1
  const width = panels?.width ?? 32
  const resume = useRef(panels?.subject)
  const [enlarged, enlarge] = useState(false)
  const [note, setNote] = useState('')
  const [progress, setProgress] = useState<Progress>()
  const [resultName, setResultName] = useState('')
  const cancel = useRef<AbortController>()
  const [preview, setPreview] = useState<Sample>()
  const pending = useRef(new Map<string, Submission>())
  const [runs, setRuns] = useState(0)
  const executable = granted.includes('EXECUTE')
  const [changed, setChanged] = useState(false)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [conflict, setConflict] = useState(false)
  const [form, setForm] = useState<'reader' | 'workspace' | 'namespace'>()
  const [refresh, setRefresh] = useState(0)

  useEffect(() => () => lifetime.abort(), [lifetime])
  useEffect(() => {
    if (status === 401 || status === 403) endSession(status)
  }, [status])
  useEffect(() => {
    if (!editable) return
    const controller = new AbortController()
    client.drafts(selection(context), controller.signal).then(items => {
      if (controller.signal.aborted) return
      setDrafts(items)
      if (resume.current) {
        const previous = items.find(d => d.subject === resume.current)
        resume.current = undefined
        if (previous) {
          setEdit(previous)
          setDefinition(previous.design.recipe ? JSON.stringify(previous.design.recipe, null, 2) : '')
        }
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFailure('Unable to load saved drafts.')
    })
    return () => controller.abort()
  }, [editable, context, client, refresh])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setFailure('')
    setMessage('')
    try { await action() } catch (error) {
      if (signal.aborted) return
      setFailure(error instanceof RequestFailure ? error.message : 'Unable to complete the request. Try again.')
      if (error instanceof RequestFailure && [409, 412].includes(error.status)) setConflict(true)
    } finally { setBusy(false) }
  }

  function show(draft: Draft | undefined, preserveSample = false) {
    accepted.current = undefined
    resume.current = undefined
    panel(key, { subject: draft?.subject, stage: preserveSample ? stage : -1 })
    if (!preserveSample) { setNote(''); enlarge(false) }
    if (!preserveSample) setSample('')
    setPreview(undefined)
    setDefinition(draft?.design.recipe ? JSON.stringify(draft.design.recipe, null, 2) : '')
    setInspection(undefined)
    setEdit(draft)
    setChanged(false)
    setConflict(false)
    setFailure('')
    setMessage('')
  }

  function switchTo(next: string) {
    workbench.cancel()
    select(next)
  }
  const blocked = busy || changed || !!form
  function choose(next: string) {
    const destination = contexts.find(c => keyOf(c) === next)
    if (!destination) return
    const pref = preferences[next] ?? destination
    void run(async () => {
      const value = await client.prefer(selection(destination), pref.layout, pref.preferenceRevision, signal)
      remember(next, value.layout, value.revision)
      switchTo(next)
    })
  }

  function setLayout(next: Context['layout']) {
    void run(async () => {
      const value = await client.prefer(scope, next, preferenceRevision, signal)
      remember(key, value.layout, value.revision)
    })
  }

  function start(reader: Page['entries'][number]) {
    show({ subject: 'new:' + crypto.randomUUID(), baseVersion: 0, revision: 0, dirty: false,
      design: { name: '', description: '', readerId: reader.id, readerVersion: reader.version } })
    if (reader.connector && reader.connector !== 'CSV')
      setDefinition(JSON.stringify(exampleRecipe(reader.id, reader.version, reader.connector), null, 2))
    setChanged(true)
    setMessage('Using ' + reader.name + ' · version ' + reader.version)
  }

  function exampleSample(draft: Draft) {
    const format = draft.design.recipe?.bindings[0]?.source?.format
    if (format === 'JSON' || format === 'HTTP_JSON') return '[{"id":"001","name":"North"},{"id":"002","name":"South"}]'
    if (format === 'XML') return '<records><row><id>001</id><name>North</name></row><row><id>002</id><name>South</name></row></records>'
    return 'id,name\n001,North\n002,South\n'
  }

  function bind(reader: Page['entries'][number]) {
    const value = processing(definition)
    if (!value || typeof value === 'string') { setFailure('Choose a typed processing definition first.'); return }
    const next = exampleRecipe(reader.id, reader.version, reader.connector ?? 'CSV').bindings[0]
    if (!next) return
    let i = 2
    const names = [...value.bindings.map(b => b.alias), ...value.stages.map(s => s.name)]
    while (names.includes('Source' + i)) i++
    next.alias = 'Source' + i
    setDefinition(JSON.stringify({ ...value, bindings: [...value.bindings, next] }, null, 2))
    panel(key, { stage: -value.bindings.length - 1 })
    setChanged(true)
    accepted.current = undefined
    setInspection(undefined)
    setPreview(undefined)
    setSample('')
    setMessage('Added ' + reader.name + ' as ' + next.alias + '. Check its fields, then supply a sample per alias.')
  }

  function previewInput(draft: Draft, file?: File, target?: string) {
    void run(async () => {
      try {
        const text = file ? await utf8(file, 262144) : sample
        const controller = new AbortController()
        cancel.current = controller
        setProgress({ phase: 'starting', read: 0, written: 0 })
        const result = await client.previewEvents(scope, draft, AbortSignal.any([signal, controller.signal]), text, target, setProgress)
        const name = target ?? draft.design.recipe?.stages.at(-1)?.name ?? 'Output'
        accepted.current = { text, result, name }
        setSample(text)
        setResultName(name)
        setPreview(result)
      } catch (error) {
        if (cancel.current?.signal.aborted) { setMessage('Preview cancelled.'); return }
        if (accepted.current) {
          setResultName(accepted.current.name)
          setSample(accepted.current.text)
          setPreview(accepted.current.result)
          setMessage('Reload failed. Showing the last accepted sample.')
        }
        if (!(error instanceof RequestFailure) && file) {
          setFailure('Check the file encoding and 256 KiB size limit.')
          return
        }
        throw error
      } finally { cancel.current = undefined; setProgress(undefined); setRuns(n => n + 1) }
    })
  }

  function create(name: string, connector: string) {
    void run(async () => {
      if (form === 'reader') {
        await client.register(scope, { name, kind: 'READER_PROVIDER', description: '', connector,
          category: connector === 'HTTP_JSON' ? 'HTTP' : ['H2', 'SQLITE'].includes(connector) ? 'Databases' : 'Files' }, signal)
        setRefresh(n => n + 1)
        setMessage('Reader registered. Choose it in the catalogue to start a pipeline.')
      } else {
        await client.create(scope.org, { name, kind: form === 'workspace' ? 'WORKSPACE' : 'NAMESPACE', description: '' }, signal)
        select(key)
        reload()
        setMessage('Created ' + name + '. Select it from the workspace menu.')
      }
      setForm(undefined)
    })
  }

  function execute(item: Page['entries'][number]) {
    const pin = item.id + '/' + item.version
    const submission = pending.current.get(pin) ?? {
      pipelineId: item.id, version: item.version, submissionKey: crypto.randomUUID(),
    }
    pending.current.set(pin, submission)
    void run(async () => {
      const accepted = await client.execute(scope, submission, signal)
      pending.current.delete(pin)
      setRuns(n => n + 1)
      setMessage('Run ' + accepted.id + ' accepted. See run history for progress.')
    })
  }

  function apply(draft: Draft) {
    void run(async () => {
      const recipe = processing(definition)
      if (typeof recipe === 'string') { setFailure(recipe); return }
      show(await client.apply(scope, { ...draft, design: { ...draft.design, recipe } }, signal, sample || undefined), true)
      setRefresh(n => n + 1)
      setMessage('Draft saved in this workspace.')
    })
  }
  function reopen(draft: Draft) {
    void run(async () => {
      if (draft.revision > 0) await client.discard(scope, draft, signal)
      show(await client.open(scope, draft.subject, signal))
      setRefresh(n => n + 1)
    })
  }

  const typed = edit?.design.recipe
  const target = stage < 0 ? typed?.bindings[-stage - 1]?.alias : typed?.stages[stage]?.name
  const canPreview = !!(editable && edit?.revision && !blocked && sample.trim())
  const canSave = canPreview && !!edit?.dirty
  function saveVersion(draft: Draft) {
    void run(async () => {
      const saved = await client.save(scope, draft, signal, sample, note || undefined)
      show(saved)
      setRefresh(n => n + 1)
      setMessage('Saved version ' + saved.baseVersion + '.')
    })
  }
  return <section>
    <div className="toolbar">
      <h1>Pipeline workspace</h1>
      <div>Signed in as <strong>{access.currentData?.displayName}</strong></div>
      <Button icon={<LogoutOutlined />} onClick={() => endSession()}>Sign out of Unify</Button>
    </div>
    <div className="toolbar scope">
      <label>Organisation / Namespace / Workspace
        <select disabled={blocked} value={key} onChange={e => choose(e.target.value)}>
          {contexts.map(c => <option key={keyOf(c)} value={keyOf(c)}>
            {c.organisation.name} / {c.namespace.name} / {c.workspace.name}
          </option>)}
        </select>
      </label>
      {context.manageOrganisation && granted.includes('ADMINISTER_STRUCTURE') && <>
        <Button disabled={blocked} onClick={() => setForm('namespace')}>New namespace</Button>
        <Button disabled={blocked} onClick={() => setForm('workspace')}>New workspace</Button>
      </>}
      {granted.includes('PUBLISH') &&
        <Button type="primary" disabled={blocked} onClick={() => setForm('reader')}>Register reader</Button>}
    </div>
    <Navigator granted={granted} blocked={busy} draft={edit} scope={scope} client={client}
      preview={canPreview && edit ? () => previewInput(edit, undefined, target) : undefined}
      save={canSave ? () => document.getElementById('version-note')?.focus() : undefined}
      jump={index => { panel(key, { stage: index }); document.getElementById('processing')?.scrollIntoView() }}
      find={(q, kind) => { panel(key, { search: q, filter: kind }); document.getElementById('catalogue-search')?.focus() }} />
    {granted.includes('ADMINISTER_STRUCTURE') && <Administration client={client} scope={scope} contexts={contexts}
      signal={signal} run={run} busy={blocked} reload={reload} />}
    {form && <form className="toolbar" onSubmit={e => {
      e.preventDefault()
      const data = new FormData(e.currentTarget)
      create(String(data.get('name')), String(data.get('connector')))
    }}>
      {form === 'reader' && <label>Reader format<select name="connector" disabled={busy}>
        {formats.map(format => <option key={format}>{format}</option>)}
      </select></label>}
      <label>New {form} name<input name="name" required maxLength={100} /></label>
      <Button type="primary" htmlType="submit" disabled={busy}>Create {form}</Button>
      <Button disabled={busy} onClick={() => { setForm(undefined); setFailure('') }}>Cancel</Button>
    </form>}
    {granted.includes('PUBLISH') && <BundleExchange client={client} scope={scope} signal={signal}
      busy={blocked} run={run} imported={count => {
        setRefresh(n => n + 1)
        setMessage('Imported ' + count + ' versions.')
      }} />}
    <div role="status">{message}</div>
    {failure && <div role="alert">{failure}</div>}
    {access.error ? <Button onClick={access.refetch}>Retry permissions</Button> :
      access.currentData && <div className={'panes' + (enlarged ? ' enlarged' : '')}
        style={{ '--browser': width + '%' } as React.CSSProperties}>
        <Catalogue workbench={workbench} scope={scope} layout={layout} setLayout={setLayout}
          locked={busy || !!form} signal={signal} run={run} active={edit?.subject}
          bind={edit && !busy && !form && definition ? bind : undefined}
          published={granted.includes('PUBLISH') ? info => { setRefresh(n => n + 1); setMessage(info) } : undefined}
          refresh={refresh} blocked={blocked} execute={executable ? execute : undefined} start={editable ? start : undefined}
          download={granted.includes('INSPECT') ? item => run(async () => {
            const bundle = await client.bundle(scope, item.id, item.version, signal)
            downloadFile(item.id + '-v' + item.version + '.json', JSON.stringify(bundle, null, 2), 'application/json')
          }) : undefined}
          probe={granted.includes('TEST_CONNECTION') ? (item, mode) => run(async () => {
            const result = await client.connection(scope, item.id, item.version, mode, signal)
            if (result.successful) setMessage(result.detail)
            else setFailure(result.detail)
          }) : undefined}
          open={subject => run(async () => show(await client.open(scope, subject, signal)))} />
        {editable && <div className="editor">
          <div className="toolbar">
            <h2>Pipeline drafts</h2>
            {!enlarged && <label>Browser width · {width}%<input type="range" min="25" max="55" disabled={busy}
              value={width} onChange={e => panel(key, { width: Number(e.target.value) })} /></label>}
          </div>
          <label>Saved in this workspace
            <select value={edit && drafts.some(d => d.subject === edit.subject) ? edit.subject : ''}
              disabled={blocked} onChange={e => show(drafts.find(d => d.subject === e.target.value))}>
              <option value="">Choose a draft</option>
              {drafts.map(d => <option key={d.subject} value={d.subject}>
                {d.design.name} {d.dirty ? '· draft' : '· v' + d.baseVersion}
              </option>)}
            </select>
          </label>
          {!edit ? <p>First, register a reader and ask the deployment operator to connect its live source. Select the reader to start a pipeline with that binding. Apply a draft, preview a sample and save a version. You can also open a saved pipeline.</p> : <>
            <label>Pipeline name<input required maxLength={100} value={edit.design.name}
              disabled={busy || edit.baseVersion > 0} onChange={e => {
                setChanged(true); setEdit({ ...edit, design: { ...edit.design, name: e.target.value } })
              }} /></label>
            <label>Description<textarea rows={4} maxLength={2000} disabled={busy} value={edit.design.description}
              onChange={e => { setChanged(true); setEdit({ ...edit, design: { ...edit.design, description: e.target.value } }) }} /></label>
            <p>Reader version {edit.design.readerVersion} · {edit.baseVersion ? 'Based on v' + edit.baseVersion : 'New pipeline'}</p>
            <Processing key={edit.subject} tools={{ client, scope, signal, run, enlarged, enlarge, selected: stage,
              select: index => { panel(key, { stage: index }); setPreview(undefined) } }} text={definition} design={edit.design} busy={busy} inspection={inspection}
              change={value => { setChanged(true); accepted.current = undefined; setDefinition(value); setInspection(undefined); setPreview(undefined) }}
              check={recipe => run(async () => setInspection(await client.check(scope, recipe, signal)))} />
            <div className="toolbar">
              {edit.baseVersion > 0 && <Button disabled={blocked} onClick={() => {
                show({ ...edit, subject: 'new:' + crypto.randomUUID(), baseVersion: 0, revision: 0, dirty: false,
                  design: { ...edit.design, name: '' } })
                setChanged(true)
              }}>Copy pipeline</Button>}
              <Button type="primary" disabled={!changed || busy} onClick={() => apply(edit)}>Apply draft</Button>
            </div>
            {typed && typed.bindings.length > 1 && <BindingSamples recipe={typed} text={sample} disabled={busy}
              change={next => { setSample(next); setPreview(undefined) }} />}
            <label>{edit.design.recipe?.bindings[0]?.source?.format ?? 'CSV'} sample
              <textarea rows={5} spellCheck={false} disabled={busy} value={sample}
                placeholder="Paste a UTF-8 sample" onChange={e => {
                  setSample(e.target.value)
                  setPreview(undefined)
                }} />
            </label>
            <p>Up to 256 KiB. Preview checks five rows per input. Supply CSV for database samples and JSON for HTTP.
              For multiple inputs, use a JSON object with one string per alias.</p>
            <label>Load sample file<input type="file" disabled={busy || changed || !edit.revision} onChange={e => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (file) previewInput(edit, file)
            }} /></label>
            <div className="toolbar">
              {(edit.design.recipe?.bindings.length ?? 1) === 1 &&
                <Button disabled={busy || changed || !edit.revision} onClick={() => {
                  setSample(exampleSample(edit))
                  setPreview(undefined)
                }}>Use example sample</Button>}
              <Button disabled={!canPreview} onClick={() => previewInput(edit)}>Preview sample</Button>
              {target && <Button disabled={!canPreview} onClick={() => previewInput(edit, undefined, target)}>
                Preview selected stage</Button>}
              {progress && <>
                <span role="status">{progress.phase} · {progress.read} read · {progress.written} prepared</span>
                <Button onClick={() => cancel.current?.abort()}>Cancel preview</Button>
              </>}
              <label>Version note<input id="version-note" maxLength={2000} disabled={busy} value={note}
                onChange={e => setNote(e.target.value)} /></label>
              <Button disabled={!canSave} type="primary" onClick={() => saveVersion(edit)}>Save version</Button>
              {changed && <Button disabled={busy} onClick={() => show(drafts.find(d => d.subject === edit.subject))}>
                Cancel edits</Button>}
              {edit.revision > 0 && <Button disabled={busy} onClick={() => {
                if (window.confirm('Discard the workspace draft and open the last saved version?')) reopen(edit)
              }}>Discard draft</Button>}
              {conflict && <>
                <Button disabled={busy} onClick={() => run(async () => show(await client.open(scope, edit.subject, signal)))}>
                  Reload draft</Button>
                <Button disabled={busy} onClick={() => {
                  const recipe = processing(definition)
                  if (typeof recipe === 'string') { setFailure(recipe); return }
                  show({ ...edit, subject: 'new:' + crypto.randomUUID(), revision: 0, baseVersion: 0,
                    design: { ...edit.design, recipe, name: '' } })
                  setChanged(true)
                }}>Save as copy</Button>
              </>}
            </div>
            {preview && !changed && <SampleTable key={resultName + runs} sample={preview} name={resultName} />}
            {changed && <small>Apply or cancel edits before switching workspace.</small>}
          </>}
        </div>}
      </div>}
    {granted.includes('VIEW_HISTORY') &&
      <RunHistory key={runs} client={client} org={scope.org} ns={scope.ns} refresh={refresh} executable={executable} />}
    <details className="permissions">
      <summary>Permissions and scope IDs</summary>
      <dl><dt>Organisation</dt><dd>{scope.org}</dd><dt>Namespace</dt><dd>{scope.ns}</dd>
        <dt>Allowed actions</dt><dd>{granted.join(', ')}</dd></dl>
    </details>
  </section>
}
