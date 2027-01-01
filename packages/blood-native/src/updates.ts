import { requireOptionalNativeModule } from 'expo'
import { text, type Method } from './modules'

interface Updates {
  isEnabled: boolean
  isEmbeddedLaunch?: boolean
  runtimeVersion?: string
  checkForUpdateAsync(): Promise<unknown>
  fetchUpdateAsync(): Promise<{ isNew: boolean; isRollBackToEmbedded: boolean }>
  reload(options: null): Promise<void>
}

export function updateMethods(): Record<string, Method> {
  let pending: 'update' | 'rollback' | undefined
  let busy = false

  function operation(method: 'getUpdateStatus' | 'checkForUpdateAsync' | 'fetchUpdateAsync' | 'activateUpdate'): Method {
    return (args, answer) => {
      const activate = method === 'activateUpdate'
      if (!Array.isArray(args) || (activate ? args.length !== 1 || typeof args[0] !== 'boolean' : args.length !== 0)) {
        return answer(false, 400, 'Invalid Expo Updates arguments')
      }
      const native = requireOptionalNativeModule<Updates>('ExpoUpdates')
      if (!native) return answer(false, 404, 'Install expo-updates and rebuild the app')
      const enabled = native.isEnabled === true && !(typeof __DEV__ !== 'undefined' && __DEV__)
      if (method === 'getUpdateStatus') {
        return answer(true, 200, JSON.stringify({
          enabled,
          runtimeVersion: native.runtimeVersion ?? '',
          embedded: native.isEmbeddedLaunch === true,
          pending: enabled && !!pending,
          rollback: enabled && pending === 'rollback',
        }))
      }
      if (!enabled) return answer(false, 409, 'Use a release build with Expo Updates enabled')
      if (busy) return answer(false, 409, 'Another update operation is in progress')
      if (activate && pending !== (args[0] ? 'rollback' : 'update')) {
        return answer(false, 409, 'Fetch and confirm the pending update or rollback first')
      }
      if (typeof native[activate ? 'reload' : method] !== 'function') return answer(false, 404, 'Update method unavailable')
      busy = true
      let cancelled = false
      let fetched: typeof pending
      const run = async () => {
        if (method === 'checkForUpdateAsync') return native.checkForUpdateAsync()
        pending = undefined
        if (method === 'activateUpdate') return native.reload(null)
        const result = await native.fetchUpdateAsync()
        if (!cancelled) {
          if (result?.isNew === true && result.isRollBackToEmbedded === false) fetched = 'update'
          if (result?.isNew === false && result.isRollBackToEmbedded === true) fetched = 'rollback'
        }
        return result
      }
      run().then(value => JSON.stringify(value ?? null)).then(body => {
        busy = false
        if (cancelled) return
        if (method === 'fetchUpdateAsync') pending = fetched
        answer(true, 200, body)
      }, error => {
        busy = false
        if (!cancelled) answer(false, 0, text(error))
      })
      return () => { cancelled = true }
    }
  }

  return {
    getUpdateStatus: operation('getUpdateStatus'),
    checkForUpdateAsync: operation('checkForUpdateAsync'),
    fetchUpdateAsync: operation('fetchUpdateAsync'),
    activateUpdate: operation('activateUpdate'),
  }
}
