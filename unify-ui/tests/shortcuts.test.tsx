import { afterEach, expect, test } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { configuration } from '../src/api/configuration'
import { Navigator } from '../src/features/Navigator'
import { Dialog } from '../src/features/Controls'

afterEach(cleanup)

test('a queued close event cannot dismiss a newly reopened dialog', () => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  let closed = 0
  const windowFor = (open: boolean) =>
    <Dialog open={open} title="Search workspace" close={() => { closed++ }}><input /></Dialog>
  const view = render(windowFor(true))
  const dialog = view.getByRole('dialog') as HTMLDialogElement
  view.rerender(windowFor(false))
  view.rerender(windowFor(true))
  fireEvent(dialog, new Event('close'))
  expect(closed).toBe(0)
  dialog.close()
  fireEvent(dialog, new Event('close'))
  expect(closed).toBe(1)
})

function listen(blocked = false) {
  const actions: string[] = []
  const scope = { org: crypto.randomUUID(), ns: crypto.randomUUID(), ws: crypto.randomUUID() }
  render(<Navigator blocked={blocked} scope={scope} client={configuration(() => 'test', () => {})}
    show={mode => actions.push(String(mode))} go={path => actions.push(path)}
    jump={index => actions.push(String(index))} inspect={item => actions.push(item.name)}
    preview={() => actions.push('preview')} save={() => actions.push('save')} />)
  return actions
}

test('only the displayed key combinations invoke workbench actions', () => {
  const actions = listen()
  for (const key of ['k', 'Enter', 's']) {
    fireEvent.keyDown(window, { key })
    fireEvent.keyDown(window, { key, ctrlKey: true, repeat: true })
    fireEvent.keyDown(window, { key, ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(window, { key, ctrlKey: true, altKey: true })
    fireEvent.keyDown(window, { key, ctrlKey: true })
    fireEvent.keyDown(window, { key, metaKey: true })
  }
  expect(actions).toEqual(['search', 'search', 'preview', 'preview', 'save', 'save'])
})

test('shortcuts never run behind a busy editor, a dialog, help or the open context menu', () => {
  function pressKeys() {
    for (const key of ['k', 'Enter', 's']) fireEvent.keyDown(window, { key, ctrlKey: true })
  }
  const blocked = listen(true)
  pressKeys()
  expect(blocked).toEqual([])
  cleanup()
  const actions = listen()
  for (const overlay of [<dialog open />, <div role="dialog" />, <button className="scopeSwitch" aria-expanded="true" />]) {
    const view = render(overlay)
    pressKeys()
    view.unmount()
  }
  expect(actions).toEqual([])
  fireEvent.keyDown(window, { key: 'Enter', ctrlKey: true })
  expect(actions).toEqual(['preview'])
})
