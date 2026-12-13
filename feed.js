// B9 (PRD §7.1): data freshness. Where the schedule came from, when it was
// loaded, and which dates it covers.
//
//   feedInfo(sql)        one fixed query: the feed_info row + the calendar's
//                        first and last day (so the covered dates are never typed in)
//   feedModel(info, today)  PURE: the line the page shows, and a warning when the
//                        feed is within FEED_WARN_DAYS of its end (or past it)
//
// No imports, so the browser can load this file for feedModel. Honest by design:
// the date is the day the data was copied into this database (the original
// download date isn't recorded), and nothing here claims the feed is refreshed.
export const FEED_WARN_DAYS = 30

const ymdToIso = (n) => {
  const s = String(n)
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null
}

export async function feedInfo(sql) {
  const rows = await sql`
    select /* feed info */
      f.loaded_on::text as loaded_on, f.source, f.note,
      (select min(start_date) from calendar) as first_day,
      (select max(end_date) from calendar) as last_day
    from feed_info f
    where f.id = 1`
  const r = rows[0]
  if (!r) return null
  return {
    source: r.source,
    loadedOn: r.loaded_on,
    note: r.note ?? null,
    coversFrom: ymdToIso(r.first_day),
    coversTo: ymdToIso(r.last_day),
  }
}

// "2026-10-11" -> "Oct 11, 2026"
export function shortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number)
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
    .format(new Date(Date.UTC(y, m - 1, d)))
}

const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000)

// info: feedInfo()'s result; today: 'YYYY-MM-DD' (New York)
// → { line, warning } where warning is null, "Feed ends Sep 6, 2027" or "Feed ended Sep 6, 2027"
export function feedModel(info, today) {
  if (!info) return null
  const covers = info.coversFrom && info.coversTo
    ? ` · covers ${shortDate(info.coversFrom)} – ${shortDate(info.coversTo)}` : ''
  const line = `Schedule data: ${info.source}, loaded ${shortDate(info.loadedOn)}${covers}`
  let warning = null
  if (info.coversTo) {
    const left = daysBetween(today, info.coversTo)
    if (left < 0) warning = `Feed ended ${shortDate(info.coversTo)}`
    else if (left <= FEED_WARN_DAYS) warning = `Feed ends ${shortDate(info.coversTo)}`
  }
  return { line, warning }
}
