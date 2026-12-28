import { afterEach, expect, test } from 'vitest'
import { checkpoint, clearTraining, recordCheckpoint } from '../src/api/training'

const scope = { org: 'org', ns: 'namespace', ws: 'design' }
afterEach(() => sessionStorage.clear())

test('training progress is scoped, metadata only, and cleared on exit without changing other data', () => {
  sessionStorage.setItem('unrelated', 'kept')
  expect(checkpoint(scope)).toBe(0)
  recordCheckpoint(scope, 3)
  expect(checkpoint(scope)).toBe(3)
  for (const name of ['org', 'ns', 'ws']) expect(checkpoint({ ...scope, [name]: 'other' })).toBe(0)
  const key = Object.keys(sessionStorage).find(k => k !== 'unrelated')!
  expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ course: 1, checkpoint: 3 })
  recordCheckpoint(scope, 1)
  expect(checkpoint(scope)).toBe(1)
  recordCheckpoint(scope, 0)
  expect(sessionStorage.length).toBe(1)
  recordCheckpoint(scope, 2)
  clearTraining()
  expect(Object.keys(sessionStorage)).toEqual(['unrelated'])
})

test('obsolete, malformed and impossible training checkpoints cannot skip prerequisites', () => {
  recordCheckpoint(scope, 2)
  const key = sessionStorage.key(0)!
  for (const value of ['bad', 'null', '{"course":0,"checkpoint":2}', '{"course":1,"checkpoint":4}', '{"course":1,"checkpoint":2.5}']) {
    sessionStorage.setItem(key, value)
    expect(checkpoint(scope)).toBe(0)
  }
})
