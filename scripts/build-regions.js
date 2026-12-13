// One-off: assign every train station a state and region, and write the seed
// file sql/002_station_regions.sql (PRD §7.1 B8). Not run by the app.
//
// Usage:
//   node scripts/build-regions.js stations.txt            # writes the seed
//   node scripts/build-regions.js stations.txt --dry-run  # report only
//
// stations.txt: one "STOP_ID LAT LON" per line, the same stations listStations()
// returns (train stations, real names, with coordinates). Make it with:
//   psql "$DATABASE_URL" -At -F ' ' -c "select stop_id, stop_lat, stop_lon from stops s
//     where stop_lat is not null and length(stop_name) > 5 and exists (select 1 from
//     stop_times st join trips t using (trip_id) join routes r using (route_id)
//     where st.stop_id = s.stop_id and r.route_type = 2) order by 1" > stations.txt
//
// How a state is chosen:
//   1. inside a state's boundary (US Census, via the us-atlas npm package, 1:10m)
//   2. else, within NEAR_KM of one (a waterfront station just off a coarse
//      coastline): the nearest state, marked "near" in the report for review
//   0. first, the hand list HAND below (Canada, and border fixes)
//   3. else, unplaced: the script lists it and writes nothing.
// Station text is never read: only ids and coordinates, so nothing from the
// boundary file or the feed can end up anywhere but a validated column.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { STATE_CODES, containsPoint, distanceKm, regionFor } from '../regions.js'

const require = createRequire(import.meta.url)
const { feature } = require('topojson-client')
const atlas = require('us-atlas/states-10m.json')

const NEAR_KM = 10
// Hand-checked states (2026-12-13). This list wins over the boundary test.
//  - Canadian stations, by province (no Canadian boundaries in us-atlas).
//    NFS (Niagara Falls, Ontario) is 0.3 km from the coarse New York outline.
//  - Two US stations the 1:10m outline puts on the wrong side of a border
//    river or line; found by the "near another state" report below.
export const HAND = {
  MTR: 'QC', SLQ: 'QC', // Montreal Central, St-Lambert
  TWO: 'ON', OKL: 'ON', AST: 'ON', GMS: 'ON', SCA: 'ON', NFS: 'ON', // Maple Leaf
  VAC: 'BC', // Vancouver
  BLF: 'VT', // Bellows Falls: the station is on the Vermont bank
  TXA: 'AR', // Texarkana: on the state line; Amtrak lists it as Arkansas
}
// Report stations within this many km of another state, for a human check.
const BORDER_KM = 3

const STOP_ID = /^[A-Za-z0-9]{1,10}$/

function states() {
  return feature(atlas, atlas.objects.states).features.map((f) => {
    const code = STATE_CODES[f.properties.name]
    return code ? { code, geometry: f.geometry } : null
  }).filter(Boolean)
}

export function assign(stations, shapes = states()) {
  const rows = [], near = [], border = [], unplaced = []
  for (const s of stations) {
    if (HAND[s.id]) {
      rows.push({ id: s.id, state: HAND[s.id], region: regionFor(HAND[s.id], s.id), how: 'hand' })
      continue
    }
    const point = [s.lon, s.lat]
    let hit = shapes.find((st) => containsPoint(st.geometry, point))
    let how = 'inside'
    if (!hit) {
      const nearest = shapes
        .map((st) => ({ st, km: distanceKm(st.geometry, point) }))
        .sort((a, b) => a.km - b.km)[0]
      if (nearest.km <= NEAR_KM) {
        hit = nearest.st
        how = 'near'
        near.push({ id: s.id, state: hit.code, km: Math.round(nearest.km * 10) / 10 })
      } else {
        unplaced.push({ id: s.id, lat: s.lat, lon: s.lon, nearest: nearest.st.code, km: Math.round(nearest.km) })
        continue
      }
    }
    if (how === 'inside') {
      const other = shapes
        .filter((st) => st !== hit)
        .map((st) => ({ code: st.code, km: distanceKm(st.geometry, point) }))
        .sort((a, b) => a.km - b.km)[0]
      if (other && other.km < BORDER_KM) border.push(`${s.id} ${hit.code} (${other.code} ${other.km.toFixed(1)} km)`)
    }
    const region = regionFor(hit.code, s.id)
    if (!region) unplaced.push({ id: s.id, state: hit.code, reason: 'no region for state' })
    else rows.push({ id: s.id, state: hit.code, region, how })
  }
  return { rows, near, border, unplaced }
}

export function parseStations(text) {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [id, lat, lon] = line.split(/\s+/)
    if (!STOP_ID.test(id) || !Number.isFinite(+lat) || !Number.isFinite(+lon)) {
      throw new Error(`bad line: ${line}`)
    }
    return { id, lat: +lat, lon: +lon }
  })
}

export function seedSql(rows) {
  const values = rows
    .slice()
    .sort((a, b) => a.id.localeCompare(b.id))
    // Every value is an id-shaped string or one of our fixed codes/names, so
    // quoting by hand is safe here; still, refuse anything with a quote in it.
    .map((r) => {
      for (const v of [r.id, r.state, r.region]) if (/'/.test(v)) throw new Error(`quote in ${v}`)
      return `  ('${r.id}', '${r.state}', '${r.region}')`
    })
    .join(',\n')
  return `-- station_regions: state + region for every train station (PRD §7.1 B8).
-- GENERATED by scripts/build-regions.js (${new Date().toISOString().slice(0, 10)}); edit the script, not this file.
-- "Northeast Corridor" is not stored: it is derived at query time from the routes.
create table if not exists station_regions (
  stop_id text primary key references stops (stop_id),
  state   text not null,
  region  text not null
);

insert into station_regions (stop_id, state, region) values
${values}
on conflict (stop_id) do update set state = excluded.state, region = excluded.region;
`
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, flag] = process.argv.slice(2)
  if (!file) {
    console.error('usage: node scripts/build-regions.js stations.txt [--dry-run]')
    process.exit(2)
  }
  const { rows, near, border, unplaced } = assign(parseStations(readFileSync(file, 'utf8')))
  const byRegion = {}
  for (const r of rows) byRegion[r.region] = (byRegion[r.region] ?? 0) + 1
  console.log(`placed ${rows.length}`, byRegion)
  if (near.length) console.log('just outside every outline, nearest state used (check):', near)
  if (border.length) console.log(`within ${BORDER_KM} km of another state (check):`, border.join(', '))
  if (unplaced.length) {
    console.error('UNPLACED, nothing written:', unplaced)
    process.exit(1)
  }
  if (flag !== '--dry-run') {
    writeFileSync(new URL('../sql/002_station_regions.sql', import.meta.url), seedSql(rows))
    console.log('wrote sql/002_station_regions.sql')
  }
}
