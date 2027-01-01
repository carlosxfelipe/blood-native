import './hooks.mts'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { test, type TestContext } from 'node:test'

const { Browser } = await import('../web/browser.ts')
const { DomFabric } = await import('../web/dom.ts')

function setup(t: TestContext) {
  class Element extends EventTarget {
    dataset: Record<string, string> = {}
    style = { colorScheme: '' }
    id = ''
    textContent = ''
    children: Element[] = []
    tag: string
    constructor(tag: string) {
      super()
      this.tag = tag
    }
    attrs = new Map<string, string>()
    setAttribute(name: string, value: string) { this.attrs.set(name, value) }
    parent?: Element
    append(...children: Element[]) {
      for (const child of children) child.parent = this
      this.children.push(...children)
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this)
    }
    showModal() {}
  }
  const body = new Element('body')
  const app = new Element('div')
  const events = new EventTarget()
  const previous = {
    document: globalThis.document,
    addEventListener: globalThis.addEventListener,
    removeEventListener: globalThis.removeEventListener,
    matchMedia: globalThis.matchMedia,
  }
  t.after(() => { Object.assign(globalThis, previous) })
  Object.assign(globalThis, {
    document: { body, createElement: (tag: string) => new Element(tag), getElementById: () => app },
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    matchMedia: () => ({}),
  })
  const browser = new Browser(app as unknown as HTMLElement, 0, 0, [])
  const answers: [number, string][] = []
  const choices = [['Cancel', 'cancel'], ['Confirm', 'default']]
  const ask = (title: string, message: string, scheme?: string) => {
    const args = scheme === undefined ? [title, message, choices] : [title, message, choices, scheme]
    return browser.call('alert', 'ask', JSON.stringify(args), (ok, index, label) => {
      assert.ok(ok)
      answers.push([index, label])
    })
  }
  return { app, body, events, ask, answers, browser }
}

test('open questions keep their names and messages across app renders', (t) => {
  const { app, body, ask, answers } = setup(t)
  ask('Remove?', 'This cannot be undone.')
  ask('Continue?', '')
  const dom = new DomFabric(app as unknown as HTMLElement, { top: 0, bottom: 0 })
  dom.completeRoot(1, [])
  assert.equal(body.children.length, 2)
  const [first, second] = body.children
  const read = (box: typeof first, attr: string) => body.children.flatMap((dialog) => dialog.children).find((child) => child.id === box.attrs.get(attr))?.textContent
  assert.equal(read(first, 'aria-labelledby'), 'Remove?')
  assert.equal(read(first, 'aria-describedby'), 'This cannot be undone.')
  assert.equal(read(second, 'aria-labelledby'), 'Continue?')
  assert.equal(second.attrs.has('aria-describedby'), false)
  assert.deepEqual(second.children.map((child) => child.tag), ['b', 'button', 'button', 'div'])
  for (const box of [first, second]) assert.equal(box.children.at(-1)?.attrs.get("aria-live"), "polite")
  second.children[1].dispatchEvent(new Event('click'))
  assert.deepEqual(body.children, [first])
  first.children[3].dispatchEvent(new Event('click'))
  assert.equal(body.children.length, 0)
  assert.deepEqual(answers, [[0, 'Cancel'], [1, 'Confirm']])
})

test('stopping a pending question removes its dialog and listeners without answering', (t) => {
  const { body, events, ask, answers } = setup(t)
  const before = getEventListeners(events, 'keydown').length
  const stop = ask('Continue?', '')
  const [dialog] = body.children
  assert.equal(getEventListeners(events, 'keydown').length, before + 1)
  assert.ok(stop)
  stop()
  assert.equal(body.children.length, 0)
  assert.equal(getEventListeners(events, 'keydown').length, before)
  dialog.dispatchEvent(new Event('cancel'))
  dialog.children[2].dispatchEvent(new Event('click'))
  assert.deepEqual(answers, [])
})

test('each web question can override the document color scheme independently', (t) => {
  const { body, ask } = setup(t)
  ask('Dark?', '', 'dark')
  ask('Light?', '', 'light')
  ask('System?', '')
  assert.deepEqual(body.children.map((box) => box.style.colorScheme), ['dark', 'light', ''])
})

test('preview background overrides reset without changing alert schemes', (t) => {
  const { browser, body, ask } = setup(t)
  const preview = (scheme: string) => browser.call('preview', 'scheme', JSON.stringify([scheme]), () => {})
  preview('dark')
  assert.equal(body.dataset.previewScheme, 'dark')
  ask('Default?', '')
  ask('Light?', '', 'light')
  preview('light')
  assert.equal(body.dataset.previewScheme, 'light')
  preview('auto')
  assert.equal(body.dataset.previewScheme, undefined)
  assert.deepEqual(body.children.map((box) => box.style.colorScheme), ['', 'light'])
  preview('dark')
  browser.unwatch()
  assert.equal(body.dataset.previewScheme, undefined)
})
