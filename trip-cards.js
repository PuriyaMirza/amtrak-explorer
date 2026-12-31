// Trip option cards (PRD §7.1 B1, Figma sheet 03): one card per Weekend finder
// destination, showing its best round trip. Dropped on purpose: the fare
// estimate ($$) and the "Seen $38–$62" pill (no fares, PRD decision 2026-12-12).
//
// Two halves, like finder.js:
//   - tripCardModel / pairRowModel: PURE, turn API data into the exact strings
//     the card shows (test/trip-cards.test.js)
//   - renderTripCard: builds the DOM. Station and route names come from the
//     database, so every one goes in with textContent, never as HTML.
//
// Hours at the destination are never recomputed here: the minutes come from
// the server (weekend.js pairTrains), which accounts for overnight arrivals
// and clock changes. This file only formats them.
import { parseIsoDate } from './schedule.js'
import { delayLine, pairDelayText } from './delay-text.js'

export const CARDS_PER_PAGE = 5 // Puriya 2026-12-12: 5, then "Show more"
export const AMTRAK_URL = 'https://www.amtrak.com/'

// 3192 → "53h 12m"; 45 → "45m"; 120 → "2h 0m"
export function durationLabel(minutes) {
  const m = Math.round(minutes)
  const h = Math.floor(m / 60)
  return h > 0 ? `${h}h ${m % 60}m` : `${m}m`
}

// "Fri Dec 18" (the card's date under OUT / BACK)
export function legDate(iso) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
    .format(parseIsoDate(iso)).replace(',', '')
}

export const dayOffsetLabel = (n) => (n > 0 ? `+${n} day${n > 1 ? 's' : ''}` : null)

function legModel(label, iso, t) {
  return {
    label,
    tripId: t.tripId ?? null, // B2: the "Stops" timeline needs it (finder results only)
    date: legDate(iso),
    depart: t.depart,
    arrive: t.arrive,
    arrivePill: dayOffsetLabel(t.arriveDayOffset),
    train: `Train ${t.train} · ${t.route}`,
    duration: t.duration.replace(/^0h /, ''),
    // B10: { share, text }, the train's past delays where this leg ends (null = say nothing)
    delay: delayLine(t.delay),
  }
}

// One destination → what its card shows. `longestMinutes` is the longest stay
// in the result set: the bar is this stay as a share of it.
export function tripCardModel(dest, { outDate, returnDate, longestMinutes }) {
  const { station, best } = dest
  const minutes = best.minutesAtDestination
  return {
    stopId: station.stop_id,
    name: station.name,
    // "Philadelphia, PA" (B8). No state (no station_regions row): the name
    // alone, and the card shows the stop_id beside it instead.
    title: station.state ? `${station.name}, ${station.state}` : station.name,
    showStopId: !station.state,
    pill: best.out.route,
    out: legModel('OUT', outDate, best.out),
    back: legModel('BACK', returnDate, best.back),
    stayLabel: `Time in ${station.name}`,
    stay: durationLabel(minutes),
    stayShare: longestMinutes > 0 ? Math.max(0.02, Math.min(1, minutes / longestMinutes)) : 0,
    nextDay: best.out.arriveDayOffset > 0
      ? `Arrives next day. Time in ${station.name} is ${durationLabel(minutes)}.`
      : null,
    otherCount: dest.pairCount - 1,
    // The fastest direct outbound train (server's fastestMinutes): the same number the
    // distance bands use, so "2–3 h away" matches what the card says even when the trip
    // shown is a slower train with more time at the destination.
    fastest: Number.isFinite(dest.fastestMinutes) ? `Fastest train: ${durationLabel(dest.fastestMinutes)}` : null,
  }
}

// One line of "More times": out and back in a compact form.
export function pairRowModel(pair, best) {
  const leg = (t) => `${t.depart} → ${t.arrive}${t.arriveDayOffset > 0 ? ` (${dayOffsetLabel(t.arriveDayOffset)})` : ''} · ${t.train}`
  return {
    out: `Out ${leg(pair.out)}`,
    back: `Back ${leg(pair.back)}`,
    delays: pairDelayText(pair.out.delay, pair.back.delay), // B10
    stay: durationLabel(pair.minutesAtDestination),
    isBest: pair.out.train === best.out.train && pair.back.train === best.back.train &&
      pair.out.depart === best.out.depart && pair.back.depart === best.back.depart,
  }
}

// B2: one leg's stops (GET /api/trip) → the timeline's rows. The two ends are
// full rows; with more than `maxMiddle` stops between them, the middle starts
// folded behind a "N stops" button. A "+1 day" pill goes on the first stop past
// each midnight, counted from the boarding day (the server's dayOffset). A stop
// the train sits at for 15+ min says so (train 66: ~3 h at Philadelphia).
export const TIMELINE_MAX_MIDDLE = 8
export function timelineModel(trip, { maxMiddle = TIMELINE_MAX_MIDDLE } = {}) {
  const rows = trip.stops.map((s, i) => ({
    name: s.name,
    time: s.time,
    kind: i === 0 || i === trip.stops.length - 1 ? 'end' : 'middle',
    // ...and always on the last stop, which stays visible when the middle is folded
    dayPill: i > 0 && (s.dayOffset > trip.stops[i - 1].dayOffset || i === trip.stops.length - 1)
      ? dayOffsetLabel(s.dayOffset) : null,
    wait: s.waitMinutes ? `${durationLabel(s.waitMinutes)} stop` : null,
  }))
  const middle = Math.max(0, rows.length - 2)
  const tz = trip.otherTimezones ?? []
  return {
    rows,
    folded: middle > maxMiddle,
    foldLabel: middle > maxMiddle ? `${middle} stops` : null,
    summary: `Train ${trip.train} · ${middle === 0 ? 'nonstop' : `${middle} stop${middle > 1 ? 's' : ''}`} · ${trip.duration.replace(/^0h /, '')}`,
    tzNote: tz.length > 0
      ? `All times Eastern (ET), including ${tz.join(', ')}.`
      : 'All times Eastern (ET).',
  }
}

// The first page mixes distances (Puriya 2026-12-12): 2 places 1–2 h away,
// 2 places 2–3 h, 1 place 3–5 h, by the fastest direct train (fastestMinutes,
// the same measure as the server's 1-hour cutoff). Within a band, the places
// with the most round-trip options (pairCount) win; ties go to the faster one,
// then the name. A band with too few places is topped up from the rest in list
// order, so the page still has 5 when it can. Everything not featured follows
// in the server's order (fastest first). Pure: returns a new array.
export const FEATURED_BANDS = [
  { over: 60, upTo: 120, take: 2 },
  { over: 120, upTo: 180, take: 2 },
  { over: 180, upTo: 300, take: 1 },
]
export function featuredOrder(destinations, bands = FEATURED_BANDS) {
  const picked = new Set()
  const featured = []
  for (const band of bands) {
    const inBand = destinations
      .filter((d) => !picked.has(d) && d.fastestMinutes > band.over && d.fastestMinutes <= band.upTo)
      .sort((a, b) => b.pairCount - a.pairCount || a.fastestMinutes - b.fastestMinutes ||
        a.station.name.localeCompare(b.station.name))
    for (const d of inBand.slice(0, band.take)) { picked.add(d); featured.push(d) }
  }
  const want = bands.reduce((n, b) => n + b.take, 0)
  for (const d of destinations) {
    if (featured.length >= want) break
    if (!picked.has(d)) { picked.add(d); featured.push(d) }
  }
  return [...featured, ...destinations.filter((d) => !picked.has(d))]
}

export const longestStay = (destinations) =>
  destinations.reduce((m, d) => Math.max(m, d.best.minutesAtDestination), 0)

// ---------------------------------------------------------------------------
// The DOM part (browser only)
// ---------------------------------------------------------------------------

// renderTripCard(doc, model, { loadPairs, loadStops, onOpen })
//   loadPairs() → Promise<{ pairs, best }>: every pair for this destination (GET /api/weekend?to=)
//   loadStops(leg) → Promise<trip>: one leg's stops (GET /api/trip), leg = 'out' | 'back'.
//     Without it (or without a tripId on the leg) there is no "Stops" button.
//   onOpen(kind) → logging hook ('more' | 'amtrak' | 'stops')
export function renderTripCard(doc, m, { loadPairs, loadStops = null, onOpen = () => {} }) {
  const el = (tag, className, text) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }
  const card = el('article', 'trip-card')
  card.dataset.stop = m.stopId

  const head = el('div', 'trip-head')
  const title = el('h3', 'trip-name', m.title)
  // The state tells same-named stations apart (B8: "Newark Amtrak, DE"; the two
  // New Havens have their own names). Without a state, the stop id does it.
  if (m.showStopId) title.append(' ', el('span', 'meta', m.stopId))
  const tags = el('div', 'trip-tags')
  tags.append(el('span', 'pill pill--soft', m.pill))
  if (m.fastest) tags.append(el('span', 'pill pill--accent', m.fastest))
  head.append(title, tags)
  card.append(head)

  for (const [which, leg] of [['out', m.out], ['back', m.back]]) {
    const row = el('div', 'trip-leg')
    const when = el('div', 'trip-when')
    when.append(el('span', 'trip-label', leg.label), el('span', 'trip-date', leg.date))
    const times = el('div', 'trip-times')
    const arrive = el('span', 'trip-time', leg.arrive)
    if (leg.arrivePill) arrive.append(' ', el('span', 'pill pill--highlight', leg.arrivePill))
    times.append(el('span', 'trip-time', leg.depart), el('span', 'trip-line'), arrive)
    const sub = el('div', 'trip-sub')
    sub.append(el('span', null, leg.train), el('span', null, leg.duration))
    const body = el('div', 'trip-leg-body')
    body.append(times, sub)
    if (leg.delay) {
      const delay = el('p', 'trip-delay')
      if (leg.delay.share) delay.append(el('strong', null, leg.delay.share), ' ')
      delay.append(leg.delay.text)
      body.append(delay)
    }
    row.append(when, body)
    card.append(row)
    if (loadStops && leg.tripId) card.append(...stopsToggle(el, () => loadStops(which), () => onOpen('stops')))
  }

  const stay = el('div', 'trip-stay')
  stay.append(el('span', null, m.stayLabel), el('strong', null, m.stay))
  const bar = el('div', 'trip-bar')
  const fill = el('div', 'trip-bar-fill')
  fill.style.width = `${Math.round(m.stayShare * 100)}%`
  bar.append(fill)
  bar.setAttribute('aria-hidden', 'true') // the number above says it in words
  card.append(stay, bar)
  if (m.nextDay) card.append(el('p', 'answer-note', m.nextDay))

  const actions = el('div', 'trip-actions')
  const link = el('a', 'trip-book', 'Check fares on Amtrak.com →')
  link.href = AMTRAK_URL
  link.target = '_blank'
  link.rel = 'noopener'
  link.addEventListener('click', () => onOpen('amtrak'))
  actions.append(link)

  if (m.otherCount > 0) {
    const more = el('button', 'trip-more', `More times (${m.otherCount})`)
    more.type = 'button'
    more.setAttribute('aria-expanded', 'false')
    const list = el('ul', 'trip-pairs')
    list.hidden = true
    let loaded = false
    more.addEventListener('click', async () => {
      const open = more.getAttribute('aria-expanded') !== 'true'
      more.setAttribute('aria-expanded', String(open))
      list.hidden = !open
      if (!open || loaded) return
      onOpen('more')
      list.replaceChildren(el('li', 'status', 'Loading…'))
      try {
        const { pairs, best } = await loadPairs()
        loaded = true
        list.replaceChildren(...pairs.map((p) => {
          const r = pairRowModel(p, best)
          const li = el('li', r.isBest ? 'trip-pair trip-pair--best' : 'trip-pair')
          const legs = el('span', 'trip-pair-legs')
          legs.append(el('span', null, r.out), el('span', null, r.back))
          if (r.delays) legs.append(el('span', 'trip-pair-delays', r.delays))
          li.append(legs, el('strong', null, r.stay))
          if (r.isBest) li.append(el('span', 'pill pill--soft', 'Shown above'))
          return li
        }))
      } catch {
        list.replaceChildren(el('li', 'status error', "Couldn't load more times. Try again."))
      }
    })
    // The button, then its list right under it, then the Amtrak link.
    card.append(more, list)
  }
  card.append(actions)
  return card
}

// The "Stops" button under one leg and its timeline (B2), loaded on first open.
function stopsToggle(el, load, onFirstOpen) {
  const button = el('button', 'trip-stops-button', 'Stops')
  button.type = 'button'
  button.setAttribute('aria-expanded', 'false')
  const box = el('div', 'trip-stops')
  box.hidden = true
  let loaded = false
  button.addEventListener('click', async () => {
    const open = button.getAttribute('aria-expanded') !== 'true'
    button.setAttribute('aria-expanded', String(open))
    box.hidden = !open
    if (!open || loaded) return
    onFirstOpen()
    box.replaceChildren(el('p', 'status', 'Loading…'))
    try {
      const t = timelineModel(await load())
      loaded = true
      const list = el('ol', 'timeline')
      const middles = []
      for (const r of t.rows) {
        const li = el('li', `timeline-stop timeline-stop--${r.kind}`)
        const time = el('span', 'timeline-time', r.time)
        const name = el('span', 'timeline-name', r.name)
        if (r.dayPill) name.append(' ', el('span', 'pill pill--highlight', r.dayPill))
        if (r.wait) name.append(' ', el('span', 'meta', r.wait))
        li.append(time, name)
        if (r.kind === 'middle') middles.push(li)
        list.append(li)
      }
      if (t.folded) {
        for (const li of middles) li.hidden = true
        const unfold = el('button', 'timeline-unfold', `Show ${t.foldLabel}`)
        unfold.type = 'button'
        unfold.addEventListener('click', () => {
          for (const li of middles) li.hidden = false
          unfold.parentElement.remove()
        })
        const holder = el('li', 'timeline-stop timeline-stop--fold')
        holder.append(unfold)
        list.firstChild.after(holder)
      }
      box.replaceChildren(el('p', 'timeline-summary', t.summary), list, el('p', 'answer-note', t.tzNote))
    } catch {
      box.replaceChildren(el('p', 'status error', "Couldn't load the stops. Try again."))
    }
  })
  return [button, box]
}
