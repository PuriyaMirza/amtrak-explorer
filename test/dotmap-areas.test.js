import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { areaFor, AREA_URLS, DEFAULT_AREA } from '../dotmap-areas.js'

const index = JSON.parse(fs.readFileSync(new URL('../dotmap-areas/index.json', import.meta.url)))

test('New York Penn opens the original Northeast map, ring where it always was', () => {
  assert.deepEqual(areaFor(index, 'NYP'), { area: 'northeast', url: '/dotmap-points.json', home: [704, 634] })
  assert.equal(DEFAULT_AREA, 'northeast')
})

test('stations in other areas get that area\'s map', () => {
  assert.equal(areaFor(index, 'EMY').area, 'california')
  assert.equal(areaFor(index, 'SEA').area, 'pacific-northwest')
  assert.equal(areaFor(index, 'CHI').area, 'midwest')
  assert.equal(areaFor(index, 'MIA').area, 'southeast')
  assert.equal(areaFor(index, 'NOL').area, 'texas')
})

test('a station in no area, or junk, keeps the current map (null)', () => {
  for (const id of ['DEN', 'MTR', 'NOPE', '__proto__', 'constructor', '', null, undefined, 42]) assert.equal(areaFor(index, id), null, String(id))
  assert.equal(areaFor(null, 'NYP'), null)
})

test('the URL only ever comes from our fixed list', () => {
  const evil = { stations: { X: ['https://evil.example/x.json', 1, 2], Y: ['toString', 1, 2], Z: ['california', 'a', 2] } }
  assert.equal(areaFor(evil, 'X'), null); assert.equal(areaFor(evil, 'Y'), null); assert.equal(areaFor(evil, 'Z'), null)
  for (const { area, url } of Object.values(index.stations).map(([a]) => areaFor({ stations: { s: [a, 0, 0] } }, 's'))) assert.equal(url, AREA_URLS[area])
})

test('every area file the list names exists, and every area has stations', () => {
  for (const [area, url] of Object.entries(AREA_URLS)) {
    assert.ok(fs.existsSync(new URL('..' + url, import.meta.url)), url)
    assert.ok(Object.values(index.stations).some(([a]) => a === area), area)
  }
})
