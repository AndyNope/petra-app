import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BellOff, BellRing, CheckCircle, Clock, LocateFixed, LogIn, LogOut, MapPin, Minus, Navigation, Plus, Undo2, Users,
} from 'lucide-react'
import AirportMap from '../components/map/AirportMap'
import LocationPicker from '../components/shared/LocationPicker'
import ZoneSelect from '../components/shared/ZoneSelect'
import StatusBadge from '../components/shared/StatusBadge'
import ErrorMessage from '../components/shared/ErrorMessage'
import {
  registerTaxi, deactivateTaxi, updateTaxiPosition, getStandPositions, getTaxis, getTrips,
  acceptTrip, arriveTrip, startTrip, completeTrip, releaseTrip,
} from '../utils/api'
import { usePolling } from '../hooks/usePolling'
import { useOrderAlert } from '../hooks/useOrderAlert'
import { useTaxiGps } from '../hooks/useTaxiGps'
import { ZONE_LABELS, distanceMeters, formatTime, isWithinAirportGeofence, placeName } from '../utils/constants'
import { MAP_STANDS, driveMinutes, formatDistance, nearestStand, resolveLocation } from '../utils/geo'
import { updateArrivalSamples } from '../utils/gpsArrival'
import { useSession } from '../context/SessionContext'
import { getSessionJson, getUserSessionKey, removeSessionValue, SESSION_KEYS, setSessionJson } from '../utils/session'

const ACTIVE_STATUSES = ['accepted', 'arrived', 'in_progress']

function readSetup(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || {}
  } catch {
    return {}
  }
}

function waitingLabel(seconds) {
  const minutes = Math.floor(Number(seconds) / 60)
  if (!Number.isFinite(minutes) || minutes < 1) return 'gerade eben'
  return `wartet seit ${minutes} Min.`
}

// ---- Anmeldung ----
function LoginForm({ profile, onLogin, standPositions, gpsKey, setupKey, notice, legacyTaxi }) {
  const [setup] = useState(() => readSetup(setupKey))
  const [radioId, setRadioId] = useState(legacyTaxi?.radio_id ?? setup.radioId ?? '')
  const [vehicleNumber, setVehicleNumber] = useState(setup.vehicleNumber ?? '')
  const [capacity, setCapacity] = useState(legacyTaxi?.capacity ?? setup.capacity ?? 8)
  const [zone, setZone] = useState(legacyTaxi?.position ?? '')
  const [standId, setStandId] = useState(legacyTaxi?.position_detail ?? '')
  const [gpsPoint, setGpsPoint] = useState(null)
  const [locating, setLocating] = useState(false)
  const [gpsNote, setGpsNote] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)

  function handleLocate() {
    if (!navigator.geolocation) {
      setGpsNote({ tone: 'warn', text: 'Dieser Browser stellt keine Standortbestimmung bereit. Bitte Standplatz wählen.' })
      return
    }
    setLocating(true)
    setGpsNote(null)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false)
        if (!isWithinAirportGeofence(coords.latitude, coords.longitude)) {
          setGpsPoint(null)
          setGpsNote({ tone: 'warn', text: 'Du bist ausser Reichweite. GPS wird nicht verwendet – bitte den Standplatz wählen.' })
          return
        }
        const nearest = nearestStand(coords.latitude, coords.longitude, standPositions)
        setGpsPoint({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy })
        if (nearest) {
          setZone(nearest.zone)
          setStandId(nearest.distance <= 45 ? nearest.standId : '')
        }
        setGpsNote({
          tone: 'ok',
          text: nearest && nearest.distance <= 45
            ? `GPS aktiv: Du stehst bei ${nearest.standId}. Der Standort wird automatisch nachgeführt.`
            : 'GPS aktiv: Der Standort wird automatisch nachgeführt.',
        })
      },
      (geoError) => {
        setLocating(false)
        setGpsPoint(null)
        setGpsNote({
          tone: 'warn',
          text: geoError.code === 1
            ? 'Standortfreigabe wurde nicht erteilt. Bitte den Standplatz wählen.'
            : 'Der Standort ist aktuell nicht verfügbar. Bitte den Standplatz wählen.',
        })
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 12000 },
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError(null)
    setLoading(true)
    try {
      const taxi = await registerTaxi({
        radio_id: radioId.trim() || null,
        vehicle_number: vehicleNumber.trim(),
        ...(legacyTaxi ? { legacy_taxi_id: legacyTaxi.id } : {}),
        position: zone,
        position_detail: standId || undefined,
        capacity,
        driver_employee_number: profile.personalNumber,
        driver_first_name: profile.firstName,
        driver_last_name: profile.lastName,
      })
      localStorage.setItem(setupKey, JSON.stringify({ radioId: radioId.trim(), vehicleNumber: vehicleNumber.trim(), capacity }))
      if (gpsPoint) sessionStorage.setItem(gpsKey, 'on')
      else if (!legacyTaxi) sessionStorage.removeItem(gpsKey)
      onLogin(taxi)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const place = gpsPoint || (zone ? resolveLocation(zone, standId, standPositions) : null)
  const zoneStands = zone ? MAP_STANDS.filter((stand) => stand.zone === zone) : null

  return (
    <div className="map-layout">
      <div className="map-layout-map">
        <AirportMap
          className="h-full w-full"
          taxis={place ? [{ id: 'me', ...place, own: true, approximate: !gpsPoint, label: vehicleNumber.trim() || 'Taxi' }] : []}
          pickZone={zone || null}
          onSelectZone={(nextZone) => { setZone(nextZone); setStandId('') }}
          onSelectStand={setStandId}
          focusPoints={gpsPoint ? [gpsPoint] : zoneStands}
          focusKey={gpsPoint ? 'gps' : `zone-${zone || 'all'}`}
        />
      </div>

      <div className="map-layout-panel">
        <div className="sheet-handle" />
        <form onSubmit={handleSubmit} className="card space-y-5 p-5">
          <div>
            <p className="eyebrow">Schichtbeginn</p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight">Taxi anmelden</h2>
            <p className="mt-1 text-sm text-slate-500">{profile.firstName} {profile.lastName} · Pers.-Nr. {profile.personalNumber}</p>
          </div>

          {notice && <p role="status" className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">{notice}</p>}

          <div className="grid grid-cols-[1fr_auto] gap-3">
            <div>
              <label htmlFor="vehicle-number" className="label">Fahrzeugnummer</label>
              <input
                id="vehicle-number"
                type="text"
                className="input"
                value={vehicleNumber}
                onChange={(event) => setVehicleNumber(event.target.value)}
                required
                maxLength={20}
                autoCapitalize="characters"
              />
            </div>
            <div>
              <span className="label" id="capacity-label">Sitzplätze</span>
              <div className="flex items-center gap-1 rounded-2xl bg-slate-100 p-1" role="group" aria-labelledby="capacity-label">
                <button type="button" aria-label="Weniger Sitzplätze" className="grid h-11 w-10 place-items-center rounded-xl hover:bg-slate-200 disabled:opacity-30" disabled={capacity <= 1} onClick={() => setCapacity((value) => value - 1)}>
                  <Minus size={18} />
                </button>
                <output className="w-8 text-center text-lg font-extrabold tabular-nums">{capacity}</output>
                <button type="button" aria-label="Mehr Sitzplätze" className="grid h-11 w-10 place-items-center rounded-xl hover:bg-slate-200 disabled:opacity-30" disabled={capacity >= 16} onClick={() => setCapacity((value) => value + 1)}>
                  <Plus size={18} />
                </button>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="radio" className="label">Funknummer (optional)</label>
            <input
              id="radio"
              type="text"
              className="input"
              placeholder="z. B. T1"
              value={radioId}
              onChange={(event) => setRadioId(event.target.value)}
              maxLength={20}
              autoCapitalize="characters"
            />
          </div>

          <div className="space-y-3">
            <span className="label !mb-0">Wo stehst du gerade?</span>
            <button type="button" className={gpsPoint ? 'btn-success w-full' : 'btn-secondary w-full'} disabled={locating} onClick={handleLocate}>
              <LocateFixed size={18} />
              {locating ? 'Standort wird bestimmt …' : gpsPoint ? 'GPS aktiv – neu bestimmen' : 'Standort per GPS bestimmen'}
            </button>
            {gpsNote && (
              <p role="status" className={`rounded-2xl px-4 py-3 text-sm font-medium ${gpsNote.tone === 'ok' ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'}`}>
                {gpsNote.text}
              </p>
            )}
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">oder Standplatz wählen</p>
            <LocationPicker
              zone={zone}
              standId={standId}
              onZoneChange={(nextZone) => { setZone(nextZone); setStandId('') }}
              onStandChange={setStandId}
              standPositions={standPositions}
            />
          </div>

          <ErrorMessage message={error} />
          <button type="submit" disabled={loading || !vehicleNumber.trim() || !zone} className="btn-primary w-full text-lg">
            <LogIn size={18} />
            {loading ? 'Wird angemeldet …' : zone ? `Anmelden in ${placeName(zone, standId)}` : 'Anmelden'}
          </button>
        </form>
      </div>
    </div>
  )
}

// ---- Einzelner Auftrag ----
function TripCard({ trip, number, own, isNew, busy, freeSeats, distance, minutes, gpsActive, onAccept, onArrive, onStart, onComplete, onRelease }) {
  const [dropoffZone, setDropoffZone] = useState(trip.dropoff_zone)
  const requester = [trip.requester_first_name, trip.requester_last_name].filter(Boolean).join(' ')
  const tooFewSeats = trip.status === 'pending' && trip.passengers > freeSeats

  return (
    <article className={`card animate-rise space-y-4 p-4 ${isNew ? 'animate-new-order ring-2 ring-amber-400' : ''} ${own ? 'border-slate-950' : ''}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-extrabold ${own ? 'bg-slate-950 text-white' : 'bg-amber-300 text-stone-900'}`}>
          {number}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 text-lg font-extrabold leading-tight">
            <span>{placeName(trip.pickup_zone, trip.pickup_detail)}</span>
            <span className="text-slate-300">→</span>
            <span>{placeName(trip.dropoff_zone, trip.dropoff_detail)}</span>
          </div>
          <div className="mt-0.5 text-sm text-slate-500">
            {ZONE_LABELS[trip.pickup_zone]} → {ZONE_LABELS[trip.dropoff_zone]}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          {isNew && <span className="badge bg-amber-400 text-stone-900">Neu</span>}
          <StatusBadge status={trip.status} overflow={trip.overflow_warning} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-slate-600">
        <span className="flex items-center gap-1.5"><Users size={15} /> {trip.passengers} {trip.passengers === 1 ? 'Person' : 'Personen'}</span>
        {minutes != null && ['pending', 'accepted'].includes(trip.status) && (
          <span className="flex items-center gap-1.5 font-bold text-slate-950">
            <Navigation size={15} />
            {distance != null && `${formatDistance(distance)} · `}
            {minutes === 0 ? 'vor Ort' : `ca. ${minutes} Min.`}
          </span>
        )}
        <span className="flex items-center gap-1.5"><Clock size={15} /> {formatTime(trip.requested_at)}{trip.status === 'pending' && ` · ${waitingLabel(trip.waiting_seconds)}`}</span>
      </div>

      {requester && (
        <div className="rounded-2xl bg-slate-100 px-3 py-2 text-sm text-slate-600">
          Bestellt von <span className="font-semibold text-slate-950">{requester}</span>
          {trip.requester_employee_number && ` · Pers.-Nr. ${trip.requester_employee_number}`}
        </div>
      )}

      {tooFewSeats && (
        <p className="rounded-2xl bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
          {freeSeats > 0 ? `Nur ${freeSeats} ${freeSeats === 1 ? 'Platz' : 'Plätze'} frei` : 'Taxi ist voll'} – Annahme überschreitet die Kapazität.
        </p>
      )}

      {trip.status === 'pending' && (
        <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => onAccept(trip)}>
          <CheckCircle size={18} /> {busy ? 'Wird angenommen …' : 'Auftrag annehmen'}
        </button>
      )}
      {trip.status === 'accepted' && own && (
        <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => onArrive(trip)}>
          <MapPin size={18} /> {busy ? 'Wird aktualisiert …' : 'Am Abholort angekommen'}
        </button>
      )}
      {trip.status === 'arrived' && own && (
        <button type="button" className="btn-success w-full" disabled={busy} onClick={() => onStart(trip)}>
          <Users size={18} /> {busy ? 'Wird aktualisiert …' : 'Passagiere im Taxi – losfahren'}
        </button>
      )}
      {trip.status === 'in_progress' && own && (
        <div className="space-y-3">
          {!gpsActive && (
            <ZoneSelect id={`complete-${trip.id}`} label="Wo hast du die Passagiere abgesetzt?" value={dropoffZone} onChange={setDropoffZone} />
          )}
          <button type="button" className="btn-success w-full" disabled={busy} onClick={() => onComplete(trip, gpsActive ? null : dropoffZone)}>
            <CheckCircle size={18} /> {busy ? 'Wird abgeschlossen …' : 'Passagiere abgesetzt – Fahrt abschliessen'}
          </button>
        </div>
      )}
      {['accepted', 'arrived'].includes(trip.status) && own && (
        <button type="button" className="btn-ghost w-full" disabled={busy} onClick={() => onRelease(trip)}>
          <Undo2 size={15} /> Auftrag zurückgeben
        </button>
      )}
    </article>
  )
}

// ---- Hauptansicht ----
export default function TaxiPage() {
  const { profile } = useSession()
  const taxiSessionKey = getUserSessionKey(SESSION_KEYS.taxi, profile.personalNumber)
  const gpsKey = getUserSessionKey(SESSION_KEYS.taxiGps, profile.personalNumber)
  const setupKey = getUserSessionKey(SESSION_KEYS.taxiSetup, profile.personalNumber)
  const [taxi, setTaxi] = useState(() => getSessionJson(taxiSessionKey))
  const [pending, setPending] = useState([])
  const [ownTrips, setOwnTrips] = useState([])
  const [error, setError] = useState(null)
  const [loginNotice, setLoginNotice] = useState(null)
  const [busyTripId, setBusyTripId] = useState(null)
  const [positionOpen, setPositionOpen] = useState(false)
  const [draftZone, setDraftZone] = useState('')
  const [standPositions, setStandPositions] = useState([])
  const arrivalSamples = useRef({ tripId: null, timestamp: 0, count: 0, attempted: false })
  const { soundEnabled, soundError, toggleSound, newIds, track } = useOrderAlert()

  useEffect(() => {
    if (taxi) setSessionJson(taxiSessionKey, taxi)
    else removeSessionValue(taxiSessionKey)
  }, [taxi, taxiSessionKey])

  const mergeTaxi = useCallback((updated) => {
    const { position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at } = updated
    setTaxi((current) => current && ({
      ...current, position, position_detail, latitude, longitude, gps_accuracy, gps_updated_at,
    }))
  }, [])

  const gps = useTaxiGps({
    taxi,
    onTaxiUpdate: mergeTaxi,
    learnedStands: standPositions,
    onError: setError,
    storageKey: gpsKey,
  })

  useEffect(() => {
    let active = true
    getStandPositions()
      .then((positions) => { if (active) setStandPositions(positions) })
      .catch(() => { /* Katalog und Kartenkoordinaten genügen */ })
    return () => { active = false }
  }, [])

  const taxiId = taxi?.id
  const fetchTrips = useCallback(async () => {
    if (!taxiId) return
    try {
      const taxis = await getTaxis()
      const current = taxis.find((entry) => Number(entry.id) === Number(taxiId) &&
        entry.driver_employee_number === profile.personalNumber)
      if (!current) {
        sessionStorage.removeItem(gpsKey)
        setTaxi(null)
        setPending([])
        setOwnTrips([])
        setError(null)
        setLoginNotice('Deine Taxi-Anmeldung wurde beendet oder auf ein anderes Fahrzeug gewechselt. Bitte melde dich neu an.')
        return
      }
      setTaxi((saved) => saved && Number(saved.id) === Number(taxiId) ? ({
        ...saved, capacity: current.capacity, radio_id: current.radio_id, vehicle_number: current.vehicle_number,
      }) : saved)
      const [pendingTrips, ...assigned] = await Promise.all(
        ['pending', ...ACTIVE_STATUSES].map((status) => getTrips({ status, taxi_id: taxiId })),
      )
      track(pendingTrips.map((trip) => trip.id))
      setPending(pendingTrips)
      setOwnTrips(assigned.flat().filter((trip) => Number(trip.taxi_id) === Number(taxiId)))
    } catch (err) {
      setError(`Taxi-Anmeldung oder Aufträge konnten nicht aktualisiert werden: ${err.message}`)
    }
  }, [taxiId, track, gpsKey, profile.personalNumber])

  usePolling(fetchTrips, 5000, !!taxiId)

  async function runTripAction(trip, action) {
    setBusyTripId(trip.id)
    setError(null)
    try {
      await action()
      await fetchTrips()
    } catch (err) {
      setError(err.message)
      await fetchTrips()
    } finally {
      setBusyTripId(null)
    }
  }

  const gpsActive = gps.status === 'active' && !!gps.fix

  async function handleArrive(trip) {
    return runTripAction(trip, async () => {
      const updated = await arriveTrip(trip.id, taxi.id)
      gps.releaseManualPosition()
      setTaxi((current) => current && ({
        ...current, position: updated.taxi_position, position_detail: updated.taxi_position_detail,
      }))
    })
  }

  useEffect(() => {
    const sample = arrivalSamples.current
    const accepted = ownTrips.filter((trip) => trip.status === 'accepted')
    if (!gpsActive || ownTrips.length !== 1 || accepted.length !== 1) {
      arrivalSamples.current = { tripId: null, timestamp: 0, count: 0, attempted: false }
      return
    }
    const trip = accepted[0]
    const pickup = resolveLocation(trip.pickup_zone, trip.pickup_detail, standPositions)
    const distance = pickup?.exact && gps.fix
      ? distanceMeters(gps.fix.latitude, gps.fix.longitude, pickup.latitude, pickup.longitude)
      : null
    const next = updateArrivalSamples(sample, trip.id, gps.fix, distance, Date.now())
    arrivalSamples.current = next
    if (next.attempted && !sample.attempted) void handleArrive(trip)
  }, [gpsActive, gps.fix, ownTrips, standPositions])

  function handleComplete(trip, confirmedZone) {
    // Mit GPS gilt die automatisch geführte Zone, sonst die bestätigte Abgabezone.
    const zone = confirmedZone || taxi.position
    const standId = zone === trip.dropoff_zone ? trip.dropoff_detail : null
    return runTripAction(trip, async () => {
      await completeTrip(trip.id, taxi.id, zone, standId)
      gps.releaseManualPosition()
      setTaxi((current) => current && ({ ...current, position: zone, position_detail: standId || null }))
    })
  }

  async function handleSetPosition(zone, standId) {
    setError(null)
    try {
      mergeTaxi(await updateTaxiPosition(taxi.id, {
        position: zone,
        position_detail: standId || null,
        ...(gpsActive ? { latitude: gps.fix.latitude, longitude: gps.fix.longitude, accuracy: gps.fix.accuracy } : {}),
      }))
      if (gpsActive) gps.holdManualPosition()
      setPositionOpen(false)
      setDraftZone('')
      await fetchTrips()
    } catch (err) {
      setError(err.message)
    }
  }

  async function handleLearnStand() {
    setError(null)
    try {
      mergeTaxi(await updateTaxiPosition(taxi.id, {
        position: taxi.position,
        position_detail: taxi.position_detail,
        latitude: gps.fix.latitude,
        longitude: gps.fix.longitude,
        accuracy: gps.fix.accuracy,
        learn_stand: true,
      }))
      setStandPositions(await getStandPositions())
    } catch (err) {
      setError(`Standposition konnte nicht bestätigt werden: ${err.message}`)
    }
  }

  async function handleLogout() {
    setError(null)
    if (ownTrips.length > 0) {
      setError('Bitte zuerst aktive Fahrten abschliessen oder zurückgeben.')
      return
    }
    try {
      if (gps.status !== 'off') await gps.stop()
      await deactivateTaxi(taxi.id)
      setTaxi(null)
      setPending([])
      setLoginNotice(null)
    } catch (err) {
      setError(err.message)
    }
  }

  const taxiPlace = useMemo(() => {
    if (!taxi) return null
    if (gpsActive) return { latitude: gps.fix.latitude, longitude: gps.fix.longitude, zone: taxi.position }
    return resolveLocation(taxi.position, taxi.position_detail, standPositions)
  }, [taxi, gpsActive, gps.fix, standPositions])

  if (!taxi || !taxi.vehicle_number) {
    return (
      <LoginForm
        profile={profile}
        legacyTaxi={taxi}
        onLogin={(nextTaxi) => { setLoginNotice(null); setError(null); setTaxi(nextTaxi) }}
        standPositions={standPositions}
        gpsKey={gpsKey}
        setupKey={setupKey}
        notice={taxi ? 'Bitte ergänze die Fahrzeugnummer für deine aktive Anmeldung.' : loginNotice}
      />
    )
  }

  const occupied = ownTrips.reduce((sum, trip) => sum + Number(trip.passengers), 0)
  const freeSeats = taxi.capacity - occupied
  const usage = Math.min(100, Math.round((occupied / taxi.capacity) * 100))
  const placeOf = (zone, standId) => resolveLocation(zone, standId, standPositions)
  const targetOf = (trip) => (trip.status === 'in_progress'
    ? placeOf(trip.dropoff_zone, trip.dropoff_detail)
    : placeOf(trip.pickup_zone, trip.pickup_detail))
  const tripMetrics = (trip) => {
    const pickup = placeOf(trip.pickup_zone, trip.pickup_detail)
    return {
      minutes: driveMinutes(taxiPlace, pickup),
      distance: gpsActive && pickup
        ? distanceMeters(gps.fix.latitude, gps.fix.longitude, pickup.latitude, pickup.longitude)
        : null,
    }
  }
  const learnedSamples = standPositions.find((stand) => stand.stand_id === taxi.position_detail)?.sample_count

  const mapOrders = [
    ...pending.map((trip, index) => ({
      id: trip.id,
      ...placeOf(trip.pickup_zone, trip.pickup_detail),
      label: String(index + 1),
      isNew: newIds.has(String(trip.id)),
    })),
    ...ownTrips.map((trip) => ({
      id: `own-${trip.id}`,
      ...targetOf(trip),
      own: true,
      label: trip.status === 'in_progress' ? 'Z' : 'A',
      caption: trip.status === 'in_progress'
        ? `Ziel ${placeName(trip.dropoff_zone, trip.dropoff_detail)}`
        : `Abholung ${placeName(trip.pickup_zone, trip.pickup_detail)}`,
    })),
  ]
  const focusPoints = [taxiPlace, ...(ownTrips.length ? ownTrips.map(targetOf) : mapOrders)].filter(Boolean)
  const focusKey = ownTrips.length
    ? `own-${ownTrips.map((trip) => `${trip.id}${trip.status}`).join('-')}`
    : `idle-${pending.map((trip) => trip.id).join('-')}`

  const gpsText = {
    off: 'GPS aus – es gilt der eingetragene Standplatz.',
    searching: 'GPS wird gesucht … bis dahin gilt der Standplatz.',
    active: `GPS aktiv · ±${Math.round(gps.fix?.accuracy ?? 0)} m${gps.manualHold ? ' · Stand von Hand bestätigt' : ' · Standort automatisch'}`,
    'out-of-range': 'GPS wird ignoriert – es gilt der eingetragene Standplatz.',
    unavailable: 'Kein GPS-Signal – es gilt der eingetragene Standplatz.',
  }[gps.status]

  return (
    <div className="map-layout">
      <div className="map-layout-map">
        <AirportMap
          className="h-full w-full"
          taxis={taxiPlace ? [{
            id: taxi.id,
            ...taxiPlace,
            own: true,
            approximate: !gpsActive,
            accuracy: gpsActive ? gps.fix.accuracy : 0,
            label: taxi.vehicle_number,
            routeTo: ownTrips.length ? targetOf(ownTrips[0]) : null,
          }] : []}
          orders={mapOrders}
          focusPoints={focusPoints}
          focusKey={focusKey}
        />
      </div>

      <div className="map-layout-panel">
        <div className="sheet-handle" />

        {/* Taxi-Übersicht */}
        <section className="card space-y-4 p-5">
          {Number(taxi.deactivated_taxis) > 0 && (
            <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
              Bisherige Taxi-Anmeldung beendet. {taxi.transferred_trips} laufende Aufträge wurden auf dieses Fahrzeug übertragen.
            </p>
          )}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="eyebrow">Fahrzeug {taxi.vehicle_number}</p>
              <h2 className="truncate text-xl font-extrabold tracking-tight">{taxi.driver_first_name} {taxi.driver_last_name}</h2>
              <p className="text-sm text-slate-500">Pers.-Nr. {taxi.driver_employee_number}</p>
              {taxi.radio_id && <p className="text-sm text-slate-500">Funk {taxi.radio_id}</p>}
            </div>
            <div className="text-right">
              <div className="text-3xl font-extrabold tabular-nums leading-none">
                {occupied}<span className="text-lg font-semibold text-slate-400">/{taxi.capacity}</span>
              </div>
              <div className={`mt-1 text-sm font-bold ${freeSeats > 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                {freeSeats > 0 ? `${freeSeats} frei` : freeSeats === 0 ? 'Voll' : `${-freeSeats} überbucht`}
              </div>
            </div>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="Belegung" aria-valuenow={occupied} aria-valuemin={0} aria-valuemax={taxi.capacity}>
            <div className={`h-full rounded-full transition-all duration-500 ${usage >= 100 ? 'bg-red-500' : usage >= 75 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${usage}%` }} />
          </div>

          <div className="flex items-center gap-3 rounded-2xl bg-slate-100 px-4 py-3">
            <MapPin size={20} className="shrink-0 text-slate-500" />
            <div className="min-w-0 flex-1">
              <div className="font-bold leading-tight">
                {taxi.position_detail || `Zone ${taxi.position}`}
                <span className="ml-1.5 font-medium text-slate-500">{ZONE_LABELS[taxi.position]}</span>
              </div>
              <div className="text-xs text-slate-500">{gpsText}</div>
            </div>
            <button type="button" className="btn-ghost -mr-2 shrink-0" onClick={() => { setPositionOpen((open) => !open); setDraftZone('') }}>
              {positionOpen ? 'Schliessen' : gpsActive ? 'Korrigieren' : 'Ändern'}
            </button>
          </div>

          {gps.status === 'out-of-range' && (
            <div role="alert" className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
              <strong className="block">Du bist ausser Reichweite.</strong>
              GPS wird nicht verwendet. Es gilt dein Standplatz {placeName(taxi.position, taxi.position_detail)}.
            </div>
          )}

          {positionOpen && (
            <div className="animate-rise rounded-2xl border border-slate-200 p-3">
              <LocationPicker
                zone={draftZone}
                standId={draftZone === taxi.position ? taxi.position_detail : ''}
                onZoneChange={setDraftZone}
                onStandChange={(standId) => handleSetPosition(draftZone, standId)}
                standPositions={standPositions}
              />
            </div>
          )}

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              className={`btn min-h-[48px] px-2 text-sm ${gps.status === 'off' ? 'bg-slate-100 text-slate-900 hover:bg-slate-200' : 'bg-emerald-600 text-white hover:bg-emerald-700'}`}
              aria-pressed={gps.status !== 'off'}
              title={gps.status === 'off' ? 'GPS-Ortung einschalten' : 'GPS-Ortung ausschalten'}
              onClick={gps.status === 'off' ? gps.start : gps.stop}
            >
              <LocateFixed size={16} /> {gps.status === 'off' ? 'GPS aus' : 'GPS an'}
            </button>
            <button
              type="button"
              className={`btn min-h-[48px] px-2 text-sm ${soundEnabled ? 'bg-slate-950 text-white hover:bg-slate-800' : 'bg-slate-100 text-slate-900 hover:bg-slate-200'}`}
              aria-pressed={soundEnabled}
              title={soundEnabled ? 'Tonsignal für neue Aufträge ausschalten' : 'Tonsignal für neue Aufträge einschalten'}
              onClick={toggleSound}
            >
              {soundEnabled ? <BellRing size={16} /> : <BellOff size={16} />} {soundEnabled ? 'Ton an' : 'Ton aus'}
            </button>
            <button type="button" className="btn-danger min-h-[48px] px-2 text-sm" onClick={handleLogout}>
              <LogOut size={16} /> Abmelden
            </button>
          </div>

          {gpsActive && gps.manualHold && taxi.position_detail && (
            <details className="rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-600">
              <summary className="cursor-pointer font-semibold text-slate-900">Standposition {taxi.position_detail} verbessern</summary>
              <p className="mt-2">
                Stehst du genau auf {taxi.position_detail}? Dann bestätige die Position per GPS. Der Mittelwert aus
                mindestens drei Taxis ersetzt die Kartenkoordinate.
                {learnedSamples ? ` Bisher ${learnedSamples} Taxi-Messung${Number(learnedSamples) === 1 ? '' : 'en'}.` : ''}
              </p>
              <button type="button" className="btn-secondary mt-3 w-full" disabled={gps.fix.accuracy > 25} onClick={handleLearnStand}>
                {gps.fix.accuracy > 25 ? 'GPS zu ungenau (max. ±25 m)' : `Position für ${taxi.position_detail} bestätigen`}
              </button>
            </details>
          )}
        </section>

        <ErrorMessage message={error || soundError} />

        {ownTrips.length > 0 && (
          <section className="space-y-3" aria-label="Meine Fahrten">
            <h3 className="eyebrow px-1">Meine Fahrten</h3>
            {ownTrips.map((trip) => (
              <TripCard
                key={trip.id}
                trip={trip}
                number={trip.status === 'in_progress' ? 'Z' : 'A'}
                own
                busy={busyTripId === trip.id}
                freeSeats={freeSeats}
                gpsActive={gpsActive}
                {...tripMetrics(trip)}
                onArrive={handleArrive}
                onStart={(item) => runTripAction(item, () => startTrip(item.id, taxi.id))}
                onComplete={handleComplete}
                onRelease={(item) => runTripAction(item, () => releaseTrip(item.id, taxi.id))}
              />
            ))}
          </section>
        )}

        <section className="space-y-3" aria-label="Offene Aufträge">
          <div className="flex items-center justify-between px-1">
            <h3 className="eyebrow">Offene Aufträge ({pending.length})</h3>
            <span className="text-xs font-medium text-slate-400">{gpsActive ? 'nach GPS-Nähe sortiert' : 'nach Standplatz sortiert'}</span>
          </div>
          {pending.length === 0 && (
            <div className="card p-8 text-center text-sm text-slate-400">
              Keine offenen Aufträge. Neue Aufträge erscheinen hier automatisch.
            </div>
          )}
          {pending.map((trip, index) => (
            <TripCard
              key={trip.id}
              trip={trip}
              number={index + 1}
              isNew={newIds.has(String(trip.id))}
              busy={busyTripId === trip.id}
              freeSeats={freeSeats}
              gpsActive={gpsActive}
              {...tripMetrics(trip)}
              onAccept={(item) => runTripAction(item, () => acceptTrip(item.id, taxi.id))}
            />
          ))}
        </section>
      </div>
    </div>
  )
}
