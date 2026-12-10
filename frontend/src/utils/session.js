export const SESSION_KEYS = {
  profile: 'petra.profile',
  taxi: 'petra.taxi',
  taxiGps: 'petra.taxiGps',
  taxiSetup: 'petra.taxiSetup',
  employeeTripId: 'petra.employeeTripId',
  passengers: 'petra.passengers',
}

export function getUserSessionKey(key, personalNumber) {
  return `${key}.${encodeURIComponent(personalNumber)}`
}

export function getSessionJson(key) {
  const saved = sessionStorage.getItem(key)
  if (!saved) return null

  try {
    return JSON.parse(saved)
  } catch {
    sessionStorage.removeItem(key)
    return null
  }
}

export function setSessionJson(key, value) {
  sessionStorage.setItem(key, JSON.stringify(value))
}

export function removeSessionValue(key) {
  sessionStorage.removeItem(key)
}
