import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { azimuthalEquidistant, parseRadiusData, radiusMap, milesFor, CENTER, RADIUS_UNITS, RADIUS_MILES } from '../dotmap-radius.js'
import { SETTINGS, camera, viewMatrix, project } from '../dotmap-motion.js'

const read = (f) => fs.readFileSync(new URL('../dotmap-radius/' + f, import.meta.url), 'utf8')
const data = parseRadiusData(JSON.parse(read('land.json')), JSON.parse(read('routes.json')), read('stations.txt'))
const unitsPerMile = RADIUS_UNITS / RADIUS_MILES

test('the projection keeps true distance from the station', () => {
  const nyp = data.stations.NYP, was = data.stations.WAS, bos = data.stations.BOS
  const proj = azimuthalEquidistant(nyp, 6371 * unitsPerMile / 1.609344, CENTER)
  assert.deepEqual(proj(nyp).map(Math.round), CENTER)
  const miles = (p) => Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1]) / unitsPerMile
  assert.ok(Math.abs(miles(proj(was)) - 205) < 5, `WAS ${miles(proj(was))}`)   // ~205 mi as the crow flies
  assert.ok(Math.abs(miles(proj(bos)) - 190) < 5, `BOS ${miles(proj(bos))}`)
  assert.ok(proj(was)[1] > CENTER[1] && proj(bos)[0] > CENTER[0])               // south (y down) and east
})

test('a radius map: dots inside the circle, the dotmap-points.json shape, markers and home', () => {
  const m = radiusMap(data, 'NYP')
  assert.equal(m.stride, 6); assert.deepEqual(m.home, CENTER)
  const n = m.dots.length / 6
  assert.ok(Number.isInteger(n) && n > 2000, `${n} dots`)
  for (let i = 0; i < m.dots.length; i += 6) {
    const [x, y, o, li] = m.dots.slice(i, i + 4)
    assert.ok(Math.hypot(x - CENTER[0], y - CENTER[1]) <= RADIUS_UNITS + 0.01)
    assert.ok(o > 0 && o <= 0.95)
    assert.ok(li === -1 || (li >= 0 && li < m.lineLen.length && m.lineLen[li] > 0))
  }
  assert.ok(m.markers.length >= 1 && m.markers.length <= 6)
  for (const [x, y] of m.markers) assert.ok(Math.hypot(x - CENTER[0], y - CENTER[1]) <= RADIUS_UNITS)
})

test('only land gets dots: New Orleans has the Gulf to its south, Denver is land all round', () => {
  const below = (m) => { let n = 0; for (let i = 0; i < m.dots.length; i += 6) if (m.dots[i + 1] > CENTER[1] + 200) n++; return n }
  const above = (m) => { let n = 0; for (let i = 0; i < m.dots.length; i += 6) if (m.dots[i + 1] < CENTER[1] - 200) n++; return n }
  const nol = radiusMap(data, 'NOL'), den = radiusMap(data, 'DEN')
  assert.ok(below(nol) < above(nol) / 4, `NOL south ${below(nol)} vs north ${above(nol)}`)
  assert.ok(den.dots.length > nol.dots.length)
})

test('the rim fades to the floor', () => {
  const m = radiusMap(data, 'DEN', { floor: 0.07 })
  for (let i = 0; i < m.dots.length; i += 6) {
    const r = Math.hypot(m.dots[i] - CENTER[0], m.dots[i + 1] - CENTER[1])
    if (r > RADIUS_UNITS - 3) assert.ok(m.dots[i + 2] < 0.08, `rim dot ${m.dots[i + 2]}`)
  }
})

test('unknown or hostile stop ids give no map', () => {
  for (const id of ['NOPE', '__proto__', 'constructor', 'toString', '', null, undefined, 42]) assert.equal(radiusMap(data, id), null)
})

test('the station sits well inside the screen on a phone and a desktop', () => {
  for (const [W, H] of [[390, 844], [1440, 900], [1920, 1080]]) {
    const [sx, sy] = project(viewMatrix(camera({ W, H, ...SETTINGS })), CENTER[0], CENTER[1], 30)
    assert.ok(Math.abs(sx) < 0.3 && Math.abs(sy) < 0.6, `${W}x${H}: ${sx}, ${sy}`)
  }
})

test('Florida, Washington and Oregon stations reach 600 miles; everywhere else 400', () => {
  for (const id of ['MIA', 'TPA', 'JAX', 'SEA', 'SPK', 'PDX', 'SLM', 'EUG']) assert.equal(milesFor(data, id), 600, id)
  for (const id of ['NYP', 'NOL', 'CHI', 'DEN', 'EMY', 'SAV']) assert.equal(milesFor(data, id), 400, id)
  for (const id of ['NOPE', '__proto__', null]) assert.equal(milesFor(data, id), 400)
  // 600 mi from Miami takes in Jacksonville (~325 mi) well inside; at 400 it would sit nearer the rim
  const far = (m, id) => { const p = azimuthalEquidistant(data.stations.MIA, 6371 * RADIUS_UNITS / (m * 1.609344), CENTER)(data.stations[id]); return Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1]) / RADIUS_UNITS }
  assert.ok(far(600, 'JAX') < 0.6 && far(400, 'JAX') > 0.75)
  // and the map builds at that size
  assert.ok(radiusMap(data, 'MIA').markers.length >= 1)
})
