// B2: tripStops (schedule.js) and GET /api/trip. Fixture rows only, no network.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tripStops } from '../schedule.js'
import { createHandler } from '../api/trip.js'
import { fakeSql, mockRes } from './helpers.js'

const hms = (h, m) => h * 3600 + m * 60
const row = (stop_id, stop_name, arr, dep = arr, stop_timezone = 'America/New_York', train = '66') => ({
  stop_id, stop_name, stop_timezone, train, route: 'Northeast Regional', arr_secs: arr, dep_secs: dep,
})

// Train 66: a Wednesday-service trip that reaches New York at "29:44:00".
const T66 = [
  row('RNK', 'Roanoke', hms(16, 23)),
  row('WAS', 'Washington Union Station', hms(21, 40), hms(22, 0)),
  row('PHL', 'Philadelphia', hms(24, 22), hms(27, 25)), // the real 3 h stop
  row('NYP', 'Ny Moynihan Train Hall At Penn Station', hms(29, 30), hms(29, 44)),
  row('BOS', 'Boston South Station', hms(34, 5)),
]
// Lake Shore Limited 49, NYP -> CHI, overnight; Chicago's own clock is Central.
const T49 = [
  row('NYP', 'Ny Moynihan Train Hall At Penn Station', hms(15, 40), hms(15, 40), 'America/New_York', '49'),
  row('ALB', 'Albany-Rensselaer', hms(18, 20), hms(18, 25), 'America/New_York', '49'),
  row('CLE', 'Cleveland', hms(27, 40), hms(27, 50), 'America/New_York', '49'),
  row('CHI', 'Chicago Union Station', hms(33, 45), hms(33, 45), 'America/Chicago', '49'),
]
const sql = () => fakeSql({ tripRows: { 66: T66, 49: T49 } })

test('tripStops: an overnight leg shows +1 day from the stop past midnight', async () => {
  const r = await tripStops(sql(), { tripId: '66', from: 'WAS', to: 'BOS' })
  assert.equal(r.ok, true)
  assert.equal(r.train, '66')
  assert.deepEqual(r.stops.map((s) => [s.stopId, s.time, s.dayOffset]), [
    ['WAS', '10:00 PM', 0], ['PHL', '3:25 AM', 1], ['NYP', '5:44 AM', 1], ['BOS', '10:05 AM', 1],
  ])
  assert.equal(r.stops[2].name, 'New York Penn Station')
  assert.equal(r.stops[1].waitMinutes, 183) // long stop: shown
  assert.equal('waitMinutes' in r.stops[2], false) // 14 min at NYP: under 15, not shown
  assert.equal('waitMinutes' in r.stops[0] || 'waitMinutes' in r.stops[3], false) // never on the ends

  assert.equal(r.durationMinutes, 12 * 60 + 5)
  assert.equal(r.duration, '12h 05m')
})

test('tripStops: counted from the physical boarding day (service-day rule)', async () => {
  // Boarded at New York at "29:44" = 5:44 AM; nothing after it is "+1 day".
  const r = await tripStops(sql(), { tripId: '66', from: 'NYP', to: 'BOS' })
  assert.deepEqual(r.stops.map((s) => [s.time, s.dayOffset]), [['5:44 AM', 0], ['10:05 AM', 0]])
})

test('tripStops: the last stop uses its arrival time; other time zones are named', async () => {
  const r = await tripStops(sql(), { tripId: '49', from: 'NYP', to: 'CHI' })
  assert.deepEqual(r.stops.map((s) => s.time), ['3:40 PM', '6:25 PM', '3:50 AM', '9:45 AM'])
  assert.deepEqual(r.stops.map((s) => s.dayOffset), [0, 0, 1, 1])
  assert.deepEqual(r.otherTimezones, ['Chicago Union Station'])
  assert.equal('waitMinutes' in r.stops[1], false) // 5 min: an ordinary stop
})

test('tripStops: ok false when the trip does not run from -> to (or runs the other way)', async () => {
  for (const [tripId, from, to] of [['66', 'BOS', 'WAS'], ['66', 'XXX', 'BOS'], ['999', 'WAS', 'BOS']]) {
    const r = await tripStops(sql(), { tripId, from, to })
    assert.equal(r.ok, false)
    assert.deepEqual(r.stops, [])
  }
})

test('tripStops: one query, the trip id bound as a parameter', async () => {
  const s = sql()
  await tripStops(s, { tripId: '66', from: 'WAS', to: 'BOS' })
  assert.equal(s.calls.length, 1)
  assert.deepEqual(s.calls[0].values, ['66'])
})

const call = async (query, method = 'GET') => {
  const res = mockRes()
  await createHandler({ makeSql: sql })({ method, query }, res)
  return res
}

test('api/trip: 200 with the stops and a day-long edge cache', async () => {
  const res = await call({ trip: '66', from: 'WAS', to: 'BOS' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.stops.length, 4)
  assert.match(res.headers['cache-control'], /s-maxage=86400/)
})

test('api/trip: shape-checked inputs (400), 404 when the train does not run, 405 for POST', async () => {
  const bad = [
    {}, { trip: '66', from: 'WAS' }, { trip: 'abc', from: 'WAS', to: 'BOS' },
    { trip: '66; drop table trips', from: 'WAS', to: 'BOS' }, { trip: '66', from: 'W AS', to: 'BOS' },
    { trip: ['66'], from: 'WAS', to: 'BOS' }, { trip: '1234567890123', from: 'WAS', to: 'BOS' },
  ]
  for (const q of bad) assert.equal((await call(q)).statusCode, 400, JSON.stringify(q))
  assert.equal((await call({ trip: '66', from: 'BOS', to: 'WAS' })).statusCode, 404)
  assert.equal((await call({ trip: '66', from: 'WAS', to: 'BOS' }, 'POST')).statusCode, 405)
})
