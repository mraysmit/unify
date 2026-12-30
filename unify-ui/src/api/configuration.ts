import { z } from 'zod'
import type { components } from '../../target/generated/unify'
import type { Scope } from './client'

type Schema = components['schemas']
export type Selection = Scope & { ws: string }
export type Listing = Selection & {
  catalogue: boolean, q: string, kind: string, cursor: string, category: string, connector?: string
}

const structure = z.object({
  id: z.uuid(), org: z.uuid(), name: z.string(), description: z.string(), revision: z.number(),
  kind: z.enum(['NAMESPACE', 'ORGANISATION', 'WORKSPACE']),
}) satisfies z.ZodType<Schema['Structure']>
const preference = z.object({ layout: z.enum(['cards', 'list']), revision: z.number() })
const context = z.object({
  organisation: structure, namespace: structure, workspace: structure,
  layout: preference.shape.layout, preferenceRevision: z.number(), manageOrganisation: z.boolean(),
}) satisfies z.ZodType<Schema['Context']>
const text = z.string().nullish()
const endpoint = z.object({
  connector: z.string(), usage: z.string(), location: z.string(), credential: text,
  connectTimeoutMs: z.number().nullish(), readTimeoutMs: z.number().nullish(),
  headers: z.array(z.string()).nullish(),
})
export type Endpoint = z.infer<typeof endpoint>
const runStatus = z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'ABANDONED'])
const pipeline = z.object({
  inputs: z.array(z.string()), stageCount: z.int(), outputFormat: z.string(), engine: z.string(),
  lastRun: z.object({
    id: z.uuid(), mode: z.enum(['EXECUTION', 'PREVIEW']), status: runStatus, pipelineVersion: z.int(), submittedAt: z.string(),
  }).nullish(),
})
const entry = z.object({
  id: z.uuid(), kind: z.string(), name: z.string(), description: z.string(),
  version: z.number(), category: z.string().nullish(), connector: z.string().nullish(), endpoint: endpoint.nullish(),
})
const page = z.object({
  entries: z.array(entry.extend({ revision: z.number(), pipeline: pipeline.nullish() })),
  next: z.string().nullish(), total: z.number(), categoryTotals: z.record(z.string(), z.int().nonnegative()).optional(),
})
export const cataloguePageSize = 50
export const types = ['STRING', 'INT32', 'DOUBLE', 'BOOLEAN', 'DATE', 'TIME', 'LOCAL_DATETIME'] as const
const logical = z.enum(types)
const field = z.strictObject({ name: z.string(), type: logical, nullable: z.boolean() })
const pin = z.strictObject({ id: z.uuid(), version: z.int().positive() })
/** A saved connection and its file, table, source query or HTTP request path. */
const parameters = z.array(z.strictObject({
  name: z.string(), type: logical, value: z.string().nullish(), sensitive: z.boolean().optional(),
}).refine(p => !p.sensitive || p.value == null, 'Sensitive parameters cannot have defaults')).nullish()
const choice = pin.extend({ resource: text, query: z.strictObject({ statement: z.string(), parameters }).nullish() })
export type ConnectionPin = z.infer<typeof choice>
export const databases = ['H2', 'SQLITE', 'ORACLE', 'SQLSERVER'] as const
export const connectors = ['FILE', ...databases, 'HTTP_JSON'] as const
export type ConnectionSettings = { name: string, description: string, endpoint: Endpoint }
export const formats = ['CSV', 'JSON', 'XML', ...databases, 'HTTP_JSON'] as const
export const csvEncodings = ['UTF-8', 'ISO-8859-1', 'windows-1252', 'UTF-16LE', 'UTF-16BE'] as const
const connector = z.strictObject({
  encoding: z.enum(csvEncodings).nullish(),
  format: z.enum(formats), first: z.int().nullish(), last: z.int().nullish(), headerRecord: z.int().nullish(),
  skipBlank: z.boolean().nullish(), delimiter: z.string().nullish(), quote: z.string().nullish(),
  nullToken: z.string().nullish(), separator: z.string().nullish(), member: z.string().nullish(),
  root: z.string().nullish(), row: z.string().nullish(), namespace: z.string().nullish(),
  indented: z.boolean().nullish(), replace: z.boolean().nullish(),
})
const binding = z.strictObject({
  displayName: text,
  alias: z.string(), providerId: z.uuid(), version: z.number().int().positive(), fields: z.array(field), source: connector.nullish(),
  connection: choice.nullish(),
})
const stage = z.strictObject({
  displayName: text,
  kind: z.enum(['TRANSFORMATION', 'JOIN', 'SQL', 'VALIDATION', 'OUTPUT']),
  name: z.string(), inputs: z.array(z.string()), statement: z.string(),
  rejectInvalid: z.boolean().default(false), viewId: z.uuid().nullish(), viewVersion: z.number().int().nullish(),
  parameters,
  expectedSchema: z.array(field).nullish(),
  relationship: z.enum(['ONE_TO_ONE', 'ONE_TO_MANY', 'MANY_TO_ONE']).nullish(),
})
const form = z.object({
  join: z.enum(['INNER', 'LEFT', 'RIGHT', 'FULL']).nullish(), left: z.string().nullish(), right: z.string().nullish(),
  keys: z.array(z.object({ left: z.string(), right: z.string() })).nullish(),
  fields: z.array(z.object({
    name: z.string(), input: z.string().nullish(), column: z.string().nullish(), expression: z.string().nullish(),
    operations: z.array(z.object({
      kind: z.enum(['TRIM', 'LOWER', 'UPPER', 'EMPTY_TO_NULL', 'TO_DOUBLE', 'DEFAULT']), value: z.string().nullish(),
    })).nullish(),
  })).nullish(),
  rules: z.array(z.object({
    kind: z.enum(['REQUIRED', 'NOT_EMPTY', 'MIN', 'MAX', 'MIN_LENGTH', 'MAX_LENGTH', 'ONE_OF', 'EXPRESSION']),
    column: z.string().nullish(), values: z.array(z.string()).nullish(),
  })).nullish(),
  filter: z.string().nullish(), order: z.string().nullish(),
})
const outline = z.object({ datasets: z.array(z.object({ alias: z.string(), fields: z.array(field) })), form: form.nullish(),
  result: z.array(field).nullish(), problem: z.string().nullish() })
const composed = z.object({ statement: z.string(), inputs: z.array(z.string()), form: form.nullish() })
export type StageForm = z.infer<typeof form>
export type Outline = z.infer<typeof outline>
export const recipe = z.strictObject({
  engine: z.enum(['sqlite', 'duckdb']), bindings: z.array(binding), stages: z.array(stage), output: connector.nullish(),
  outputConnection: choice.nullish(),
})
export type Recipe = z.infer<typeof recipe>
type Composition = { recipe: Recipe, position: number, kind: Recipe['stages'][number]['kind'], inputs: string[], form?: StageForm }
export const bundleFile = z.strictObject({
  formatVersion: z.literal(1), root: pin, resources: z.array(z.strictObject({
    pin, kind: z.string(), name: z.string(), description: z.string(), category: z.string(),
    connector: z.string(), recipe: recipe.nullish(), viewIndex: z.int().nullish(), dependencies: z.array(pin),
    endpoint: endpoint.nullish(),
  })).min(1).max(256),
})
export type Bundle = z.infer<typeof bundleFile>
const report = z.object({ root: pin, versions: z.int(), conflicts: z.array(z.uuid()), imported: z.record(z.string(), z.uuid()) })
const probe = z.object({ operation: z.string(), successful: z.boolean(), detail: z.string() })
const origin = z.object({ alias: z.string(), providerId: z.uuid(), version: z.number(), column: z.string() })
const lineage = z.array(field.extend({ origins: z.array(origin) }))
const inspection = z.object({ shape: z.string(), columns: lineage })
export type Inspection = z.infer<typeof inspection>
const design = z.object({
  recipe: recipe.nullish(),
  name: z.string(), description: z.string(), readerId: z.uuid().nullish(), readerVersion: z.number().nullish(),
})
const draft = z.object({
  subject: z.string(), revision: z.number(), baseVersion: z.number(), dirty: z.boolean(), design,
})
const version = entry.extend({ viewIndex: z.int().nonnegative().nullish(), recipe: recipe.nullish(), createdBy: z.string(), createdAt: z.string() })
/** Record numbers count from 1 in the sample and leave out the header. */
const sourceRecords = z.array(z.object({ alias: z.string(), records: z.array(z.int()) }))
const previewIssue = z.object({ severity: z.enum(['ERROR', 'WARNING']), stage: text, message: z.string(), records: sourceRecords })
export type PreviewIssue = z.infer<typeof previewIssue>
const cells = z.array(z.array(z.string().nullable()))
const sample = z.object({
  sources: z.array(z.object({ alias: z.string(), columns: z.array(z.string()), rows: cells, records: z.array(z.int()), capped: z.boolean() })),
  origins: z.array(z.object({ sources: sourceRecords, partial: z.boolean() })), issues: z.array(previewIssue),
  joins: z.array(z.object({ stage: z.string(), left: z.string(), leftRecords: z.int(), leftUnmatched: z.int(),
    right: z.string(), rightRecords: z.int(), rightUnmatched: z.int(), reported: z.int() })),
  columns: z.array(z.string()), rows: cells,
  engine: z.string().optional(), lineage: lineage.optional(), stageRows: z.record(z.string(), z.number()).optional(),
  limit: z.number(), limitReached: z.boolean(), csv: z.string().nullish(),
  format: z.string().optional(), prepared: z.string().nullish(), preparedBase64: z.string().nullish(),
  skipped: z.number().optional(), engineVersion: z.string(),
})
const preview = z.object({ id: z.uuid(), sample })
const run = z.object({
  id: z.uuid(), mode: z.enum(['EXECUTION', 'PREVIEW']), pipelineId: z.uuid().nullish(),
  pipelineName: z.string().nullish(), repeatOf: z.uuid().nullish(),
  stageRows: sample.shape.stageRows, joins: sample.shape.joins.optional(),
  pipelineVersion: z.number().nullish(), readerId: z.uuid(), readerVersion: z.number(),
  actor: z.string(), status: runStatus,
  cancelRequested: z.boolean(), destination: z.enum(['NOT_STARTED', 'COMMITTED', 'UNKNOWN']),
  engine: z.string(), engineVersion: z.string().nullish(), recordsRead: z.number(), recordsWritten: z.number(),
  outputFormat: z.string().optional(), skipped: z.number().optional(), replaces: z.boolean().optional(), phase: z.string().nullish(), outputName: text,
  rejected: z.number(), issue: z.string().nullish(), submittedAt: z.string(), startedAt: z.string().nullish(), endedAt: z.string().nullish(),
})
export type Run = z.infer<typeof run>
export type Sample = z.infer<typeof sample>
type PreviewSource = Pick<Submission, 'parameters'> & (
  | { sample: string, sampleId?: never, sampleIds?: never }
  | { sampleId: string, sample?: never, sampleIds?: never }
  | { sampleIds: Record<string, string>, sample?: never, sampleId?: never }
)
export type HistoryFilters = { pipelineId?: string, status?: Run['status'], from?: string, to?: string, limit?: number }
export type Submission = Required<Omit<Schema['ExecutionInput'], 'parameters'>> & Pick<Schema['ExecutionInput'], 'parameters'>
const problem = z.object({ title: z.string(), code: z.string(), correlationId: z.uuid(),
  issues: z.array(z.object({ location: z.string(), message: z.string() })).nullish() })
/** The stage being worked on, and how many sources and stages are complete. */
const progress = z.object({ phase: z.string(), stage: text, completed: z.int(), total: z.int(), read: z.number(), written: z.number() })
export type Progress = z.infer<typeof progress>
const previewEvent = z.union([z.object({ progress }), z.object({ preview }),
  z.object({ problem: problem.extend({ status: z.number() }) })])
const revision = z.object({ version: z.int(), createdBy: z.string(), createdAt: z.string(), note: z.string().nullish() })
const grant = z.object({ id: z.uuid(), group: z.string(), role: z.string(), ns: z.uuid().nullish() })
export type Grant = z.infer<typeof grant>
export type Revision = z.infer<typeof revision>
export type Version = z.infer<typeof version>
export type Context = z.infer<typeof context>
export type Structure = z.infer<typeof structure>
export type Page = z.infer<typeof page>
export type Draft = z.infer<typeof draft>
export type Design = z.infer<typeof design>

export class RequestFailure extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

/** The sample stopped at a source or stage. The results card shows the issues beside the pipeline. */
export class PreviewFailure extends RequestFailure {
  constructor(status: number, message: string, readonly issues: PreviewIssue[]) { super(status, message) }
}

function refused(status: number, value?: z.infer<typeof problem>) {
  if (value?.code === 'invalid-sample' && value.issues?.length) {
    return new PreviewFailure(status, value.title, value.issues.map(({ location, message }) =>
      ({ severity: 'ERROR', stage: location === 'sample' ? null : location, message, records: [] })))
  }
  return new RequestFailure(status, value?.title ?? 'Unable to complete the request.')
}

export function configuration(authorize: () => string, lostAccess: (status: number) => void) {
  async function send<T>(parser: z.ZodType<T>, path: string, signal: AbortSignal,
                         method = 'GET', payload?: unknown, revision?: number) {
    const headers = new Headers({ Authorization: 'Bearer ' + authorize() })
    if (payload !== undefined) headers.set('Content-Type', 'application/json')
    if (revision !== undefined) headers.set('If-Match', '"' + revision + '"')
    const response = await fetch(new URL('/api/v1/' + path, location.origin), {
      method, signal, headers, body: JSON.stringify(payload), redirect: 'error', cache: 'no-store',
    })
    const body: unknown = await response.json().catch(() => null)
    signal.throwIfAborted()
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) lostAccess(response.status)
      throw refused(response.status, problem.safeParse(body).data)
    }
    return parser.parse(body)
  }

  async function stream(route: string, signal: AbortSignal, receive: (value: unknown) => void, payload?: unknown) {
    const path = '/api/v1/' + route
    const response = await fetch(new URL(path, location.origin), {
      headers: { Authorization: 'Bearer ' + authorize(), Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      method: payload ? 'POST' : 'GET', body: JSON.stringify(payload),
      signal, redirect: 'error', cache: 'no-store',
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined)
      signal.throwIfAborted()
      if (response.status === 401 || response.status === 403) lostAccess(response.status)
      throw new RequestFailure(response.status, 'Progress stream unavailable')
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let pending = ''
    try {
      while (true) {
        const part = await reader.read()
        signal.throwIfAborted()
        if (part.done) return
        pending += decoder.decode(part.value, { stream: true })
        const lines = pending.split('\n')
        pending = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data:')) continue
          signal.throwIfAborted()
          receive(JSON.parse(line.slice(5)))
        }
      }
    } finally {
      await reader.cancel()
    }
  }

  const root = (s: Scope) => 'orgs/' + s.org + '/namespaces/' + s.ns
  const itemPath = (item: Structure) => 'orgs/' + item.org + '/structure/' + item.kind + '/' + item.id
  const workspace = (s: Selection) => root(s) + '/workspaces/' + s.ws
  const subject = (s: Selection, key: string) => workspace(s) + '/drafts/' + encodeURIComponent(key)
  async function definitions(s: Scope, kind: 'CONNECTION' | 'PIPELINE' | 'VIEW', signal: AbortSignal) {
    const entries: Page['entries'] = []
    let cursor: string | null | undefined
    do {
      const query = new URLSearchParams({ kind, limit: '200' })
      if (cursor) query.set('cursor', cursor)
      const result = await send(page, root(s) + '/definitions?' + query, signal)
      entries.push(...result.entries)
      cursor = result.next
    } while (cursor)
    return entries
  }

  return {
    bundle: (s: Scope, id: string, version: number, signal: AbortSignal) =>
      send(bundleFile, root(s) + '/definitions/' + id + '/versions/' + version + '/bundle', signal),
    exchange: (s: Scope, action: 'inspect' | 'import', bundle: Bundle, names: Record<string, string>, signal: AbortSignal) =>
      send(report, root(s) + '/bundles/' + action, signal, 'POST', { bundle, names }),
    connection: (s: Scope, id: string, version: number, mode: 'validate' | 'test' | 'get', signal: AbortSignal) =>
      send(probe, root(s) + '/providers/' + id + '/versions/' + version +
        '/connection?live=' + (mode !== 'validate') + '&get=' + (mode === 'get'), signal, 'POST'),
    connections: (s: Scope, signal: AbortSignal) => definitions(s, 'CONNECTION', signal),
    views: (s: Scope, signal: AbortSignal) => definitions(s, 'VIEW', signal),
    pipelines: (s: Scope, signal: AbortSignal) => definitions(s, 'PIPELINE', signal),
    checkConnection: (s: Scope, settings: ConnectionSettings, mode: 'validate' | 'test' | 'get', signal: AbortSignal) =>
      send(probe, root(s) + '/connections/check?live=' + (mode !== 'validate') + '&get=' + (mode === 'get'), signal, 'POST', settings),
    saveConnection: (s: Scope, settings: ConnectionSettings, signal: AbortSignal, existing?: ConnectionPin) =>
      existing ? send(version, root(s) + '/connections/' + existing.id, signal, 'PUT', settings, existing.version)
        : send(version, root(s) + '/connections', signal, 'POST', settings),
    contexts: (signal: AbortSignal) => send(z.array(context).min(1), 'contexts', signal),
    listing: (s: Listing, signal: AbortSignal) => {
      const query = new URLSearchParams({ q: s.q, kind: s.kind, limit: s.catalogue ? String(cataloguePageSize) : '24', category: s.category })
      if (s.catalogue && s.connector) query.set('connector', s.connector)
      if (s.cursor) query.set('cursor', s.cursor)
      return send(page, root(s) + (s.catalogue ? '/catalogue?' : '/definitions?') + query, signal)
    },
    prefer: (s: Selection, layout: Context['layout'], revision: number, signal: AbortSignal) =>
      send(preference, workspace(s) + '/preferences', signal, 'PUT', { layout }, revision),
    create: (org: string, input: Schema['StructureInput'], signal: AbortSignal) =>
      send(structure, 'orgs/' + org + '/structure', signal, 'POST', input),
    renameStructure: (item: Structure, name: string, description: string, signal: AbortSignal) =>
      send(structure, itemPath(item), signal, 'PUT', { kind: item.kind, name, description }, item.revision),
    removeStructure: (item: Structure, signal: AbortSignal) =>
      send(structure, itemPath(item), signal, 'DELETE', undefined, item.revision),
    register: (s: Scope, input: Schema['ProviderInput'], signal: AbortSignal) =>
      send(version, root(s) + '/providers', signal, 'POST', input),
    revise: (s: Scope, id: string, revision: number, input: Schema['ProviderInput'], signal: AbortSignal) =>
      send(version, root(s) + '/providers/' + id, signal, 'PUT', input, revision),
    drafts: (s: Selection, signal: AbortSignal) => send(z.array(draft), workspace(s) + '/drafts', signal),
    open: (s: Selection, key: string, signal: AbortSignal) => send(draft, subject(s, key), signal),
    apply: (s: Selection, edit: Draft, signal: AbortSignal, sample?: string) =>
      send(draft, subject(s, edit.subject), signal, 'PUT', {
        baseVersion: edit.baseVersion, design: edit.design, sample,
      }, edit.revision),
    save: (s: Selection, edit: Draft, signal: AbortSignal, sample: string, note?: string, parameters?: Submission['parameters']) =>
      send(draft, subject(s, edit.subject) + '/versions', signal, 'POST', { sample, note, parameters }, edit.revision),
    rewire: (s: Scope, value: Recipe, stage: string, before: string, after: string, signal: AbortSignal) =>
      send(z.object({ after: z.string() }), root(s) + '/plans/rename', signal, 'POST',
        { recipe: value, stage, before, after }),
    outline: (s: Scope, value: Recipe, position: number, signal: AbortSignal) =>
      send(outline, root(s) + '/plans/outline', signal, 'POST', { recipe: value, position }),
    bindView: (s: Scope, value: Recipe, viewId: string, version: number, signal: AbortSignal, input?: string) =>
      send(recipe, root(s) + '/plans/bind-view', signal, 'POST', { recipe: value, viewId, version, input }),
    compose: (s: Scope, input: Composition, signal: AbortSignal) =>
      send(composed, root(s) + '/plans/compose', signal, 'POST', input),
    positions: (s: Scope, signal: AbortSignal, input?: { csv: string, alias: string, format: string }) =>
      send(z.object({ csv: z.string(), preview: sample }), root(s) + '/lessons/positions', signal, 'POST', input ?? {}),
    lesson: (s: Scope, signal: AbortSignal, csv?: string) =>
      send(z.object({ csv: z.string(), preview: sample }), root(s) + '/lessons/holdings', signal, 'POST', { csv }),
    rename: (s: Scope, value: Recipe, before: string, after: string, signal: AbortSignal) =>
      send(recipe, root(s) + '/plans/rename-result', signal, 'POST', { recipe: value, before, after }),
    versions: (s: Scope, id: string, signal: AbortSignal, before?: number) =>
      send(z.array(revision), root(s) + '/definitions/' + id + '/versions' + (before ? '?before=' + before : ''), signal),
    version: (s: Scope, id: string, v: number, signal: AbortSignal) =>
      send(version, root(s) + '/definitions/' + id + '/versions/' + v, signal),
    publish: (s: Scope, input: Schema['ViewInput'], signal: AbortSignal) =>
      send(z.object({ id: z.uuid(), version: z.int() }), root(s) + '/views', signal, 'POST', input),
    grants: (s: Scope, signal: AbortSignal) =>
      send(z.array(grant), 'orgs/' + s.org + '/grants?namespace=' + s.ns, signal),
    grant: (s: Scope, group: string, role: string, signal: AbortSignal) =>
      send(grant, 'orgs/' + s.org + '/grants?namespace=' + s.ns, signal, 'POST', { group, role }),
    revoke: (s: Scope, id: string, signal: AbortSignal) =>
      send(grant, 'orgs/' + s.org + '/grants/' + id + '?namespace=' + s.ns, signal, 'DELETE'),
    check: (s: Scope, recipe: Recipe, signal: AbortSignal) =>
      send(inspection, root(s) + '/plans/check', signal, 'POST', { recipe }),
    supplySample: (s: Selection, edit: Draft, signal: AbortSignal, sample: string | ({ binding: string, sample: string } & Pick<Submission, 'parameters'>)) =>
      send(z.object({ id: z.uuid(), revision: z.int() }), workspace(s) + '/samples', signal, 'POST', {
        subject: edit.subject, revision: edit.revision, ...(typeof sample === 'string' ? { sample } : sample),
      } satisfies Schema['SampleInput']),
    clearSamples: (s: Selection, signal: AbortSignal) =>
      send(z.null(), workspace(s) + '/samples', signal, 'DELETE'),
    preview: (s: Selection, edit: Draft, signal: AbortSignal, source: string | PreviewSource, limit?: number, resultLimit?: number) =>
      send(preview, workspace(s) + '/previews', signal, 'POST', {
        subject: edit.subject, revision: edit.revision, ...(typeof source === 'string' ? { sample: source } : source), limit, resultLimit,
      } satisfies Schema['PreviewInput']),
    execute: (s: Scope, input: Submission, signal: AbortSignal) =>
      send(run, root(s) + '/executions', signal, 'POST', input),
    cancel: (s: Scope, id: string, signal: AbortSignal) =>
      send(run, root(s) + '/runs/' + id + '/cancel', signal, 'POST'),
    repeat: (s: Scope, id: string, input: Pick<Submission, 'submissionKey' | 'parameters'>, signal: AbortSignal) =>
      send(run, root(s) + '/runs/' + id + '/repeat', signal, 'POST', input satisfies Schema['RepeatInput']),
    history: (s: Scope, signal: AbortSignal, before?: string, filters: HistoryFilters = {}) => {
      const query = new URLSearchParams()
      for (const [name, value] of Object.entries({ ...filters, before })) {
        if (value !== undefined) query.set(name, String(value))
      }
      return send(z.array(run), root(s) + '/runs' + (query.size ? '?' + query.toString() : ''), signal)
    },
    snapshot: (s: Scope, id: string, signal: AbortSignal) => send(run, root(s) + '/runs/' + id, signal),
    events: (s: Scope, id: string, signal: AbortSignal, receive: (value: Run) => void) =>
      stream(root(s) + '/runs/' + id + '/events', signal, data => {
        const value = run.parse(data)
        if (value.id !== id) throw Error('Unexpected run')
        receive(value)
      }),
    /** The caller chooses the ID, so that it can cancel before the first event arrives. */
    async previewEvents(s: Selection, edit: Draft, signal: AbortSignal, input: PreviewSource & { id: string, target?: string, limit?: number, resultLimit?: number },
                        receive: (event: Progress) => void) {
      let result: Sample | undefined
      await stream(workspace(s) + '/preview-events', signal, data => {
        const event = previewEvent.parse(data)
        if ('problem' in event) {
          const { status } = event.problem
          if (status === 401 || status === 403) lostAccess(status)
          throw refused(status, event.problem)
        }
        if ('preview' in event) result = event.preview.sample
        else receive(event.progress)
      }, { subject: edit.subject, revision: edit.revision, ...input } satisfies Schema['StagePreview'])
      if (!result) throw Error('Incomplete preview')
      return result
    },
    cancelPreview: (s: Selection, id: string, signal: AbortSignal) =>
      send(z.null(), workspace(s) + '/previews/' + id + '/cancel', signal, 'POST'),
    discard: (s: Selection, edit: Draft, signal: AbortSignal) =>
      send(draft, subject(s, edit.subject), signal, 'DELETE', undefined, edit.revision),
  }
}
