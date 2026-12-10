import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ArrowDown, UserRound } from 'lucide-react'
import { useSession } from '../../context/SessionContext'
import { ROLE_PATHS } from '../../utils/constants'

export default function Layout() {
  const { profile, setProfile } = useSession()
  const navigate = useNavigate()
  const location = useLocation()
  const showRoleSelect = profile && location.pathname !== '/'

  function handleRoleChange(event) {
    const role = event.target.value
    setProfile({ ...profile, role })
    navigate(ROLE_PATHS[role])
  }

  return (
    <div className="min-h-screen text-slate-950">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2.5">
          <button
            type="button"
            className="flex items-center gap-3 text-left"
            onClick={() => navigate('/')}
            aria-label="Profil und Rolle bearbeiten"
          >
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-slate-950 text-sm font-black text-white">
              P
            </span>
            <span>
              <span className="block text-sm font-bold tracking-wide">PETRA</span>
              <span className="block text-xs text-slate-500">Vorfeld Taxi · ZRH</span>
            </span>
          </button>
          {showRoleSelect ? (
            <label className="relative flex items-center gap-2">
              <span className="sr-only">Ich bin</span>
              <select
                value={profile.role}
                onChange={handleRoleChange}
                className="min-h-11 appearance-none rounded-xl border border-slate-200 bg-slate-50 py-2 pl-3 pr-9 text-sm font-semibold focus:border-slate-500 focus:outline-none focus:ring-2 focus:ring-slate-200"
              >
                {Object.keys(ROLE_PATHS).map((role) => (
                  <option key={role} value={role}>{role}</option>
                ))}
              </select>
              <ArrowDown size={14} className="pointer-events-none absolute right-3 text-slate-500" />
            </label>
          ) : profile ? (
            <div className="hidden items-center gap-2 text-right sm:flex">
              <UserRound size={16} className="text-slate-500" />
              <span className="text-sm font-semibold">{profile.firstName} {profile.lastName}</span>
            </div>
          ) : (
            <span className="text-xs font-medium text-slate-500">Schnell & unkompliziert</span>
          )}
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 py-4 sm:py-6">
        <Outlet />
      </main>
    </div>
  )
}
