// Smart filters + empty state for the Weekend finder (PRD §7.1 B6, Figma sheets
// 02 and 08b). Region chips: B8. Fares are not built (decision 2026-12-12).
//
// Two halves, like finder.js:
//   - PURE helpers (test/filters.test.js): the filter state, its query string
//     (the same names GET /api/weekend takes, also kept in the page URL so a view
//     can be shared and reloaded), labels, and applying an empty-state suggestion
//   - mountFilters(): the controls. Native <input type="range"> sliders and chip
//     <button>s, so the keyboard works without extra code. Text via textContent.
//
// Filter state (browser units):
//   { skipAcela, noOvernight,              booleans
//     departAfter, backBefore,             minutes after midnight, null = any
//     minHours,                            0–24, 0 = any
//     maxOneWay,                           hours 1–10, null = any
//     regions }                            REGION_FILTERS keys ('ne', 'nec', ...), [] = any
import { chipGroup } from './chips.js'
import { REGION_KEYS } from './regions.js'

export const QUARTER = 15
export const DAY_QUARTERS = 96 // 24 h in 15-minute steps
export const MAX_ONE_WAY_HOURS = 10

export const DEFAULT_FILTERS = Object.freeze({
  skipAcela: false, noOvernight: false, departAfter: null, backBefore: null, minHours: 0, maxOneWay: null,
  regions: Object.freeze([]),
})

// Known keys only, no duplicates, in chip order (so equal filters = equal URLs).
const canonicalRegions = (keys) => REGION_KEYS.filter((k) => keys.includes(k))

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/
const toMinutes = (text) => {
  const m = CLOCK.exec(text)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
export const hhmm = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

// "6:00 PM"; 0 and 1440 are "12:00 AM" (the label says which end is meant)
export function clockLabel(minutes) {
  const m = ((minutes % 1440) + 1440) % 1440
  const h = Math.floor(m / 60)
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

// Read filters from a query string (the page URL). Strict: anything that is not
// exactly the expected shape is ignored, never passed on. Times must sit on a
// 15-minute step (the slider's), hours be whole numbers in range.
export function filtersFromQuery(search) {
  const q = new URLSearchParams(search)
  const f = { ...DEFAULT_FILTERS }
  if (q.get('skipAcela') === '1') f.skipAcela = true
  if (q.get('noOvernight') === '1') f.noOvernight = true
  for (const key of ['departAfter', 'backBefore']) {
    const m = toMinutes(q.get(key) ?? '')
    if (m !== null && m % QUARTER === 0) f[key] = m
  }
  const minHours = q.get('minHours') ?? ''
  if (/^\d{1,2}$/.test(minHours) && Number(minHours) <= 24) f.minHours = Number(minHours)
  const maxOneWay = q.get('maxOneWay') ?? ''
  if (/^\d{1,2}$/.test(maxOneWay) && Number(maxOneWay) >= 1 && Number(maxOneWay) <= MAX_ONE_WAY_HOURS) {
    f.maxOneWay = Number(maxOneWay)
  }
  if (f.departAfter !== null && f.backBefore !== null && f.departAfter >= f.backBefore) {
    f.departAfter = null
    f.backBefore = null
  }
  const region = q.get('region') ?? ''
  if (/^[a-z]{2,5}(,[a-z]{2,5}){0,7}$/.test(region)) f.regions = canonicalRegions(region.split(','))
  return f
}

// The active filters as query parameters (API names). Defaults are left out,
// so an unfiltered view has a short URL and shares the edge cache.
export function filtersToParams(f) {
  const p = {}
  if (f.skipAcela) p.skipAcela = '1'
  if (f.noOvernight) p.noOvernight = '1'
  if (f.departAfter !== null) p.departAfter = hhmm(f.departAfter)
  if (f.backBefore !== null) p.backBefore = hhmm(f.backBefore)
  if (f.minHours > 0) p.minHours = String(f.minHours)
  if (f.maxOneWay !== null) p.maxOneWay = String(f.maxOneWay)
  const regions = canonicalRegions(f.regions ?? [])
  if (regions.length > 0) p.region = regions.join(',')
  return p
}
export const FILTER_KEYS = ['skipAcela', 'noOvernight', 'departAfter', 'backBefore', 'minHours', 'maxOneWay', 'region']

export const isFiltered = (f) => Object.keys(filtersToParams(f)).length > 0

// "23 of 41 destinations match"
export function matchLine(result) {
  if (!result || result.outsideFeed) return ''
  return `${result.matched} of ${result.total} destinations match`
}

// Empty-state chips. A suggestion is { key, value, unlock } from the server,
// value in API units (HH:MM, hours, booleans, null = off).
export function suggestionLabel(s) {
  const what = {
    skipAcela: () => 'Allow Acela',
    noOvernight: () => 'Allow overnight',
    departAfter: (v) => (v === null ? 'Leave any time' : `Leave after ${clockLabel(toMinutes(v))}`),
    backBefore: (v) => (v === null ? 'Back any time' : `Back by ${clockLabel(toMinutes(v))}`),
    minHours: (v) => (v === 0 ? 'Any stay' : `At least ${v}h there`),
    maxOneWay: (v) => (v === null ? 'Any travel time' : `Max travel ${v}h`),
    region: () => 'Any region',
  }[s.key]
  return what ? `${what(s.value)} +${s.unlock}` : null
}

// Turn a suggestion into a new filter state (browser units).
export function applySuggestion(f, s) {
  const next = { ...f }
  switch (s.key) {
    case 'skipAcela': next.skipAcela = false; break
    case 'noOvernight': next.noOvernight = false; break
    case 'departAfter': next.departAfter = s.value === null ? null : toMinutes(s.value); break
    case 'backBefore': next.backBefore = s.value === null ? null : toMinutes(s.value); break
    case 'minHours': next.minHours = Number(s.value) || 0; break
    case 'maxOneWay': next.maxOneWay = s.value === null ? null : Number(s.value); break
    case 'region': next.regions = []; break
    default: return f
  }
  return next
}

// The window label: "7:00 AM – 10:00 PM", "any time" at both ends.
export function windowLabel(f) {
  if (f.departAfter === null && f.backBefore === null) return 'Any time'
  const from = f.departAfter === null ? 'any time' : clockLabel(f.departAfter)
  const to = f.backBefore === null ? 'any time' : clockLabel(f.backBefore)
  return `${from} – ${to}`
}

// ---------------------------------------------------------------------------
// The DOM part (browser only)
// ---------------------------------------------------------------------------

// mountFilters(root, { initial, onChange }) → { set(filters), get(), setRegionCounts(counts) }
//   onChange(filters) runs after every change made by the person.
//   setRegionCounts(result.regionCounts) draws the region chips ("New England (12)"):
//   the server sends only regions that have a round trip; a chosen region that
//   has none on these dates is still shown (as 0), so it can be turned off.
export function mountFilters(root, { initial = DEFAULT_FILTERS, onChange = () => {} }) {
  const doc = root.ownerDocument
  const el = (tag, className, text) => {
    const node = doc.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    return node
  }
  let f = { ...initial, regions: [...(initial.regions ?? [])] }

  // Region chips (B8): drawn from the server's regionCounts after each search.
  const regionLabel = el('p', 'field-label', 'Region')
  const regionRow = el('div', 'chip-row')
  let region = null
  regionLabel.hidden = true
  function setRegionCounts(counts = []) {
    const byKey = new Map(counts.filter((c) => REGION_KEYS.includes(c.key)).map((c) => [c.key, c]))
    const keys = REGION_KEYS.filter((k) => byKey.has(k) || f.regions.includes(k))
    regionRow.replaceChildren()
    regionLabel.hidden = keys.length === 0
    regionShown()
    region = chipGroup(regionRow, {
      options: keys.map((k) => ({
        // Labels are our own region names (counts are numbers); textContent anyway.
        label: `${byKey.get(k)?.label ?? k} (${byKey.get(k)?.count ?? 0})`,
        value: k,
        pressed: f.regions.includes(k),
      })),
      onChange: (values) => {
        f = { ...f, regions: canonicalRegions(values) }
        changed()
      },
    })
  }

  const trainLabel = el('p', 'field-label', 'Train preferences')
  const trainRow = el('div')
  const train = chipGroup(trainRow, {
    options: [
      { label: 'Skip Acela', value: 'skipAcela', pressed: f.skipAcela },
      { label: 'No overnight', value: 'noOvernight', pressed: f.noOvernight },
    ],
    onChange: (values) => {
      f = { ...f, skipAcela: values.includes('skipAcela'), noOvernight: values.includes('noOvernight') }
      changed()
    },
  })

  // A slider row: label + value on one line, the range(s), then the end labels.
  const sliderRow = (labelText, ends) => {
    const row = el('div', 'slider')
    const head = el('div', 'slider-head')
    const value = el('strong', 'slider-value')
    head.append(el('span', null, labelText), value)
    const track = el('div', 'slider-track')
    const foot = el('div', 'slider-ends')
    foot.append(el('span', null, ends[0]), el('span', null, ends[1]))
    row.append(head, track, foot)
    return { row, value, track }
  }
  const range = (min, max, label) => {
    const input = el('input')
    input.type = 'range'
    input.min = String(min)
    input.max = String(max)
    input.step = '1'
    input.setAttribute('aria-label', label)
    return input
  }

  // Depart after / back before: two thumbs on one track, in 15-minute steps.
  // 0 on the left thumb and 24:00 on the right one mean "any time".
  const win = sliderRow('Depart after / back before', ['12a', '12a'])
  win.track.classList.add('slider-track--dual')
  const departIn = range(0, DAY_QUARTERS, 'Depart after')
  const backIn = range(0, DAY_QUARTERS, 'Back before')
  const fill = el('div', 'slider-fill')
  win.track.append(fill, departIn, backIn)
  const onWindow = (which) => () => {
    // Depart stops at 11:45 PM and back starts at 12:15 AM, so a 24:00 never reaches the API.
    let d = Math.min(Number(departIn.value), DAY_QUARTERS - 1)
    let b = Math.max(Number(backIn.value), 1)
    if (d >= b) { // the thumbs can't cross: push the other one along
      if (which === 'depart') b = Math.min(DAY_QUARTERS, d + 1)
      else d = Math.max(0, b - 1)
    }
    f = { ...f, departAfter: d === 0 ? null : d * QUARTER, backBefore: b === DAY_QUARTERS ? null : b * QUARTER }
    changed()
  }
  departIn.addEventListener('input', onWindow('depart'))
  backIn.addEventListener('input', onWindow('back'))

  const stay = sliderRow('Min. hours at destination', ['0h', '24h'])
  const stayIn = range(0, 24, 'Minimum hours at destination')
  stay.track.append(stayIn)
  stayIn.addEventListener('input', () => { f = { ...f, minHours: Number(stayIn.value) }; changed() })

  // Max one-way: 1–10 h; the far right (11) means "any".
  const oneWay = sliderRow('Max one-way travel time', ['1h', 'Any'])
  const oneWayIn = range(1, MAX_ONE_WAY_HOURS + 1, 'Maximum one-way travel time in hours')
  oneWay.track.append(oneWayIn)
  oneWayIn.addEventListener('input', () => {
    const v = Number(oneWayIn.value)
    f = { ...f, maxOneWay: v > MAX_ONE_WAY_HOURS ? null : v }
    changed()
  })

  // 2026-12-17 redesign (Figma 599:2287): "Train preferences" as its own ruled section, then the
  // two sliders. The min-hours slider is not on the card any more; its state still comes from the
  // URL (and Reset / an empty-state suggestion can change it), so nothing is filtered unseen:
  // the "N of M match" line and Reset show whenever it is set.
  const trainSection = el('div', 'finder-section')
  trainSection.append(trainLabel, trainRow)
  const regionSection = el('div', 'finder-section')
  regionSection.append(regionLabel, regionRow)
  regionSection.hidden = true
  function regionShown() { regionSection.hidden = regionLabel.hidden }
  root.replaceChildren(regionSection, trainSection, win.row, oneWay.row)

  // Put the state into the controls (after a change, a suggestion or Reset).
  function render() {
    region?.set(f.regions)
    train.set([f.skipAcela && 'skipAcela', f.noOvernight && 'noOvernight'].filter(Boolean))
    const d = f.departAfter === null ? 0 : f.departAfter / QUARTER
    const b = f.backBefore === null ? DAY_QUARTERS : f.backBefore / QUARTER
    departIn.value = String(d)
    backIn.value = String(b)
    departIn.setAttribute('aria-valuetext', f.departAfter === null ? 'any time' : clockLabel(f.departAfter))
    backIn.setAttribute('aria-valuetext', f.backBefore === null ? 'any time' : clockLabel(f.backBefore))
    fill.style.left = `${(d / DAY_QUARTERS) * 100}%`
    fill.style.right = `${100 - (b / DAY_QUARTERS) * 100}%`
    win.value.textContent = windowLabel(f)
    stayIn.value = String(f.minHours)
    stay.value.textContent = f.minHours === 0 ? 'Any' : `${f.minHours}h`
    oneWayIn.value = String(f.maxOneWay ?? MAX_ONE_WAY_HOURS + 1)
    oneWay.value.textContent = f.maxOneWay === null ? 'Any' : `${f.maxOneWay}h`
    oneWayIn.setAttribute('aria-valuetext', oneWay.value.textContent)
  }
  function changed() {
    render()
    onChange({ ...f })
  }
  render()
  return {
    get: () => ({ ...f }),
    set: (next) => { f = { ...next, regions: [...(next.regions ?? [])] }; render() },
    setRegionCounts,
  }
}
