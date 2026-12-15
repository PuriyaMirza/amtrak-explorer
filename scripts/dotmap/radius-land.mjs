// Writes ../../dotmap-radius/land.json: the US outline (us-atlas 3.0.1 nation-10m, pinned) as plain
// [lon, lat, lon, lat, ...] rings, rounded to 0.02 degrees (~2 km), for dotmap-radius.js.
// One-off, dev only. Run from inside scripts/dotmap/: node radius-land.mjs
import fs from 'fs'
import { feature } from 'topojson-client'
const nation = JSON.parse(fs.readFileSync('node_modules/us-atlas/nation-10m.json', 'utf8'))
const g = feature(nation, nation.objects.nation).features[0].geometry
const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
const q = (v) => Math.round(v * 50) / 50
const rings = []
for (const poly of polys) for (const ring of poly) {
  const out = []
  for (const [lon, lat] of ring) {
    const x = q(lon), y = q(lat)
    if (out.length && out[out.length - 2] === x && out[out.length - 1] === y) continue
    out.push(x, y)
  }
  if (out.length >= 8) rings.push(out)   // drop specks under 4 points
}
fs.writeFileSync('../../dotmap-radius/land.json', JSON.stringify(rings))
console.log(rings.length, 'rings,', fs.statSync('../../dotmap-radius/land.json').size, 'bytes')
