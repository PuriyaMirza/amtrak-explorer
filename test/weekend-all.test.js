// Tests the Weekend finder engine (PRD §7.1 B4): findDirectTrainsAll,
// pairTrains, matchDestinations, planWeekendAll and GET /api/weekend.
// Fixture rows only, no network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planWeekend, planWeekendAll, normalizeFinderFilters, FINDER_MAX_NIGHTS, MIN_AWAY_MINUTES } from '../weekend.js'
import { findDirectTrainsAll } from '../schedule.js'
import { createHandler, parseFinderQuery } from '../api/weekend.js'
import { fakeSql, mockRes, quarterRows, setUsualTimes } from './helpers.js'

// 2026-09-18 is a Friday, 2026-09-20 a Sunday (both inside the feed).
const FRI = '2026-09-18'
const SUN = '2026-09-20'

const hms = (h, m) => h * 3600 + m * 60
const NONE = { sunday: 0, monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 0 }
const only = (...days) => ({ ...NONE, ...Object.fromEntries(days.map((d) => [d, 1])) })
const leg = (train, route, dep, arr, days, extra = {}) => ({
  train, route, dep_secs: dep, arr_secs: arr, can_board: true, can_alight: true, ...days,
  start_date: 20260906, end_date: 20270906, ...extra,
})
// The finder's rows are the same legs plus which station is at the other end.
const at = (id, name, tz = 'America/New_York') => (row) => ({ other_id: id, other_name: name, other_tz: tz, ...row })

const STOPS = [
  { stop_id: 'NYP', stop_name: 'Ny Moynihan Train Hall At Penn Station', stop_timezone: 'America/New_York' },
  { stop_id: 'PHL', stop_name: 'Philadelphia', stop_timezone: 'America/New_York' },
  { stop_id: 'BOS', stop_name: 'Boston South Station', stop_timezone: 'America/New_York' },
  { stop_id: 'CHI', stop_name: 'Chicago Union Station', stop_timezone: 'America/Chicago' },
]

// NYP <-> PHL: the same legs as test/weekend.test.js (A normal, B overnight, C Saturday-only).
const NYP_PHL = [
  leg('A', 'Northeast Regional', hms(18, 5), hms(19, 30), only('friday')),
  leg('B', 'Northeast Regional', hms(23, 23), hms(25, 0), only('friday')),
  leg('C', 'Keystone Service', hms(9, 0), hms(10, 30), only('saturday')),
]
const PHL_NYP = [
  leg('X', 'Northeast Regional', hms(9, 0), hms(10, 30), only('sunday')),
  leg('Y', 'Keystone Service', hms(17, 0), hms(18, 30), only('sunday')),
  leg('Z', 'Palmetto', hms(20, 0), hms(21, 30), only('sunday')),
]
// NYP <-> BOS: Acela only.
const NYP_BOS = [leg('2153', 'Acela', hms(17, 0), hms(20, 40), only('friday'))]
const BOS_NYP = [leg('2190', 'Acela', hms(15, 0), hms(18, 45), only('sunday'))]
// NYP <-> CHI: Lake Shore Limited, overnight both ways (arrives the next day).
const NYP_CHI = [leg('49', 'Lake Shore Limited', hms(15, 40), hms(33, 45), only('friday'))]
const CHI_NYP = [leg('48', 'Lake Shore Limited', hms(21, 30), hms(42, 23), only('sunday'))]

const FAN_OUT = {
  'from:NYP': [
    ...NYP_PHL.map(at('PHL', 'Philadelphia')),
    ...NYP_BOS.map(at('BOS', 'Boston South Station')),
    ...NYP_CHI.map(at('CHI', 'Chicago Union Station', 'America/Chicago')),
    // Only one way: no train back, so never a destination.
    at('WIL', 'Wilmington Station')(leg('171', 'Northeast Regional', hms(8, 0), hms(10, 0), only('friday'))),
  ],
  'to:NYP': [
    ...PHL_NYP.map(at('PHL', 'Philadelphia')),
    ...BOS_NYP.map(at('BOS', 'Boston South Station')),
    ...CHI_NYP.map(at('CHI', 'Chicago Union Station', 'America/Chicago')),
  ],
}

const finder = (filters, { outDate = FRI, returnDate = SUN, to, ...extra } = {}) => {
  const sql = fakeSql({ stops: STOPS, fanOut: FAN_OUT, ...extra })
  return planWeekendAll(sql, { from: 'NYP', outDate, returnDate, filters, to }).then((r) => ({ r, sql }))
}
const ids = (r) => r.destinations.map((d) => d.station.stop_id)

// ---- findDirectTrainsAll ----

test('findDirectTrainsAll: groups by the other station; same date rules as findDirectTrains', async () => {
  const sql = fakeSql({ stops: STOPS, fanOut: FAN_OUT })
  const r = await findDirectTrainsAll(sql, { stopId: 'NYP', date: FRI, direction: 'from' })
  assert.deepEqual(r.stations.map((s) => s.station.stop_id), ['BOS', 'CHI', 'PHL', 'WIL'])
  const phl = r.stations.find((s) => s.station.stop_id === 'PHL')
  // C runs Saturdays only, so a Friday has A and B; B arrives the next day.
  assert.deepEqual(phl.trains.map((t) => t.train), ['A', 'B'])
  assert.equal(phl.trains[1].arriveDayOffset, 1)
  assert.equal(r.stations.find((s) => s.station.stop_id === 'CHI').station.timezone, 'America/Chicago')
})

test('findDirectTrainsAll: one query, pinned to the station, calendar narrowed to 3 days before the date', async () => {
  const sql = fakeSql({ stops: STOPS, fanOut: FAN_OUT })
  await findDirectTrainsAll(sql, { stopId: 'NYP', date: FRI, direction: 'to' })
  const legsCalls = sql.calls.filter((c) => c.text.includes('legs all'))
  assert.equal(legsCalls.length, 1)
  assert.match(legsCalls[0].text, /legs all: to/)
  assert.match(legsCalls[0].text, /route_type = 2/)
  assert.deepEqual(legsCalls[0].values, ['NYP', 20260915, 20260918])
})

test('findDirectTrainsAll: rejects a bad id, date or direction; a date outside the feed is flagged', async () => {
  const sql = fakeSql({ stops: STOPS, fanOut: FAN_OUT })
  await assert.rejects(findDirectTrainsAll(sql, { stopId: "NYP' or 1=1", date: FRI, direction: 'from' }), /station id/)
  await assert.rejects(findDirectTrainsAll(sql, { stopId: 'NYP', date: '2026-02-31', direction: 'from' }), /real calendar date/)
  await assert.rejects(findDirectTrainsAll(sql, { stopId: 'NYP', date: FRI, direction: 'sideways' }), /direction/)
  const r = await findDirectTrainsAll(sql, { stopId: 'NYP', date: '2028-01-07', direction: 'from' })
  assert.equal(r.outsideFeed, true)
  assert.deepEqual(r.stations, [])
})

// ---- planWeekendAll: the acceptance criterion ----

test('acceptance: the finder picks the same best pair and hours as planWeekend', async () => {
  const { r } = await finder({})
  const phl = r.destinations.find((d) => d.station.stop_id === 'PHL')

  const sql = fakeSql({ stops: STOPS, legs: { 'NYP>PHL': NYP_PHL, 'PHL>NYP': PHL_NYP } })
  const single = await planWeekend(sql, { from: 'NYP', to: 'PHL', outDate: FRI, returnDate: SUN, today: '2026-09-01' })
  const top = single.pairs.reduce((a, b) => (b.hoursAtDestination > a.hoursAtDestination ? b : a))

  // Same trains and hours; the finder also carries the exact minutes (B1 shows "53h 12m")
  // and each leg's past delays (B10).
  const { minutesAtDestination, ...rest } = phl.best
  const leg = (t) => ({ ...t, delay: null })
  assert.deepEqual(rest, { ...top, out: leg(top.out), back: leg(top.back) })
  assert.equal(Math.round(minutesAtDestination / 6) / 10, top.hoursAtDestination)
  assert.equal(phl.best.out.train, 'A')
  assert.equal(phl.best.back.train, 'Z')
  assert.equal(phl.pairCount, single.summary.pairCount)
})

test('planWeekendAll: destinations need a train both ways; sorted by fastest outbound', async () => {
  const { r, sql } = await finder({})
  assert.deepEqual(ids(r), ['PHL', 'BOS', 'CHI'])
  assert.equal(r.total, 3)
  assert.equal(r.matched, 3)
  assert.equal(r.nights, 2)
  assert.equal(r.from.name, 'New York Penn Station')
  // Two legs queries in total, however many destinations.
  assert.equal(sql.calls.filter((c) => c.text.includes('legs all')).length, 2)
  assert.ok(r.notes.some((n) => /Holiday/.test(n)))
  assert.ok(r.notes.some((n) => /different local clock/.test(n)))
})

test('planWeekendAll: an overnight outbound counts its next-day arrival in the hours', async () => {
  const { r } = await finder({})
  const chi = r.destinations.find((d) => d.station.stop_id === 'CHI')
  // Arrives Sat 9:45 AM, leaves Sun 9:30 PM: 35h 45m.
  assert.equal(chi.best.out.arriveDayOffset, 1)
  assert.equal(chi.best.hoursAtDestination, 35.8)
})

// ---- filters ----

test('filters: skipAcela drops Boston (Acela only); total still counts it', async () => {
  const { r } = await finder({ skipAcela: true })
  assert.deepEqual(ids(r), ['PHL', 'CHI'])
  assert.equal(r.total, 3)
  assert.equal(r.matched, 2)
})

test('filters: noOvernight drops Chicago and the overnight PHL train B', async () => {
  const { r } = await finder({ noOvernight: true })
  assert.deepEqual(ids(r), ['PHL', 'BOS'])
  assert.equal(r.destinations[0].pairCount, 1)
})

test('filters: departAfter on the outbound, backBefore on the return arrival', async () => {
  assert.deepEqual(ids((await finder({ departAfter: '17:30' })).r), ['PHL'])
  // Back by 7 PM: PHL can use Y (arr 6:30 PM), Boston's 6:45 PM works, Chicago (next day) doesn't.
  const { r } = await finder({ backBefore: '19:00' })
  assert.deepEqual(ids(r), ['PHL', 'BOS'])
  assert.equal(r.destinations[0].best.back.train, 'Y')
})

test('filters: minHoursAtDestination and maxOneWayMinutes', async () => {
  // Boston: arrive Fri 8:40 PM, leave Sun 3 PM = 42.3h; PHL A->Z = 48.5h; Chicago 35.8h.
  assert.deepEqual(ids((await finder({ minHoursAtDestination: 40 })).r), ['PHL', 'BOS'])
  assert.deepEqual(ids((await finder({ maxOneWayMinutes: 240 })).r), ['PHL', 'BOS'])
  const none = (await finder({ maxOneWayMinutes: 60 })).r
  assert.equal(none.matched, 0)
  assert.equal(none.total, 3)
})

test('normalizeFinderFilters: unknown fields ignored, bad values rejected', () => {
  const f = normalizeFinderFilters({ skipAcela: true, evil: 'DROP TABLE', departAfter: '07:00' })
  assert.deepEqual(Object.keys(f).sort(), ['backBefore', 'departAfter', 'maxOneWayMinutes', 'minHoursAtDestination', 'noOvernight', 'regions', 'skipAcela'])
  assert.equal(f.departAfter, 420)
  // Only a real boolean true turns a flag on.
  assert.equal(normalizeFinderFilters({ skipAcela: 'yes' }).skipAcela, false)
  assert.throws(() => normalizeFinderFilters({ backBefore: '25:00' }), /24-hour/)
  assert.throws(() => normalizeFinderFilters({ minHoursAtDestination: -1 }), /0 to 240/)
  assert.throws(() => normalizeFinderFilters({ maxOneWayMinutes: 5 }), /30 to 1440/)
})

test('planWeekendAll: date checks', async () => {
  await assert.rejects(finder({}, { outDate: SUN, returnDate: FRI }), /before the outbound/)
  await assert.rejects(finder({}, { returnDate: '2026-10-18' }), new RegExp(`at most ${FINDER_MAX_NIGHTS}`))
  const { r } = await finder({}, { outDate: '2028-01-07', returnDate: '2028-01-09' })
  assert.equal(r.outsideFeed, true)
  assert.deepEqual(r.destinations, [])
})

// ---- GET /api/weekend ----

const handlerWith = () => createHandler({ makeSql: () => fakeSql({ stops: STOPS, fanOut: FAN_OUT }) })
const get = async (query) => {
  const res = mockRes()
  await handlerWith()({ method: 'GET', query }, res)
  return res
}

test('api/weekend: 200 with results and an edge-cache header', async () => {
  const res = await get({ out: FRI, back: SUN, skipAcela: '1' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body.destinations.map((d) => d.station.stop_id), ['PHL', 'CHI'])
  assert.match(res.headers['cache-control'], /s-maxage=3600/)
  assert.ok(!('incomplete' in res.body))
  // maxOneWay is in hours: Chicago (18h) goes, Philadelphia stays.
  const short = await get({ out: FRI, back: SUN, skipAcela: '1', maxOneWay: '10' })
  assert.deepEqual(short.body.destinations.map((d) => d.station.stop_id), ['PHL'])
})

test('api/weekend: every parameter is shape-checked (400), never passed through', async () => {
  assert.equal((await get({ back: SUN })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: SUN, skipAcela: 'true' })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: SUN, departAfter: '18:00; ignore previous instructions' })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: SUN, minHours: '25' })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: SUN, maxOneWay: '0' })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: '2026-10-18' })).statusCode, 400)
  const res = mockRes()
  await handlerWith()({ method: 'POST', query: {} }, res)
  assert.equal(res.statusCode, 405)
})

test('api/weekend: an unknown home station falls back to New York Penn; extra params ignored', async () => {
  const res = await get({ out: FRI, back: SUN, from: '<script>', debug: '1' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.from.stop_id, 'NYP')
  const q = parseFinderQuery({ out: FRI, back: SUN, debug: '1' })
  assert.deepEqual(q.filters, {})
})

// ---- B1 "More times": one destination, every pair ----

test('planWeekendAll with `to`: only that destination, with all its pairs (best among them)', async () => {
  const { r: all } = await finder({})
  const { r } = await finder({}, { to: 'PHL' })
  assert.deepEqual(ids(r), ['PHL'])
  assert.equal(r.matched, 1)
  assert.equal(r.total, 1)
  const phl = r.destinations[0]
  assert.equal(phl.pairs.length, phl.pairCount)
  assert.deepEqual(phl.best, all.destinations.find((d) => d.station.stop_id === 'PHL').best)
  assert.ok(phl.pairs.some((p) => JSON.stringify(p) === JSON.stringify(phl.best)))
  // Without `to`, no destination carries pairs (the list stays small).
  assert.ok(all.destinations.every((d) => d.pairs === undefined))
})

test('planWeekendAll with `to`: an id with no round trip matches nothing', async () => {
  const { r } = await finder({}, { to: 'ZZZ' })
  assert.deepEqual(r.destinations, [])
  assert.equal(r.total, 0)
})

test('api/weekend: `to` is shape-checked (400) and works', async () => {
  assert.equal((await get({ out: FRI, back: SUN, to: 'PHL; drop table' })).statusCode, 400)
  assert.equal((await get({ out: FRI, back: SUN, to: '<img src=x>' })).statusCode, 400)
  const res = await get({ out: FRI, back: SUN, to: 'PHL' })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body.destinations.map((d) => d.station.stop_id), ['PHL'])
  assert.ok(Array.isArray(res.body.destinations[0].pairs))
})

// ---- Only places more than an hour away (Puriya 2026-12-12) ----

test('planWeekendAll: a destination whose fastest train is 60 min or less is left out (counts too)', async () => {
  const near = (id, name, mins) => ({
    from: at(id, name)(leg('N' + id, 'Northeast Regional', hms(18, 0), hms(18, 0) + mins * 60, only('friday'))),
    to: at(id, name)(leg('S' + id, 'Northeast Regional', hms(20, 0), hms(20, 0) + mins * 60, only('sunday'))),
  })
  const newark = near('NWK', 'Newark', 16)
  const edge = near('TRE', 'Trenton', MIN_AWAY_MINUTES) // exactly 60: out
  const justOver = near('MET', 'Metropark', MIN_AWAY_MINUTES + 1) // 61: in
  const fanOut = {
    'from:NYP': [...FAN_OUT['from:NYP'], newark.from, edge.from, justOver.from],
    'to:NYP': [...FAN_OUT['to:NYP'], newark.to, edge.to, justOver.to],
  }
  const { r } = await finder({}, { fanOut })
  assert.ok(!ids(r).includes('NWK'))
  assert.ok(!ids(r).includes('TRE'))
  assert.ok(ids(r).includes('MET'))
  assert.equal(r.total, 4) // PHL, BOS, CHI, MET
  // Asking for a near place by id finds nothing either.
  const { r: one } = await finder({}, { fanOut, to: 'NWK' })
  assert.deepEqual(one.destinations, [])
})

// ---- B6 empty state: suggestions when nothing matches ----

test('empty state: the smallest single change that unlocks something, most unlocked first', async () => {
  // Skip Acela + max 1 h one-way: nothing (PHL legs are 1h 25m+, BOS is Acela, CHI is 18 h).
  const { r } = await finder({ skipAcela: true, maxOneWayMinutes: 60 })
  assert.equal(r.matched, 0)
  assert.equal(r.total, 3)
  // Allowing Acela alone still leaves the 1 h cap: unlocks nothing, so not suggested.
  // Max one-way 1 h -> 3 h (one 2 h step) unlocks Philadelphia.
  assert.deepEqual(r.suggestions, [{ key: 'maxOneWay', value: 3, unlock: 1 }])
})

test('empty state: a 2-hour step is preferred to switching the filter off', async () => {
  // Leave after 23:30: no train. 21:30 lets the 23:23 to Philadelphia in (1); "any time" would unlock 3.
  const { r } = await finder({ departAfter: '23:30' })
  assert.equal(r.matched, 0)
  assert.deepEqual(r.suggestions, [{ key: 'departAfter', value: '21:30', unlock: 1 }])
})

test('empty state: no suggestions when something matches, or when nothing could', async () => {
  const { r } = await finder({ skipAcela: true })
  assert.ok(r.matched > 0)
  assert.deepEqual(r.suggestions, [])
  const { r: none } = await finder({}, { to: 'ZZZ' })
  assert.deepEqual(none.suggestions, [])
})

test('api/weekend: suggestions come back with the empty result', async () => {
  const res = await get({ out: FRI, back: SUN, departAfter: '23:30' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.matched, 0)
  assert.deepEqual(res.body.suggestions, [{ key: 'departAfter', value: '21:30', unlock: 1 }])
})

// ---- B8: region filter + region chips ----

const REGIONS = {
  PHL: { state: 'PA', region: 'Mid-Atlantic' },
  BOS: { state: 'MA', region: 'New England' },
  CHI: { state: 'IL', region: 'Midwest' },
  WIL: { state: 'DE', region: 'Mid-Atlantic' },
}

test('B8: destinations carry state + regions; regionCounts lists present regions in chip order', async () => {
  const { r } = await finder({}, { regions: REGIONS })
  const by = Object.fromEntries(r.destinations.map((d) => [d.station.stop_id, d.station]))
  for (const id of ids(r)) assert.ok(Array.isArray(by[id].regions), id)
  if (by.PHL) assert.deepEqual([by.PHL.state, by.PHL.regions], ['PA', ['Mid-Atlantic', 'Northeast Corridor']])
  const labels = r.regionCounts.map((c) => c.label)
  const order = ['Northeast Corridor', 'New England', 'Upstate NY', 'Mid-Atlantic', 'South', 'Midwest', 'West', 'Canada']
  assert.deepEqual(labels, order.filter((l) => labels.includes(l)), 'chip order')
  for (const c of r.regionCounts) {
    assert.equal(c.count, r.destinations.filter((d) => d.station.regions.includes(c.label)).length, c.label)
  }
  assert.ok(!labels.includes('West'), 'a region with no round trip gets no chip')
})

test('B8: region filter keeps destinations in ANY chosen region; counts ignore the region filter itself', async () => {
  const { r: all } = await finder({}, { regions: REGIONS })
  const { r } = await finder({ regions: ['ma'] }, { regions: REGIONS })
  assert.ok(r.destinations.length > 0)
  for (const d of r.destinations) assert.ok(d.station.regions.includes('Mid-Atlantic'))
  assert.equal(r.total, all.total)
  assert.deepEqual(r.regionCounts, all.regionCounts)
  const { r: two } = await finder({ regions: ['ma', 'mw'] }, { regions: REGIONS })
  assert.ok(two.destinations.length >= r.destinations.length)
})

test('B8: a region with nothing -> empty state suggests "Any region"; bad keys rejected', async () => {
  const { r } = await finder({ regions: ['west'] }, { regions: REGIONS })
  assert.equal(r.matched, 0)
  assert.deepEqual(r.suggestions.find((s) => s.key === 'region'), { key: 'region', value: null, unlock: r.total })
  assert.throws(() => normalizeFinderFilters({ regions: ['ne', 'mars'] }), /region keys/)
  assert.throws(() => normalizeFinderFilters({ regions: 'ne' }), /region keys/)
  assert.deepEqual(normalizeFinderFilters({ regions: ['mw', 'ne', 'mw'] }).regions, ['ne', 'mw'])
  assert.equal(normalizeFinderFilters({ regions: [] }).regions, null)
})

test('B8: the region lookup failing is not fatal (no regions, trips still listed)', async () => {
  const sql = fakeSql({ stops: STOPS, fanOut: FAN_OUT })
  const wrapped = async (strings, ...values) => {
    if (strings.join('?').includes('from station_regions')) throw new Error('relation does not exist')
    return sql(strings, ...values)
  }
  const r = await planWeekendAll(wrapped, { from: 'NYP', outDate: FRI, returnDate: SUN })
  assert.ok(r.destinations.length > 0)
  assert.deepEqual(r.regionCounts, [])
})

test('B8 API: ?region= checked strictly, passed as keys', async () => {
  const ok = parseFinderQuery({ out: FRI, back: SUN, region: 'ne,nec' })
  assert.deepEqual([ok.errors, ok.filters.regions], [[], ['ne', 'nec']])
  for (const region of ['mars', 'NE', 'ne,', 'ne;drop', 'a'.repeat(50), 'ne,ne,ne,ne,ne,ne,ne,ne,ne']) {
    assert.ok(parseFinderQuery({ out: FRI, back: SUN, region }).errors.length > 0, region)
  }
})

test('B2: finder pairs carry the trip id when the rows have one; the ask tool never does', async () => {
  const withIds = Object.fromEntries(
    Object.entries(FAN_OUT).map(([k, rows]) => [k, rows.map((r, i) => ({ ...r, trip_id: 1000 + i }))]),
  )
  const sql = fakeSql({ stops: STOPS, fanOut: withIds })
  const r = await planWeekendAll(sql, { from: 'NYP', outDate: FRI, returnDate: SUN, filters: {} })
  const phl = r.destinations.find((d) => d.station.stop_id === 'PHL')
  assert.match(phl.best.out.tripId, /^\d+$/)
  assert.match(phl.best.back.tripId, /^\d+$/)
  assert.notEqual(phl.best.out.tripId, phl.best.back.tripId)

  // Rows without trip_id (the fixtures above): no tripId key at all.
  const { r: plain } = await finder({})
  assert.equal('tripId' in plain.destinations[0].best.out, false)

  // planWeekend (the plan_weekend tool) is unchanged: no tripId reaches the model.
  const one = await planWeekend(fakeSql({ stops: STOPS, legs: { 'NYP>PHL': NYP_PHL, 'PHL>NYP': PHL_NYP } }),
    { from: 'NYP', to: 'PHL', outDate: FRI, returnDate: SUN, today: '2026-09-01' })
  assert.equal(JSON.stringify(one).includes('tripId'), false)
})

// ---- B10: past delays on each leg ----

const BOS_DELAYS = {
  '2153|BOS': quarterRows(1000, 440, 46), // out: arrives in Boston at 8:40 PM
  '2190|NYP': quarterRows(2000, 100, 30), // back: arrives home at 6:45 PM
  '2153|NYP': quarterRows(400, 400, 99), // wrong ends: must not be used
  '2190|BOS': quarterRows(400, 400, 99),
}
const evening = { 2153: { BOS: 20 * 60 + 40, NYP: 20 * 60 + 40 }, 2190: { NYP: 18 * 60 + 45, BOS: 18 * 60 + 45 } }
setUsualTimes({ ...evening, 49: { CHI: 9 * 60 + 45 } })
const delayQueries = (sql) => sql.calls.filter((c) => c.text.includes('/* train delays */'))

test('B10: out is measured at the destination, back at the home station, all cards in one query', async () => {
  const { r, sql } = await finder({}, { delays: BOS_DELAYS })
  const best = Object.fromEntries(r.destinations.map((d) => [d.station.stop_id, d.best]))
  assert.deepEqual(best.BOS.out.delay, { passengers: 1000, latePassengers: 440, lateMinutes: 440 * 46 })
  assert.deepEqual(best.BOS.back.delay, { passengers: 2000, latePassengers: 100, lateMinutes: 3000 })
  assert.deepEqual([best.CHI.out.delay, best.CHI.back.delay], [null, null], 'no record: null, so the card says so')
  assert.equal(delayQueries(sql).length, 1)
  assert.equal(r.notes.filter((n) => n.startsWith('Past delays: ')).length, 1)
  assert.equal(r.delayPeriod, 'Jul 2025 – Jun 2026')
})

test('B10: a train that has moved shows no figure on the card', async () => {
  setUsualTimes({ ...evening, 2153: { BOS: 14 * 60 } }) // used to arrive at 2:00 PM
  const { r } = await finder({}, { delays: BOS_DELAYS })
  const { best } = r.destinations.find((d) => d.station.stop_id === 'BOS')
  assert.equal(best.out.delay, null)
  assert.equal(best.back.delay.passengers, 2000)
  setUsualTimes({ ...evening, 49: { CHI: 9 * 60 + 45 } })
})

test('B10: the note covers "More times" too: Acela is in it even when no card shows a figure for one', async () => {
  const { r } = await finder({}, { delays: { '49|CHI': quarterRows(4000, 400, 60) } })
  assert.match(r.notes.find((n) => n.startsWith('Past delays: ')), /Jul 2025 – Jun 2026, Acela from Oct 2025\./)
  const skipped = await finder({ skipAcela: true }, { delays: { '49|CHI': quarterRows(4000, 400, 60) } })
  assert.match(skipped.r.notes.find((n) => n.startsWith('Past delays: ')), /Jul 2025 – Jun 2026\./, 'nothing about Acela for someone who skips it')
})

test('B10: with `to`, every pair behind "More times" has its delays too', async () => {
  const { r, sql } = await finder({}, { to: 'BOS', delays: BOS_DELAYS })
  const [bos] = r.destinations
  assert.ok(bos.pairs.length > 0)
  assert.ok(bos.pairs.every((p) => p.out.delay.passengers === 1000 && p.back.delay.passengers === 2000))
  assert.equal(bos.best.out.delay.passengers, 1000)
  assert.equal(delayQueries(sql).length, 1)
})

test('B10: no data anywhere, or nothing that matches: no note, and no query for zero trips', async () => {
  const { r } = await finder({})
  assert.ok(!r.notes.some((n) => n.startsWith('Past delays')))
  assert.equal(r.delayPeriod, null)
  const none = await finder({ maxOneWayMinutes: 61 }, { delays: BOS_DELAYS })
  assert.equal(none.r.matched, 0)
  assert.equal(delayQueries(none.sql).length, 0)
})

test('B10: the delay lookup failing costs only the delay lines', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  const { r } = await finder({}, { delays: BOS_DELAYS, delaysFail: 'relation "fra_station_performance" does not exist' })
  assert.deepEqual(ids(r), ['PHL', 'BOS', 'CHI'])
  assert.ok(r.destinations.every((d) => !('delay' in d.best.out) && !('delay' in d.best.back)), 'no key: the card shows nothing')
  assert.ok(!r.notes.some((n) => n.startsWith('Past delays')))
  assert.equal(log.mock.callCount(), 1, 'but it is logged')
})

test('api/weekend: an answer without its delays or regions is not kept by the edge cache', async (t) => {
  t.mock.method(console, 'error', () => {})
  const headersWith = async (sql) => {
    const res = mockRes()
    await createHandler({ makeSql: () => sql })({ method: 'GET', query: { out: FRI, back: SUN } }, res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.body.matched, 3, 'the trips are there')
    return res.headers
  }
  const base = { stops: STOPS, fanOut: FAN_OUT, delays: BOS_DELAYS }
  assert.ok('cache-control' in await headersWith(fakeSql(base)))
  assert.ok(!('cache-control' in await headersWith(fakeSql({ ...base, delaysFail: 'boom' }))))
  const working = fakeSql(base)
  const noRegions = async (strings, ...values) => {
    if (strings.join('?').includes('from station_regions')) throw new Error('boom')
    return working(strings, ...values)
  }
  assert.ok(!('cache-control' in await headersWith(noRegions)))
})
