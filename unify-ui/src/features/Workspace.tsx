import { Button } from 'antd'
import {
  CheckCircleOutlined, CheckOutlined, HistoryOutlined, PlayCircleOutlined, ReloadOutlined, SafetyCertificateOutlined, SaveOutlined, SendOutlined,
  WarningOutlined,
} from './icons'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  PreviewFailure, RequestFailure, type ConnectionPin, type Context, type Draft, type Inspection, type Page, type Progress, type Recipe, type Run, type Submission, type Version,
} from '../api/configuration'
import { endSession } from '../state/session'
import { keyOf, selection, useWorkspace } from '../state/workspace'
import type { Workbench } from '../store/api/workbench'
import { StructurePage } from './Administration'
import { BindingSamples } from './BindingSamples'
import { exampleSample, readSample, samplesAfterEdit } from './sampleData'
import { BundleExchange } from './BundleExchange'
import { CataloguePage, ConnectionsPage, DefinitionsPage, PipelinesPage } from './Catalogue'
import { chosen, ConnectionEditor, ConnectionPicker, connectorFor, withConnection, type ConnectionTarget, type ConnectionTask } from './Connections'
import { Dialog, EditorPage, PageHeading } from './Controls'
import { DataBrowser } from './DataBrowser'
import { Frame, pages } from './Frame'
import { HelpTip } from './HelpTip'
import { LeaveDialog } from './LeaveDialog'
import { Lesson } from './Lesson'
import { panelKey, type Entry } from './Listing'
import { Navigator } from './Navigator'
import { defaultPreviewRows, exampleRecipe, Origins, OutputFormat, PipelineSettings, previewLimits, processing, rangeIssue } from './Processing'
import { ReaderEditor, ReaderVersion, type ReaderSettings } from './Readers'
import { downloadFile, previewStatus, Results, type Activity, type PreviewOutcome, type ResultTab } from './Results'
import { RunDetails, RunHistory } from './Runs'
import { declarations, RunParameters } from './RunParameters'
import { StageEditor } from './StageEditor'
import { ConfigurationVisualizer } from './ConfigurationVisualizer'
import { DefinitionWindow } from './Versions'

type Props = { workbench: Workbench }

// Bound inputs and unfinished forms stay in React. Samples and previews end with the active scope.
type Setup = {
  page?: string
  input?: { name: string, binding: Recipe['bindings'][number] }
  reading?: { existing?: Entry, value: ReaderSettings }
  connecting?: ConnectionTask
  preparing?: { reader: Entry, connection?: ConnectionPin }
  pipeline?: { draft: Draft, definition: string, rows: typeof defaultPreviewRows }
}

export function Workspace({ workbench }: Props) {
  const { currentData, error, refetch } = workbench.api.useContextsQuery()
  const selected = useWorkspace(state => state.selected)
  const context = currentData?.find(c => keyOf(c) === selected) ?? currentData?.[0]
  const switched = useRef(false)
  const [setups, setSetups] = useState<Record<string, Setup | undefined>>({})
  if (error) return <main className="signIn"><section className="card"><h1>Workbench unavailable</h1>
    <p role="alert">Unable to load workspaces.</p>
    <div className="row"><Button type="primary" onClick={refetch}>Retry</Button><Button onClick={() => endSession()}>Sign out</Button></div></section></main>
  if (!context || !currentData) return <p className="opening" role="status">Opening workspace…</p>
  return <ScopedWorkspace key={keyOf(context)} workbench={workbench} context={context}
    setups={setups} rememberSetup={(key, setup) => setSetups(previous => ({ ...previous, [key]: setup }))}
    contexts={currentData} reload={async () => (await refetch()).data ?? []} switched={switched} />
}

type ScopedProps = Props & {
  context: Context, contexts: Context[], reload: () => Promise<Context[]>
  /** Another context was chosen. The page is rebuilt for it, so focus has to be put back on the context button. */
  switched: React.MutableRefObject<boolean>
  setups: Record<string, Setup | undefined>
  rememberSetup: (key: string, setup: Setup) => void
}

function ScopedWorkspace({ workbench, context, contexts, reload, switched, setups, rememberSetup }: ScopedProps) {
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
  const [pendingSettings] = useState(setups[key]?.pipeline)
  const [editing, setEdit] = useState(pendingSettings?.draft)
  const edit = editable ? editing : undefined
  const [definition, setDefinition] = useState(pendingSettings?.definition ?? '')
  const [inspection, setInspection] = useState<Inspection>()
  const [sample, setSample] = useState('')
  const sampleIds = useRef(new Map<string, string>())
  const [previewRows, setPreviewRows] = useState(pendingSettings?.rows ?? defaultPreviewRows)
  const limits = previewLimits(previewRows)
  const panels = useWorkspace(state => state.panels[key])
  const panel = useWorkspace(state => state.panel)
  const stage = panels?.stage ?? -1
  const width = useWorkspace(state => state.panels[panelKey(scope, 'workbench')]?.width) ?? 226
  const resume = useRef(pendingSettings ? undefined : panels?.subject)
  const [enlarged, enlarge] = useState(false)
  const [note, setNote] = useState('')
  const [activity, setActivity] = useState<Activity>({ events: [], status: 'No preview yet.' })
  const [progress, setProgress] = useState<Progress>()
  const running = useRef<{ id: string, controller: AbortController }>()
  const [preview, setPreview] = useState<PreviewOutcome>()
  /** An edit keeps the last result on the page, but it no longer describes the pipeline. */
  const outdate = useCallback(() => setPreview(last => last && { ...last, earlier: true }), [])
  /** Java has now accepted the records, so an earlier refusal no longer applies. */
  const accept = () => setPreview(last => last?.sample ? last : undefined)
  const pending = useRef(new Map<string, Submission>())
  const [promptDesign, setPromptDesign] = useState<{
    title: string, operation: 'Preview' | 'Save', fields: ReturnType<typeof declarations>,
    resolve: (values: Submission['parameters'] | null) => void
  }>()
  function designInputs(draft: Draft, operation: 'Preview' | 'Save') {
    const fields = declarations(draft.design.recipe).filter(p => p.sensitive)
    if (!fields.length) return undefined
    return new Promise<Submission['parameters'] | null>(resolve => {
      setPromptDesign({ title: draft.design.name, operation, fields, resolve })
    })
  }
  const [promptRun, setPromptRun] = useState<{ title: string, fields: ReturnType<typeof declarations>, submission: Submission, original?: Run, retry?: boolean }>()
  const [lastRun, setLastRun] = useState<Run>()
  const [runs, setRuns] = useState(0)
  const executable = granted.includes('EXECUTE')
  const [changed, setChanged] = useState(!!pendingSettings)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [conflict, setConflict] = useState(false)
  const [reading, setReading] = useState(setups[key]?.reading)
  const [input, setInput] = useState(setups[key]?.input)
  const [preparing, setPreparing] = useState(setups[key]?.preparing)
  const [refresh, setRefresh] = useState(0)
  const [connections, setConnections] = useState<Page['entries']>([])
  const [connecting, setConnecting] = useState(setups[key]?.connecting)
  const opener = useRef<HTMLElement | null>(null)
  const origin = useRef<HTMLElement | null>(null)
  const [leaving, setLeaving] = useState<{ go: () => void | Promise<void> }>()
  const [epoch, setEpoch] = useState(0)
  const started = useRef<string | undefined>(undefined)
  const composing = useRef<((current: Recipe) => Promise<Recipe>) | undefined>(undefined)
  const hold = useCallback((work: ((current: Recipe) => Promise<Recipe>) | undefined) => {
    composing.current = work
    if (!work) return
    setChanged(true)
    setInspection(undefined)
    outdate()
  }, [outdate])
  const publisher = granted.includes('PUBLISH')
  const paged = (editable && (!!connecting || !!preparing)) || (publisher && !!reading)
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [, page = 'workbench', part] = pathname.split('/')
  const go = useCallback((path: string) => { void navigate('/' + path) }, [navigate])
  const [panelled, openWindow] = useState<'search' | 'help' | 'lesson' | 'save' | 'bundle' | 'recipe'>()
  const [inspecting, inspect] = useState<Entry>()
  const tab = panels?.resultTab ?? 'results'
  const setTab = (resultTab: ResultTab) => panel(key, { resultTab })

  useEffect(() => () => lifetime.abort(), [lifetime])
  useEffect(() => {
    if (switched.current) document.querySelector<HTMLElement>('.scopeSwitch')?.focus()
    switched.current = false
  }, [switched])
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

  useEffect(() => {
    if (!editable) return
    const controller = new AbortController()
    client.connections(selection(context), controller.signal).then(items => {
      if (!controller.signal.aborted) setConnections(items)
    }).catch(() => {
      if (!controller.signal.aborted) setFailure('Unable to load connections. Existing choices are kept.')
    })
    return () => controller.abort()
  }, [editable, context, client, refresh])
  // A control loses focus while a request disables it or an editor covers it. Focus returns to the control that opened the
  // editor, then to the one that sent the request. If neither is on the page now, the page heading takes it.
  const busied = useRef(false)
  useEffect(() => {
    if (busy) { busied.current = true; return }
    const lost = () => {
      const active = document.activeElement
      return !active || active === document.body || !active.checkVisibility()
    }
    if (!paged && opener.current) {
      if (opener.current.isConnected) opener.current.focus()
      opener.current = null
    }
    if (busied.current && lost() && origin.current?.isConnected) origin.current.focus()
    origin.current = null
    busied.current = false
    if (lost()) [...document.querySelectorAll<HTMLElement>('main h1')].find(h => h.checkVisibility())?.focus()
  }, [paged, busy, pathname])
  // A confirmation stays long enough to read. A failure stays until the next action.
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 8000)
    return () => clearTimeout(timer)
  }, [message])

  async function run(action: () => Promise<void>) {
    origin.current ??= document.activeElement instanceof HTMLElement ? document.activeElement : null
    setBusy(true)
    setFailure('')
    setMessage('')
    try { await action() } catch (error) {
      if (signal.aborted) return
      if (error instanceof PreviewFailure) {
        // The results card explains the failure beside the stage that caused it.
        setPreview({ id: crypto.randomUUID(), name: '', issues: error.issues, earlier: false })
        setTab('issues')
        if (!atWorkbench) go('workbench')
        return
      }
      setFailure(error instanceof RequestFailure ? error.message : 'Unable to complete the request. Try again.')
      // A refused name in another editor is not a conflict with the open draft.
      if (!paged && error instanceof RequestFailure && [409, 412].includes(error.status)) setConflict(true)
    } finally { setBusy(false) }
  }

  function show(draft: Draft | undefined, preserveSample = false) {
    sampleIds.current.clear()
    composing.current = undefined
    started.current = undefined
    setEpoch(n => n + 1)
    resume.current = undefined
    panel(key, { subject: draft?.subject, stage: preserveSample ? stage : -1 })
    if (!preserveSample) setPreviewRows(defaultPreviewRows)
    if (!preserveSample) { setNote(''); enlarge(false) }
    if (!preserveSample) { setSample(''); setTab('results'); setPreview(undefined); setActivity({ events: [], status: 'No preview yet.' }) }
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
  function editDefinition(value: string) {
    const before = processing(definition)
    const after = processing(value)
    if (before && typeof before !== 'string' && after && typeof after !== 'string') {
      const next = samplesAfterEdit(sample, before.bindings, after.bindings)
      if (next !== sample) editSample(next)
    }
    setChanged(true)
    setDefinition(value)
    setInspection(undefined)
    outdate()
  }
  function editSample(text: string) {
    sampleIds.current.clear()
    setSample(text)
    outdate()
  }
  function connect(task: ConnectionTask, existing?: Page['entries'][number]) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    void run(async () => setConnecting(existing
      ? { ...task, existing: await client.version(scope, existing.id, existing.version, signal) } : task))
  }
  function connected({ id, version, name }: Version) {
    const target = connecting?.target
    const recipe = processing(definition)
    setConnecting(undefined)
    setRefresh(n => n + 1)
    if (preparing) {
      setPreparing({ ...preparing, connection: { ...preparing.connection, id, version } })
      setMessage('Saved ' + name + ' and selected it for this input.')
    } else if (target && recipe && typeof recipe !== 'string') {
      editDefinition(JSON.stringify(withConnection(recipe, target, { ...chosen(recipe, target), id, version }), null, 2))
      setMessage('Saved ' + name + ' · v' + version + ' and selected it. Enter what to use there, apply the draft, then preview again.')
    } else setMessage('Saved ' + name + ' · v' + version + '. Pipelines keep the versions they already use.')
  }
  const blocked = busy || paged

  /** The definition with held form edits written into it by Java. */
  async function composed() {
    const value = processing(definition)
    if (typeof value === 'string') throw new RequestFailure(0, value)
    if (!value || !composing.current) return value
    const next = await composing.current(value)
    composing.current = undefined
    editDefinition(JSON.stringify(next, null, 2))
    return next
  }
  /** Applies pending edits once Java has checked the plan, and the records too if there are any. A refused apply keeps them. */
  async function settle(text = '') {
    if (!edit) throw new RequestFailure(0, 'Open a pipeline first.')
    if (!changed) return edit
    if (!edit.design.name.trim()) throw new RequestFailure(0, 'Enter a pipeline name first. Your edits are kept.')
    const recipe = await composed()
    const issue = recipe && rangeIssue(recipe)
    if (issue) throw new RequestFailure(0, issue)
    const primary = recipe?.bindings[0]
    const saved = await client.apply(scope, { ...edit, design: { ...edit.design, recipe,
      readerId: primary?.providerId ?? edit.design.readerId, readerVersion: primary?.version ?? edit.design.readerVersion } },
    signal, declarations(recipe).some(p => p.sensitive) ? undefined : text || undefined)
    show(saved, true)
    if (text) accept()
    setRefresh(n => n + 1)
    setMessage('Draft saved in this workspace.')
    return saved
  }
  /** A pipeline that was started but not edited has nothing to keep. */
  function untouched() {
    return !!edit && !edit.revision && !edit.design.name && !edit.design.description && definition === started.current && !composing.current
  }
  async function keep() {
    if (edit && changed && !untouched()) await settle()
  }
  function leave(go: () => void | Promise<void>) {
    if (edit && changed && !untouched()) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setLeaving({ go })
    } else void run(async () => { await go() })
  }
  function selectStage(index: number) {
    panel(key, { stage: index })
  }
  /** Opens the source or stage that an issue names, ready to edit. */
  function locate(name: string) {
    const stage = typed?.stages.findIndex(s => s.name === name) ?? -1
    const source = typed?.bindings.findIndex(b => b.alias === name) ?? -1
    if (busy || stage < 0 && source < 0) return undefined
    return () => run(async () => {
      await keep()
      selectStage(stage < 0 ? -source - 1 : stage)
      requestAnimationFrame(() => {
        const editor = document.querySelector('.stageEditor')
        const field = editor?.querySelector<HTMLElement>(':enabled:is(input, select, textarea)') ?? editor?.querySelector<HTMLElement>('[role=tab]')
        field?.focus()
        field?.scrollIntoView({ block: 'center' })
      })
    })
  }
  function choose(next: string) {
    const destination = contexts.find(c => keyOf(c) === next)
    if (!destination) return
    const pref = preferences[next] ?? destination
    void run(async () => {
      const pipeline = part === 'settings' && changed && edit && !composing.current
        ? { draft: edit, definition, rows: previewRows } : undefined
      if (!pipeline) await keep()
      const value = await client.prefer(selection(destination), pref.layout, pref.preferenceRevision, signal)
      remember(next, value.layout, value.revision)
      rememberSetup(key, { input, reading, connecting, preparing, pipeline,
        page: pipeline ? 'workbench/settings' : paged ? page : undefined })
      const destinationPage = setups[next]?.page ?? page
      if (part || destinationPage !== page) go(destinationPage)
      switched.current = true
      switchTo(next)
    })
  }

  function setLayout(next: Context['layout']) {
    void run(async () => {
      const value = await client.prefer(scope, next, preferenceRevision, signal)
      remember(key, value.layout, value.revision)
    })
  }

  function prepareInput({ reader, connection }: NonNullable<Setup['preparing']>) {
    void run(async () => {
      const recipe = withConnection(exampleRecipe(reader.id, reader.version, reader.connector ?? 'CSV'), { binding: 0 }, connection)
      const binding = recipe.bindings[0]
      if (!binding) return
      await client.check(scope, recipe, signal)
      setInput({ name: reader.name, binding })
      setPreparing(undefined)
      setMessage('Bound ' + reader.name + ' as ' + binding.alias + '. Choose New pipeline in this workspace.')
      go(edit ? 'pipelines' : 'workbench')
    })
  }

  const create = editable && input ? () => leave(() => {
    const { binding } = input
    const recipe = { ...exampleRecipe(binding.providerId, binding.version, binding.source?.format), bindings: [binding] }
    show({ subject: 'new:' + crypto.randomUUID(), baseVersion: 0, revision: 0, dirty: false,
      design: { name: '', description: '', readerId: binding.providerId, readerVersion: binding.version, recipe } })
    started.current = JSON.stringify(recipe, null, 2)
    setChanged(true)
    go('workbench/settings')
  }) : undefined

  function start(reader: Page['entries'][number]) {
    show({ subject: 'new:' + crypto.randomUUID(), baseVersion: 0, revision: 0, dirty: false,
      design: { name: '', description: '', readerId: reader.id, readerVersion: reader.version } })
    const initial = reader.connector && reader.connector !== 'CSV'
      ? JSON.stringify(exampleRecipe(reader.id, reader.version, reader.connector), null, 2) : ''
    setDefinition(initial)
    started.current = initial
    setChanged(true)
    setMessage('Using ' + reader.name + ' · version ' + reader.version)
    go('workbench/settings')
  }

  function reloadBinding(alias: string, input: File | string, merge: (value: string) => string) {
    void run(async () => {
      const text = typeof input === 'string' ? input : await readSample(input, typed?.bindings.find(b => b.alias === alias))
        .catch(() => { throw new RequestFailure(0, 'Check the file encoding and 256 KiB size limit.') })
      if (!text) throw new RequestFailure(0, 'Load a file or paste records for this range.')
      const combined = merge(text)
      if (new TextEncoder().encode(combined).length > 262144)
        throw new RequestFailure(0, 'The combined sample exceeds 256 KiB.')
      const draft = await settle()
      const parameters = await designInputs(draft, 'Preview')
      if (parameters === null || signal.aborted) return
      try {
        if (parameters) {
          // Sensitive drafts cannot use stored sample handles. Check just the replacement
          // against its pinned reader, even if the other inputs have no samples yet.
          const checked = await streamPreview(draft, {
            id: crypto.randomUUID(), sample: JSON.stringify({ [alias]: text }), target: alias,
            parameters, limit: 1000, resultLimit: 1,
          })
          if (!checked) return
          sampleIds.current.clear()
        } else {
          const handle = await client.supplySample(scope, draft, signal, { binding: alias, sample: text })
          sampleIds.current.set(alias, handle.id)
        }
        setSample(combined)
        outdate()
        setMessage('Loaded sample for ' + alias + '.')
      } catch (error) {
        if (error instanceof PreviewFailure)
          throw new RequestFailure(error.status, 'Kept the previous sample for ' + alias + '. ' + (error.issues[0]?.message ?? error.message))
        throw error
      }
    })
  }

  function bind(reader: Page['entries'][number]) {
    void run(async () => {
      const value = await composed()
      if (!value) throw new RequestFailure(0, 'Choose a typed processing definition first.')
      const next = exampleRecipe(reader.id, reader.version, reader.connector ?? 'CSV').bindings[0]
      if (!next) return
      let i = 2
      const names = [...value.bindings.map(b => b.alias), ...value.stages.map(s => s.name)]
      while (names.includes('Source' + i)) i++
      next.alias = 'Source' + i
      editDefinition(JSON.stringify({ ...value, bindings: [...value.bindings, next] }, null, 2))
      panel(key, { stage: -value.bindings.length - 1 })
      setSample('')
      setTab('sample')
      setMessage('Added ' + reader.name + ' as ' + next.alias + '. Check its fields, then supply a sample per alias.')
    })
  }

  /** Previewing and saving both read sample records. Without any, show where to add them. */
  function needsSample() {
    if (sample.trim()) return false
    setTab('sample')
    setMessage('')
    setFailure('Add sample records first. Paste them or load a file.')
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.results textarea')?.focus())
    return true
  }

  async function streamPreview(draft: Draft, input: Parameters<typeof client.previewEvents>[3]) {
    const controller = new AbortController()
    running.current = { id: input.id, controller }
    setProgress({ phase: 'starting', completed: 0, total: 0, read: 0, written: 0 })
    try {
      setActivity({ events: [], status: 'Preview running' })
      const result = await client.previewEvents(scope, draft, AbortSignal.any([signal, controller.signal]), input, event => {
        setProgress(event)
        setActivity(last => {
          const prior = last.events.at(-1)
          const replace = prior?.phase === event.phase && prior.stage === event.stage
          return { ...last, events: [...last.events.slice(-127, replace ? -1 : undefined), event] }
        })
      })
      setActivity(last => ({ ...last, counts: result.stageRows, status: 'Preview complete' }))
      return result
    } catch (error) {
      setActivity(last => ({ ...last, status: controller.signal.aborted ? 'Preview cancelled' : 'Preview failed' }))
      if (!controller.signal.aborted) throw error
      setMessage('Preview cancelled. The destination is unchanged.')
      return undefined
    } finally {
      running.current = undefined
      setProgress(undefined)
      setRuns(n => n + 1)
    }
  }

  function previewInput(file?: File, target?: string) {
    if (!limits || (!file && needsSample())) return
    void run(async () => {
      const id = crypto.randomUUID()
      let text = sample
      try {
        if (file) {
          text = await readSample(file, typed?.bindings.length === 1 ? typed.bindings[0] : undefined)
            .catch(() => { throw new RequestFailure(0, 'Check the file encoding and 256 KiB size limit.') })
        }
        const draft = await settle()
        const parameters = await designInputs(draft, 'Preview')
        if (parameters === null || signal.aborted) return
        const name = target ?? draft.design.recipe?.stages.at(-1)?.name ?? 'Output'
        const bindings = draft.design.recipe?.bindings
        const source = !parameters && !file && bindings?.length && bindings.every(b => sampleIds.current.has(b.alias))
          ? { sampleIds: Object.fromEntries(sampleIds.current) } : { sample: text }
        const result = await streamPreview(draft, { id, ...source, ...(parameters && { parameters }), target, ...limits })
        if (!result) return
        if (file) sampleIds.current.clear()
        setSample(text)
        setPreview({ id, name, sample: result, issues: result.issues, earlier: false })
        setTab('results')
      } catch (error) {
        if (file && preview?.sample && !preview.earlier && error instanceof RequestFailure) {
          setMessage('Reload failed. Showing the last accepted sample.')
          setFailure(error.message)
          return
        }
        // The issue names records, so the file that has them must be on the page.
        if (error instanceof RequestFailure && error.status === 404 && sampleIds.current.size)
          throw new RequestFailure(404, 'Sample unavailable. Reload the input samples and preview again.')
        if (error instanceof PreviewFailure) editSample(text)
        throw error
      }
    })
  }
  function cancelPreview() {
    if (!running.current) return
    const { id, controller } = running.current
    // A proxy can keep the stream open after this page leaves it, so Java is told as well. If that request is lost, the
    // preview still ends at its time limit and writes nothing.
    client.cancelPreview(scope, id, signal).catch(() => undefined)
    controller.abort()
  }

  function read(existing?: Page['entries'][number]) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setMessage('')
    setFailure('')
    setReading({ existing, value: { name: existing?.name ?? '', description: existing?.description ?? '',
      category: existing?.category ?? '', connector: existing?.connector ?? 'CSV' } })
  }
  function saveReader(input: ReaderSettings) {
    void run(async () => {
      const existing = reading?.existing
      const body = { ...input, kind: 'READER_PROVIDER' }
      if (existing) {
        const saved = await client.revise(scope, existing.id, existing.revision, body, signal)
        setMessage('Saved ' + saved.name + ' · v' + saved.version + '. Pipelines keep the version they already use.')
      } else {
        await client.register(scope, body, signal)
        setMessage('Reader registered. Choose Bind input to select its connection.')
      }
      setRefresh(n => n + 1)
      setReading(undefined)
    })
  }

  async function submit(submission: Submission, original?: Run, sensitive = false) {
    const pin = original ? 'repeat/' + original.id : submission.pipelineId + '/' + submission.version
    // An ambiguous delivery retains its key. Never cache sensitive values for a later click.
    pending.current.set(pin, sensitive ? { pipelineId: submission.pipelineId, version: submission.version,
      submissionKey: submission.submissionKey } : submission)
    try {
      const accepted = original
        ? await client.repeat(scope, original.id, { submissionKey: submission.submissionKey, parameters: submission.parameters }, signal)
        : await client.execute(scope, submission, signal)
      pending.current.delete(pin)
      setRuns(n => n + 1)
      setMessage('Run ' + accepted.id + ' accepted. See run history for progress.')
    } catch (error) {
      // Retry an uncertain delivery with the original key and body. A refused request can be edited.
      if (error instanceof RequestFailure && error.status >= 400 && error.status < 500) pending.current.delete(pin)
      throw error
    }
  }

  function repeat(original: Run) {
    const { pipelineId, pipelineVersion: version } = original
    if (!executable || busy || !pipelineId || !version || original.mode !== 'EXECUTION' || !original.endedAt) return
    void run(async () => {
      const retry = pending.current.get('repeat/' + original.id)
      const saved = await client.version(scope, pipelineId, version, signal)
      if (saved.id !== pipelineId || saved.version !== version) throw new RequestFailure(0, 'Check the original version before repeating.')
      setPromptRun({ title: saved.name + ' · v' + version, fields: retry?.parameters ? [] : declarations(saved.recipe),
        submission: retry ?? { pipelineId, version, submissionKey: crypto.randomUUID() }, original, retry: !!retry })
    })
  }

  function execute(item: Page['entries'][number]) {
    void run(async () => {
      await keep()
      const retry = pending.current.get(item.id + '/' + item.version)
      if (retry?.parameters) return submit(retry)
      const saved = await client.version(scope, item.id, item.version, signal)
      const fields = declarations(saved.recipe)
      const submission = retry ?? { pipelineId: item.id, version: item.version, submissionKey: crypto.randomUUID() }
      if (!fields.length) return submit(submission)
      setPromptRun({ title: saved.name + ' · v' + saved.version, fields, submission, retry: !!retry })
    })
  }

  function download(item: Entry) {
    void run(async () => {
      const bundle = await client.bundle(scope, item.id, item.version, signal)
      downloadFile(item.id + '-v' + item.version + '.json', JSON.stringify(bundle, null, 2), 'application/json')
    })
  }

  function reopen(draft: Draft) {
    void run(async () => {
      if (draft.revision > 0) await client.discard(scope, draft, signal)
      show(await client.open(scope, draft.subject, signal))
      setRefresh(n => n + 1)
    })
  }

  const current = processing(definition)
  const typed = current && typeof current !== 'string' ? current : undefined
  const target = stage < 0 ? typed?.bindings[-stage - 1]?.alias : typed?.stages[stage]?.name
  const rangeError = typed && rangeIssue(typed)
  const ready = !rangeError && !!(editable && edit && (edit.revision || changed) && !blocked)
  const canPreview = ready && !!limits
  const canSave = ready && (changed || !!edit?.dirty)
  const place = 'Namespace ' + context.namespace.name + ' · Editing in ' + context.workspace.name
  const atWorkbench = page === 'workbench' && !part
  const saved = edit?.baseVersion && edit.subject.startsWith('pipeline:') ? { id: edit.subject.slice(9), kind: 'PIPELINE', name: edit.design.name,
    description: edit.design.description, version: edit.baseVersion, revision: 0 } satisfies Entry : undefined
  const updateRecipe = (value: Recipe) => editDefinition(JSON.stringify(value, null, 2))
  function saveVersion() {
    openWindow(undefined)
    if (needsSample()) return
    void run(async () => {
      const draft = await settle()
      const parameters = await designInputs(draft, 'Save')
      if (parameters === null || signal.aborted) return
      const saved = await client.save(scope, draft, signal, sample, note || undefined, parameters)
      accept()
      show(saved)
      setRefresh(n => n + 1)
      setMessage('Saved version ' + saved.baseVersion + '.')
    })
  }
  const outcome = <>
    {inspecting ? message && <p className="notice" role="status">{message}</p>
      : <div role="status" className={message ? 'toast' : undefined}>{message && <><CheckCircleOutlined /><span>{message}</span></>}</div>}
    {failure && <div className="failure sticky" role="alert">{failure}</div>}
  </>
  const source = { workbench, scope, refresh, blocked, inspect }
  const records = <>
    {typed && typed.bindings.length > 1 && <BindingSamples recipe={typed} text={sample} disabled={busy}
      change={editSample} reload={reloadBinding} />}
    <label>{typed?.bindings[0]?.source?.format ?? 'CSV'} sample
      <textarea className="mono" rows={6} spellCheck={false} disabled={busy} value={sample} placeholder="Paste sample records"
        onChange={e => editSample(e.target.value)} /></label>
    <p className="hint">Up to 256 KiB. {limits && <>Preview reads up to {limits.limit} rows per input and shows up to {limits.resultLimit} rows. </>}Supply CSV for database samples and JSON for HTTP.
      For multiple inputs, use a JSON object with one string per alias.</p>
    <div className="row end">
      <label>Load sample file<input type="file" disabled={blocked || !limits} onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) previewInput(file)
      }} /></label>
      {(typed?.bindings.length ?? 1) === 1 &&
        <Button disabled={busy} onClick={() => {
          const example = exampleSample(typed?.bindings[0])
          if (example) editSample(example)
          else setFailure('Load a file or paste records for this range.')
        }}>Use example sample</Button>}
    </div>
  </>
  const checkPlan = () => run(async () => {
    const recipe = await composed()
    if (recipe) setInspection(await client.check(scope, recipe, signal))
  })
  const strip = <div className="previewStrip">
    <span className="state" role="status">{progress ? 'Preview running' : preview ? previewStatus(preview)
      : sample.trim() ? 'Sample ready to preview' : 'No sample yet'}</span>
    <Button size="small" type="text" icon={<WarningOutlined />} onClick={() => {
      setTab('issues')
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.results [role=tab][aria-selected=true]')?.focus())
    }}>Issues ({preview?.issues.length ?? 0})</Button>
    {typed && <Button size="small" icon={<SafetyCertificateOutlined />} disabled={busy} onClick={checkPlan}>Check plan</Button>}{typed && <HelpTip about="check" />}
    {target && <Button size="small" type="primary" icon={<PlayCircleOutlined />} aria-keyshortcuts="Control+Enter" disabled={!canPreview} onClick={() => previewInput(undefined, target)}>Preview stage</Button>}
  </div>
  const footer = <>
    {rangeError && <p className="failure" role="alert">{rangeError}</p>}
    {!limits && <p className="failure" role="alert">Open Configure pipeline and enter preview limits from 1 to 1,000.</p>}
    {inspection && <div className="checked"><p role="status">Plan checked · {inspection.shape}</p><Origins columns={inspection.columns} /></div>}
    <div className="applyBar"><span className={changed ? 'pending' : undefined}>{changed
      ? 'Unapplied changes · applied when you preview, save or move on' : <><CheckCircleOutlined /> Changes are applied to the draft</>}</span>
      <Button type="text" size="small" icon={<ReloadOutlined />} disabled={!changed || busy}
        onClick={() => show(drafts.find(d => d.subject === edit?.subject) ?? (edit?.revision ? edit : undefined))}>Revert changes</Button>
      <Button type="primary" size="small" icon={<CheckOutlined />} disabled={!changed || busy || !!rangeError} onClick={() => run(async () => { await settle(sample) })}>Apply to draft</Button></div>
  </>
  const results = <Results activity={activity} outcome={preview} progress={progress} cancel={cancelPreview} tab={tab} show={setTab} records={records} locate={locate} />

  return <Frame page={page} go={go} contexts={contexts} context={context} locked={blocked || !!leaving}
    scopeLocked={busy || !!leaving} name={access.currentData?.displayName}
    granted={access.currentData && granted} choose={choose} search={() => openWindow('search')} help={() => openWindow('help')}
    lesson={() => openWindow('lesson')} signOut={() => leave(() => endSession())}>
    <Navigator open={panelled === 'search' || panelled === 'help' ? panelled : undefined} show={openWindow} blocked={busy || paged || !!leaving}
      draft={edit} scope={scope} client={client} go={go}
      preview={canPreview ? () => { go('workbench'); previewInput(undefined, target) } : undefined}
      save={canSave ? () => openWindow('save') : undefined}
      jump={index => { go('workbench'); void run(async () => { await keep(); selectStage(index) }) }}
      inspect={inspect} />
    {(panelled === 'recipe' || panelled === 'bundle') && <ConfigurationVisualizer
      recipe={panelled === 'recipe' ? typed : undefined} close={() => openWindow(undefined)} />}
    <Lesson client={client} scope={scope} open={panelled === 'lesson'} close={() => openWindow(undefined)} />
    <LeaveDialog open={!!leaving} name={edit?.design.name ?? ''} stay={() => { opener.current = null; setLeaving(undefined) }}
      save={() => {
        const next = leaving?.go
        setLeaving(undefined)
        void run(async () => { await settle(); await next?.() })
      }}
      discard={() => {
        const next = leaving?.go
        setLeaving(undefined)
        void run(async () => { await next?.() })
      }} />
    {promptDesign && <RunParameters title={promptDesign.title} operation={promptDesign.operation} fields={promptDesign.fields}
      cancel={() => { setPromptDesign(undefined); promptDesign.resolve(null) }}
      submit={values => {
        setPromptDesign(undefined)
        promptDesign.resolve(values.map(({ stage, name, value }) => ({ stage, name, value: value ?? undefined })))
      }} />}
    {promptRun && <RunParameters original={promptRun.original} retry={promptRun.retry} title={promptRun.title} fields={promptRun.fields} cancel={() => setPromptRun(undefined)}
      submit={values => {
        setPromptRun(undefined)
        const parameters = values.map(p => ({ ...p, value: p.value ?? undefined }))
        const sensitive = promptRun.fields.some(p => p.sensitive)
        void run(() => submit(promptRun.retry && !sensitive ? promptRun.submission : { ...promptRun.submission, parameters }, promptRun.original, sensitive))
      }} />}
    <Dialog title="Save version" subtitle={edit && edit.design.name + ' · ' + (edit.baseVersion ? 'based on v' + edit.baseVersion : 'first version')}
      open={panelled === 'save'} close={() => openWindow(undefined)} footer={<>
        <Button onClick={() => openWindow(undefined)}>Cancel</Button><Button type="primary" onClick={saveVersion}>Save this version</Button></>}>
      <label>Version note<input id="version-note" maxLength={2000} value={note} onChange={e => setNote(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) saveVersion()
        }} /></label>
      <p className="hint">Saving applies your edits and checks the sample again. Saved versions never change.</p>
    </Dialog>
    <RunDetails detail={lastRun} close={() => setLastRun(undefined)} />
    <DefinitionWindow item={inspecting} close={() => { inspect(undefined); setFailure(''); setMessage('') }} outcome={inspecting && outcome}
      client={client} scope={scope} signal={signal} run={run} busy={busy}
      selected={stage} reuse={editable && typed && !paged ? async replace => {
        const recipe = await composed()
        if (!recipe) throw new RequestFailure(0, 'Open a typed pipeline first.')
        const next = replace(recipe)
        await client.check(scope, next, signal)
        updateRecipe(next)
        inspect(undefined)
        go('workbench')
        setMessage('Settings copied to ' + target + '. Preview before saving.')
      } : undefined}
      target={typed} bindView={editable && typed && !paged && granted.includes('BIND') ? async (item, version, alias) => {
        const recipe = await composed()
        if (!recipe) throw new RequestFailure(0, 'Open a typed pipeline first.')
        const next = await client.bindView(scope, recipe, item.id, version, signal, alias)
        updateRecipe(next)
        selectStage(next.stages.findIndex(s => s.viewId === item.id))
        inspect(undefined)
        go('workbench')
        setMessage('Bound ' + item.name + ' · v' + version + '.')
      } : undefined}
      published={publisher ? info => { setRefresh(n => n + 1); setMessage(info) } : undefined}
      revise={publisher && !paged ? item => { inspect(undefined); read(item) } : undefined}
      connect={editable && !paged ? item => { inspect(undefined); connect({ connector: item.connector ?? 'FILE', usage: item.endpoint?.usage ?? 'READ' }, item) } : undefined}
      download={granted.includes('INSPECT') ? download : undefined}
      probe={granted.includes('TEST_CONNECTION') ? (item, mode) => run(async () => {
        const result = await client.connection(scope, item.id, item.version, mode, signal)
        if (result.successful) setMessage(result.detail)
        else setFailure(result.detail)
      }) : undefined} />
    {!inspecting && outcome}
    {access.error && <p className="notice amber"><span>Unable to read your permissions.</span><Button onClick={access.refetch}>Retry permissions</Button></p>}
    {conflict && <div className="notice amber"><span>Someone saved a newer copy of this draft. Reload it, or keep your edits as a separate pipeline.</span>
      <Button disabled={busy} onClick={() => run(async () => { if (edit) show(await client.open(scope, edit.subject, signal)) })}>Reload draft</Button>
      <Button disabled={busy} onClick={() => run(async () => {
        const recipe = await composed()
        if (!edit) return
        show({ ...edit, subject: 'new:' + crypto.randomUUID(), revision: 0, baseVersion: 0, design: { ...edit.design, recipe, name: '' } })
        setChanged(true)
        go('workbench/settings')
      })}>Save as copy</Button></div>}
    {publisher && reading && <ReaderEditor busy={busy} existing={reading.existing} submit={saveReader} place={place}
      value={reading.value} change={value => setReading({ ...reading, value })}
      close={() => { setReading(undefined); setFailure(''); setMessage('') }} />}
    {editable && preparing && !connecting && <EditorPage title="Bind input" about="binding" subtitle={place}
      busy={busy} close={() => { setPreparing(undefined); setFailure(''); setMessage('') }} back="Back to Catalogue"
      save="Bind input" submit={() => prepareInput(preparing)}>
      <h2>{preparing.reader.name} · v{preparing.reader.version}</h2>
      <p>The source stage reads this input as SourceRows. Check its fields in the Workbench before previewing.</p>
      <ConnectionPicker name="SourceRows" format={preparing.reader.connector ?? 'CSV'} usage="READ"
        entries={connections} busy={busy} value={preparing.connection} change={connection => setPreparing({ ...preparing, connection })}
        create={() => connect({ connector: connectorFor(preparing.reader.connector ?? 'CSV'), usage: 'READ', target: { binding: 0 } })}
        edit={entry => connect({ connector: entry.connector ?? 'FILE', usage: 'READ', target: { binding: 0 } }, entry)} />
    </EditorPage>}
    {editable && connecting && <ConnectionEditor back={preparing ? 'Back to input' : page === 'workbench' ? 'Back to Workbench' : undefined}
      client={client} scope={scope} signal={signal} busy={busy} run={run} task={connecting} place={place}
      changed={settings => setConnecting({ ...connecting, settings })}
      report={(text, failed) => { setMessage(failed ? '' : text); setFailure(failed ? text : '') }}
      saved={connected} close={() => { setConnecting(undefined); setFailure(''); setMessage('') }} />}
    <div hidden={paged || !atWorkbench}>
      <PageHeading about="workbench" title={edit ? edit.design.name || 'New pipeline' : 'Workbench'}
        badge={edit && <span className={changed || edit.dirty ? 'badge amber' : 'badge'}>{(edit.baseVersion ? 'v' + edit.baseVersion : 'New') + (changed || edit.dirty ? ' · draft' : '')}</span>}
        description={edit ? undefined : 'Build, combine and validate data in one portable pipeline.'}>
        {!editable && access.currentData && <>
          <Button disabled title="Requires Editor, Publisher or Administrator" aria-keyshortcuts="Control+S">Save version</Button><HelpTip about="save" />
          <Button disabled title="Requires Editor, Publisher or Administrator" aria-keyshortcuts="Control+Enter">Preview stage</Button><HelpTip about="preview" />
        </>}
        {edit && <>
          {typed && <Button disabled={blocked} onClick={() => void run(async () => {
            await composed()
            openWindow('recipe')
          })}>Visualize</Button>}{typed && <HelpTip about="visualize" />}
          {saved && <Button icon={<HistoryOutlined />} disabled={blocked} onClick={() => inspect(saved)}>Versions</Button>}{saved && <HelpTip about="versions" />}
          <Button icon={<SaveOutlined />} aria-keyshortcuts="Control+S" disabled={!canSave} onClick={() => openWindow('save')}>Save version</Button><HelpTip about="save" />
          <span className="divider" aria-hidden="true" />
          {typed && <select aria-label="Execution engine" value={typed.engine} disabled={busy}
            onChange={e => updateRecipe({ ...typed, engine: e.target.value === 'duckdb' ? 'duckdb' : 'sqlite' })}>
            <option value="sqlite">SQLite</option><option value="duckdb">DuckDB</option></select>}{typed && <HelpTip about="engine" />}
          <Button type="primary" icon={<PlayCircleOutlined />} disabled={!canPreview} onClick={() => previewInput()}>Preview pipeline</Button><HelpTip about="preview" />
          {executable && saved && <Button icon={<SendOutlined />} disabled={blocked} onClick={() => execute(saved)}>Run saved version</Button>}{executable && saved && <HelpTip about="run" />}
        </>}
      </PageHeading>
      {!edit && <section className="card empty"><h2>{!editable ? 'Nothing to edit' : input ? 'Ready to build a pipeline' : 'Start or open a pipeline'}</h2>
        {editable ? <>
          <p>{input ? input.name + ' · v' + input.binding.version + ' is bound as ' + input.binding.alias + '.'
            : 'Create a connection and register a reader. In Catalogue, choose Bind input to add an input binding, then choose New pipeline.'}</p>
          <div className="row">
            <Button disabled={busy} onClick={() => connect({ connector: 'FILE', usage: 'READ' })}>New connection</Button>
            <Button disabled={busy || !publisher} title={!publisher ? 'Requires Publisher or Administrator' : undefined}
              onClick={() => { go('catalogue'); read() }}>New reader</Button>
            <Button disabled={busy} onClick={() => go('catalogue')}>Browse catalogue</Button>
            <Button type="primary" disabled={busy || !create} onClick={create}>New pipeline</Button>
          </div>
        </> : <p>Your role can inspect this namespace but not edit pipelines. Open Pipelines or Run history.</p>}
        <Button onClick={() => go('pipelines')}>Open a pipeline</Button></section>}
      {edit && <div className={'workbench' + (enlarged ? ' enlarged' : '')} style={{ '--browser': width + 'px' } as React.CSSProperties}>
        {!enlarged && <DataBrowser {...source} recipe={typed} selected={stage} bind={typed && !busy ? bind : undefined}
          select={index => run(async () => { await keep(); selectStage(index) })} />}
        <div className="workArea">
          {typed ? <StageEditor key={edit.subject} limits={limits} value={typed} busy={busy} update={updateRecipe} strip={strip} footer={footer} results={results}
            configure={() => go('workbench/settings')} format={<OutputFormat recipe={typed} busy={busy} update={updateRecipe} />}
            tools={{ client, scope, signal, run, enlarged, enlarge, selected: stage, select: selectStage, connections, changed, epoch, refresh, hold,
              held: () => !!composing.current, compose: composed,
              settle: async () => {
                const recipe = untouched() ? typed : (await settle()).design.recipe
                if (!recipe) throw new RequestFailure(0, 'Choose a typed processing definition first.')
                return recipe
              },
              connect: (target: ConnectionTarget, format, existing) => connect({ target, connector: connectorFor(format),
                usage: target === 'output' ? 'WRITE' : 'READ' }, existing) }} /> : <>
            <section className="card stages" aria-labelledby="stages-title">
              <div className="stagesHead"><h2 id="stages-title">Pipeline stages</h2>
                <Button disabled={busy} onClick={() => go('workbench/settings')}>Configure pipeline</Button></div>
              <p>{typeof current === 'string' ? 'The definition needs correcting before its stages can be shown.' : 'This pipeline copies its CSV input as text. Use typed stages to check, change or join fields.'}</p>
              {!definition && <div className="row"><Button type="primary" disabled={busy || !edit.design.readerId} onClick={() => {
                if (edit.design.readerId && edit.design.readerVersion) updateRecipe(exampleRecipe(edit.design.readerId, edit.design.readerVersion))
              }}>Use typed stages</Button></div>}
              {!definition && edit.design.readerId && edit.design.readerVersion && <ReaderVersion client={client} scope={scope} signal={signal}
                run={run} busy={busy} refresh={refresh} key={edit.design.readerId} id={edit.design.readerId} version={edit.design.readerVersion}
                use={(version, format) => {
                  const { readerId } = edit.design
                  setEdit({ ...edit, design: { ...edit.design, readerVersion: version } })
                  editDefinition(readerId && format !== 'CSV' ? JSON.stringify(exampleRecipe(readerId, version, format), null, 2) : '')
                }} />}
              {footer}
            </section>
            {results}
          </>}
        </div>
      </div>}
    </div>
    <div hidden={paged}>
      {!pages.some(p => p.path === page) && <Return go={go} />}
      {page === 'workbench' && part && (!pendingSettings || access.currentData || access.error) && (edit ? <PipelineSettings key={edit.subject} edit={edit} text={definition} change={editDefinition} busy={busy} place={place}
        rows={previewRows} changeRows={next => { setPreviewRows(next); outdate() }}
        name={next => { setChanged(true); setEdit({ ...edit, design: { ...edit.design, ...next } }) }}
        tools={{ held: () => !!composing.current, run, compose: composed }}
        apply={() => run(async () => { await settle(); go('workbench') })} close={() => go('workbench')}
        copy={edit.baseVersion > 0 && !changed ? () => {
          show({ ...edit, subject: 'new:' + crypto.randomUUID(), baseVersion: 0, revision: 0, dirty: false, design: { ...edit.design, name: '' } })
          setChanged(true)
        } : undefined}
        discard={edit.revision > 0 ? () => {
          if (window.confirm('Discard the workspace draft and open the last saved version?')) reopen(edit)
        } : undefined} /> : <Return go={go} />)}
      {page === 'catalogue' && <CataloguePage {...source} context={context} layout={layout} setLayout={setLayout}
        prepare={editable ? reader => { setFailure(''); setMessage(''); setPreparing({ reader }) } : undefined}
        start={editable ? item => leave(() => start(item)) : undefined} register={publisher ? () => read() : undefined} />}
      {page === 'pipelines' && <PipelinesPage {...source} viewBundle={() => openWindow('bundle')} context={context} active={edit?.subject} drafts={drafts}
        browse={editable ? () => go('catalogue') : undefined} create={create}
        lastRun={granted.includes('VIEW_HISTORY') ? id => run(async () => setLastRun(await client.snapshot(scope, id, signal))) : undefined}
        open={editable ? (subject, configure) => leave(async () => {
          show(await client.open(scope, subject, signal))
          go(configure ? 'workbench/settings' : 'workbench')
        }) : undefined}
        resume={editable ? draft => leave(() => { show(draft); go('workbench') }) : undefined}
        execute={executable ? execute : undefined} download={granted.includes('INSPECT') ? download : undefined}
        exchange={publisher ? close => <BundleExchange client={client} scope={scope} signal={signal} busy={blocked} run={run} close={close}
          imported={count => { setRefresh(n => n + 1); setMessage('Imported ' + count + ' versions.') }} /> : undefined} />}
      {page === 'connections' && <ConnectionsPage {...source} context={context} layout={panels?.connectionLayout ?? 'cards'}
        setLayout={connectionLayout => panel(key, { connectionLayout })}
        create={editable ? () => connect({ connector: 'FILE', usage: 'READ' }) : undefined}
        edit={editable ? item => connect({ connector: item.connector ?? 'FILE', usage: item.endpoint?.usage ?? 'READ' }, item) : undefined} />}
      {page === 'definitions' && <DefinitionsPage {...source} />}
      {page === 'runs' && (granted.includes('VIEW_HISTORY') ? <RunHistory key={runs} client={client} org={scope.org} ns={scope.ns} refresh={refresh}
        executable={executable} repeat={repeat} workbench={() => go('workbench')} /> : <PageHeading title="Run history" about="runs" description="Your role cannot view runs in this namespace." />)}
      {page === 'structure' && <StructurePage client={client} scope={scope} context={context} contexts={contexts} granted={granted} signal={signal}
        run={run} busy={blocked} reload={reload} open={choose} unsaved={changed && !untouched()}
        updated={(message, next) => {
          setMessage(message)
          select(next ?? key)
          switched.current = !!next
        }} />}
    </div>
  </Frame>
}

/** An unknown page, or pipeline settings without an open pipeline, leads back to the Workbench. */
function Return({ go }: { go: (path: string) => void }) {
  useEffect(() => go('workbench'), [go])
  return null
}
