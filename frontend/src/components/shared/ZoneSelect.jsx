import { ZONES, ZONE_LABELS } from '../../utils/constants'

/**
 * Touch-freundliche Zonenauswahl als Button-Grid.
 * Kein Dropdown-Scroll — jeder Platz ist direkt tippbar.
 */
export default function ZoneSelect({ id, value, onChange, label }) {
  return (
    <div>
      {label && <span id={`${id}-label`} className="label">{label}</span>}
      <div role="group" aria-labelledby={label ? `${id}-label` : undefined} className="grid grid-cols-4 gap-2">
        {ZONES.map((zone) => {
          const selected = value === zone
          return (
            <button
              key={zone}
              type="button"
              onClick={() => onChange(zone)}
              aria-pressed={selected}
              className={`tile ${selected ? 'tile-active' : ''}`}
            >
              <span className="text-xl leading-none">{zone}</span>
              <span className={`mt-1 text-[10px] font-semibold leading-tight ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                {ZONE_LABELS[zone]}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
