// Tests the pure half of filters.js (PRD §7.1 B6). The sliders are checked in a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_FILTERS, filtersFromQuery, filtersToParams, isFiltered, matchLine, suggestionLabel,
  applySuggestion, windowLabel, clockLabel, hhmm, FILTER_KEYS } from '../filters.js'
import { finderParams } from '../finder.js'

test('clockLabel and hhmm', () => {
  assert.deepEqual([0, 420, 720, 1320, 1425].map(clockLabel), ['12:00 AM', '7:00 AM', '12:00 PM', '10:00 PM', '11:45 PM'])
  assert.equal(hhmm(1080), '18:00')
})

test('URL round trip: filters -> params -> filters', () => {
  const f = { skipAcela: true, noOvernight: true, departAfter: 420, backBefore: 1320, minHours: 6, maxOneWay: 4, regions: ['nec', 'ne'] }
  const p = filtersToParams(f)
  assert.deepEqual(p, { skipAcela: '1', noOvernight: '1', departAfter: '07:00', backBefore: '22:00', minHours: '6', maxOneWay: '4', region: 'nec,ne' })
  assert.deepEqual(filtersFromQuery(new URLSearchParams(p).toString()), f)
  assert.deepEqual(filtersToParams(DEFAULT_FILTERS), {})
  assert.equal(isFiltered(DEFAULT_FILTERS), false)
  assert.equal(isFiltered(f), true)
})

test('filtersFromQuery ignores anything not exactly the expected shape', () => {
  const hostile = '?skipAcela=true&noOvernight=<script>&departAfter=18:00;drop&backBefore=24:00' +
    '&minHours=25&maxOneWay=11&extra=1'
  assert.deepEqual(filtersFromQuery(hostile), DEFAULT_FILTERS)
  // Off the 15-minute grid: ignored (the slider can't show it).
  assert.equal(filtersFromQuery('?departAfter=18:07').departAfter, null)
  // A window that ends before it starts: both dropped.
  const crossed = filtersFromQuery('?departAfter=20:00&backBefore=08:00')
  assert.equal(crossed.departAfter, null)
  assert.equal(crossed.backBefore, null)
})

test('finderParams carries only the active filters, in the API names', () => {
  assert.equal(finderParams({ from: 'NYP', leave: '2026-12-18', back: '2026-12-20' }),
    'out=2026-12-18&back=2026-12-20&from=NYP')
  assert.equal(finderParams({ from: 'NYP', leave: '2026-12-18', back: '2026-12-20',
    filters: { ...DEFAULT_FILTERS, departAfter: 360, maxOneWay: 4 } }),
  'out=2026-12-18&back=2026-12-20&from=NYP&departAfter=06%3A00&maxOneWay=4')
})

test('matchLine and windowLabel', () => {
  assert.equal(matchLine({ matched: 23, total: 41 }), '23 of 41 destinations match')
  assert.equal(matchLine({ outsideFeed: true }), '')
  assert.equal(windowLabel(DEFAULT_FILTERS), 'Any time')
  assert.equal(windowLabel({ ...DEFAULT_FILTERS, departAfter: 420, backBefore: 1320 }), '7:00 AM – 10:00 PM')
  assert.equal(windowLabel({ ...DEFAULT_FILTERS, departAfter: 420 }), '7:00 AM – any time')
})

test('suggestion chips: labels and applying them', () => {
  const f = { ...DEFAULT_FILTERS, skipAcela: true, departAfter: 1410, minHours: 12, maxOneWay: 2 }
  const cases = [
    [{ key: 'maxOneWay', value: 4, unlock: 12 }, 'Max travel 4h +12', { maxOneWay: 4 }],
    [{ key: 'maxOneWay', value: null, unlock: 20 }, 'Any travel time +20', { maxOneWay: null }],
    [{ key: 'skipAcela', value: false, unlock: 5 }, 'Allow Acela +5', { skipAcela: false }],
    [{ key: 'departAfter', value: '21:30', unlock: 1 }, 'Leave after 9:30 PM +1', { departAfter: 1290 }],
    [{ key: 'minHours', value: 6, unlock: 3 }, 'At least 6h there +3', { minHours: 6 }],
    [{ key: 'minHours', value: 0, unlock: 9 }, 'Any stay +9', { minHours: 0 }],
    [{ key: 'backBefore', value: null, unlock: 2 }, 'Back any time +2', { backBefore: null }],
  ]
  for (const [s, label, change] of cases) {
    assert.equal(suggestionLabel(s), label)
    assert.deepEqual(applySuggestion(f, s), { ...f, ...change })
  }
  // An unknown key from the server is ignored, never shown or applied.
  assert.equal(suggestionLabel({ key: '<img>', value: 1, unlock: 1 }), null)
  assert.deepEqual(applySuggestion(f, { key: 'nope', value: 1 }), f)
})

// ---- B8: region chips ----

test('B8: region in the URL: known keys only, canonical order, back out the same', () => {
  const f = filtersFromQuery('?region=mw,ne,mw')
  assert.deepEqual(f.regions, ['ne', 'mw'])
  assert.equal(filtersToParams(f).region, 'ne,mw')
  assert.deepEqual(filtersFromQuery('?region=ne,mars').regions, ['ne'])
  for (const bad of ['NE', 'ne;x', '<img>', 'ne,,mw', '']) assert.deepEqual(filtersFromQuery(`?region=${encodeURIComponent(bad)}`).regions, [], bad)
  assert.equal(isFiltered({ ...DEFAULT_FILTERS, regions: ['ca'] }), true)
  assert.equal(filtersToParams(DEFAULT_FILTERS).region, undefined)
  assert.ok(FILTER_KEYS.includes('region'))
})

test('B8: "Any region" suggestion clears the regions', () => {
  const s = { key: 'region', value: null, unlock: 7 }
  assert.equal(suggestionLabel(s), 'Any region +7')
  assert.deepEqual(applySuggestion({ ...DEFAULT_FILTERS, regions: ['west'] }, s).regions, [])
})
