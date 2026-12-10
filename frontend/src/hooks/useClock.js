import { useEffect, useState } from 'react'

export function useClock(enabled) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [enabled])
  return now
}
