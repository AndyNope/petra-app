import { useCallback, useEffect, useRef, useState } from 'react'
import { updateTaxiPosition } from '../utils/api'
import { distanceMeters, isWithinAirportGeofence } from '../utils/constants'
import { nearestStand } from '../utils/geo'

const UPLOAD_INTERVAL_MS = 15000
const KEEPALIVE_MS = 20000
const MAX_FIX_AGE_MS = 180000
const AUTO_STAND_RADIUS_M = 45
const MANUAL_HOLD_RADIUS_M = 60

/**
 * GPS-Ortung der Taxi-Ansicht.
 *
 * Status:
 *  - off           GPS ist nicht aktiviert
 *  - searching     aktiviert, noch kein Fix
 *  - active        Fix innerhalb des Flughafenbereichs; Standort wird automatisch geführt
 *  - out-of-range  Fix ausserhalb des Bereichs; GPS wird ignoriert (Standplatz-Fallback)
 *  - unavailable   vorübergehend kein Signal (Standplatz-Fallback)
 *
 * Innerhalb des Bereichs werden Zone und – bis 45 m Abstand – der nächste Stand
 * automatisch gesetzt. Wählt die Fahrerin den Stand von Hand, bleibt diese Angabe
 * bestehen, bis sich das Taxi mehr als 60 m entfernt.
 */
export function useTaxiGps({ taxi, onTaxiUpdate, learnedStands, onError, storageKey }) {
  const [status, setStatus] = useState('off')
  const [fix, setFix] = useState(null)
  const [manualHold, setManualHold] = useState(false)
  const watchId = useRef(null)
  const lastFix = useRef(null)
  const lastUploadAt = useRef(0)
  const lastClearAt = useRef(0)
  const holdPoint = useRef(null)
  const session = useRef(0)
  const latest = useRef({ taxi, learnedStands, onTaxiUpdate, onError })

  useEffect(() => {
    latest.current = { taxi, learnedStands, onTaxiUpdate, onError }
  })

  const clearServerFix = useCallback(async () => {
    const current = latest.current.taxi
    if (!current) return
    const updated = await updateTaxiPosition(current.id, {
      position: current.position,
      position_detail: current.position_detail ?? null,
      clear_gps: true,
    })
    latest.current.onTaxiUpdate(updated)
  }, [])

  const upload = useCallback((nextFix) => {
    const { taxi: current, learnedStands: stands } = latest.current
    if (!current) return
    lastUploadAt.current = Date.now()

    if (
      holdPoint.current &&
      distanceMeters(nextFix.latitude, nextFix.longitude, holdPoint.current.latitude, holdPoint.current.longitude)
        > MANUAL_HOLD_RADIUS_M
    ) {
      holdPoint.current = null
      setManualHold(false)
    }

    let position = current.position
    let positionDetail = current.position_detail ?? null
    if (!holdPoint.current) {
      const nearest = nearestStand(nextFix.latitude, nextFix.longitude, stands)
      if (nearest) {
        position = nearest.zone
        positionDetail = nearest.distance <= AUTO_STAND_RADIUS_M ? nearest.standId : null
      }
    }

    updateTaxiPosition(current.id, {
      position,
      position_detail: positionDetail,
      latitude: nextFix.latitude,
      longitude: nextFix.longitude,
      accuracy: nextFix.accuracy,
    })
      .then((updated) => latest.current.onTaxiUpdate(updated))
      .catch((error) => latest.current.onError(`GPS-Standort konnte nicht gespeichert werden: ${error.message}`))
  }, [])

  const stopWatch = useCallback(() => {
    session.current++
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    watchId.current = null
    lastFix.current = null
    holdPoint.current = null
    setManualHold(false)
    setFix(null)
  }, [])

  const start = useCallback(async () => {
    if (!navigator.geolocation) {
      latest.current.onError('Dieser Browser stellt keine Standortbestimmung bereit.')
      return
    }
    stopWatch()
    const token = session.current
    setStatus('searching')
    sessionStorage.setItem(storageKey, 'on')
    lastUploadAt.current = 0
    lastClearAt.current = 0

    try {
      // Ein älterer Fix darf die Sortierung nicht beeinflussen, bis ein neuer vorliegt.
      await clearServerFix()
    } catch (error) {
      if (token !== session.current) return
      latest.current.onError(`GPS konnte nicht gestartet werden: ${error.message}`)
      setStatus('off')
      sessionStorage.removeItem(storageKey)
      return
    }
    // Wurde inzwischen gestoppt oder neu gestartet, gilt dieser Aufruf nicht mehr.
    if (token !== session.current) return

    watchId.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords
        if (!isWithinAirportGeofence(latitude, longitude)) {
          lastFix.current = null
          setFix(null)
          setStatus('out-of-range')
          if (Date.now() - lastClearAt.current >= UPLOAD_INTERVAL_MS) {
            lastClearAt.current = Date.now()
            clearServerFix().catch((error) => {
              lastClearAt.current = 0
              latest.current.onError(`GPS-Standort konnte nicht gelöscht werden: ${error.message}`)
            })
          }
          return
        }

        const nextFix = { latitude, longitude, accuracy, timestamp: position.timestamp }
        lastFix.current = { fix: nextFix, receivedAt: Date.now() }
        lastClearAt.current = 0
        setFix(nextFix)
        setStatus('active')
        if (Date.now() - lastUploadAt.current >= UPLOAD_INTERVAL_MS) upload(nextFix)
      },
      (geoError) => {
        if (geoError.code === 1) {
          stopWatch()
          setStatus('off')
          sessionStorage.removeItem(storageKey)
          latest.current.onError('Standortfreigabe wurde nicht erteilt. Es gilt der eingetragene Standplatz.')
          return
        }
        // Kein Signal oder Zeitüberschreitung: weiter versuchen, bis dahin gilt der Standplatz.
        if (!lastFix.current) setStatus('unavailable')
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    )
  }, [clearServerFix, stopWatch, storageKey, upload])

  const stop = useCallback(async () => {
    stopWatch()
    setStatus('off')
    sessionStorage.removeItem(storageKey)
    try {
      await clearServerFix()
    } catch (error) {
      latest.current.onError(`GPS-Standort konnte nicht gelöscht werden: ${error.message}`)
    }
  }, [clearServerFix, stopWatch, storageKey])

  /** Merkt die von Hand gewählte Standangabe, solange das Taxi am selben Ort bleibt. */
  const holdManualPosition = useCallback(() => {
    if (!lastFix.current) return
    holdPoint.current = { ...lastFix.current.fix }
    setManualHold(true)
  }, [])

  const releaseManualPosition = useCallback(() => {
    holdPoint.current = null
    setManualHold(false)
  }, [])

  // Lebenszeichen: ein stehendes Gerät liefert oft keine neuen Fixes.
  useEffect(() => {
    if (status === 'off') return undefined
    const timer = setInterval(() => {
      const last = lastFix.current
      if (!last) return
      if (Date.now() - last.receivedAt > MAX_FIX_AGE_MS) {
        lastFix.current = null
        setFix(null)
        setStatus('unavailable')
        clearServerFix().catch(() => {})
      } else if (Date.now() - lastUploadAt.current >= UPLOAD_INTERVAL_MS) {
        upload(last.fix)
      }
    }, KEEPALIVE_MS)
    return () => clearInterval(timer)
  }, [status, clearServerFix, upload])

  // Nach einem Reload: GPS wieder aufnehmen oder einen veralteten Fix entfernen.
  const taxiId = taxi?.id
  useEffect(() => {
    if (!taxiId) return undefined
    if (sessionStorage.getItem(storageKey) === 'on') {
      void start()
    } else if (latest.current.taxi?.latitude != null) {
      clearServerFix().catch(() => {})
    }
    return stopWatch
  }, [taxiId, storageKey, start, stopWatch, clearServerFix])

  return { status, fix, manualHold, start, stop, holdManualPosition, releaseManualPosition }
}
