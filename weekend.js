// "Leave Friday after work, come back Sunday": pairs an outbound direct train
// with a return direct train and says how many hours you get at the destination.
//
// Like schedule.js, this takes the Neon `sql` client as its first argument and
// returns plain data, with no prompt text and no AI-specific shapes. Today the
// ask box's `plan_weekend` tool calls it; the planned browse "weekend finder"
// can call the very same function from a normal /api/ endpoint.
//
// It contains NO SQL of its own. Both legs come from findDirectTrains (the
// single source of truth for "which direct trains run, and when"), so the
// service-day vs physical-day handling in schedule.js applies here for free.
//
// ---------------------------------------------------------------------------
// HOW A PAIR IS BUILT
// ---------------------------------------------------------------------------
//   hours at destination = (return train's departure) - (outbound train's arrival)
//
// Both are physical clock times. The outbound ARRIVAL is not always on the
// outbound date: a train that leaves at 11:23 PM Friday and arrives at 12:51 AM
// has arriveDayOffset = 1, so you only get there on Saturday, and the time you
// have at the destination shrinks by those hours. A pair is dropped if the hours
// come out below `minHoursAtDestination` (default 0, which still means the
// stay must be longer than zero: you can't catch a train that leaves before (or
// the minute) you've arrived).
//
// WHY THE RESULT IS CAPPED
// Every outbound could pair with every return (10 x 25 = 250 pairs), and the
// model sees (and we pay for) every row. So each outbound train is paired only
// with its LATEST return that still works: that is the pair that gives the most
// time at the destination, which is what "leave Friday, back Sunday" is about.
// Then at most `limit` of those pairs are kept (the ones with the most hours).
// "I want an earlier Sunday train" is answered by passing returnDepartAfter
// or a smaller window, not by listing everything.
// ---------------------------------------------------------------------------
import {
  findDirectTrains,
  todayInNewYork,
  parseIsoDate,
  parseClock,
  addDays,
  toIso,
  clockLabelToMinutes,
  FEED_TIMEZONE,
  WEEKDAYS,
  findDirectTrainsAll,
  findStationById,
  TIMEZONE_NOTE,
  HOLIDAY_NOTE,
} from './schedule.js'
import { stationName } from './home-station.js'
import { regionMap } from './stations.js'
import { REGION_BY_KEY } from './regions.js'
import { trainDelays } from './delays.js'

export const DEFAULT_PAIR_LIMIT = 10
// Most trains listed per direction. The pairs are built from ALL trains; this
// only cuts what is shown, and summary.outboundCount / inboundCount say how many.
export const TRAIN_LIST_LIMIT = 12

const MINUTES_PER_DAY = 1440
const MS_PER_DAY = 86400 * 1000

// Eastern's offset from UTC in minutes at a wall-clock moment: `minuteOfDay`
// minutes after midnight on `isoDate` (-240 in summer, -300 in winter). Used so
// "hours at the destination" stays right when the clocks change between the two
// moments (e.g. Fri 2026-10-30 -> Sun 2026-11-01 is the weekend the clocks go
// back, so the real elapsed time is one hour more than the clock difference).
//
// It must be asked about the actual MOMENT, not just the date: the change
// happens at 2 AM, so 12:30 AM on 2026-11-01 is still summer time and 8 AM
// that day is winter time. We build the UTC instant by assuming winter time
// (UTC = wall + 5h) and ask Intl what Eastern's offset is at that instant. For
// the ambiguous 1:00-1:59 AM hour that comes out as winter time.
//
// Remembered per moment: pairing calls it for every outbound x return
// combination, and building the formatter each time would be needlessly slow.
const offsetCache = new Map()
function easternOffsetMinutes(isoDate, minuteOfDay) {
  const key = `${isoDate}|${minuteOfDay}`
  if (offsetCache.has(key)) return offsetCache.get(key)
  const minutes = computeEasternOffsetMinutes(isoDate, minuteOfDay)
  offsetCache.set(key, minutes)
  return minutes
}

function computeEasternOffsetMinutes(isoDate, minuteOfDay) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: FEED_TIMEZONE, timeZoneName: 'shortOffset' })
    .formatToParts(new Date(Date.parse(`${isoDate}T00:00:00Z`) + (minuteOfDay + 300) * 60000))
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
  const m = /GMT([+-])(\d+)(?::(\d+))?/.exec(name)
  if (!m) return 0
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0)
  return m[1] === '-' ? -minutes : minutes
}

function normalizeOptions({
  from, to, outDate, returnDate, outDay, returnDay,
  departAfter, returnDepartAfter, minHoursAtDestination, limit, today,
}) {
  const fail = (msg) => {
    throw new Error(msg)
  }
  const isText = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 100
  if (!isText(from)) fail('"from" must be a station id or name (1-100 characters)')
  if (!isText(to)) fail('"to" must be a station id or name (1-100 characters)')

  for (const [name, value] of [['outDate', outDate], ['returnDate', returnDate]]) {
    if (value != null && (typeof value !== 'string' || !parseIsoDate(value))) {
      fail(`"${name}" must be a real calendar date written YYYY-MM-DD`)
    }
  }
  const outDayName = String(outDay ?? 'friday').toLowerCase()
  const returnDayName = String(returnDay ?? 'sunday').toLowerCase()
  for (const [name, value] of [['outDay', outDayName], ['returnDay', returnDayName]]) {
    if (!WEEKDAYS.includes(value)) {
      fail(`"${name}" must be one of monday, tuesday, wednesday, thursday, friday, saturday, sunday`)
    }
  }
  for (const [name, value] of [['departAfter', departAfter], ['returnDepartAfter', returnDepartAfter]]) {
    if (value != null && parseClock(String(value)) === null) fail(`"${name}" must be a 24-hour time like "18:00"`)
  }

  const minHours = minHoursAtDestination == null ? 0 : Number(minHoursAtDestination)
  if (!Number.isFinite(minHours) || minHours < 0 || minHours > 240) {
    fail('"minHoursAtDestination" must be a number from 0 to 240')
  }
  const max = limit == null ? DEFAULT_PAIR_LIMIT : Number(limit)
  if (!Number.isInteger(max) || max < 1 || max > 100) fail('"limit" must be a whole number from 1 to 100')

  const todayIso = today ?? todayInNewYork()
  if (!parseIsoDate(todayIso)) fail('"today" must be YYYY-MM-DD')

  return { from: from.trim(), to: to.trim(), outDate, returnDate, outDayName, returnDayName, departAfter, returnDepartAfter, minHours, max, todayIso }
}

// The first date on or after `start` (a UTC-midnight Date) that is `weekdayName`.
// "On or after" means today counts when today is that weekday.
function onOrAfter(start, weekdayName) {
  const ahead = (WEEKDAYS.indexOf(weekdayName) - start.getUTCDay() + 7) % 7
  return addDays(start, ahead)
}

// The few fields of a train that the pair output needs. (schedule.js trains
// also carry serviceDate, durationMinutes, ... which would only cost tokens.)
const slim = (t) => ({
  train: t.train,
  route: t.route,
  depart: t.depart,
  arrive: t.arrive,
  arriveDayOffset: t.arriveDayOffset,
  duration: t.duration,
})

const CLOCK_CHANGE_NOTE =
  'The clocks change between the outbound arrival and the return, so hours at the destination are ' +
  'real elapsed time (one hour different from the difference on the clock).'

// pairTrains(outTrains, backTrains, { outDate, returnDate, minMinutes })
//
// The pairing rule, shared by planWeekend and planWeekendAll so the two can
// never disagree. Trains are findDirectTrains-shaped (depart/arrive labels,
// arriveDayOffset). For each outbound train: its LATEST return that still
// leaves a stay of more than 0 and at least `minMinutes` minutes.
// Returns { candidates: [{ outTrain, backTrain, minutes }] (outbound order), clockChange }.
export function pairTrains(outTrains, backTrains, { outDate, returnDate, minMinutes = 0 }) {
  const outD = parseIsoDate(outDate)
  const retD = parseIsoDate(returnDate)
  // Real elapsed minutes between an outbound arrival and a return departure.
  const dayGap = Math.round((retD.getTime() - outD.getTime()) / MS_PER_DAY)
  let clockChange = false
  const stayMinutes = (outTrain, backTrain) => {
    const arrive = outTrain.arriveDayOffset * MINUTES_PER_DAY + clockLabelToMinutes(outTrain.arrive)
    const depart = clockLabelToMinutes(backTrain.depart)
    // Offsets at the real arrival moment and the real departure moment.
    const arriveOffset = easternOffsetMinutes(toIso(addDays(outD, outTrain.arriveDayOffset)), clockLabelToMinutes(outTrain.arrive))
    const returnOffset = easternOffsetMinutes(returnDate, depart)
    if (arriveOffset !== returnOffset) clockChange = true
    return dayGap * MINUTES_PER_DAY + depart - arrive + arriveOffset - returnOffset
  }

  const candidates = []
  for (const outTrain of outTrains) {
    let best = null
    for (const backTrain of backTrains) {
      const minutes = stayMinutes(outTrain, backTrain)
      // A zero-minute stay isn't a trip, so the stay must be positive even when minMinutes is 0.
      if (minutes <= 0 || minutes < minMinutes) continue
      // Latest-departing return = most minutes. Ties keep the first train listed.
      if (best === null || minutes > best.minutes) best = { backTrain, minutes }
    }
    if (best) candidates.push({ outTrain, ...best })
  }
  return { candidates, clockChange }
}

const hoursOf = (minutes) => Math.round(minutes / 6) / 10

// planWeekend(sql, { from, to, outDate?, returnDate?, outDay = 'friday', returnDay = 'sunday',
//                    departAfter?, returnDepartAfter?, minHoursAtDestination = 0, limit = 10, today? })
//
//   from / to           station ids or names (see resolveStation); the return trip is to -> from
//   outDate             'YYYY-MM-DD' the traveler leaves; if absent, the next `outDay` (today counts)
//   returnDate          'YYYY-MM-DD' of the return; if absent, the first `returnDay` on or after the outbound date
//   departAfter         'HH:MM', earliest outbound departure (e.g. after work)
//   returnDepartAfter   'HH:MM', earliest return departure
//   minHoursAtDestination  drop pairs that leave less time than this at the destination
//   limit               max pairs returned (default 10)
//
// Returns plain data:
//   { from, to, outDate, returnDate, outbound, inbound, pairs, summary,
//     unavailable, outsideFeed, notes }
// where outbound/inbound are slim trains (first TRAIN_LIST_LIMIT by departure) and
//   pairs   = [{ out, back, hoursAtDestination }] sorted by outbound departure
//   summary = { outboundCount, inboundCount, earliestReturn, latestReturn, pairCount, latestReturnForEarliestOut, maxHoursAtDestination }
// `from`/`to` are the resolved stations (status 'ambiguous' lists candidates).
export async function planWeekend(sql, options) {
  const o = normalizeOptions(options)
  const todayDate = parseIsoDate(o.todayIso)

  // Which dates? Spelled-out dates win; a bare weekday means the next such day.
  const notes = []
  const outD = o.outDate ? parseIsoDate(o.outDate) : onOrAfter(todayDate, o.outDayName)
  if (!o.outDate) {
    notes.push(`No outbound date was given, so this is the next ${o.outDayName} (${toIso(outD)}).`)
  }
  const retD = o.returnDate ? parseIsoDate(o.returnDate) : onOrAfter(outD, o.returnDayName)
  if (!o.returnDate) {
    notes.push(`No return date was given, so this is the first ${o.returnDayName} on or after the outbound date (${toIso(retD)}).`)
  }
  if (retD < outD) {
    throw new Error(`the return date (${toIso(retD)}) is before the outbound date (${toIso(outD)}); give outDate and returnDate explicitly`)
  }
  const outDate = toIso(outD)
  const returnDate = toIso(retD)

  // Outbound first. Its station lookup is reused for the return, so the user's
  // text ("Boston") is resolved once, and any ambiguity is reported once.
  // limit 100 = everything (the pairs must be built from ALL trains).
  const out = await findDirectTrains(sql, {
    from: o.from, to: o.to, date: outDate, departAfter: o.departAfter, limit: 100, today: o.todayIso,
  })
  const result = {
    from: out.from,
    to: out.to,
    outDate,
    returnDate,
    outbound: [],
    inbound: [],
    pairs: [],
    summary: {
      outboundCount: 0, inboundCount: 0, earliestReturn: null, latestReturn: null, pairCount: 0, latestReturnForEarliestOut: null, maxHoursAtDestination: null,
    },
    unavailable: [],
    outsideFeed: out.outsideFeed,
    notes,
  }

  const stationsOk = out.from.status === 'matched' && out.to.status === 'matched' && out.from.stop_id !== out.to.stop_id
  if (!stationsOk) {
    notes.push(...out.notes)
    return result
  }

  // Return leg: the same two stations, swapped, by id.
  const back = await findDirectTrains(sql, {
    from: out.to.stop_id, to: out.from.stop_id, date: returnDate, departAfter: o.returnDepartAfter, limit: 100, today: o.todayIso,
  })
  result.outsideFeed = out.outsideFeed || back.outsideFeed

  // Notes from both legs (the timezone/holiday notes would otherwise appear twice).
  for (const n of [...out.notes, ...back.notes]) if (!notes.includes(n)) notes.push(n)
  const unavailableSeen = new Set()
  for (const u of [...out.unavailable, ...back.unavailable]) {
    const key = `${u.train}|${u.reason}`
    if (!unavailableSeen.has(key)) {
      unavailableSeen.add(key)
      result.unavailable.push(u)
    }
  }

  result.outbound = out.trains.slice(0, TRAIN_LIST_LIMIT).map(slim)
  result.inbound = back.trains.slice(0, TRAIN_LIST_LIMIT).map(slim)
  result.summary.outboundCount = out.trains.length
  result.summary.inboundCount = back.trains.length
  // From the FULL return list (before any cap), so "earliest train back Sunday"
  // and "last train back" are explicit and don't depend on pairs or the list cut.
  result.summary.earliestReturn = back.trains.length > 0 ? slim(back.trains[0]) : null
  result.summary.latestReturn = back.trains.length > 0 ? slim(back.trains.at(-1)) : null
  if (out.trains.length > TRAIN_LIST_LIMIT || back.trains.length > TRAIN_LIST_LIMIT) {
    notes.push(
      `Trains are listed for at most ${TRAIN_LIST_LIMIT} per direction (by departure time); ` +
        'pairs use all of them. Use departAfter / returnDepartAfter to see later ones.',
    )
  }

  // ---- pairing ----
  const { candidates, clockChange } = pairTrains(out.trains, back.trains, {
    outDate, returnDate, minMinutes: o.minHours * 60,
  })
  if (clockChange) notes.push(CLOCK_CHANGE_NOTE)

  const toPair = (c) => ({ out: slim(c.outTrain), back: slim(c.backTrain), hoursAtDestination: hoursOf(c.minutes) })
  result.summary.pairCount = candidates.length
  if (candidates.length > 0) {
    // candidates are in outbound-departure order, so [0] is the earliest outbound with a working return.
    result.summary.latestReturnForEarliestOut = toPair(candidates[0])
    result.summary.maxHoursAtDestination = hoursOf(Math.max(...candidates.map((c) => c.minutes)))

    // Keep the `limit` pairs with the most time at the destination, shown in departure order.
    const kept = [...candidates].sort((a, b) => b.minutes - a.minutes).slice(0, o.max)
    const keptSet = new Set(kept)
    result.pairs = candidates.filter((c) => keptSet.has(c)).map(toPair)
    notes.push(
      'Each outbound train is paired only with its latest return (the most time at the destination); ' +
        'use returnDepartAfter for an earlier return.',
    )
    if (candidates.length > result.pairs.length) {
      notes.push(`Showing the ${result.pairs.length} of ${candidates.length} outbound trains with the most time at the destination.`)
    }
  } else if (out.trains.length > 0 && back.trains.length > 0) {
    notes.push(
      o.minHours > 0
        ? `No outbound and return train combination leaves at least ${o.minHours} hours at the destination.`
        : 'No return train leaves after any outbound train arrives.',
    )
  }

  return result
}

// ---------------------------------------------------------------------------
// The Weekend finder (PRD §7.1 B4): every destination from one station at once
// ---------------------------------------------------------------------------

// Longest trip the finder plans (the date strip shows two weeks).
export const FINDER_MAX_NIGHTS = 14
// The finder only lists places MORE than an hour away: a destination whose
// fastest direct train (outbound, unfiltered) takes 60 minutes or less is not a
// weekend trip (Puriya 2026-12-12). Applied before counting, so `total` and
// `matched` agree with the cards. The AI's plan_weekend is not affected.
export const MIN_AWAY_MINUTES = 60

// The finder's filters, validated. Every field is optional; anything else in
// `raw` is ignored (fields are read one by one, never spread). Throws a plain
// message on a bad value, which the endpoint turns into a 400.
//   skipAcela            true: drop Acela trains (both legs)
//   noOvernight          true: drop trains that arrive the next day (both legs)
//   departAfter          'HH:MM': outbound leaves at or after this
//   backBefore           'HH:MM': return ARRIVES home at or before this, on the return date
//   minHoursAtDestination  0-240 hours
//   maxOneWayMinutes     30-1440: each leg at most this long
//   regions              ['ne', 'nec', ...] (REGION_FILTERS keys): the destination
//                        carries ANY of them (B8). Empty / absent = any region
export function normalizeFinderFilters(raw = {}) {
  const fail = (msg) => { throw new Error(msg) }
  const f = {
    skipAcela: raw.skipAcela === true,
    noOvernight: raw.noOvernight === true,
    departAfter: null,
    backBefore: null,
    minHoursAtDestination: 0,
    maxOneWayMinutes: null,
    regions: null,
  }
  if (raw.regions != null) {
    if (!Array.isArray(raw.regions) || raw.regions.some((k) => !Object.hasOwn(REGION_BY_KEY, k))) {
      fail('"regions" must be a list of region keys')
    }
    // canonical order, no duplicates, so equal filters give equal results
    const wanted = new Set(raw.regions)
    const keys = Object.keys(REGION_BY_KEY).filter((k) => wanted.has(k))
    if (keys.length > 0) f.regions = keys
  }
  for (const name of ['departAfter', 'backBefore']) {
    if (raw[name] == null) continue
    const minutes = parseClock(String(raw[name]))
    if (minutes === null) fail(`"${name}" must be a 24-hour time like "18:00"`)
    f[name] = minutes
  }
  if (raw.minHoursAtDestination != null) {
    const h = Number(raw.minHoursAtDestination)
    if (!Number.isFinite(h) || h < 0 || h > 240) fail('"minHoursAtDestination" must be a number from 0 to 240')
    f.minHoursAtDestination = h
  }
  if (raw.maxOneWayMinutes != null) {
    const m = Number(raw.maxOneWayMinutes)
    if (!Number.isInteger(m) || m < 30 || m > 1440) fail('"maxOneWayMinutes" must be a whole number from 30 to 1440')
    f.maxOneWayMinutes = m
  }
  return f
}

const isAcela = (t) => /acela/i.test(String(t.route))

// ---- B6 empty state: which single change would unlock destinations? ----
const hhmm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
const LOOSEN_STEP_MINUTES = 120

// The candidate loosenings for one active filter, smallest first: a step
// (2 hours earlier / later / longer, half the minimum stay), then off.
// `value` is in the API's own units (the same as GET /api/weekend takes), so
// the browser can apply it as is: HH:MM, hours, booleans, null = off.
function loosenings(f) {
  const out = []
  if (f.skipAcela) out.push([{ key: 'skipAcela', value: false }, { skipAcela: false }])
  if (f.noOvernight) out.push([{ key: 'noOvernight', value: false }, { noOvernight: false }])
  if (f.departAfter !== null) {
    const steps = []
    if (f.departAfter > LOOSEN_STEP_MINUTES) {
      const m = f.departAfter - LOOSEN_STEP_MINUTES
      steps.push([{ key: 'departAfter', value: hhmm(m) }, { departAfter: m }])
    }
    steps.push([{ key: 'departAfter', value: null }, { departAfter: null }])
    out.push(...steps.map((s) => [...s, 'departAfter']))
  }
  if (f.backBefore !== null) {
    if (f.backBefore + LOOSEN_STEP_MINUTES < MINUTES_PER_DAY) {
      const m = f.backBefore + LOOSEN_STEP_MINUTES
      out.push([{ key: 'backBefore', value: hhmm(m) }, { backBefore: m }, 'backBefore'])
    }
    out.push([{ key: 'backBefore', value: null }, { backBefore: null }, 'backBefore'])
  }
  if (f.minHoursAtDestination > 0) {
    const half = Math.floor(f.minHoursAtDestination / 2)
    if (half > 0) out.push([{ key: 'minHours', value: half }, { minHoursAtDestination: half }, 'minHours'])
    out.push([{ key: 'minHours', value: 0 }, { minHoursAtDestination: 0 }, 'minHours'])
  }
  if (f.maxOneWayMinutes !== null) {
    const m = f.maxOneWayMinutes + LOOSEN_STEP_MINUTES
    if (m <= 600) out.push([{ key: 'maxOneWay', value: m / 60 }, { maxOneWayMinutes: m }, 'maxOneWay'])
    out.push([{ key: 'maxOneWay', value: null }, { maxOneWayMinutes: null }, 'maxOneWay'])
  }
  if (f.regions !== null) out.push([{ key: 'region', value: null }, { regions: null }, 'region'])
  return out.map(([s, change, group]) => ({ suggestion: s, change, group: group ?? s.key }))
}

// suggestLoosenings(prepared, f, dates, limit = 3)
//
// Pure. For each active filter, the SMALLEST loosening that unlocks at least
// one destination (a step before "off"), re-running matchDestinations on the
// trains already fetched. Returns the `limit` that unlock the most:
//   [{ key, value, unlock }]   e.g. { key: 'maxOneWay', value: 6, unlock: 12 }
export function suggestLoosenings(prepared, f, dates, limit = 3) {
  const best = new Map()
  for (const { suggestion, change, group } of loosenings(f)) {
    if (best.has(group)) continue // a smaller step for this filter already unlocks something
    const unlock = matchDestinations(prepared, { ...f, ...change }, dates).destinations.length
    if (unlock > 0) best.set(group, { ...suggestion, unlock })
  }
  return [...best.values()].sort((a, b) => b.unlock - a.unlock).slice(0, limit)
}
const arrivalMinutes = (t) => t.arriveDayOffset * MINUTES_PER_DAY + clockLabelToMinutes(t.arrive)

// matchDestinations(prepared, filters, { outDate, returnDate })
//
// Pure: no database. `prepared` = [{ station, outTrains, backTrains }] (from
// planWeekendAll). Applies `filters` (normalizeFinderFilters output) to each
// leg, pairs what is left with pairTrains, and keeps destinations with at least
// one pair. B6's empty state re-runs this with one filter loosened at a time.
// Returns { destinations, clockChange }, each destination being
//   { station, best: { out, back, hoursAtDestination, minutesAtDestination }, pairCount, fastestMinutes }
// sorted by the fastest outbound train, then name. With `withPairs`, each also
// has `pairs`: every pair (one per outbound train, its latest return), in
// outbound order, same shape as `best`. That is B1's "More times", asked for
// one destination at a time (planWeekendAll's `to`), never for all of them.
export function matchDestinations(prepared, filters, { outDate, returnDate, withPairs = false }) {
  const keepLeg = (t) =>
    !(filters.skipAcela && isAcela(t)) &&
    !(filters.noOvernight && t.arriveDayOffset > 0) &&
    !(filters.maxOneWayMinutes !== null && t.durationMinutes > filters.maxOneWayMinutes)
  let clockChange = false
  const destinations = []
  const regionNames = filters.regions === null || filters.regions === undefined
    ? null : new Set(filters.regions.map((k) => REGION_BY_KEY[k]))
  for (const p of prepared) {
    if (regionNames && !(p.station.regions ?? []).some((r) => regionNames.has(r))) continue
    const outTrains = p.outTrains.filter((t) => keepLeg(t) &&
      !(filters.departAfter !== null && clockLabelToMinutes(t.depart) < filters.departAfter))
    const backTrains = p.backTrains.filter((t) => keepLeg(t) &&
      !(filters.backBefore !== null && arrivalMinutes(t) > filters.backBefore))
    if (outTrains.length === 0 || backTrains.length === 0) continue
    const paired = pairTrains(outTrains, backTrains, {
      outDate, returnDate, minMinutes: filters.minHoursAtDestination * 60,
    })
    if (paired.candidates.length === 0) continue
    if (paired.clockChange) clockChange = true
    const top = paired.candidates.reduce((a, b) => (b.minutes > a.minutes ? b : a))
    // tripId (finder only) lets the card load the leg's stops from /api/trip (B2)
    const leg = (t) => (t.tripId ? { ...slim(t), tripId: t.tripId } : slim(t))
    const pairOf = (c) => ({
      out: leg(c.outTrain), back: leg(c.backTrain),
      hoursAtDestination: hoursOf(c.minutes), minutesAtDestination: c.minutes,
    })
    const destination = {
      station: p.station,
      best: pairOf(top),
      pairCount: paired.candidates.length,
      fastestMinutes: Math.min(...outTrains.map((t) => t.durationMinutes)),
    }
    if (withPairs) destination.pairs = paired.candidates.map(pairOf)
    destinations.push(destination)
  }
  destinations.sort((a, b) => a.fastestMinutes - b.fastestMinutes || a.station.name.localeCompare(b.station.name))
  return { destinations, clockChange }
}

// planWeekendAll(sql, { from, outDate, returnDate, filters?, to? })
//
//   from        an exact stop_id (the endpoint has already validated the home station)
//   to          optional exact stop_id: keep only that destination and add its
//               `pairs` (B1 "More times"). An id with no round trip just matches
//               nothing; it is compared with our own ids, never echoed back.
//   outDate     'YYYY-MM-DD'; returnDate 'YYYY-MM-DD', same day up to FINDER_MAX_NIGHTS later
//   filters     see normalizeFinderFilters
//
// A fixed number of queries, however many destinations: the trains out and back
// (findDirectTrainsAll) with the regions, then the delay records. Returns plain data:
//   { from, outDate, returnDate, nights, destinations, total, matched, suggestions,
//     regionCounts, delayPeriod, outsideFeed, notes }
// Each destination's station has `state` and `regions` (B8). Each leg of a pair
// has `delay` (B10): that train's record where the leg ends, or null without enough
// data; delayPeriod ('Jul 2025 – Jun 2026') is what they cover, null without any.
// incomplete: true is added when the regions or delays couldn't be looked up.
// total   = destinations with at least one round trip and NO filters
// matched = destinations left with the filters (destinations.length)
export async function planWeekendAll(sql, { from, outDate, returnDate, filters, to = null } = {}) {
  const outD = parseIsoDate(outDate)
  const retD = parseIsoDate(returnDate)
  if (!outD) throw new Error('"outDate" must be a real calendar date written YYYY-MM-DD')
  if (!retD) throw new Error('"returnDate" must be a real calendar date written YYYY-MM-DD')
  const nights = Math.round((retD.getTime() - outD.getTime()) / MS_PER_DAY)
  if (nights < 0) throw new Error('the return date is before the outbound date')
  if (nights > FINDER_MAX_NIGHTS) throw new Error(`trips can be at most ${FINDER_MAX_NIGHTS} nights`)
  const f = normalizeFinderFilters(filters)

  const home = await findStationById(sql, from)
  if (!home) throw new Error('"from" must be a station id')
  const result = {
    from: { stop_id: home.stop_id, name: stationName(home.stop_id, home.name) },
    outDate, returnDate, nights,
    destinations: [], total: 0, matched: 0, suggestions: [], regionCounts: [], delayPeriod: null, outsideFeed: false, notes: [],
  }

  // B8: every station's state + regions, fetched alongside the trains. A
  // failed lookup is not fatal: no regions (and a region filter then matches
  // nothing, which the empty state explains with "Any region").
  const [out, back, regions] = await Promise.all([
    findDirectTrainsAll(sql, { stopId: home.stop_id, date: outDate, direction: 'from' }),
    findDirectTrainsAll(sql, { stopId: home.stop_id, date: returnDate, direction: 'to' }),
    regionMap(sql).catch((err) => {
      console.error('regionMap failed:', err)
      result.incomplete = true
      return new Map()
    }),
  ])
  if (out.outsideFeed || back.outsideFeed) {
    result.outsideFeed = true
    const w = out.calendarWindow ?? back.calendarWindow
    result.notes.push(`The schedule data covers ${w?.start} to ${w?.end}; pick dates in that range.`)
    return result
  }

  // A destination needs trains both ways: out on outDate AND back on returnDate.
  const backBy = new Map(back.stations.map((s) => [s.station.stop_id, s.trains]))
  const prepared = out.stations
    .filter((s) => backBy.has(s.station.stop_id))
    .filter((s) => Math.min(...s.trains.map((t) => t.durationMinutes)) > MIN_AWAY_MINUTES)
    .map((s) => ({
      station: {
        ...s.station,
        name: stationName(s.station.stop_id, s.station.name),
        state: regions.get(s.station.stop_id)?.state ?? null,
        regions: regions.get(s.station.stop_id)?.regions ?? [],
      },
      outTrains: s.trains,
      backTrains: backBy.get(s.station.stop_id),
    }))

  const dates = { outDate, returnDate }
  const pool = to === null ? prepared : prepared.filter((p) => p.station.stop_id === to)
  const unfiltered = matchDestinations(pool, normalizeFinderFilters({}), dates).destinations
  result.total = unfiltered.length
  // B8 region chips: one per region that has any round trip at all (so chips
  // don't come and go as other filters change), counted with every OTHER
  // filter applied, so the number says what tapping it would show.
  if (to === null) {
    const present = new Set(unfiltered.flatMap((d) => d.station.regions))
    const others = matchDestinations(pool, { ...f, regions: null }, dates).destinations
    result.regionCounts = Object.entries(REGION_BY_KEY)
      .filter(([, label]) => present.has(label))
      .map(([key, label]) => ({ key, label, count: others.filter((d) => d.station.regions.includes(label)).length }))
  }
  const { destinations, clockChange } = matchDestinations(pool, f, { ...dates, withPairs: to !== null })
  result.destinations = destinations
  result.matched = destinations.length
  // B6 empty state: nothing matches, but something would without the filters.
  result.suggestions = result.matched === 0 && result.total > 0 ? suggestLoosenings(pool, f, dates) : []

  result.notes.push(TIMEZONE_NOTE, HOLIDAY_NOTE)
  if (clockChange) result.notes.push(CLOCK_CHANGE_NOTE)
  if (destinations.some((d) => d.station.timezone && d.station.timezone !== FEED_TIMEZONE)) {
    result.notes.push('Some destinations keep a different local clock than the Eastern times shown.')
  }
  // Decoration: if the lookup fails the trips still show, without delay lines.
  try {
    // The note is for the whole page, "More times" included: any Acela to choose from counts.
    const acela = !f.skipAcela && pool.some((p) => [...p.outTrains, ...p.backTrains].some((t) => t.route === 'Acela'))
    await addDelays(sql, result, acela)
  } catch (err) {
    console.error('trainDelays failed:', err)
    result.incomplete = true
  }
  return result
}

// B10: puts each leg's delay record on it (delays.js), all cards in one query.
// Out is measured where it arrives (the destination), back at the home station.
async function addDelays(sql, result, acela) {
  const legs = result.destinations.flatMap((d) =>
    [d.best, ...(d.pairs ?? [])].flatMap(({ out, back }) => [
      { leg: out, station: d.station.stop_id },
      { leg: back, station: result.from.stop_id },
    ]))
  const { delays, period, note } = await trainDelays(sql,
    legs.map(({ leg, station }) => ({ train: leg.train, station, arrive: leg.arrive })), { acela })
  legs.forEach(({ leg }, i) => { leg.delay = delays[i] })
  result.delayPeriod = period
  if (note) result.notes.push(note)
}
