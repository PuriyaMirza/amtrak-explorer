// Past delays (PRD §7.1 B10), the server half: how late each train got its passengers
// in, for the trip cards and Route Search. The words are in delay-text.js.
//
// The numbers are the FRA's (Federal Railroad Administration) quarterly Station
// Performance Metric, loaded by hand into fra_station_performance (sql/004). Per train
// number, station and quarter: how many passengers got off, how many of them were 15+
// minutes late, and by how many minutes on average.
//
//   trainDelays(sql, arrivals)     ONE fixed query, however many trains
//   dayDelays(sql, trains, to)     Route Search: a day's trains into one station
//
// The query only fetches rows. Which rows count, and when there is enough to show, is
// plain JS below, so `npm test` covers it without a database.
//
// Browse screen only. Nothing here reaches the ask box or its prompt.
import { clockLabelToMinutes } from './schedule.js'
import { delayFigures } from './delay-text.js'
import { USUAL_TIMES } from './usual-times.js'

// The page says "Not enough delay data" unless all three hold:
//   MIN_QUARTERS     one quarter can mislead: Acela 2150 into Boston was 28% late in
//                    one and 85% in the next
//   MIN_PASSENGERS   got off at that station over the whole period
//   MAX_SHIFT        the train still arrives within an hour of its usual time in that
//                    period (usual-times.js). Numbers move to other departures: Acela
//                    2265 left Boston at 9:25 AM until June 2026, at 11:10 since, and its
//                    record is about the 9:25. A number without a usual time (special
//                    trains, numbers brought back later) gets no figure either.
export const MIN_QUARTERS = 2
export const MIN_PASSENGERS = 100
export const MAX_SHIFT = 60 // minutes

// Rows of the FRA's file that can't be right, so they are left out: an average of 2+
// hours, at least 4 times that of the stops just before and after. In spring 2026 train
// 184 was 34 min late at Back Bay and, seven minutes on, 204 min at South Station.
// scripts/check-delays.js looks for new ones after each load.
export const BAD_ROWS = new Set([
  '66|PHL|2025-07-01', '66|PHL|2025-10-01', '748|SAC|2025-10-01', '1689|SAO|2026-01-01',
  '95|PVD|2026-04-01', '184|PVD|2026-04-01', '184|BOS|2026-04-01',
])

// Trains that run coupled to another one for part of the way. On that stretch the FRA
// counts everybody under the main number, so the record is there: 449 from Boston
// reaches Chicago as part of 49. Tried in this order, after its own number.
export const COUPLED_WITH = { 448: [48], 449: [49], 27: [7], 28: [8], 421: [21, 1], 422: [2, 22] }

// Acela counted as late from 10 minutes until September 2025. Those rows are left out:
// they count more people as late, so they can't be added to the rest.
const ACELA_FROM = '2025-10-01'

// Amtrak's timetable file puts these Arizona stops an hour too late from November to March
// (Kingman to Needles: 0 minutes in January, 60 in October). The trains haven't moved.
const HOUR_LATE_IN_WINTER = new Set(['BEN', 'FLG', 'KNG', 'MRC', 'TUS', 'WLO', 'YUM'])

function keptItsTime(train, station, arrive) {
  const usual = USUAL_TIMES[train]?.[station]
  if (!Number.isInteger(usual)) return false
  const near = (minutes) => {
    const shift = Math.abs(clockLabelToMinutes(arrive) - (minutes % 1440))
    return Math.min(shift, 1440 - shift) < MAX_SHIFT // 11:50 PM and 12:10 AM are 20 min apart
  }
  return near(usual) || (HOUR_LATE_IN_WINTER.has(station) && near(usual + 60))
}

// trainDelays(sql, arrivals, { acela })
//   arrivals   [{ train, station, arrive }]: a train number, the stop_id where the traveler
//              gets OFF (the destination going out, home coming back) and the time there
//              ("11:44 AM", as findDirectTrains writes it)
//   acela      does the page list an Acela? Then the note says from when they count
//
// Returns { delays, period, note }:
//   delays   one per arrival, in the same order: { passengers, latePassengers, lateMinutes }
//            (raw counts, so records can be added up and are rounded once, in
//            delay-text.js) or null when there isn't enough data
//   period   'Jul 2025 – Jun 2026', or null when no arrival has a record
//   note     where the numbers come from, or null likewise
//
// It uses the newest four quarters in the table, so loading a new file moves the window
// by itself.
export async function trainDelays(sql, arrivals, { acela = false } = {}) {
  // Every "train|station" an arrival's record may be under, best first.
  const options = arrivals.map(({ train, station, arrive }) =>
    keptItsTime(train, station, arrive) ? [train, ...(COUPLED_WITH[train] ?? [])].map((n) => `${n}|${station}`) : [])
  const wanted = [...new Set(options.flat())].map((key) => key.split('|'))
  const none = { delays: arrivals.map(() => null), period: null, note: null }
  if (wanted.length === 0) return none

  const rows = await sql`
    select /* train delays */ f.train_number as train, f.station_code as station, f.quarter_start::text as quarter,
      f.passengers, f.late_passengers, f.avg_minutes_late::float8 as avg_minutes
    from fra_station_performance f
    join unnest(${wanted.map(([train]) => Number(train))}::int[], ${wanted.map(([, station]) => station)}::text[]) as w(train, station)
      on w.train = f.train_number and w.station = f.station_code
    where f.late_after_minutes = 15
      and f.quarter_start > (select max(quarter_start) - interval '1 year' from fra_station_performance)`

  const records = addUpQuarters(rows)
  if (records.size === 0) return none
  const quarters = rows.filter((r) => records.has(`${r.train}|${r.station}`)).map((r) => r.quarter).sort()
  const period = `${monthLabel(quarters[0])} – ${monthLabel(quarters.at(-1), 2)}`
  const acelaPart = acela && quarters[0] < ACELA_FROM ? `, Acela from ${monthLabel(ACELA_FROM)}` : ''
  return {
    delays: options.map((keys) => records.get(keys.find((key) => records.has(key))) ?? null),
    period,
    note: `Past delays: US federal railroad data (FRA), ${period}${acelaPart}. All days of the week together. ` +
      'A train that has moved by an hour or more since then shows no figure.',
  }
}

// Quarter rows → Map "train|station" → record, only where there is enough data.
function addUpQuarters(rows) {
  const sums = new Map()
  for (const r of rows) {
    const key = `${r.train}|${r.station}`
    if (BAD_ROWS.has(`${key}|${r.quarter}`)) continue
    if (!sums.has(key)) sums.set(key, { quarters: 0, passengers: 0, latePassengers: 0, lateMinutes: 0 })
    const sum = sums.get(key)
    sum.quarters += 1
    sum.passengers += r.passengers
    sum.latePassengers += r.late_passengers
    sum.lateMinutes += r.late_passengers * (r.avg_minutes ?? 0)
  }
  const records = new Map()
  for (const [key, { quarters, ...record }] of sums) {
    if (quarters >= MIN_QUARTERS && record.passengers >= MIN_PASSENGERS) records.set(key, record)
  }
  return records
}

// '2026-04-01' → 'Apr 2026'; two months on (the end of that quarter) → 'Jun 2026'
function monthLabel(iso, monthsLater = 0) {
  const [year, month] = iso.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + monthsLater))
    .toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

const lateShare = (t) => t.delay.latePassengers / t.delay.passengers

// dayDelays(sql, trains, station): Route Search. `trains` are findDirectTrains
// trains (one day, departure order), `station` the stop_id they all arrive at.
//
// Returns { note, trains, overall, least, most }:
//   trains    every train, in the same order: { train, route, depart, delay }
//   overall   the trains that have a record, added up (null = none has one)
//   least / most   the trains with the lowest and highest share of late
//             passengers; null with fewer than 3 records, or when both would
//             read the same. A tie goes to the earlier departure.
export async function dayDelays(sql, trains, station) {
  const { delays, note } = await trainDelays(sql, trains.map(({ train, arrive }) => ({ train, station, arrive })),
    { acela: trains.some((t) => t.route === 'Acela') })
  const list = trains.map((t, i) => ({ train: t.train, route: t.route, depart: t.depart, delay: delays[i] }))
  const known = list.filter((t) => t.delay)

  let least = null
  let most = null
  if (known.length >= 3) {
    least = known.reduce((a, b) => (lateShare(b) < lateShare(a) ? b : a))
    most = known.reduce((a, b) => (lateShare(b) > lateShare(a) ? b : a))
    if (delayFigures(least.delay).share === delayFigures(most.delay).share) least = most = null
  }
  return { note, trains: list, overall: addUp(known.map((t) => t.delay)), least, most }
}

// A Set, because two coupled trains share one record: it counts once.
function addUp(records) {
  if (records.length === 0) return null
  const total = { passengers: 0, latePassengers: 0, lateMinutes: 0 }
  for (const record of new Set(records)) for (const key of Object.keys(total)) total[key] += record[key]
  return total
}
