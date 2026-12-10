import { useCallback, useEffect, useRef, useState } from 'react'

const SOUND_KEY = 'petra.sound'
const NEW_ORDER_SECONDS = 45

/**
 * Meldet neue Aufträge optisch und akustisch.
 *
 * `track(ids)` wird nach jeder Abfrage mit den aktuell offenen Auftrags-IDs aufgerufen.
 * IDs, die seit der letzten Abfrage dazugekommen sind, gelten 45 Sekunden als neu
 * und lösen – falls aktiviert – ein Tonsignal sowie eine Vibration aus.
 */
export function useOrderAlert() {
  const [soundEnabled, setSoundEnabled] = useState(() => sessionStorage.getItem(SOUND_KEY) === 'on')
  const [soundError, setSoundError] = useState(null)
  const [newIds, setNewIds] = useState(() => new Set())
  const firstSeen = useRef(null)
  const audioContext = useRef(null)
  const soundEnabledRef = useRef(soundEnabled)

  useEffect(() => {
    soundEnabledRef.current = soundEnabled
    sessionStorage.setItem(SOUND_KEY, soundEnabled ? 'on' : 'off')
  }, [soundEnabled])

  const ensureContext = useCallback(() => {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext
    if (!AudioContextClass) throw new Error('Dieser Browser unterstützt keine Tonbenachrichtigungen.')
    audioContext.current ??= new AudioContextClass()
    return audioContext.current
  }, [])

  const playChime = useCallback(async () => {
    try {
      const context = ensureContext()
      await context.resume()
      const now = context.currentTime
      ;[[880, 0], [1174.66, 0.16], [1567.98, 0.32]].forEach(([frequency, offset]) => {
        const oscillator = context.createOscillator()
        const gain = context.createGain()
        oscillator.type = 'sine'
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.0001, now + offset)
        gain.gain.exponentialRampToValueAtTime(0.22, now + offset + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.3)
        oscillator.connect(gain)
        gain.connect(context.destination)
        oscillator.start(now + offset)
        oscillator.stop(now + offset + 0.32)
      })
    } catch (error) {
      setSoundError(`Ton konnte nicht abgespielt werden: ${error.message}`)
      setSoundEnabled(false)
    }
  }, [ensureContext])

  // Nach einem Reload darf der Browser erst nach einer Nutzeraktion Ton abspielen.
  useEffect(() => {
    if (!soundEnabled || audioContext.current) return undefined
    const unlock = () => {
      try {
        void ensureContext().resume()
      } catch {
        setSoundEnabled(false)
      }
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    return () => window.removeEventListener('pointerdown', unlock)
  }, [soundEnabled, ensureContext])

  useEffect(() => () => { void audioContext.current?.close() }, [])

  const toggleSound = useCallback(() => {
    setSoundError(null)
    if (soundEnabledRef.current) {
      setSoundEnabled(false)
      return
    }
    setSoundEnabled(true)
    void playChime()
  }, [playChime])

  const track = useCallback((ids) => {
    const now = Date.now()
    const current = new Set(ids.map(String))
    const known = firstSeen.current
    const next = new Map()
    let arrivals = 0
    current.forEach((id) => {
      if (known?.has(id)) {
        next.set(id, known.get(id))
      } else {
        // Beim ersten Laden gilt nichts als neu.
        next.set(id, known ? now : 0)
        if (known) arrivals++
      }
    })
    firstSeen.current = next
    setNewIds(new Set([...next].filter(([, seen]) => now - seen < NEW_ORDER_SECONDS * 1000).map(([id]) => id)))
    if (arrivals > 0 && soundEnabledRef.current) {
      void playChime()
      navigator.vibrate?.([140, 70, 140])
    }
    return arrivals
  }, [playChime])

  return { soundEnabled, soundError, toggleSound, newIds, track }
}
