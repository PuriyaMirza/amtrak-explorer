// One-off: when did each train usually arrive at each station during the past-delay
// period? Writes usual-times.js, which delays.js uses to spot trains that have moved
// to another time since (PRD §7.1 B10). Dev only, not run by the app.
//
//   node scripts/build-usual-times.js <folder> <from> <to>
//   node scripts/build-usual-times.js gtfs/ 2026-05-31 2026-06-19
//
// <folder> is an unzipped Amtrak GTFS file that covers <from> to <to>: some weeks
// inside the FRA quarters in our table, with no timetable change in between. (Our own
// Neon timetable starts 2026-09-06, after those quarters. The copy used was Amtrak's
// file of 3 June 2026, from the public Mobility Database.)
//
// Run it again when the four quarters have moved past June 2026 (OTHER_WEEKS below is about
// that June: go through it first), then run scripts/check-delays.js: it lists the trains
// that lose their figure. A timetable change halfway through the quarters is a judgement
// call: pick weeks from the longer side.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Trains that were on temporary times in those weeks: other weeks of the same file have
// their usual ones. Backed by older timetables only as far as a web search quoted them.
//   58, 59     only to Carbondale until June 3, then two hours early until June 18-19. A sheet
//              of November 2025 (railpassengers.org) has the times of late June.
//   354, 355   an hour early until July 30. A timetable of June 2025 has 354's time since.
const OTHER_WEEKS = {
  58: ['2026-06-20', '2026-06-30'], 59: ['2026-06-20', '2026-06-30'],
  354: ['2026-08-03', '2026-08-30'], 355: ['2026-08-03', '2026-08-30'],
}

function stop(message) {
  console.error(message)
  process.exit(2)
}
const [folder, from, to] = process.argv.slice(2)
if (!folder || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
  stop('Usage: node scripts/build-usual-times.js <gtfs folder> <from YYYY-MM-DD> <to YYYY-MM-DD>')
}

// The files we need have no quoted fields; stop rather than misread one that does.
function read(name) {
  const text = readFileSync(join(folder, name), 'utf8').replace(/^\uFEFF/, '').trim()
  if (text.includes('"')) throw new Error(`${name} has quoted fields, which this script can't read`)
  const [head, ...lines] = text.split(/\r?\n/).map((line) => line.split(','))
  return lines.map((cells) => Object.fromEntries(head.map((key, i) => [key, cells[i]])))
}

// On how many days from `first` to `last` did a service run?
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const calendar = new Map(read('calendar.txt').map((c) => [c.service_id, c]))
function daysRun(serviceId, first, last) {
  const c = calendar.get(serviceId)
  if (!c) return 0 // only in calendar_dates.txt: single days, never the usual time
  let count = 0
  for (const day = new Date(`${first}T00:00:00Z`); day <= new Date(`${last}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1)) {
    const ymd = day.toISOString().slice(0, 10).replaceAll('-', '')
    if (c.start_date <= ymd && ymd <= c.end_date && c[WEEKDAYS[day.getUTCDay()]] === '1') count += 1
  }
  return count
}

const rail = new Set(read('routes.txt').filter((r) => r.route_type === '2').map((r) => r.route_id))
const trips = new Map()
for (const t of read('trips.txt')) {
  const train = Number(t.trip_short_name)
  const days = rail.has(t.route_id) ? daysRun(t.service_id, ...(OTHER_WEEKS[train] ?? [from, to])) : 0
  if (days > 0) trips.set(t.trip_id, { train, days })
}
const found = new Set([...trips.values()].map((t) => t.train))
if (found.size < 100) stop(`Only ${found.size} trains run from ${from} to ${to} in ${folder}: wrong dates?`)
for (const train of Object.keys(OTHER_WEEKS)) if (!found.has(Number(train))) console.warn(`Train ${train}: no times in its own weeks (OTHER_WEEKS), so it's left out`)

// train -> station -> arrival (minutes, past 1440 after midnight as in the feed) -> days
const seen = new Map()
for (const s of read('stop_times.txt')) {
  const trip = trips.get(s.trip_id)
  if (!trip || !s.arrival_time) continue
  const [h, m] = s.arrival_time.split(':').map(Number)
  if (!seen.has(trip.train)) seen.set(trip.train, new Map())
  const stations = seen.get(trip.train)
  if (!stations.has(s.stop_id)) stations.set(s.stop_id, new Map())
  const times = stations.get(s.stop_id)
  times.set(h * 60 + m, (times.get(h * 60 + m) ?? 0) + trip.days)
}

// "Usual" = the time on most days (the earlier one on a tie).
const usual = (times) => [...times].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]
const lines = [...seen].sort((a, b) => a[0] - b[0]).map(([train, stations]) => {
  const stops = [...stations].map(([id, times]) => [id, usual(times)]).sort((a, b) => a[1] - b[1])
  for (const [id] of stops) if (!/^[A-Z]{2,5}$/.test(id)) throw new Error(`Unexpected station id: ${id}`)
  return `  ${train}: { ${stops.map(([id, minutes]) => `${id}: ${minutes}`).join(', ')} },`
})

writeFileSync(new URL('../usual-times.js', import.meta.url), `// GENERATED by scripts/build-usual-times.js from Amtrak's public timetable file. Never hand-edit.
// When each train usually arrived at each station from ${from} to ${to}, inside
// the period the past delays cover: { train: { station: minutes after midnight, Eastern } },
// past 1440 after midnight. (Trains ${Object.keys(OTHER_WEEKS).join(', ')}: other weeks, see OTHER_WEEKS in the script.)
// Server only (delays.js); the browser never loads it.
export const USUAL_PERIOD = { from: '${from}', to: '${to}' }
export const USUAL_TIMES = {
${lines.join('\n')}
}
`)
console.log(`usual-times.js: ${lines.length} trains, ${[...seen.values()].reduce((n, s) => n + s.size, 0)} arrivals`)
