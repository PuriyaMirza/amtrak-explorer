import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parseRadiusData, milesFor, CENTER } from '../dotmap-radius.js'
import { SETTINGS, camera, viewMatrix, project } from '../dotmap-motion.js'

const read = (f) => fs.readFileSync(new URL('../dotmap-radius/' + f, import.meta.url), 'utf8')
const data = parseRadiusData(JSON.parse(read('land.json')), JSON.parse(read('routes.json')), read('stations.txt'))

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
  // laptops (wide): 600 for every station, known or not; phones unchanged above
  for (const id of ['NYP', 'MIA', 'CHI', 'NOPE']) assert.equal(milesFor(data, id, { wide: true }), 600, id)
  assert.equal(milesFor(data, 'NYP', { wide: false }), 400)
})
