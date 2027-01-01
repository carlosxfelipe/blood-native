import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import type { ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { repository } from '../tools/project.mjs'
import type { FakeNode } from './fake-native.mts'
import { HiddenBrowser } from './hidden-browser.mts'
import { fabric, fake, openScript, wait } from './open.mts'

const { Host } = await import('../src/host.ts')
const { Output, Writer } = await import('../src/wire.ts')

const EV = { Env: 2, Timer: 4, Frame: 5, Reply: 7, Back: 9, Zone: 12 }
const OP = { Timer: 10, Frame: 12, Call: 14, Back: 17 }

const APP = `namespace app

@derive(Eq, std.Json)
pub struct State {
    count: u64 = 0
    first: u64 = 0
    removed: u64 = 0
    rows: u64 = 3
}

@derive(Eq)
pub enum Msg { More, Add, Remove(u64), Break, Spin }

pub fn on(mut s: State, move msg: Msg, mut _: native.Cmds<Msg>) {
    match move msg {
        .More => { s.count += 1 }
        .Add => { s.rows += 1 }
        .Remove(row) => {
            s.first = row + 1
            s.removed += 1
        }
        .Break => {
            let two: [u64; 2] = [1, 2]
            s.count = two[s.count + 2]
        }
        .Spin => {
            while s.rows > 0 { s.count += 1 }
        }
    }
}

pub fn draw(s: State, mut v: native.View<Msg>) {
    v.col("page", native.Style { flex: 1.0 }) { v =>
        v.text("count", "count \${s.count}", native.Style {})
        v.text("removed", "removed \${s.removed}", native.Style {})
        v.button("more", "More", .More, native.Style {})
        v.button("add", "Add", .Add, native.Style {})
        v.button("break", "Break", .Break, native.Style {})
        v.button("spin", "Spin", .Spin, native.Style {})
        for row in s.first..s.rows { v.button("row\$row", "Row \$row", .Remove(row), native.Style {}) }
        v.list("list", 1000, 40.0, native.Style { height: 400.0 }) { v, i => v.text("line", "line \$i", native.Style {}) }
    }
}
`

const root = mkdtempSync(join(tmpdir(), 'blood-native-hidden-'))
cpSync(join(repository, 'template/src/package.blood'), join(root, 'src/package.blood'))
writeFileSync(join(root, 'package.json'), '{ "name": "hidden", "blood-native": { "engine": "hidden-browser" } }')
writeFileSync(join(root, 'src/main.blood'), APP)

const browser = new HiddenBrowser(fabric)
browser.put(true)
const { withBloodNative } = createRequire(import.meta.url)('../metro.js')
const metro = withBloodNative({ projectRoot: root }, { watch: false })
await browser.serve(metro.server.enhanceMiddleware((_: unknown, response: ServerResponse) => response.end()))
await fetch(fake.bundle)

const script = join(root, '.blood-native/app.js')
const compiled = join(root, '.blood-native/hidden.wasm')
const app = openScript(script)
const inside = new WebAssembly.Module(readFileSync(compiled))
const DIRECT = 'require("blood-native").run({ open: globalThis.direct })'
Object.assign(globalThis, { direct: () => new WebAssembly.Instance(inside, { env: {} }).exports })

const stop = () => (globalThis as any).RN$stopSurface(1)

after(() => {
  stop()
  rmSync(root, { recursive: true, force: true })
  setTimeout(() => process.exit(), 300)
})

const says = (text: string) => app.until(() => app.says(text), 20_000)
const button = (label: string) => app.node((node) => node.children.some((child) => child.view === 'Paragraph' && child.children[0]?.props.text === label))!
const press = (node: FakeNode) => {
  fabric.touch(node, 'topTouchStart')
  fabric.touch(node, 'topTouchEnd')
}
const start = async (os = 'ios') => {
  stop()
  fake.os = os
  app.reload()
  fake.runnables.main({ rootTag: 1 })
  await says('count 0')
}
const drawn = () => app.until(() => app.stats()?.steps ?? 0, 20_000)
const own = () => fabric.sketch().split('\n').filter((line) => !line.includes('ExpoDomWebView')).join('\n')

beforeEach(() => start())

for (const os of ['ios', 'android']) {
  test(`${os}: an app draws the same in the hidden browser and without it`, async () => {
    const use = async () => {
      press(button('More'))
      press(button('Row 0'))
      fabric.send(app.node((node) => node.view === 'ScrollView')!, 'topScroll', { contentOffset: { x: 0, y: 8000 } })
      await says('line 200')
      await says('removed 1')
      return own()
    }
    await start(os)
    assert.equal(app.stats()!.engine, 'wasm')
    const hidden = await use()
    assert.equal(browser.page.messages, 0)
    app.reload(DIRECT)
    await says('count 0')
    assert.equal(app.stats()!.engine, 'javascript')
    assert.equal(browser.pages.size, 0)
    assert.equal(await use(), hidden)
  })
}

test('a save keeps the state, the root view and the page', async () => {
  const tag = () => app.node((node) => node.view === 'RNCSafeAreaProvider')!.tag
  const before = { tag: tag(), page: browser.page }
  press(button('More'))
  await says('count 1')
  app.reload()
  await drawn()
  assert.equal(app.stats()!.reload, 'restored')
  assert.ok(app.says('count 1'))
  assert.deepEqual({ tag: tag(), page: browser.page }, before)
  press(button('More'))
  await says('count 2')
})

test('two quick saves keep the state and the root view', async () => {
  const tag = () => app.node((node) => node.view === 'RNCSafeAreaProvider')!.tag
  const before = tag()
  press(button('More'))
  await says('count 1')
  app.reload()
  app.reload()
  await drawn()
  assert.ok(app.says('count 1'))
  assert.equal(tag(), before)
})

test('the state comes back after a compile error', async () => {
  press(button('More'))
  await says('count 1')
  app.breakWith('src/main.blood:3:1 nothing here is called foo')
  assert.ok(app.texts().some((text) => text.includes('nothing here is called foo')))
  app.reload()
  await says('count 1')
})

test('an app that stopped starts again with the next save', async (t) => {
  t.mock.method(console, 'error', () => {})
  press(button('Break'))
  await says('Your app stopped')
  app.reload()
  await says('count 0')
  press(button('More'))
  await says('count 1')
})

test('an app that the phone could not show starts again with the next save', async (t) => {
  t.mock.method(console, 'error', () => {})
  const { committed } = fabric
  fabric.committed = () => {
    fabric.committed = committed
    throw new Error('the phone said no')
  }
  press(button('More'))
  await says('the phone said no')
  app.reload()
  await says('count 0')
})

test('a compiled app that is missing is told, and the next save goes on', async (t) => {
  t.mock.method(console, 'error', () => {})
  renameSync(compiled, `${compiled}.away`)
  app.reload()
  await app.until(() => app.texts().some((text) => text.includes('no such file')), 20_000)
  renameSync(`${compiled}.away`, compiled)
  app.reload()
  await says('count 0')
})

test('a loop that never ends is reported and gone after the next save', async (t) => {
  t.mock.method(console, 'error', () => {})
  press(button('Spin'))
  await browser.late()
  await app.until(() => app.texts().some((text) => text.includes('no answer for 10 seconds. Look for a loop that never ends')))
  app.reload()
  await says('count 0')
})

test('a save during a loop that never ends gets through', async () => {
  press(button('Spin'))
  await wait(30)
  app.reload()
  await browser.late()
  await drawn()
  press(button('More'))
  await says('count 1')
})

test('taps that come while the engine is busy are all counted', async () => {
  for (let i = 0; i < 3; i++) press(button('More'))
  await says('count 3')
})

test('a tap on a row that has gone does not reach the row that took its place', async () => {
  const gone = button('Row 0')
  press(gone)
  press(button('Add'))
  press(gone)
  await says('Row 3')
  await wait(50)
  assert.ok(app.says('removed 1'))
  assert.ok(app.says('Row 1'))
})

test('whatever happens while the engine is busy reaches it one by one, in order', async () => {
  const steps: number[] = []
  let answered!: (output: InstanceType<typeof Output>) => void
  const engine = {
    kind: 'wasm' as const,
    listen: (run: typeof answered) => void (answered = run),
    step: (input: InstanceType<typeof Writer>) => {
      steps.push(input.words[3])
      return null
    },
    save: () => null,
    load: () => false,
    close: () => {},
  }
  let changed!: () => void
  let goBack!: () => void
  let reply!: (ok: boolean, status: number, body: string) => void
  const device = {
    write: () => {},
    unwatch: () => {},
    watch: (run: typeof changed) => void (changed = run),
    onBack: (run: typeof goBack) => ({ remove: () => {}, run: (goBack = run) }),
    call: (_: string, __: string, ___: string, run: typeof reply) => void (reply = run),
  }
  const answer = (...words: number[]) => {
    const output = new Output(words.length * 4)
    output.words.set(words)
    output.begin(words.length * 4)
    answered(output)
  }
  const host = new Host(9, engine, device as any, (error) => assert.fail(error))
  host.start()
  answer(OP.Timer, 5, 0, OP.Frame, OP.Call, 7, 0, 0, 0, OP.Back, 1)
  changed()
  goBack()
  reply(true, 200, '')
  goBack()
  changed()
  await wait(30)
  assert.deepEqual(steps, [EV.Zone, EV.Env])
  for (let i = 0; i < 7; i++) answer()
  assert.deepEqual(steps, [EV.Zone, EV.Env, EV.Back, EV.Reply, EV.Back, EV.Env, EV.Timer, EV.Frame])
  host.stop()
})

test('only the last of the scroll events that wait is sent', async () => {
  const list = app.node((node) => node.view === 'ScrollView')!
  const { steps } = app.stats()!
  for (let y = 0; y <= 20_000; y += 200) fabric.send(list, 'topScroll', { contentOffset: { x: 0, y } })
  await says('line 500')
  assert.ok(app.stats()!.steps - steps < 6, `${app.stats()!.steps - steps} steps`)
})

test('the app starts again when the system closes the hidden browser', async () => {
  press(button('More'))
  await says('count 1')
  const { page } = browser
  browser.kill()
  assert.ok(app.says('count 1'))
  await says('count 0')
  assert.notEqual(browser.page, page)
  assert.equal(browser.pages.size, 1)
  press(button('More'))
  await says('count 1')
})

test('an app that does not ask for the hidden browser has none', async () => {
  const other = join(root, 'other')
  cpSync(join(root, 'src/package.blood'), join(other, 'src/package.blood'))
  writeFileSync(join(other, 'package.json'), '{ "name": "other" }')
  writeFileSync(join(other, 'src/main.blood'), 'not blood')
  const next = await new Promise((done) => {
    const { server } = withBloodNative({ projectRoot: other }, { watch: false })
    server.enhanceMiddleware(() => done('next'))({ url: '/blood-native/app.wasm' }, { writeHead: () => {}, end: () => done('hidden') }, () => {})
  })
  assert.equal(next, 'next')
})

for (const bridge of ['off', 'gone'] as const) {
  test(`the app works the same when the bridge inside Expo's view is ${bridge}`, async (t) => {
    t.after(() => (browser.bridge = 'on'))
    browser.bridge = bridge
    await start()
    press(button('More'))
    press(button('More'))
    await says('count 2')
    app.reload()
    await drawn()
    assert.ok(app.says('count 2'))
    assert.equal(app.stats()!.reload, 'restored')
    assert.equal(app.stats()!.engine, 'wasm')
    assert.ok(browser.page.messages)
  })
}

test('a surface that closes takes its page with it', () => {
  stop()
  app.breakWith('broken')
  fake.runnables.main({ rootTag: 1 })
  assert.equal(browser.pages.size, 0)
})

test('a worker error after startup stops the app without requesting JavaScript', async (t) => {
  t.mock.method(console, 'error', () => {})
  press(button('Spin'))
  await app.until(() => browser.page.clocks.size)
  const [thread] = browser.page.threads
  thread.emit('error', new Error('Worker stopped'))
  await says('Your app stopped')
  assert.equal(browser.asked, 0)
})

for (const stage of ['page', 'script']) {
  test(`closing the page during the ${stage} fetch stops loading`, async (t) => {
    const load = globalThis.fetch
    browser.bridge = 'gone'
    t.after(() => (browser.bridge = 'on'))
    const requests: string[] = []
    t.mock.method(globalThis, 'fetch', async (url: string) => {
      const response = await load(url)
      const kind = url.endsWith('hidden.js') ? 'script' : 'page'
      requests.push(kind)
      if (kind === stage) browser.page.close()
      return response
    })
    fake.runnables.main({ rootTag: 1 })
    const page = browser.page
    await page.loaded
    assert.deepEqual(requests, stage === 'page' ? ['page'] : ['page', 'script'])
    assert.equal(page.messages, 0)
  })
}

for (const [why, lack] of [
  ['the worker script fails to load', () => (browser.failWorker = true)],
  ['the app has no hidden browser', () => browser.put(false)],
  ['the hidden browser has no WebAssembly', () => (browser.plain = true)],
] as const) {
  test(`the app asks for JavaScript once and runs it when ${why}`, async (t) => {
    const warn = t.mock.method(console, 'warn', () => {})
    lack()
    t.after(() => {
      browser.put(true)
      browser.plain = false
      browser.failWorker = false
      browser.asked = 0
    })
    fake.runnables.main({ rootTag: 1 })
    await app.until(() => browser.asked, 8000)
    assert.ok(app.says('One moment'))
    assert.match(String(warn.mock.calls.at(-1)!.arguments[0]), /runs as JavaScript/)
    await app.until(() => readFileSync(script, 'utf8').includes('code:'), 300_000)
    app.reload(readFileSync(script, 'utf8'))
    await says('count 0')
    assert.equal(app.stats()!.engine, 'javascript')
    assert.equal(browser.asked, 1)
  })
}

test('the hidden browser has a minute to start, then the app asks for JavaScript', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const later = globalThis.setTimeout
  const limits: [end: () => void, ms: number][] = []
  t.mock.method(globalThis, 'setTimeout', (run: () => void, ms = 0) => (ms < 20_000 ? later(run, ms) : limits.push([run, ms])))
  t.after(() => {
    browser.silent = false
    browser.asked = 0
  })
  browser.silent = true
  fake.runnables.main({ rootTag: 1 })
  assert.deepEqual(limits.map(([, ms]) => ms), [60_000])
  assert.equal(browser.asked, 0)
  limits[0][0]()
  await app.until(() => browser.asked, 8000)
  assert.match(String(warn.mock.calls.at(-1)!.arguments[0]), /it did not start/)
})

test('a ready or closed hidden page releases its startup timer', async (t) => {
  const later = globalThis.setTimeout
  const clear = globalThis.clearTimeout
  const pending = new Set<unknown>()
  t.mock.method(globalThis, 'setTimeout', (run: () => void, ms = 0, ...args: unknown[]) => {
    const id = later(run, ms, ...args)
    if (ms === 60_000) pending.add(id)
    return id
  })
  t.mock.method(globalThis, 'clearTimeout', (id: ReturnType<typeof setTimeout>) => {
    pending.delete(id)
    clear(id)
  })
  t.after(() => { browser.silent = false })
  stop()
  browser.silent = true
  fake.runnables.main({ rootTag: 1 })
  assert.equal(pending.size, 1)
  stop()
  assert.equal(pending.size, 0)
  browser.silent = false
  fake.runnables.main({ rootTag: 1 })
  await says('count 0')
  assert.equal(pending.size, 0)
})
