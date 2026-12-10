import { useState } from 'react'
import { ChevronLeft } from 'lucide-react'
import { ZONES, ZONE_LABELS, getStandOptions } from '../../utils/constants'

/**
 * Ortsauswahl in zwei Schritten: erst der Zonenbuchstabe, danach blendet die
 * Auswahl auf die vorhandenen Standnummern dieser Zone um.
 */
export default function LocationPicker({
  zone,
  standId,
  onZoneChange,
  onStandChange,
  standPositions = [],
  skipLabel = 'Ohne Nummer',
}) {
  const [customOpen, setCustomOpen] = useState(false)
  const [customValue, setCustomValue] = useState('')

  if (!zone) {
    return (
      <div role="group" aria-label="Zone wählen" className="grid grid-cols-4 gap-2">
        {ZONES.map((letter) => (
          <button key={letter} type="button" className="tile" onClick={() => onZoneChange(letter)}>
            <span className="text-xl leading-none">{letter}</span>
            <span className="mt-1 text-[10px] font-semibold leading-tight text-slate-500">{ZONE_LABELS[letter]}</span>
          </button>
        ))}
      </div>
    )
  }

  const options = getStandOptions(zone, standPositions)

  function submitCustom() {
    const value = customValue.trim().toUpperCase()
    if (value) onStandChange(value)
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        className="btn-ghost -ml-2"
        onClick={() => {
          setCustomOpen(false)
          onZoneChange('')
        }}
      >
        <ChevronLeft size={16} />
        {zone} · {ZONE_LABELS[zone]} ändern
      </button>

      <div role="group" aria-label={`Standnummer in ${ZONE_LABELS[zone]}`} className="grid grid-cols-5 gap-2">
        {options.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={standId === id}
            className={`tile min-h-[50px] ${standId === id ? 'tile-active' : ''}`}
            onClick={() => onStandChange(id)}
          >
            <span className="text-[15px] leading-none">
              <span className="opacity-50">{id.slice(0, 1)}</span>{id.slice(1)}
            </span>
          </button>
        ))}
      </div>

      {customOpen ? (
        <div className="flex gap-2">
          <input
            type="text"
            className="input"
            aria-label="Andere Standnummer"
            placeholder={`z. B. ${zone}99`}
            maxLength={20}
            autoCapitalize="characters"
            value={customValue}
            onChange={(event) => setCustomValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                submitCustom()
              }
            }}
          />
          <button type="button" className="btn-primary shrink-0" disabled={!customValue.trim()} onClick={submitCustom}>
            OK
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary min-h-[46px] text-sm" onClick={() => onStandChange('')}>
            {skipLabel}
          </button>
          <button type="button" className="btn-secondary min-h-[46px] text-sm" onClick={() => setCustomOpen(true)}>
            Andere Nummer
          </button>
        </div>
      )}
    </div>
  )
}
