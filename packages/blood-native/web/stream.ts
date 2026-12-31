import { text, type Method } from '../src/modules'

export const stream: Method = ([url, options], answer) => {
  const abort = new AbortController()
  const read = async (): Promise<void> => {
    const response = await fetch(url, { ...options, signal: abort.signal })
    if (!response.ok || !response.body) return answer(false, response.status, await response.text())
    const parts = response.body.getReader()
    const decoder = new TextDecoder()
    while (true) {
      const { done, value } = await parts.read()
      if (abort.signal.aborted) return
      const part = decoder.decode(value, { stream: !done })
      if (part) answer(true, response.status, part)
      if (done) break
    }
    if (!abort.signal.aborted) answer(false, response.status, '')
  }
  read().catch((error) => {
    if (!abort.signal.aborted) answer(false, 0, text(error))
  })
  return () => abort.abort()
}
