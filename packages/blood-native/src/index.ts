import { requireOptionalNativeModule } from 'expo'
import { AppRegistry, Platform, TurboModuleRegistry } from 'react-native'
import { getFabricUIManager } from 'blood-native/react-events'
import './react-events-preload'
import { CompiledEngine, NativeEngine, type CompiledApp, type Engine, type NativeApp } from './engine'
import { openFabric } from './fabric'
import { HiddenBrowser } from './hidden'
import { Host, type Root, type Stats } from './host'
import { Phone, type Memory } from './phone'
import { showProblem } from './problem'
import { checkedLimit, type StepSample } from './profile'
import { ReloadState, type ReloadOutcome } from './reload'
import { Services } from './services'

export type { Engine } from './engine'
export type { Stats } from './host'
export type { StepSample } from './profile'
export type { ReloadOutcome } from './reload'

declare const __DEV__: boolean

export interface AppSource {
  hash?: string
  engine?: 'auto' | 'native' | 'javascript' | 'hidden-browser'
  assets?: Record<string, number>
  wasm?: boolean
  code?: string
  open?: () => CompiledApp
  error?: string
}

export const services = new Services()

const android = Platform.OS === 'android'
const fabric = openFabric((keep) => {
  Object.defineProperty(getFabricUIManager(), 'registerEventHandler', { value: keep })
})
TurboModuleRegistry.get('RNSModule')
const memory: Memory = {}

class Surface {
  private host: Host | null = null
  private engine: Engine | null = null
  private broken = false
  private readonly reload = new ReloadState()
  private readonly phone = new Phone(services, memory)
  private readonly hidden = new HiddenBrowser({
    view: (name) => this.phone.view(name),
    opened: (outcome) => {
      this.reload.outcome = outcome
    },
    failed: (error) => this.fail(error),
    restart: () => this.restart(),
    show: (title, message) => this.show(title, message),
  })

  constructor(
    private readonly rootTag: number,
    private source: AppSource,
  ) {
    this.start()
  }

  get stats(): SurfaceStats | undefined {
    return this.host && this.engine ? { sourceHash: this.source.hash, engine: this.engine.kind, reload: this.reload.outcome, ...this.host.stats } : undefined
  }

  profile(limit: number): void {
    this.host?.profile(limit)
  }

  history(): StepSample[] {
    return this.host?.history() ?? []
  }

  private start(root: Root | null = null): void {
    this.broken = false
    if (this.source.error) return this.show('Your Blood code does not compile', this.source.error)
    try {
      const engine = this.reload.open(() => this.open(root))
      this.engine = engine
      this.phone.assets = this.source.assets ?? {}
      this.host = new Host(this.rootTag, engine, this.phone, (error) => this.fail(error), root)
      this.host.profile(limit)
      this.host.start()
    } catch (error) {
      this.fail(error as Error)
    }
  }

  private open(root: Root | null): Engine {
    const { source } = this
    if (source.wasm) return this.hidden.open(source.hash!, this.rootTag, fabric, root?.node ?? null)
    this.hidden.leave()
    return openEngine(source)
  }

  private restart(): void {
    const root = this.host?.root ?? null
    this.close()
    this.start(root)
  }

  private fail(error: Error): void {
    this.broken = true
    this.hidden.leave()
    console.error(error)
    if (__DEV__) this.show('Your app stopped', error.message)
  }

  private show(title: string, message: string): void {
    this.host?.stop()
    this.host = null
    showProblem(fabric, this.rootTag, title, message, android)
  }

  swap(source: AppSource): void {
    if (!this.broken && this.host && this.engine) this.reload.capture(this.engine)
    this.source = source
    if (source.error) return this.show('Your Blood code does not compile', source.error)
    const root = this.host?.root ?? null
    this.stop()
    this.start(root)
  }

  stop(): void {
    this.host?.stop()
    this.host = null
  }

  close(): void {
    this.stop()
    this.hidden.leave()
  }
}

function openEngine(source: AppSource): Engine {
  const choice = source.engine ?? 'auto'
  if (choice === 'native' || (choice !== 'javascript' && !__DEV__)) {
    const native = requireOptionalNativeModule<NativeApp>('BloodNative')
    if (native?.hash && native.hash === source.hash) return new NativeEngine(native)
  }
  const open = source.open ?? (source.code ? (new Function(source.code) as () => CompiledApp) : null)
  if (!open) throw new Error('This bundle carries no JavaScript copy of the Blood code, and the native library in this app was built from other code. Build the app again.')
  return new CompiledEngine(open(), 'javascript')
}

const surfaces = new Map<number, Surface>()
let current: AppSource | null = null

function stopSurface(rootTag: number): void {
  surfaces.get(rootTag)?.close()
  surfaces.delete(rootTag)
}

function followStops(): void {
  const scope = globalThis as unknown as Record<string, unknown>
  const before = scope.RN$stopSurface as ((surfaceId: number) => void) | undefined
  scope.RN$stopSurface = (surfaceId: number) => {
    stopSurface(surfaceId)
    before?.(surfaceId)
  }
}

export function run(source: AppSource): void {
  const first = current === null
  current = source
  if (!first) {
    for (const surface of surfaces.values()) surface.swap(source)
    return
  }
  followStops()
  AppRegistry.registerRunnable('main', (parameters: { rootTag: unknown }) => {
    const rootTag = Number(parameters.rootTag)
    stopSurface(rootTag)
    surfaces.set(rootTag, new Surface(rootTag, current!))
  })
}

export interface SurfaceStats extends Stats {
  sourceHash?: string
  engine: Engine['kind']
  reload: ReloadOutcome
}

let limit = 0

export function profile(steps = 120): void {
  limit = checkedLimit(steps)
  for (const surface of surfaces.values()) surface.profile(limit)
}

export function history(): StepSample[] {
  for (const surface of surfaces.values()) return surface.history()
  return []
}

export function stats(): SurfaceStats | undefined {
  for (const surface of surfaces.values()) return surface.stats
  return undefined
}
