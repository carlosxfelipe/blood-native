import './hooks.mts'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, type TestContext } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'

const { services } = await import('../web/browser.ts')

interface Asked {
  request: IncomingMessage
  response: ServerResponse
}

async function serve(t: TestContext, host: Pick<typeof services, 'listen'> = services) {
  const asked: Asked[] = []
  const server = createServer((request, response) => void asked.push({ request, response }))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/chat`
  const options = { method: 'POST', headers: { Accept: 'text/event-stream' }, body: '{}' }
  return {
    asked,
    server,
    async open() {
      const count = asked.length + 1
      const answers: unknown[][] = []
      const stop = host.listen('http', 'stream', JSON.stringify([url, options]), (...answer) => void answers.push(answer))!
      await until(() => asked.length === count)
      return { answers, stop, ...asked[count - 1] }
    },
  }
}

async function until(done: () => boolean) {
  for (let turn = 0; turn < 200; turn++) {
    if (done()) return
    await wait(10)
  }
  assert.fail('Waited 2 seconds')
}

const said = (answers: unknown[][]) => answers.map((answer) => answer[2]).join('')
const ended = (answers: unknown[][]) => answers.at(-1)?.[0] === false

test('a stream brings each part as it comes, and then its end', { timeout: 10000 }, async (t) => {
  const { request, response, answers } = await (await serve(t)).open()
  assert.equal(request.method, 'POST')
  assert.equal(request.headers.accept, 'text/event-stream')
  response.write('Hel')
  await until(() => answers.length === 1)
  response.write('lo')
  await until(() => answers.length === 2)
  response.end()
  await until(() => ended(answers))
  assert.deepEqual(answers, [[true, 200, 'Hel'], [true, 200, 'lo'], [false, 200, '']])
})

test('a character that comes in two chunks is whole', { timeout: 10000 }, async (t) => {
  const { response, answers } = await (await serve(t)).open()
  const bytes = Buffer.from('a☕b')
  response.write(bytes.subarray(0, 2))
  await until(() => answers.length === 1)
  assert.equal(said(answers), 'a')
  response.write(bytes.subarray(2, 3))
  await wait(50)
  assert.equal(said(answers), 'a')
  response.write(bytes.subarray(3))
  await until(() => answers.length === 2)
  response.end()
  await until(() => ended(answers))
  assert.deepEqual(answers, [[true, 200, 'a'], [true, 200, '☕b'], [false, 200, '']])
})

test('leaving halfway closes the old stream, and coming back asks again', { timeout: 10000 }, async (t) => {
  const { open } = await serve(t)
  const old = await open()
  old.response.write('Hel')
  await until(() => old.answers.length === 1)
  const closed = once(old.response, 'close')
  old.stop()
  await closed
  const next = await open()
  old.response.write('lo')
  next.response.end('Hello')
  await until(() => ended(next.answers))
  assert.deepEqual(old.answers, [[true, 200, 'Hel']])
  assert.equal(said(next.answers), 'Hello')
})

test('an answer that is not good comes whole, at the end', { timeout: 10000 }, async (t) => {
  const { response, answers } = await (await serve(t)).open()
  response.writeHead(429)
  response.write('slow ')
  response.end('down')
  await until(() => ended(answers))
  assert.deepEqual(answers, [[false, 429, 'slow down']])
})

test('a lost connection ends a stream after the parts that came', { timeout: 10000 }, async (t) => {
  const { response, answers } = await (await serve(t)).open()
  response.write('Hel')
  await until(() => answers.length === 1)
  response.destroy()
  await until(() => ended(answers))
  assert.deepEqual(answers.map(([ok, status]) => [ok, status]), [[true, 200], [false, 0]])
  assert.notEqual(answers[1][2], '')
})

test('Expo delivers partial text and stops a request on exit', { timeout: 10000 }, async (t) => {
  const { Services } = await import('../src/services.ts')
  const { open } = await serve(t, new Services())
  const { answers, response, stop } = await open()
  const bytes = Buffer.from('hi ☕')
  response.write(bytes.subarray(0, 4))
  await until(() => answers.length === 1)
  response.write(bytes.subarray(4))
  await until(() => answers.length === 2)
  assert.deepEqual(answers, [[true, 200, 'hi '], [true, 200, '☕']])
  const closed = once(response, 'close')
  stop()
  await closed
  assert.equal(answers.length, 2)
})
