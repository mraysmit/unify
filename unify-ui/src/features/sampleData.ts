import type { Recipe } from '../api/configuration'

type Binding = Recipe['bindings'][number]

export function decodeSample(bytes: Uint8Array, encoding = 'UTF-8') {
  // Browser TextDecoder treats ISO-8859-1 as Windows-1252. Preserve the C1 bytes.
  if (encoding === 'ISO-8859-1') {
    let text = ''
    for (let i = 0; i < bytes.length; i += 8192)
      text += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return text
  }
  if (encoding === 'windows-1252' && bytes.some(b => [129, 141, 143, 144, 157].includes(b)))
    throw Error('Invalid Windows-1252 byte')
  return new TextDecoder(encoding, { fatal: true }).decode(bytes)
}

export async function readSample(file: File, binding?: Binding) {
  if (!file.size || file.size > 262144) throw Error('File size')
  return decodeSample(new Uint8Array(await file.arrayBuffer()), binding?.source?.encoding ?? 'UTF-8')
}

/** Never carry records to another connection, provider version or source query. */
export function samplesAfterEdit(text: string, before: Binding[], after: Binding[]) {
  if (!text || !before.length) return text
  const changed = after.filter(b => {
    const old = before.find(item => item.alias === b.alias)
    return !old || old.providerId !== b.providerId || old.version !== b.version || old.source?.encoding !== b.source?.encoding ||
      JSON.stringify(old.connection ?? null) !== JSON.stringify(b.connection ?? null)
  })
  if (!changed.length && after.length === before.length) return text
  if (before.length === 1 || after.length <= 1) return ''
  try {
    const previous = JSON.parse(text) as Record<string, unknown>
    return JSON.stringify(Object.fromEntries(after.map(b =>
      [b.alias, changed.includes(b) || typeof previous[b.alias] !== 'string' ? '' : previous[b.alias]])), null, 2)
  } catch { return '' }
}

function value({ name, type }: Binding['fields'][number], n: number) {
  switch (type) {
    case 'STRING': return name === 'id' ? '00' + n : n === 1 ? 'North' : 'South'
    case 'INT32': return n
    case 'DOUBLE': return n + 0.5
    case 'BOOLEAN': return n === 1
    case 'DATE': return '2026-01-0' + n
    case 'TIME': return '09:00:0' + n
    case 'LOCAL_DATETIME': return '2026-01-0' + n + 'T09:00:00'
  }
}

export function exampleSample(binding?: Binding) {
  if (!binding) return 'id,name\n001,North\n002,South\n'
  const { fields, source } = binding
  const csv = source?.format === 'CSV' ? source : undefined
  const header = csv ? csv.headerRecord ?? 1 : 0
  const start = (source?.first ?? (header + 1)) - header
  const count = Math.max(2, start + 1, (source?.last ?? header) - header)
  // Avoid allocating unbounded examples for ranges that require a real input file.
  if (count > 1000 || header > 262144) return ''
  const rows = Array.from({ length: count }, (_, i) => fields.map(field => value(field, i % 2 + 1)))
  if (source?.format === 'JSON' || source?.format === 'HTTP_JSON') {
    const records = rows.map(values => Object.fromEntries(fields.map(({ name }, i) => [name, values[i]])))
    return JSON.stringify(source.member ? { [source.member]: records } : records)
  }
  if (source?.format === 'XML') {
    const ns = source.namespace || null
    const doc = document.implementation.createDocument(ns, source.root || 'records')
    for (const values of rows) {
      const row = doc.documentElement.appendChild(doc.createElementNS(ns, source.row || 'row'))
      fields.forEach(({ name }, i) => {
        row.appendChild(doc.createElementNS(ns, name)).textContent = String(values[i])
      })
    }
    return new XMLSerializer().serializeToString(doc)
  }
  // Offline database samples use the default CSV dialect.
  const delimiter = csv?.delimiter ?? ','
  const quote = csv?.quote ?? '"'
  const end = csv?.separator ?? '\n'
  function cell(text: string) {
    return text.includes(delimiter) || text.includes(quote) || /[\r\n]/.test(text) || text === csv?.nullToken
      ? quote + text.replaceAll(quote, quote + quote) + quote : text
  }
  const records = header === 0 && csv ? rows : [fields.map(f => f.name), ...rows]
  return end.repeat(Math.max(0, header - 1)) + records
    .map(row => row.map(item => cell(String(item))).join(delimiter) + end).join('')
}
