import { Button } from 'antd'
import { CheckCircleOutlined, InfoCircleOutlined } from './icons'
import { useState } from 'react'
import { useSession } from '../state/session'

const messages = {
  'signed-out': 'Sign in with your organisation account to view your namespace and permissions.',
  expired: 'Your session expired. Sign in again to continue.',
  denied: 'This account does not have access to the configured namespace. Contact your administrator.',
  failed: 'Sign-in could not be completed. Please try again.',
}

export function SignIn({ start }: { start: () => Promise<void> }) {
  const [pending, setPending] = useState(false)
  const { phase, setPhase } = useSession()
  async function signIn() {
    setPending(true)
    try { await start() } catch {
      setPhase('failed')
      setPending(false)
    }
  }
  return <main className="signIn"><section className="card">
    <h1>Sign in to Unify</h1>
    <p role="status">{phase !== 'active' && messages[phase]}</p>
    <Button type="primary" icon={<CheckCircleOutlined />} loading={pending} onClick={signIn}>Sign in</Button>
    <p className="hint"><InfoCircleOutlined /> Your identity-provider groups grant your role in each organisation and namespace.</p>
  </section></main>
}
