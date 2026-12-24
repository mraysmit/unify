import { createServer } from 'node:http'
import { once } from 'node:events'
import { URLSearchParams as NodeSearchParams } from 'node:url'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { useCallback, useRef, useState } from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { configuration, type Outline, type Recipe, type StageForm } from '../src/api/configuration'
import { exampleRecipe } from '../src/features/Processing'
import { adopt } from '../src/features/Readers'
import { StageEditor } from '../src/features/StageEditor'

declare const jsdom: { reconfigure(options: { url: string }): void }
const scope = { org: crypto.randomUUID(), ns: crypto.randomUUID(), ws: crypto.randomUUID() }
const signal = new AbortController().signal
const fields: Outline['datasets'][number]['fields'] = [{ name: 'id', type: 'STRING', nullable: false },
  { name: 'units', type: 'INT32', nullable: true }]
const datasets: Outline['datasets'] = [{ alias: 'Trades', fields }, { alias: 'Desks', fields }]
const composed: { kind: string, inputs: string[], form: StageForm }[] = []
let form: StageForm | null = null
let refusal: string | undefined

// The fixture speaks the contract over HTTP. The Java tests cover how a form becomes SQL.
const server = createServer((req, res) => {
  let text = ''
  req.on('data', part => { text += String(part) })
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.method === 'GET' && req.url?.endsWith('/versions')) {
      res.end(JSON.stringify([{ version: 1, createdBy: 'editor', createdAt: '2026-12-24T00:00:00Z', note: '' }]))
      return
    }
    if (req.url?.endsWith('/plans/outline')) {
      res.end(JSON.stringify({ datasets, form, result: fields, problem: null }))
      return
    }
    const body = JSON.parse(text) as typeof composed[number]
    composed.push(body)
    if (refusal) {
      res.writeHead(422)
      res.end(JSON.stringify({ title: refusal, code: 'invalid-form', correlationId: crypto.randomUUID() }))
      return
    }
    res.end(JSON.stringify({ statement: 'written ' + composed.length, inputs: body.inputs, form: body.form }))
  })
})
beforeAll(async () => {
  Object.defineProperty(globalThis, 'URLSearchParams', { configurable: true, value: NodeSearchParams })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (typeof address === 'object') jsdom.reconfigure({ url: 'http://127.0.0.1:' + address?.port })
})
beforeEach(() => { composed.length = 0; refusal = undefined })
afterEach(cleanup)
afterAll(() => { server.close() })
const client = configuration(() => 'test', () => { throw Error('Unexpected session end') })

let latest: Recipe | undefined
function Editor({ kind, statement = 'select 1' }: { kind: Recipe['stages'][number]['kind'], statement?: string }) {
  const [value, update] = useState<Recipe>(() => {
    const plan = exampleRecipe(crypto.randomUUID(), 1)
    const source = { alias: 'Trades', providerId: crypto.randomUUID(), version: 1, fields }
    return { ...plan, bindings: [source, { ...source, alias: 'Desks' }],
      stages: [{ kind, name: 'Step1', inputs: kind === 'JOIN' ? ['Trades', 'Desks'] : ['Trades'], rejectInvalid: false, statement }, ...plan.stages] }
  })
  const [selected, select] = useState(0)
  const [failure, fail] = useState('')
  const [pending, setPending] = useState(false)
  const work = useRef<((current: Recipe) => Promise<Recipe>) | undefined>(undefined)
  const hold = useCallback((next: typeof work.current) => { work.current = next; setPending(!!next) }, [])
  latest = value
  async function compose() {
    if (!work.current) return value
    const next = await work.current(value)
    work.current = undefined
    update(next)
    return next
  }
  return <>
    <StageEditor value={value} update={update} busy={false} tools={{ client, scope, signal, selected, select, enlarged: false,
      enlarge: () => undefined, connections: [], connect: () => undefined, changed: pending, epoch: 0, refresh: 0, hold,
      held: () => !!work.current, compose, settle: compose,
      run: async action => { try { await action() } catch (error) { fail(error instanceof Error ? error.message : '') } } }} />
    <p role="alert">{failure}</p>
  </>
}
const tab = (name: string | RegExp) => screen.findByRole('tab', { name })

test('ordered field operations are written by Java when the author opens the SQL', async () => {
  const user = userEvent.setup()
  form = { fields: null, filter: null, order: null }
  render(<Editor kind="TRANSFORMATION" />)
  await screen.findByLabelText('Stage input')
  await user.click(await tab('Rules'))
  await user.click(await screen.findByLabelText('Pass every field through'))
  const first = within(screen.getByRole('group', { name: 'Result field 1' }))
  await user.selectOptions(first.getByLabelText('Add rule to field 1'), 'Trim spaces')
  await user.selectOptions(first.getByLabelText('Add rule to field 1'), 'Replace null with')
  await user.type(first.getByLabelText('Replacement 2 for field 1'), 'none')
  await user.click(screen.getByText('Add result field'))
  await user.clear(screen.getByLabelText('Name of field 3'))
  await user.type(screen.getByLabelText('Name of field 3'), 'twice')
  await user.selectOptions(screen.getByLabelText('Source of field 3'), 'Expression')
  await user.type(screen.getByLabelText('Expression for field 3'), 'units * 2')
  await user.click(screen.getByLabelText('Move field 3 up'))
  await user.click(screen.getByLabelText('Remove field 3'))
  await user.click(await tab('Input and settings'))
  await user.type(screen.getByLabelText('Keep records where'), 'units > 0')
  await user.type(screen.getByLabelText('Sort by'), 'id')
  await user.click(await tab('SQL'))
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('Stage SQL').value).toBe('written 1'))
  expect(composed).toHaveLength(1)
  expect(composed[0]?.form).toEqual({ filter: 'units > 0', order: 'id', fields: [
    { name: 'id', input: 'Trades', column: 'id', operations: [{ kind: 'TRIM', value: null }, { kind: 'DEFAULT', value: 'none' }] },
    { name: 'twice', input: null, column: null, operations: [], expression: 'units * 2' }] })
  expect(latest?.stages[0]?.statement).toBe('written 1')

  // A statement that becomes readable while it is typed does not replace the SQL editor.
  await user.type(screen.getByLabelText('Stage SQL'), ' x')
  await new Promise(done => setTimeout(done, 250))
  expect(screen.getByLabelText<HTMLTextAreaElement>('Stage SQL').value).toBe('written 1 x')
})

test('a refused form keeps the edits and the selected stage', async () => {
  const user = userEvent.setup()
  form = { rules: [] }
  refusal = 'Enter a number for rule 1'
  render(<Editor kind="VALIDATION" />)
  await screen.findByLabelText('Stage input')
  await user.click(await tab('Rules'))
  await screen.findByText('No rules yet. Every record passes.')
  await user.click(screen.getByText('Add rule'))
  await user.selectOptions(screen.getByLabelText('Field for rule 1'), 'units')
  await user.selectOptions(screen.getByLabelText('Check for rule 1'), 'At least')
  await user.type(screen.getByLabelText('Value for rule 1'), 'many')
  await user.click(within(screen.getByRole('group', { name: 'Stage order' })).getByText('Report'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(refusal))
  expect(screen.getByLabelText<HTMLInputElement>('Value for rule 1').value).toBe('many')
  expect(latest?.stages[0]?.statement).toBe('select 1')

  refusal = undefined
  // A numeric check does not suit text, so the rule returns to one that does.
  await user.selectOptions(screen.getByLabelText('Field for rule 1'), 'id')
  expect(screen.getByLabelText<HTMLSelectElement>('Check for rule 1').value).toBe('REQUIRED')
  await user.selectOptions(screen.getByLabelText('Check for rule 1'), 'Is one of')
  await user.type(screen.getByLabelText('Permitted values for rule 1, one per line'), 'a{Enter}b')
  await user.click(within(screen.getByRole('group', { name: 'Stage order' })).getByText('Report'))
  await waitFor(() => expect(latest?.stages[0]?.statement).toBe('written 2'))
  expect(composed[1]?.form.rules).toEqual([{ kind: 'ONE_OF', column: 'id', values: ['a', 'b'] }])
})

test('a join edits its inputs, keys, names and expected relationship', async () => {
  const user = userEvent.setup()
  form = { join: 'INNER', left: 'Trades', right: 'Desks', keys: [{ left: 'id', right: 'id' }],
    fields: [{ name: 'id', input: 'Trades', column: 'id', operations: [] }, { name: 'right_id', input: 'Desks', column: 'id', operations: [] }] }
  render(<Editor kind="JOIN" />)
  await user.selectOptions(await screen.findByLabelText('Records to keep'), 'All left records')
  await user.selectOptions(screen.getByLabelText('Expected relationship'), 'Each key once on the right')
  await user.click(await tab('Match keys and fields'))
  await user.click(screen.getByText('Add key pair'))
  await user.selectOptions(screen.getByLabelText('Trades key 2'), 'units · INT32')
  await user.selectOptions(screen.getByLabelText('Desks key 2'), 'units · INT32')
  await user.clear(screen.getByLabelText('Name of field 2'))
  await user.type(screen.getByLabelText('Name of field 2'), 'desk')
  await user.click(await tab('SQL'))
  await waitFor(() => expect(latest?.stages[0]?.statement).toBe('written 1'))
  expect(latest?.stages[0]?.relationship).toBe('MANY_TO_ONE')
  expect(composed[0]?.form).toMatchObject({ join: 'LEFT', keys: [{ left: 'id', right: 'id' }, { left: 'units', right: 'units' }],
    fields: [{ name: 'id', input: 'Trades' }, { name: 'desk', input: 'Desks', column: 'id' }] })
  await waitFor(async () => expect((await tab('SQL')).getAttribute('aria-selected')).toBe('true'))
})

test('source and stage names can change without rewriting SQL or result aliases', async () => {
  const user = userEvent.setup()
  render(<Editor kind="SQL" statement="select id from Trades" />)
  const settings = within(screen.getByRole('complementary', { name: 'Stage settings' }))
  const stage = settings.getByLabelText('Stage name')
  await user.clear(stage)
  await user.type(stage, 'Daily trades')
  expect(latest?.stages[0]).toMatchObject({ displayName: 'Daily trades', name: 'Step1', statement: 'select id from Trades' })
  const flow = within(screen.getByRole('group', { name: 'Stage order' }))
  expect(flow.getByText('Daily trades')).toBeTruthy()
  await user.click(flow.getByText('Trades'))
  const source = settings.getByLabelText('Stage name')
  await user.clear(source)
  await user.type(source, 'Trade file')
  expect(latest?.bindings[0]).toMatchObject({ displayName: 'Trade file', alias: 'Trades' })
  expect(flow.getByText('Trade file')).toBeTruthy()
})

test('SQL stages declare an expected schema and keep values in the stage settings', async () => {
  const user = userEvent.setup()
  render(<Editor kind="SQL" statement="select id, units from Trades where units > ?" />)
  await user.click(await tab(/Parameters/))
  await screen.findByText('Expected result fields (2)')
  await user.click(screen.getByRole('button', { name: 'Use result as expected schema' }))
  expect(latest?.stages[0]?.expectedSchema).toEqual(fields)
  await user.click(screen.getByText('Add parameter'))
  const settings = within(screen.getByRole('complementary', { name: 'Stage settings' }))
  expect(settings.getByText('Applies to every stage')).toBeTruthy()
  await user.type(settings.getByLabelText('Value of parameter 1'), '3')
  expect(latest?.stages[0]?.parameters?.[0]?.value).toBe('3')
  await user.click(screen.getByText('Clear expected schema'))
  expect(latest?.stages[0]?.expectedSchema).toBeUndefined()
})

test('a statement outside the form stays in SQL with typed parameters', async () => {
  const user = userEvent.setup()
  form = null
  render(<Editor kind="TRANSFORMATION" statement="select id from Trades where units = ?" />)
  await screen.findByText('This statement can be edited as SQL only.')
  await screen.findByText('Expected result fields (2)')
  await user.click(screen.getByText('Typed parameters (0)'))
  await user.click(screen.getByText('Add parameter'))
  await user.selectOptions(screen.getByLabelText('Type of parameter 1'), 'INT32')
  await user.type(screen.getByLabelText('Value of parameter 1'), '5')
  expect(latest?.stages[0]?.parameters).toEqual([{ name: 'parameter1', type: 'INT32', value: '5' }])
  await user.click(screen.getByLabelText('Parameter 1 is null'))
  expect(latest?.stages[0]?.parameters?.[0]?.value).toBeNull()
  await user.click(screen.getByLabelText('Remove parameter 1'))
  expect(latest?.stages[0]?.parameters).toEqual([])
  expect(composed).toEqual([])
})

test('adopting a reader version keeps settings only for the same format', () => {
  const plan = exampleRecipe(crypto.randomUUID(), 1, 'JSON')
  const connection = { id: crypto.randomUUID(), version: 2 }
  const bound: Recipe = { ...plan, bindings: plan.bindings.map(b => ({ ...b, connection, fields })) }
  expect(adopt(bound, 0, 2, 'JSON').bindings[0]).toEqual({ ...bound.bindings[0], version: 2 })
  expect(adopt(bound, 0, 2, 'XML').bindings[0]).toMatchObject({ version: 2, source: { format: 'XML' }, connection,
    fields: [{ name: 'id' }, { name: 'name' }] })
  expect(adopt(bound, 0, 2, 'H2').bindings[0]?.connection).toBeUndefined()
  expect(adopt(bound, 1, 2, 'XML')).toEqual(bound)
})
