// Shared fakes for the tests. No network anywhere in this directory.

// A fake Anthropic client. Hand it the responses it should return, one per
// call to messages.create(); it records what it was sent. The request is
// deep-copied at call time because ask-core keeps mutating its `messages`
// array after the call.
export function fakeAnthropic(responses) {
  const calls = []
  let i = 0
  return {
    calls,
    messages: {
      create: async (request) => {
        calls.push(JSON.parse(JSON.stringify(request)))
        if (i >= responses.length) throw new Error('fakeAnthropic: no more responses')
        return responses[i++]
      },
    },
  }
}

// A response where Claude asks for the search_trains tool.
export function toolUseResponse(query, { id = 'tu_1', usage = { input_tokens: 100, output_tokens: 20 } } = {}) {
  return {
    stop_reason: 'tool_use',
    content: [{ type: 'tool_use', id, name: 'search_trains', input: { query } }],
    usage,
  }
}

// A response where Claude asks for any tool, with any input.
export function toolUseFor(name, input, { id = 'tu_1', usage = { input_tokens: 100, output_tokens: 20 } } = {}) {
  return { stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }], usage }
}

// A final text response.
export function textResponse(text, usage = { input_tokens: 150, output_tokens: 30 }) {
  return { stop_reason: 'end_turn', content: [{ type: 'text', text }], usage }
}

// A fake Neon `sql` tagged-template function. We tell the queries apart by
// their SQL text, and records every call as { text, values }.
//
//   search_trains (search.js): stations / routes
//   find_trains   (schedule.js): `stops` (every station row; the fake applies
//     the same id/name matching the real query does), `legs` (an object keyed
//     "FROM>TO" -> rows shaped like the legs query's output), `window`
//     (the feed's first/last calendar day)
//   tripStops (schedule.js): `tripRows`, keyed trip id -> stop rows
//   legMiles (schedule.js): `miles`, keyed "FROM>TO" -> { train, stops, miles }
//   feedInfo (feed.js): `feed`, the feed_info row joined with the calendar days
//   regionOf (stations.js): `regions`, keyed stop_id -> { state, region }
//   trainDelays (delays.js): `delays`, keyed "train|station" -> { passengers,
//     late_passengers, late_minutes } (+ quarters, default 4); `delaysFail` breaks
//     only this query
//   weekend finder (findDirectTrainsAll): `fanOut`, keyed "from:NYP" / "to:NYP"
//     -> rows shaped like the legs query plus other_id / other_name / other_tz
export function fakeSql({
  fanOut = {},
  stations = [],
  routes = [],
  stops = [],
  legs = {},
  window = { first_day: 20260906, last_day: 20270906 },
  fail = null,
  insertFail = null,
  regions = {},
  tripRows = {},
  miles = {},
  feed = null,
  delays = {},
  delaysFail = null,
} = {}) {
  const calls = []
  const sql = async (strings, ...values) => {
    const text = strings.join('?')
    calls.push({ text, values })
    if (fail) throw new Error(fail)
    // stations.js regionOf. values = [stopId]; regions = { PHL: { state, region } }.
    // regionMap (no values): every row.
    if (text.includes('from station_regions')) {
      if (values.length === 0) return Object.entries(regions).map(([stop_id, r]) => ({ stop_id, ...r }))
      return regions[values[0]] ? [regions[values[0]]] : []
    }
    // schedule.js tripStops. values = [tripId]; tripRows = { '123': rows in stop_sequence order }
    if (text.includes('/* trip stops */')) return tripRows[values[0]] ?? []
    // schedule.js legMiles. values = [from, to]; miles = { 'NYP>PHL': { train, stops, miles } }
    if (text.includes('/* leg miles */')) return miles[`${values[0]}>${values[1]}`] ? [miles[`${values[0]}>${values[1]}`]] : []
    // delays.js trainDelays. values = [trains, trains, stations, MIN_BUSIEST]
    if (text.includes('/* train delays */')) {
      if (delaysFail) throw new Error(delaysFail)
      const [, trains, ends] = values
      return trains.flatMap((train, i) => {
        const row = delays[`${train}|${ends[i]}`]
        return row
          ? [{ train, station: ends[i], quarters: 4, from_month: 'Jul 2025', to_month: 'Jun 2026',
              acela_from: train >= 2000 && train < 2300 ? 'Oct 2025' : null, ...row }]
          : []
      })
    }
    // feed.js feedInfo: the one feed_info row (null = no row)
    if (text.includes('/* feed info */')) return feed ? [feed] : []
    if (text.includes('from stops s')) return stations
    if (text.includes('from routes r')) return routes
    // schedule.js: station lookup. values = [lookup, pattern]; the pattern is
    // %text% for an ILIKE, so we strip the % and compare case-insensitively.
    if (text.includes('from stops\n')) {
      const [lookup, pattern] = values
      const needle = pattern.replaceAll('%', '').toLowerCase()
      return stops
        .filter((r) => r.stop_id.toUpperCase() === lookup.toUpperCase() || r.stop_name.toLowerCase().includes(needle))
        // the real query's order by: exact id, exact name, then stop_name, stop_id; and its limit 25
        .sort(
          (a, b) =>
            (b.stop_id.toUpperCase() === lookup.toUpperCase()) - (a.stop_id.toUpperCase() === lookup.toUpperCase()) ||
            (b.stop_name.toLowerCase() === lookup.toLowerCase()) - (a.stop_name.toLowerCase() === lookup.toLowerCase()) ||
            a.stop_name.localeCompare(b.stop_name) ||
            a.stop_id.localeCompare(b.stop_id),
        )
        .slice(0, 25)
    }
    // schedule.js findStationById: exact id only. values = [id].
    if (text.includes('from stops where upper(stop_id)')) {
      return stops.filter((r) => r.stop_id.toUpperCase() === values[0].toUpperCase()).slice(0, 1)
    }
    if (text.includes('from calendar')) return [window]
    // schedule.js findDirectTrainsAll. values = [stopId, earliestYmd, latestYmd].
    if (text.includes('/* legs all: from */')) return fanOut[`from:${values[0]}`] ?? []
    if (text.includes('/* legs all: to */')) return fanOut[`to:${values[0]}`] ?? []
    // schedule.js: the legs query. values = [fromId, toId].
    if (text.includes('from stop_times a')) return legs[`${values[0]}>${values[1]}`] ?? []
    throw new Error('fakeSql: unexpected query')
  }
  sql.calls = calls
  // Neon clients also have `.query(text, params)`, used by insertEvent.
  // Inserts are recorded in `sql.inserts` (and fail if `insertFail` is set).
  sql.inserts = []
  sql.query = async (text, params) => {
    if (insertFail) throw new Error(insertFail)
    sql.inserts.push({ text, params })
    return []
  }
  return sql
}

// Minimal Vercel-style req/res for testing a handler directly.
export function mockRes() {
  const res = {
    statusCode: null,
    body: null,
    headers: {},
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value
      return res
    },
    status(code) {
      res.statusCode = code
      return res
    },
    json(payload) {
      res.body = payload
      return res
    },
  }
  return res
}
