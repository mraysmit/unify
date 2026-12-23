import { afterEach, expect, test } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { configuration, type Recipe } from '../src/api/configuration'
import { exampleRecipe } from '../src/features/Processing'
import { StageEditor } from '../src/features/StageEditor'
import { useWorkspace } from '../src/state/workspace'

afterEach(() => { cleanup(); useWorkspace.getState().reset() })

const hold = () => undefined

function Editor() {
  const [value, update] = useState<Recipe>(() => {
    const plan = exampleRecipe(crypto.randomUUID(), 3)
    const independent: Recipe['stages'] = Array.from({ length: 23 }, (_, i) => ({
      kind: 'SQL', rejectInvalid: false, name: 'Query' + (i + 1), inputs: ['SourceRows'], statement: 'select * from SourceRows',
    }))
    return { ...plan, stages: [...independent, ...plan.stages] }
  })
  const [selected, select] = useState(-1)
  const [enlarged, enlarge] = useState(false)
  const scope = { org: crypto.randomUUID(), ns: crypto.randomUUID(), ws: crypto.randomUUID() }
  return <StageEditor value={value} update={update} busy={false} tools={{
    client: configuration(() => 'test', () => { throw Error('Unexpected request') }), scope,
    signal: new AbortController().signal, selected, select, enlarged, enlarge, run: action => action(), connections: [], connect: () => { throw Error('Unexpected connection') },
    settle: () => Promise.resolve(value), compose: () => Promise.resolve(value), hold, held: () => false, changed: false, epoch: 0, refresh: 0,
  }} />
}

test('25 stages keep the source and output fixed and support keyboard movement', async () => {
  const user = userEvent.setup()
  render(<Editor />)
  const flow = within(screen.getByRole('group', { name: 'Stage order' }))
  const steps = flow.getAllByRole('button')
  expect(steps).toHaveLength(25)
  expect(screen.queryByText('Remove stage')).toBeNull()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Add stage' }).disabled).toBe(true)
  steps[1]?.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByText('Move earlier').closest('button')?.disabled).toBe(true)
  await user.click(screen.getByText('Move later'))
  await waitFor(() => expect(flow.getAllByRole('button')[2]?.textContent).toContain('Query1'))
  await user.click(screen.getByText('Move earlier'))
  await waitFor(() => expect(flow.getAllByRole('button')[1]?.textContent).toContain('Query1'))
  await user.click(flow.getByText('Report'))
  expect(screen.queryByText('Remove stage')).toBeNull()
  expect(screen.getByLabelText<HTMLSelectElement>('Go to stage').value).toBe('23')
})

test('workspace panels are scoped and sign-out resets them', () => {
  const state = useWorkspace.getState()
  state.panel('one', { width: 40, stage: 1 })
  state.panel('two', { width: 30 })
  state.panel('one', { collapsed: ['Files'] })
  expect(useWorkspace.getState().panels.one).toEqual({ width: 40, stage: 1, collapsed: ['Files'] })
  expect(useWorkspace.getState().panels.two).toEqual({ width: 30 })
  state.reset()
  expect(useWorkspace.getState().panels).toEqual({})
})
