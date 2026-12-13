import { neon } from '@neondatabase/serverless'
import { tripStops } from '../schedule.js'

// GET /api/trip?trip=123456&from=NYP&to=CHI
//   → tripStops (schedule.js): every stop of one train between two stations,
//   for the trip card's leg timeline (B2). No AI in this path.
//
// Thin on purpose, like api/destination.js: validate, build the client, call
// the shared function. All three inputs are ids the finder handed the page
// (trips.trip_id is an integer in this feed, stop_ids are short codes), so they
// are shape-checked and go into one fixed query as bound parameters.
const TRIP_ID = /^\d{1,12}$/
const STOP_ID = /^[A-Za-z0-9]{1,10}$/

export function createHandler({ makeSql }) {
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Use GET' })
    }
    const { trip, from, to } = req.query ?? {}
    if (typeof trip !== 'string' || !TRIP_ID.test(trip)) {
      return res.status(400).json({ error: 'Pass ?trip= with a trip id (digits)' })
    }
    if (typeof from !== 'string' || !STOP_ID.test(from) || typeof to !== 'string' || !STOP_ID.test(to)) {
      return res.status(400).json({ error: 'Pass ?from= and ?to= with station ids, e.g. NYP' })
    }

    try {
      const data = await tripStops(makeSql(), { tripId: trip, from, to })
      if (!data.ok) return res.status(404).json({ error: 'That train does not run between those stations' })
      // A timetable only changes when the feed is reloaded.
      res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=3600')
      return res.status(200).json(data)
    } catch (err) {
      console.error('trip failed:', err)
      return res.status(500).json({ error: err.message })
    }
  }
}

export default createHandler({ makeSql: () => neon(process.env.DATABASE_URL) })
