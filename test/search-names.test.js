// Search finds stations by our names and nicknames too (2026-12-16): the feed calls NYP
// "Ny Moynihan Train Hall At Penn Station" and all three Boston stations "Boston".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extraStationIds, searchTrains } from '../search.js'

test('typed names that the feed name misses still find the station', () => {
  assert.deepEqual(extraStationIds('New York'), ['NYP'])
  assert.deepEqual(extraStationIds('  new york  '), ['NYP'])   // phones add a space
  assert.deepEqual(extraStationIds('NYC'), ['NYP'])
  assert.deepEqual(extraStationIds('Back Bay'), ['BBY'])
  assert.deepEqual(extraStationIds('Boston South'), ['BOS'])
  assert.deepEqual(extraStationIds('North Station'), ['BON'])
  assert.deepEqual(extraStationIds('DC'), ['WAS'])
  assert.deepEqual(extraStationIds('state street'), ['STS'])
})

test('nothing extra for short, unknown or hostile text', () => {
  for (const q of ['', 'x', 'zzz', "'; drop table stops;--", '__proto__', 'constructor']) assert.deepEqual(extraStationIds(q), [], q)
})

test('searchTrains: ids go in as a parameter, LIKE wildcards are dropped, display names added', async () => {
  const calls = []
  const sql = (strings, ...values) => {
    calls.push({ text: strings.join('$'), values })
    return Promise.resolve(calls.length === 1
      ? [{ stop_id: 'NYP', stop_name: 'Ny Moynihan Train Hall At Penn Station', stop_timezone: 'America/New_York', routes: [] }]
      : [])
  }
  const { stations } = await searchTrains(sql, { query: ' New York% ', nicknames: true })
  const [stationQuery] = calls
  assert.ok(stationQuery.values.includes('%New York%'))          // trimmed, % removed
  assert.ok(stationQuery.values.some((v) => Array.isArray(v) && v.includes('NYP')))
  assert.ok(!stationQuery.text.includes('New York'))             // typed text never in the SQL text
  assert.equal(stations[0].name, 'New York Penn Station')
  assert.equal(stations[0].stop_name, 'Ny Moynihan Train Hall At Penn Station')   // unchanged for the ask box
})

test('the ask box (no nicknames) gets no extra stations, so its eval results still hold', async () => {
  const calls = []
  const sql = (strings, ...values) => { calls.push(values); return Promise.resolve([]) }
  await searchTrains(sql, { query: 'New York' })
  assert.ok(calls[0].some((v) => Array.isArray(v) && v.length === 0))
})
