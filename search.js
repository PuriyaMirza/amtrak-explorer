// Single source of truth for search.
//
// Takes a Neon `sql` client as its first argument rather than importing one,
// so the same function works from any caller that can supply a client.
import { STATION_NAMES, stationName } from './home-station.js'
import { STATION_ALIASES } from './schedule.js'
import { STATION_CITIES, NEARBY_CITIES } from './station-cities.js'

// Lower case, no dots or apostrophes ("St. Louis" = "st louis", "Lee's" = "lees"), and "saint" and
// "mount" read as "st" and "mt", so either spelling finds the town.
export const normalize = (text) => String(text).toLowerCase().replace(/['\u2019.]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\bsaint\b/g, 'st').replace(/\bmount\b/g, 'mt').trim()

// Stations the feed's own name wouldn't find (2026-12-16): the feed calls NYP "Ny Moynihan Train
// Hall At Penn Station" and all three Boston stations "Boston", so "New York", "Back Bay" or "NYC"
// found nothing. A station is added when what was typed is part of OUR display name
// (STATION_NAMES), of a nickname (STATION_ALIASES) or of the station's town (STATION_CITIES,
// NEARBY_CITIES). Plain JS over our own fixed lists: the typed
// text is only compared, never put into SQL text.
export function extraStationIds(query) {
  const q = normalize(query)
  if (q.length < 2) return []
  const ids = new Set()
  for (const [id, name] of Object.entries(STATION_NAMES)) if (normalize(name).includes(q)) ids.add(id)
  for (const [key, { id }] of Object.entries(STATION_ALIASES)) if (key.includes(q)) ids.add(id)
  // the town each station is in (station-cities.js), and big cities served from the next town
  for (const [id, towns] of Object.entries(STATION_CITIES)) if (towns.some((t) => normalize(t).includes(q))) ids.add(id)
  for (const [city, list] of Object.entries(NEARBY_CITIES)) if (normalize(city).includes(q)) list.forEach((id) => ids.add(id))
  return [...ids].sort()
}

// nicknames: also match our display names and nicknames (extraStationIds). On for the browser's
// search box and station picker (api/search.js); off for the ask box's search_trains tool, so the
// AI sees the same rows as before and the eval results still describe it (no prompt version bump).
export async function searchTrains(sql, { query, limit = 20, nicknames = false }) {
  const text = String(query ?? '').trim()
  // % and _ are LIKE wildcards; what people type is taken literally
  const pattern = `%${text.replace(/[%_\\]/g, '')}%`
  const extra = nicknames ? extraStationIds(text) : []

  // Both queries run at once — they hit different tables and neither
  // depends on the other.
  const [stations, routes] = await Promise.all([
    sql`
      select
        s.stop_id,
        s.stop_name,
        s.stop_timezone,
        coalesce(
          (
            select array_agg(distinct r.route_long_name order by r.route_long_name)
            from stop_times st
            join trips t on t.trip_id = st.trip_id
            join routes r on r.route_id = t.route_id
            where st.stop_id = s.stop_id
          ),
          '{}'
        ) as routes
      from stops s
      where s.stop_name ilike ${pattern} or s.stop_id = any(${extra})
      order by s.stop_name
      limit ${limit}
    `,
    sql`
      select
        r.route_id,
        r.route_long_name,
        r.route_type,
        coalesce(
          (
            select array_agg(distinct s.stop_name order by s.stop_name)
            from trips t
            join stop_times st on st.trip_id = t.trip_id
            join stops s on s.stop_id = st.stop_id
            where t.route_id = r.route_id
          ),
          '{}'
        ) as stops
      from routes r
      where r.route_long_name ilike ${pattern}
      order by r.route_long_name
      limit ${limit}
    `,
  ])

  // name: ours where the feed's is unclear ("New York Penn Station"), else the feed's; stop_name
  // stays the feed's, unchanged, for the callers that use it (the ask box's search_trains)
  return { stations: stations.map((s) => ({ ...s, name: stationName(s.stop_id, s.stop_name) })), routes }
}
