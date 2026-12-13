// Writes ../../dots-bg.svg: the dim dots that fill the screen around the map.
// Same hex grid as generate.mjs (W, H, SP and the loop are copied from it), minus
// every point dots-full.svg already has, so the two layers never stack on one dot.
// dots-full.svg itself is never touched. Run from inside scripts/dotmap/:
//   node background.mjs
// No dependencies. Each dot is a zero-length path segment with a round cap
// (about 14 bytes a dot, instead of ~50 for a <circle>).
import fs from 'fs'

const W = 1440, H = 900, SP = 7          // must match generate.mjs
const OPACITY = 0.07                     // dim: the map's faintest dots are 0.16
const R = 1.25                           // the map's normal dot radius

const map = fs.readFileSync('../../dots-full.svg', 'utf8')
const taken = new Set([...map.matchAll(/cx="([\d.]+)" cy="([\d.]+)"/g)].map((m) => m[1] + ',' + m[2]))

let d = '', n = 0
for (let row = 0, y = 0; y < H; row++, y += SP * 0.866) {
  for (let x = (row % 2 ? SP / 2 : 0); x < W; x += SP) {
    const cx = x.toFixed(1), cy = y.toFixed(1)
    if (taken.has(cx + ',' + cy)) continue
    d += `M${+cx} ${+cy}h0`; n++
  }
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">` +
  `<path d="${d}" fill="none" stroke="#f6f3ee" stroke-opacity="${OPACITY}" stroke-width="${R * 2}" stroke-linecap="round"/></svg>`
fs.writeFileSync('../../dots-bg.svg', svg)
console.log(n, 'background dots,', taken.size, 'map dots skipped,', fs.statSync('../../dots-bg.svg').size, 'bytes')
