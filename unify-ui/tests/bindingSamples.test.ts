import { expect, test } from 'vitest'
import type { Recipe } from '../src/api/configuration'
import { decodeSample, exampleSample, samplesAfterEdit } from '../src/features/sampleData'

test('file samples obey the binding encoding and reject invalid byte sequences', () => {
  expect(decodeSample(new Uint8Array([0x80,0xe9]), 'ISO-8859-1')).toBe('\u0080é')
  expect(decodeSample(new Uint8Array([0x80,0xe9]), 'windows-1252')).toBe('€é')
  expect(decodeSample(new Uint8Array([0,0x41]), 'UTF-16BE')).toBe('A')
  expect(() => decodeSample(new Uint8Array([0xe9]))).toThrow()
  expect(() => decodeSample(new Uint8Array([0x41]), 'UTF-16LE')).toThrow()
})

type Binding = Recipe['bindings'][number]
const binding: Binding = {
  alias: 'Quotes', providerId: crypto.randomUUID(), version: 1,
  fields: [{ name: 'symbol', type: 'STRING', nullable: false }, { name: 'units', type: 'INT32', nullable: false }],
}

test('example samples follow the binding fields and offline formats', () => {
  for (const format of ['SQLITE', 'H2', 'CSV'] as const) {
    expect(exampleSample({ ...binding, source: { format } })).toBe('symbol,units\nNorth,1\nSouth,2\n')
  }
  for (const format of ['JSON', 'HTTP_JSON'] as const) {
    const example = exampleSample({ ...binding, source: { format, member: 'quotes' } })
    expect(JSON.parse(example)).toEqual({ quotes: [{ symbol: 'North', units: 1 }, { symbol: 'South', units: 2 }] })
  }
  expect(exampleSample({ ...binding, source: { format: 'XML', root: 'quotes', row: 'quote' } }))
    .toContain('<quotes><quote><symbol>North</symbol><units>1</units></quote>')
  expect(exampleSample({ ...binding, source: { format: 'CSV', delimiter: ';', headerRecord: 2 } }))
    .toBe('\nsymbol;units\nNorth;1\nSouth;2\n')
  expect(exampleSample()).toBe('id,name\n001,North\n002,South\n')
})

test('examples honour positional CSV and supply enough records for each range', () => {
  expect(exampleSample({ ...binding, source: { format: 'CSV', headerRecord: 0 } })).toBe('North,1\nSouth,2\n')
  expect(exampleSample({ ...binding, source: { format: 'CSV', headerRecord: 2, first: 5, last: 6 } })
    .trimEnd().split('\n')).toHaveLength(6)
  expect(exampleSample({ ...binding, source: { format: 'SQLITE', first: 4, last: 5 } })
    .trimEnd().split('\n')).toHaveLength(6)
  expect(JSON.parse(exampleSample({ ...binding, source: { format: 'HTTP_JSON', last: 4 } }))).toHaveLength(4)
  expect(exampleSample({ ...binding, source: { format: 'XML', first: 4 } }).match(/<row>/g)?.length).toBeGreaterThanOrEqual(4)
})

test('connection and parameter edits invalidate only the sample that was bound to those values', () => {
  const connection = { id: crypto.randomUUID(), version: 1, query: {
    statement: 'select * from quotes where id > ?', parameters: [{ name: 'lower', type: 'INT32' as const, value: '1' }],
  } }
  const quotes = { ...binding, connection }
  const labels = { ...binding, alias: 'Labels' }
  const text = JSON.stringify({ Quotes: 'old', Labels: 'unchanged' })
  expect(samplesAfterEdit(text, [quotes, labels], [quotes, labels])).toBe(text)
  const changed = { ...connection.query, parameters: [{ name: 'lower', type: 'INT32' as const, value: '2' }] }
  for (const pin of [{ ...connection, version: 2 }, { ...connection, query: changed }]) {
    const next = { ...quotes, connection: pin }
    expect(JSON.parse(samplesAfterEdit(text, [quotes, labels], [next, labels]))).toEqual({ Quotes: '', Labels: 'unchanged' })
    expect(samplesAfterEdit('old', [quotes], [next])).toBe('')
  }
})
