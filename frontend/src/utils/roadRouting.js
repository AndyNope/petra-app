const MAX_SNAP_METERS = 100

export function createRoadGraph(data) {
  const adjacency = data.nodes.map(() => [])
  const segments = []
  for (const [a, b, direction, speed = 30] of data.edges) {
    const start = data.nodes[a]
    const end = data.nodes[b]
    const length = Math.hypot(end[0] - start[0], end[1] - start[1])
    if (!length) continue
    const segment = { a, b, direction, length, start, end, speed }
    segments.push(segment)
    if (direction !== -1) adjacency[a].push({ to: b, length, speed })
    if (direction !== 1) adjacency[b].push({ to: a, length, speed })
  }
  return { nodes: data.nodes, adjacency, segments }
}

function snap(point, segments) {
  let best = null
  for (const segment of segments) {
    const [ax, ay] = segment.start
    const dx = segment.end[0] - ax
    const dy = segment.end[1] - ay
    const t = Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / segment.length ** 2))
    const x = ax + t * dx
    const y = ay + t * dy
    const distance = Math.hypot(point.x - x, point.y - y)
    if (!best || distance < best.distance) best = { segment, t, x, y, distance }
  }
  return best && best.distance <= MAX_SNAP_METERS ? best : null
}

export function findRoadRoute(graph, from, to) {
  if (!from || !to || ![from.x, from.y, to.x, to.y].every(Number.isFinite)) return null
  const start = snap(from, graph.segments)
  const end = snap(to, graph.segments)
  if (!start || !end) return null
  const distances = new Float64Array(graph.nodes.length).fill(Infinity)
  const previous = new Int32Array(graph.nodes.length).fill(-1)
  const previousSpeed = new Float64Array(graph.nodes.length).fill(start.segment.speed)
  const queue = []
  const push = (node, distance) => {
    queue.push({ node, distance })
    let i = queue.length - 1
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2)
      if (queue[parent].distance <= distance) break
      queue[i] = queue[parent]
      i = parent
    }
    queue[i] = { node, distance }
  }
  const pop = () => {
    const first = queue[0]
    const last = queue.pop()
    if (queue.length) {
      let i = 0
      while (i * 2 + 1 < queue.length) {
        let child = i * 2 + 1
        if (child + 1 < queue.length && queue[child + 1].distance < queue[child].distance) child++
        if (queue[child].distance >= last.distance) break
        queue[i] = queue[child]
        i = child
      }
      queue[i] = last
    }
    return first
  }
  const seed = (node, distance) => {
    if (distance < distances[node]) {
      distances[node] = distance
      push(node, distance)
    }
  }
  const s = start.segment
  if (s.direction !== -1) seed(s.b, (1 - start.t) * s.length)
  if (s.direction !== 1) seed(s.a, start.t * s.length)
  if (start.t === 0) seed(s.a, 0)
  if (start.t === 1) seed(s.b, 0)

  let best = null
  if (s === end.segment && (
    (end.t >= start.t && s.direction !== -1) ||
    (end.t <= start.t && s.direction !== 1)
  )) {
    best = { distance: Math.abs(end.t - start.t) * s.length, node: null }
  }
  while (queue.length) {
    const { node, distance } = pop()
    if (distance !== distances[node]) continue
    if (best && distance >= best.distance) break
    const e = end.segment
    let remaining = Infinity
    if (node === e.a && e.direction !== -1) remaining = end.t * e.length
    if (node === e.b && e.direction !== 1) remaining = Math.min(remaining, (1 - end.t) * e.length)
    if ((node === e.a && end.t === 0) || (node === e.b && end.t === 1)) remaining = 0
    if (distance + remaining < (best?.distance ?? Infinity)) best = { distance: distance + remaining, node }
    for (const edge of graph.adjacency[node]) {
      const next = distance + edge.length
      if (next < distances[edge.to]) {
        distances[edge.to] = next
        previous[edge.to] = node
        previousSpeed[edge.to] = edge.speed
        push(edge.to, next)
      }
    }
  }
  if (!best) return null
  const nodes = []
  const speeds = []
  for (let node = best.node; node !== null && node !== -1; node = previous[node]) {
    nodes.push({ x: graph.nodes[node][0], y: graph.nodes[node][1] })
    speeds.push(previousSpeed[node])
  }
  nodes.reverse()
  speeds.reverse()
  return {
    points: [from, { x: start.x, y: start.y }, ...nodes, { x: end.x, y: end.y }, to],
    distance: start.distance + best.distance + end.distance,
    speeds: [30, ...speeds, end.segment.speed, 30],
  }
}

export function pointAlongRouteTime(route, elapsedSeconds) {
  if (!route || !Number.isFinite(elapsedSeconds) || elapsedSeconds < 0) return null
  let remainingSeconds = elapsedSeconds
  let distance = 0
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1]
    const b = route.points[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const speed = (route.speeds?.[i - 1] ?? 30) / 3.6
    const seconds = length / speed
    if (remainingSeconds <= seconds) {
      distance += remainingSeconds * speed
      break
    }
    distance += length
    remainingSeconds -= seconds
  }
  return pointAlongRoute(route, Math.min(distance, route.distance * 0.95))
}

export function pointAlongRoute(route, distance) {
  if (!route || !Number.isFinite(distance)) return null
  let remaining = Math.max(0, Math.min(distance, route.distance))
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1]
    const b = route.points[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (remaining <= length && length > 0) {
      const t = remaining / length
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
    remaining -= length
  }
  return route.points[route.points.length - 1]
}
