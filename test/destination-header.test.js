// destinationHtml() — the destination header card in index.html (PRD §7.1 B3).
// Lifted out of index.html (not copied), like render-answer.test.js, so this
// tests the shipping code; if a marker moves, the lift fails loudly.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const INDEX = join(import.meta.dirname, '..', 'index.html')

function slice(html, from, to) {
  const start = html.indexOf(from)
  const end = html.indexOf(to, start)
  assert.ok(start >= 0, `"${from}" not found in index.html`)
  assert.ok(end > start, `"${to}" not found after "${from}" in index.html`)
  return html.slice(start, end)
}

function liftDestinationHtml() {
  const html = readFileSync(INDEX, 'utf8')
  const escape = slice(html, 'const escapeHtml =', '// The prompt (v5)')
  const search = slice(html, 'function routeKind', '// Debounce:')
  const { destinationHtml, destinationDay } = new Function(`${escape}\n${search}; return { destinationHtml, destinationDay }`)()
  assert.equal(typeof destinationHtml, 'function', 'destinationHtml was not defined by the lifted source')
  return { destinationHtml, destinationDay }
}

const { destinationHtml, destinationDay } = liftDestinationHtml()
const ATTACK = '<img src=x onerror=alert(1)>'

// The shape api/destination.js returns (see destination.js), for NYP -> BOS
// on Thursday 2026-10-29, as in test/destination.test.js.
const train = (t, depart, duration) => ({ train: t, depart, duration })
const BASE = {
  ok: true,
  outsideFeed: false,
  from: { stop_id: 'NYP', name: 'New York Penn Station' },
  to: { stop_id: 'BOS', name: 'Boston South Station' },
  date: '2026-10-29',
  weekday: 'thursday',
  trainsPerDay: 5,
  fastest: train('2999', '11:30 PM', '1h 40m'),
  median: { minutes: 254, duration: '4h 14m' },
  earliest: train('66', '5:44 AM', '4h 21m'),
  latest: train('2999', '11:30 PM', '1h 40m'),
  routes: ['Northeast Regional', 'Acela'],
  medianPartial: false,
  notes: [],
}
const count = (html, re) => (html.match(re) || []).length

test('normal day: From / To, five stat tiles, route pills, Amtrak link, holiday line', () => {
  const out = destinationHtml(BASE)
  assert.match(out, /<p class="dest-eyebrow">From<\/p><p class="dest-name">New York Penn Station<\/p>/)
  assert.match(out, /<p class="dest-eyebrow">To<\/p><h3 class="dest-name">Boston South Station<\/h3>/)
  assert.equal(count(out, /class="stat"/g), 5)
  assert.match(out, /1h 40m<\/span><span class="stat-label">Fastest · train 2999/)
  assert.match(out, /4h 14m<\/span><span class="stat-label">Median</)
  assert.match(out, />5<\/span><span class="stat-label">Trains that day/)
  assert.match(out, />5:44 AM<\/span><span class="stat-label">First departure \(ET\)/)
  assert.match(out, />11:30 PM<\/span><span class="stat-label">Last departure \(ET\)/)
  assert.match(out, /<p class="dest-eyebrow">Routes<\/p>/)
  assert.equal(count(out, /class="pill pill--soft"/g), 2)
  assert.match(out, /href="https:\/\/www\.amtrak\.com\/" target="_blank" rel="noopener noreferrer"/)
  assert.match(out, /Holiday schedules are not modeled/)
  assert.doesNotMatch(out, /close-destination/, 'no Close button since the 2026-12-17 redesign')
})

test('the day goes in the card header: destinationDay', () => {
  assert.equal(destinationDay(BASE), 'thursday 2026-10-29')
  assert.equal(destinationDay({ ok: false }), '')
})

test('one train: singular label; a partial median says so', () => {
  assert.match(destinationHtml({ ...BASE, trainsPerDay: 1 }), /Train that day</)
  assert.match(destinationHtml({ ...BASE, medianPartial: true }), /Median \(first 100 trains\)/)
})

test('no trains that day: says so, no tiles', () => {
  const out = destinationHtml({ ...BASE, trainsPerDay: 0, fastest: null, median: null, earliest: null, latest: null, routes: [] })
  assert.match(out, /No direct train from New York Penn Station on thursday 2026-10-29/)
  assert.equal(count(out, /class="stat"/g), 0)
})

test('outside the feed: says there is no data, not "no trains"', () => {
  const out = destinationHtml({ ...BASE, outsideFeed: true })
  assert.match(out, /No schedule data for/)
  assert.doesNotMatch(out, /No direct train/)
})

test('a station that did not match shows the server note as text', () => {
  const out = destinationHtml({ ok: false, notes: [`No station matches to "${ATTACK}".`] })
  assert.ok(!out.includes('<img'), 'raw <img> reached the HTML')
  assert.match(out, /&lt;img/)
})

test('hostile names and routes are shown as text, never run', () => {
  const out = destinationHtml({
    ...BASE,
    from: { stop_id: 'NYP', name: ATTACK },
    to: { stop_id: '"><b>', name: ATTACK },
    routes: [ATTACK],
    fastest: train(ATTACK, '1:00 AM', '1h 00m'),
  })
  assert.ok(!out.includes('<img'), 'raw <img> reached the HTML')
  assert.ok(!out.includes('"><b>'), 'a quote broke out')
})

// ---- B8: "Name, ST" (the Northeast Corridor pill was dropped in the 2026-12-17 redesign) ----

test('B8: "Philadelphia, PA", no region pill, no stop_id line', () => {
  const out = destinationHtml({ ...BASE, to: { stop_id: 'PHL', name: 'Philadelphia', state: 'PA', regions: ['Mid-Atlantic', 'Northeast Corridor'] } })
  assert.match(out, /<h3 class="dest-name">Philadelphia, PA<\/h3><\/div>/)
  assert.doesNotMatch(out, /dest-id/)
  assert.doesNotMatch(out, /Mid-Atlantic|Northeast Corridor/, 'region names are not shown in the header')
})

test('B8: Canada shows the province', () => {
  const two = destinationHtml({ ...BASE, to: { stop_id: 'TWO', name: 'Toronto', state: 'ON', regions: ['Canada'] } })
  assert.match(two, /Toronto, ON<\/h3>/)
})

test('B8: no state -> the stop_id line stays; hostile state text is escaped', () => {
  const none = destinationHtml({ ...BASE, to: { stop_id: 'BOS', name: 'Boston South Station', state: null, regions: [] } })
  assert.match(none, /<h3 class="dest-name">Boston South Station<\/h3><p class="dest-id">BOS<\/p>/)
  const hostile = destinationHtml({ ...BASE, to: { stop_id: 'X', name: 'X', state: ATTACK, regions: [ATTACK] } })
  assert.doesNotMatch(hostile, /<img/)
})

test('B9: a sixth tile "207 miles · Estimated distance", never "route distance"', () => {
  const out = destinationHtml({ ...BASE, distance: { miles: 207, stops: 14, train: '1168' } })
  assert.equal(count(out, /class="stat"/g), 6)
  assert.match(out, />207 miles<\/span><span class="stat-label">Estimated distance/)
  assert.match(out, /title="Straight lines between the stops of train 1168/)
  assert.doesNotMatch(out, /route distance/i)
  assert.equal(count(destinationHtml({ ...BASE, distance: null }), /class="stat"/g), 5, 'no estimate, no tile')
})

test('B9: "Show on map" carries the stop_id (escaped)', () => {
  assert.match(destinationHtml(BASE), /data-action="show-on-map" data-stop="BOS">Show on map</)
  const out = destinationHtml({ ...BASE, to: { ...BASE.to, stop_id: '"><img src=x>' }, distance: { miles: 1, train: '"><b>' } })
  assert.doesNotMatch(out, /<img|<b>/)
})
