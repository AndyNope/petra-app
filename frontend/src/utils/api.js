const API_BASE = import.meta.env.VITE_API_URL || '/api'

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || data === null) {
    const error = new Error(data?.error || `Server nicht erreichbar (HTTP ${res.status}).`)
    error.status = res.status
    throw error
  }
  return data
}

// Trips
export const createTrip = (body) => request('/trips', { method: 'POST', body })
export const getTrip = (id) => request(`/trips?trip_id=${id}`)
export const getTrips = (params = {}) => {
  const q = new URLSearchParams(params).toString()
  return request(`/trips${q ? '?' + q : ''}`)
}
export const acceptTrip = (tripId, taxiId) =>
  request(`/trips/${tripId}/accept`, { method: 'PATCH', body: { taxi_id: taxiId } })
export const arriveTrip = (tripId, taxiId) =>
  request(`/trips/${tripId}/arrive`, { method: 'PATCH', body: { taxi_id: taxiId } })
export const startTrip = (tripId, taxiId) =>
  request(`/trips/${tripId}/start`, { method: 'PATCH', body: { taxi_id: taxiId } })
export const completeTrip = (tripId, taxiId, position, positionDetail) =>
  request(`/trips/${tripId}/complete`, {
    method: 'PATCH',
    body: { taxi_id: taxiId, position, position_detail: positionDetail || null },
  })
export const releaseTrip = (tripId, taxiId) =>
  request(`/trips/${tripId}/release`, { method: 'PATCH', body: { taxi_id: taxiId } })
export const cancelTrip = (tripId) => request(`/trips/${tripId}/cancel`, { method: 'PATCH' })

// Taxis
export const registerTaxi = (body) => request('/taxis', { method: 'POST', body })
export const getTaxis = () => request('/taxis')
export const getStandPositions = () => request('/taxis/stands')
export const updateTaxiPosition = (id, body) =>
  request(`/taxis/${id}/position`, { method: 'PATCH', body })
export const deactivateTaxi = (id) =>
  request(`/taxis/${id}/deactivate`, { method: 'PATCH' })

// Dispatch
export const getDispatch = () => request('/dispatch')
