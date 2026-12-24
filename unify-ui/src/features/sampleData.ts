import type { Recipe } from '../api/configuration'

type Binding = Recipe['bindings'][number]

/** Never carry records to another connection, provider version or source query. */
export function samplesAfterEdit(text: string, before: Binding[], after: Binding[]) {
  if (!text || !before.length) return text
  const changed = after.filter(b => {
    const old = before.find(item => item.alias === b.alias)
    return !old || old.providerId !== b.providerId || old.version !== b.version ||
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
  const rows = [1, 2].map(n => fields.map(field => value(field, n)))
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
  const csv = source?.format === 'CSV' ? source : undefined
  const delimiter = csv?.delimiter ?? ','
  const quote = csv?.quote ?? '"'
  const end = csv?.separator ?? '\n'
  function cell(text: string) {
    return text.includes(delimiter) || text.includes(quote) || /[\r\n]/.test(text) || text === csv?.nullToken
      ? quote + text.replaceAll(quote, quote + quote) + quote : text
  }
  const header = Math.min(262144, Math.max(1, csv?.headerRecord ?? 1))
  return end.repeat(header - 1) + [fields.map(f => f.name), ...rows]
    .map(row => row.map(item => cell(String(item))).join(delimiter) + end).join('')
}
