// US federal holidays, computed from their rules (PRD §7.1 B5: the holiday
// ring on the travel-window strip). Our schedule data has no holiday
// exceptions, so the strip can only say "schedule may differ" on these days;
// it never claims to know the holiday timetable.
//
// Pure, no libraries, no network: works in the browser and in node:test.
// Dates are 'YYYY-MM-DD' strings, computed in UTC so no time zone can shift a day.

const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10)
const weekday = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday

// The n-th `dow` (0 = Sunday) of a month; n = -1 means the last one.
function nthWeekday(y, m, dow, n) {
  if (n > 0) {
    const first = (dow - weekday(y, m, 1) + 7) % 7 + 1
    return iso(y, m, first + (n - 1) * 7)
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return iso(y, m, lastDay - ((weekday(y, m, lastDay) - dow + 7) % 7))
}

// A fixed-date holiday, plus its observed weekday when it falls on a weekend
// (Saturday -> Friday before, Sunday -> Monday after). Both days are returned:
// trains run to their own calendar on the real day, offices close on the observed one.
function fixed(y, m, d, name) {
  const dow = weekday(y, m, d)
  const out = [{ date: iso(y, m, d), name }]
  if (dow === 6) out.push({ date: iso(y, m, d - 1), name: `${name} (observed)` })
  if (dow === 0) out.push({ date: iso(y, m, d + 1), name: `${name} (observed)` })
  return out
}

// usFederalHolidays(year) → [{ date, name }] sorted by date, for that calendar year.
// (New Year's Day on a Saturday is observed on Dec 31 of the year before; that
// row belongs to the earlier year's list.)
export function usFederalHolidays(year) {
  const y = Number(year)
  if (!Number.isInteger(y) || y < 1971 || y > 2200) throw new Error('year must be a whole number from 1971 to 2200')
  const list = [
    ...fixed(y, 1, 1, "New Year's Day"),
    { date: nthWeekday(y, 1, 1, 3), name: 'Martin Luther King Jr. Day' },
    { date: nthWeekday(y, 2, 1, 3), name: "Washington's Birthday" },
    { date: nthWeekday(y, 5, 1, -1), name: 'Memorial Day' },
    ...(y >= 2021 ? fixed(y, 6, 19, 'Juneteenth') : []),
    ...fixed(y, 7, 4, 'Independence Day'),
    { date: nthWeekday(y, 9, 1, 1), name: 'Labor Day' },
    { date: nthWeekday(y, 10, 1, 2), name: 'Columbus Day' },
    ...fixed(y, 11, 11, 'Veterans Day'),
    { date: nthWeekday(y, 11, 4, 4), name: 'Thanksgiving Day' },
    ...fixed(y, 12, 25, 'Christmas Day'),
  ]
  // Next year's New Year's Day observed on Dec 31 of this year.
  if (weekday(y + 1, 1, 1) === 6) list.push({ date: iso(y, 12, 31), name: "New Year's Day (observed)" })
  // A fixed() observed day can cross into another year (Jan 1 on a Saturday -> Dec 31 last year).
  return list.filter((h) => h.date.startsWith(String(y))).sort((a, b) => a.date.localeCompare(b.date))
}

// holidayMap(startIso, endIso) → Map(date → name) for every holiday in the range (inclusive).
export function holidayMap(startIso, endIso) {
  const map = new Map()
  for (let y = Number(startIso.slice(0, 4)); y <= Number(endIso.slice(0, 4)); y++) {
    for (const h of usFederalHolidays(y)) {
      if (h.date >= startIso && h.date <= endIso) map.set(h.date, h.name)
    }
  }
  return map
}
