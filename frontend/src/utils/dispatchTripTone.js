export function dispatchTripTone(status, waitingSeconds) {
  if (status === 'in_progress') return 'onboard'
  if (['pending', 'accepted', 'arrived'].includes(status) &&
      Number.isFinite(waitingSeconds) && waitingSeconds > 300) return 'waiting'
  return null
}

export function dispatchTaxiTone(trips, elapsedSeconds) {
  const active = trips.filter((trip) => ['accepted', 'arrived', 'in_progress'].includes(trip.status))
  const tones = active.map((trip) => dispatchTripTone(trip.status,
    trip.waiting_seconds == null ? NaN : Number(trip.waiting_seconds) + elapsedSeconds))
  if (tones.includes('waiting')) return 'waiting'
  if (tones.includes('onboard')) return 'onboard'
  return active.length ? 'assigned' : 'free'
}
