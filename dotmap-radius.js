// The data and the circle size behind the first-screen globe (dotmap-globe.js): how far the circle
// reaches (RADIUS_MILES 400, picked from 250/300/400 mockups on 2026-12-15; 600 in RADIUS_BY_STATE)
// and the three files it is built from. The flat circle map that used to live here (radiusMap) was
// removed 2026-12-16: the globe replaced it on 2026-12-15.
//
// Pure, no libraries, no DOM: test/dotmap-radius.test.js runs it in Node.
// Data (dotmap-radius/, fetched once by loadRadiusData):
//   land.json     US outline rings [lon, lat, lon, lat, ...]  (scripts/dotmap/radius-land.mjs, us-atlas)
//   routes.json   { "<route_id> <name>": [[stop_id, lat, lon], ...] } each route's longest trip (Neon)
//   stations.txt  "stop_id,lat,lon,state;..." every train station (Neon; state from station_regions)
//
// Guard: the stop_id is only a lookup key (Object.hasOwn, so "__proto__" finds nothing); an unknown
// one gets the default 400 mi. Nothing here reaches a prompt.

export const RADIUS_MILES = 400
// wider circles where stations are few and far apart (2026-12-15): Florida, Washington, Oregon
export const RADIUS_BY_STATE = Object.freeze({ FL: 600, WA: 600, OR: 600 })
// laptops (landscape screens, 2026-12-17): 600 mi for every station; phones keep the rules above
export const WIDE_MILES = 600
export const CENTER = [720, 500]   // where the station sits in the 1440x900 map frame
export const RADIUS_UNITS = 300    // the circle's radius in map units, whatever the miles

// files -> the parsed data globeMap (dotmap-globe.js) needs
export function parseRadiusData(land, routes, stationsTxt) {
  const stations = Object.create(null), states = Object.create(null)
  for (const s of String(stationsTxt).trim().split(';')) {
    const [id, lat, lon, state] = s.split(',')
    if (id && Number.isFinite(+lat) && Number.isFinite(+lon)) { stations[id] = [+lon, +lat]; if (state) states[id] = state }
  }
  const routeCount = Object.create(null)
  for (const seq of Object.values(routes)) for (const id of new Set(seq.map((s) => s[0]))) routeCount[id] = (routeCount[id] || 0) + 1
  return { land, routes, stations, states, routeCount }
}

// how far the circle reaches for this station: 600 mi in Florida, Washington and Oregon, else 400;
// wide (a landscape screen): WIDE_MILES everywhere
export function milesFor(data, stopId, { wide = false } = {}) {
  if (wide) return WIDE_MILES
  const state = data.states && typeof stopId === 'string' && Object.hasOwn(data.states, stopId) ? data.states[stopId] : null
  return state && Object.hasOwn(RADIUS_BY_STATE, state) ? RADIUS_BY_STATE[state] : RADIUS_MILES
}

let loading = null
export function loadRadiusData(base = '/dotmap-radius/') {
  const get = (f, as) => fetch(base + f).then((r) => { if (!r.ok) throw new Error(f + ' HTTP ' + r.status); return r[as]() })
  return (loading ??= Promise.all([get('land.json', 'json'), get('routes.json', 'json'), get('stations.txt', 'text')])
    .then(([land, routes, txt]) => parseRadiusData(land, routes, txt))
    .catch((err) => { loading = null; throw err }))   // a later call may try again
}
