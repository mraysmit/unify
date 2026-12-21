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
import './workbench.css'
import './workspace.css'

const Workspace = lazy(async () => ({ default: (await import('./features/Workspace')).Workspace }))
const root = createRoot(document.getElementById('root')!)

function Shell({ start, workbench }: {
  start: () => Promise<void>, workbench: Workbench
}) {
  const phase = useSession(state => state.phase)
  return <ConfigProvider theme={{ token: { colorPrimary: '#006958', colorLink: '#006958', colorLinkHover: '#014b43', borderRadius: 6, fontSize: 16 } }}>
    <Provider store={workbench.store}>
      <header><span className="mark" aria-hidden="true" />Unify <span>Workbench</span></header>
      <main className={phase === 'active' ? 'workspace' : undefined}>
        {phase !== 'active' && <aside aria-hidden="true">
          <svg viewBox="0 0 360 300" fill="none" stroke="currentColor" strokeWidth="2">
            {[48, 150, 252].map((y, i) => <g key={y}>
              <path d={`M48 ${y} H100 C155 ${y} 135 150 191 150 H312`} />
              <rect x={28} y={y-20} width="40" height="40" rx="9" fill="#123e3d" />
              <path d={`M39 ${y-6} h18 M39 ${y} h18 M39 ${y+6} h${8+i*4}`} />
            </g>)}
            <rect x="169" y="124" width="52" height="52" rx="10" fill="#86e3c3" />
            <path d="M182 140 h26 l-10 12 v9 l-6 2 v-11 z" stroke="#123e3d" />
            <circle cx="312" cy="150" r="19" fill="#123e3d" />
            <path d="M303 150 l6 6 12-13" />
          </svg>
        </aside>}
        <HashRouter>
          <Routes>
            <Route path="/access" element={phase === 'active'
              ? <Suspense fallback={<p role="status">Loading workspace…</p>}><Workspace workbench={workbench} /></Suspense>
              : <SignIn start={start} />} />
            <Route path="*" element={<Navigate replace to="/access" />} />
          </Routes>
        </HashRouter>
      </main>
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
          workbench.clear()
        }
      })
    } catch {
      useSession.getState().setPhase('failed')
    }
  }
  root.render(<Shell start={async () => location.assign(await login.requestUrl())} workbench={workbench} />)
}

root.render(<p role="status">Opening Unify…</p>)
boot().catch(() => root.render(<section><h1>Workbench unavailable</h1>
  <p role="alert">Unable to load sign-in settings.</p><a href="/ui/">Retry</a></section>))
