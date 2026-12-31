// usual-times.js is generated (scripts/build-usual-times.js): its shape, and a few known times.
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

// So a file built from the wrong weeks or hours can't slip in. After building it for a new
// period, check these on amtrak.com, then change them here. Keep a train that moved during the
// four quarters among them (now 2265): only that one shows that the weeks are the right ones.
test('usual-times.js: known arrivals, in Eastern time', () => {
  const at = (h, m) => h * 60 + m
  assert.equal(USUAL_TIMES[2150].BOS, at(11, 44))
  assert.equal(USUAL_TIMES[2265].NYP, at(13, 13), 'as it ran until June 21, 2026, when its record was made; 3:04 PM since')
  assert.equal(USUAL_TIMES[449].CHI, at(24 + 11, 12), '10:12 AM in Chicago, the next day')
  assert.equal(USUAL_TIMES[59].NOL, at(24 + 16, 47), 'the City of New Orleans: 3:47 PM there, not its temporary time of early June 2026')
  assert.equal(USUAL_TIMES[354].PNT, at(24 + 1, 1), 'the Wolverine: nor its temporary time of June and July')
})
