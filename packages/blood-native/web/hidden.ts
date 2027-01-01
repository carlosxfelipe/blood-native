import { CompiledEngine, readAscii, writeAscii, type CompiledApp } from '../src/engine'
import { ReloadState } from '../src/reload'
import { Output, type Writer } from '../src/wire'

declare const ExpoDomWebViewBridge: { eval(call: string): string }
declare const ReactNativeWebView: { postMessage(message: string): void }

type Request = [kind: string, text: string]
type Reply = [kind: 'opened' | 'answer' | 'unable' | 'trap', text: string]

const LIMIT = { open: 60_000, step: 10_000 }

function work(): void {
  let engine: CompiledEngine | null = null
  let output = new Output(128 * 1024)

  async function open(hash: string, state: string | null): Promise<Reply> {
    const response = await fetch(`app.wasm?${hash}`)
    if (!response.ok) throw new Error(await response.text())
    const bytes = await response.arrayBuffer()
    let module: WebAssembly.Module
    try {
      module = await WebAssembly.compile(bytes)
    } catch (error) {
      return ['unable', (error as Error).message]
    }
    const reload = new ReloadState(state)
    if (engine) reload.capture(engine)
    engine = reload.open(() => {
      const instance = new WebAssembly.Instance(module, { env: {} })
      return new CompiledEngine(instance.exports as unknown as CompiledApp, 'wasm')
    })
    return ['opened', reload.outcome]
  }

  function step(text: string): Reply {
    const bytes = writeAscii(atob(text))
    output = engine!.step({ bytes, length: bytes.length / 4 } as Writer, output)
    return ['answer', btoa(readAscii(output.bytes, output.length * 4))]
  }

  onmessage = async ({ data }: MessageEvent<Request>) => {
    const [kind, text] = data
    try {
      if (kind === 'step') postMessage(step(text))
      else postMessage(await open(...(JSON.parse(text) as [string, string | null])))
    } catch (error) {
      postMessage(['trap', (error as Error).message])
    }
  }
}

function relay(tag: string, script: string): void {
  let worker: Worker | null = null
  let opened = false
  let last: Promise<unknown> = Promise.resolve()
  let quick = true

  function callApp(message: string): boolean {
    try {
      const source = `bloodNativeHear(${tag},${message})`
      return JSON.parse(ExpoDomWebViewBridge.eval(JSON.stringify({ deferredId: 0, source }))).value
    } catch {
      return false
    }
  }

  function tell(turn: number, kind: string, text = ''): void {
    const message = JSON.stringify([turn, kind, text])
    quick &&= callApp(message)
    if (!quick) ReactNativeWebView.postMessage(message)
  }

  function ask(worker: Worker, request: Request, limit: number): Promise<Reply> {
    return new Promise((done) => {
      const silent = `The app gave no answer for ${limit / 1000} seconds. Look for a loop that never ends.`
      const clock = setTimeout(() => setTimeout(() => done(['trap', silent]), 300), limit)
      worker.onmessage = ({ data }) => {
        clearTimeout(clock)
        done(data)
      }
      worker.onerror = ({ message }) => {
        clearTimeout(clock)
        done([opened ? 'trap' : 'unable', message || 'The hidden browser could not load its script.'])
      }
      worker.postMessage(request)
    })
  }

  async function pass(turn: number, kind: 'open' | 'step', text: string): Promise<void> {
    if (kind === 'open' && !worker) {
      try {
        worker = new Worker(script)
      } catch (error) {
        tell(turn, 'unable', (error as Error).message)
        return
      }
    }
    if (!worker) return
    const [said, words] = await ask(worker, [kind, text], LIMIT[kind])
    if (said === 'opened') opened = true
    else if (said !== 'answer') {
      opened = false
      worker.terminate()
      worker = null
    }
    tell(turn, said, words)
  }

  Object.assign(globalThis, {
    hear(turn: number, kind: 'open' | 'step', text: string) {
      last = last.then(() => pass(turn, kind, text))
    },
  })
  tell(0, 'ready')
}

if (typeof document === 'undefined') work()
else relay(location.search.slice(1), (document.currentScript as HTMLScriptElement).src)
