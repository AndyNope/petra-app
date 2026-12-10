import { STATUS_LABELS, STATUS_BADGE } from '../../utils/constants'

export default function StatusBadge({ status, overflow }) {
  const cls   = STATUS_BADGE[status] ?? 'badge bg-slate-100 text-slate-600'
  const label = STATUS_LABELS[status] ?? status

  return (
    <span className="inline-flex flex-wrap items-center justify-end gap-1">
      <span className={cls}>{label}</span>
      {Number(overflow) === 1 && <span className="badge-warning">Überbucht</span>}
    </span>
  )
}
