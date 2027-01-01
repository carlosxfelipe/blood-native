import { TurboModuleRegistry, type TurboModule } from 'react-native'
import type { FoundView } from './device'
import { readAscii, writeAscii, type Engine } from './engine'
import { Handle, nextTag, type Fabric, type FabricNode } from './fabric'
import type { ReloadOutcome } from './reload'
import { Output, type Writer } from './wire'

const VIEW = 'ExpoDomWebViewModule'

const START_LIMIT = 60_000
const GONE = /^top(RenderProcessGone|ContentProcessDidTerminate)$/

interface News {
  opened(outcome: ReloadOutcome): void
  failed(error: Error): void
  unable(reason: string): void
  gone(): void
}

interface SourceCode extends TurboModule {
  getConstants(): { scriptURL: string }
}

export interface HiddenOwner {
  view(name: string): FoundView | null
  opened(outcome: ReloadOutcome): void
  failed(error: Error): void
  restart(): void
  show(title: string, message: string): void
}

type Message = [turn: number, kind: string, text: string]

const engines = new Map<number, HiddenEngine>()
const nodes = new Map<number, FabricNode>()
let keeping = false

function keepNodes(fabric: Fabric): void {
  if (keeping) return
  keeping = true
  const complete = fabric.completeRoot
  fabric.completeRoot = (rootTag, set) => {
    const node = nodes.get(rootTag)
    if (node) fabric.appendChildToSet(set, node)
    complete(rootTag, set)
  }
}

function hear(tag: number, message: Message): boolean {
  const tasks = (globalThis as any).nativeRuntimeScheduler
  tasks.unstable_scheduleCallback(tasks.unstable_ImmediatePriority, () => engines.get(tag)?.hear(message))
  return true
}

function decode(text: string): Output {
  const bytes = writeAscii(atob(text))
  const output = new Output(bytes.length)
  output.bytes.set(bytes)
  output.begin(bytes.length)
  return output
}

class HiddenEngine implements Engine {
  readonly kind = 'wasm'
  private readonly tag = nextTag()
  private readonly handle: Handle
  private readonly inject: (script: string) => unknown
  private answered: (output: Output) => void = () => {}
  private early: string[] | null = []
  private opening: [hash: string, state: string | null] | null = null
  private turn = 0
  private readonly startup: ReturnType<typeof setTimeout>

  constructor(
    private readonly news: News,
    private readonly rootTag: number,
    fabric: Fabric,
    found: FoundView | null,
    page: string,
    shown: FabricNode | null,
  ) {
    const inject = found?.functions?.injectJavaScript
    this.inject = (script) => inject?.call({ nativeTag: this.tag }, script)
    this.handle = new Handle(0, (_, type, event) => {
      if (GONE.test(type)) news.gone()
      else if (type === 'topMessage') this.hear(JSON.parse(event.data as string))
    })
    const waitForStart = (reason: string, limit: number) => setTimeout(() => this.early && this.handle.alive && news.unable(reason), limit)
    if (!found || !inject) {
      this.startup = waitForStart('it is not in this app', 0)
      return
    }
    this.startup = waitForStart('it did not start', START_LIMIT)
    engines.set(this.tag, this)
    ;(globalThis as any).bloodNativeHear = hear
    keepNodes(fabric)
    const props = {
      position: 'absolute',
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      opacity: 0,
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      useExpoModulesBridge: true,
      source: { uri: `${page}?${this.tag}` },
    }
    nodes.set(rootTag, fabric.createNode(this.tag, found.view, rootTag, props, this.handle))
    const set = fabric.createChildSet(rootTag)
    if (shown) fabric.appendChildToSet(set, shown)
    fabric.completeRoot(rootTag, set)
  }

  open(hash: string): this {
    this.turn++
    this.opening = [hash, null]
    return this
  }

  listen(answered: (output: Output) => void): void {
    this.answered = answered
  }

  step(input: Writer): null {
    if (this.opening) this.say('open', JSON.stringify(this.opening))
    this.opening = null
    this.say('step', btoa(readAscii(input.bytes, input.length * 4)))
    return null
  }

  private say(kind: string, text: string): void {
    const script = `hear(${this.turn},"${kind}",${JSON.stringify(text)})`
    if (this.early) this.early.push(script)
    else this.inject(script)
  }

  hear([turn, kind, text]: Message): void {
    if (kind === 'ready') {
      clearTimeout(this.startup)
      this.early?.forEach(this.inject)
      this.early = null
    } else if (turn !== this.turn) return
    else if (kind === 'answer') this.answered(decode(text))
    else if (kind === 'opened') this.news.opened(text as ReloadOutcome)
    else if (kind === 'unable') this.news.unable(text)
    else this.news.failed(new Error(text))
  }

  save(): null {
    return null
  }

  load(state: string): boolean {
    if (this.opening) this.opening[1] = state
    return true
  }

  close(): void {
    this.turn++
  }

  leave(): void {
    clearTimeout(this.startup)
    this.handle.alive = false
    engines.delete(this.tag)
    nodes.delete(this.rootTag)
  }
}

function devServer(): string {
  const { scriptURL } = TurboModuleRegistry.get<SourceCode>('SourceCode')!.getConstants()
  return `${/^https?:\/\/[^/]+/.exec(scriptURL)}/blood-native/`
}

export class HiddenBrowser {
  private engine: HiddenEngine | null = null

  constructor(private readonly owner: HiddenOwner) {}

  open(hash: string, rootTag: number, fabric: Fabric, shown: FabricNode | null): Engine {
    const { owner } = this
    this.engine ??= new HiddenEngine(
      {
        opened: (outcome) => owner.opened(outcome),
        failed: (error) => owner.failed(error),
        unable: (reason) => this.askForJavaScript(reason),
        gone: () => owner.restart(),
      },
      rootTag,
      fabric,
      owner.view(VIEW),
      devServer(),
      shown,
    )
    return this.engine.open(hash)
  }

  leave(): void {
    this.engine?.leave()
    this.engine = null
  }

  private askForJavaScript(reason: string): void {
    this.leave()
    console.warn(`Blood Native: your code runs as JavaScript, because the hidden browser can't run it: ${reason}. Each save takes longer.`)
    this.owner.show('One moment', 'Your code is being turned into JavaScript for this phone.')
    fetch(`${devServer()}javascript`, { method: 'POST' }).catch((error) => this.owner.failed(error))
  }
}
