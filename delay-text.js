// The words for past delays (PRD §7.1 B10): what the trip cards and Route Search say
// about one train's record. Pure and without imports, because the browser loads this
// file; the lookup behind it is delays.js (server only).
//
// A record is { passengers, latePassengers, lateMinutes }: everybody who got off at that
// station in the period, how many of them were 15+ minutes late, and the minutes of
// those late passengers added together.
//
// What the numbers can and can't say. Keep any new wording inside these lines:
//   - a share of the PASSENGERS who got off there, not of the trains or the days
//   - "by about 46 min" counts LATE passengers only; it is not the average delay
//   - every day of the week together (the FRA doesn't split them)

export const NO_DELAY_DATA = 'Not enough delay data'

// The minutes need at least this many late passengers behind them. Fewer can all come
// from one bad day (3 people: "by about 2h 41m"), so then only the share is shown.
export const MIN_LATE = 20

// One record → { share: '44%', by: '46 min' }. The only place that rounds.
// "100%" is kept for exactly everybody and "0%" for exactly nobody.
export function delayFigures({ passengers, latePassengers, lateMinutes }) {
  const percent = (100 * latePassengers) / passengers
  let share = `${Math.round(percent)}%`
  if (latePassengers > 0 && percent < 1) share = '<1%'
  if (latePassengers < passengers && percent > 99) share = '99%'
  if (latePassengers < MIN_LATE) return { share, by: null }
  const minutes = Math.round(lateMinutes / latePassengers)
  return { share, by: minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m` }
}

// One record as a sentence, its number apart so the page can make it stand out:
//   { share: '44%', text: 'of passengers arrived 15+ min late, by about 46 min' }
//   null      → { share: null, text: 'Not enough delay data' }
//   undefined → null: the lookup failed or never ran, so the page says nothing
export function delayLine(delay) {
  if (delay === undefined) return null
  if (delay === null) return { share: null, text: NO_DELAY_DATA }
  const { share, by } = delayFigures(delay)
  return { share, text: `of passengers arrived 15+ min late${by ? `, by about ${by}` : ''}` }
}

// A round trip on one line ("More times"): "15+ min late: 12% out · 30% back"
export function pairDelayText(out, back) {
  if (out === undefined || back === undefined) return null
  if (out === null && back === null) return NO_DELAY_DATA
  const share = (d) => (d ? delayFigures(d).share : 'no data')
  return `15+ min late: ${share(out)} out · ${share(back)} back`
}
