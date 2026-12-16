import { neon } from '@neondatabase/serverless'
import { insertEvent, deploymentEnv } from '../event-store.js'

// Event types a BROWSER may submit. 'ask' is deliberately absent: ask rows are
// written server-side only (api/ask.js), so a browser can't forge them.
// 'home_station': the person picked a new station (target_id = stop_id).
// 'finder': a Weekend finder search ran (target_id = from stop_id; metadata has
// out, back, nights, matched, total).
export const VALID_TYPES = ['search', 'click', 'home_station', 'finder']

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Use POST' })
  }

  const body = req.body ?? {}

  if (!VALID_TYPES.includes(body.event_type)) {
    return res.status(400).json({ error: 'Unknown event_type' })
  }
  if (!body.device_id || !body.session_id) {
    return res.status(400).json({ error: 'Missing device_id or session_id' })
  }

  try {
    const sql = neon(process.env.DATABASE_URL)

    // insertEvent owns the column whitelist (see event-store.js), so passing
    // the whole body is safe: keys it doesn't list are ignored. Tags: env from the
    // server; test only if the browser says it's in test mode (?test).
    await insertEvent(sql, body, { env: deploymentEnv(process.env), test: body.test === true })

    return res.status(204).end()
  } catch (err) {
    console.error('log failed:', err)
    return res.status(500).json({ error: err.message })
  }
}
