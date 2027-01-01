import { once } from 'node:events'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createContext, runInContext, type Context } from 'node:vm'
import { Worker } from 'node:worker_threads'
import type { FakeFabric, FakeNode } from './fake-native.mts'
import { wait } from './open.mts'
import { fake } from './react-native.mts'

const VIEW = 'ViewManagerAdapter_ExpoDomWebViewModule'

const THREAD = `
const { parentPort, workerData } = require('node:worker_threads')
const early = []
const load = fetch
Object.assign(globalThis, {
  onmessage: null,
  postMessage: (data) => parentPort.postMessage(data),
  fetch: (path) => load(new URL(path, workerData.script)),
})
parentPort.on('message', (data) => (globalThis.onmessage ? globalThis.onmessage({ data }) : early.push({ data })))
load(workerData.script).then(async (response) => {
  if (!response.ok) throw new Error('Worker script failed: ' + response.status)
  const text = await response.text()
  if (workerData.plain) delete globalThis.WebAssembly
  ;(0, eval)(text)
  for (const message of early) globalThis.onmessage(message)
})
`

class Page {
  readonly threads = new Set<Worker>()
  readonly clocks = new Set<() => void>()
  readonly node: FakeNode
  readonly loaded: Promise<void>
  messages = 0
  private readonly browser: HiddenBrowser
  private closed = false
  private scope: Context | null = null

  constructor(node: FakeNode, browser: HiddenBrowser) {
    this.node = node
    this.browser = browser
    this.loaded = this.load(node.props.source.uri)
  }

  private async load(address: string) {
    if (this.browser.silent) return
    const html = await (await fetch(address)).text()
    if (this.closed) return
    const script = new URL(/<script src="([^"]+)"/.exec(html)![1], address).href
    const source = await (await fetch(script)).text()
    if (this.closed) return
    const { threads, clocks } = this
    const { plain, bridge, failWorker } = this.browser
    const workerScript = failWorker ? new URL('missing.js', script).href : script
    this.scope = createContext({
      location: { search: new URL(address).search },
      document: { currentScript: { src: script } },
      setTimeout: (run: () => void) => (clocks.add(run), run),
      clearTimeout: (run: () => void) => clocks.delete(run),
      ...(bridge === 'gone' ? {} : { ExpoDomWebViewBridge: { eval: (call: string) => this.call(call) } }),
      ReactNativeWebView: { postMessage: (data: string) => this.post(data) },
      Worker: class {
        onmessage!: (event: object) => void
        onerror!: (error: Error) => void
        readonly thread = new Worker(THREAD, { eval: true, workerData: { script: workerScript, plain } })
        constructor() {
          threads.add(this.thread)
          this.thread.on('error', (error) => this.onerror(error instanceof Error ? error : new Error(String(error))))
          this.thread.on('message', (data) => this.onmessage({ data }))
        }
        postMessage(data: unknown) {
          this.thread.postMessage(data)
        }
        terminate() {
          threads.delete(this.thread)
          void this.thread.terminate()
        }
      },
    })
    runInContext(source, this.scope)
  }

  run(script: string) {
    if (this.scope) runInContext(script, this.scope)
  }

  private call(call: string): string {
    const value = this.browser.bridge === 'off' ? null : new Function(`return ${JSON.parse(call).source}`)()
    return JSON.stringify({ isPromise: false, value })
  }

  private post(data: string) {
    this.messages++
    setTimeout(() => this.browser.fabric.send(this.node, 'topMessage', { data }))
  }

  close() {
    this.closed = true
    this.scope = null
    for (const thread of this.threads) void thread.terminate()
  }
}

Object.assign(globalThis, {
  nativeRuntimeScheduler: {
    unstable_ImmediatePriority: 1,
    unstable_scheduleCallback: (_: number, run: () => void) => setTimeout(run),
  },
})

export class HiddenBrowser {
  readonly pages = new Map<number, Page>()
  readonly fabric: FakeFabric
  bridge: 'on' | 'off' | 'gone' = 'on'
  plain = false
  silent = false
  failWorker = false
  asked = 0

  constructor(fabric: FakeFabric) {
    this.fabric = fabric
    fabric.committed = () => this.follow()
  }

  async serve(answer: RequestListener) {
    const server = createServer((request, response) => {
      if (request.url === '/blood-native/javascript') this.asked++
      answer(request, response)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    server.unref()
    fake.bundle = `http://127.0.0.1:${(server.address() as AddressInfo).port}/index.bundle?platform=${fake.os}`
  }

  put(present: boolean) {
    const { pages } = this
    const functions = {
      async injectJavaScript(this: { nativeTag: number }, script: string) {
        pages.get(this.nativeTag)?.run(script)
      },
    }
    const modules = present ? { ExpoDomWebViewModule: { ViewPrototypes: { ExpoDomWebViewModule: functions } } } : {}
    Object.assign(globalThis, { expo: { modules, getViewConfig: (name: string) => (name in modules ? {} : null) } })
  }

  private follow() {
    const shown = [...this.fabric.roots.values()].flat().filter((node) => node.view === VIEW)
    for (const [tag, page] of this.pages) {
      if (shown.some((node) => node.tag === tag)) continue
      page.close()
      this.pages.delete(tag)
    }
    for (const node of shown) if (!this.pages.has(node.tag)) this.pages.set(node.tag, new Page(node, this))
  }

  get page(): Page {
    return [...this.pages.values()][0]
  }

  async late() {
    const { clocks } = this.page
    const end = Date.now() + 20_000
    while (!clocks.size) {
      if (Date.now() > end) throw new Error('No time limit is running in the hidden browser.')
      await wait(5)
    }
    for (const run of clocks) {
      clocks.delete(run)
      run()
    }
  }

  kill() {
    const { page } = this
    page.close()
    this.fabric.send(page.node, 'topRenderProcessGone')
  }
}
