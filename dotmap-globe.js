// The first-screen map as a globe: every US land dot is fixed to the earth, the circle around the
// home station stays still on screen, and dragging turns the earth beneath it (picked in the roll
// lab, 2026-12-15). dotmap-motion.js projects each dot per frame around the current centre, with
// the same azimuthal equidistant projection as dotmap-radius.js (distance on screen = true miles).
//
// Pure, no libraries, no DOM: test/dotmap-globe.test.js runs it in Node. Data: dotmap-radius.js's
// parseRadiusData (land.json, routes.json, stations.txt), unchanged.
//
// Guard: the stop_id is only a lookup key (Object.hasOwn, so "__proto__" finds nothing); an unknown
// one returns null. Nothing here reaches a prompt.

import { milesFor, RADIUS_UNITS } from './dotmap-radius.js'

export const EARTH_MI = 3958.8
export const SP = 5   // dot spacing (map units); 5 since 2026-12-15 (55% dots, no floor), was 7 like the flat map
const RAD = Math.PI / 180, MI_PER_DEG = EARTH_MI * RAD
// how turning feels (roll lab sliders, picked 2026-12-15): sensitivity 50%, smoothing 0.50, 60 fps
// while turning (24 at rest, as before); back home 1.6 s after the last touch
export const GLOBE_FEEL = Object.freeze({ sens: 0.5, smooth: 0.5, fps: 60, homeAfterMs: 1600 })
// how far the centre may wander: North America, so the circle never turns to empty ocean
export const CENTRE_LIMITS = Object.freeze({ lonMin: -175, lonMax: -55, latMin: 10, latMax: 70 })

export const unit = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]
export function milesBetween(a, b) {
  const p = unit(a), q = unit(b)
  return Math.acos(Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]))) * EARTH_MI
}
// the centre [lon, lat] moved eastMi east and northMi north along a great circle, kept in CENTRE_LIMITS
export function turn([lon, lat], eastMi, northMi) {
  const d = Math.hypot(eastMi, northMi) / EARTH_MI
  if (!(d > 0)) return [lon, lat]
  const brg = Math.atan2(eastMi, northMi), la = lat * RAD, lo = lon * RAD
  const la2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(brg))
  const lo2 = lo + Math.atan2(Math.sin(brg) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(la2))
  const L = CENTRE_LIMITS
  return [Math.max(L.lonMin, Math.min(L.lonMax, lo2 / RAD)), Math.max(L.latMin, Math.min(L.latMax, la2 / RAD))]
}
// one frame of the glide home: a share of the way that is the same per second at any frame rate
export function stepToward(from, to, dtMs) {
  const d = milesBetween(from, to)
  if (d < 0.5) return [...to]
  const y = Math.sin((to[0] - from[0]) * RAD) * Math.cos(to[1] * RAD)
  const x = Math.cos(from[1] * RAD) * Math.sin(to[1] * RAD) - Math.sin(from[1] * RAD) * Math.cos(to[1] * RAD) * Math.cos((to[0] - from[0]) * RAD)
  const brg = Math.atan2(y, x), step = Math.min(d, Math.max(0.3, d * (1 - Math.pow(0.04, dtMs / 1000))))
  return turn(from, Math.sin(brg) * step, Math.cos(brg) * step)
}
// what is drawn follows where the finger says: smooth 0 = at once, 0.9 = floaty (share left after 1/60 s)
export function follow(shown, target, smooth, dtMs) {
  const f = smooth <= 0 ? 1 : 1 - Math.pow(smooth, dtMs / (1000 / 60))
  return [shown[0] + (target[0] - shown[0]) * f, shown[1] + (target[1] - shown[1]) * f]
}
// a flick's speed, in miles per ms: what moved over the last 150 ms ([time, eastMi, northMi] samples),
// not one jumpy event. Held still for 120 ms before letting go: no flick.
export function flickVelocity(samples, now, lastMove) {
  if (now - lastMove > 120) return [0, 0]
  const recent = samples.filter((s) => now - s[0] <= 150)
  if (recent.length < 2) return [0, 0]
  const span = Math.max(16, now - recent[0][0]); let e = 0, n = 0
  for (const s of recent.slice(1)) { e += s[1]; n += s[2] }
  return [e / span, n / span]
}
// a flick slows to a stop in about a second (5% of its speed left after 1 s)
export const coast = ([e, n], dtMs) => { const k = Math.pow(0.05, dtMs / 1000); return [e * k, n * k] }

// the generator's texture (same as dotmap-radius.js and scripts/dotmap/generate.mjs)
const hash = (x, y) => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s) }
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

// even-odd crossings of the outline with each latitude row (rings in degrees, [lon, lat, ...])
function rowCrossings(rings, lats) {
  const rows = lats.map(() => []), lat0 = lats[0], dlat = lats[1] - lats[0]
  for (const ring of rings) {
    if (ring.some((v, i) => i % 2 === 0 && v > 0)) continue   // islands past the date line: off any map we draw
    const n = ring.length / 2
    for (let i = 0; i < n; i++) {
      const ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[(2 * i + 2) % ring.length], by = ring[(2 * i + 3) % ring.length]
      if (ay === by) continue
      const lo = Math.ceil((Math.min(ay, by) - lat0) / dlat), hi = Math.floor((Math.max(ay, by) - lat0) / dlat)
      for (let j = Math.max(0, lo); j <= Math.min(lats.length - 1, hi); j++) {
        const y = lats[j]; if (y === Math.max(ay, by)) continue   // half-open, so a vertex on the row counts once
        rows[j].push(ax + (y - ay) / (by - ay) * (bx - ax))
      }
    }
  }
  for (const r of rows) r.sort((a, b) => a - b)
  return rows
}

// Every land dot in the country at one circle size (400 or 600 miles), the same for every station
// with that size, so it is built once and cached. Per dot (stride 7): unit vector x y z, brightness,
// rail line index (-1: none), distance along it and distance from it (both in map units).
const cache = new WeakMap()
export function globeLand(data, miles) {
  let byMiles = cache.get(data); if (!byMiles) cache.set(data, byMiles = new Map())
  if (byMiles.has(miles)) return byMiles.get(miles)
  const mpu = miles / RADIUS_UNITS, spacing = SP * mpu   // miles per map unit; dot spacing in miles
  const dlat = spacing * 0.866 / MI_PER_DEG, lats = []
  for (let y = 17; y <= 72; y += dlat) lats.push(y)
  const rows = rowCrossings(data.land, lats)
  // rail segments and stations, bucketed by 1-degree cell, for "how far is this dot from a line"
  const cells = new Map(), stCells = new Map(), key = (lo, la) => (Math.floor(la) + 90) * 400 + Math.floor(lo) + 200
  const add = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v) }
  Object.values(data.routes).forEach((seq, li) => {
    let along = 0
    for (let i = 0; i < seq.length - 1; i++) {
      const [, la1, lo1] = seq[i], [, la2, lo2] = seq[i + 1]
      const k = Math.cos(((la1 + la2) / 2) * RAD) * MI_PER_DEG, len = Math.hypot((lo2 - lo1) * k, (la2 - la1) * MI_PER_DEG)
      const g = { li, lo1, la1, lo2, la2, s0: along, len }; along += len
      for (let la = Math.floor(Math.min(la1, la2) - 0.35); la <= Math.floor(Math.max(la1, la2) + 0.35); la++)
        for (let lo = Math.floor(Math.min(lo1, lo2) - 0.35); lo <= Math.floor(Math.max(lo1, lo2) + 0.35); lo++) add(cells, key(lo, la), g)
    }
  })
  for (const id in data.stations) { const [lo, la] = data.stations[id]; add(stCells, key(lo, la), [lo, la]) }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const dots = []
  rows.forEach((cr, j) => {
    if (cr.length < 2) return
    const la = lats[j], k = Math.cos(la * RAD) * MI_PER_DEG, dlon = spacing / k
    let c = 0
    for (let lon = Math.floor(cr[0] / dlon) * dlon + (j & 1 ? dlon / 2 : 0); lon <= cr[cr.length - 1]; lon += dlon) {
      while (c < cr.length && cr[c] < lon) c++
      if ((c & 1) === 0) continue
      let best = 1e9, li = -1, s = 0
      for (const g of cells.get(key(lon, la)) || []) {
        const ax = (g.lo1 - lon) * k, ay = (g.la1 - la) * MI_PER_DEG, dx = (g.lo2 - lon) * k - ax, dy = (g.la2 - la) * MI_PER_DEG - ay
        const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1e-9))), d = Math.hypot(ax + t * dx, ay + t * dy)
        if (d < best) { best = d; li = g.li; s = g.s0 + t * g.len }
      }
      let ds = 1e9
      for (const [slo, sla] of stCells.get(key(lon, la)) || []) ds = Math.min(ds, Math.hypot((slo - lon) * k, (sla - la) * MI_PER_DEG))
      const bu = best / mpu, du = ds / mpu
      let o = 0.16 + 0.22 * noise(lon * 52.9 / mpu / 38, la * MI_PER_DEG / mpu / 38) + 0.05 * rnd()
      o += 0.38 * Math.exp(-(bu * bu) / 98)   // brighter along a rail line
      o += 0.4 * Math.exp(-(du * du) / 98)    // and around a station
      if (rnd() < 0.012) o += 0.35            // a few sparkles
      o = Math.min(0.95, o)
      const far = bu > 14, p = unit([lon, la])   // pulses only on dots near a line
      dots.push(p[0], p[1], p[2], o, far ? -1 : li, far ? 0 : s / mpu, Math.min(bu, 99))
    }
  })
  const out = { stride: 7, dots: new Float32Array(dots), miles, scale: EARTH_MI / mpu }   // scale: map units per radian
  byMiles.set(miles, out)
  return out
}

// -> { globe, stride, dots, miles, scale, home, markers } for this station, or null if unknown.
// home: the station [lon, lat] (the circle starts centred on it). markers: up to 90 of the busiest
// stations anywhere, 90+ map units apart and from home, so gold stations roll in with the land.
export function globeMap(data, stopId, { wide = false, miles = milesFor(data, stopId, { wide }) } = {}) {
  if (typeof stopId !== 'string' || !Object.hasOwn(data.stations, stopId)) return null
  const land = globeLand(data, miles), mpu = miles / RADIUS_UNITS, home = data.stations[stopId]
  const ranked = Object.keys(data.stations).filter((id) => id !== stopId)
    .sort((a, b) => (data.routeCount[b] || 0) - (data.routeCount[a] || 0) || (a < b ? -1 : 1))
  const markers = []
  for (const id of ranked) {
    const s = data.stations[id]
    if (milesBetween(s, home) < 90 * mpu) continue
    if (markers.every((q) => milesBetween(q, s) >= 90 * mpu)) markers.push(s)
    if (markers.length === 90) break
  }
  return { globe: true, ...land, home: [...home], markers }
}

// Where the land sits in the map frame (1440x900 units, y down) with the circle centred on
// `centre` (default: home): the box of the dots within `within` of the centre (default 85% of the
// circle, where the rim's fade starts, so faint rim dots don't set the frame). null if none.
export function landBox(map, { centre = map.home, within = RADIUS_UNITS * 0.85 } = {}) {
  const lo = centre[0] * RAD, la = centre[1] * RAD, n = unit(centre)
  const e = [-Math.sin(lo), Math.cos(lo), 0], nn = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)]
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const d = map.dots
  for (let i = 0; i < d.length; i += map.stride) {
    const px = d[i], py = d[i + 1], pz = d[i + 2], cd = px * n[0] + py * n[1] + pz * n[2]
    const tx = px - cd * n[0], ty = py - cd * n[1], tz = pz - cd * n[2], tl = Math.hypot(tx, ty, tz)
    const r = map.scale * Math.atan2(tl, cd)
    if (r > within) continue
    const k = tl > 1e-9 ? r / tl : 0
    const x = 720 + k * (tx * e[0] + ty * e[1] + tz * e[2]), y = 500 - k * (tx * nn[0] + ty * nn[1] + tz * nn[2])
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
  }
  return x0 <= x1 ? { x0, y0, x1, y1 } : null
}
