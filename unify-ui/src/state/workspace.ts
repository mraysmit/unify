import { create } from 'zustand'
import type { Context, Selection } from '../api/configuration'

export function selection(context: Context): Selection {
  return { org: context.organisation.id, ns: context.namespace.id, ws: context.workspace.id }
}

export function keyOf(context: Context) {
  return [context.organisation.id, context.namespace.id, context.workspace.id].join('/')
}

export interface Panels {
  width?: number
  connectionLayout?: Context['layout']
  browserTab?: 'catalogue' | 'data'
  sourceTab?: 'input' | 'fields'
  stageTab?: string
  resultTab?: 'results' | 'sample' | 'schema' | 'issues' | 'lineage' | 'activity'
  search?: string
  filter?: string
  connector?: string
  categoryPages?: Record<string, string[]>
  collapsed?: string[]
  stage?: number
  subject?: string
}

interface WorkspaceState {
  panels: Record<string, Panels>
  panel: (key: string, patch: Panels) => void
  selected: string
  preferences: Record<string, Pick<Context, 'layout' | 'preferenceRevision'>>
  select: (key: string) => void
  remember: (key: string, layout: Context['layout'], revision: number) => void
  reset: () => void
}
export const useWorkspace = create<WorkspaceState>(set => ({
  panels: {},
  panel: (key, patch) => set(state => ({ panels: { ...state.panels, [key]: { ...state.panels[key], ...patch } } })),
  selected: '',
  preferences: {},
  select: selected => set({ selected }),
  remember: (key, layout, preferenceRevision) => set(state => ({
    preferences: { ...state.preferences, [key]: { layout, preferenceRevision } },
  })),
  reset: () => set({ selected: '', preferences: {}, panels: {} }),
}))
