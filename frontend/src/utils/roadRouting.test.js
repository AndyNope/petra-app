import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MAP_PROJECTION, STAND_COORDINATES } from '../data/airportMap.js'
import { createRoadGraph, findRoadRoute, pointAlongRoute } from './roadRouting.js'

test('follows connected road segments and interpolates along bends', () => {
  const graph = createRoadGraph({
    nodes: [[0, 0], [100, 0], [100, 100]],
    edges: [[0, 1, 0], [1, 2, 0]],
  })
  const route = findRoadRoute(graph, { x: 10, y: 0 }, { x: 100, y: 90 })
  assert.equal(route.distance, 180)
  assert.deepEqual(pointAlongRoute(route, 120), { x: 100, y: 30 })
})

test('respects one-way streets and does not invent disconnected routes', () => {
  const graph = createRoadGraph({
    nodes: [[0, 0], [100, 0], [300, 0], [400, 0]],
    edges: [[0, 1, 1], [2, 3, 0]],
  })

  assert.equal(findRoadRoute(graph, { x: 90, y: 0 }, { x: 10, y: 0 }), null)
  assert.equal(findRoadRoute(graph, { x: 10, y: 0 }, { x: 390, y: 0 }), null)
  assert.equal(findRoadRoute(graph, { x: 10, y: 101 }, { x: 90, y: 0 }), null)
  assert.equal(findRoadRoute(graph, { x: 10, y: 0 }, { x: 90, y: 0 }).distance, 80)
})

test('moves from the stand to the road and back to the destination stand', () => {
  const graph = createRoadGraph({ nodes: [[0, 0], [100, 0]], edges: [[0, 1, 0]] })
  const route = findRoadRoute(graph, { x: 10, y: 20 }, { x: 90, y: 10 })
  assert.equal(route.distance, 110)
  assert.deepEqual(pointAlongRoute(route, 0), { x: 10, y: 20 })
  assert.deepEqual(pointAlongRoute(route, 10), { x: 10, y: 10 })
  assert.deepEqual(pointAlongRoute(route, 60), { x: 50, y: 0 })
  assert.deepEqual(pointAlongRoute(route, 105), { x: 90, y: 5 })
})

test('routes a known airport stand pair using the generated road network', () => {
  const graph = createRoadGraph(JSON.parse(readFileSync(new URL('../data/airportRoads.json', import.meta.url))))
  const point = (stand) => {
    const [lat, lon] = STAND_COORDINATES[stand]
    return {
      x: (lon - MAP_PROJECTION.originLongitude) * MAP_PROJECTION.metersPerDegreeLongitude + MAP_PROJECTION.originX,
      y: MAP_PROJECTION.originY - (lat - MAP_PROJECTION.originLatitude) * MAP_PROJECTION.metersPerDegreeLatitude,
    }
  }
  const route = findRoadRoute(graph, point('T63'), point('G12'))
  assert.ok(route)
  assert.ok(route.points.length > 2)
  assert.equal(findRoadRoute(graph, point('A11'), point('T63')), null)
})
