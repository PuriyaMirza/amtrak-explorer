// Checks the past delays (PRD §7.1 B10) against the database. Run it after loading a new
// FRA quarter or timetable, or after changing the query in delays.js. Read-only.
//
//   node scripts/check-delays.js     (DATABASE_URL from .env.local, like `npm run eval`)
//
//   1. adds up every figure a second time, from the raw rows, and compares it with what
//      delays.js gives the app. Anything but 0 differences is a bug (exit code 1).
//   2. lists rows of the FRA's file that can't be right and aren't in BAD_ROWS yet:
//      look at them, then add them there.
//   3. warns when usual-times.js is older than the four quarters in use.
import { neon } from '@neondatabase/serverless'
import { trainDelays, BAD_ROWS, COUPLED_WITH, MIN_QUARTERS, MIN_PASSENGERS } from '../delays.js'
import { USUAL_TIMES, USUAL_PERIOD } from '../usual-times.js'

try {
  process.loadEnvFile(new URL('../.env.local', import.meta.url))
} catch { /* no .env.local: DATABASE_URL has to be set already */ }
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is missing. Run: vercel env pull .env.local')
  process.exit(2)
}
const sql = neon(process.env.DATABASE_URL)

const table = await sql`select train_number, station_code, quarter_start::text as quarter, passengers,
  late_passengers, avg_minutes_late::float8 as avg, late_after_minutes from fra_station_performance`
const quarters = [...new Set(table.map((r) => r.quarter))].sort().slice(-4)
const rows = table.filter((r) => r.late_after_minutes === 15 && quarters.includes(r.quarter))
const rowsOf = new Map()
for (const r of rows) {
  const key = `${r.train_number}|${r.station_code}`
  rowsOf.set(key, [...(rowsOf.get(key) ?? []), r])
}
console.log(`${table.length} rows, using ${rows.length} from the quarters starting ${quarters.join(', ')}`)

// 1. Every train at every station, at its usual time
const clock = (minutes) => {
  const h = Math.floor(minutes / 60) % 24
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
const arrivals = Object.entries(USUAL_TIMES).flatMap(([train, stations]) =>
  Object.entries(stations).map(([station, minutes]) => ({ train, station, arrive: clock(minutes) })))
const { delays, note } = await trainDelays(sql, arrivals)
let shown = 0
let wrong = 0
arrivals.forEach(({ train, station }, i) => {
  let expected = null
  for (const number of [train, ...(COUPLED_WITH[train] ?? [])]) {
    const good = (rowsOf.get(`${number}|${station}`) ?? []).filter((r) => !BAD_ROWS.has(`${number}|${station}|${r.quarter}`))
    const sum = (value) => good.reduce((total, r) => total + value(r), 0)
    if (expected || good.length < MIN_QUARTERS || sum((r) => r.passengers) < MIN_PASSENGERS) continue
    expected = [sum((r) => r.passengers), sum((r) => r.late_passengers), sum((r) => r.late_passengers * (r.avg ?? 0))]
  }
  const got = delays[i] && [delays[i].passengers, delays[i].latePassengers, delays[i].lateMinutes]
  if (got) shown += 1
  if (String(got) !== String(expected)) {
    wrong += 1
    if (wrong <= 5) console.log(`  DIFFERENT: train ${train} at ${station}: the app has ${got}, the rows add up to ${expected}`)
  }
})
console.log(`1. ${arrivals.length} arrivals: ${shown} with a figure, ${arrivals.length - shown} without enough data, ${wrong} differences`)
console.log(`   ${note}`)

// 2. An average of 2+ hours for 10+ people, 4 times the stops just before and after. A
// stop says something when anyone was late there, or when 100+ got off and nobody was.
const tells = (r) => r && (r.late_passengers > 0 || r.passengers >= 100)
let odd = 0
for (const r of rows) {
  if (r.late_passengers < 10 || r.avg < 120) continue
  const route = Object.entries(USUAL_TIMES[r.train_number] ?? {}).sort((a, b) => a[1] - b[1]).map(([station]) => station)
  const at = route.indexOf(r.station_code)
  if (at < 0) continue
  const sameQuarter = (station) => (rowsOf.get(`${r.train_number}|${station}`) ?? []).find((x) => x.quarter === r.quarter)
  const nearest = [route.slice(0, at).reverse(), route.slice(at + 1)].map((stops) => stops.map(sameQuarter).find(tells)).filter(Boolean)
  if (nearest.length === 0 || r.avg < 4 * Math.max(...nearest.map((x) => x.avg ?? 0))) continue
  const key = `${r.train_number}|${r.station_code}|${r.quarter}`
  if (BAD_ROWS.has(key)) continue
  odd += 1
  console.log(`  LOOK AT '${key}': ${r.late_passengers} of ${r.passengers} late by ${r.avg} min on average; next to it ` +
    nearest.map((x) => `${x.station_code} ${x.avg ?? 0}`).join(', '))
}
console.log(`2. ${odd} new rows that can't be right (${BAD_ROWS.size} known, left out)`)

// 3. The usual times have to come from inside the quarters
const stale = USUAL_PERIOD.to < quarters[0]
console.log(`3. usual-times.js: ${USUAL_PERIOD.from} to ${USUAL_PERIOD.to}${stale ? ', BEFORE these quarters: run scripts/build-usual-times.js' : ', inside these quarters'}`)
process.exitCode = wrong > 0 ? 1 : 0
