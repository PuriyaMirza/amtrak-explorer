import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parseRadiusData, RADIUS_UNITS } from '../dotmap-radius.js'
import {
  globeMap, globeLand, landBox, turn, milesBetween, stepToward, follow, flickVelocity, coast, unit,
  GLOBE_FEEL, CENTRE_LIMITS, EARTH_MI, SP,
} from '../dotmap-globe.js'

const read = (f) => fs.readFileSync(new URL('../dotmap-radius/' + f, import.meta.url), 'utf8')
const data = parseRadiusData(JSON.parse(read('land.json')), JSON.parse(read('routes.json')), read('stations.txt'))
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b}`)

// the vertex shader's projection, in JS: a globe point -> distance from the centre, in map units
const fromCentre = (p, centre, scale) => {
  const n = unit(centre), cd = p[0] * n[0] + p[1] * n[1] + p[2] * n[2]
  const t = [p[0] - cd * n[0], p[1] - cd * n[1], p[2] - cd * n[2]]
  return scale * Math.atan2(Math.hypot(...t), cd)
}

test('the feel picked in the roll lab', () => {
  assert.deepEqual({ ...GLOBE_FEEL }, { sens: 0.5, smooth: 0.5, fps: 60, homeAfterMs: 1600 })
})

test('turning moves the centre along the earth by the miles asked', () => {
  const nyp = data.stations.NYP
  const east = turn(nyp, 100, 0), north = turn(nyp, 0, 100)
  near(milesBetween(nyp, east), 100, 0.01); near(milesBetween(nyp, north), 100, 0.01)
  assert.ok(east[0] > nyp[0] && north[1] > nyp[1])
  assert.deepEqual(turn(nyp, 0, 0), nyp)
  // never past North America, however far it is flung
  const far = turn(nyp, 50000, 0)
  assert.ok(far[0] <= CENTRE_LIMITS.lonMax && far[1] >= CENTRE_LIMITS.latMin && far[1] <= CENTRE_LIMITS.latMax)
  for (const v of turn([-80, 40], NaN, 0)) assert.ok(Number.isFinite(v))   // a bad input changes nothing
})

test('the glide home gets there, at the same pace at 24 or 60 frames a second', () => {
  const home = data.stations.ORL, start = turn(home, -300, 200)
  const run = (fps) => { let p = start; for (let i = 0; i < fps * 0.5; i++) p = stepToward(p, home, 1000 / fps); return milesBetween(p, home) }
  near(run(24), run(60), 8, 'half a second in')
  let p = start; for (let i = 0; i < 60 * 3; i++) p = stepToward(p, home, 1000 / 60)
  assert.deepEqual(p, home)
})

test('smoothing: 0 follows at once, more glides, and both arrive', () => {
  assert.deepEqual(follow([0, 0], [10, 5], 0, 16), [10, 5])
  const one = follow([0, 0], [10, 0], 0.5, 1000 / 60)
  near(one[0], 5, 1e-9)   // 0.5: half the way per 1/60 s
  let p = [0, 0]; for (let i = 0; i < 60; i++) p = follow(p, [10, 0], 0.5, 1000 / 60)
  near(p[0], 10, 1e-6)
})

test('a flick: speed from the last 150 ms, none if held still, slows to a stop', () => {
  const s = [[0, 0, 0], [100, 2, 0], [112, 2, 0], [124, 2, 0], [136, 2, 0]]
  const v = flickVelocity(s, 140, 136)
  assert.ok(v[0] > 0 && v[1] === 0)
  assert.deepEqual(flickVelocity(s, 300, 136), [0, 0])   // held still before letting go
  assert.deepEqual(flickVelocity([[0, 0, 0]], 5, 0), [0, 0])
  let w = [1, 1]; for (let i = 0; i < 60; i++) w = coast(w, 1000 / 60)
  near(w[0], 0.05, 1e-6)
})

test('the land is built once per circle size and shared by stations', () => {
  const a = globeMap(data, 'NYP'), b = globeMap(data, 'PHL')
  assert.equal(a.dots, b.dots)   // same array: no rebuild on a switch
  assert.equal(globeLand(data, 400).dots, a.dots)
  const fl = globeMap(data, 'ORL')
  assert.equal(fl.miles, 600); assert.notEqual(fl.dots, a.dots)
  assert.ok(fl.dots.length < a.dots.length)   // wider circle, wider spacing, fewer dots
  near(a.scale, EARTH_MI * RADIUS_UNITS / 400, 1e-9)
})

test('a globe map: every dot on the sphere, in the US, with sane values', () => {
  const m = globeMap(data, 'NYP')
  assert.equal(m.stride, 7); assert.equal(m.globe, true); assert.deepEqual(m.home, data.stations.NYP)
  const n = m.dots.length / 7
  assert.ok(Number.isInteger(n) && n > 60000, `${n} dots`)
  for (let i = 0; i < m.dots.length; i += 7) {
    const [x, y, z, o, li] = m.dots.slice(i, i + 5)
    near(Math.hypot(x, y, z), 1, 1e-5)
    assert.ok(o > 0 && o <= 0.951 && Number.isInteger(li) && li >= -1)
  }
})

test('around the station, the globe shows about what the flat radius map did', () => {
  // dots inside the circle on the old flat map (radiusMap, spacing 7), counted 2026-12-16 before it was removed
  const FLAT = { NYP: 2978, CHI: 5532, ORL: 1927 }
  for (const [id, flat] of Object.entries(FLAT)) {
    const g = globeMap(data, id)
    let inside = 0
    for (let i = 0; i < g.dots.length; i += 7) if (fromCentre([g.dots[i], g.dots[i + 1], g.dots[i + 2]], g.home, g.scale) <= RADIUS_UNITS) inside++
    const ratio = inside / flat * (SP / 7) ** 2   // denser grid: (7 / SP)^2 more dots per area
    assert.ok(ratio > 0.85 && ratio < 1.15, `${id}: ${inside} vs ${flat}`)
  }
})

test('markers: busiest stations, apart from each other and from home', () => {
  const m = globeMap(data, 'NYP'), mpu = m.miles / RADIUS_UNITS
  assert.ok(m.markers.length > 20 && m.markers.length <= 90)
  for (const s of m.markers) assert.ok(milesBetween(s, m.home) >= 90 * mpu)
  for (let i = 0; i < m.markers.length; i++) for (let j = i + 1; j < m.markers.length; j++)
    assert.ok(milesBetween(m.markers[i], m.markers[j]) >= 90 * mpu - 1e-6)
})

test('an unknown stop_id gives null, never a prototype key', () => {
  for (const bad of ['NOPE', '__proto__', 'constructor', '', null, 42]) assert.equal(globeMap(data, bad), null)
})

test('landBox: the land around the station, inside the circle, in map units', () => {
  const orl = landBox(globeMap(data, 'ORL')), nyp = landBox(globeMap(data, 'NYP'))
  for (const b of [orl, nyp]) {
    assert.ok(b.x0 >= 720 - RADIUS_UNITS && b.x1 <= 720 + RADIUS_UNITS && b.y0 >= 500 - RADIUS_UNITS && b.y1 <= 500 + RADIUS_UNITS)
    assert.ok(b.x0 < 720 && b.x1 > 720 && b.y0 < 500 && b.y1 > 500)   // the station is on land
  }
  // Orlando: Florida ends well above the circle's bottom (the reason for the "Florida gap")
  assert.ok(orl.y1 < 500 + RADIUS_UNITS * 0.6, `ORL bottom ${orl.y1}`)
})
