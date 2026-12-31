import { text, type Method } from './modules'

type Send = (url: string, options: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'body' | 'text'>>

export const stream = (send: Send): Method => ([url, options], answer) => {
  const abort = new AbortController()
  const read = async (): Promise<void> => {
    const response = await send(url, { ...options, signal: abort.signal })
    if (abort.signal.aborted) return
    if (!response.ok || !response.body) {
      const body = await response.text()
      if (!abort.signal.aborted) answer(false, response.status, body)
      return
    }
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
