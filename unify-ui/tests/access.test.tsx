import { afterEach, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SignIn } from '../src/features/Access'
import { endSession, useSession } from '../src/state/session'

afterEach(() => { cleanup(); endSession() })

test('the keyboard starts sign-in and a failure leaves the button usable', async () => {
  const user = userEvent.setup()
  render(<SignIn start={async () => { throw Error('unavailable') }} />)
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button'))
  await user.keyboard('{Enter}')
  expect(screen.getByRole('status').textContent).toContain('try again')
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false)
})

test('session state distinguishes access denial, expiry and local sign-out', () => {
  useSession.getState().setPhase('active')
  endSession(403)
  expect(useSession.getState().phase).toBe('denied')
  endSession(401)
  expect(useSession.getState().phase).toBe('expired')
  endSession()
  expect(useSession.getState().phase).toBe('signed-out')
})
