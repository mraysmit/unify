import { create } from 'zustand'

type Phase = 'signed-out' | 'active' | 'expired' | 'denied' | 'failed'
interface Session {
  phase: Phase
  setPhase: (phase: Phase) => void
}

export const useSession = create<Session>((set) => ({
  phase: 'signed-out',
  setPhase: phase => set({ phase }),
}))

export function endSession(status?: number) {
  const phase = status === 401 ? 'expired' : status === 403 ? 'denied' : 'signed-out'
  useSession.getState().setPhase(phase)
}
