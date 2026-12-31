// "Which train?" (PRD §7.2 B11): the day's trains in Route Search. Under each one, the clearly
// more punctual trains that leave close to it, and what they cost in time.
//
// Two halves, like trip-cards.js:
//   - PURE functions: the rule, and the exact words of a row (test/train-choice.test.js)
//   - mountTrainList() and mountDayField(): the list and the date in the card's header. Route
//     names come from the database, so every text goes in with textContent, never as HTML.
//
// A train here is one of /api/destination's `trains`: { train, route, depart, arrive,
// arriveDayOffset, durationMinutes, delay }. `delay` is its record from delays.js
// ({ passengers, latePassengers, lateMinutes }), null without enough data, and missing when the
// lookup failed: then the list shows the times and says nothing about delays.
//
// The rule was tested before it was built (PRD §7.2, "What the data says"), and
// scripts/check-delays.js grades it again on every new quarter.
import { clockLabelToMinutes, parseClock, shortDate, timeInNewYork, todayInNewYork } from './schedule.js'
import { delayFigures, MIN_LATE, NO_DELAY_DATA } from './delay-text.js'
import { dayOffsetLabel } from './trip-cards.js'
import { clockLabel, hhmm } from './filters.js'
import { pickerField } from './picker-field.js'

// Another train is suggested when all three hold:
export const NEARBY = 60 //     the two leave at most 60 minutes apart
export const LESS_LATE = 10 //  its share of late passengers is at least 10 points lower
export const MAX_LONGER = 30 // its trip is at most 30 minutes longer, delays included

export const TRAINS_PER_PAGE = 6

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

const leaves = (t) => clockLabelToMinutes(t.depart)

// The timetable plus the time lost to delays of 15+ minutes, averaged over ALL passengers.
// Shorter delays aren't in the FRA's data, so the real figure is a little higher. Under
// MIN_LATE late passengers nothing is added: they can all come from one bad day.
export function minutesWithDelays({ durationMinutes, delay }) {
  const lost = delay.latePassengers < MIN_LATE ? 0 : delay.lateMinutes / delay.passengers
  return Math.round(durationMinutes + lost)
}

// In whole numbers, so that exactly 10 points count (0.3 - 0.2 is a hair under 0.1)
const clearlyLessLate = (a, b) =>
  100 * (b.latePassengers * a.passengers - a.latePassengers * b.passengers) >= LESS_LATE * a.passengers * b.passengers
const lateShare = ({ delay }) => delay.latePassengers / delay.passengers

// At most two of `trains`: the nearest more punctual one before `train` and the nearest one
// after it (or at the same minute). `notBefore`, in minutes after midnight, leaves out trains
// that are gone already.
export function morePunctual(train, trains, { notBefore = 0 } = {}) {
  if (!train.delay) return []
  const gap = (t) => leaves(t) - leaves(train)
  const near = trains
    .filter((t) => t.delay && t.train !== train.train && leaves(t) >= notBefore && Math.abs(gap(t)) <= NEARBY &&
      clearlyLessLate(t.delay, train.delay) && minutesWithDelays(t) - minutesWithDelays(train) <= MAX_LONGER)
    .sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)) || lateShare(a) - lateShare(b))
  return [near.find((t) => gap(t) < 0), near.find((t) => gap(t) >= 0)].filter(Boolean)
}

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

// "2h 05m" like the tiles above the list; "45 min" under an hour
const tripTime = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`)

// A few of the feed's bus routes connect the same stations as a train
const SHORT_NAMES = { 'Northeast Regional': 'Regional', 'Amtrak Thruway Connecting Service': 'Thruway bus' }
const shortRoute = (route) => (Object.hasOwn(SHORT_NAMES, route) ? SHORT_NAMES[route] : route)

// "leaves 31 min earlier, 19 min longer with delays"
export function differenceText(pick, train) {
  const earlier = leaves(train) - leaves(pick)
  const longer = minutesWithDelays(pick) - minutesWithDelays(train)
  const when = earlier === 0 ? 'leaves at the same time' : `leaves ${Math.abs(earlier)} min ${earlier > 0 ? 'earlier' : 'later'}`
  const cost = longer === 0 ? 'same trip time' : `${tripTime(Math.abs(longer))} ${longer > 0 ? 'longer' : 'shorter'}`
  return `${when}, ${cost} with delays`
}

// One train → the strings of its row. `now`: minutes after midnight when the list is about
// today, else null.
export function trainRow(train, trains, { now = null } = {}) {
  const { delay } = train
  const real = delay ? minutesWithDelays(train) : train.durationMinutes
  return {
    times: `${train.depart} → ${train.arrive}`,
    arrivePill: dayOffsetLabel(train.arriveDayOffset),
    name: `${shortRoute(train.route)} ${train.train}`,
    duration: tripTime(train.durationMinutes) + (real > train.durationMinutes ? `, ${tripTime(real)} with delays` : ''),
    late: delay ? `${delayFigures(delay).share} late` : null,
    // Said once above the list when it goes for every train
    noData: delay === null && trains.some((t) => t.delay) ? NO_DELAY_DATA : null,
    earlier: now !== null && leaves(train) < now ? 'Earlier today' : null,
    picks: morePunctual(train, trains, { notBefore: now ?? 0 }).map((pick) => ({
      train: pick,
      name: `${pick.depart} ${shortRoute(pick.route)}`,
      late: `${delayFigures(pick.delay).share} late`,
      difference: differenceText(pick, train),
    })),
  }
}

// The first train at or after `after` ('HH:MM', '' = any time), as a position in the list
export function firstFrom(trains, after) {
  const at = after ? trains.findIndex((t) => leaves(t) >= parseClock(after)) : 0
  return at === -1 ? trains.length : at
}

// "17 of 29 trains leave at 11:00 AM ET or later."
export function statusText(trains, after) {
  const total = trains.length
  const left = total - firstFrom(trains, after)
  if (left === total) return `${total} trains. Times are Eastern (ET).`
  const time = `${clockLabel(parseClock(after))} ET or later`
  if (left === 0) return `No train leaves at ${time}.`
  return `${left} of ${total} trains ${left === 1 ? 'leaves' : 'leave'} at ${time}.`
}

export const NOTE = '“Late” is the share of passengers who arrived 15+ min late. “With delays” adds the average time ' +
  'lost to such delays. Shorter ones aren’t in the data, so expect a little more.'

// The date in the header: "Today, Dec 31", "Fri, Jan 8"
export const dayWords = (iso, today) => (iso === today ? `Today, ${shortDate(iso).split(', ')[1]}` : shortDate(iso))

// ---------------------------------------------------------------------------
// The DOM part (browser only)
// ---------------------------------------------------------------------------

// mountDayField(root, { onChange }) → { show(date, lastDay), picked() }
//   show      the day the card is about, and the last one the timetable covers
//   picked()  the day the person chose, or null: today. A day that has passed since (the page
//             was left open) is today again.
export function mountDayField(root, { onChange, clock = () => new Date() }) {
  const today = () => todayInNewYork(clock())
  let day = null
  let last = null
  const field = pickerField(root.ownerDocument, {
    type: 'date',
    label: 'Day of travel',
    onChange: (date) => {
      day = date
      draw(date) // at once, before the trains are there
      onChange(date)
    },
  })
  const draw = (date) => field.set({ value: date, words: dayWords(date, today()), min: today(), max: last })
  root.replaceChildren(field.node)
  return {
    show(date, lastDay) { last = lastDay; draw(date) },
    picked: () => (day !== null && day >= today() ? day : null),
  }
}

// mountTrainList(root, { trains, date, after, onAfter, onPick })
//   trains, date    from /api/destination
//   after           the time picked before ('HH:MM', '' = any time), or null: then the list
//                   starts now (today) or with the first train (another day)
//   onAfter(after)  the person picked a time: remember it for the next list
//   onPick(train, pick)  they followed a suggestion (logging)
export function mountTrainList(root, { trains, date, after = null, onAfter = () => {}, onPick = () => {}, clock = () => new Date() }) {
  const doc = root.ownerDocument
  const el = (tag, className, text) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }
  const button = (className, onClick) => {
    const node = el('button', className)
    node.type = 'button'
    node.addEventListener('click', onClick)
    return node
  }
  const now = () => (date === todayInNewYork(clock()) ? parseClock(timeInNewYork(clock())) : null)
  const several = trains.length > 1

  let from = after ?? (now() === null ? '' : hhmm(now()))
  if (!several) from = '' // one train a day: always shown, nothing to choose
  let count = TRAINS_PER_PAGE
  let goal = null // the train a suggestion led to, marked in the list

  const head = el('div', 'choice-head')
  head.append(el('h4', 'dest-eyebrow', several ? 'Which train?' : 'The train'))
  const time = pickerField(doc, {
    type: 'time',
    label: 'Leave after, Eastern time',
    onChange: (value) => {
      from = value
      count = TRAINS_PER_PAGE
      goal = null
      onAfter(value)
      draw()
    },
  })
  const status = el('p', 'choice-status')
  status.setAttribute('role', 'status')
  const earlier = button('link-button', () => {
    startAt(Math.max(0, firstFrom(trains, from) - TRAINS_PER_PAGE))
    draw()
    bringUp(trains[firstFrom(trains, from)])
  })
  const list = el('ol', 'choice-list')
  const note = el('p', 'answer-note dest-note', NOTE)
  const more = button('dest-button choice-more', () => {
    const next = trains[firstFrom(trains, from) + count]
    count += TRAINS_PER_PAGE
    draw()
    bringUp(next)
  })
  let rows = new Map() // train → its <li>

  // Start the list at an earlier train and keep the ones already shown
  function startAt(position) {
    const before = firstFrom(trains, from)
    from = position === 0 ? '' : hhmm(leaves(trains[position]))
    count += before - firstFrom(trains, from)
  }

  // A tapped suggestion: show that train, wherever it is in the day
  function goTo(train) {
    const position = trains.indexOf(train)
    if (position < firstFrom(trains, from)) startAt(position)
    count = Math.max(count, position - firstFrom(trains, from) + 1)
    goal = train
    draw()
    bringUp(train, 'center')
  }

  // The keyboard and screen readers go on from this row
  function bringUp(train, block = 'nearest') {
    const row = rows.get(train)
    const calm = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches
    row.focus({ preventScroll: true })
    row.scrollIntoView({ block, behavior: calm ? 'auto' : 'smooth' })
  }

  function drawRow(train) {
    const r = trainRow(train, trains, { now: now() })
    const row = el('li', train === goal ? 'choice choice--goal' : 'choice')
    row.tabIndex = -1
    const top = el('div', 'choice-top')
    const times = el('span', 'choice-times')
    times.append(r.times)
    if (r.arrivePill) times.append(' ', el('span', 'pill pill--highlight', r.arrivePill))
    top.append(times, ' ', el('span', 'choice-name', r.name))
    const facts = el('p', 'choice-facts')
    facts.append(el('span', null, r.duration))
    if (r.late) facts.append(' · ', el('strong', null, r.late))
    if (r.noData) facts.append(' · ', el('span', null, r.noData))
    if (r.earlier) facts.append(' ', el('span', 'pill', r.earlier))
    row.append(top, facts)
    if (r.picks.length > 0) {
      const picks = el('div', 'choice-picks')
      picks.append(el('p', 'dest-eyebrow', 'More punctual'))
      for (const p of r.picks) {
        const pick = button('choice-pick', () => { onPick(train, p.train); goTo(p.train) })
        pick.append(el('span', 'choice-pick-name', p.name), ` · ${p.late} `, el('span', 'choice-pick-cost', p.difference))
        picks.append(pick)
      }
      row.append(picks)
    }
    return row
  }

  function draw() {
    const first = firstFrom(trains, from)
    const shown = trains.slice(first, first + count)
    const left = trains.length - first - shown.length
    rows = new Map(shown.map((train) => [train, drawRow(train)]))
    list.replaceChildren(...rows.values())
    list.hidden = shown.length === 0
    note.hidden = !shown.some((t) => t.delay)
    time.set({ value: from, words: from ? `Leave after ${clockLabel(parseClock(from))}` : 'Leave any time' })
    status.textContent = several ? statusText(trains, from) : 'Times are Eastern (ET).'
    earlier.textContent = `Show earlier (${first})`
    earlier.hidden = first === 0
    more.textContent = `Show more (${left} left)`
    more.hidden = left === 0
  }

  if (several) head.append(time.node)
  draw()
  root.replaceChildren(head, status, earlier, list, more, note)
}
