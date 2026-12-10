import { createContext, useCallback, useContext, useState } from 'react'
import { getSessionJson, removeSessionValue, SESSION_KEYS, setSessionJson } from '../utils/session'

const ROLES = ['Taxi Driver', 'Passenger', 'Dispo']

function readProfile() {
  const profile = getSessionJson(SESSION_KEYS.profile)
  if (!profile) return null
  if (
    typeof profile.personalNumber === 'string' &&
    typeof profile.firstName === 'string' &&
    typeof profile.lastName === 'string' &&
    ROLES.includes(profile.role)
  ) return profile
  removeSessionValue(SESSION_KEYS.profile)
  return null
}

const SessionContext = createContext(null)

export function SessionProvider({ children }) {
  const [profile, setProfileState] = useState(readProfile)

  const setProfile = useCallback((nextProfile) => {
    if (nextProfile) {
      setSessionJson(SESSION_KEYS.profile, nextProfile)
    } else {
      removeSessionValue(SESSION_KEYS.profile)
    }
    setProfileState(nextProfile)
  }, [])

  return (
    <SessionContext.Provider value={{ profile, setProfile }}>
      {children}
    </SessionContext.Provider>
  )
}

export function useSession() {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession muss innerhalb von SessionProvider verwendet werden.')
  return session
}
