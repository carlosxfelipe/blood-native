import './hooks.mts'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const { Held } = await import('../src/held.ts')

function delivered(...events: [string, number?, string?][]) {
  const held = new Held()
  const order: string[] = []
  for (const [value, slot, type] of events) held.add(() => order.push(value), slot, type)
  while (!held.empty) held.runFirst()
  return order
}

test('leaving and returning to a press sends both moves before the long press timer', () => {
  assert.deepEqual(delivered(
    ['outside', 1, 'topTouchMove'],
    ['inside', 1, 'topTouchMove'],
    ['timer'],
  ), ['outside', 'inside', 'timer'])
})

test('a later scroll cannot cross Back or a layout from another view', () => {
  assert.deepEqual(delivered(
    ['10', 1, 'topScroll'],
    ['Back'],
    ['20', 1, 'topScroll'],
    ['layout', 2, 'topLayout'],
    ['30', 1, 'topScroll'],
  ), ['10', 'Back', '20', 'layout', '30'])
})

test('only adjacent updates of the same kind and view can replace one another', () => {
  for (const type of ['topScroll', 'topLayout', 'topContentSizeChange']) {
    assert.deepEqual(delivered(
      ['old', 1, type],
      ['latest', 1, type],
      ['other', 2, type],
      ['end', 2, 'topTouchEnd'],
      ['end again', 2, 'topTouchEnd'],
    ), ['latest', 'other', 'end', 'end again'])
  }
})
