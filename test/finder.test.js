// Tests finder.js (PRD §7.1 B5): the pure half, and what the results say about past delays
// (B10) with a fake document. The rest of the DOM half is checked in a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nextFriday, backDate, stripDays, stripWeeks, dayLabel, finderParams,
  summaryText, nightsLabel, STRIP_DAYS, mountFinder } from '../finder.js'
import { shortDate } from '../schedule.js'
import { FakeNode, byClass, settle } from './helpers.js'

test('nextFriday: today counts, otherwise the coming Friday', () => {
  assert.equal(nextFriday('2026-12-18'), '2026-12-18') // a Friday
  assert.equal(nextFriday('2026-12-12'), '2026-12-18') // Saturday
  assert.equal(nextFriday('2026-12-19'), '2026-12-25')
})

test('backDate: leave + nights, across a year end', () => {
  assert.equal(backDate('2026-12-18', 0), '2026-12-18')
  assert.equal(backDate('2026-12-30', 3), '2027-01-02')
})

test('stripDays: 14 days, letters, day types and holiday names', () => {
  const days = stripDays('2026-12-20')
  assert.equal(days.length, STRIP_DAYS)
  assert.deepEqual(days.slice(0, 7).map((d) => d.letter).join(''), 'SMTWTFS')
  assert.equal(days[0].dayType, 'sunday')
  assert.equal(days[1].dayType, 'weekday')
  assert.equal(days[6].dayType, 'saturday')
  assert.equal(days.find((d) => d.date === '2026-12-25').holiday, 'Christmas Day')
  assert.equal(days.find((d) => d.date === '2027-01-01').holiday, "New Year's Day")
  assert.equal(days.filter((d) => d.holiday).length, 2)
})

test('dayLabel: leave date, trip days and the holiday caveat for screen readers', () => {
  const [, , , , , christmas, sat] = stripDays('2026-12-20')
  const range = { leave: '2026-12-25', back: '2026-12-27' }
  assert.equal(dayLabel(christmas, range), 'Friday, December 25, leave date, Christmas Day, holiday schedule may differ')
  assert.equal(dayLabel(sat, range), 'Saturday, December 26, during the trip')
})

test('shortDate and nightsLabel', () => {
  assert.equal(shortDate('2026-12-18'), 'Fri, Dec 18')
  assert.deepEqual([0, 1, 2, 5].map(nightsLabel), ['Day trip', '1 night', '2 nights', '5 nights'])
})

test('finderParams: only out, back and from, URL-encoded', () => {
  assert.equal(finderParams({ from: 'NYP', leave: '2026-12-18', back: '2026-12-20' }),
    'out=2026-12-18&back=2026-12-20&from=NYP')
  assert.equal(finderParams({ from: 'a&b=c', leave: 'x', back: 'y' }), 'out=x&back=y&from=a%26b%3Dc')
})

test('summaryText: matched count, singular, zero and outside the feed', () => {
  const from = { stop_id: 'NYP', name: 'New York Penn Station' }
  assert.equal(summaryText({ from, total: 191, matched: 51 }),
    '51 destinations have a direct round trip from New York Penn Station.')
  assert.equal(summaryText({ from, total: 1, matched: 1 }),
    '1 destination has a direct round trip from New York Penn Station.')
  assert.match(summaryText({ from, total: 0, matched: 0 }), /^No round trips/)
  assert.equal(summaryText({ outsideFeed: true, notes: ['Outside the data.'] }), 'Outside the data.')
  assert.equal(summaryText(null), '')
})

test('stripWeeks: whole Sunday–Saturday weeks covering the 14 pickable days; earlier days are past', () => {
  const thu = stripWeeks('2026-12-17') // a Thursday
  assert.equal(thu.length, 21)
  assert.equal(thu[0].date, '2026-12-13')
  assert.equal(thu.at(-1).date, '2027-01-02')
  assert.deepEqual(thu.filter((c) => c.past).map((c) => c.date), ['2026-12-13', '2026-12-14', '2026-12-15', '2026-12-16'])
  assert.equal(thu.filter((c) => !c.past).length, 21 - 4)
  const sun = stripWeeks('2026-12-20') // a Sunday: exactly two weeks, nothing past
  assert.equal(sun.length, 14)
  assert.equal(sun.filter((c) => c.past).length, 0)
  for (const w of [thu, sun]) assert.equal(w[0].letter, 'S')
})

test('B10: the period of the delay figures stands above the cards, and goes when they do', async () => {
  const leg = { train: '171', route: 'Northeast Regional', depart: '8:00 AM', arrive: '9:30 AM', duration: '1h 30m', arriveDayOffset: 0, delay: null }
  const result = {
    from: { stop_id: 'NYP', name: 'New York Penn Station' }, outDate: '2026-12-18', returnDate: '2026-12-20', nights: 2, matched: 1, total: 1,
    destinations: [{ station: { stop_id: 'PHL', name: 'Philadelphia' }, best: { out: leg, back: leg, minutesAtDestination: 3000 }, pairCount: 1, fastestMinutes: 90 }],
    notes: ['Holidays are not modelled.'], delayPeriod: 'Jul 2025 – Jun 2026',
  }
  const root = new FakeNode('div')
  let answer
  mountFinder(root, { today: '2026-12-16', getHome: () => result.from, fetchJson: () => answer() })
  const press = async (next) => {
    answer = next
    root.find(byClass('finder-view')).listeners.click()
    await settle()
    const parts = root.find(byClass('finder-results')).children
    const line = parts.findIndex((n) => n.className === 'answer-note')
    assert.ok(line >= 0 && line < parts.findIndex((n) => n.className === 'trip-list'), 'before the first card')
    return [parts[line].textContent, root.findAll(byClass('trip-card')).length]
  }
  assert.deepEqual(await press(async () => result), ['Past delays: Jul 2025 – Jun 2026, all days of the week together.', 1])
  assert.deepEqual(await press(async () => ({ ...result, delayPeriod: null })), ['', 1])
  await press(async () => result)
  assert.deepEqual(await press(async () => { throw new Error('offline') }), ['', 0])
})
