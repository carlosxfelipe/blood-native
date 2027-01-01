import './hooks.mts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'

const { Browser, textSize } = await import('../web/browser.ts')
const { DomFabric } = await import('../web/dom.ts')
const { textSizes } = await import('../web/inspector.ts')

class FakeElement {
  attributes = new Map<string, string>()
  children: (FakeElement | string)[] = []
  firstElementChild = null
  style: Record<string, string> = {}
  textContent = ''
  onclick = () => {}
  addEventListener() {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  insertBefore(child: FakeElement) {
    this.children.push(child)
  }
  append(...children: (FakeElement | string)[]) {
    this.children.push(...children)
  }
}

function page(t: TestContext) {
  const names = ['document', 'window', 'matchMedia', 'addEventListener', 'dispatchEvent', 'devicePixelRatio', 'getComputedStyle', 'MutationObserver']
  const scope = globalThis as unknown as Record<string, unknown>
  const before = names.map((name) => scope[name])
  t.after(() => names.forEach((name, at) => { scope[name] = before[at] }))
  const view = new EventTarget()
  const vars = new Map<string, string>()
  const root = { dataset: {} as Record<string, string>, style: { setProperty: (name: string, value: string) => vars.set(name, value) } }
  Object.assign(scope, {
    document: { documentElement: root, createElement: () => new FakeElement() },
    window: view,
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    addEventListener: () => {},
    dispatchEvent: (event: Event) => view.dispatchEvent(event),
    devicePixelRatio: 1,
    getComputedStyle: () => ({ direction: 'ltr' }),
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  })
  return vars
}

const resolve = (value: string, vars: Map<string, string>) => {
  const [, points, fallback] = value.match(/^calc\(([\d.]+)px \* var\(--text, ([\d.]+)\)\)$/) ?? [value, parseFloat(value), undefined]
  return Number(points) * Number(fallback === undefined ? 1 : (vars.get('--text') ?? fallback))
}

test('the app hears the text size and hears it go back', (t) => {
  page(t)
  const browser = new Browser({ offsetWidth: 393, offsetHeight: 852 } as HTMLElement, 0, 0, [])
  const scales: number[] = []
  const read = () => {
    const numbers: number[] = []
    browser.write({ word: () => {}, num: (value: number) => numbers.push(value) } as any)
    scales.push(numbers[3])
  }
  browser.watch(read)
  read()
  textSize(2)
  textSize(1)
  browser.unwatch()
  textSize(1.5)
  assert.deepEqual(scales, [1, 2, 1])
})

test('a wrapped label and a span inside it grow once, and shrink back', (t) => {
  const vars = page(t)
  const dom = new DomFabric(new FakeElement() as any, { top: 0, bottom: 0 })
  const label = dom.createNode(2, 'Paragraph', 1, { numberOfLines: 2, fontSize: 20, lineHeight: 24, letterSpacing: 0.5, padding: 8 }, {})
  const bigger = dom.createNode(4, 'VirtualText', 1, { fontSize: 30 }, {})
  const same = dom.createNode(6, 'VirtualText', 1, { color: -1 }, {})
  dom.appendChild(label, bigger)
  dom.appendChild(label, same)
  const root = (dom as any).root as FakeElement
  dom.completeRoot(1, [label])
  const shown = root.children[0] as FakeElement
  const [span, plain] = shown.children as FakeElement[]
  const sizes = () => [shown.style.fontSize, shown.style.lineHeight, shown.style.letterSpacing, span.style.fontSize].map((value) => resolve(value, vars))
  textSize(2)
  assert.deepEqual(sizes(), [40, 48, 1, 60])
  assert.equal(plain.style.fontSize, undefined)
  assert.equal(shown.style.paddingTop, '8px')
  textSize(1)
  assert.deepEqual(sizes(), [20, 24, 0.5, 30])
})

test('text and fields without a size of their own grow too', () => {
  const styles = readFileSync(new URL('../web/page.html', import.meta.url), 'utf8')
  const sizes = styles.split('\n').filter((line) => /^\.bn-(text|input) \{/.test(line)).map((line) => line.match(/font-size: ([^;]+);/)![1])
  assert.deepEqual(sizes, Array(2).fill('calc(14px * var(--text, 1))'))
})

test('text with flex gets narrower than its longest word, as on a phone', () => {
  const styles = readFileSync(new URL('../web/page.html', import.meta.url), 'utf8')
  const rule = styles.split('\n').find((line) => line.startsWith('.bn-text {'))!
  assert.match(rule, / min-width: 0; /)
})

test('the inspector offers three sizes and marks the chosen one', (t) => {
  page(t)
  const chosen: number[] = []
  const group = textSizes((scale) => chosen.push(scale)) as unknown as FakeElement
  const buttons = group.children.slice(1) as FakeElement[]
  const pressed = () => buttons.map((button) => button.attributes.get('aria-pressed'))
  assert.equal(group.attributes.get('role'), 'group')
  assert.equal(group.attributes.get('aria-label'), 'Text size')
  assert.deepEqual(buttons.map((button) => button.textContent), ['100%', '150%', '200%'])
  assert.deepEqual(pressed(), ['true', 'false', 'false'])
  buttons[2].onclick()
  assert.deepEqual(pressed(), ['false', 'false', 'true'])
  buttons[0].onclick()
  assert.deepEqual(pressed(), ['true', 'false', 'false'])
  assert.deepEqual(chosen, [2, 1])
})
