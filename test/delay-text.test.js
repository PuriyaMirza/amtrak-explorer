// Tests delay-text.js (PRD §7.1 B10): the words for past delays on the cards and in Route Search.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { delayFigures, delayLine, pairDelayText, MIN_LATE, NO_DELAY_DATA } from '../delay-text.js'

const d = (passengers, latePassengers, averageMinutes = 0) => ({ passengers, latePassengers, lateMinutes: latePassengers * averageMinutes })
const ACELA_2150 = { passengers: 20131, latePassengers: 8958, lateMinutes: 409180 } // into Boston, Oct 2025 to Jun 2026

test('delayFigures: rounded once, from the raw counts', () => {
  assert.deepEqual(delayFigures(ACELA_2150), { share: '44%', by: '46 min' }) // 44.498, not 45
  assert.deepEqual(delayFigures(d(1000, 130, 86)), { share: '13%', by: '1h 26m' })
  assert.deepEqual([59.4, 59.5, 60].map((m) => delayFigures(d(100, 20, m)).by), ['59 min', '1h 0m', '1h 0m'])
})

test('delayFigures: 0% and 100% only when it is exactly nobody or everybody', () => {
  assert.deepEqual(delayFigures(d(5000, 0)), { share: '0%', by: null })
  assert.equal(delayFigures(d(5000, 1, 20)).share, '<1%')
  assert.equal(delayFigures(d(1000, 10, 20)).share, '1%')
  assert.equal(delayFigures(d(1000, 999, 20)).share, '99%')
  assert.equal(delayFigures(d(1000, 1000, 20)).share, '100%')
})

test('delayFigures: no minutes from a handful of late passengers', () => {
  assert.deepEqual(delayFigures(d(320, 3, 161)), { share: '<1%', by: null }, 'train 699 at Freeport: 3 people, 2h 41m')
  assert.equal(delayFigures(d(1000, MIN_LATE - 1, 45)).by, null)
  assert.equal(delayFigures(d(1000, MIN_LATE, 45)).by, '45 min')
})

test('delayLine: a number, "not enough data", or nothing at all', () => {
  assert.deepEqual(delayLine(ACELA_2150), { share: '44%', text: 'of passengers arrived 15+ min late, by about 46 min' })
  assert.deepEqual(delayLine(d(5000, 0)), { share: '0%', text: 'of passengers arrived 15+ min late' })
  assert.deepEqual(delayLine(null), { share: null, text: NO_DELAY_DATA })
  assert.equal(delayLine(undefined), null, 'the lookup failed: the page says nothing')
})

test('pairDelayText: both ways on one line', () => {
  assert.equal(pairDelayText(d(100, 12, 25), d(100, 30, 30)), '15+ min late: 12% out · 30% back')
  assert.equal(pairDelayText(d(100, 12, 25), null), '15+ min late: 12% out · no data back')
  assert.equal(pairDelayText(null, d(100, 30, 30)), '15+ min late: no data out · 30% back')
  assert.equal(pairDelayText(null, null), NO_DELAY_DATA)
  assert.equal(pairDelayText(undefined, undefined), null)
})
