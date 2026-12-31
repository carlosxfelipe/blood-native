export const expoModules: Record<string, unknown> = Object.create(null)
export const requireOptionalNativeModule = (name: string) => {
  const registered = Object.hasOwn(expoModules, name) ? expoModules[name] : undefined
  const globalModules = (globalThis as any).expo?.modules
  const fromGlobal = globalModules && Object.hasOwn(globalModules, name) ? globalModules[name] : undefined
  return registered ?? fromGlobal ?? null
}
