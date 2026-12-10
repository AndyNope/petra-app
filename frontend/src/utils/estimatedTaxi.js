import roads from '../data/airportRoads.json'
import { MAP_PROJECTION } from '../data/airportMap'
import { resolveLocation, toMapPoint } from './geo'
import { createRoadGraph, findRoadRoute, pointAlongRoute } from './roadRouting'

const graph = createRoadGraph(roads)
const SPEED_METERS_PER_SECOND = 30 / 3.6

export function estimatedTaxiRoute(trip, activeTrips) {
  if (activeTrips !== 1 || Number(trip.route_estimate_valid) !== 1 ||
      !['accepted', 'in_progress'].includes(trip.status)) return null
  const pickup = resolveLocation(trip.pickup_zone, trip.pickup_detail)
  const destination = trip.status === 'accepted'
    ? pickup
    : resolveLocation(trip.dropoff_zone, trip.dropoff_detail)
  const origin = trip.status === 'in_progress'
    ? pickup
    : resolveLocation(trip.approach_start_zone, trip.approach_start_detail)
  if (!origin?.exact || !destination?.exact) return null
  return findRoadRoute(graph, toMapPoint(origin.latitude, origin.longitude), toMapPoint(destination.latitude, destination.longitude))
}

export function estimatedTaxiPosition(route, elapsedSeconds) {
  if (!route || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return null
  const point = pointAlongRoute(route, Math.min(elapsedSeconds * SPEED_METERS_PER_SECOND, route.distance * 0.95))
  return {
    latitude: MAP_PROJECTION.originLatitude + (MAP_PROJECTION.originY - point.y) / MAP_PROJECTION.metersPerDegreeLatitude,
    longitude: MAP_PROJECTION.originLongitude + (point.x - MAP_PROJECTION.originX) / MAP_PROJECTION.metersPerDegreeLongitude,
  }
}
