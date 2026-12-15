// listStations(): every station that a TRAIN serves, with its position, for
// the map (PRD §7 "Map", MapLibre + OpenFreeMap). Plain data, no AI in the path.
//
// Like search.js, it takes the `sql` client as a parameter (dependency
// injection), so api/stations.js and the tests share one implementation.
import { stationName } from './home-station.js'
import { stationRegions } from './regions.js'

// One fixed query, no parameters from the request at all.
//   - only stops that some route_type 2 (train) trip stops at: bus-only Thruway
//     stops are left out, so a pin never opens an empty "no trains" header
//   - no name-length filter: the truncated junk names ("Lbo", "Old", "Saa", "Wmd")
//     are not train stops, so the check above already drops them. The old
//     length(stop_name) > 5 filter also hid 10 real stations (Tampa, Reno, Salem, ...)
//   - stops without coordinates can't be drawn, so they are skipped
export async function listStations(sql) {
  // station_regions (B8) is a left join: a station without a row still gets
  // its pin, just with state null and no regions.
  const rows = await sql`
    select s.stop_id, s.stop_name, s.stop_lat, s.stop_lon, sr.state, sr.region
    from stops s
    left join station_regions sr on sr.stop_id = s.stop_id
    where s.stop_lat is not null and s.stop_lon is not null
      and exists (
        select 1 from stop_times st
        join trips t on t.trip_id = st.trip_id
        join routes r on r.route_id = t.route_id
        where st.stop_id = s.stop_id and r.route_type = 2
      )
    order by s.stop_name, s.stop_id`
  return rows
    .map((r) => ({
      id: r.stop_id,
      // Our display names ("New York Penn Station", not the feed's Moynihan
      // name), the same ones the picker, the ask box and the B3 header use.
      name: stationName(r.stop_id, r.stop_name),
      lat: Number(r.stop_lat),
      lon: Number(r.stop_lon),
      state: r.state ?? null,
      regions: stationRegions(r.region, r.stop_id),
    }))
    // Coordinates may come back as text; anything that isn't a real
    // latitude/longitude would put a pin in the wrong place, so drop it.
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon) &&
      Math.abs(s.lat) <= 90 && Math.abs(s.lon) <= 180 && !(s.lat === 0 && s.lon === 0))
}

// regionOf(sql, stopId) -> { state, regions } for one station (B3 header).
// stopId must already be a matched stops.stop_id (destination.js passes the
// one findDirectTrains resolved), and it goes in as a bound parameter.
// No row -> { state: null, regions: [] }.
export async function regionOf(sql, stopId) {
  const [row] = await sql`select state, region from station_regions where stop_id = ${stopId}`
  return { state: row?.state ?? null, regions: stationRegions(row?.region, stopId) }
}

// regionMap(sql) -> Map stop_id -> { state, regions } for every station with a
// row (the finder, B8). One fixed query, no input.
export async function regionMap(sql) {
  const rows = await sql`select stop_id, state, region from station_regions`
  return new Map(rows.map((r) => [r.stop_id, { state: r.state, regions: stationRegions(r.region, r.stop_id) }]))
}
