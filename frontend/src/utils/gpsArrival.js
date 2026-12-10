export function updateArrivalSamples(previous, tripId, fix, pickupDistance, now) {
  const state = previous.tripId === tripId
    ? { ...previous }
    : { tripId, timestamp: 0, count: 0, attempted: false }
  if (state.attempted || !fix || !Number.isFinite(fix.timestamp) || fix.timestamp <= state.timestamp) return state
  const age = now - fix.timestamp
  const good = Number.isFinite(pickupDistance) && Number.isFinite(fix.accuracy) && fix.accuracy > 0 && fix.accuracy <= 25 &&
    age >= -5000 && age <= 20000 &&
    pickupDistance <= 25
  if (!good) return { ...state, timestamp: fix.timestamp, count: 0 }
  if (state.timestamp && fix.timestamp - state.timestamp < 2000) return state
  state.timestamp = fix.timestamp
  state.count++
  state.attempted = state.count >= 2
  return state
}
