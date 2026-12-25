import { afterEach, beforeAll, expect, test } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RunParameters, declarations } from '../src/features/RunParameters'
import { exampleRecipe } from '../src/features/Processing'
import { StageParameters } from '../src/features/StageParameters'

afterEach(cleanup)

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})

test('sensitive declarations clear defaults and require masked input on each operation', async () => {
  const user = userEvent.setup()
  const args: unknown[] = []
  render(<StageParameters value={[{ name: 'filter', type: 'STRING', value: 'old' }]} change={value => args.push(value)} />)
  await user.click(screen.getByLabelText('Sensitive parameter 1'))
  expect(args).toEqual([[{ name: 'filter', type: 'STRING', sensitive: true, value: null }]])
  cleanup()
  const fields = [{ stage: 'Prices', name: 'filter', type: 'STRING' as const, sensitive: true, value: null }]
  render(<RunParameters title="Prices" fields={fields} cancel={() => {}} submit={values => args.push(values)} />)
  const entry = screen.getByLabelText('Prices · filter (STRING)') as HTMLInputElement
  expect(entry.type).toBe('password')
  expect(entry.value).toBe('')
  expect((screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement).disabled).toBe(true)
  expect(args).toHaveLength(1)
  await user.type(entry, 'private')
  await user.click(screen.getByText('Run now'))
  expect(args[1]).toEqual([{ stage: 'Prices', name: 'filter', value: 'private' }])
})

test('run values are scoped to the saved version and only changed values are sent', async () => {
  const user = userEvent.setup()
  const recipe = exampleRecipe(crypto.randomUUID(), 1)
  expect(declarations(recipe)).toEqual([])
  const parameters = [{ name: 'limit', type: 'INT32' as const, value: '7' }]
  const fields = declarations({ ...recipe,
    bindings: recipe.bindings.map(b => ({ ...b, alias: 'Orders', connection: { id: crypto.randomUUID(), version: 1,
      query: { statement: 'select id from orders where id > ?', parameters } } })),
    stages: [{ kind: 'SQL', name: 'Filtered', inputs: ['Orders'], statement: 'select * from Orders where id < ?',
      rejectInvalid: false, parameters }, ...recipe.stages],
  })
  const submissions: unknown[] = []
  render(<RunParameters title="Orders v1" fields={fields} cancel={() => {}} submit={values => submissions.push(values)} />)
  const value = screen.getByLabelText('Filtered · limit (INT32)')
  expect((value as HTMLInputElement).value).toBe('7')
  await user.clear(value)
  await user.type(value, '12')
  await user.click(screen.getByText('Run now'))
  expect(submissions[0]).toEqual([{ stage: 'Filtered', name: 'limit', value: '12' }])
  await user.click(screen.getByLabelText('Orders · limit is null'))
  await user.click(screen.getByText('Run now'))
  expect(submissions[1]).toEqual([{ stage: 'Orders', name: 'limit', value: null },
    { stage: 'Filtered', name: 'limit', value: '12' }])
  expect(parameters[0]?.value).toBe('7')
})
