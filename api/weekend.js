import { neon } from '@neondatabase/serverless'
import { REGION_KEYS } from '../regions.js'
import { planWeekendAll } from '../weekend.js'
import { resolveHomeStation } from '../ask-core.js'

// GET /api/weekend?out=2026-12-18&back=2026-12-20[&from=NYP]
//                 [&skipAcela=1][&noOvernight=1][&departAfter=18:00][&backBefore=22:00]
//                 [&minHours=6][&maxOneWay=4][&to=PHL]
//   → planWeekendAll (weekend.js): every destination with a round trip from
//     the home station, best pair each, "N of M destinations match".
//
// Thin on purpose, like api/destination.js: validate, build the client, call
// the shared function. No query logic here (CLAUDE.md, "The architecture
// rule"). No AI in this path.
//
// Every parameter is checked against a strict shape before use, and only the
// names below are read (anything else in the query string is ignored).
// `from` goes through resolveHomeStation (an id-shaped, real stops.stop_id,
// else New York Penn), the same guard the ask box uses.
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d$/
const FLAG = /^[01]$/
const STOP_ID = /^[A-Za-z0-9]{1,10}$/ // same shape check as resolveHomeStation

export function parseFinderQuery(query = {}) {
  const errors = []
  const one = (name) => (typeof query[name] === 'string' ? query[name] : undefined)
  const out = one('out')
  const back = one('back')
  if (!out || !ISO_DATE.test(out)) errors.push('"out" must be YYYY-MM-DD')
  if (!back || !ISO_DATE.test(back)) errors.push('"back" must be YYYY-MM-DD')

  const filters = {}
  for (const name of ['skipAcela', 'noOvernight']) {
    const v = one(name)
    if (v === undefined) continue
    if (!FLAG.test(v)) errors.push(`"${name}" must be 0 or 1`)
    else filters[name] = v === '1'
  }
  for (const name of ['departAfter', 'backBefore']) {
    const v = one(name)
    if (v === undefined) continue
    if (!CLOCK.test(v)) errors.push(`"${name}" must be HH:MM (24-hour)`)
    else filters[name] = v
  }
  const minHours = one('minHours')
  if (minHours !== undefined) {
    const h = Number(minHours)
    if (!/^\d{1,2}$/.test(minHours) || h > 24) errors.push('"minHours" must be a whole number from 0 to 24')
    else filters.minHoursAtDestination = h
  }
  const maxOneWay = one('maxOneWay')
  if (maxOneWay !== undefined) {
    const h = Number(maxOneWay)
    if (!/^\d{1,2}$/.test(maxOneWay) || h < 1 || h > 10) errors.push('"maxOneWay" must be a whole number of hours from 1 to 10')
    else filters.maxOneWayMinutes = h * 60
  }
  // `region` (B8): comma-separated REGION_FILTERS keys, e.g. "ne,nec".
  const region = one('region')
  if (region !== undefined) {
    const keys = region.split(',')
    if (!/^[a-z]{2,5}(,[a-z]{2,5}){0,7}$/.test(region) || keys.some((k) => !REGION_KEYS.includes(k))) {
      errors.push('"region" must be region keys like "ne,nec"')
    } else filters.regions = keys
  }
  // `to` (B1 "More times"): one destination with all its pairs. Shape-checked
  // here; planWeekendAll only compares it with our own stop ids.
  const to = one('to')
  if (to !== undefined && !STOP_ID.test(to)) errors.push('"to" must be a station id')
  return { out, back, from: one('from'), to: to ?? null, filters, errors }
}

export function createHandler({ makeSql }) {
  return async function handler(req, res) {
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Use GET' })
    }
    const q = parseFinderQuery(req.query)
    if (q.errors.length > 0) {
      return res.status(400).json({ error: q.errors.join('; ') })
    }

    try {
      const sql = makeSql()
      const home = await resolveHomeStation(sql, q.from)
      const data = await planWeekendAll(sql, { from: home.stop_id, outDate: q.out, returnDate: q.back, filters: q.filters, to: q.to })
      // Results only change when the schedule data does: let Vercel's edge
      // cache each distinct URL for an hour. Not an answer that misses its
      // regions or delays because a lookup failed: the next request tries again.
      if (!data.incomplete) res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400')
      return res.status(200).json(data)
    } catch (err) {
      // planWeekendAll's own messages are about the request (dates too far
      // apart, ...): a 400. Anything else (database down) is a 500.
      const isInput = /must be|before the outbound|at most/.test(err.message)
      if (!isInput) console.error('weekend failed:', err)
      return res.status(isInput ? 400 : 500).json({ error: err.message })
    }
  }
}

export default createHandler({ makeSql: () => neon(process.env.DATABASE_URL) })
