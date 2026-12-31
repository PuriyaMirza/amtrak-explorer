// Past delays (PRD §7.1 B10): how often a train got its passengers in late, for
// the trip cards and Route Search. The numbers are the FRA's (Federal Railroad
// Administration) quarterly Station Performance Metric, loaded by hand into
// fra_station_performance (sql/004).
//
//   trainDelays(sql, arrivals)   ONE fixed query, however many trains
//   dayDelays(sql, trains, to)   Route Search: a day's trains into one station
//   delayFigures, delayLine, pairDelayText   PURE: the words the page shows
//
// No imports, so the browser can load this file for the wording (like feed.js).
//
// What the numbers can and can't say. Keep any new wording inside these lines:
//   - a share of the PASSENGERS who got off there, not of the trains
//   - "by about 46 min" counts LATE passengers only; it is not the average delay
//   - every day of the week together (the FRA doesn't split them)
//   - matched by train number; that train's times may have changed since
//
// Browse screen only. Nothing here reaches the ask box or its prompt.

// When there is too little to go on, the page says "Not enough delay data" instead
// of a number. All three limits have to be met:
//   MIN_QUARTERS     one quarter can mislead: Acela 2150 into Boston was 28% late in
//                    one and 85% in the next
//   MIN_BUSIEST      a quarter only counts if this many passengers got off at the
//                    train's busiest station, i.e. if the train ran regularly in it.
//                    Special numbers used for a day or two stay under 300 (1003, a
//                    renumbered Southwest Chief: two trips, "38% late, by 13h 43m")
//   MIN_PASSENGERS   at the station itself, over the whole period
export const MIN_QUARTERS = 2
export const MIN_BUSIEST = 300
export const MIN_PASSENGERS = 100

// Trains that run coupled to another one for part of the way. On that stretch the
// FRA counts everybody under the main number, so the record is there: 449 from
// Boston reaches Chicago as part of 49. Tried in this order, after its own number.
const COUPLED_WITH = { 448: [48], 449: [49], 27: [7], 28: [8], 421: [21, 1], 422: [2, 22] }

const numbersFor = (train) =>
  /^\d{1,6}$/.test(String(train)) ? [Number(train), ...(COUPLED_WITH[Number(train)] ?? [])] : []

// trainDelays(sql, arrivals)
//   arrivals   [{ train, station }]: a train number and the stop_id where the
//              traveler gets OFF (the destination going out, home coming back)
//
// Returns { find, note }:
//   find(train, station) → { passengers, latePassengers, lateMinutes }, or null
//     when there isn't enough data. Raw counts, so records can be added up and
//     are rounded once, in delayFigures. lateMinutes = the late passengers'
//     minutes added together.
//   note → where the numbers come from (delayNote), or null when nothing matched
//
// The newest four quarters in the table, so loading a new file moves the window
// by itself. Rows with the 10-minute limit (Acela until September 2025) are left
// out: they count more passengers as late, so they can't be added to the rest.
export async function trainDelays(sql, arrivals) {
  const wanted = new Map()
  for (const { train, station } of arrivals) {
    for (const number of numbersFor(train)) wanted.set(`${number}|${station}`, [number, station])
  }
  if (wanted.size === 0) return { find: () => null, note: null }
  const trains = [...wanted.values()].map(([number]) => number)
  const stations = [...wanted.values()].map(([, station]) => station)

  // span is "materialized" so Postgres works out the four quarters once; left to
  // itself it may redo that scan for every joined row (57 times for 18 trains).
  const rows = await sql`
    with span as materialized ( /* train delays */
      select
        min(quarter_start) as first_quarter,
        max(quarter_start) as last_quarter,
        max(quarter_start) filter (where late_after_minutes = 10) as last_acela_10
      from fra_station_performance
      where quarter_start >= (select max(quarter_start) - interval '9 months' from fra_station_performance)
    ),
    per_quarter as (
      select f.train_number, f.station_code, f.route, f.passengers, f.late_passengers, f.avg_minutes_late,
        max(f.passengers) over (partition by f.train_number, f.quarter_start) as busiest_station
      from fra_station_performance f
      join span on f.quarter_start >= span.first_quarter
      where f.train_number = any(${trains}::int[]) and f.late_after_minutes = 15
    )
    select
      w.train, w.station,
      count(*)::int as quarters,
      sum(q.passengers)::int as passengers,
      sum(q.late_passengers)::int as late_passengers,
      coalesce(sum(q.late_passengers * q.avg_minutes_late), 0)::int as late_minutes,
      to_char(span.first_quarter, 'Mon YYYY') as from_month,
      to_char(span.last_quarter + interval '2 months', 'Mon YYYY') as to_month,
      case when bool_or(q.route = 'Acela') then to_char(span.last_acela_10 + interval '3 months', 'Mon YYYY') end as acela_from
    from unnest(${trains}::int[], ${stations}::text[]) as w(train, station)
    join per_quarter q on q.train_number = w.train and q.station_code = w.station
    cross join span
    where q.busiest_station >= ${MIN_BUSIEST}
    group by w.train, w.station, span.first_quarter, span.last_quarter, span.last_acela_10`

  const records = new Map()
  for (const r of rows) {
    if (r.quarters < MIN_QUARTERS || r.passengers < MIN_PASSENGERS) continue
    records.set(`${r.train}|${r.station}`, {
      passengers: r.passengers, latePassengers: r.late_passengers, lateMinutes: r.late_minutes,
    })
  }
  return {
    find: (train, station) => {
      for (const number of numbersFor(train)) {
        const record = records.get(`${number}|${station}`)
        if (record) return record
      }
      return null
    },
    note: records.size > 0 ? delayNote(rows) : null,
  }
}

function delayNote(rows) {
  const [{ from_month, to_month }] = rows
  const acelaFrom = rows.find((r) => r.acela_from)?.acela_from // only when an Acela is among them
  return `Past delays: US federal railroad data (FRA), ${from_month} – ${to_month}` +
    `${acelaFrom ? `, Acela from ${acelaFrom}` : ''}. All days of the week together, matched by train number; ` +
    "a train's times may have changed since."
}

const lateShare = (d) => d.latePassengers / d.passengers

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
  const { find, note } = await trainDelays(sql, trains.map((t) => ({ train: t.train, station })))
  const list = trains.map((t) => ({ train: t.train, route: t.route, depart: t.depart, delay: find(t.train, station) }))
  const known = list.filter((t) => t.delay)

  let least = null
  let most = null
  if (known.length >= 3) {
    least = known.reduce((a, b) => (lateShare(b.delay) < lateShare(a.delay) ? b : a))
    most = known.reduce((a, b) => (lateShare(b.delay) > lateShare(a.delay) ? b : a))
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

// ---------------------------------------------------------------------------
// The words (pure; browser and tests)
// ---------------------------------------------------------------------------

export const NO_DELAY_DATA = 'Not enough delay data'

// One record → { share: '44%', by: '46 min' }. The only place that rounds.
// `by` is null when nobody was late. "100%" is kept for exactly everybody and
// "0%" for exactly nobody.
export function delayFigures({ passengers, latePassengers, lateMinutes }) {
  if (latePassengers === 0) return { share: '0%', by: null }
  const percent = (100 * latePassengers) / passengers
  const share = percent < 1 ? '<1%' : `${latePassengers === passengers ? 100 : Math.min(99, Math.round(percent))}%`
  const minutes = Math.round(lateMinutes / latePassengers)
  return { share, by: minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m` }
}

// One record as a sentence, its number apart so the page can make it stand out:
//   { share: '44%', text: 'of passengers arrived 15+ min late, by about 46 min' }
//   null      → { share: null, text: 'Not enough delay data' }
//   undefined → null: the lookup failed or never ran, so the page says nothing
export function delayLine(delay) {
  if (delay === undefined) return null
  if (delay === null) return { share: null, text: NO_DELAY_DATA }
  const { share, by } = delayFigures(delay)
  return { share, text: `of passengers arrived 15+ min late${by ? `, by about ${by}` : ''}` }
}

// A round trip on one line ("More times"): "15+ min late: 12% out · 30% back"
export function pairDelayText(out, back) {
  if (out === undefined || back === undefined) return null
  if (out === null && back === null) return NO_DELAY_DATA
  const share = (d) => (d ? delayFigures(d).share : 'no data')
  return `15+ min late: ${share(out)} out · ${share(back)} back`
}
