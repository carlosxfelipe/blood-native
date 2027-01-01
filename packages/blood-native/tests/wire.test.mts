import './hooks.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encodeUtf8 } from '../src/wire.ts'

const { NativeEngine } = await import('../src/engine.ts')

test('encodeUtf8 matches TextEncoder for valid text and lone surrogates', () => {
  const encoder = new TextEncoder()
  const samples = [
    '',
    'hello',
    'café',
    '😀',
    'a😀b',
    '\uD800A',
    '\uD800\uD83D\uDE00',
    '\uD800',
    '\uDFFF',
    'x\uDFFFy',
  ]
  for (const sample of samples) {
    assert.deepEqual(encodeUtf8(sample), [...encoder.encode(sample)], JSON.stringify(sample))
  }
})

test('NativeEngine save and load preserve UTF-8 state', () => {
  let saved = new Uint8Array()
  const engine = new NativeEngine({
    hash: 'test',
    open(out) {
      out.fill(0)
      return 1
    },
    step: () => 0,
    rest: () => 0,
    save(_lo, _hi, out) {
      if (saved.length <= out.length) out.set(saved)
      return saved.length
    },
    load(_lo, _hi, input) {
      saved = new Uint8Array(input)
      return 1
    },
    close: () => 1,
  })
  const state = '[]\n{"city":"İstanbul","note":"café 😀"}'
  assert.equal(engine.load(state), true)
  assert.deepEqual([...saved], [...new TextEncoder().encode(state)])
  assert.equal(engine.save(), state)
})
