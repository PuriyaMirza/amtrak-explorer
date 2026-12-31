// Tests delays.js (PRD §7.1 B10): which rows count, when there is enough data, and Route
// Search's day summary. Fixture rows only, no network. The query itself is checked
// against the database by scripts/check-delays.js.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { trainDelays, dayDelays, BAD_ROWS, COUPLED_WITH, MIN_QUARTERS, MIN_PASSENGERS } from '../delays.js'
import { delayFigures } from '../delay-text.js'
import { fakeSql, quarterRows, setUsualTimes, QUARTERS } from './helpers.js'

// The FRA's own rows for arrivals at Boston, July 2025 to June 2026 (Acela from October).
const rows = (...list) => list.map(([quarter, passengers, late_passengers, avg_minutes]) => ({ quarter, passengers, late_passengers, avg_minutes }))
const [JUL, OCT, JAN, APR] = QUARTERS
const BOS = {
  '2150|BOS': rows([OCT, 6988, 1966, 50], [JAN, 4327, 3698, 52], [APR, 8816, 3294, 36]),
  '172|BOS': rows([JUL, 15860, 6301, 47], [OCT, 15779, 6076, 44], [JAN, 8932, 3149, 37], [APR, 17208, 4615, 38]),
  '86|BOS': rows([JUL, 14420, 10878, 45], [OCT, 12740, 6566, 37], [JAN, 8412, 4445, 38], [APR, 14398, 9805, 52]),
  '176|BOS': rows([JUL, 6450, 775, 74], [OCT, 6352, 409, 24], [JAN, 4414, 431, 52], [APR, 9314, 990, 38]),
  '184|BOS': rows([JUL, 10690, 812, 41], [OCT, 10497, 1837, 40], [JAN, 6892, 1175, 66], [APR, 11922, 1211, 204]),
}
const at = (h, m = 0) => h * 60 + m
const TIMES = {
  2150: { BOS: at(11, 44) }, 172: { BOS: at(15, 28) }, 86: { BOS: at(16, 52), NYP: at(12, 20) }, 176: { BOS: at(23, 50) }, 184: { BOS: at(21, 36) },
  66: { BOS: at(34, 5) }, // the feed's 34:05 = 10:05 AM the next day
}
setUsualTimes(TIMES)
const ARRIVE = { 2150: '11:44 AM', 172: '3:28 PM', 86: '4:52 PM', 176: '11:50 PM', 184: '9:36 PM', 66: '10:05 AM' }
const toBoston = (...trains) => trains.map((train) => ({ train, station: 'BOS', arrive: ARRIVE[train] ?? '12:00 PM' }))
const delayQueries = (sql) => sql.calls.filter((c) => c.text.includes('/* train delays */'))
const shares = ({ delays }) => delays.map((d) => d && delayFigures(d).share)

// ---- trainDelays ----

test('trainDelays: the quarters added up, one answer per arrival, in the same order', async () => {
  const sql = fakeSql({ delays: { ...BOS, '86|NYP': quarterRows(1000, 200, 20) } })
  const { delays } = await trainDelays(sql, [...toBoston('86', '2150', '2151', '86'), { train: '86', station: 'NYP', arrive: '12:20 PM' }])
  const late86 = { passengers: 49970, latePassengers: 31694, lateMinutes: 10878 * 45 + 6566 * 37 + 4445 * 38 + 9805 * 52 }
  assert.deepEqual(delays, [
    late86,
    { passengers: 20131, latePassengers: 8958, lateMinutes: 1966 * 50 + 3698 * 52 + 3294 * 36 }, // weighted, not (50 + 52 + 36) / 3
    null,
    late86,
    { passengers: 1000, latePassengers: 200, lateMinutes: 4000 },
  ])
})

test('trainDelays: one query, asking for each train and station once', async () => {
  const sql = fakeSql({ delays: BOS })
  await trainDelays(sql, [...toBoston('86', '2150', '86'), { train: '86', station: 'NYP', arrive: '12:20 PM' }])
  assert.equal(sql.calls.length, 1)
  assert.deepEqual(sql.calls[0].values, [[86, 2150, 86], ['BOS', 'BOS', 'NYP']])
})

test('trainDelays: the query takes the newest four quarters and only the 15-minute rows', async () => {
  const sql = fakeSql({ delays: BOS })
  await trainDelays(sql, toBoston('2150'))
  const { text } = sql.calls[0]
  assert.match(text, /late_after_minutes = 15/, 'Acela used 10 minutes until Sep 2025: those rows count more people as late')
  assert.match(text, /quarter_start > \(select max\(quarter_start\) - interval '1 year'/)
  assert.doesNotMatch(text, /2150|BOS/, 'values are bound, never part of the SQL')
})

test('trainDelays: a train or station we know nothing about is not looked up', async () => {
  const sql = fakeSql({ delays: BOS })
  const odd = ['A', '', null, undefined, '1 or 1=1', '-5', '9999', '__proto__', 'constructor'].map((train) => ({ train, station: 'BOS', arrive: '11:44 AM' }))
  const more = ["BOS'; drop table events; --", 'constructor', undefined].map((station) => ({ train: '2150', station, arrive: '11:44 AM' }))
  assert.deepEqual(await trainDelays(sql, [...odd, ...more]), { delays: Array(12).fill(null), period: null, note: null })
  assert.deepEqual(await trainDelays(sql, []), { delays: [], period: null, note: null })
  assert.equal(sql.calls.length, 0, 'nothing to ask for: no query at all')
})

test('trainDelays: too little data is null, exactly at the limits is not', async () => {
  setUsualTimes({ 1: { X: 600 }, 2: { X: 600 }, 3: { X: 600 } })
  const two = QUARTERS.slice(0, MIN_QUARTERS)
  const delays = {
    '1|X': quarterRows(MIN_PASSENGERS, 50, 20, two),
    '2|X': quarterRows(MIN_PASSENGERS - 2, 50, 20, two),
    '3|X': quarterRows(9000, 50, 20, [APR]), // busy, but a single quarter
  }
  const r = await trainDelays(fakeSql({ delays }), ['1', '2', '3'].map((train) => ({ train, station: 'X', arrive: '10:00 AM' })))
  assert.deepEqual(r.delays, [{ passengers: 100, latePassengers: 50, lateMinutes: 1000 }, null, null])
  setUsualTimes(TIMES)
})

test('trainDelays: a train that has moved by an hour or more has no record of its own', async () => {
  const shareAt = async (train, arrive) => shares(await trainDelays(fakeSql({ delays: { ...BOS, '66|BOS': quarterRows(1000, 180, 47) } }), [{ train, station: 'BOS', arrive }]))[0]
  assert.equal(await shareAt('2150', '11:44 AM'), '44%')
  assert.equal(await shareAt('2150', '12:43 PM'), '44%', '59 minutes later')
  assert.equal(await shareAt('2150', '12:44 PM'), null, 'an hour later')
  assert.equal(await shareAt('2150', '10:44 AM'), null, 'an hour earlier')
  assert.equal(await shareAt('2150', '3:56 PM'), null, 'October 12 to 16, 2026: four hours later')
  assert.equal(await shareAt('176', '12:10 AM'), '10%', 'usually 11:50 PM: 20 minutes, not 23 hours')
  assert.equal(await shareAt('66', '10:05 AM'), '18%', 'the feed writes this arrival as 34:05')
  assert.equal(await shareAt('2150', 'soon'), null)
  // Train 5 reaches Emeryville on its third day: 72:10 in the feed
  setUsualTimes({ 5: { EMY: at(72, 10) } })
  const emeryville = async (arrive) => shares(await trainDelays(fakeSql({ delays: { '5|EMY': quarterRows(1000, 300, 50) } }), [{ train: '5', station: 'EMY', arrive }]))[0]
  assert.deepEqual([await emeryville('12:10 AM'), await emeryville('11:30 PM'), await emeryville('8:00 PM')], ['30%', '30%', null])
  setUsualTimes(TIMES)
})

test('trainDelays: Arizona stops, an hour too late in the winter timetable, keep their record', async () => {
  const arizona = ['BEN', 'FLG', 'KNG', 'MRC', 'TUS', 'WLO', 'YUM']
  const stops = [...arizona, 'ABQ'] // Albuquerque is right all year
  setUsualTimes({ 3: Object.fromEntries(stops.map((s) => [s, at(22, 49)])) })
  const delays = Object.fromEntries(stops.map((s) => [`3|${s}`, quarterRows(1000, 900, 120)]))
  const share = async (station, arrive) => shares(await trainDelays(fakeSql({ delays }), [{ train: '3', station, arrive }]))[0]
  for (const station of arizona) {
    assert.equal(await share(station, '11:09 PM'), '90%', `${station} in October`)
    assert.equal(await share(station, '12:09 AM'), '90%', `${station} in January: 80 minutes later in the file`)
    assert.equal(await share(station, '12:49 AM'), null, `${station}: two hours later is a move`)
    assert.equal(await share(station, '9:40 PM'), null, `${station}: and so is more than an hour earlier`)
  }
  assert.equal(await share('ABQ', '11:09 PM'), '90%')
  assert.equal(await share('ABQ', '12:09 AM'), null, 'elsewhere 80 minutes is a move')
  setUsualTimes(TIMES)
})

test('trainDelays: rows of the file that cannot be right are left out', async () => {
  const { delays: [d184] } = await trainDelays(fakeSql({ delays: BOS }), toBoston('184'))
  assert.deepEqual(d184, { passengers: 28079, latePassengers: 3824, lateMinutes: 812 * 41 + 1837 * 40 + 1175 * 66 }, 'without April to June 2026: 204 min')
  for (const key of BAD_ROWS) assert.match(key, /^\d+\|[A-Z]{3}\|\d{4}-(01|04|07|10)-01$/)
})

test('trainDelays: a coupled train uses its main train where it has no record of its own', async () => {
  const all = Object.entries(COUPLED_WITH).flatMap(([train, mains]) => [train, ...mains])
  setUsualTimes(Object.fromEntries(all.map((train) => [train, { X: 600 }])))
  const passengersOf = async (train, delays) => (await trainDelays(fakeSql({ delays }), [{ train, station: 'X', arrive: '10:00 AM' }])).delays[0]?.passengers
  for (const [train, main] of [['448', 48], ['449', 49], ['27', 7], ['28', 8], ['421', 21], ['421', 1], ['422', 2], ['422', 22]]) {
    assert.equal(await passengersOf(train, { [`${main}|X`]: quarterRows(4000, 40, 20) }), 4000, `${train} is counted under ${main}`)
  }
  const both = { '448|X': quarterRows(800, 40, 20), '48|X': quarterRows(4000, 40, 20) }
  assert.equal(await passengersOf('448', both), 800, 'its own number comes first')
  assert.equal(await passengersOf('48', both), 4000, 'never the other way round')
  setUsualTimes(TIMES)
})

test('trainDelays: the period and the note say what the figures cover, and only when there are some', async () => {
  const textFor = async (options, ...trains) => {
    const { period, note } = await trainDelays(fakeSql({ delays: BOS }), toBoston(...trains), options)
    return [period, note]
  }
  const rest = '. All days of the week together. A train that has moved by an hour or more since then shows no figure.'
  assert.deepEqual(await textFor({ acela: true }, '86', '2150'), ['Jul 2025 – Jun 2026', `Past delays: US federal railroad data (FRA), Jul 2025 – Jun 2026, Acela from Oct 2025${rest}`])
  assert.deepEqual(await textFor({}, '86'), ['Jul 2025 – Jun 2026', `Past delays: US federal railroad data (FRA), Jul 2025 – Jun 2026${rest}`])
  assert.deepEqual(await textFor({ acela: true }, '2150'), ['Oct 2025 – Jun 2026', `Past delays: US federal railroad data (FRA), Oct 2025 – Jun 2026${rest}`], 'only Acelas: the period says it')
  assert.deepEqual(await textFor({ acela: true }, '66'), [null, null], 'no rows')
})

// ---- dayDelays (Route Search) ----

const day = (...trains) => trains.map(([train, depart, route = 'Northeast Regional']) => ({ train, depart, arrive: ARRIVE[train] ?? '10:00 AM', route, duration: '4h 00m' }))

test('dayDelays: every train in order, the day added up, the two extremes', async () => {
  const trains = day(['2150', '7:57 AM', 'Acela'], ['172', '11:00 AM'], ['86', '12:37 PM'], ['2158', '4:04 PM', 'Acela'], ['176', '7:12 PM'])
  const sql = fakeSql({ delays: BOS })
  const d = await dayDelays(sql, trains, 'BOS')
  assert.equal(delayQueries(sql).length, 1)
  assert.deepEqual(d.trains.map((t) => [t.train, t.depart, t.route, t.delay && delayFigures(t.delay).share]), [
    ['2150', '7:57 AM', 'Acela', '44%'], ['172', '11:00 AM', 'Northeast Regional', '35%'],
    ['86', '12:37 PM', 'Northeast Regional', '63%'], ['2158', '4:04 PM', 'Acela', null], ['176', '7:12 PM', 'Northeast Regional', '10%'],
  ])
  assert.equal(d.overall.passengers, 20131 + 57779 + 49970 + 26530)
  assert.equal(d.overall.latePassengers, 8958 + 20141 + 31694 + 2605)
  assert.deepEqual(delayFigures(d.overall), { share: '41%', by: '44 min' })
  assert.deepEqual([d.least.train, d.most.train], ['176', '86'])
  assert.match(d.note, /^Past delays: .*Acela from Oct 2025/)
})

test('dayDelays: no extremes with fewer than 3 records, or when both would read the same', async () => {
  const two = await dayDelays(fakeSql({ delays: BOS }), day(['86', '1:00 PM'], ['176', '2:00 PM'], ['2158', '3:00 PM']), 'BOS')
  assert.deepEqual([two.least, two.most], [null, null])
  assert.doesNotMatch(two.note, /Acela/, 'none on the list')
  setUsualTimes({ 1: { X: 600 }, 2: { X: 600 }, 3: { X: 600 } })
  const same = { '1|X': quarterRows(4000, 800, 20), '2|X': quarterRows(4000, 804, 20), '3|X': quarterRows(4000, 816, 20) } // all 20%
  const flat = await dayDelays(fakeSql({ delays: same }), day(['1', '1:00 PM'], ['2', '2:00 PM'], ['3', '3:00 PM']), 'X')
  assert.deepEqual([flat.least, flat.most], [null, null])
  assert.equal(delayFigures(flat.overall).share, '20%')
  setUsualTimes(TIMES)
})

test('dayDelays: a tie goes to the earlier departure', async () => {
  setUsualTimes({ 1: { X: 600 }, 2: { X: 600 }, 3: { X: 600 }, 4: { X: 600 } })
  const delays = { '1|X': quarterRows(400, 200, 20), '2|X': quarterRows(800, 400, 20), '3|X': quarterRows(400, 40, 20), '4|X': quarterRows(800, 80, 20) }
  const d = await dayDelays(fakeSql({ delays }), day(['1', '1:00 PM'], ['2', '2:00 PM'], ['3', '3:00 PM'], ['4', '4:00 PM']), 'X')
  assert.deepEqual([d.most.train, d.least.train], ['1', '3'])
  setUsualTimes(TIMES)
})

test('dayDelays: two trains that share one record count it once', async () => {
  setUsualTimes({ 49: { CHI: 600 }, 449: { CHI: 600 } })
  const d = await dayDelays(fakeSql({ delays: { '49|CHI': quarterRows(1000, 300, 30) } }), day(['49', '3:40 PM'], ['449', '12:50 PM']), 'CHI')
  assert.deepEqual(d.overall, { passengers: 1000, latePassengers: 300, lateMinutes: 9000 })
  assert.ok(d.trains.every((t) => t.delay.passengers === 1000))
  setUsualTimes(TIMES)
})

test('dayDelays: no train has a record', async () => {
  const d = await dayDelays(fakeSql(), day(['2158', '4:04 PM', 'Acela']), 'BOS')
  assert.deepEqual(d, { note: null, trains: [{ train: '2158', route: 'Acela', depart: '4:04 PM', delay: null }], overall: null, least: null, most: null })
})
