import { Button } from 'antd'
import { AppstoreOutlined, TableOutlined } from './icons'
import { useState } from 'react'
import { HelpTip } from './HelpTip'
import type { Context, Page, Selection } from '../api/configuration'
import { useWorkspace } from '../state/workspace'
import type { Workbench } from '../store/api/workbench'

export type Entry = Page['entries'][number]
export type Source = { workbench: Workbench, scope: Selection, refresh: number }

/** The search, filter and collapsed groups of one page. They are kept while the workspace is open. */
export const panelKey = (scope: Selection, page: string) => [scope.org, scope.ns, scope.ws, page].join('/')

/** One page of definitions, with the search and filter remembered for the page that shows it. */
export function useEntries({ workbench, scope, refresh }: Source, page: string, fixed?: string) {
  const key = panelKey(scope, page)
  const panel = useWorkspace(state => state.panel)
  const state = useWorkspace(all => all.panels[key])
  const q = state?.search ?? ''
  const kind = fixed ?? state?.filter ?? ''
  const connector = state?.connector ?? ''
  const categoryPages = state?.categoryPages ?? {}
  const [history, setHistory] = useState<string[]>([])
  // A change of refresh asks again after something was saved.
  const request = { ...scope, catalogue: page === 'catalogue' || page === 'browser', q, kind, connector, cursor: history.at(-1) ?? '', category: '', refresh }
  const { currentData, error, refetch } = workbench.api.useListingQuery(request)
  return {
    q, kind, connector, request, data: currentData, error, refetch, collapsed: state?.collapsed ?? [],
    categoryPages,
    setPage: (group: string, cursors: string[]) => panel(key, { categoryPages: { ...categoryPages, [group]: cursors } }),
    setConnector: (value: string) => { panel(key, { connector: value, categoryPages: {} }); setHistory([]) },
    search: (text: string) => { panel(key, { search: text, categoryPages: {} }); setHistory([]) },
    filter: (value: string) => { panel(key, { filter: value, categoryPages: {} }); setHistory([]) },
    collapse: (collapsed: string[]) => panel(key, { collapsed }),
    number: history.length + 1,
    previous: history.length ? () => setHistory(history.slice(0, -1)) : undefined,
    next: currentData?.next ? () => setHistory([...history, currentData.next ?? '']) : undefined,
  }
}
export type Entries = ReturnType<typeof useEntries>

export function Pager({ entries, blocked }: { entries: Entries, blocked: boolean }) {
  const { previous, next, number } = entries
  if (!previous && !next) return null
  return <div className="row pager">
    <Button disabled={blocked || !previous} onClick={previous}>Previous</Button>
    <span>Page {number}</span>
    <Button disabled={blocked || !next} onClick={next}>Next</Button>
  </div>
}

export function LayoutSwitch({ layout, blocked, change }: {
  layout: Context['layout'], blocked: boolean, change: (layout: Context['layout']) => void
}) {
  return <div className="row" role="group" aria-label="Layout">
    {([['cards', 'Cards', <AppstoreOutlined key="c" />], ['list', 'List', <TableOutlined key="l" />]] as const).map(([mode, label, icon]) =>
      <Button key={mode} icon={icon} type={layout === mode ? 'primary' : 'default'} disabled={blocked} aria-pressed={layout === mode}
        onClick={() => change(mode)}>{label}</Button>)}<HelpTip about="layout" />
  </div>
}

/** What the listing shows when there is nothing to list. */
export function Outcome({ entries, empty }: { entries: Entries, empty: string }) {
  if (entries.error) return <div className="failure" role="alert">Unable to load definitions. <Button size="small" onClick={entries.refetch}>Retry</Button></div>
  if (!entries.data) return <p className="hint" role="status">Searching…</p>
  return entries.data.total ? null : <p className="notice">{entries.q ? 'Nothing matches this search. Clear it or try another word.' : empty}</p>
}
