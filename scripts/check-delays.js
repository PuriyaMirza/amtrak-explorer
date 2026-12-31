// Checks the past delays (PRD §7.1 B10) against the database. Run it after loading a new
// FRA quarter or timetable, or after changing delays.js or usual-times.js. Read-only.
//
//   node scripts/check-delays.js     (DATABASE_URL from .env.local, like `npm run eval`)
//
//   1. adds up every figure a second time, from the raw rows, and compares it with what
//      delays.js gives the app. Anything but 0 differences is a bug.
//   2. lists rows of the FRA's file that can't be right and aren't in BAD_ROWS yet:
//      look at them, then add them there.
//   3. lists the trains of the coming week that have a record but show no figure, because
//      they don't arrive at their usual time. Some really have moved. A whole route, or
//      one train in ten, means usual-times.js is wrong about them.
//   4. says when usual-times.js comes from outside the four quarters in use: a train that
//      has moved since would get the figures of its old departure.
//
// Exit code 1 when 1, 3 or 4 is wrong, 2 without a database.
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

const clock = (minutes) => {
  const h = Math.floor(minutes / 60) % 24
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

// A train's record at a station, added up here and not by delays.js:
// [passengers, late passengers, their minutes], or null without enough data
function record(train, station) {
  for (const number of [train, ...(COUPLED_WITH[train] ?? [])]) {
    const good = (rowsOf.get(`${number}|${station}`) ?? []).filter((r) => !BAD_ROWS.has(`${number}|${station}|${r.quarter}`))
    const sum = (value) => good.reduce((total, r) => total + value(r), 0)
    if (good.length >= MIN_QUARTERS && sum((r) => r.passengers) >= MIN_PASSENGERS) {
      return [sum((r) => r.passengers), sum((r) => r.late_passengers), sum((r) => r.late_passengers * (r.avg ?? 0))]
    }
  }
  return null
}

// 1. Every train at every station, at its usual time
const arrivals = Object.entries(USUAL_TIMES).flatMap(([train, stations]) =>
  Object.entries(stations).map(([station, minutes]) => ({ train, station, arrive: clock(minutes) })))
const { delays, note } = await trainDelays(sql, arrivals)
let wrong = 0
arrivals.forEach(({ train, station }, i) => {
  const got = delays[i] && [delays[i].passengers, delays[i].latePassengers, delays[i].lateMinutes]
  const expected = record(train, station)
  if (String(got) === String(expected)) return
  wrong += 1
  if (wrong <= 5) console.log(`  DIFFERENT: train ${train} at ${station}: the app has ${got}, the rows add up to ${expected}`)
})
const shown = delays.filter(Boolean).length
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

// 3. The coming week's timetable, every train at every station
const [first, last] = [0, 6].map((days) => Number(new Date(Date.now() + days * 86400000).toISOString().slice(0, 10).replaceAll('-', '')))
const running = await sql`
  select distinct t.trip_short_name::text as train, r.route_long_name as route, s.stop_id as station,
    split_part(s.arrival_time, ':', 1)::int * 60 + split_part(s.arrival_time, ':', 2)::int as minutes
  from trips t
  join routes r on r.route_id = t.route_id
  join calendar c on c.service_id = t.service_id
  join stop_times s on s.trip_id = t.trip_id
  where r.route_type = 2 and c.start_date::int <= ${last} and c.end_date::int >= ${first}`
const { delays: thisWeek } = await trainDelays(sql, running.map(({ train, station, minutes }) => ({ train, station, arrive: clock(minutes) })))
const have = new Set()
const hidden = new Map()
running.forEach(({ train, route, station, minutes }, i) => {
  const [passengers] = record(train, station) ?? []
  if (!passengers) return
  have.add(train)
  if (thisWeek[i]) return
  const h = hidden.get(train) ?? { route, stations: new Map() }
  h.stations.set(station, passengers)
  const usual = USUAL_TIMES[train]?.[station]
  h.example = `${station} at ${clock(minutes)}, ${usual === undefined ? 'no usual time known' : `usually ${clock(usual)}`}`
  hidden.set(train, h)
})
const size = ([, h]) => [...h.stations.values()].reduce((a, b) => a + b, 0)
const tooMany = hidden.size > have.size / 10
console.log(have.size === 0
  ? '3. NO TRAINS with a record in the coming week: has the timetable ended?'
  : `3. ${hidden.size} of the coming week's ${have.size} trains with a record show no figure at some or all stations` +
    (tooMany ? ': TOO MANY, usual-times.js is wrong or too old' : ''))
for (const [train, h] of [...hidden].sort((a, b) => size(b) - size(a)).slice(0, 30)) {
  console.log(`   ${train.padStart(4)} ${h.route}: ${h.stations.size} stations, ${size([train, h])} passengers. ${h.example}`)
}

// 4. The usual times have to come from inside the quarters
const [year, month] = quarters.at(-1).split('-').map(Number)
const end = new Date(Date.UTC(year, month + 2, 0)).toISOString().slice(0, 10) // the newest quarter's last day
const inside = quarters[0] <= USUAL_PERIOD.from && USUAL_PERIOD.to <= end
console.log(`4. usual-times.js: ${USUAL_PERIOD.from} to ${USUAL_PERIOD.to}, ` +
  (inside ? 'inside these quarters' : `NOT inside ${quarters[0]} to ${end}: run scripts/build-usual-times.js`))

process.exitCode = wrong > 0 || have.size === 0 || tooMany || !inside ? 1 : 0
