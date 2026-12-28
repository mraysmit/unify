import { afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { useState } from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Progress, Sample } from '../src/api/configuration'
import { previewStatus, Results, type PreviewOutcome, type ResultTab } from '../src/features/Results'

beforeAll(() => {
  // jsdom has no modal dialogs. The packaged browser tests cover focus and Escape.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
afterEach(cleanup)
const actions: string[] = []
beforeEach(() => { actions.length = 0 })

const id = crypto.randomUUID()
const origins = [{ alias: 'Holdings', providerId: id, version: 2, column: 'units' }]
const sample: Sample = {
  columns: ['ccy', 'units'], rows: [['EUR', '5'], ['USD', '12'], [null, '3']], limit: 5, limitReached: false, engine: 'duckdb', engineVersion: '1.4',
  lineage: [{ name: 'ccy', type: 'STRING', nullable: true, origins: [] }, { name: 'units', type: 'INT32', nullable: false, origins }],
  stageRows: { Holdings: 4, Rates: 3, Enriched: 4 }, csv: 'ccy,units\n', format: 'CSV', skipped: 0,
  sources: [{ alias: 'Holdings', columns: ['account', 'units'], rows: [['A', '9'], ['B', '3'], ['C', '5'], ['D', '']], records: [1, 2, 3, 5], capped: true },
    { alias: 'Rates', columns: ['ccy'], rows: [['EUR'], ['USD'], ['CHF']], records: [1, 2, 3], capped: false }],
  origins: [{ sources: [{ alias: 'Holdings', records: [3] }, { alias: 'Rates', records: [1] }], partial: false },
    { sources: [{ alias: 'Holdings', records: [1, 5] }, { alias: 'Rates', records: [2] }], partial: false },
    { sources: [{ alias: 'Holdings', records: [2] }], partial: false }],
  issues: [{ severity: 'WARNING', stage: 'Enriched', message: '1 of 4 Holdings records has no match in Rates.', records: [{ alias: 'Holdings', records: [2] }] }],
  joins: [{ stage: 'Enriched', left: 'Holdings', leftRecords: 4, leftUnmatched: 1, right: 'Rates', rightRecords: 3, rightUnmatched: 1, reported: 1 }],
}
const done: PreviewOutcome = { id, name: 'Report', sample, issues: sample.issues, earlier: false }
const failed: PreviewOutcome = { id, name: '', earlier: false, issues: [
  { severity: 'ERROR', stage: 'Named', message: 'A key repeats in Rates.', records: [] }, { severity: 'ERROR', stage: 'Removed', message: 'Gone.', records: [] }] }

function Card({ outcome, progress }: { outcome?: PreviewOutcome, progress?: Progress }) {
  const [tab, show] = useState<ResultTab>('results')
  return <Results outcome={outcome} activity={{ events: progress ? [progress] : [], counts: outcome?.sample?.stageRows, status: 'Latest preview' }}
    progress={progress} cancel={() => { actions.push('cancel') }} tab={tab} show={show} records="Sample editor"
    locate={name => name === 'Removed' ? undefined : () => { actions.push(name) }} />
}
const tab = (name: RegExp) => screen.getByRole('tab', { name })

test('rows open the values and source records behind them, in the order shown', async () => {
  const user = userEvent.setup()
  render(<Card outcome={done} />)
  await user.click(screen.getByRole('button', { name: 'units' }))
  expect(screen.getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['1NULL3', '2EUR5', '3USD12'])
  await user.click(screen.getByRole('button', { name: 'units' }))
  await user.click(screen.getByRole('button', { name: 'Inspect row 1' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Result row 1' }))
  dialog.getByText('Aggregate result: 3 contributing records; no single source row.')
  dialog.getByText('Source records 1, 5')
  expect(within(dialog.getByRole('region', { name: 'Holdings records' })).getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['1A9', '5D(empty)'])
  await user.click(dialog.getByRole('button', { name: 'Done' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Activity reports stage counts without exposing input values', async () => {
  const user = userEvent.setup()
  render(<Card outcome={done} />)
  await user.click(tab(/Activity/))
  const activity = within(screen.getByRole('table', { name: 'Preview activity' }))
  expect(activity.getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['HoldingsResult—4', 'RatesResult—3', 'EnrichedResult—4'])
  expect(activity.queryByText('USD')).toBeNull()
})

test('unmatched and capped samples lead to the issue, its stage, the schema and the lineage', async () => {
  const user = userEvent.setup()
  render(<Card outcome={done} />)
  screen.getByText('Source sample capped: Holdings. Missing matches, uniqueness and totals are provisional.')
  screen.getByText('1 input record did not match a joined dataset.')
  await user.click(screen.getByRole('button', { name: 'Inspect' }))
  expect(tab(/Issues/).getAttribute('aria-selected')).toBe('true')
  expect(tab(/Issues/).textContent).toBe('Issues1')
  screen.getByText('Source records: Holdings 2 · No rows rejected')
  await user.click(screen.getByRole('button', { name: 'Go to Enriched' }))
  expect(actions).toEqual(['Enriched'])
  await user.click(tab(/Schema/))
  expect(screen.getAllByRole('row').slice(1).map(row => row.textContent)).toEqual(['ccySTRINGNullableDerived expression', 'unitsINT32RequiredHoldings v2 / units'])
  await user.click(tab(/Lineage/))
  screen.getByText('4 contributing sampled records')
  screen.getByText('2 contributing sampled records')
  screen.getByText('3 of 4 Holdings matched, 2 of 3 Rates matched')
  screen.getByText(/^Aggregate rows represent/)
})

test('a failed preview names its stage and an edit marks it as earlier', async () => {
  const user = userEvent.setup()
  const view = render(<Card outcome={failed} />)
  expect(screen.getByRole('alert').textContent).toBe('A key repeats in Rates.')
  screen.getByText('Failed at Named')
  expect(screen.queryByText(/^Download/)).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Review issues' }))
  expect(screen.getAllByText('Destination not started')).toHaveLength(2)
  screen.getByRole('button', { name: 'Go to Named' })
  expect(screen.queryByRole('button', { name: 'Go to Removed' })).toBeNull()
  view.rerender(<Card outcome={{ ...failed, earlier: true }} />)
  screen.getByText('Earlier issue · Preview again')
  view.rerender(<Card outcome={{ ...done, earlier: true }} />)
  screen.getByText('Earlier preview · Preview again')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Download preview CSV' }).disabled).toBe(true)
  view.rerender(<Card outcome={{ ...done, issues: [] }} />)
  screen.getByText('No issues in this sample')
  expect(previewStatus({ ...failed, issues: [] })).toBe('Preview needs attention')
})

test('progress names the stage and can be cancelled before any result', async () => {
  const user = userEvent.setup()
  const progress = { phase: 'starting', completed: 0, total: 0, read: 0, written: 0 }
  const view = render(<Card progress={progress} />)
  screen.getByText('No preview yet')
  screen.getByText('Starting')
  view.rerender(<Card progress={{ ...progress, phase: 'input', stage: 'Rates', completed: 1, total: 4, read: 1 }} />)
  screen.getByText('Reading Rates · stage 2 of 4')
  screen.getByText('1 record read')
  view.rerender(<Card progress={{ ...progress, phase: 'stage-Named', stage: 'Named', completed: 2, total: 4 }} outcome={done} />)
  screen.getByText('Running Named · stage 3 of 4')
  expect(screen.queryByText('Report · Preview')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Cancel preview' }))
  expect(actions).toEqual(['cancel'])
  view.rerender(<Card progress={{ ...progress, phase: 'output', completed: 4, total: 4 }} />)
  screen.getByText('Finishing · stage 4 of 4')
})
