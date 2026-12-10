import { useCallback, useEffect, useMemo, useState } from 'react'
import { Car, Check, LocateFixed, Minus, Plus, Send, Users, X } from 'lucide-react'
import AirportMap from '../components/map/AirportMap'
import LocationPicker from '../components/shared/LocationPicker'
import StatusBadge from '../components/shared/StatusBadge'
import ErrorMessage from '../components/shared/ErrorMessage'
import { cancelTrip, createTrip, getStandPositions, getTrip } from '../utils/api'
import { usePolling } from '../hooks/usePolling'
import { useClock } from '../hooks/useClock'
import { ZONE_LABELS, formatTime, isWithinAirportGeofence, placeName } from '../utils/constants'
import { MAP_STANDS, driveMinutes, nearestStand, resolveLocation } from '../utils/geo'
import { estimatedTaxiPosition, estimatedTaxiRoute } from '../utils/estimatedTaxi'
import { useSession } from '../context/SessionContext'
import { getUserSessionKey, removeSessionValue, SESSION_KEYS } from '../utils/session'

const FORM_INITIAL = {
  pickup_zone: '',
  pickup_detail: '',
  dropoff_zone: '',
  dropoff_detail: '',
}

const STEPS = ['pickup', 'dropoff', 'confirm']
const TIMELINE = [
  ['pending', 'Angefragt'],
  ['accepted', 'Unterwegs zu dir'],
  ['arrived', 'Am Abholort'],
  ['in_progress', 'Fahrt läuft'],
  ['completed', 'Am Ziel'],
]

function readPassengers(key) {
  const stored = Number(localStorage.getItem(key) ?? sessionStorage.getItem(key))
  return Number.isInteger(stored) && stored >= 1 && stored <= 16 ? stored : null
}

function StatusTimeline({ status }) {
  const current = TIMELINE.findIndex(([key]) => key === status)
  return (
    <ol className="flex items-start" aria-label="Fahrtverlauf">
      {TIMELINE.map(([key, label], index) => {
        const done = index < current
        const active = index === current
        return (
          <li key={key} className="relative flex flex-1 flex-col items-center text-center" aria-current={active ? 'step' : undefined}>
            {index > 0 && (
              <span className={`absolute right-1/2 top-[9px] h-0.5 w-full ${index <= current ? 'bg-slate-950' : 'bg-slate-200'}`} />
            )}
            <span
              className={[
                'relative z-[1] grid h-5 w-5 place-items-center rounded-full border-2 transition-colors',
                done ? 'border-slate-950 bg-slate-950 text-white' : '',
                active ? 'border-slate-950 bg-white ring-4 ring-slate-950/10' : '',
                !done && !active ? 'border-slate-200 bg-white' : '',
              ].join(' ')}
            >
              {done && <Check size={12} strokeWidth={3} />}
              {active && <span className="h-2 w-2 rounded-full bg-slate-950" />}
            </span>
            <span className={`mt-1.5 px-0.5 text-[10px] font-semibold leading-tight ${active ? 'text-slate-950' : 'text-slate-400'}`}>
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

function RouteSummary({ pickupZone, pickupDetail, dropoffZone, dropoffDetail, onEditPickup, onEditDropoff }) {
  const rows = [
    ['Abholung', pickupZone, pickupDetail, onEditPickup, 'rounded-full'],
    ['Ziel', dropoffZone, dropoffDetail, onEditDropoff, 'rounded-[3px]'],
  ]
  return (
    <div className="relative rounded-2xl bg-slate-100 px-4 py-1">
      <span className="absolute bottom-9 left-[21px] top-9 w-0.5 bg-slate-300" />
      {rows.map(([label, zone, detail, onEdit, shape]) => (
        <div key={label} className="relative flex items-center gap-3 py-2.5">
          <span className={`h-3 w-3 shrink-0 bg-slate-950 ring-4 ring-slate-100 ${shape}`} />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold text-slate-500">{label}</div>
            <div className="truncate font-bold text-slate-950">
              {detail || `Zone ${zone}`}
              <span className="ml-1.5 font-medium text-slate-500">{ZONE_LABELS[zone]}</span>
            </div>
          </div>
          {onEdit && (
            <button type="button" className="btn-ghost -mr-2" onClick={onEdit}>Ändern</button>
          )}
        </div>
      ))}
    </div>
  )
}

export default function EmployeePage() {
  const { profile } = useSession()
  const passengerCountKey = getUserSessionKey(SESSION_KEYS.passengers, profile.personalNumber)
  const tripIdKey = getUserSessionKey(SESSION_KEYS.employeeTripId, profile.personalNumber)
  const [form, setForm] = useState(FORM_INITIAL)
  const [passengers, setPassengers] = useState(() => readPassengers(passengerCountKey) ?? 1)
  const [rememberPassengers, setRememberPassengers] = useState(true)
  const [step, setStep] = useState('pickup')
  const [submitting, setSubmitting] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [error, setError] = useState(null)
  const [trip, setTrip] = useState(null)
  const [restoring, setRestoring] = useState(() => !!sessionStorage.getItem(tripIdKey))
  const [standPositions, setStandPositions] = useState([])
  const [userPosition, setUserPosition] = useState(null)
  const [locating, setLocating] = useState(false)
  const [locationNote, setLocationNote] = useState(null)

  useEffect(() => {
    let active = true
    getStandPositions()
      .then((positions) => { if (active) setStandPositions(positions) })
      .catch(() => { /* Vorschläge aus dem Katalog genügen */ })
    return () => { active = false }
  }, [])

  // Aktive Bestellung nach einem Reload wiederherstellen
  useEffect(() => {
    const tripId = sessionStorage.getItem(tripIdKey)
    if (!tripId) return undefined

    let active = true
    getTrip(tripId)
      .then((savedTrip) => { if (active) setTrip(savedTrip) })
      .catch((err) => {
        if (!active) return
        if (err.status === 404) removeSessionValue(tripIdKey)
        setError(err.status === 404 ? 'Die gespeicherte Bestellung existiert nicht mehr.' : err.message)
      })
      .finally(() => { if (active) setRestoring(false) })

    return () => { active = false }
  }, [tripIdKey])

  const refresh = useCallback(async () => {
    if (!trip?.id) return
    try {
      setTrip(await getTrip(trip.id))
    } catch (err) {
      if (err.status === 404) {
        removeSessionValue(tripIdKey)
        setTrip(null)
        setError('Die Bestellung existiert nicht mehr.')
      }
    }
  }, [trip?.id, tripIdKey])

  const tripIsOpen = !!trip && !['completed', 'cancelled'].includes(trip.status)
  usePolling(refresh, 5000, tripIsOpen)
  const now = useClock(tripIsOpen)
  const [tripUpdatedAt, setTripUpdatedAt] = useState(Date.now)
  useEffect(() => setTripUpdatedAt(Date.now()), [trip])
  const hasTaxiGps = trip?.taxi_latitude != null && trip?.taxi_longitude != null
  const estimatedRoute = useMemo(
    () => trip && !hasTaxiGps && Number(trip.taxi_seconds_since_seen) <= 120
      ? estimatedTaxiRoute(trip, Number(trip.taxi_active_trips))
      : null,
    [trip, hasTaxiGps],
  )

  function storePassengers(count, remember) {
    sessionStorage.removeItem(passengerCountKey)
    if (remember) localStorage.setItem(passengerCountKey, String(count))
    else localStorage.removeItem(passengerCountKey)
  }

  function stepPassengers(delta) {
    setPassengers((current) => Math.min(16, Math.max(1, current + delta)))
  }

  function chooseZone(kind, zone) {
    setError(null)
    setForm((current) => ({ ...current, [`${kind}_zone`]: zone, [`${kind}_detail`]: '' }))
  }

  function chooseStand(kind, standId) {
    const next = { ...form, [`${kind}_detail`]: standId }
    if (
      next.dropoff_zone && next.pickup_zone === next.dropoff_zone &&
      next.pickup_detail === next.dropoff_detail
    ) {
      setError('Abhol- und Zielort dürfen nicht identisch sein.')
      return
    }
    setError(null)
    setForm(next)
    setStep(kind === 'pickup' && !next.dropoff_zone ? 'dropoff' : 'confirm')
  }

  function handleLocate() {
    if (!navigator.geolocation) {
      setLocationNote('Dieser Browser stellt keine Standortbestimmung bereit.')
      return
    }
    setLocating(true)
    setLocationNote(null)
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false)
        if (!isWithinAirportGeofence(coords.latitude, coords.longitude)) {
          setUserPosition(null)
          setLocationNote('Du bist ausser Reichweite. Bitte den Abholort manuell wählen.')
          return
        }
        setUserPosition({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy })
        const nearest = nearestStand(coords.latitude, coords.longitude, standPositions)
        if (!nearest) return
        const closeEnough = nearest.distance <= 80
        setForm((current) => ({
          ...current,
          pickup_zone: nearest.zone,
          pickup_detail: closeEnough ? nearest.standId : '',
        }))
        setLocationNote(closeEnough
          ? `Nächster Stand: ${nearest.standId} (${Math.round(nearest.distance)} m). Bitte prüfen.`
          : `Du bist im Bereich ${ZONE_LABELS[nearest.zone]}. Bitte die Standnummer wählen.`)
      },
      (geoError) => {
        setLocating(false)
        setLocationNote(geoError.code === 1
          ? 'Standortfreigabe wurde nicht erteilt.'
          : 'Der Standort ist aktuell nicht verfügbar. Bitte manuell wählen.')
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 12000 },
    )
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError(null)
    setSubmitting(true)
    try {
      const created = await createTrip({
        requester_employee_number: profile.personalNumber,
        requester_first_name: profile.firstName,
        requester_last_name: profile.lastName,
        pickup_zone: form.pickup_zone,
        pickup_detail: form.pickup_detail || undefined,
        dropoff_zone: form.dropoff_zone,
        dropoff_detail: form.dropoff_detail || undefined,
        passengers,
      })
      storePassengers(passengers, rememberPassengers)
      sessionStorage.setItem(tripIdKey, String(created.id))
      setTrip(created)
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCancel() {
    setCancelling(true)
    setError(null)
    try {
      setTrip(await cancelTrip(trip.id))
    } catch (err) {
      setError(err.message)
    } finally {
      setCancelling(false)
      setConfirmCancel(false)
    }
  }

  function handleNewRequest() {
    removeSessionValue(tripIdKey)
    setTrip(null)
    setForm(FORM_INITIAL)
    setStep('pickup')
    setError(null)
    setLocationNote(null)
    setConfirmCancel(false)
  }

  const formPickup = useMemo(
    () => (form.pickup_zone ? resolveLocation(form.pickup_zone, form.pickup_detail, standPositions) : null),
    [form.pickup_zone, form.pickup_detail, standPositions],
  )
  const formDropoff = useMemo(
    () => (form.dropoff_zone ? resolveLocation(form.dropoff_zone, form.dropoff_detail, standPositions) : null),
    [form.dropoff_zone, form.dropoff_detail, standPositions],
  )

  if (restoring) {
    return <div className="card p-8 text-center text-slate-500">Bestellung wird wiederhergestellt …</div>
  }

  /* ---------- Fahrt verfolgen ---------- */
  if (trip) {
    const pickup = resolveLocation(trip.pickup_zone, trip.pickup_detail, standPositions)
    const dropoff = resolveLocation(trip.dropoff_zone, trip.dropoff_detail, standPositions)
    const hasGps = hasTaxiGps
    const age = Math.max(0, (now - tripUpdatedAt) / 1000)
    const seconds = trip.status === 'accepted' ? trip.accepted_seconds : trip.started_seconds
    const estimated = estimatedRoute && seconds != null && Number(trip.taxi_seconds_since_seen) + age <= 120
      ? estimatedTaxiPosition(estimatedRoute, Number(seconds) + age)
      : null
    let taxiPlace = null
    if (hasGps) {
      taxiPlace = { latitude: Number(trip.taxi_latitude), longitude: Number(trip.taxi_longitude), zone: trip.taxi_position }
    } else if (estimated) {
      taxiPlace = estimated
    } else if (trip.taxi_position && ['accepted', 'in_progress'].includes(trip.status)) {
      taxiPlace = resolveLocation(trip.taxi_position, trip.taxi_position_detail, standPositions)
    } else if (trip.status === 'arrived') {
      taxiPlace = pickup
    }
    const etaMinutes = estimated
      ? Math.max(1, Math.ceil((estimatedRoute.distance - Math.min((Number(seconds) + age) * 30 / 3.6, estimatedRoute.distance * 0.95)) / (30 * 1000 / 60)))
      : trip.status === 'accepted'
        ? driveMinutes(taxiPlace, pickup)
        : trip.status === 'in_progress' && hasGps ? driveMinutes(taxiPlace, dropoff) : null
    const driverName = [trip.driver_first_name, trip.driver_last_name].filter(Boolean).join(' ')

    const headline = {
      pending: 'Wir suchen dein Taxi …',
      accepted: etaMinutes == null
        ? 'Dein Taxi ist unterwegs'
        : etaMinutes === 0 ? 'Dein Taxi ist gleich da' : `Taxi kommt in ca. ${etaMinutes} Min.`,
      arrived: 'Dein Taxi wartet am Abholort',
      in_progress: etaMinutes == null
        ? 'Gute Fahrt!'
        : etaMinutes === 0 ? 'Gleich am Ziel' : `Noch ca. ${etaMinutes} Min. bis zum Ziel`,
      completed: 'Angekommen. Danke fürs Mitfahren!',
      cancelled: 'Bestellung storniert',
    }[trip.status]
    const subline = {
      pending: 'Alle angemeldeten Taxis sehen deinen Auftrag.',
      accepted: hasGps ? 'Live-Standort per GPS.' : estimated
        ? 'Geschätzte Position auf der Strasse (30 km/h), kein GPS.'
        : 'Position gemäss letztem Standplatz des Taxis.',
      arrived: 'Bitte einsteigen.',
      in_progress: estimated
        ? 'Geschätzte Position auf der Strasse (30 km/h), kein GPS.'
        : hasGps ? `Ziel: ${placeName(trip.dropoff_zone, trip.dropoff_detail)}`
          : 'Keine Strassenschätzung verfügbar. Position gemäss letztem Standplatz.',
      completed: `Abgeschlossen um ${formatTime(trip.completed_at)}`,
      cancelled: 'Du kannst jederzeit eine neue Fahrt anfordern.',
    }[trip.status]

    return (
      <div className="map-layout">
        <div className="map-layout-map">
          <AirportMap
            className="h-full w-full"
            pickup={pickup && { ...pickup, label: `Abholung ${placeName(trip.pickup_zone, trip.pickup_detail)}` }}
            dropoff={dropoff && { ...dropoff, label: `Ziel ${placeName(trip.dropoff_zone, trip.dropoff_detail)}` }}
            taxis={tripIsOpen && taxiPlace ? [{
              id: trip.taxi_id,
              ...taxiPlace,
              label: `${trip.taxi_vehicle_number || 'Taxi'}${estimated ? ' · geschätzt' : ''}`,
              approximate: !hasGps,
              route: estimated ? estimatedRoute : null,
            }] : []}
            focusPoints={[pickup, dropoff, tripIsOpen ? taxiPlace : null].filter(Boolean)}
            focusKey={`trip-${trip.id}-${trip.status}`}
          />
        </div>

        <div className="map-layout-panel">
          <div className="sheet-handle" />
          <section className="card animate-rise space-y-5 p-5" aria-live="polite">
            <div>
              <div className="flex items-start justify-between gap-3">
                <h2 className="text-xl font-extrabold leading-tight tracking-tight">{headline}</h2>
                <StatusBadge status={trip.status} />
              </div>
              <p className="mt-1 text-sm text-slate-500">{subline}</p>
              {trip.status === 'pending' && (
                <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className="animate-searching h-full w-2/5 rounded-full bg-slate-950" />
                </div>
              )}
            </div>

            {trip.status !== 'cancelled' && <StatusTimeline status={trip.status} />}

            {trip.taxi_id && trip.status !== 'cancelled' && (
              <div className="flex items-center gap-3 rounded-2xl bg-slate-950 px-4 py-3 text-white">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-500">
                  <Car size={22} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-lg font-extrabold leading-tight">Fahrzeug {trip.taxi_vehicle_number || 'nicht angegeben'}</div>
                  <div className="truncate text-sm text-slate-300">
                    {driverName || 'Fahrer:in'}
                    {trip.taxi_capacity ? ` · ${trip.taxi_capacity} Plätze` : ''}
                    {trip.taxi_radio_id ? ` · Funk ${trip.taxi_radio_id}` : ''}
                  </div>
                </div>
              </div>
            )}

            <RouteSummary
              pickupZone={trip.pickup_zone}
              pickupDetail={trip.pickup_detail}
              dropoffZone={trip.dropoff_zone}
              dropoffDetail={trip.dropoff_detail}
            />

            <dl className="grid grid-cols-3 gap-2 text-center">
              {[
                ['Personen', trip.passengers],
                ['Bestellt', formatTime(trip.requested_at)],
                ['Auftrag', `#${trip.id}`],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl bg-slate-100 px-2 py-2.5">
                  <dt className="text-[11px] font-semibold text-slate-500">{label}</dt>
                  <dd className="font-bold tabular-nums text-slate-950">{value}</dd>
                </div>
              ))}
            </dl>

            <ErrorMessage message={error} />

            {['pending', 'accepted', 'arrived'].includes(trip.status) && (
              confirmCancel ? (
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" className="btn-secondary" onClick={() => setConfirmCancel(false)}>Behalten</button>
                  <button type="button" className="btn-danger" disabled={cancelling} onClick={handleCancel}>
                    {cancelling ? 'Wird storniert …' : 'Ja, stornieren'}
                  </button>
                </div>
              ) : (
                <button type="button" className="btn-secondary w-full" onClick={() => setConfirmCancel(true)}>
                  <X size={18} /> Bestellung stornieren
                </button>
              )
            )}
            {!tripIsOpen && (
              <button type="button" className="btn-primary w-full" onClick={handleNewRequest}>Neue Fahrt anfordern</button>
            )}
          </section>
        </div>
      </div>
    )
  }

  /* ---------- Fahrt bestellen ---------- */
  const kind = step === 'dropoff' ? 'dropoff' : 'pickup'
  const activeZone = step === 'confirm' ? null : form[`${kind}_zone`]
  const stepIndex = STEPS.indexOf(step)
  const zoneStands = activeZone ? MAP_STANDS.filter((stand) => stand.zone === activeZone) : null

  return (
    <div className="map-layout">
      <div className="map-layout-map">
        <AirportMap
          className="h-full w-full"
          pickup={formPickup && (step !== 'pickup' || formPickup.exact)
            ? { ...formPickup, label: `Abholung ${placeName(form.pickup_zone, form.pickup_detail)}` }
            : null}
          dropoff={formDropoff && (step !== 'dropoff' || formDropoff.exact)
            ? { ...formDropoff, label: `Ziel ${placeName(form.dropoff_zone, form.dropoff_detail)}` }
            : null}
          user={userPosition}
          pickZone={activeZone || null}
          onSelectZone={step === 'confirm' ? undefined : (zone) => chooseZone(kind, zone)}
          onSelectStand={step === 'confirm' ? undefined : (standId) => chooseStand(kind, standId)}
          focusPoints={step === 'confirm' ? [formPickup, formDropoff].filter(Boolean) : zoneStands}
          focusKey={`${step}-${activeZone || 'all'}`}
        />
      </div>

      <div className="map-layout-panel">
        <div className="sheet-handle" />
        <form onSubmit={handleSubmit} className="card space-y-5 p-5">
          <div>
            <div className="flex items-center gap-1.5" aria-hidden="true">
              {STEPS.map((name, index) => (
                <span key={name} className={`h-1.5 flex-1 rounded-full transition-colors ${index <= stepIndex ? 'bg-slate-950' : 'bg-slate-200'}`} />
              ))}
            </div>
            <p className="eyebrow mt-4">Schritt {stepIndex + 1} von 3</p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight">
              {step === 'pickup' && 'Wo holen wir dich ab?'}
              {step === 'dropoff' && 'Wohin geht die Fahrt?'}
              {step === 'confirm' && 'Alles richtig?'}
            </h2>
            {step !== 'confirm' && (
              <p className="mt-1 text-sm text-slate-500">
                {activeZone ? 'Standnummer antippen – hier oder auf der Karte.' : 'Zuerst den Bereich wählen.'}
              </p>
            )}
          </div>

          {step === 'dropoff' && (
            <button type="button" className="flex w-full items-center gap-3 rounded-2xl bg-slate-100 px-4 py-2.5 text-left" onClick={() => setStep('pickup')}>
              <span className="h-3 w-3 shrink-0 rounded-full bg-slate-950" />
              <span className="min-w-0 flex-1 truncate text-sm">
                <span className="text-slate-500">Abholung </span>
                <span className="font-bold">{placeName(form.pickup_zone, form.pickup_detail)}</span>
              </span>
              <span className="text-sm font-semibold text-slate-600">Ändern</span>
            </button>
          )}

          {step !== 'confirm' && (
            <div key={`${kind}-${activeZone || 'zones'}`} className="animate-rise">
              <LocationPicker
                zone={form[`${kind}_zone`]}
                standId={form[`${kind}_detail`]}
                onZoneChange={(zone) => chooseZone(kind, zone)}
                onStandChange={(standId) => chooseStand(kind, standId)}
                standPositions={standPositions}
              />
            </div>
          )}

          {step === 'pickup' && !form.pickup_zone && (
            <button type="button" className="btn-secondary w-full" disabled={locating} onClick={handleLocate}>
              <LocateFixed size={18} />
              {locating ? 'Standort wird bestimmt …' : 'Meinen Standort verwenden'}
            </button>
          )}
          {step === 'pickup' && locationNote && (
            <p role="status" className="rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">{locationNote}</p>
          )}

          {step === 'confirm' && (
            <div className="animate-rise space-y-5">
              <RouteSummary
                pickupZone={form.pickup_zone}
                pickupDetail={form.pickup_detail}
                dropoffZone={form.dropoff_zone}
                dropoffDetail={form.dropoff_detail}
                onEditPickup={() => setStep('pickup')}
                onEditDropoff={() => setStep('dropoff')}
              />

              <div>
                <span className="label flex items-center gap-1.5"><Users size={15} /> Personen (inkl. dir)</span>
                <div className="flex items-center gap-3">
                  <button type="button" aria-label="Weniger Personen" className="btn-secondary h-14 w-14 px-0" disabled={passengers <= 1} onClick={() => stepPassengers(-1)}>
                    <Minus size={20} />
                  </button>
                  <output className="flex-1 text-center text-4xl font-extrabold tabular-nums" aria-live="polite">{passengers}</output>
                  <button type="button" aria-label="Mehr Personen" className="btn-secondary h-14 w-14 px-0" disabled={passengers >= 16} onClick={() => stepPassengers(1)}>
                    <Plus size={20} />
                  </button>
                </div>
                <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-2xl bg-slate-100 px-4 py-3 text-sm font-medium text-slate-700">
                  <input
                    type="checkbox"
                    className="h-5 w-5 rounded accent-slate-950"
                    checked={rememberPassengers}
                    onChange={(event) => setRememberPassengers(event.target.checked)}
                  />
                  Anzahl für weitere Fahrten merken
                </label>
              </div>
            </div>
          )}

          <ErrorMessage message={error} />

          {step === 'confirm' && (
            <button type="submit" disabled={submitting} className="btn-primary w-full text-lg">
              <Send size={18} />
              {submitting ? 'Wird gesendet …' : 'Taxi bestellen'}
            </button>
          )}
        </form>
      </div>
    </div>
  )
}
