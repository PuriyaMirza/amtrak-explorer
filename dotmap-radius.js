// The first-screen dot map around the home station: every bit of US land and rail line within
// RADIUS_MILES (400, picked from 250/300/400 mockups on 2026-12-15; 600 in RADIUS_BY_STATE), built in the browser when the
// station is chosen (~0.1 s). Same hex grid, look and output as scripts/dotmap's dotmap-points.json
// (+ markers and home), so dotmap-motion.js draws it unchanged.
//
// Pure, no libraries, no DOM: test/dotmap-radius.test.js runs it in Node.
// Data (dotmap-radius/, fetched once by loadRadiusData):
//   land.json     US outline rings [lon, lat, lon, lat, ...]  (scripts/dotmap/radius-land.mjs, us-atlas)
//   routes.json   { "<route_id> <name>": [[stop_id, lat, lon], ...] } each route's longest trip (Neon)
//   stations.txt  "stop_id,lat,lon,state;..." every train station (Neon; state from station_regions,
//                 + 10 short-named stations it lacks, e.g. Tampa, Salem, Reno, filled in by hand)
//
// Guard: the stop_id is only a lookup key (Object.hasOwn, so "__proto__" finds nothing); an unknown
// one returns null. Nothing here reaches a prompt.

export const RADIUS_MILES = 400
// wider circles where stations are few and far apart (2026-12-15): Florida, Washington, Oregon
export const RADIUS_BY_STATE = Object.freeze({ FL: 600, WA: 600, OR: 600 })
export const CENTER = [720, 500]   // where the station sits in the 1440x900 map frame
export const RADIUS_UNITS = 300    // the circle's radius in map units, whatever the miles
const SP = 7, ROW = SP * 0.866, MILE_KM = 1.609344, EARTH_KM = 6371

// Azimuthal equidistant projection around [lon0, lat0]: distance from the centre on screen is
// the true distance on the globe, so the circle is the same number of miles every way.
export function azimuthalEquidistant([lon0, lat0], scale, [cx, cy]) {
  const r = Math.PI / 180, l0 = lon0 * r, p0 = lat0 * r, sp0 = Math.sin(p0), cp0 = Math.cos(p0)
  return ([lon, lat]) => {
    const dl = lon * r - l0, p = lat * r
    const cosc = Math.max(-1, Math.min(1, sp0 * Math.sin(p) + cp0 * Math.cos(p) * Math.cos(dl)))
    const c = Math.acos(cosc), k = c < 1e-9 ? 1 : c / Math.sin(c)
    return [cx + scale * k * Math.cos(p) * Math.sin(dl), cy - scale * k * (cp0 * Math.sin(p) - sp0 * Math.cos(p) * Math.cos(dl))]
  }
}

// files -> the parsed data radiusMap needs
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

// how far the circle reaches for this station: 600 mi in Florida, Washington and Oregon, else 400
export function milesFor(data, stopId) {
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

// the generator's texture (same as scripts/dotmap/generate.mjs)
const hash = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s) }
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

// Land test, row by row: for each dot row, where the outline's edges cross it, sorted. A dot is on
// land when an odd number of crossings lie to its left (even-odd rule).
function landRows(land, proj, j0, j1) {
  const rows = Array.from({ length: j1 - j0 + 1 }, () => [])
  for (const ring of land) {
    const n = ring.length / 2, pts = new Array(n)
    for (let i = 0; i < n; i++) pts[i] = proj([ring[2 * i], ring[2 * i + 1]])
    for (let i = 0; i < n; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % n]
      if (ay === by) continue
      const lo = Math.max(j0, Math.ceil(Math.min(ay, by) / ROW)), hi = Math.min(j1, Math.floor(Math.max(ay, by) / ROW))
      for (let j = lo; j <= hi; j++) {
        const y = j * ROW
        if (y === Math.max(ay, by)) continue   // half-open, so a vertex on the row counts once
        rows[j - j0].push(ax + (y - ay) / (by - ay) * (bx - ax))
      }
    }
  }
  for (const r of rows) r.sort((a, b) => a - b)
  return (j, x) => { const r = rows[j - j0]; let k = 0; while (k < r.length && r[k] < x) k++; return (k & 1) === 1 }
}

// -> { stride, lineLen, dots, markers, home } (dotmap-points.json + markers + home), or null for an
// unknown station. floor: the dim floor's opacity (the rim fades to it).
export function radiusMap(data, stopId, { miles = milesFor(data, stopId), floor = 0.07 } = {}) {
  const { land, routes, stations, routeCount } = data
  if (typeof stopId !== 'string' || !Object.hasOwn(stations, stopId)) return null
  const proj = azimuthalEquidistant(stations[stopId], EARTH_KM * RADIUS_UNITS / (miles * MILE_KM), CENTER)
  const R = RADIUS_UNITS, fromCenter = (p) => Math.hypot(p[0] - CENTER[0], p[1] - CENTER[1])

  // rail lines: each route's stops in order, projected; keep the segments near the circle
  const segs = [], lineLen = []
  for (const seq of Object.values(routes)) {
    let along = 0, any = false
    const li = lineLen.length
    for (let i = 0; i < seq.length - 1; i++) {
      const a = proj([seq[i][2], seq[i][1]]), b = proj([seq[i + 1][2], seq[i + 1][1]]), len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len > 0 && (fromCenter(a) < R + 80 || fromCenter(b) < R + 80)) { segs.push({ li, a, b, len, s0: along }); any = true }
      along += len
    }
    lineLen.push(any ? Math.round(along) : 0)
  }
  const inside = []
  for (const id in stations) { const p = proj(stations[id]); if (fromCenter(p) <= R) inside.push([id, p]) }

  const j0 = Math.floor((CENTER[1] - R) / ROW), j1 = Math.ceil((CENTER[1] + R) / ROW)
  const isLand = landRows(land, proj, j0, j1)
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const dots = []
  for (let j = j0; j <= j1; j++) {
    const y = j * ROW, off = j & 1 ? SP / 2 : 0
    for (let x = Math.floor((CENTER[0] - R) / SP) * SP + off; x <= CENTER[0] + R; x += SP) {
      const r = Math.hypot(x - CENTER[0], y - CENTER[1])
      if (r > R || !isLand(j, x)) continue
      let best = 1e9, li = -1, s = 0
      for (const g of segs) {
        const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1]
        const t = Math.max(0, Math.min(1, ((x - g.a[0]) * dx + (y - g.a[1]) * dy) / (dx * dx + dy * dy)))
        const d = Math.hypot(g.a[0] + t * dx - x, g.a[1] + t * dy - y)
        if (d < best) { best = d; li = g.li; s = g.s0 + t * g.len }
      }
      let ds = 1e9
      for (const [, p] of inside) ds = Math.min(ds, Math.hypot(x - p[0], y - p[1]))
      let o = 0.16 + 0.22 * noise(x / 38, y / 38) + 0.05 * rnd()
      o += 0.38 * Math.exp(-(best * best) / 98)   // brighter along a rail line
      o += 0.4 * Math.exp(-(ds * ds) / 98)        // and around a station
      if (rnd() < 0.012) o += 0.35                // a few sparkles
      o = Math.min(0.95, o)
      const edge = Math.min(1, (R - r) / (R * 0.18))   // the last 18% of the radius fades to the floor
      o = floor + (o - floor) * edge * edge
      const far = best > 14   // pulses only on dots near a line
      dots.push(x, Math.round(y * 1000) / 1000, Math.round(o * 1000) / 1000, far ? -1 : li, far ? 0 : Math.round(s * 10) / 10, Math.round(Math.min(best, 99) * 10) / 10)
    }
  }
  // gold markers: the stations most routes stop at, inside the circle, 90+ units apart, up to 6
  const markers = []
  const ranked = inside.filter(([id]) => id !== stopId)
    .sort((a, b) => (routeCount[b[0]] || 0) - (routeCount[a[0]] || 0) || (a[0] < b[0] ? -1 : 1))
  for (const [, p] of ranked) {
    if (fromCenter(p) < 60) continue
    if (markers.every((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) >= 90)) markers.push(p.map(Math.round))
    if (markers.length === 6) break
  }
  return { stride: 6, lineLen, dots, markers, home: [...CENTER] }
}
