import { createServer } from 'node:http'
import { once } from 'node:events'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { configuration, type Run } from '../src/api/configuration'
import { RunHistory } from '../src/features/Runs'

declare const jsdom: { reconfigure(options: { url: string }): void }
const org = crypto.randomUUID(), ns = crypto.randomUUID(), pipelineId = crypto.randomUUID()
const completed: Run = {
  id: crypto.randomUUID(), mode: 'EXECUTION', pipelineName: 'Trades', pipelineId, pipelineVersion: 1,
  readerId: crypto.randomUUID(), readerVersion: 1, actor: 'editor', status: 'COMPLETED', destination: 'COMMITTED',
  engine: 'SQLite', recordsRead: 5, recordsWritten: 2, rejected: 0, cancelRequested: false,
  submittedAt: '2026-12-24T07:00:00Z', endedAt: '2026-12-24T07:00:01Z',
  stageRows: { Named: 2 }, joins: [{ stage: 'Named', left: 'Recent', leftRecords: 2, leftUnmatched: 0,
    right: 'Desks', rightRecords: 2, rightUnmatched: 1, reported: 0 }],
}
const preview: Run = { ...completed, id: crypto.randomUUID(), mode: 'PREVIEW', destination: 'NOT_STARTED' }
const urls: URL[] = []
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '', location.origin)
  res.setHeader('Content-Type', 'application/json')
  if (url.pathname.endsWith('/definitions')) {
    res.end(JSON.stringify({ entries: [{ name: 'Trades', id: pipelineId, description: '', kind: 'PIPELINE', version: 2, revision: 2 }], total: 1 }))
  } else if (url.pathname.endsWith('/runs')) {
    urls.push(url)
    res.end(JSON.stringify(url.searchParams.get('status') ? [] : [completed, preview]))
  } else { res.writeHead(404); res.end() }
})
const client = configuration(() => 'test', () => {})
const props = { client, org, ns, refresh: 0, workbench: () => {} }
beforeAll(async () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('No port')
  jsdom.reconfigure({ url: 'http://127.0.0.1:' + address.port + '/ui/' })
})
afterEach(() => { cleanup(); urls.length = 0 })
afterAll(() => { server.close(); server.closeAllConnections() })

test('history filters send the pipeline ID and local submission times as instants, and clear to all runs', async () => {
  const user = userEvent.setup()
  render(<RunHistory {...props} executable={false} />)
  await screen.findByRole('option', { name: 'Trades' }, { timeout: 5000 })
  await user.selectOptions(screen.getByLabelText('Filter by pipeline'), pipelineId)
  await user.selectOptions(screen.getByLabelText('Filter by status'), 'FAILED')
  const from = '2026-12-24T15:00'
  const to = '2026-12-24T16:00'
  fireEvent.change(screen.getByLabelText('Submitted from'), { target: { value: from } })
  fireEvent.change(screen.getByLabelText('Submitted before'), { target: { value: from } })
  await user.click(screen.getByText('Apply filters'))
  expect(screen.getByRole('alert').textContent).toContain('later')
  expect(urls).toHaveLength(1)
  fireEvent.change(screen.getByLabelText('Submitted before'), { target: { value: to } })
  await user.click(screen.getByText('Apply filters'))
  await screen.findByText('No runs match these filters.', {}, { timeout: 5000 })
  expect(Object.fromEntries(urls.at(-1)?.searchParams ?? [])).toEqual({ pipelineId, status: 'FAILED',
    from: new Date(from).toISOString(), to: new Date(to).toISOString() })
  await user.click(screen.getByText('Clear filters'))
  await waitFor(() => expect(urls.at(-1)?.search).toBe(''))
  expect(await screen.findAllByText('Trades', { selector: 'strong' })).toHaveLength(2)
})

test('a viewer sees the stored counts and an operator can only repeat a finished execution', async () => {
  const user = userEvent.setup()
  const requested: Run[] = []
  const repeat = (item: Run) => { requested.push(item) }
  const view = render(<RunHistory {...props} repeat={repeat} executable={false} />)
  const inspect = (item: Run) => screen.findByRole('button', { name: 'Inspect run ' + item.id.slice(0, 8) }, { timeout: 5000 })
  await user.click(await inspect(completed))
  const detail = within(screen.getByRole('dialog'))
  expect(detail.getByRole('table', { name: 'Stage records' }).textContent).toContain('1 of 2 Desks matched')
  expect(detail.queryByText('Repeat original run')).toBeNull()
  await user.click(detail.getByText('Close'))
  view.rerender(<RunHistory {...props} repeat={repeat} executable />)
  await user.click(await inspect(preview))
  expect(detail.queryByText('Repeat original run')).toBeNull()
  await user.click(detail.getByText('Close'))
  await user.click(await inspect(completed))
  await user.click(detail.getByText('Repeat original run'))
  expect(requested).toEqual([completed])
})
