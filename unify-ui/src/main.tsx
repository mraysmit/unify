import { ConfigProvider } from 'antd'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { settings } from './api/client'
import { identity } from './api/identity'
import { lazy, Suspense } from 'react'
import { SignIn } from './features/Access'
import { endSession, useSession } from './state/session'
import { createWorkbench, type Workbench } from './store/api/workbench'
import { theme } from './theme'
import { clearTraining } from './api/training'
import './theme.css'
import './workbench.css'

const Workspace = lazy(async () => ({ default: (await import('./features/Workspace')).Workspace }))
const root = createRoot(document.getElementById('root')!)

function Shell({ start, workbench }: {
  start: () => Promise<void>, workbench: Workbench
}) {
  const phase = useSession(state => state.phase)
  const active = phase === 'active'
  return <ConfigProvider theme={theme}>
    <Provider store={workbench.store}>
      <HashRouter>
        <Routes>
          <Route path="/access" element={active ? <Navigate replace to="/workbench" /> : <SignIn start={start} />} />
          {/* One route keeps the workspace, and any unapplied edits, while the page changes. */}
          {active && <Route path="/:page/*" element={
            <Suspense fallback={<p className="opening" role="status">Loading workspace…</p>}><Workspace workbench={workbench} /></Suspense>} />}
          <Route path="*" element={<Navigate replace to={active ? '/workbench' : '/access'} />} />
        </Routes>
      </HashRouter>
    </Provider>
  </ConfigProvider>
}

async function boot() {
  const callback = location.href
  const returning = new URLSearchParams(location.search).has('state')
  if (location.search) history.replaceState(null, '', location.pathname)
  const login = identity(await settings())
  let bearer = ''
  const workbench = createWorkbench(() => bearer)
  if (returning) {
    try {
      const session = await login.finish(callback)
      bearer = session.bearer
      useSession.getState().setPhase('active')
      const timer = window.setTimeout(() => endSession(401), session.lifetime)
      const unsubscribe = useSession.subscribe(({ phase }) => {
        if (phase !== 'active') {
          bearer = ''
          clearTimeout(timer)
          unsubscribe()
          clearTraining()
          workbench.clear()
        }
      })
    } catch {
      useSession.getState().setPhase('failed')
    }
  }
  root.render(<Shell start={async () => location.assign(await login.requestUrl())} workbench={workbench} />)
}

root.render(<p className="opening" role="status">Opening Unify…</p>)
boot().catch(() => root.render(<main className="signIn"><section className="card"><h1>Workbench unavailable</h1>
  <p role="alert">Unable to load sign-in settings.</p><a href="/ui/">Retry</a></section></main>))
