import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { font, theme, tokens } from '../src/theme'

const reference = readFileSync('../ui-mockup/presentation/workbench.css', 'utf8')
const styles = readFileSync('src/theme.css', 'utf8') + readFileSync('src/workbench.css', 'utf8')
const root = (css: string) => css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')))
const flat = (value: string | undefined) => value?.replace(/\s+/g, ' ').trim()
const custom = (css: string) => new Map([...root(css).matchAll(/--([\w-]+):\s*([^;]+);/g)].map(m => [m[1], flat(m[2])]))

test('the theme has every value of the reference design', () => {
  const expected = custom(reference)
  expect(expected.size).toBeGreaterThan(15)
  expect(Object.fromEntries(Object.entries(tokens))).toEqual(Object.fromEntries(expected))
  for (const [name, value] of expected) expect([name, custom(styles).get(name)]).toEqual([name, value])
  expect(flat(/font-family:\s*([^;]+);/.exec(root(reference))?.[1])).toBe(font)
  expect(root(styles)).toContain(font)
  expect(theme.token?.colorPrimary).toBe(expected.get('blue'))
})

test('every colour in the product comes from the reference design', () => {
  const allowed = reference.toLowerCase()
  const used = new Set([...styles.matchAll(/#[0-9a-f]{3,8}\b/gi)].map(m => m[0].toLowerCase()))
  expect([...used].filter(colour => !allowed.includes(colour))).toEqual([])
})
