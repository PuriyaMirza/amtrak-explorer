// Tests trip-cards.js (PRD §7.1 B1): the pure half, and the delay lines of the drawn card
// (B10) with a fake document. The rest of the DOM half is checked in a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { durationLabel, legDate, dayOffsetLabel, tripCardModel, pairRowModel, longestStay, featuredOrder, timelineModel, renderTripCard } from '../trip-cards.js'
import { fakeDoc, byClass, settle } from './helpers.js'

const leg = (train, route, depart, arrive, duration, arriveDayOffset = 0) =>
  ({ train, route, depart, arrive, duration, arriveDayOffset })
const PHL = {
  station: { stop_id: 'PHL', name: 'Philadelphia', timezone: 'America/New_York' },
  best: {
    out: leg('2167', 'Acela', '5:00 PM', '6:09 PM', '1h 9m'),
    back: leg('128', 'Northeast Regional', '11:18 PM', '12:44 AM', '1h 26m', 1),
    hoursAtDestination: 53.2, minutesAtDestination: 3189,
  },
  pairCount: 40,
  fastestMinutes: 66,
}
const dates = { outDate: '2026-12-18', returnDate: '2026-12-20' }

test('durationLabel, legDate, dayOffsetLabel', () => {
  assert.deepEqual([3189, 45, 120, 0].map(durationLabel), ['53h 9m', '45m', '2h 0m', '0m'])
  assert.equal(legDate('2026-12-18'), 'Fri Dec 18')
  assert.deepEqual([0, 1, 2].map(dayOffsetLabel), [null, '+1 day', '+2 days'])
})

test('tripCardModel: the card strings for a best pair', () => {
  const m = tripCardModel(PHL, { ...dates, longestMinutes: 6378 })
  assert.equal(m.name, 'Philadelphia')
  assert.equal(m.pill, 'Acela')
  assert.deepEqual(m.out, { label: 'OUT', tripId: null, date: 'Fri Dec 18', depart: '5:00 PM', arrive: '6:09 PM',
    arrivePill: null, train: 'Train 2167 · Acela', duration: '1h 9m', delay: null })
  assert.equal(m.back.date, 'Sun Dec 20')
  assert.equal(m.back.arrivePill, '+1 day')
  assert.equal(m.stayLabel, 'Time in Philadelphia')
  assert.equal(m.stay, '53h 9m')
  assert.equal(m.stayShare, 0.5)
  assert.equal(m.nextDay, null)
  assert.equal(m.otherCount, 39)
  assert.equal(m.fastest, 'Fastest train: 1h 6m')
})

test('tripCardModel: hours come from the server minutes, never recomputed from times', () => {
  const odd = { ...PHL, best: { ...PHL.best, minutesAtDestination: 61 } }
  assert.equal(tripCardModel(odd, { ...dates, longestMinutes: 61 }).stay, '1h 1m')
})

test('tripCardModel: an overnight outbound says it arrives next day; short legs drop "0h"', () => {
  const chi = {
    station: { stop_id: 'CHI', name: 'Chicago', timezone: 'America/Chicago' },
    best: { out: leg('48', 'Lake Shore Limited', '3:40 PM', '9:45 AM', '18h 5m', 1),
      back: leg('49', 'Lake Shore Limited', '9:30 PM', '6:23 PM', '20h 53m', 1), minutesAtDestination: 2145 },
    pairCount: 1,
  }
  const m = tripCardModel(chi, { ...dates, longestMinutes: 3189 })
  assert.equal(m.out.arrivePill, '+1 day')
  assert.equal(m.nextDay, 'Arrives next day. Time in Chicago is 35h 45m.')
  assert.equal(m.otherCount, 0)
  assert.equal(m.fastest, null) // no fastestMinutes in this fixture: no pill, never "NaN"
  const short = tripCardModel({ ...PHL, best: { ...PHL.best, out: leg('1', 'R', '1:00 PM', '1:20 PM', '0h 20m') } },
    { ...dates, longestMinutes: 3189 })
  assert.equal(short.out.duration, '20m')
})

test('tripCardModel: names with markup are plain strings (rendered with textContent)', () => {
  const bad = { ...PHL, station: { ...PHL.station, name: '<img src=x onerror=alert(1)>' } }
  const m = tripCardModel(bad, { ...dates, longestMinutes: 3189 })
  assert.equal(m.name, '<img src=x onerror=alert(1)>')
})

test('pairRowModel: compact rows, the best pair marked', () => {
  const r = pairRowModel(PHL.best, PHL.best)
  assert.equal(r.out, 'Out 5:00 PM → 6:09 PM · 2167')
  assert.equal(r.back, 'Back 11:18 PM → 12:44 AM (+1 day) · 128')
  assert.equal(r.stay, '53h 9m')
  assert.equal(r.isBest, true)
  const other = { ...PHL.best, out: leg('2153', 'Acela', '6:00 AM', '7:09 AM', '1h 9m') }
  assert.equal(pairRowModel(other, PHL.best).isBest, false)
})

test('B10: past delays on both legs of a card, and on one line per pair', () => {
  const late = (passengers, latePassengers, lateMinutes) => ({ passengers, latePassengers, lateMinutes })
  const withDelays = (out, back) => ({ ...PHL.best, out: { ...PHL.best.out, delay: out }, back: { ...PHL.best.back, delay: back } })
  const model = (best) => tripCardModel({ ...PHL, best }, { ...dates, longestMinutes: 6378 })

  const both = withDelays(late(1000, 440, 440 * 46), late(1000, 0, 0))
  assert.deepEqual(model(both).out.delay, { share: '44%', text: 'of passengers arrived 15+ min late, by about 46 min' })
  assert.deepEqual(model(both).back.delay, { share: '0%', text: 'of passengers arrived 15+ min late' })
  assert.equal(pairRowModel(both, both).delays, '15+ min late: 44% out · 0% back')

  const thin = withDelays(late(1000, 440, 440 * 46), null)
  assert.deepEqual(model(thin).back.delay, { share: null, text: 'Not enough delay data' })
  assert.equal(pairRowModel(thin, thin).delays, '15+ min late: 44% out · no data back')

  // The lookup failed (or an older cached answer): no delay key, so nothing is shown
  assert.deepEqual([model(PHL.best).out.delay, model(PHL.best).back.delay, pairRowModel(PHL.best, PHL.best).delays], [null, null, null])
})

test('B10: the drawn card has a delay line under each leg, and "More times" one per pair', async () => {
  const text = (node) => node.textContent.replace(/\s+/g, ' ')
  const late = { passengers: 1000, latePassengers: 440, lateMinutes: 440 * 46 }
  const draw = async (out, back) => {
    const best = { ...PHL.best, out: { ...PHL.best.out, ...out }, back: { ...PHL.best.back, ...back } }
    const card = renderTripCard(fakeDoc, tripCardModel({ ...PHL, best }, { ...dates, longestMinutes: 6378 }), { loadPairs: async () => ({ pairs: [best], best }) })
    card.find(byClass('trip-more')).listeners.click()
    await settle()
    return { card, lines: card.findAll(byClass('trip-delay')).map(text), pairs: card.findAll(byClass('trip-pair-delays')).map(text) }
  }

  const { card, lines, pairs } = await draw({ delay: late }, { delay: null })
  assert.deepEqual(lines, ['44% of passengers arrived 15+ min late, by about 46 min', 'Not enough delay data'])
  assert.deepEqual(card.findAll(byClass('trip-leg')).map((leg) => leg.findAll(byClass('trip-delay')).length), [1, 1], 'one inside each leg')
  assert.equal(card.find(byClass('trip-delay')).children[0].tag, 'strong', 'the number stands out')
  assert.deepEqual(pairs, ['15+ min late: 44% out · no data back'])

  const quiet = await draw({}, {})
  assert.deepEqual([quiet.lines, quiet.pairs], [[], []], 'the lookup failed: no line at all')

  // Text only: FakeNode throws if anything uses innerHTML
  const evil = '<img src=x onerror=alert(1)>'
  const model = tripCardModel({ ...PHL, best: { ...PHL.best } }, { ...dates, longestMinutes: 6378 })
  const hostile = renderTripCard(fakeDoc, { ...model, out: { ...model.out, delay: { share: evil, text: evil } } }, { loadPairs: async () => {} })
  assert.equal(text(hostile.find(byClass('trip-delay'))), `${evil} ${evil}`)
})

test('longestStay', () => {
  assert.equal(longestStay([PHL, { ...PHL, best: { ...PHL.best, minutesAtDestination: 10 } }]), 3189)
  assert.equal(longestStay([]), 0)
})

// ---- featuredOrder: the first 5 cards mix distances ----

const place = (id, fastestMinutes, pairCount) => ({ station: { stop_id: id, name: id }, fastestMinutes, pairCount })
// Real NYP numbers for Dec 18–20, 2026 (fastest minutes, round-trip options), in the server's order.
const NYP = [
  place('PHL', 66, 58), place('BRP', 72, 13), place('POU', 81, 13), place('WIL', 90, 39), place('NHV', 94, 19),
  place('BAL', 138, 40), place('BWI', 152, 28), place('WAS', 176, 43), place('PVD', 180, 18),
  place('NCR', 188, 12), place('RTE', 207, 18), place('BBY', 216, 18), place('BOS', 227, 18),
  place('CHI', 1085, 1),
]
const order = (list) => featuredOrder(list).map((d) => d.station.stop_id)

test('featuredOrder: 2 at 1–2 h, 2 at 2–3 h, 1 at 3–5 h, most options first; the rest keep their order', () => {
  assert.deepEqual(order(NYP).slice(0, 5), ['PHL', 'WIL', 'WAS', 'BAL', 'RTE'])
  assert.deepEqual(order(NYP).slice(5), ['BRP', 'POU', 'NHV', 'BWI', 'PVD', 'NCR', 'BBY', 'BOS', 'CHI'])
})

test('featuredOrder: band edges (120 is 1–2 h, 180 is 2–3 h, 300 is 3–5 h; 301 is none)', () => {
  const list = [place('A', 120, 1), place('B', 121, 1), place('C', 180, 1), place('D', 300, 1), place('E', 301, 9)]
  assert.deepEqual(order(list), ['A', 'B', 'C', 'D', 'E'])
  // Only 1 place is 1–2 h, so E (301 min, no band) tops the page up to 5.
  assert.deepEqual(order(list.slice(0, 4)), ['A', 'B', 'C', 'D'])
})

test('featuredOrder: a short band is topped up from the rest, nothing lost or repeated', () => {
  const list = [place('X', 70, 5), place('Y', 400, 3), place('Z', 500, 2), place('W', 150, 1)]
  const got = order(list)
  assert.deepEqual(got.slice(0, 2), ['X', 'W'])
  assert.deepEqual([...got].sort(), ['W', 'X', 'Y', 'Z'])
  assert.equal(got.length, 4)
  assert.deepEqual(order([]), [])
})

test('B8: title is "Name, ST" with no stop id; without a state, the stop id stays', () => {
  const withState = tripCardModel({ ...PHL, station: { ...PHL.station, state: 'PA', regions: ['Mid-Atlantic'] } }, { ...dates, longestMinutes: 6378 })
  assert.deepEqual([withState.title, withState.showStopId, withState.stayLabel], ['Philadelphia, PA', false, 'Time in Philadelphia'])
  const without = tripCardModel(PHL, { ...dates, longestMinutes: 6378 })
  assert.deepEqual([without.title, without.showStopId], ['Philadelphia', true])
  assert.equal(withState.pill, PHL.best.out.route, 'the route pill is unchanged')
})

// ---- B2: the leg timeline ----
const stop = (name, time, dayOffset = 0, extra = {}) => ({ stopId: name.slice(0, 3).toUpperCase(), name, time, dayOffset, ...extra })

test('timelineModel: +1 day pill on the first stop past midnight only; long stops say so', () => {
  const t = timelineModel({
    train: '66', duration: '12h 05m', otherTimezones: [],
    stops: [
      stop('Washington Union Station', '10:00 PM'),
      stop('Philadelphia', '3:25 AM', 1, { waitMinutes: 183 }),
      stop('New York Penn Station', '5:44 AM', 1, { waitMinutes: 20 }),
      stop('Boston South Station', '10:05 AM', 1),
    ],
  })
  assert.deepEqual(t.rows.map((r) => [r.kind, r.dayPill, r.wait]), [
    ['end', null, null], ['middle', '+1 day', '3h 3m stop'], ['middle', null, '20m stop'], ['end', '+1 day', null],
  ])
  assert.equal(t.summary, 'Train 66 · 2 stops · 12h 05m')
  assert.equal(t.folded, false)
  assert.equal(t.tzNote, 'All times Eastern (ET).')
})

test('timelineModel: more than 8 middle stops fold; other time zones are named; nonstop', () => {
  const stops = [stop('New York Penn Station', '3:40 PM'),
    ...Array.from({ length: 9 }, (_, i) => stop(`Stop ${i}`, '6:00 PM')),
    stop('Chicago Union Station', '9:45 AM', 1)]
  const t = timelineModel({ train: '49', duration: '18h 05m', otherTimezones: ['Chicago Union Station'], stops })
  assert.equal(t.folded, true)
  assert.equal(t.foldLabel, '9 stops')
  assert.equal(t.rows.at(-1).dayPill, '+1 day')
  assert.equal(t.tzNote, 'All times Eastern (ET), including Chicago Union Station.')
  assert.equal(timelineModel({ train: '1', duration: '0h 50m', stops: stops.slice(0, 1).concat(stops.at(-1)) }).summary,
    'Train 1 · nonstop · 50m')
})
