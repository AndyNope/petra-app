import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatchTaxiTone, dispatchTripTone } from './dispatchTripTone.js'

test('marks passengers onboard independently of their previous wait', () => {
  assert.equal(dispatchTripTone('in_progress', 900), 'onboard')
})

test('uses the same waiting threshold for taxis and prioritizes a delayed pickup over boarding', () => {
  const pickup = { status: 'accepted', waiting_seconds: '300' }
  const onboard = { status: 'in_progress', waiting_seconds: 900 }
  assert.equal(dispatchTaxiTone([pickup], 0), 'assigned')
  assert.equal(dispatchTaxiTone([pickup], 1), 'waiting')
  assert.equal(dispatchTaxiTone([onboard, pickup], 1), 'waiting')
  assert.equal(dispatchTaxiTone([pickup, onboard], 1), 'waiting')
  assert.equal(dispatchTaxiTone([onboard, pickup], 0), 'onboard')
})

test('does not mark missing wait times as delayed or completed trips as active', () => {
  assert.equal(dispatchTaxiTone([{ status: 'arrived', waiting_seconds: null }], 900), 'assigned')
  assert.equal(dispatchTaxiTone([{ status: 'completed', waiting_seconds: 900 }], 0), 'free')
  assert.equal(dispatchTaxiTone([], 0), 'free')
})

test('marks waiting orders red only after five minutes and before boarding', () => {
  for (const status of ['pending', 'accepted', 'arrived']) {
    assert.equal(dispatchTripTone(status, 300), null)
    assert.equal(dispatchTripTone(status, 301), 'waiting')
  }
  assert.equal(dispatchTripTone('completed', 900), null)
  assert.equal(dispatchTripTone('pending', NaN), null)
})
