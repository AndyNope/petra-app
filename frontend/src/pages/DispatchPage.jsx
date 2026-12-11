import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { BellOff, BellRing, Car, Clock, EyeOff, History, Map as MapIcon, RefreshCw, Users, X } from 'lucide-react'
import AirportMap from '../components/map/AirportMap'
import StatusBadge from '../components/shared/StatusBadge'
import ErrorMessage from '../components/shared/ErrorMessage'
import { cancelTrip, getDispatch } from '../utils/api'
import { usePolling } from '../hooks/usePolling'
import { useOrderAlert } from '../hooks/useOrderAlert'
import { useClock } from '../hooks/useClock'
import { ZONE_LABELS, formatTime, placeName } from '../utils/constants'
import { resolveLocation } from '../utils/geo'
import { estimatedTaxiPosition, estimatedTaxiRoute } from '../utils/estimatedTaxi'
import { dispatchTaxiTone, dispatchTripTone } from '../utils/dispatchTripTone'

const STALE_AFTER_SECONDS = 120
const TAXI_STATUS_LABELS = {
  free: 'frei',
  assigned: 'Abholung',
  onboard: 'Passagiere im Taxi',
  waiting: 'Wartezeit >5 Min.',
}

function StatCard({ label, value, tone = 'text-slate-950' }) {
  return (
    <div className="card px-3 py-3 text-center">
      <div className={`text-2xl font-extrabold tabular-nums ${tone}`}>{value}</div>
      <div className="mt-0.5 text-[11px] font-semibold text-slate-500">{label}</div>
    </div>
  )
}

function fullName(first, last) {
  return [first, last].filter(Boolean).join(' ')
}

function TaxiCard({ taxi }) {
  const free = taxi.capacity - taxi.occupied
  const usage = Math.min(100, Math.round((taxi.occupied / taxi.capacity) * 100))
  const stale = Number(taxi.seconds_since_seen) > STALE_AFTER_SECONDS
  const hasGps = taxi.latitude != null && Number(taxi.gps_fresh) === 1

  return (
    <article className={`card space-y-3 p-4 ${stale ? 'opacity-60' : ''}`}>
      <div className="flex items-start gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-white ${taxi.occupied > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`}>
          <Car size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate font-extrabold leading-tight">{fullName(taxi.driver_first_name, taxi.driver_last_name) || 'Unbekannt'}</div>
          <div className="text-xs text-slate-500">Fahrzeug {taxi.vehicle_number || 'nicht angegeben'} · Pers.-Nr. {taxi.driver_employee_number || '—'}</div>
          {taxi.radio_id && <div className="text-xs text-slate-500">Funk {taxi.radio_id}</div>}
        </div>
        <div className="text-right">
          <div className="text-lg font-extrabold tabular-nums leading-none">
            {taxi.occupied}<span className="text-sm font-semibold text-slate-400">/{taxi.capacity}</span>
          </div>
          <div className={`text-xs font-bold ${free > 0 ? 'text-emerald-600' : 'text-red-600'}`}>
            {free > 0 ? `${free} frei` : 'voll'}
          </div>
        </div>
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full transition-all duration-500 ${usage >= 100 ? 'bg-red-500' : usage >= 75 ? 'bg-amber-400' : 'bg-emerald-500'}`} style={{ width: `${usage}%` }} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
        <span className="font-semibold">
          {taxi.position_detail || `Zone ${taxi.position}`}
          <span className="ml-1.5 font-medium text-slate-500">{ZONE_LABELS[taxi.position] ?? ''}</span>
        </span>
        <span className="text-xs text-slate-500">
          {stale
            ? `keine Verbindung seit ${Math.round(Number(taxi.seconds_since_seen) / 60)} Min.`
            : hasGps ? `GPS ±${Math.round(Number(taxi.gps_accuracy))} m` : 'Standplatz (ohne GPS)'}
        </span>
      </div>
    </article>
  )
}

function DispatchModal({ title, children, onClose }) {
  const dialogRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    if (!dialogRef.current.open) dialogRef.current.showModal()
  }, [])

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          dialogRef.current.close()
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) dialogRef.current.close()
      }}
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-3xl bg-white p-0 shadow-2xl backdrop:bg-slate-950/50"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 id={titleId} className="text-lg font-extrabold">{title}</h2>
          <button type="button" className="btn-ghost min-h-[44px] px-3" aria-label={`${title} schliessen`} onClick={() => dialogRef.current.close()}>
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto divide-y divide-slate-100">
          {children}
        </div>
      </div>
    </dialog>
  )
}

function TripHistoryModal({ trips, onClose }) {
  return (
    <DispatchModal title="Letzte Fahrten" onClose={onClose}>
          {trips.length === 0 && <div className="p-6 text-center text-sm text-slate-400">Noch keine abgeschlossenen Fahrten</div>}
          {trips.map((trip) => {
            const driver = fullName(trip.driver_first_name, trip.driver_last_name)
            return (
              <div key={trip.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-bold">
                    {placeName(trip.pickup_zone, trip.pickup_detail)}
                    <span className="mx-1.5 text-slate-300">→</span>
                    {placeName(trip.dropoff_zone, trip.dropoff_detail)}
                    <span className="ml-1.5 font-medium text-slate-500">{trip.passengers} Pers.</span>
                  </div>
                  <div className="truncate text-xs text-slate-500">
                    {fullName(trip.requester_first_name, trip.requester_last_name) || 'Unbekannt'}
                    {trip.taxi_vehicle_number && ` · Fahrzeug ${trip.taxi_vehicle_number} (${driver || 'Fahrer unbekannt'})`}{trip.taxi_radio_id && ` · Funk ${trip.taxi_radio_id}`}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <StatusBadge status={trip.status} />
                  <span className="text-xs tabular-nums text-slate-400">{formatTime(trip.completed_at || trip.requested_at)}</span>
                </div>
              </div>
            )
          })}
    </DispatchModal>
  )
}

function Requester({ trip }) {
  return (
    <span>
      {fullName(trip.requester_first_name, trip.requester_last_name) || 'Unbekannt'} ({trip.passengers} Pers.)
      {trip.requester_employee_number && <span className="block text-xs text-slate-500">Pers.-Nr. {trip.requester_employee_number}</span>}
    </span>
  )
}

function TaxiDetailsModal({ taxi, trips, onClose }) {
  const onboard = trips.filter((trip) => trip.status === 'in_progress')
  const pickups = trips.filter((trip) => ['accepted', 'arrived'].includes(trip.status))
  return (
    <DispatchModal title={`Fahrzeug ${taxi.vehicle_number || 'nicht angegeben'}`} onClose={onClose}>
      <div className="space-y-4 p-5">
        <p className="text-sm">Fahrer: {fullName(taxi.driver_first_name, taxi.driver_last_name) || 'Unbekannt'}
          {taxi.driver_employee_number && ` · Pers.-Nr. ${taxi.driver_employee_number}`}
        </p>
        <section className="space-y-2">
          <h3 className="font-bold">Im Taxi ({onboard.reduce((sum, trip) => sum + Number(trip.passengers), 0)} Pers.)</h3>
          {onboard.length === 0 ? <p className="text-sm text-slate-500">Noch keine Passagiere eingestiegen.</p> : (
            <ul className="space-y-3">{onboard.map((trip) => <li key={trip.id} className="text-sm"><Requester trip={trip} /></li>)}</ul>
          )}
        </section>
        {pickups.length > 0 && <section className="space-y-2">
          <h3 className="font-bold">Noch abzuholen</h3>
          <ul className="space-y-3">{pickups.map((trip) => <li key={trip.id} className="text-sm">
            <Requester trip={trip} />
            <span className="block text-xs text-slate-500">{placeName(trip.pickup_zone, trip.pickup_detail)}</span>
          </li>)}</ul>
        </section>}
        <p className="text-xs text-slate-500">Die Namen beziehen sich auf die bestellende Person der jeweiligen Gruppe.</p>
      </div>
    </DispatchModal>
  )
}

function OrderDetailsModal({ trip, onClose }) {
  return (
    <DispatchModal title={`Auftrag #${trip.id}`} onClose={onClose}>
      <div className="space-y-4 p-5">
        <StatusBadge status={trip.status} overflow={trip.overflow_warning} />
        <p className="font-bold">{placeName(trip.pickup_zone, trip.pickup_detail)} → {placeName(trip.dropoff_zone, trip.dropoff_detail)}</p>
        <p className="text-sm"><Requester trip={trip} /></p>
        {trip.taxi_id && <p className="text-sm">Fahrzeug {trip.taxi_vehicle_number || 'nicht angegeben'}</p>}
      </div>
    </DispatchModal>
  )
}

export default function DispatchPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [mapVisible, setMapVisible] = useState(true)
  const [mapOnly, setMapOnly] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [selected, setSelected] = useState(null)
  const [showOrderNames, setShowOrderNames] = useState(false)
  const { soundEnabled, soundError, toggleSound, newIds, track } = useOrderAlert()
  const now = useClock(!!data)

  useEffect(() => {
    if (!mapOnly) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !selected && !historyOpen) setMapOnly(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [mapOnly, selected, historyOpen])

  const load = useCallback(async () => {
    try {
      const result = await getDispatch()
      track(result.open_trips.filter((trip) => trip.status === 'pending').map((trip) => trip.id))
      setData(result)
      setUpdatedAt(new Date())
      setError(null)
    } catch (err) {
      setError(err.message)
    }
  }, [track])

  usePolling(load, 5000, true)

  async function handleCancel(tripId) {
    try {
      await cancelTrip(tripId)
      setConfirmCancelId(null)
      await load()
    } catch (err) {
      setError(err.message)
    }
  }

  const stats = data?.stats ?? {}
  const taxis = data?.taxis ?? []
  const open = data?.open_trips ?? []
  const recent = (data?.recent ?? []).filter((trip) => ['completed', 'cancelled'].includes(trip.status))
  const count = (status) => stats[status]?.total ?? 0
  const pendingTrips = open.filter((trip) => trip.status === 'pending')
  const estimatedRoutes = useMemo(() => {
    const routes = new Map()
    for (const taxi of data?.taxis ?? []) {
      if (taxi.latitude != null && Number(taxi.gps_fresh) === 1) continue
      if (Number(taxi.seconds_since_seen) > STALE_AFTER_SECONDS) continue
      const assigned = (data?.open_trips ?? []).filter((trip) => Number(trip.taxi_id) === Number(taxi.id))
      if (assigned.length !== 1) continue
      const route = estimatedTaxiRoute(assigned[0], assigned.length)
      if (route) routes.set(taxi.id, { route, trip: assigned[0] })
    }
    return routes
  }, [data])

  const place = (zone, standId) => resolveLocation(zone, standId)
  const mapTaxis = taxis.map((taxi) => {
    const hasGps = taxi.latitude != null && Number(taxi.gps_fresh) === 1
    const estimate = estimatedRoutes.get(taxi.id)
    const age = updatedAt ? Math.max(0, (now - updatedAt.getTime()) / 1000) : 0
    const dispatchTone = dispatchTaxiTone(open.filter((trip) => Number(trip.taxi_id) === Number(taxi.id)), age)
    const seconds = estimate?.trip.status === 'accepted' ? estimate.trip.accepted_seconds : estimate?.trip.started_seconds
    const estimated = estimate && seconds != null && Number(taxi.seconds_since_seen) + age <= STALE_AFTER_SECONDS
      ? estimatedTaxiPosition(estimate.route, Number(seconds) + age) : null
    return {
      id: taxi.id,
      ...(hasGps
        ? { latitude: Number(taxi.latitude), longitude: Number(taxi.longitude) }
        : estimated || place(taxi.position, taxi.position_detail)),
      approximate: !hasGps,
      accuracy: hasGps ? Number(taxi.gps_accuracy) : 0,
      busy: taxi.occupied > 0,
      dispatchTone,
      label: `${taxi.vehicle_number || 'Taxi'} · ${TAXI_STATUS_LABELS[dispatchTone]}${estimated ? ' · geschätzt' : ''}`,
      route: estimated ? estimate.route : null,
    }
  })
  const mapOrders = open.map((trip) => ({
    id: trip.id,
    ...place(trip.pickup_zone, trip.pickup_detail),
    personMarker: true,
    showCaption: showOrderNames,
    label: trip.status === 'pending' ? String(pendingTrips.indexOf(trip) + 1) : `#${trip.id}`,
    caption: `${fullName(trip.requester_first_name, trip.requester_last_name) || trip.requester_employee_number || 'Unbekannt'} (${trip.passengers} Pers.)`,
    dispatchTone: dispatchTripTone(trip.status, trip.waiting_seconds == null ? NaN :
      Number(trip.waiting_seconds) + (updatedAt ? Math.max(0, (now - updatedAt.getTime()) / 1000) : 0)),
    isNew: newIds.has(String(trip.id)),
  }))
  const selectedTaxi = selected?.type === 'taxi' && taxis.find((taxi) => Number(taxi.id) === Number(selected.id))
  const selectedTrip = selected?.type === 'order' && open.find((trip) => Number(trip.id) === Number(selected.id))
  const nameFilter = (
    <label className="flex w-fit cursor-pointer items-center gap-2 rounded-xl bg-white/95 px-3 py-2 text-xs font-bold shadow">
      <input type="checkbox" checked={showOrderNames} onChange={(event) => setShowOrderNames(event.target.checked)} />
      Namen auf Karte anzeigen
    </label>
  )
  const statistics = (
    <div className="grid grid-cols-4 gap-2" aria-label="Fahrtenstatistik">
      <StatCard label="Offen" value={count('pending')} tone={count('pending') > 0 ? 'text-amber-600' : 'text-slate-950'} />
      <StatCard label="Unterwegs" value={count('accepted') + count('arrived') + count('in_progress')} />
      <StatCard label="Erledigt" value={count('completed')} tone="text-emerald-600" />
      <StatCard label="Pers. bef." value={stats.completed?.passengers ?? 0} />
    </div>
  )

  const legend = (
    <div aria-label="Kartenlegende" className="flex flex-wrap gap-1.5 text-[11px] font-bold">
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-blue-500" />frei</span>
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-500" />Abholung</span>
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-emerald-500" />Passagiere im Taxi</span>
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-red-500" />Wartezeit &gt;5 Min.</span>
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow"><span className="mr-1 inline-block h-2 w-2 rounded-full bg-amber-300" />Auftrag</span>
      <span className="rounded-full bg-white/95 px-2.5 py-1 shadow">gestrichelt = geschätzt, kein GPS</span>
    </div>
  )

  return (
    <div className={mapOnly ? 'fixed inset-0 z-30 bg-slate-200' : mapVisible ? 'map-layout' : ''}>
      <div id="dispatch-map" className={mapOnly ? 'relative h-full w-full' : mapVisible ? 'map-layout-map' : 'hidden'}>
        <AirportMap className="h-full w-full" taxis={mapTaxis} orders={mapOrders} focusKey="dispatch"
          onSelectTaxi={(id) => setSelected({ type: 'taxi', id })}
          onSelectOrder={(id) => setSelected({ type: 'order', id })}>
          {!mapOnly && legend}
        </AirportMap>
        {mapOnly && (
          <>
            <button type="button" className="btn absolute left-3 top-3 bg-white text-sm shadow" onClick={() => setMapOnly(false)}>
              <X size={18} /> Dispo einblenden
            </button>
            <div className="absolute right-16 top-16 w-[calc(100%-5rem)] max-w-sm sm:top-3">
              {statistics}
            </div>
            <div className="absolute bottom-8 left-3 right-3 space-y-2">
              <ErrorMessage message={error || soundError} />
              {nameFilter}
              {legend}
            </div>
          </>
        )}
      </div>

      <div className={mapOnly ? 'hidden' : mapVisible ? 'map-layout-panel' : 'space-y-4'}>
        {mapVisible && <div className="sheet-handle" />}

        <div className="flex items-center justify-between gap-3 px-1">
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">Disposition</h1>
            <p className="flex items-center gap-1.5 text-xs text-slate-500">
              <RefreshCw size={11} /> {updatedAt ? `Aktualisiert ${formatTime(updatedAt.toISOString())}` : 'Wird geladen …'}
            </p>
          </div>
          <button
            type="button"
            className={`btn min-h-[44px] px-4 text-sm ${soundEnabled ? 'bg-slate-950 text-white hover:bg-slate-800' : 'bg-white text-slate-900 hover:bg-slate-100'}`}
            aria-pressed={soundEnabled}
            onClick={toggleSound}
          >
            {soundEnabled ? <BellRing size={16} /> : <BellOff size={16} />} {soundEnabled ? 'Ton an' : 'Ton aus'}
          </button>
        </div>

        <ErrorMessage message={error || soundError} />

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary text-sm" aria-expanded={mapVisible} aria-controls="dispatch-map" onClick={() => setMapVisible((visible) => !visible)}>
            {mapVisible ? <EyeOff size={16} /> : <MapIcon size={16} />}
            Karte {mapVisible ? 'ausblenden' : 'einblenden'}
          </button>
          <button type="button" className="btn-secondary text-sm" aria-haspopup="dialog" onClick={() => setHistoryOpen(true)}>
            <History size={16} /> Letzte Fahrten
          </button>
          <button type="button" className="btn-secondary col-span-2 text-sm" onClick={() => { setMapVisible(true); setMapOnly(true) }}>
            <MapIcon size={16} /> Nur Karte anzeigen
          </button>
          <div className="col-span-2">{nameFilter}</div>
        </div>

        {!mapOnly && statistics}

        <div className={`grid grid-cols-1 items-start gap-4 ${mapVisible ? '' : 'lg:grid-cols-2'}`}>
        <section className="min-w-0 space-y-3">
          <h2 className="eyebrow px-1">Offene Aufträge ({open.length})</h2>
          {open.length === 0 && <div className="card p-6 text-center text-sm text-slate-400">Keine offenen Aufträge</div>}
          {open.map((trip) => {
            const isNew = newIds.has(String(trip.id))
            const pendingNumber = pendingTrips.indexOf(trip) + 1
            const driver = fullName(trip.driver_first_name, trip.driver_last_name)
            const age = updatedAt ? Math.max(0, (now - updatedAt.getTime()) / 1000) : 0
            const waitingSeconds = trip.waiting_seconds == null ? NaN : Number(trip.waiting_seconds) + age
            const tone = dispatchTripTone(trip.status, waitingSeconds)
            return (
              <article key={trip.id} className={`card space-y-2.5 p-4 ${tone === 'onboard' ? 'border-emerald-200 bg-emerald-50' : tone === 'waiting' ? 'border-red-200 bg-red-50' : ''} ${isNew ? 'animate-new-order ring-2 ring-amber-400' : ''}`}>
                <div className="flex items-start gap-3">
                  <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-extrabold ${pendingNumber ? 'bg-amber-300 text-stone-900' : 'bg-slate-950 text-white'}`}>
                    {pendingNumber || <Car size={15} />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="font-extrabold leading-tight">
                      {placeName(trip.pickup_zone, trip.pickup_detail)}
                      <span className="mx-1.5 text-slate-300">→</span>
                      {placeName(trip.dropoff_zone, trip.dropoff_detail)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {ZONE_LABELS[trip.pickup_zone]} → {ZONE_LABELS[trip.dropoff_zone]} · #{trip.id}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    {isNew && <span className="badge bg-amber-400 text-stone-900">Neu</span>}
                    <StatusBadge status={trip.status} overflow={trip.overflow_warning} />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                  <span className="flex items-center gap-1.5"><Users size={14} /> {trip.passengers}</span>
                  <span className="flex items-center gap-1.5">
                    <Clock size={14} /> {formatTime(trip.requested_at)}
                    {['pending', 'accepted', 'arrived'].includes(trip.status) && waitingSeconds >= 60 && (
                      <span className={tone === 'waiting' ? 'font-bold text-red-700' : ''}>
                        · wartet {Math.floor(waitingSeconds / 60)} Min.
                      </span>
                    )}
                  </span>
                  {trip.taxi_id && (
                    <span className="flex items-center gap-1.5 font-semibold text-slate-950">
                      <Car size={14} /> Fahrzeug {trip.taxi_vehicle_number || 'nicht angegeben'}{driver && ` · ${driver}`}{trip.taxi_radio_id && ` · Funk ${trip.taxi_radio_id}`}
                    </span>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="min-w-0 truncate">
                    Bestellt von {fullName(trip.requester_first_name, trip.requester_last_name) || 'Unbekannt'}
                    {trip.requester_employee_number && ` · Pers.-Nr. ${trip.requester_employee_number}`}
                  </span>
                  {confirmCancelId === trip.id ? (
                    <span className="flex shrink-0 gap-1">
                      <button type="button" className="btn-ghost min-h-[32px] py-1" onClick={() => setConfirmCancelId(null)}>Nein</button>
                      <button type="button" className="btn-ghost min-h-[32px] bg-red-50 py-1 text-red-700 hover:bg-red-100 hover:text-red-800" onClick={() => handleCancel(trip.id)}>
                        Ja, stornieren
                      </button>
                    </span>
                  ) : (
                    <button type="button" className="btn-ghost min-h-[32px] shrink-0 py-1" onClick={() => setConfirmCancelId(trip.id)}>
                      <X size={13} /> Stornieren
                    </button>
                  )}
                </div>
              </article>
            )
          })}
        </section>

        <section className="min-w-0 space-y-3">
          <h2 className="eyebrow px-1">Aktive Taxis ({taxis.length})</h2>
          {taxis.length === 0 && <div className="card p-6 text-center text-sm text-slate-400">Keine aktiven Taxis angemeldet</div>}
          {taxis.map((taxi) => <TaxiCard key={taxi.id} taxi={taxi} />)}
        </section>
        </div>
      </div>
      {historyOpen && <TripHistoryModal trips={recent} onClose={() => setHistoryOpen(false)} />}
      {selectedTaxi && <TaxiDetailsModal taxi={selectedTaxi}
        trips={open.filter((trip) => Number(trip.taxi_id) === Number(selectedTaxi.id))}
        onClose={() => setSelected(null)} />}
      {selectedTrip && <OrderDetailsModal trip={selectedTrip} onClose={() => setSelected(null)} />}
      {selected && !selectedTaxi && !selectedTrip && <DispatchModal title="Nicht mehr aktiv" onClose={() => setSelected(null)}>
        <p className="p-5 text-sm text-slate-500">Das Fahrzeug oder der Auftrag ist nicht mehr in der aktuellen Übersicht.</p>
      </DispatchModal>}
    </div>
  )
}
