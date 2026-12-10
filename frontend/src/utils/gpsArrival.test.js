import { test } from 'node:test'
import assert from 'node:assert/strict'
import { updateArrivalSamples } from './gpsArrival.js'

const initial = { tripId: null, timestamp: 0, count: 0, attempted: false }
const fix = (timestamp, accuracy = 20) => ({ timestamp, accuracy })

test('requires two distinct accurate near-pickup fixes', () => {
  const first = updateArrivalSamples(initial, 7, fix(10000), 25, 10000)
  assert.equal(first.count, 1)
  assert.equal(updateArrivalSamples(first, 7, fix(11000), 10, 11000).count, 1)
  const second = updateArrivalSamples(first, 7, fix(12000), 10, 12000)
  assert.equal(second.attempted, true)
  assert.deepEqual(updateArrivalSamples(second, 7, fix(15000), 10, 15000), second)
})

test('rejects inaccurate, distant, stale or unknown pickup measurements', () => {
  const first = updateArrivalSamples(initial, 7, fix(10000), 10, 10000)
  for (const [sample, distance, now] of [
    [fix(12000, 26), 10, 12000],
    [fix(12000), 26, 12000],
    [fix(12000), null, 12000],
    [fix(12000), 10, 40000],
  ]) {
    const result = updateArrivalSamples(first, 7, sample, distance, now)
    assert.equal(result.count, 0)
    assert.equal(result.attempted, false)
  }
})
