// Tests the pure half of trip-cards.js (PRD §7.1 B1). The DOM half is checked in a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { durationLabel, legDate, dayOffsetLabel, tripCardModel, pairRowModel, longestStay } from '../trip-cards.js'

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
  assert.deepEqual(m.out, { label: 'OUT', date: 'Fri Dec 18', depart: '5:00 PM', arrive: '6:09 PM',
    arrivePill: null, train: 'Train 2167 · Acela', duration: '1h 9m' })
  assert.equal(m.back.date, 'Sun Dec 20')
  assert.equal(m.back.arrivePill, '+1 day')
  assert.equal(m.stayLabel, 'Time in Philadelphia')
  assert.equal(m.stay, '53h 9m')
  assert.equal(m.stayShare, 0.5)
  assert.equal(m.nextDay, null)
  assert.equal(m.otherCount, 39)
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

test('longestStay', () => {
  assert.equal(longestStay([PHL, { ...PHL, best: { ...PHL.best, minutesAtDestination: 10 } }]), 3189)
  assert.equal(longestStay([]), 0)
})
