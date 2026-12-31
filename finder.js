// The Weekend finder card (PRD §7.1 B5, Figma sheet 01 "Travel window & trip
// length"): a two-week date strip to pick the leave date, trip-length chips that
// set the back date, then a one-line result from GET /api/weekend and one
// trip card per destination (B1, trip-cards.js). B6 adds the filters here.
//
// Two halves:
//   - small PURE functions (dates, labels, the query string) that
//     test/finder.test.js runs without a browser
//   - mountFinder(), which builds the card's DOM. Every piece of text goes in
//     with textContent, never as HTML, so a station name from the database is
//     always shown as text.
//
// Strip markers: a ring on US federal holidays. (The 2026-12-12 day-type dots were
// dropped in the 2026-12-17 redesign, Figma 599:2287; the strip is now calendar
// weeks, Sunday to Saturday, with the days before today shown but not pickable.) No "N timetables"
// count: in this feed every day has its own set of service ids, so it would
// always read ~14 and mean nothing.
import { todayInNewYork, parseIsoDate, addDays, toIso } from './schedule.js'
import { holidayMap } from './holidays.js'
import { chipGroup } from './chips.js'
import { tripCardModel, renderTripCard, longestStay, featuredOrder, CARDS_PER_PAGE } from './trip-cards.js'
import { mountFilters, filtersToParams, isFiltered, matchLine, suggestionLabel, applySuggestion, DEFAULT_FILTERS } from './filters.js'

export const STRIP_DAYS = 14
export const MAX_NIGHTS = 14 // same cap as the server (weekend.js FINDER_MAX_NIGHTS)

const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const fmt = (iso, options) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(parseIsoDate(iso))

// "Fri, Dec 18"
export const shortDate = (iso) => fmt(iso, { weekday: 'short', month: 'short', day: 'numeric' })
// "Friday, December 18"
export const longDate = (iso) => fmt(iso, { weekday: 'long', month: 'long', day: 'numeric' })

// The default leave date: the next Friday, today included.
export function nextFriday(todayIso) {
  const today = parseIsoDate(todayIso)
  return toIso(addDays(today, (5 - today.getUTCDay() + 7) % 7))
}

export function backDate(leaveIso, nights) {
  return toIso(addDays(parseIsoDate(leaveIso), nights))
}

// The strip: `count` days from `startIso`, each with what the cell shows.
//   dayType  'weekday' | 'saturday' | 'sunday'  (the dot)
//   holiday  the holiday's name, or null        (the ring)
export function stripDays(startIso, count = STRIP_DAYS) {
  const start = parseIsoDate(startIso)
  const endIso = toIso(addDays(start, count - 1))
  const holidays = holidayMap(startIso, endIso)
  return Array.from({ length: count }, (_, i) => {
    const d = addDays(start, i)
    const date = toIso(d)
    const dow = d.getUTCDay()
    return {
      date,
      letter: WEEKDAY_LETTER[dow],
      day: d.getUTCDate(),
      dayType: dow === 6 ? 'saturday' : dow === 0 ? 'sunday' : 'weekday',
      holiday: holidays.get(date) ?? null,
    }
  })
}

// The strip as calendar weeks (2026-12-17 redesign): from the Sunday on or before
// today to the Saturday on or after the last pickable day, so every one of the
// STRIP_DAYS pickable days is shown. Days before today come back with past: true.
export function stripWeeks(todayIso, count = STRIP_DAYS) {
  const today = parseIsoDate(todayIso)
  const start = addDays(today, -today.getUTCDay())
  const last = addDays(today, count - 1)
  const end = addDays(last, 6 - last.getUTCDay())
  const days = Math.round((end - start) / 86400000) + 1
  return stripDays(toIso(start), days).map((cell) => ({ ...cell, past: cell.date < todayIso }))
}

// What a screen reader hears for one day cell.
export function dayLabel(cell, { leave, back }) {
  const parts = [longDate(cell.date)]
  if (cell.date === leave) parts.push('leave date')
  else if (cell.date > leave && cell.date <= back) parts.push('during the trip')
  if (cell.holiday) parts.push(`${cell.holiday}, holiday schedule may differ`)
  return parts.join(', ')
}

// The trip-length chips. "3+ nights" opens a stepper (3 to MAX_NIGHTS).
export const LENGTH_OPTIONS = [
  { label: 'Day trip', value: '0' },
  { label: '1 night', value: '1' },
  { label: '2 nights', value: '2' },
  { label: '3+ nights', value: '3+' },
]
export const nightsLabel = (n) => (n === 0 ? 'Day trip' : n === 1 ? '1 night' : `${n} nights`)

// The /api/weekend query string: dates we computed, the validated home
// station id, and the active filters (filtersToParams: fixed shapes only).
export function finderParams({ from, leave, back, filters = DEFAULT_FILTERS }) {
  return new URLSearchParams({ out: leave, back, from, ...filtersToParams(filters) }).toString()
}

// The line above the trip cards.
export function summaryText(result) {
  if (!result) return ''
  if (result.outsideFeed) return result.notes?.[0] ?? 'Those dates are outside the schedule data.'
  const from = result.from?.name ?? 'your station'
  if (result.total === 0) return `No round trips by direct train from ${from} for these dates.`
  const n = result.matched
  return `${n} ${n === 1 ? 'destination has' : 'destinations have'} a direct round trip from ${from}.`
}

// ---------------------------------------------------------------------------
// The DOM part (browser only)
// ---------------------------------------------------------------------------

// mountFinder(root, { getHome, fetchJson, onSearch, today? })
//   root       the card's container (index.html #finder)
//   getHome()  → { stop_id, name } the validated home station
//   fetchJson(url) → parsed JSON (throws on HTTP errors)
//   onSearch(state, result) → logging hook
//   onCard(kind, destination, position) → logging hook for a card ('more' | 'amtrak')
//   initialFilters  filter state to start from (index.html reads it from the URL)
//   onFiltersChange(filters) → index.html writes them back to the URL
// Returns { refresh } so the page can re-run it when the home station changes.
export function mountFinder(root, {
  getHome, fetchJson, onSearch = () => {}, onCard = () => {}, today = todayInNewYork(),
  initialFilters = DEFAULT_FILTERS, onFiltersChange = () => {},
}) {
  const doc = root.ownerDocument
  const el = (tag, className, text) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }
  const state = { leave: nextFriday(today), nights: 2, filters: { ...initialFilters } }
  const back = () => backDate(state.leave, state.nights)

  // Leave / Back boxes
  const boxes = el('div', 'trip-dates')
  const leaveValue = el('span', 'date-value')
  const backValue = el('span', 'date-value')
  for (const [label, value] of [['Leave from', leaveValue], ['Back by', backValue]]) {
    const box = el('div', 'date-box')
    box.append(el('span', 'date-label', label), value)
    boxes.append(box)
  }

  // The strip: one <button> per day, so it is keyboard-operable for free.
  const strip = el('div', 'strip')
  strip.setAttribute('role', 'group')
  strip.setAttribute('aria-label', 'Leave date')
  const cells = stripWeeks(today).map((cell) => {
    const button = el('button', `strip-day strip-day--${cell.dayType}`)
    button.type = 'button'
    button.dataset.date = cell.date
    if (cell.past) { button.disabled = true; button.classList.add('strip-day--past') }
    if (cell.holiday) {
      button.classList.add('strip-day--holiday')
      button.title = `${cell.holiday}: holiday schedule may differ (not in our data)`
    }
    button.append(el('span', 'strip-letter', cell.letter), el('span', 'strip-num', String(cell.day)))
    button.addEventListener('click', () => {
      state.leave = cell.date
      render()
    })
    strip.append(button)
    return { cell, button }
  })

  const legend = el('p', 'strip-legend')
  for (const [cls, text] of [['holiday', 'Holiday: schedule may differ']]) {
    const item = el('span', `legend-item legend-item--${cls}`)
    item.append(el('span', 'strip-dot'), doc.createTextNode(text))
    legend.append(item)
  }

  // Trip length chips + the 3+ stepper
  const lengthLabel = el('p', 'field-label', 'Ideal trip length')
  const lengthRow = el('div')
  const stepper = el('div', 'stepper')
  const minus = el('button', 'stepper-button', '−')
  const plus = el('button', 'stepper-button', '+')
  const stepValue = el('span', 'stepper-value')
  stepValue.setAttribute('aria-live', 'polite')
  minus.type = plus.type = 'button'
  minus.setAttribute('aria-label', 'One night fewer')
  plus.setAttribute('aria-label', 'One night more')
  stepper.append(minus, stepValue, plus)
  minus.addEventListener('click', () => { state.nights = Math.max(3, state.nights - 1); render() })
  plus.addEventListener('click', () => { state.nights = Math.min(MAX_NIGHTS, state.nights + 1); render() })
  const lengths = chipGroup(lengthRow, {
    options: LENGTH_OPTIONS.map((o) => ({ ...o, pressed: o.value === '2' })),
    multi: false,
    onChange: ([value]) => {
      state.nights = value === '3+' ? Math.max(3, state.nights) : Number(value)
      render()
    },
  })

  const summary = el('p', 'finder-summary')
  summary.setAttribute('aria-live', 'polite')
  const holidayNote = el('p', 'answer-note')
  // B10: what the cards' delay lines cover, said before the first one (the source is in the notes)
  const delayPeriod = el('p', 'answer-note')
  const cards = el('div', 'trip-list')
  const showMore = el('button', 'trip-show-more')
  showMore.type = 'button'
  showMore.hidden = true
  const notes = el('ul', 'finder-notes')

  // B6: the filters, a "N of M destinations match · Reset" line, and the empty state.
  const filterBox = el('div', 'filters')
  const filters = mountFilters(filterBox, {
    initial: state.filters,
    onChange: (next) => setFilters(next),
  })
  // Results wait for this button (2026-12-17 redesign); once pressed, later changes
  // re-run the search by themselves, as before.
  const view = el('button', 'finder-view', 'View weekend trips')
  view.type = 'button'
  let searched = false
  const matchRow = el('div', 'match-row')
  matchRow.hidden = true
  const matchText = el('strong', null)
  matchText.setAttribute('aria-live', 'polite')
  const reset = el('button', 'link-button', 'Reset')
  reset.type = 'button'
  reset.addEventListener('click', () => setFilters({ ...DEFAULT_FILTERS }))
  matchRow.append(matchText, reset)
  const empty = el('div', 'empty-state')
  empty.hidden = true

  function setFilters(next) {
    state.filters = { ...next }
    filters.set(state.filters)
    onFiltersChange({ ...state.filters })
    render()
  }

  // Nothing matches: "0 trips" and the single changes that would unlock the most.
  function showEmpty(result) {
    const chips = (result.suggestions ?? [])
      .map((s) => ({ s, label: suggestionLabel(s) }))
      .filter((x) => x.label)
    empty.hidden = !(result.matched === 0 && result.total > 0)
    if (empty.hidden) return empty.replaceChildren()
    const row = el('div', 'chip-row')
    for (const { s, label } of chips) {
      const chip = el('button', 'chip', label)
      chip.type = 'button'
      chip.addEventListener('click', () => setFilters(applySuggestion(state.filters, s)))
      row.append(chip)
    }
    empty.replaceChildren(
      el('p', 'empty-title', '0 trips'),
      el('p', null, `Nothing fits these filters for ${shortDate(result.outDate)} – ${shortDate(result.returnDate)}.`),
      ...(chips.length > 0 ? [el('p', 'empty-try', 'Try one change:'), row] : [el('p', null, 'Try Reset.')]),
    )
  }

  const lengthSection = el('div', 'finder-section')
  lengthSection.append(lengthLabel, lengthRow, stepper)
  const results = el('div', 'finder-results')
  results.append(matchRow, summary, delayPeriod, empty, cards, showMore, notes)
  view.addEventListener('click', () => {
    searched = true
    matchRow.hidden = false
    clearTimeout(timer)
    search()
    results.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
  root.replaceChildren(boxes, strip, legend, lengthSection, filterBox, holidayNote, view, results)

  // The cards for one result, CARDS_PER_PAGE at a time.
  let shown = 0
  let current = null
  function showCards(result, params) {
    // A mix of distances first (featuredOrder), then the rest, fastest first.
    current = { result: { ...result, destinations: featuredOrder(result.destinations) }, params,
      longest: longestStay(result.destinations) }
    shown = 0
    cards.replaceChildren()
    notes.replaceChildren(...(result.notes ?? []).map((n) => el('li', null, n)))
    delayPeriod.textContent = result.delayPeriod ? `Past delays: ${result.delayPeriod}, all days of the week together.` : ''
    nextPage()
  }
  function nextPage() {
    const { result, params, longest } = current
    const page = result.destinations.slice(shown, shown + CARDS_PER_PAGE)
    page.forEach((dest, i) => {
      const position = shown + i + 1
      const model = tripCardModel(dest, { outDate: result.outDate, returnDate: result.returnDate, longestMinutes: longest })
      cards.append(renderTripCard(doc, model, {
        // Every pair for this one destination, fetched only when asked for.
        loadPairs: async () => {
          const data = await fetchJson(`/api/weekend?${finderParams(params)}&${new URLSearchParams({ to: dest.station.stop_id })}`)
          const d = data.destinations?.[0]
          if (!d) throw new Error('no pairs')
          return { pairs: d.pairs, best: d.best }
        },
        // One leg's stops (B2). Out = home -> here, back = here -> home.
        loadStops: (which) => {
          const [from, to] = which === 'out'
            ? [result.from.stop_id, dest.station.stop_id] : [dest.station.stop_id, result.from.stop_id]
          return fetchJson(`/api/trip?${new URLSearchParams({ trip: dest.best[which].tripId, from, to })}`)
        },
        onOpen: (kind) => onCard(kind, dest, position),
      }))
    })
    shown += page.length
    const left = result.destinations.length - shown
    showMore.hidden = left <= 0
    showMore.textContent = `Show more (${left} left)`
  }
  showMore.addEventListener('click', () => nextPage())

  let timer
  let requestId = 0
  function render() {
    const b = back()
    leaveValue.textContent = shortDate(state.leave)
    backValue.textContent = shortDate(b)
    for (const { cell, button } of cells) {
      button.setAttribute('aria-pressed', cell.date === state.leave ? 'true' : 'false')
      button.classList.toggle('strip-day--in-trip', cell.date > state.leave && cell.date <= b)
      button.setAttribute('aria-label', dayLabel(cell, { leave: state.leave, back: b }))
    }
    stepper.hidden = state.nights < 3
    reset.hidden = !isFiltered(state.filters)
    stepValue.textContent = nightsLabel(state.nights)
    const tripHolidays = cells.filter(({ cell }) => cell.holiday && cell.date >= state.leave && cell.date <= b)
    holidayNote.textContent = tripHolidays.length > 0
      ? `${tripHolidays.map(({ cell }) => cell.holiday).join(' and ')} ${tripHolidays.length > 1 ? 'are' : 'is'} in this trip. Holiday schedules aren't in our data; confirm on amtrak.com.`
      : ''
    clearTimeout(timer)
    if (searched) timer = setTimeout(search, 250) // a quick run of taps sends one request
  }

  async function search() {
    const mine = ++requestId
    const home = getHome()
    const params = { from: home.stop_id, leave: state.leave, back: back(), filters: { ...state.filters } }
    summary.textContent = 'Finding round trips…'
    try {
      const result = await fetchJson(`/api/weekend?${finderParams(params)}`)
      if (mine !== requestId) return // a newer search started meanwhile
      summary.textContent = summaryText(result)
      matchText.textContent = matchLine(result)
      filters.setRegionCounts(result.regionCounts ?? [])
      showEmpty(result)
      showCards(result, params)
      onSearch({ ...params, nights: state.nights }, result)
    } catch {
      if (mine !== requestId) return
      summary.textContent = "Couldn't load round trips. Try again in a moment."
      matchText.textContent = ''
      empty.hidden = true
      cards.replaceChildren()
      notes.replaceChildren()
      delayPeriod.textContent = ''
      showMore.hidden = true
    }
  }

  // Keep the chip in step when the stepper's state came from elsewhere.
  lengths.set([state.nights >= 3 ? '3+' : String(state.nights)])
  render()
  return { refresh: render, state, setFilters }
}
