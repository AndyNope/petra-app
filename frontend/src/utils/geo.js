import { MAP_PROJECTION, STAND_COORDINATES } from '../data/airportMap'
import { STAND_IDS_BY_ZONE, ZONES, distanceMeters } from './constants'

export const MAP_WIDTH = MAP_PROJECTION.width
export const MAP_HEIGHT = MAP_PROJECTION.height

/**
 * GPS → Kartenkoordinaten (Meter, Ursprung links oben).
 * Lokale Tangentialebene um den Fixpunkt The Circle; Fehler im Kartenausschnitt < 1 m.
 */
export function toMapPoint(latitude, longitude) {
  return {
    x: (longitude - MAP_PROJECTION.originLongitude) * MAP_PROJECTION.metersPerDegreeLongitude + MAP_PROJECTION.originX,
    y: MAP_PROJECTION.originY - (latitude - MAP_PROJECTION.originLatitude) * MAP_PROJECTION.metersPerDegreeLatitude,
  }
}

function hasCoordinates(place) {
  return place != null && Number.isFinite(Number(place.latitude)) && Number.isFinite(Number(place.longitude))
}

/** Alle Katalog-Stände mit Kartenkoordinate. */
export const MAP_STANDS = ZONES.flatMap((zone) =>
  (STAND_IDS_BY_ZONE[zone] || [])
    .filter((standId) => STAND_COORDINATES[standId])
    .map((standId) => {
      const [latitude, longitude] = STAND_COORDINATES[standId]
      return { standId, zone, latitude, longitude, ...toMapPoint(latitude, longitude) }
    }))

/** Zonenmittelpunkt = Mittelwert der Standplätze der Zone. */
export const ZONE_CENTERS = Object.fromEntries(ZONES.map((zone) => {
  const stands = MAP_STANDS.filter((stand) => stand.zone === zone)
  const latitude = stands.reduce((sum, stand) => sum + stand.latitude, 0) / stands.length
  const longitude = stands.reduce((sum, stand) => sum + stand.longitude, 0) / stands.length
  return [zone, { zone, latitude, longitude, ...toMapPoint(latitude, longitude) }]
}))

function learnedStand(standId, learnedStands) {
  const stand = learnedStands.find((entry) => entry.stand_id === standId && Number(entry.sample_count) >= 3)
  return stand ? { latitude: Number(stand.latitude), longitude: Number(stand.longitude) } : null
}

/**
 * Koordinate eines Orts aus Zone und optionaler Standnummer.
 * Reihenfolge wie im Backend: gelernter Stand (≥ 3 Taxis), Kartenstand, Zonenmittelpunkt.
 * `exact` ist nur bei bekannter Standposition wahr.
 */
export function resolveLocation(zone, standId, learnedStands = []) {
  const id = String(standId || '').trim().toUpperCase()
  if (id) {
    const learned = learnedStand(id, learnedStands)
    if (learned) return { ...learned, zone, standId: id, exact: true }
    if (STAND_COORDINATES[id]) {
      const [latitude, longitude] = STAND_COORDINATES[id]
      return { latitude, longitude, zone, standId: id, exact: true }
    }
  }
  const center = ZONE_CENTERS[zone]
  if (!center) return null
  return { latitude: center.latitude, longitude: center.longitude, zone, standId: id || null, exact: false }
}

/** Nächstgelegener bekannter Stand zu einer GPS-Position. */
export function nearestStand(latitude, longitude, learnedStands = []) {
  let best = null
  for (const stand of MAP_STANDS) {
    const position = learnedStand(stand.standId, learnedStands) || stand
    const distance = distanceMeters(latitude, longitude, position.latitude, position.longitude)
    if (!best || distance < best.distance) best = { standId: stand.standId, zone: stand.zone, distance }
  }
  for (const stand of learnedStands) {
    if (Number(stand.sample_count) < 3 || STAND_COORDINATES[stand.stand_id]) continue
    const distance = distanceMeters(latitude, longitude, Number(stand.latitude), Number(stand.longitude))
    if (!best || distance < best.distance) best = { standId: stand.stand_id, zone: stand.zone, distance }
  }
  return best
}

// Vorfeldstrassen verlaufen um Pisten, Docks und Rollwege herum: Luftlinie × Umwegfaktor.
const DETOUR_FACTOR = 1.4
const APRON_SPEED_KMH = 30
const FAST_SPEED_KMH = 50

/**
 * Schätzt die Fahrzeit in Minuten zwischen zwei Orten ({ latitude, longitude, zone }).
 * Standardtempo 30 km/h; zwischen Echo und Foxtrot 50 km/h (langer, gerader Abschnitt).
 * Unter 40 m gilt der Ort als erreicht (0 Minuten), sonst mindestens 1 Minute.
 */
export function driveMinutes(from, to) {
  if (!hasCoordinates(from) || !hasCoordinates(to)) return null
  const meters = distanceMeters(
    Number(from.latitude),
    Number(from.longitude),
    Number(to.latitude),
    Number(to.longitude),
  )
  if (meters < 40) return 0
  const zones = [from.zone, to.zone]
  const speedKmh = zones.includes('E') && zones.includes('F') ? FAST_SPEED_KMH : APRON_SPEED_KMH
  return Math.max(1, Math.ceil((meters * DETOUR_FACTOR) / ((speedKmh * 1000) / 60)))
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return ''
  return meters < 950 ? `${Math.round(meters / 10) * 10} m` : `${(meters / 1000).toFixed(1)} km`
}
