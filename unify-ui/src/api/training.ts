import { z } from 'zod'
import type { Selection } from './configuration'

const progress = z.strictObject({ course: z.literal(1), checkpoint: z.int().min(1).max(3) })
const prefix = 'unify-training/'
const key = ({ org, ns, ws }: Selection) => prefix + [org, ns, ws].join('/')

// The tab may recover an exercise after refresh. No learner files, form values or identity are persisted.
export function checkpoint(scope: Selection) {
  try {
    const value = sessionStorage.getItem(key(scope))
    return value ? progress.parse(JSON.parse(value)).checkpoint : 0
  } catch { return 0 }
}

export function recordCheckpoint(scope: Selection, next: 0 | 1 | 2 | 3) {
  try {
    if (!next) sessionStorage.removeItem(key(scope))
    else sessionStorage.setItem(key(scope), JSON.stringify({ course: 1, checkpoint: next }))
    return true
  } catch { return false }
}

export function clearTraining() {
  try {
    for (const name of Object.keys(sessionStorage)) if (name.startsWith(prefix)) sessionStorage.removeItem(name)
  } catch { /* Storage is unavailable. */ }
}
