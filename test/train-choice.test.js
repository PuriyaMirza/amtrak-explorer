// Tests train-choice.js (PRD §7.2 B11), "Which train?": the rule, the words, and the list and
// date field with a fake document. How it looks and scrolls was checked in a browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { morePunctual, minutesWithDelays, differenceText, trainRow, firstFrom, statusText, dayWords,
  mountTrainList, mountDayField, NOTE, TRAINS_PER_PAGE } from '../train-choice.js'
import { MIN_LATE } from '../delay-text.js'
import { FakeNode, fakeDoc, byClass } from './helpers.js'

// `share` in percent of 10,000 passengers; `lost` = minutes per passenger, spread over everyone
const late = (share, lost = 0) => ({ passengers: 10000, latePassengers: share * 100, lateMinutes: lost * 10000 })
const run = (train, depart, minutes, delay, route = 'Northeast Regional') =>
  ({ train, route, depart, arrive: '11:59 PM', arriveDayOffset: 0, durationMinutes: minutes, ...(delay !== undefined && { delay }) })
const names = (list) => list.map((t) => t.train)

// New York to Boston, Friday Jan 8 2027: the live timetable, and the FRA's rows added up
const R184 = { train: '184', route: 'Northeast Regional', depart: '5:07 PM', arrive: '9:36 PM', arriveDayOffset: 0, durationMinutes: 269,
  delay: { passengers: 28079, latePassengers: 3824, lateMinutes: 812 * 41 + 1837 * 40 + 1175 * 66 } }
const R94 = { train: '94', route: 'Northeast Regional', depart: '5:38 PM', arrive: '10:06 PM', arriveDayOffset: 0, durationMinutes: 268,
  delay: { passengers: 30106, latePassengers: 10993, lateMinutes: 3086 * 41 + 1996 * 42 + 1938 * 74 + 3973 * 43 } }

// ---- the rule ----

test('the spec\'s example: the 5:38 PM to Boston names the 5:07 PM', () => {
  const day = [R184, R94]
  assert.deepEqual(morePunctual(R94, day), [R184])
  assert.deepEqual(trainRow(R94, day), {
    times: '5:38 PM → 10:06 PM', arrivePill: null, name: 'Regional 94', duration: '4h 28m, 4h 45m with delays',
    late: '37% late', noData: null, earlier: null,
    picks: [{ train: R184, name: '5:07 PM Regional', late: '14% late', difference: 'leaves 31 min earlier, 9 min shorter with delays' }],
  })
  assert.deepEqual(trainRow(R184, day).picks, [], 'and not the other way round')
})

test('10 points less late, 60 minutes apart, 30 minutes longer: just enough counts, just over does not', () => {
  const mine = run('1', '12:00 PM', 100, late(30))
  const suggested = (...others) => names(morePunctual(mine, [mine, ...others]))
  assert.deepEqual(suggested(run('2', '12:10 PM', 100, late(20))), ['2'], '0.3 - 0.2 is a hair under 0.1 for a computer')
  assert.deepEqual(suggested(run('2', '12:10 PM', 100, late(20.01))), [])
  assert.deepEqual(suggested(run('2', '11:00 AM', 100, late(20)), run('3', '1:00 PM', 100, late(20))), ['2', '3'])
  assert.deepEqual(suggested(run('2', '10:59 AM', 100, late(20)), run('3', '1:01 PM', 100, late(20))), [])
  assert.deepEqual(suggested(run('2', '12:10 PM', 130, late(20))), ['2'])
  assert.deepEqual(suggested(run('2', '12:10 PM', 131, late(20))), [])
  assert.deepEqual(suggested(run('2', '12:10 PM', 125, late(20, 6))), [], 'delays count: 131 min')
  const slow = run('4', '12:00 PM', 100, late(30, 40))
  assert.deepEqual(names(morePunctual(slow, [slow, run('2', '12:10 PM', 165, late(20, 5))])), ['2'], 'on both sides: 170 against 140')
})

test('at most two: the nearest before and the nearest after; the same minute counts as after', () => {
  const mine = run('1', '12:00 PM', 100, late(40))
  const day = [run('2', '11:15 AM', 100, late(5)), run('3', '11:40 AM', 100, late(20)), mine, run('4', '12:20 PM', 100, late(25)), run('5', '12:30 PM', 100, late(5))]
  assert.deepEqual(names(morePunctual(mine, day)), ['3', '4'])
  const twin = run('6', '12:00 PM', 100, late(10))
  assert.deepEqual(names(morePunctual(mine, [...day, twin])), ['3', '6'])
  const punctual = run('7', '12:20 PM', 100, late(10))
  assert.deepEqual(names(morePunctual(mine, [...day, punctual])), ['3', '7'], 'at the same distance: the one with the lower share')
  assert.deepEqual(morePunctual(mine, [mine]), [])
})

test('without enough data a train gets no suggestion and is never one', () => {
  const [mine, good] = [run('1', '12:00 PM', 100, late(40)), run('2', '12:10 PM', 100, late(5))]
  for (const none of [null, undefined]) {
    const unknown = run('3', '12:05 PM', 100, none)
    assert.deepEqual(morePunctual(unknown, [mine, unknown, good]), [])
    assert.deepEqual(names(morePunctual(mine, [mine, unknown, good])), ['2'])
  }
})

test('today: a train that is due to have left is not suggested', () => {
  const [gone, mine] = [run('1', '11:30 AM', 100, late(5)), run('2', '12:00 PM', 100, late(40))]
  assert.deepEqual(names(morePunctual(mine, [gone, mine], { notBefore: 690 })), ['1'], '11:30 AM on the dot')
  assert.deepEqual(morePunctual(mine, [gone, mine], { notBefore: 691 }), [])
  const row = trainRow(gone, [gone, mine], { now: 691 })
  assert.equal(row.earlier, 'Earlier today')
  assert.equal(trainRow(mine, [gone, mine], { now: 691 }).earlier, null)
  assert.equal(trainRow(gone, [gone, mine], { now: 690 }).earlier, null, 'it leaves this very minute')
  assert.equal(trainRow(gone, [gone, mine]).earlier, null, 'another day')
})

// ---- the words ----

test('with delays: averaged over all passengers, left out under 20 late ones', () => {
  assert.equal(minutesWithDelays(run('1', '1:00 PM', 100, late(50, 12.4))), 112)
  const few = (latePassengers) => run('1', '1:00 PM', 100, { passengers: 109, latePassengers, lateMinutes: latePassengers * 330 })
  assert.equal(minutesWithDelays(few(MIN_LATE - 1)), 100, 'they can all come from one bad day')
  assert.ok(minutesWithDelays(few(MIN_LATE)) > 100)
})

test('trainRow: a next-day arrival, short trips, nothing to add, short route names', () => {
  const night = { ...run('49', '3:40 PM', 1172, late(27, 21), 'Lake Shore Limited'), arrive: '11:12 AM', arriveDayOffset: 1 }
  const row = trainRow(night, [night])
  assert.deepEqual([row.times, row.arrivePill, row.name, row.duration], ['3:40 PM → 11:12 AM', '+1 day', 'Lake Shore Limited 49', '19h 32m, 19h 53m with delays'])
  assert.equal(trainRow(run('1', '1:00 PM', 45, late(0)), []).duration, '45 min')
  assert.equal(trainRow(run('1', '1:00 PM', 65, late(1, 0.4)), []).duration, '1h 05m')
  assert.equal(trainRow(run('1', '1:00 PM', 60, null, 'Amtrak Thruway Connecting Service'), []).name, 'Thruway bus 1')
  assert.equal(trainRow(run('1', '1:00 PM', 60, null, 'constructor'), []).name, 'constructor 1')
})

test('trainRow: "Not enough delay data" only between trains that have some; nothing after a failed lookup', () => {
  const [known, unknown] = [run('1', '1:00 PM', 60, late(5)), run('2', '2:00 PM', 60, null)]
  assert.equal(trainRow(unknown, [known, unknown]).noData, 'Not enough delay data')
  assert.equal(trainRow(unknown, [unknown, unknown]).noData, null, 'the block above says it for all of them')
  const failed = trainRow(run('1', '1:00 PM', 60), [run('1', '1:00 PM', 60)])
  assert.deepEqual([failed.duration, failed.late, failed.noData, failed.picks], ['1h 00m', null, null, []])
})

test('differenceText: earlier or later, longer or shorter, or the same', () => {
  const mine = run('1', '12:00 PM', 200, late(40))
  const text = (depart, minutes) => differenceText(run('2', depart, minutes, late(5)), mine)
  assert.equal(text('11:29 AM', 219), 'leaves 31 min earlier, 19 min longer with delays')
  assert.equal(text('12:10 PM', 191), 'leaves 10 min later, 9 min shorter with delays')
  assert.equal(text('12:00 PM', 200), 'leaves at the same time, same trip time with delays')
  assert.equal(text('12:01 PM', 135), 'leaves 1 min later, 1h 05m shorter with delays')
})

test('firstFrom and statusText: which trains are on the list', () => {
  const day = [run('1', '6:00 AM', 60), run('2', '11:00 AM', 60), run('3', '11:00 AM', 60), run('4', '5:00 PM', 60)]
  assert.deepEqual(['', '05:59', '11:00', '11:01', '17:01'].map((t) => firstFrom(day, t)), [0, 0, 1, 3, 4])
  assert.equal(statusText(day, ''), '4 trains. Times are Eastern (ET).')
  assert.equal(statusText(day, '11:00'), '3 of 4 trains leave at 11:00 AM ET or later.')
  assert.equal(statusText(day, '17:00'), '1 of 4 trains leaves at 5:00 PM ET or later.')
  assert.equal(statusText(day, '23:00'), 'No train leaves at 11:00 PM ET or later.')
})

test('dayWords: today by name, other days with their weekday', () => {
  assert.equal(dayWords('2026-12-31', '2026-12-31'), 'Today, Dec 31')
  assert.equal(dayWords('2027-01-08', '2026-12-31'), 'Fri, Jan 8')
})

// ---- the list ----

// 15 trains, on the hour from 6 AM; every third one is much later than the others
const label = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`
const DAY = Array.from({ length: 15 }, (_, i) => run(String(100 + i), label(6 + i), 90, late(i % 3 === 0 ? 40 : 10)))
const NOON = () => new Date('2027-01-08T17:10:00Z') // 12:10 PM in New York
const text = (node) => node.textContent.replace(/\s+/g, ' ').trim()

function mount(options = {}) {
  const root = new FakeNode('div')
  const calls = []
  mountTrainList(root, { trains: DAY, date: '2027-01-08', clock: () => new Date('2027-01-02T17:00:00Z'), ...options,
    onAfter: (after) => calls.push(['after', after]), onPick: (train, pick) => calls.push(['pick', train.train, pick.train]) })
  const button = (words) => root.find((n) => n.tag === 'button' && text(n).startsWith(words))
  const input = root.find((n) => n.tag === 'input')
  return {
    root, calls, button, input,
    rows: () => root.findAll((n) => n.tag === 'li'),
    listed: () => root.findAll((n) => n.className === 'choice-name').map((n) => text(n).split(' ').at(-1)),
    status: () => text(root.find(byClass('choice-status'))),
    words: () => text(root.find(byClass('picker')).children[0]),
    note: () => root.find(byClass('answer-note dest-note')),
    press: (words) => button(words).listeners.click(),
    pick: (value) => { input.value = value; input.listeners.change() },
  }
}
const numbers = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i))

test('another day: the first six trains, then six more, with the focus on the first new one', () => {
  const list = mount()
  assert.deepEqual(list.listed(), numbers(100, 105))
  assert.equal(TRAINS_PER_PAGE, 6)
  assert.deepEqual([list.words(), list.status()], ['Leave any time', '15 trains. Times are Eastern (ET).'])
  assert.equal(list.button('Show earlier').hidden, true)
  list.press('Show more (9 left)')
  assert.deepEqual(list.listed(), numbers(100, 111))
  assert.equal(fakeDoc.activeElement, list.rows()[6])
  list.press('Show more (3 left)')
  assert.deepEqual(list.listed(), numbers(100, 114))
  assert.equal(list.button('Show more').hidden, true)
  assert.deepEqual([text(list.note()), list.note().hidden], [NOTE, false])
})

test('today: the list starts now; earlier trains are one press away and say so', () => {
  const list = mount({ clock: NOON })
  assert.deepEqual(list.listed(), numbers(107, 112))
  assert.deepEqual([list.words(), list.status()], ['Leave after 12:10 PM', '8 of 15 trains leave at 12:10 PM ET or later.'])
  assert.doesNotMatch(text(list.root), /Earlier today/)
  list.press('Show earlier (7)')
  assert.deepEqual(list.listed(), numbers(101, 112), 'the ones on the list stay')
  assert.equal(fakeDoc.activeElement, list.rows()[0])
  assert.equal(list.rows().filter((row) => text(row).includes('Earlier today')).length, 6)
  list.press('Show earlier (1)')
  assert.deepEqual(list.listed(), numbers(100, 112))
  assert.deepEqual(list.calls, [], 'only a time the person picked is remembered')
})

test('today: a suggestion never names a train that is due to have left', () => {
  // 1:00 PM is not in this list's hour: 106 (12:00 PM, 40% late) sits between 105 (11 AM) and 107 (1 PM)
  assert.deepEqual(names(morePunctual(DAY[6], DAY)), ['105', '107'])
  const list = mount({ clock: NOON })
  list.press('Show earlier')
  const row = list.rows().find((r) => text(r).includes('Regional 106'))
  assert.deepEqual(row.findAll(byClass('choice-pick-name')).map(text), ['1:00 PM Regional'])
})

test('a picked time: the list starts there and the time is remembered; cleared = the whole day', () => {
  const list = mount()
  list.press('Show more')
  list.pick('17:00')
  assert.deepEqual(list.listed(), numbers(111, 114))
  assert.deepEqual([list.words(), list.status()], ['Leave after 5:00 PM', '4 of 15 trains leave at 5:00 PM ET or later.'])
  list.pick('21:30')
  assert.deepEqual([list.listed(), list.status()], [[], 'No train leaves at 9:30 PM ET or later.'])
  assert.deepEqual([list.root.find(byClass('choice-list')).hidden, list.note().hidden], [true, true])
  list.pick('')
  assert.deepEqual(list.listed(), numbers(100, 105))
  assert.deepEqual(list.calls, [['after', '17:00'], ['after', '21:30'], ['after', '']])
  assert.deepEqual(mount({ after: '17:00' }).listed(), numbers(111, 114), 'the next list starts with it')
  assert.deepEqual(mount({ after: '', clock: NOON }).listed(), numbers(100, 105), 'also today')
})

test('a followed suggestion: its train is shown, marked and focused, wherever it is in the day', () => {
  const list = mount({ after: '12:00' })
  assert.deepEqual(list.listed(), numbers(106, 111))
  list.press('11:00 AM Regional') // before the start of the list
  assert.deepEqual(list.listed(), numbers(105, 111))
  assert.match(text(list.rows()[0]), /Regional 105/)
  assert.deepEqual([list.rows()[0].className, fakeDoc.activeElement], ['choice choice--goal', list.rows()[0]])

  const late = mount({ after: '13:00' })
  assert.deepEqual(late.listed(), numbers(107, 112))
  late.press('7:00 PM Regional') // after its end: 112 leaves at 6 PM
  assert.deepEqual(late.listed(), numbers(107, 113))
  assert.equal(late.rows()[6].className, 'choice choice--goal')
  assert.deepEqual([list.calls, late.calls], [[['pick', '106', '105']], [['pick', '112', '113']]])
})

test('one train: no time to choose; a failed delay lookup: the times, and no word about delays', () => {
  const one = mount({ trains: DAY.slice(0, 1), after: '22:00' })
  assert.deepEqual([one.listed(), one.status(), one.input], [['100'], 'Times are Eastern (ET).', null])
  assert.match(text(one.root), /^The train /)
  const failed = mount({ trains: DAY.map(({ delay, ...t }) => t) })
  assert.equal(failed.rows().length, 6)
  assert.doesNotMatch(failed.rows().map(text).join(), /delay|late/i)
  assert.equal(failed.note().hidden, true)
})

test('hostile text is shown, never run (innerHTML throws in the fake document)', () => {
  const attack = '<img src=x onerror=alert(1)>'
  const day = [run(attack, '1:00 PM', 60, late(40), attack), run('2', '1:10 PM', 60, late(5), attack)]
  const list = mount({ trains: day })
  assert.ok(text(list.rows()[0]).includes(attack))
  assert.equal(list.root.find((n) => n.tag === 'img'), null)
})

// ---- the date field ----

function mountDay(now = '2026-12-31T18:00:00Z') {
  const root = new FakeNode('div')
  const asked = []
  let time = now
  const field = mountDayField(root, { onChange: (date) => asked.push(date), clock: () => new Date(time) })
  const input = root.find((n) => n.tag === 'input')
  return { root, field, input, asked, words: () => text(root.find(byClass('picker')).children[0]),
    pick: (value, valid = true) => { input.value = value; input.validity = { valid }; input.listeners.change() },
    later: (iso) => { time = iso } }
}

test('the date field: from today to the last day of the timetable; a new day is asked for once', () => {
  const day = mountDay()
  day.field.show('2026-12-31', '2027-09-06')
  assert.deepEqual([day.words(), day.input.min, day.input.max, day.input.value], ['Today, Dec 31', '2026-12-31', '2027-09-06', '2026-12-31'])
  assert.equal(day.field.picked(), null, 'the server knows what day it is')
  day.pick('2027-01-08')
  assert.deepEqual([day.words(), day.field.picked(), day.asked], ['Fri, Jan 8', '2027-01-08', ['2027-01-08']])
  day.field.show('2027-01-08', '2027-09-06')
  day.pick('2027-01-08')
  assert.equal(day.asked.length, 1)
})

test('the date field: a half-typed or impossible date changes nothing and is put back', () => {
  const day = mountDay()
  day.field.show('2027-01-08', '2027-09-06')
  day.pick('', false)
  day.pick('2025-01-08', false)
  assert.deepEqual([day.asked, day.words()], [[], 'Fri, Jan 8'])
  day.input.listeners.blur()
  assert.equal(day.input.value, '2027-01-08')
  // an answer that arrives while someone types leaves the field alone
  day.input.focus()
  day.input.value = ''
  day.field.show('2027-01-09', '2027-09-06')
  assert.deepEqual([day.input.value, day.words()], ['', 'Sat, Jan 9'])
  day.input.listeners.blur()
  assert.equal(day.input.value, '2027-01-09')
})

test('the date field: a day that has passed since is today again', () => {
  const day = mountDay()
  day.field.show('2026-12-31', '2027-09-06')
  day.pick('2027-01-01')
  day.later('2027-01-01T18:00:00Z')
  assert.equal(day.field.picked(), '2027-01-01')
  day.later('2027-01-02T18:00:00Z')
  assert.equal(day.field.picked(), null)
})
