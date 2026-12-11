import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Car, LocateFixed, Maximize, Minus, Plus, UserRound } from 'lucide-react'
import { ZONES, ZONE_LABELS } from '../../utils/constants'
import { MAP_HEIGHT, MAP_STANDS, MAP_WIDTH, ZONE_CENTERS, toMapPoint } from '../../utils/geo'

const MAX_SCALE = 4            // Pixel pro Meter
const ZONE_BADGE_SCALE = 0.42  // darunter Zonen-Badges statt einzelner Stände
const TAP_RADIUS = 26          // Pixel
const STAND_AREA = (() => {
  const xs = MAP_STANDS.map((stand) => stand.x)
  const ys = MAP_STANDS.map((stand) => stand.y)
  return [
    { x: Math.min(...xs), y: Math.min(...ys) },
    { x: Math.max(...xs), y: Math.max(...ys) },
  ]
})()

let markupPromise

/** Lädt die Basiskarte einmal und liefert ihren SVG-Inhalt ohne äusseres <svg>-Element. */
function loadMapMarkup() {
  markupPromise ??= fetch(`${import.meta.env.BASE_URL}map.svg`)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.text()
    })
    .then((text) => text
      .replace(/^[\s\S]*?<svg[^>]*>/, '')
      .replace(/<\/svg>\s*$/, '')
      .replace(/<(title|desc|metadata)[\s\S]*?<\/\1>/g, ''))
    .catch((error) => {
      markupPromise = undefined
      throw error
    })
  return markupPromise
}

const BaseMap = memo(function BaseMap({ markup }) {
  return <g dangerouslySetInnerHTML={{ __html: markup }} />
})

function clampView(view, size) {
  const fit = Math.min(size.w / MAP_WIDTH, size.h / MAP_HEIGHT)
  const scale = Math.min(MAX_SCALE, Math.max(fit, view.scale))
  const halfW = size.w / scale / 2
  const halfH = size.h / scale / 2
  return {
    scale,
    cx: halfW >= MAP_WIDTH / 2 ? MAP_WIDTH / 2 : Math.min(MAP_WIDTH - halfW, Math.max(halfW, view.cx)),
    cy: halfH >= MAP_HEIGHT / 2 ? MAP_HEIGHT / 2 : Math.min(MAP_HEIGHT - halfH, Math.max(halfH, view.cy)),
  }
}

function viewForPoints(points, size, padding = 56, maxScale = 1.5) {
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const width = Math.max(Math.max(...xs) - Math.min(...xs), 1)
  const height = Math.max(Math.max(...ys) - Math.min(...ys), 1)
  const scale = Math.min(
    maxScale,
    Math.max(size.w - padding * 2, 40) / width,
    Math.max(size.h - padding * 2, 40) / height,
  )
  return clampView({
    cx: (Math.min(...xs) + Math.max(...xs)) / 2,
    cy: (Math.min(...ys) + Math.max(...ys)) / 2,
    scale,
  }, size)
}

/** Schiebt überlappende Zonen-Badges auseinander (Abstand in Bildschirmpixeln). */
function spreadZoneBadges(scale) {
  const minDistance = 34 / scale
  const badges = ZONES.map((zone) => ({ zone, x: ZONE_CENTERS[zone].x, y: ZONE_CENTERS[zone].y }))
  for (let round = 0; round < 16; round++) {
    let moved = false
    for (let i = 0; i < badges.length; i++) {
      for (let j = i + 1; j < badges.length; j++) {
        const a = badges[i]
        const b = badges[j]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const distance = Math.hypot(dx, dy)
        if (distance >= minDistance) continue
        const push = (minDistance - distance) / 2
        const ux = distance ? dx / distance : 1
        const uy = distance ? dy / distance : 0
        a.x -= ux * push
        a.y -= uy * push
        b.x += ux * push
        b.y += uy * push
        moved = true
      }
    }
    if (!moved) break
  }
  return badges
}

function mapPoint(place) {
  if (!place) return null
  const latitude = Number(place.latitude)
  const longitude = Number(place.longitude)
  if (place.latitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  return toMapPoint(latitude, longitude)
}

function Chip({ text, y, tone = 'light' }) {
  const width = text.length * 6.7 + 16
  return (
    <g transform={`translate(0 ${y})`} className={`map-chip map-chip-${tone}`}>
      <rect x={-width / 2} y={-10} width={width} height={20} rx={10} />
      <text y={4}>{text}</text>
    </g>
  )
}

/** Marker mit konstanter Bildschirmgrösse; Positionswechsel werden weich animiert. */
function Marker({ point, scale, animate = false, className = '', onActivate, accessibleLabel, children }) {
  return (
    <g
      className={`${animate ? 'map-marker-moving' : ''} ${className}`}
      style={{ transform: `translate(${point.x}px, ${point.y}px)` }}
      role={onActivate ? 'button' : undefined}
      tabIndex={onActivate ? 0 : undefined}
      aria-label={onActivate ? accessibleLabel : undefined}
      onKeyDown={onActivate ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          event.stopPropagation()
          onActivate()
        }
      } : undefined}
    >
      <g transform={`scale(${1 / scale})`}>{children}</g>
    </g>
  )
}

/**
 * Georeferenzierte Flughafenkarte mit Pan/Zoom.
 *
 * Alle Orte werden als { latitude, longitude } übergeben und über den Fixpunkt
 * The Circle in Kartenkoordinaten umgerechnet — ohne externen Kartendienst.
 */
export default function AirportMap({
  className = '',
  taxis = [],
  orders = [],
  pickup = null,
  dropoff = null,
  user = null,
  pickZone = null,
  onSelectZone,
  onSelectStand,
  onSelectTaxi,
  onSelectOrder,
  focusPoints,
  focusKey = 'default',
  children,
}) {
  const containerRef = useRef(null)
  const [markup, setMarkup] = useState(null)
  const [loadError, setLoadError] = useState(false)
  const [size, setSize] = useState(null)
  const [view, setView] = useState(null)
  const viewRef = useRef(null)
  const sizeRef = useRef(null)
  const pointers = useRef(new Map())
  const gesture = useRef(null)
  const animation = useRef(null)
  const appliedFocus = useRef(null)

  useEffect(() => {
    let active = true
    loadMapMarkup()
      .then((text) => { if (active) setMarkup(text) })
      .catch(() => { if (active) setLoadError(true) })
    return () => { active = false }
  }, [])

  const applyView = useCallback((next) => {
    if (!sizeRef.current) return
    const clamped = clampView(next, sizeRef.current)
    viewRef.current = clamped
    setView(clamped)
  }, [])

  const stopAnimation = useCallback(() => {
    if (animation.current) cancelAnimationFrame(animation.current)
    animation.current = null
  }, [])

  const flyTo = useCallback((target) => {
    stopAnimation()
    const from = viewRef.current
    if (!from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      applyView(target)
      return
    }
    const start = performance.now()
    const step = (now) => {
      const t = Math.min(1, (now - start) / 550)
      const eased = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2
      applyView({
        cx: from.cx + (target.cx - from.cx) * eased,
        cy: from.cy + (target.cy - from.cy) * eased,
        scale: from.scale * ((target.scale / from.scale) ** eased),
      })
      animation.current = t < 1 ? requestAnimationFrame(step) : null
    }
    animation.current = requestAnimationFrame(step)
  }, [applyView, stopAnimation])

  // Grösse des Containers verfolgen
  useEffect(() => {
    const element = containerRef.current
    if (!element) return undefined
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width < 10 || height < 10) return
      const next = { w: width, h: height }
      sizeRef.current = next
      setSize(next)
      if (viewRef.current) applyView(viewRef.current)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      stopAnimation()
    }
  }, [applyView, stopAnimation])

  // Ausschnitt setzen, sobald sich der Fokus ändert
  const focusTargets = useMemo(() => {
    const points = (focusPoints || []).map(mapPoint).filter(Boolean)
    return points.length ? points : null
  }, [focusPoints])

  useEffect(() => {
    if (!size || appliedFocus.current === focusKey) return
    const first = appliedFocus.current === null
    appliedFocus.current = focusKey
    const target = focusTargets
      ? viewForPoints(focusTargets, size, 64, focusTargets.length === 1 ? 1.1 : 1.6)
      : viewForPoints(STAND_AREA, size, 36)
    if (first) applyView(target)
    else flyTo(target)
  }, [size, focusKey, focusTargets, applyView, flyTo])

  const zoomAt = useCallback((factor, clientX, clientY) => {
    const current = viewRef.current
    const bounds = containerRef.current?.getBoundingClientRect()
    if (!current || !bounds || !sizeRef.current) return null
    const px = clientX === undefined ? sizeRef.current.w / 2 : clientX - bounds.left
    const py = clientY === undefined ? sizeRef.current.h / 2 : clientY - bounds.top
    const anchorX = current.cx + (px - sizeRef.current.w / 2) / current.scale
    const anchorY = current.cy + (py - sizeRef.current.h / 2) / current.scale
    const scale = clampView({ ...current, scale: current.scale * factor }, sizeRef.current).scale
    return {
      scale,
      cx: anchorX - (px - sizeRef.current.w / 2) / scale,
      cy: anchorY - (py - sizeRef.current.h / 2) / scale,
    }
  }, [])

  // Mausrad-Zoom (nicht passiv, damit die Seite nicht mitscrollt)
  useEffect(() => {
    const element = containerRef.current
    if (!element) return undefined
    const onWheel = (event) => {
      event.preventDefault()
      stopAnimation()
      const speed = event.ctrlKey ? 0.012 : 0.0016
      const next = zoomAt(Math.exp(-event.deltaY * speed), event.clientX, event.clientY)
      if (next) applyView(next)
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [applyView, stopAnimation, zoomAt])

  function handleTap(clientX, clientY) {
    const current = viewRef.current
    const bounds = containerRef.current.getBoundingClientRect()
    const x = current.cx + (clientX - bounds.left - sizeRef.current.w / 2) / current.scale
    const y = current.cy + (clientY - bounds.top - sizeRef.current.h / 2) / current.scale
    const nearest = (candidates) => candidates
      .map((candidate) => ({ candidate, distance: Math.hypot(candidate.x - x, candidate.y - y) * current.scale }))
      .filter((entry) => entry.distance <= TAP_RADIUS)
      .sort((a, b) => a.distance - b.distance)[0]?.candidate

    if (pickZone && onSelectStand) {
      const stand = nearest(MAP_STANDS.filter((entry) => entry.zone === pickZone))
      if (stand) onSelectStand(stand.standId)
      return
    }
    if (!pickZone && !onSelectZone && (onSelectTaxi || onSelectOrder)) {
      const markers = [
        ...(onSelectTaxi ? taxis.map((taxi) => ({ ...mapPoint(taxi), type: 'taxi', id: taxi.id })) : []),
        ...(onSelectOrder ? orders.map((order) => ({ ...mapPoint(order), type: 'order', id: order.id })) : []),
      ].filter((marker) => Number.isFinite(marker.x) && Number.isFinite(marker.y))
      const marker = nearest(markers)
      if (marker) {
        if (marker.type === 'taxi') onSelectTaxi(marker.id)
        else onSelectOrder(marker.id)
        return
      }
    }
    if (current.scale < ZONE_BADGE_SCALE || onSelectZone) {
      const zone = nearest(spreadZoneBadges(current.scale))
      if (!zone) return
      if (onSelectZone) onSelectZone(zone.zone)
      else flyTo(viewForPoints(MAP_STANDS.filter((entry) => entry.zone === zone.zone), sizeRef.current, 48))
    }
  }

  function onPointerDown(event) {
    if (event.target.closest('[data-map-control]')) return
    stopAnimation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    gesture.current = {
      startX: event.clientX,
      startY: event.clientY,
      startTime: performance.now(),
      moved: pointers.current.size > 1,
    }
  }

  function onPointerMove(event) {
    const previous = pointers.current.get(event.pointerId)
    const current = viewRef.current
    if (!previous || !current) return
    const before = [...pointers.current.values()]
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })

    if (before.length >= 2) {
      // Zwei Finger: um den Mittelpunkt zoomen und mit ihm verschieben
      const after = [...pointers.current.values()]
      const spread = (touches) => Math.hypot(touches[0].x - touches[1].x, touches[0].y - touches[1].y)
      const middle = (touches) => ({ x: (touches[0].x + touches[1].x) / 2, y: (touches[0].y + touches[1].y) / 2 })
      const from = middle(before)
      const to = middle(after)
      const zoomed = zoomAt(spread(after) / Math.max(spread(before), 1), to.x, to.y)
      if (zoomed) {
        applyView({
          ...zoomed,
          cx: zoomed.cx - (to.x - from.x) / zoomed.scale,
          cy: zoomed.cy - (to.y - from.y) / zoomed.scale,
        })
      }
      if (gesture.current) gesture.current.moved = true
      return
    }

    const info = gesture.current
    if (info && Math.hypot(event.clientX - info.startX, event.clientY - info.startY) > 7) info.moved = true
    applyView({
      ...current,
      cx: current.cx - (event.clientX - previous.x) / current.scale,
      cy: current.cy - (event.clientY - previous.y) / current.scale,
    })
  }

  function onPointerUp(event) {
    if (!pointers.current.has(event.pointerId)) return
    pointers.current.delete(event.pointerId)
    const info = gesture.current
    if (
      event.type === 'pointerup' && pointers.current.size === 0 &&
      info && !info.moved && performance.now() - info.startTime < 500
    ) {
      handleTap(event.clientX, event.clientY)
    }
    if (pointers.current.size === 0) gesture.current = null
  }

  const scale = view?.scale ?? 1
  const zoomedOut = scale < ZONE_BADGE_SCALE
  const selectingZone = !!onSelectZone && !pickZone
  const badgeScale = Math.round(scale * 50) / 50
  const zoneBadges = useMemo(() => spreadZoneBadges(badgeScale), [badgeScale])
  const pickupPoint = mapPoint(pickup)
  const dropoffPoint = mapPoint(dropoff)
  const userPoint = mapPoint(user)
  const viewBox = view && size
    ? `${view.cx - size.w / scale / 2} ${view.cy - size.h / scale / 2} ${size.w / scale} ${size.h / scale}`
    : `0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`

  return (
    <div
      ref={containerRef}
      className={`airport-map ${zoomedOut ? 'airport-map-far' : ''} ${className}`}
      role="group"
      aria-label="Karte Flughafen Zürich mit Standplätzen"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {markup && view && (
        <svg viewBox={viewBox} aria-hidden={!(onSelectTaxi || onSelectOrder)} focusable="false">
          <BaseMap markup={markup} />
          {pickZone && (
            <style>{`
              .airport-map .m-stand[data-stand^="${pickZone}"] rect { fill: #e11d48; stroke: #fff; }
              .airport-map .m-stand[data-stand^="${pickZone}"] text { fill: #fff; }
            `}</style>
          )}

          {/* Zur Orientierung: dezente Zonenbuchstaben, solange einzelne Stände zu klein sind */}
          {zoomedOut && !selectingZone && zoneBadges.map((badge) => (
            <Marker key={badge.zone} point={badge} scale={scale}>
              <g className="map-zone map-zone-quiet">
                <circle r={11} />
                <text y={4}>{badge.zone}</text>
              </g>
            </Marker>
          ))}

          {taxis.filter((taxi) => taxi.route?.points?.length > 1).map((taxi) => (
            <polyline
              key={`route-${taxi.id}`}
              className="map-approach"
              points={taxi.route.points.map((point) => `${point.x},${point.y}`).join(' ')}
            />
          ))}

          {orders.map((order) => {
            const point = mapPoint(order)
            return point && (
              <Marker key={`order-${order.id}`} point={point} scale={scale}
                className={order.showCaption === false ? 'map-order-caption-hover' : ''}
                onActivate={onSelectOrder ? () => onSelectOrder(order.id) : undefined}
                accessibleLabel={`Auftrag ${order.id}: ${order.caption || order.label}`}>
                {order.isNew && <circle className="map-pulse map-pulse-amber" r={13} />}
                <circle className={`map-order ${order.own ? 'map-order-own' : ''} ${order.dispatchTone === 'waiting' ? 'map-order-waiting' : order.dispatchTone === 'onboard' ? 'map-order-onboard' : ''}`} r={13} />
                {order.personMarker
                  ? <UserRound x={-8} y={-8} width={16} height={16} className="map-order-icon" />
                  : <text className="map-order-text" y={4.5}>{order.label}</text>}
                {order.caption && <Chip text={order.caption} y={27} />}
              </Marker>
            )
          })}

          {dropoffPoint && (
            <Marker point={dropoffPoint} scale={scale}>
              <g className="map-pin-drop">
                <rect className="map-pin" x={-10} y={-10} width={20} height={20} rx={4} />
                <rect className="map-pin-core" x={-3.5} y={-3.5} width={7} height={7} />
                {dropoff.label && <Chip text={dropoff.label} y={-24} />}
              </g>
            </Marker>
          )}
          {pickupPoint && (
            <Marker point={pickupPoint} scale={scale}>
              <g className="map-pin-drop">
                <circle className="map-pin" r={11} />
                <circle className="map-pin-core" r={4} />
                {pickup.label && <Chip text={pickup.label} y={-25} />}
              </g>
            </Marker>
          )}

          {taxis.map((taxi) => {
            const point = mapPoint(taxi)
            return point && (
              <Marker key={`taxi-${taxi.id}`} point={point} scale={scale} animate
                onActivate={onSelectTaxi ? () => onSelectTaxi(taxi.id) : undefined}
                accessibleLabel={`Fahrzeug ${taxi.label || taxi.id}`}>
                {taxi.accuracy > 0 && !taxi.approximate && (
                  <circle className="map-accuracy map-accuracy-taxi" r={Math.min(taxi.accuracy * scale, 400)} />
                )}
                <circle
                  className={[
                    'map-taxi',
                    taxi.own ? 'map-taxi-own' : '',
                    taxi.busy ? 'map-taxi-busy' : '',
                    taxi.dispatchTone === 'free' ? 'map-taxi-free' : '',
                    taxi.dispatchTone === 'assigned' ? 'map-taxi-assigned' : '',
                    taxi.dispatchTone === 'onboard' ? 'map-taxi-onboard' : '',
                    taxi.dispatchTone === 'waiting' ? 'map-taxi-waiting' : '',
                    taxi.approximate ? 'map-taxi-approx' : '',
                  ].join(' ')}
                  r={16}
                />
                <Car x={-9} y={-9} width={18} height={18} className="map-taxi-icon" />
                {taxi.label && <Chip text={taxi.label} y={30} tone="dark" />}
              </Marker>
            )
          })}

          {userPoint && (
            <Marker point={userPoint} scale={scale} animate>
              {user.accuracy > 0 && (
                <circle className="map-accuracy" r={Math.min(user.accuracy * scale, 400)} />
              )}
              <circle className="map-pulse" r={9} />
              <circle className="map-user" r={8} />
            </Marker>
          )}

          {selectingZone && zoneBadges.map((badge) => (
            <Marker key={badge.zone} point={badge} scale={scale}>
              <g className="map-zone">
                <circle r={15} />
                <text y={5}>{badge.zone}</text>
                <title>{ZONE_LABELS[badge.zone]}</title>
              </g>
            </Marker>
          ))}
        </svg>
      )}

      {!markup && (
        <div className="absolute inset-0 grid place-items-center text-sm font-medium text-slate-500">
          {loadError ? 'Karte konnte nicht geladen werden.' : 'Karte wird geladen …'}
        </div>
      )}

      <div data-map-control className="absolute right-3 top-3 flex flex-col gap-2">
        <button
          type="button"
          className="map-button"
          aria-label="Vergrössern"
          onClick={() => { const next = zoomAt(1.6); if (next) flyTo(next) }}
        >
          <Plus size={18} />
        </button>
        <button
          type="button"
          className="map-button"
          aria-label="Verkleinern"
          onClick={() => { const next = zoomAt(1 / 1.6); if (next) flyTo(next) }}
        >
          <Minus size={18} />
        </button>
        <button
          type="button"
          className="map-button"
          aria-label="Alle Standplätze anzeigen"
          onClick={() => size && flyTo(viewForPoints(STAND_AREA, size, 36))}
        >
          <Maximize size={17} />
        </button>
        {userPoint && (
          <button
            type="button"
            className="map-button text-blue-600"
            aria-label="Auf meinen Standort zentrieren"
            onClick={() => size && flyTo(clampView({ cx: userPoint.x, cy: userPoint.y, scale: Math.max(scale, 1.2) }, size))}
          >
            <LocateFixed size={18} />
          </button>
        )}
      </div>

      {children && <div data-map-control className="absolute left-3 top-3 max-w-[70%]">{children}</div>}

      <a
        data-map-control
        className="absolute bottom-1.5 right-2 rounded bg-white/80 px-1.5 text-[10px] font-medium text-slate-600"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noreferrer"
      >
        © OpenStreetMap
      </a>
    </div>
  )
}
