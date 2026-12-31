// usual-times.js is generated (scripts/build-usual-times.js): check its shape, not its times.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { USUAL_TIMES, USUAL_PERIOD } from '../usual-times.js'

test('usual-times.js: train number -> station id -> whole minutes', () => {
  const trains = Object.entries(USUAL_TIMES)
  assert.ok(trains.length > 500, `only ${trains.length} trains`)
  for (const [train, stations] of trains) {
    assert.match(train, /^\d+$/)
    assert.ok(Object.keys(stations).length >= 2, `train ${train} has fewer than two stations`)
    for (const [station, minutes] of Object.entries(stations)) {
      assert.match(station, /^[A-Z]{3}$/)
      assert.ok(Number.isInteger(minutes) && minutes >= 0, `${train} at ${station}: ${minutes}`)
    }
  }
  assert.ok(USUAL_PERIOD.from < USUAL_PERIOD.to)
})
