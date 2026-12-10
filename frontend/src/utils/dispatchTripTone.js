export function dispatchTripTone(status, waitingSeconds) {
  if (status === 'in_progress') return 'onboard'
  if (['pending', 'accepted', 'arrived'].includes(status) &&
      Number.isFinite(waitingSeconds) && waitingSeconds > 300) return 'waiting'
  return null
}
