// Usage logging. Fire-and-forget: if a log fails, the user never knows
// and nothing else is affected.
import { TEST_KEY, testFlag } from './traffic.js'

function getOrCreate(storage, key) {
  let value = storage.getItem(key)
  if (!value) {
    value = crypto.randomUUID()
    storage.setItem(key, value)
  }
  return value
}

// device_id lives in localStorage, so it survives closing the tab — it
// identifies this browser. session_id lives in sessionStorage, which clears
// when the tab closes — it identifies one visit.
export const deviceId = getOrCreate(localStorage, 'amtrak_device_id')
export const sessionId = getOrCreate(sessionStorage, 'amtrak_session_id')

// Test mode (traffic.js): ?test switches it on for this browser, ?test=0 off. Storage can throw
// (private mode), so a failure just means it isn't remembered.
export const testTraffic = (() => {
  let stored = null
  try { stored = localStorage.getItem(TEST_KEY) } catch {}
  const on = testFlag(location.search, stored)
  try { on ? localStorage.setItem(TEST_KEY, '1') : localStorage.removeItem(TEST_KEY) } catch {}
  return on
})()

export async function logEvent(eventType, fields = {}) {
  try {
    await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event_type: eventType,
        device_id: deviceId,
        session_id: sessionId,
        ...fields,
        ...(testTraffic ? { test: true } : {}),
      }),
    })
  } catch (err) {
    console.warn('logEvent failed silently:', err)
  }
}
