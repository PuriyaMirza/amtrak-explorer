// Tests delays.js (PRD §7.1 B10): the lookup, the day summary and the wording.
// Fixture rows only, no network. The SQL itself was checked against a second,
// independent sum of the FRA files for all 7,459 train + station pairs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  trainDelays, dayDelays, delayFigures, delayLine, pairDelayText,
  MIN_QUARTERS, MIN_PASSENGERS, MIN_BUSIEST, NO_DELAY_DATA,
} from '../delays.js'
import { fakeSql } from './helpers.js'

// Real totals, arrivals at Boston (BOS) from New York, July 2025 to June 2026.
const row = (passengers, late_passengers, late_minutes, extra = {}) => ({ passengers, late_passengers, late_minutes, ...extra })
const BOS = {
  '2150|BOS': row(20131, 8958, 409180), // 44%, 46 min
  '172|BOS': row(57779, 20141, 855374), // 35%, 42 min
  '86|BOS': row(49970, 31694, 1411222), // 63%, 45 min
  '176|BOS': row(26530, 2605, 127198), //  10%, 49 min
}
const record = (r) => ({ passengers: r.passengers, latePassengers: r.late_passengers, lateMinutes: r.late_minutes })
const at = (station, ...trains) => trains.map((train) => ({ train, station }))
const delayQueries = (sql) => sql.calls.filter((c) => c.text.includes('/* train delays */'))

// ---- trainDelays ----

test('trainDelays: the record of each train where the traveler gets off, in one query', async () => {
  const sql = fakeSql({ delays: { ...BOS, '86|NYP': row(1000, 10, 200) } })
  const { find } = await trainDelays(sql, [...at('BOS', '86', '2150', '86'), ...at('NYP', '86')])
  assert.deepEqual(find('86', 'BOS'), record(BOS['86|BOS']))
  assert.deepEqual(find('86', 'NYP'), { passengers: 1000, latePassengers: 10, lateMinutes: 200 })
  assert.equal(find('2150', 'NYP'), null, 'another station is another record')
  assert.equal(sql.calls.length, 1)
  const [trains, again, stations, busiest] = sql.calls[0].values
  assert.deepEqual([trains, again, stations], [[86, 2150, 86], [86, 2150, 86], ['BOS', 'BOS', 'NYP']], 'repeats are asked for once')
  assert.equal(busiest, MIN_BUSIEST)
})

test('trainDelays: only the 15-minute rows, and never a value inside the SQL text', async () => {
  const sql = fakeSql({ delays: BOS })
  await trainDelays(sql, at("BOS'; drop table events; --", '2150'))
  const { text, values } = sql.calls[0]
  assert.match(text, /late_after_minutes = 15/, 'Acela used 10 minutes until Sep 2025: those rows count more people as late')
  assert.doesNotMatch(text, /2150|BOS|drop/)
  assert.deepEqual(values[2], ["BOS'; drop table events; --"], 'bound as a parameter')
})

test('trainDelays: anything that is not a train number is not looked up', async () => {
  const sql = fakeSql({ delays: BOS })
  const { find, note } = await trainDelays(sql, at('BOS', 'A', '', null, undefined, '12a', '1 or 1=1', '-5', '1234567'))
  assert.equal(sql.calls.length, 0, 'nothing valid: no query at all')
  assert.equal(find('A', 'BOS'), null)
  assert.equal(note, null)
  assert.equal((await trainDelays(sql, [])).find('86', 'BOS'), null)
})

test('trainDelays: too little data is null, exactly at the limits is not', async () => {
  const sql = fakeSql({
    delays: {
      '2158|BOS': row(906, 0, 0, { quarters: MIN_QUARTERS - 1 }), // Acela, about 8 trips: "0% late"
      '1|LAX': row(MIN_PASSENGERS - 1, 50, 1000),
      '2|LAX': row(MIN_PASSENGERS, 50, 1000, { quarters: MIN_QUARTERS }),
    },
  })
  const { find } = await trainDelays(sql, [...at('BOS', '2158'), ...at('LAX', '1', '2')])
  assert.equal(find('2158', 'BOS'), null)
  assert.equal(find('1', 'LAX'), null)
  assert.deepEqual(find('2', 'LAX'), { passengers: 100, latePassengers: 50, lateMinutes: 1000 })
})

test('trainDelays: a coupled train uses its main train where it has no record of its own', async () => {
  const delays = { '49|CHI': row(79114, 21044, 1670286), '448|BOS': row(9000, 900, 9000), '48|BOS': row(1000, 1000, 1000), '1|LAX': row(500, 5, 100) }
  const { find } = await trainDelays(fakeSql({ delays }), [...at('CHI', '449'), ...at('BOS', '448'), ...at('LAX', '421')])
  assert.equal(find('449', 'CHI').passengers, 79114, 'counted under 49')
  assert.equal(find('448', 'BOS').passengers, 9000, 'its own number comes first')
  assert.equal(find('421', 'LAX').passengers, 500, 'second choice: 21 has no record there, 1 has')
})

test('trainDelays: the note says where the numbers come from, and only when there are some', async () => {
  const noteFor = async (delays) => (await trainDelays(fakeSql({ delays }), at('BOS', '86'))).note
  assert.equal(await noteFor(BOS), 'Past delays: US federal railroad data (FRA), Jul 2025 – Jun 2026, Acela from Oct 2025. ' +
    "All days of the week together, matched by train number; a train's times may have changed since.")
  assert.match(await noteFor({ '86|BOS': { ...BOS['86|BOS'], acela_from: null } }), /Jul 2025 – Jun 2026\. All days/, 'no Acela line once those rows are out of the window')
  assert.equal(await noteFor({}), null)
  assert.equal(await noteFor({ '86|BOS': row(5, 5, 100) }), null, 'too little data only')
})

// ---- dayDelays (Route Search) ----

const day = (...trains) => trains.map(([train, depart, route = 'Northeast Regional']) => ({ train, depart, route, duration: '4h 00m' }))

test('dayDelays: every train in order, the day added up, the two extremes', async () => {
  const trains = day(['2150', '7:57 AM', 'Acela'], ['172', '11:00 AM'], ['86', '12:37 PM'], ['2158', '4:04 PM', 'Acela'], ['176', '7:12 PM'])
  const sql = fakeSql({ delays: BOS })
  const d = await dayDelays(sql, trains, 'BOS')
  assert.equal(delayQueries(sql).length, 1)
  assert.deepEqual(d.trains.map((t) => [t.train, t.depart, t.route, t.delay && delayFigures(t.delay).share]), [
    ['2150', '7:57 AM', 'Acela', '44%'], ['172', '11:00 AM', 'Northeast Regional', '35%'],
    ['86', '12:37 PM', 'Northeast Regional', '63%'], ['2158', '4:04 PM', 'Acela', null], ['176', '7:12 PM', 'Northeast Regional', '10%'],
  ])
  assert.deepEqual(d.overall, { passengers: 20131 + 57779 + 49970 + 26530, latePassengers: 8958 + 20141 + 31694 + 2605, lateMinutes: 409180 + 855374 + 1411222 + 127198 })
  assert.deepEqual([d.least.train, d.most.train], ['176', '86'])
  assert.match(d.note, /^Past delays: /)
})

test('dayDelays: no extremes with fewer than 3 records, or when both would read the same', async () => {
  const two = await dayDelays(fakeSql({ delays: BOS }), day(['86', '1:00 PM'], ['176', '2:00 PM'], ['2158', '3:00 PM']), 'BOS')
  assert.deepEqual([two.least, two.most], [null, null])
  const same = { '1|X': row(1000, 200, 4000), '2|X': row(1000, 201, 4000), '3|X': row(1000, 204, 4000) } // all 20%
  const flat = await dayDelays(fakeSql({ delays: same }), day(['1', '1:00 PM'], ['2', '2:00 PM'], ['3', '3:00 PM']), 'X')
  assert.deepEqual([flat.least, flat.most], [null, null])
  assert.equal(delayFigures(flat.overall).share, '20%')
})

test('dayDelays: a tie goes to the earlier departure', async () => {
  const delays = { '1|X': row(100, 50, 1), '2|X': row(200, 100, 1), '3|X': row(100, 10, 1), '4|X': row(200, 20, 1) }
  const d = await dayDelays(fakeSql({ delays }), day(['1', '1:00 PM'], ['2', '2:00 PM'], ['3', '3:00 PM'], ['4', '4:00 PM']), 'X')
  assert.deepEqual([d.most.train, d.least.train], ['1', '3'])
})

test('dayDelays: two trains that share one record count it once', async () => {
  const delays = { '49|CHI': row(1000, 300, 9000) }
  const d = await dayDelays(fakeSql({ delays }), day(['49', '3:40 PM'], ['449', '12:50 PM']), 'CHI')
  assert.deepEqual(d.overall, { passengers: 1000, latePassengers: 300, lateMinutes: 9000 })
  assert.ok(d.trains.every((t) => t.delay.passengers === 1000))
})

test('dayDelays: no train has a record', async () => {
  const d = await dayDelays(fakeSql(), day(['2158', '4:04 PM']), 'BOS')
  assert.deepEqual(d, { note: null, trains: [{ train: '2158', route: 'Northeast Regional', depart: '4:04 PM', delay: null }], overall: null, least: null, most: null })
})

// ---- the words ----

const d = (passengers, latePassengers, lateMinutes = 0) => ({ passengers, latePassengers, lateMinutes })

test('delayFigures: rounded once, from the raw counts', () => {
  assert.deepEqual(delayFigures(record(BOS['2150|BOS'])), { share: '44%', by: '46 min' }) // 44.498, not 45
  assert.deepEqual(delayFigures(d(1000, 130, 130 * 86)), { share: '13%', by: '1h 26m' })
  assert.deepEqual([d(100, 10, 594), d(100, 10, 595), d(100, 10, 600)].map((x) => delayFigures(x).by), ['59 min', '1h 0m', '1h 0m'])
})

test('delayFigures: 0% and 100% only when it is exactly nobody or everybody', () => {
  assert.deepEqual(delayFigures(d(5000, 0)), { share: '0%', by: null })
  assert.equal(delayFigures(d(5000, 1, 20)).share, '<1%')
  assert.equal(delayFigures(d(1000, 999, 20000)).share, '99%')
  assert.equal(delayFigures(d(1000, 1000, 20000)).share, '100%')
  assert.equal(delayFigures(d(1000, 10, 200)).share, '1%')
})

test('delayLine: a number, "not enough data", or nothing at all', () => {
  assert.deepEqual(delayLine(record(BOS['2150|BOS'])), { share: '44%', text: 'of passengers arrived 15+ min late, by about 46 min' })
  assert.deepEqual(delayLine(d(5000, 0)), { share: '0%', text: 'of passengers arrived 15+ min late' })
  assert.deepEqual(delayLine(null), { share: null, text: NO_DELAY_DATA })
  assert.equal(delayLine(undefined), null, 'the lookup failed: the page says nothing')
})

test('pairDelayText: both ways on one line', () => {
  assert.equal(pairDelayText(d(100, 12, 300), d(100, 30, 900)), '15+ min late: 12% out · 30% back')
  assert.equal(pairDelayText(d(100, 12, 300), null), '15+ min late: 12% out · no data back')
  assert.equal(pairDelayText(null, d(100, 30, 900)), '15+ min late: no data out · 30% back')
  assert.equal(pairDelayText(null, null), NO_DELAY_DATA)
  assert.equal(pairDelayText(undefined, undefined), null)
})
