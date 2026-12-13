// Regions (PRD §7.1 B8). Pure data + one lookup, shared by the one-off seed
// script (scripts/build-regions.js) and the tests. The app reads regions from
// the station_regions table, not from here, so SQL can join on them.
//
// Region list signed off by Puriya, 2026-12-13. Every New York State station
// is Upstate NY except New York Penn (NYP), which is Mid-Atlantic.
// "Northeast Corridor" is NOT stored in station_regions: it is NEC_STATIONS
// below, a second label on top of the station's region.

export const REGIONS = [
  'New England', 'Upstate NY', 'Mid-Atlantic', 'South', 'Midwest', 'West', 'Canada',
]

const REGION_STATES = {
  'New England': ['ME', 'NH', 'VT', 'MA', 'RI', 'CT'],
  'Upstate NY': ['NY'],
  'Mid-Atlantic': ['NJ', 'PA', 'DE', 'MD', 'DC'],
  South: ['VA', 'WV', 'NC', 'SC', 'GA', 'FL', 'AL', 'MS', 'LA', 'TN', 'KY', 'AR', 'TX', 'OK'],
  Midwest: ['OH', 'MI', 'IN', 'IL', 'WI', 'MN', 'IA', 'MO', 'KS', 'NE', 'ND', 'SD'],
  West: ['MT', 'ID', 'WY', 'CO', 'NM', 'AZ', 'UT', 'NV', 'CA', 'OR', 'WA'],
  Canada: ['QC', 'ON', 'BC'],
}

export const STATE_REGION = Object.fromEntries(
  Object.entries(REGION_STATES).flatMap(([region, states]) => states.map((s) => [s, region])),
)

// Station-level exceptions to the state rule.
export const STATION_REGION = { NYP: 'Mid-Atlantic' }

// The Northeast Corridor, Washington to Boston main line only (Puriya,
// 2026-12-13): the 29 stations in DC, MD, DE, PA, NJ, NY, CT, RI and MA that
// Acela or Northeast Regional trains serve (checked against the feed
// 2026-12-13), minus the Hartford–Springfield branch (BER, MDN, WFD, HFD, WND,
// WNL, SPG). Not "served by Northeast Regional" alone: that would also take in
// 17 Virginia stations down to Roanoke and Norfolk.
export const NEC_STATIONS = new Set([
  'WAS', 'NCR', 'BWI', 'BAL', 'ABE', 'NRK', 'WIL', 'PHL', 'TRE', 'PJC', 'NBK', 'MET', 'EWR',
  'NWK', 'NYP', 'NRO', 'STM', 'BRP', 'NHV', 'STS', 'OSB', 'NLC', 'MYS', 'WLY', 'KIN', 'PVD',
  'RTE', 'BBY', 'BOS',
])

// The finder's region chips (B8): a short URL key for each label, in chip
// order. Keys are what GET /api/weekend?region= and the page URL carry.
export const REGION_FILTERS = [
  ['nec', 'Northeast Corridor'], ['ne', 'New England'], ['uny', 'Upstate NY'], ['ma', 'Mid-Atlantic'],
  ['south', 'South'], ['mw', 'Midwest'], ['west', 'West'], ['ca', 'Canada'],
]
export const REGION_BY_KEY = Object.fromEntries(REGION_FILTERS)
export const REGION_KEYS = REGION_FILTERS.map(([key]) => key)

// The labels a station carries, its own region first:
// stationRegions('Mid-Atlantic', 'NYP') -> ['Mid-Atlantic', 'Northeast Corridor'].
// No region (a station missing from station_regions) -> [].
export function stationRegions(region, stopId) {
  if (!region) return []
  return NEC_STATIONS.has(stopId) ? [region, 'Northeast Corridor'] : [region]
}

// regionFor('NY', 'ALB') -> 'Upstate NY'; regionFor('NY', 'NYP') -> 'Mid-Atlantic'.
// Unknown state -> null (the seed script refuses to write a null region).
export function regionFor(state, stopId) {
  return STATION_REGION[stopId] ?? STATE_REGION[state] ?? null
}

// Census state names (as in us-atlas) -> postal codes. 50 states + DC.
export const STATE_CODES = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO',
  Connecticut: 'CT', Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA',
  Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA', Kansas: 'KS',
  Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA',
  Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT',
  Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM',
  'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK',
  Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC',
  'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA',
  Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
}

// --- geometry (plain JS, no library) -------------------------------------
// Coordinates are [lon, lat], as in GeoJSON.

// Even-odd ray casting over every ring of a Polygon or MultiPolygon, so holes
// (and islands) are handled without special cases.
export function containsPoint(geometry, [x, y]) {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let inside = false
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]
        const [xj, yj] = ring[j]
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
      }
    }
  }
  return inside
}

// Approximate distance in km from a point to a geometry's edges
// (equirectangular projection around the point: fine at border scale).
export function distanceKm(geometry, [lon, lat]) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180)
  const ky = 110.57
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let best = Infinity
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (let i = 1; i < ring.length; i++) {
        const ax = (ring[i - 1][0] - lon) * kx, ay = (ring[i - 1][1] - lat) * ky
        const bx = (ring[i][0] - lon) * kx, by = (ring[i][1] - lat) * ky
        const dx = bx - ax, dy = by - ay
        const len2 = dx * dx + dy * dy
        const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
        best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
      }
    }
  }
  return best
}
