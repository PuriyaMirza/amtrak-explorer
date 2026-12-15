import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { REGIONS, STATE_REGION, STATE_CODES, NEC_STATIONS, regionFor, stationRegions, containsPoint, distanceKm } from '../regions.js'
import { assign, parseStations, seedSql, HAND } from '../scripts/build-regions.js'

test('region list as signed off: NYP Mid-Atlantic, every other NY station Upstate', () => {
  assert.equal(regionFor('NY', 'NYP'), 'Mid-Atlantic')
  for (const id of ['YNY', 'NRO', 'CRT', 'ALB']) assert.equal(regionFor('NY', id), 'Upstate NY')
  assert.equal(regionFor('DC', 'WAS'), 'Mid-Atlantic')
  assert.equal(regionFor('TX', 'DAL'), 'South')
  assert.equal(regionFor('CA', 'LAX'), 'West')
  assert.equal(regionFor('ON', 'TWO'), 'Canada')
  assert.equal(regionFor('HI', 'X'), null)
  assert.equal(regionFor('ZZ', 'X'), null)
})

test('every state in the 48 + DC maps to exactly one region; every region is listed', () => {
  const mainland = Object.values(STATE_CODES).filter((c) => c !== 'AK' && c !== 'HI')
  assert.equal(mainland.length, 49)
  for (const c of mainland) assert.ok(STATE_REGION[c], `no region for ${c}`)
  for (const r of Object.values(STATE_REGION)) assert.ok(REGIONS.includes(r))
})

const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]

test('containsPoint: inside, outside, in a hole, in a second polygon', () => {
  const donut = { type: 'Polygon', coordinates: [square(0, 0, 10, 10), square(4, 4, 6, 6)] }
  assert.equal(containsPoint(donut, [1, 1]), true)
  assert.equal(containsPoint(donut, [5, 5]), false)
  assert.equal(containsPoint(donut, [11, 1]), false)
  const multi = { type: 'MultiPolygon', coordinates: [[square(0, 0, 1, 1)], [[...square(5, 5, 6, 6)]]] }
  assert.equal(containsPoint(multi, [5.5, 5.5]), true)
})

test('distanceKm: about 111 km per degree of latitude', () => {
  const g = { type: 'Polygon', coordinates: [square(0, 0, 1, 1)] }
  assert.ok(Math.abs(distanceKm(g, [0.5, 2]) - 110.57) < 0.1)
})

const shapes = [
  { code: 'NY', geometry: { type: 'Polygon', coordinates: [square(-80, 40, -72, 45)] } },
  { code: 'NJ', geometry: { type: 'Polygon', coordinates: [square(-75.5, 38.9, -74, 40)] } },
]

test('assign: inside, near (just off the outline), hand list wins, far away is unplaced', () => {
  const { rows, near, unplaced } = assign([
    { id: 'NYP', lat: 40.75, lon: -73.99 },
    { id: 'ALB', lat: 42.64, lon: -73.74 },
    { id: 'NWK', lat: 39.5, lon: -74.5 },
    { id: 'EDGE', lat: 40.0, lon: -71.95 }, // ~4 km east of the NY box
    { id: 'NFS', lat: 43.1, lon: -79.06 }, // inside the NY box, but hand-listed as ON
    { id: 'FAR', lat: 30, lon: -100 },
  ], shapes)
  const by = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.deepEqual([by.NYP.state, by.NYP.region], ['NY', 'Mid-Atlantic'])
  assert.deepEqual([by.ALB.state, by.ALB.region], ['NY', 'Upstate NY'])
  assert.deepEqual([by.NWK.state, by.NWK.region], ['NJ', 'Mid-Atlantic'])
  assert.deepEqual([by.EDGE.state, by.EDGE.how], ['NY', 'near'])
  assert.deepEqual([by.NFS.state, by.NFS.region, by.NFS.how], ['ON', 'Canada', 'hand'])
  assert.equal(near.length, 1)
  assert.deepEqual(unplaced.map((u) => u.id), ['FAR'])
})

test('hand list: every entry has a region', () => {
  for (const [id, state] of Object.entries(HAND)) assert.ok(regionFor(state, id), id)
})

test('parseStations: rejects a line that is not "ID LAT LON"', () => {
  assert.deepEqual(parseStations('NYP 40.75 -73.99\n'), [{ id: 'NYP', lat: 40.75, lon: -73.99 }])
  assert.throws(() => parseStations("NY'P 40 -73"))
  assert.throws(() => parseStations('NYP forty -73'))
})

test('seedSql: sorted, upsert, refuses a quote', () => {
  const sql = seedSql([
    { id: 'PHL', state: 'PA', region: 'Mid-Atlantic' },
    { id: 'ALB', state: 'NY', region: 'Upstate NY' },
  ])
  assert.ok(sql.indexOf("('ALB'") < sql.indexOf("('PHL'"))
  assert.match(sql, /on conflict \(stop_id\) do update/)
  assert.throws(() => seedSql([{ id: 'X', state: "N'Y", region: 'West' }]))
})

test('the committed seed: 535 stations (525 + 10 short names, 2026-12-15), signed-off spot checks', () => {
  const seed = readFileSync(new URL('../sql/002_station_regions.sql', import.meta.url), 'utf8')
  const rows = [...seed.matchAll(/\('([A-Z0-9]+)', '([A-Z]{2})', '([A-Za-z -]+)'\)/g)]
    .map(([, id, state, region]) => ({ id, state, region }))
  assert.equal(rows.length, 535)
  const by = Object.fromEntries(rows.map((r) => [r.id, r]))
  assert.equal(by.NYP.region, 'Mid-Atlantic')
  for (const id of ['YNY', 'NRO', 'CRT']) assert.equal(by[id].region, 'Upstate NY')
  assert.deepEqual([by.BLF.state, by.TXA.state, by.NFS.state], ['VT', 'AR', 'ON'])
  assert.deepEqual([by.TPA.state, by.SLM.state, by.RNO.state, by.DAV.state], ['FL', 'OR', 'NV', 'CA'])   // short names, once filtered out
  for (const r of rows) assert.ok(REGIONS.includes(r.region), r.id)
})

test('Northeast Corridor: Washington–Boston main line only (29), no Hartford line, no Virginia', () => {
  assert.equal(NEC_STATIONS.size, 29)
  for (const id of ['WAS', 'BAL', 'PHL', 'NYP', 'NRO', 'NHV', 'PVD', 'BOS']) assert.ok(NEC_STATIONS.has(id), id)
  for (const id of ['HFD', 'SPG', 'RVR', 'NFK', 'RNK', 'ALX', 'HAR']) assert.ok(!NEC_STATIONS.has(id), id)
  assert.deepEqual(stationRegions('Mid-Atlantic', 'NYP'), ['Mid-Atlantic', 'Northeast Corridor'])
  assert.deepEqual(stationRegions('New England', 'HFD'), ['New England'])
  assert.deepEqual(stationRegions(null, 'NYP'), [])
})

test('every NEC station is in the seed, in a DC–MA state', () => {
  const seed = readFileSync(new URL('../sql/002_station_regions.sql', import.meta.url), 'utf8')
  const state = Object.fromEntries([...seed.matchAll(/\('([A-Z0-9]+)', '([A-Z]{2})'/g)].map(([, id, st]) => [id, st]))
  for (const id of NEC_STATIONS) assert.ok(['DC', 'MD', 'DE', 'PA', 'NJ', 'NY', 'CT', 'RI', 'MA'].includes(state[id]), id)
})
