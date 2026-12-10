import standCatalog from '../data/standCatalog.json'

// Geordnete Platzkürzel entsprechend dem Algorithmus im Backend
export const ZONES = ['E', 'F', 'H', 'I', 'A', 'B', 'C', 'D', 'T', 'G', 'P', 'W']

// Standkennungen je Zone gemäss AOP-Karte; dieselbe Datei speist den Karten-Generator.
export const STAND_IDS_BY_ZONE = standCatalog

export function getStandOptions(zone, standPositions) {
  const learnedStandIds = standPositions
    .filter((stand) => stand.zone === zone)
    .map((stand) => stand.stand_id)

  return [...new Set([...(STAND_IDS_BY_ZONE[zone] || []), ...learnedStandIds])]
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
}

export const ROLE_PATHS = {
  'Taxi Driver': '/taxi',
  Passenger: '/employee',
  Dispo: '/dispatch',
}

export const AIRPORT_GEOFENCE = {
  latitude: 47.4504539,
  longitude: 8.5652724,
  radiusMeters: 2000,
}

export const ZONE_LABELS = {
  E: 'Echo',
  F: 'Foxtrot',
  H: 'Hotel',
  I: 'India',
  A: 'Alpha',
  B: 'Bravo',
  C: 'Charlie',
  D: 'Delta',
  T: 'Tango',
  G: 'Golf',
  P: 'Papa',
  W: 'Whisky',
}

export const STATUS_LABELS = {
  pending:    'Ausstehend',
  accepted:   'Angenommen',
  arrived:    'Am Abholort',
  in_progress:'Passagiere im Taxi',
  completed:  'Abgeschlossen',
  cancelled:  'Storniert',
}

export const STATUS_BADGE = {
  pending:    'badge-pending',
  accepted:   'badge-accepted',
  arrived:    'badge-arrived',
  in_progress:'badge-progress',
  completed:  'badge-completed',
  cancelled:  'badge-cancelled',
}

export function formatTime(isoString) {
  if (!isoString) return '—'
  // MySQL liefert "YYYY-MM-DD HH:MM:SS"; Safari verlangt das ISO-Trennzeichen "T".
  return new Date(String(isoString).replace(' ', 'T')).toLocaleTimeString('de-CH', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Ortsbezeichnung aus Zone und optionaler Standnummer, z. B. "A11" oder "Alpha". */
export function placeName(zone, standId) {
  return standId || ZONE_LABELS[zone] || zone || '—'
}

export function distanceMeters(lat1, lon1, lat2, lon2) {
  const radians = (degrees) => (degrees * Math.PI) / 180
  const latitudeDelta = radians(lat2 - lat1)
  const longitudeDelta = radians(lon2 - lon1)
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(longitudeDelta / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export function isWithinAirportGeofence(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false
  return distanceMeters(
    latitude,
    longitude,
    AIRPORT_GEOFENCE.latitude,
    AIRPORT_GEOFENCE.longitude,
  ) <= AIRPORT_GEOFENCE.radiusMeters
}
