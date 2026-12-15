// Writes one dot map per AREA for the 3D first screen: ../../dotmap-areas/<key>.json.
// Same 1440x900 frame, hex grid and dot "look" as generate.mjs (which stays verbatim and
// still makes the Northeast). The difference: rail lines come from routes.json (each
// Amtrak train route's longest trip, from our own stop_times; query in the README note
// below), not from a hand list, and every station on those routes is a station here.
// Run from inside scripts/dotmap/:  node areas.mjs
//
// routes.json came from Neon (read-only), 2026-12-15:
//   for each route_type 2 route, the trip with the most stops; its stops in order
//   with stop_id, lat, lon. Rebuild it the same way if the feed is reloaded.
//
// stations.txt: every train station (route_type 2) as id,lat,lon, also from Neon (2026-12-15).
//
// Output per area: {stride: 6, lineLen, dots, markers: [[x, y], ...]}
// dots: x, y, opacity, line index (-1 = far from every line), distance along it, distance to it.
// Plus dotmap-areas/index.json: {stations: {stop_id: [area, x, y]}}, every station inside an area,
// placed on that area's map; the Northeast (generate.mjs's states and projection, whose dots stay
// in dotmap-points.json) included. A station in no area is not listed: the page keeps its map.
import fs from 'fs'; import {merge} from 'topojson-client'; import * as d3 from 'd3-geo'

const W = 1440, H = 900, SP = 7   // must match generate.mjs
// state FIPS codes per area; each is roughly the size of the Northeast map
export const AREAS = {
  california: ['06'],
  'pacific-northwest': ['53', '41'],
  southeast: ['51', '37', '45', '13', '12'],
  midwest: ['17', '18', '26', '39', '55', '29', '19'],
  texas: ['48', '40', '22', '05'],
}

const us = JSON.parse(fs.readFileSync('node_modules/us-atlas/states-10m.json'))
const routes = JSON.parse(fs.readFileSync('routes.json'))
const allStations = fs.readFileSync('stations.txt', 'utf8').trim().split(';').map((s) => { const [id, lat, lon] = s.split(','); return [id, +lon, +lat] })
fs.mkdirSync('../../dotmap-areas', { recursive: true })
const merged = (fips) => { const keep = new Set(fips); return merge(us, us.objects.states.geometries.filter((g) => keep.has(String(g.id)))) }
const fit = (region) => d3.geoMercator().fitExtent([[60, 30], [W - 60, H - 30]], region)
const index = {}
const place = (key, region, proj) => {
  for (const [id, lon, lat] of allStations) if (d3.geoContains(region, [lon, lat])) index[id] = [key, ...proj([lon, lat]).map(Math.round)]
}
// the Northeast: the same 12 states as generate.mjs (keep set copied from it), stations only
{ const ne = merged(['23', '33', '50', '25', '44', '09', '36', '34', '42', '10', '24', '11']); place('northeast', ne, fit(ne)) }

// the same smooth noise and random sprinkle as generate.mjs, so the areas look alike
const hash = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s) }
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

for (const [key, fips] of Object.entries(AREAS)) {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const region = merged(fips)
  const proj = fit(region)
  place(key, region, proj)
  const inFrame = ([x, y]) => x > -200 && x < W + 200 && y > -200 && y < H + 200

  // lines: each route's stops projected; keep runs that touch the frame
  const lines = [], stops = {}, routeCount = {}
  for (const seq of Object.values(routes)) {
    let run = []
    const flush = () => { if (run.length > 1) lines.push(run); run = [] }
    for (const [id, lat, lon] of seq) {
      const p = proj([lon, lat])
      if (!inFrame(p)) { flush(); continue }
      run.push(p)
      if (d3.geoContains(region, [lon, lat])) { stops[id] = p.map((v) => Math.round(v)); routeCount[id] = (routeCount[id] || 0) + 1 }
    }
    flush()
  }
  const segs = [], lineLen = []
  lines.forEach((L, li) => {
    let acc = 0
    for (let i = 0; i < L.length - 1; i++) {
      const a = L[i], b = L[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len > 0) segs.push({ li, a, b, len, s0: acc }); acc += len
    }
    lineLen.push(Math.round(acc))
  })
  const near = (x, y) => {
    let best = 1e9, li = -1, s = 0
    for (const g of segs) {
      const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1]
      let t = ((x - g.a[0]) * dx + (y - g.a[1]) * dy) / (dx * dx + dy * dy); t = Math.max(0, Math.min(1, t))
      const d = Math.hypot(g.a[0] + t * dx - x, g.a[1] + t * dy - y)
      if (d < best) { best = d; li = g.li; s = g.s0 + t * g.len }
    }
    return { best, li, s }
  }
  const pts = Object.values(stops)

  const dots = []
  for (let row = 0, y = 0; y < H; row++, y += SP * 0.866) {
    for (let x = (row % 2 ? SP / 2 : 0); x < W; x += SP) {
      const ll = proj.invert([x, y]); if (!ll || !d3.geoContains(region, ll)) continue
      const { best, li, s } = near(x, y)
      let ds = 1e9; for (const p of pts) ds = Math.min(ds, Math.hypot(x - p[0], y - p[1]))
      let o = 0.16 + 0.22 * noise(x / 38, y / 38) + 0.05 * rnd()
      o += 0.38 * Math.exp(-(best * best) / (2 * 7 * 7))
      o += 0.4 * Math.exp(-(ds * ds) / (2 * 7 * 7))   // a little softer than the Northeast: areas have many small stops
      if (rnd() < 0.012) o += 0.35
      o = Math.min(0.95, o)
      const far = best > 14
      dots.push(+(+x.toFixed(1)), +(+y.toFixed(1)), +o.toFixed(2), far ? -1 : li, far ? 0 : Math.round(s * 10) / 10, Math.round(Math.min(best, 99) * 10) / 10)
    }
  }

  // gold markers: the stations most routes stop at, at least 90 px apart, up to 6
  const markers = []
  for (const id of Object.keys(routeCount).sort((a, b) => routeCount[b] - routeCount[a] || a.localeCompare(b))) {
    const p = stops[id]
    if (markers.every((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) >= 90)) markers.push(p)
    if (markers.length === 6) break
  }

  fs.writeFileSync(`../../dotmap-areas/${key}.json`, JSON.stringify({ stride: 6, lineLen, dots, markers }))
  console.log(key, dots.length / 6, 'dots,', lines.length, 'lines,', Object.keys(stops).length, 'stations,',
    fs.statSync(`../../dotmap-areas/${key}.json`).size, 'bytes')
}
fs.writeFileSync('../../dotmap-areas/index.json', JSON.stringify({ stations: index }))
const per = {}; for (const [a] of Object.values(index)) per[a] = (per[a] || 0) + 1
console.log('index:', Object.keys(index).length, 'of', allStations.length, 'stations in an area', JSON.stringify(per))
