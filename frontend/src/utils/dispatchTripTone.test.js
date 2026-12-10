import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatchTripTone } from './dispatchTripTone.js'

test('marks passengers onboard independently of their previous wait', () => {
  assert.equal(dispatchTripTone('in_progress', 900), 'onboard')
})

test('marks waiting orders red only after five minutes and before boarding', () => {
  for (const status of ['pending', 'accepted', 'arrived']) {
    assert.equal(dispatchTripTone(status, 300), null)
    assert.equal(dispatchTripTone(status, 301), 'waiting')
  }
  assert.equal(dispatchTripTone('completed', 900), null)
  assert.equal(dispatchTripTone('pending', NaN), null)
})
