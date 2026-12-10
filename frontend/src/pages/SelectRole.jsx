import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, UserRound } from 'lucide-react'
import { useSession } from '../context/SessionContext'
import { ROLE_PATHS } from '../utils/constants'

export default function SelectRole() {
  const { profile, setProfile } = useSession()
  const navigate = useNavigate()
  const [form, setForm] = useState({
    personalNumber: profile?.personalNumber ?? '',
    firstName: profile?.firstName ?? '',
    lastName: profile?.lastName ?? '',
    role: profile?.role ?? 'Passenger',
  })

  function handleSubmit(event) {
    event.preventDefault()
    const nextProfile = {
      personalNumber: form.personalNumber.trim(),
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      role: form.role,
    }
    setProfile(nextProfile)
    navigate(ROLE_PATHS[nextProfile.role])
  }

  return (
    <div className="mx-auto grid min-h-[70vh] max-w-4xl items-center gap-8 lg:grid-cols-[1.05fr_0.95fr]">
      <section className="space-y-5">
        <span className="inline-flex items-center gap-2 rounded-full bg-slate-200 px-3 py-1 text-xs font-bold uppercase tracking-wider text-slate-600">
          <span className="h-2 w-2 rounded-full bg-emerald-500" />
          ZRH · Airside
        </span>
        <h1 className="max-w-xl text-4xl font-black leading-tight tracking-tight sm:text-5xl">
          Wohin darf's gehen?
        </h1>
        <p className="max-w-lg text-base leading-relaxed text-slate-600">
          Einmal kurz identifizieren und die passende PETRA-Ansicht öffnen.
        </p>
        <div className="hidden items-center gap-3 pt-2 text-sm text-slate-500 sm:flex">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-white shadow-sm">
            <UserRound size={17} />
          </span>
          Deine Angaben bleiben nur für diese Browser-Sitzung gespeichert.
        </div>
      </section>

      <form onSubmit={handleSubmit} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xl shadow-slate-200/60 sm:p-8">
        <h2 className="text-lg font-bold">Profil einrichten</h2>
        <p className="mb-6 mt-1 text-sm text-slate-500">Pflichtfelder für die Zuordnung von Fahrten.</p>
        <div className="space-y-4">
          <div>
            <label htmlFor="personal-number" className="label">Personalnummer</label>
            <input
              id="personal-number"
              className="input"
              autoComplete="username"
              maxLength={32}
              required
              value={form.personalNumber}
              onChange={(event) => setForm((current) => ({ ...current, personalNumber: event.target.value }))}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="first-name" className="label">Vorname</label>
              <input
                id="first-name"
                className="input"
                autoComplete="given-name"
                maxLength={60}
                required
                value={form.firstName}
                onChange={(event) => setForm((current) => ({ ...current, firstName: event.target.value }))}
              />
            </div>
            <div>
              <label htmlFor="last-name" className="label">Nachname</label>
              <input
                id="last-name"
                className="input"
                autoComplete="family-name"
                maxLength={60}
                required
                value={form.lastName}
                onChange={(event) => setForm((current) => ({ ...current, lastName: event.target.value }))}
              />
            </div>
          </div>
          <div>
            <label htmlFor="role" className="label">Ich bin</label>
            <select
              id="role"
              className="input appearance-none bg-white"
              value={form.role}
              onChange={(event) => setForm((current) => ({ ...current, role: event.target.value }))}
            >
              {Object.keys(ROLE_PATHS).map((role) => (
                <option key={role} value={role}>{role}</option>
              ))}
            </select>
          </div>
        </div>
        <button type="submit" className="btn-primary mt-6 w-full bg-slate-950 hover:bg-slate-800 focus:ring-slate-700">
          PETRA öffnen <ArrowRight size={17} />
        </button>
      </form>
    </div>
  )
}
