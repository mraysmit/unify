import { z } from 'zod'
import type { components } from '../../target/generated/unify'
import type { Scope } from './client'

type Schema = components['schemas']
export type Selection = Scope & { ws: string }
export type Listing = Selection & {
  catalogue: boolean, q: string, kind: string, cursor: string, category: string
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
const entry = z.object({
  id: z.uuid(), kind: z.string(), name: z.string(), description: z.string(),
  version: z.number(), category: z.string().nullish(), connector: z.string().nullish(),
})
const page = z.object({ entries: z.array(entry), next: z.string().nullish(), total: z.number() })
const logical = z.enum(['STRING', 'INT32', 'DOUBLE', 'BOOLEAN', 'DATE', 'TIME', 'LOCAL_DATETIME'])
const field = z.strictObject({ name: z.string(), type: logical, nullable: z.boolean() })
export const formats = ['CSV', 'JSON', 'XML', 'H2', 'SQLITE', 'HTTP_JSON'] as const
const connector = z.strictObject({
  format: z.enum(formats), first: z.int().nullish(), last: z.int().nullish(), headerRecord: z.int().nullish(),
  skipBlank: z.boolean().nullish(), delimiter: z.string().nullish(), quote: z.string().nullish(),
  nullToken: z.string().nullish(), separator: z.string().nullish(), member: z.string().nullish(),
  root: z.string().nullish(), row: z.string().nullish(), namespace: z.string().nullish(),
  indented: z.boolean().nullish(), replace: z.boolean().nullish(),
})
const binding = z.strictObject({
  alias: z.string(), providerId: z.uuid(), version: z.number().int().positive(), fields: z.array(field), source: connector.nullish(),
})
const stage = z.strictObject({
  kind: z.enum(['TRANSFORMATION', 'JOIN', 'SQL', 'VALIDATION', 'OUTPUT']),
  name: z.string(), inputs: z.array(z.string()), statement: z.string(),
  rejectInvalid: z.boolean().default(false), viewId: z.uuid().nullish(), viewVersion: z.number().int().nullish(),
})
export const recipe = z.strictObject({
  engine: z.enum(['sqlite', 'duckdb']), bindings: z.array(binding), stages: z.array(stage), output: connector.nullish(),
})
export type Recipe = z.infer<typeof recipe>
const pin = z.strictObject({ id: z.uuid(), version: z.int().positive() })
export const bundleFile = z.strictObject({
  formatVersion: z.literal(1), root: pin, resources: z.array(z.strictObject({
    pin, kind: z.string(), name: z.string(), description: z.string(), category: z.string(),
    connector: z.string(), recipe: recipe.nullish(), viewIndex: z.int().nullish(), dependencies: z.array(pin),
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
const version = entry.extend({ recipe: recipe.nullish(), createdBy: z.string(), createdAt: z.string() })
const sample = z.object({
  columns: z.array(z.string()), rows: z.array(z.array(z.string().nullable())),
  engine: z.string().optional(), lineage: lineage.optional(), stageRows: z.record(z.string(), z.number()).optional(),
  limit: z.number(), limitReached: z.boolean(), csv: z.string().nullish(),
  format: z.string().optional(), prepared: z.string().nullish(), skipped: z.number().optional(), engineVersion: z.string(),
})
const preview = z.object({ id: z.uuid(), sample })
const run = z.object({
  id: z.uuid(), mode: z.enum(['EXECUTION', 'PREVIEW']), pipelineId: z.uuid().nullish(),
  pipelineVersion: z.number().nullish(), readerId: z.uuid(), readerVersion: z.number(),
  actor: z.string(), status: z.enum(['QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED', 'ABANDONED']),
  cancelRequested: z.boolean(), destination: z.enum(['NOT_STARTED', 'COMMITTED', 'UNKNOWN']),
  engine: z.string(), engineVersion: z.string().nullish(), recordsRead: z.number(), recordsWritten: z.number(),
  outputFormat: z.string().optional(), skipped: z.number().optional(), replaces: z.boolean().optional(), phase: z.string().nullish(),
  rejected: z.number(), issue: z.string().nullish(), submittedAt: z.string(), startedAt: z.string().nullish(), endedAt: z.string().nullish(),
})
export type Run = z.infer<typeof run>
export type Sample = z.infer<typeof sample>
export type Submission = Required<Schema['ExecutionInput']>
const problem = z.object({ title: z.string(), code: z.string(), correlationId: z.uuid() })
const progress = z.object({ phase: z.string(), read: z.number(), written: z.number() })
export type Progress = z.infer<typeof progress>
const previewEvent = z.union([z.object({ progress }), z.object({ preview }),
  z.object({ problem: problem.extend({ status: z.number() }) })])
const revision = z.object({ version: z.int(), createdBy: z.string(), createdAt: z.string(), note: z.string().nullish() })
const grant = z.object({ id: z.uuid(), group: z.string(), role: z.string(), ns: z.uuid().nullish() })
export type Grant = z.infer<typeof grant>
export type Revision = z.infer<typeof revision>
export type Version = z.infer<typeof version>
export type Context = z.infer<typeof context>
export type Page = z.infer<typeof page>
export type Draft = z.infer<typeof draft>
export type Design = z.infer<typeof design>

export class RequestFailure extends Error {
  constructor(readonly status: number, message: string) { super(message) }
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
      const failure = problem.safeParse(body)
      throw new RequestFailure(response.status, failure.data?.title ?? 'Unable to complete the request.')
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
  const workspace = (s: Selection) => root(s) + '/workspaces/' + s.ws
  const subject = (s: Selection, key: string) => workspace(s) + '/drafts/' + encodeURIComponent(key)
  return {
    bundle: (s: Scope, id: string, version: number, signal: AbortSignal) =>
      send(bundleFile, root(s) + '/definitions/' + id + '/versions/' + version + '/bundle', signal),
    exchange: (s: Scope, action: 'inspect' | 'import', bundle: Bundle, names: Record<string, string>, signal: AbortSignal) =>
      send(report, root(s) + '/bundles/' + action, signal, 'POST', { bundle, names }),
    connection: (s: Scope, id: string, version: number, mode: 'validate' | 'test' | 'get', signal: AbortSignal) =>
      send(probe, root(s) + '/providers/' + id + '/versions/' + version +
        '/connection?live=' + (mode !== 'validate') + '&get=' + (mode === 'get'), signal, 'POST'),
    contexts: (signal: AbortSignal) => send(z.array(context).min(1), 'contexts', signal),
    listing: (s: Listing, signal: AbortSignal) => {
      const query = new URLSearchParams({ q: s.q, kind: s.kind, limit: '24', category: s.category })
      if (s.cursor) query.set('cursor', s.cursor)
      return send(page, root(s) + (s.catalogue ? '/catalogue?' : '/definitions?') + query, signal)
    },
    prefer: (s: Selection, layout: Context['layout'], revision: number, signal: AbortSignal) =>
      send(preference, workspace(s) + '/preferences', signal, 'PUT', { layout }, revision),
    create: (org: string, input: Schema['StructureInput'], signal: AbortSignal) =>
      send(structure, 'orgs/' + org + '/structure', signal, 'POST', input),
    register: (s: Scope, input: Schema['ProviderInput'], signal: AbortSignal) =>
      send(version, root(s) + '/providers', signal, 'POST', input),
    drafts: (s: Selection, signal: AbortSignal) => send(z.array(draft), workspace(s) + '/drafts', signal),
    open: (s: Selection, key: string, signal: AbortSignal) => send(draft, subject(s, key), signal),
    apply: (s: Selection, edit: Draft, signal: AbortSignal, sample?: string) =>
      send(draft, subject(s, edit.subject), signal, 'PUT', {
        baseVersion: edit.baseVersion, design: edit.design, sample,
      }, edit.revision),
    save: (s: Selection, edit: Draft, signal: AbortSignal, sample: string, note?: string) =>
      send(draft, subject(s, edit.subject) + '/versions', signal, 'POST', { sample, note }, edit.revision),
    rewire: (s: Scope, value: Recipe, stage: string, before: string, after: string, signal: AbortSignal) =>
      send(z.object({ after: z.string() }), root(s) + '/plans/rename', signal, 'POST',
        { recipe: value, stage, before, after }),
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
    preview: (s: Selection, edit: Draft, signal: AbortSignal, sample: string) =>
      send(preview, workspace(s) + '/previews', signal, 'POST', {
        subject: edit.subject, revision: edit.revision, sample,
      } satisfies Schema['PreviewInput']),
    execute: (s: Scope, input: Submission, signal: AbortSignal) =>
      send(run, root(s) + '/executions', signal, 'POST', input),
    cancel: (s: Scope, id: string, signal: AbortSignal) =>
      send(run, root(s) + '/runs/' + id + '/cancel', signal, 'POST'),
    history: (s: Scope, signal: AbortSignal, before?: string) =>
      send(z.array(run), root(s) + '/runs' + (before ? '?before=' + encodeURIComponent(before) : ''), signal),
    snapshot: (s: Scope, id: string, signal: AbortSignal) => send(run, root(s) + '/runs/' + id, signal),
    events: (s: Scope, id: string, signal: AbortSignal, receive: (value: Run) => void) =>
      stream(root(s) + '/runs/' + id + '/events', signal, data => {
        const value = run.parse(data)
        if (value.id !== id) throw Error('Unexpected run')
        receive(value)
      }),
    async previewEvents(s: Selection, edit: Draft, signal: AbortSignal, sample: string, target: string | undefined,
                        receive: (event: Progress) => void) {
      let result: Sample | undefined
      await stream(workspace(s) + '/preview-events', signal, data => {
        const event = previewEvent.parse(data)
        if ('problem' in event) {
          const { status, title } = event.problem
          if (status === 401 || status === 403) lostAccess(status)
          throw new RequestFailure(status, title)
        }
        if ('preview' in event) result = event.preview.sample
        else receive(event.progress)
      }, { subject: edit.subject, revision: edit.revision, sample, target })
      if (!result) throw Error('Incomplete preview')
      return result
    },
    discard: (s: Selection, edit: Draft, signal: AbortSignal) =>
      send(draft, subject(s, edit.subject), signal, 'DELETE', undefined, edit.revision),
  }
}
