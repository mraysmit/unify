import { z } from 'zod'
import type { operations } from '../../target/generated/unify'

type Discovery = operations['discover']
export type Scope = Discovery['parameters']['path']
export type Capabilities = Discovery['responses'][200]['content']['application/json']

const settingsSchema = z.object({
  clientId: z.string().min(1), issuer: z.url(),
})
export type Settings = z.infer<typeof settingsSchema>
const capabilities: z.ZodType<Capabilities> = z.object({
  displayName: z.string().min(1), actions: z.array(z.string()),
})
const problem = z.object({
  status: z.number(), code: z.string(), correlationId: z.uuid(),
})

export async function settings() {
  const response = await fetch(new URL('/ui/config.json', location.origin), { cache: 'no-store', redirect: 'error' })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw Error('Configuration unavailable')
  }
  return settingsSchema.parse(await response.json())
}

export async function discover({ org, ns }: Scope, bearer: string, signal: AbortSignal) {
  const path = '/api/v1/orgs/' + encodeURIComponent(org) + '/namespaces/' + encodeURIComponent(ns) + '/capabilities'
  const response = await fetch(new URL(path, location.origin), {
    signal, cache: 'no-store', redirect: 'error',
    headers: { Authorization: 'Bearer ' + bearer },
  })
  if (!response.ok) {
    const detail = problem.safeParse(await response.json().catch(() => null))
    return { error: { status: response.status, correlationId: detail.data?.correlationId } }
  }
  return { data: capabilities.parse(await response.json()) }
}
