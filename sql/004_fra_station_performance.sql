-- fra_station_performance: how often passengers arrive late, per train, station
-- and quarter. Applied to Neon 2026-12-31 with four quarters, FY2025 Q4 to
-- FY2026 Q3 (July 2025 to June 2026), 25,733 rows. Read by delays.js (the trip
-- cards and Route Search), always the newest four quarters in here: adding a
-- quarter moves that window by itself. After adding one, run
-- `node scripts/check-delays.js`: it finds rows that can't be right.
--
-- Source: the FRA (Federal Railroad Administration) quarterly "Station
-- Performance Metric" spreadsheets, downloaded by hand (the FRA site refuses
-- automated downloads). One row here = one row there.
--
-- What it can NOT tell you:
--   * weekdays or single dates: every day in the quarter is combined
--   * a train's average delay: avg_minutes_late counts LATE passengers only
create table if not exists fra_station_performance (
  -- US government fiscal quarters: Q1 = Oct-Dec of the YEAR BEFORE, Q2 = Jan-Mar,
  -- Q3 = Apr-Jun, Q4 = Jul-Sep. FY2026 Q3 = April to June 2026.
  fiscal_year        smallint not null check (fiscal_year between 2020 and 2100),
  fiscal_quarter     smallint not null check (fiscal_quarter between 1 and 4),
  -- First day of the quarter, worked out by Postgres so nobody can mistype it.
  quarter_start      date generated always as (
    (make_date(fiscal_year::int, 1, 1) + make_interval(months => (fiscal_quarter - 2) * 3))::date
  ) stored,

  route              text not null,      -- the file's "Service", e.g. 'Acela'
  train_number       integer not null,   -- matches trips.trip_short_name
  -- Matches stops.stop_id. No foreign key on purpose: the files include 11
  -- stations missing from our stops table, and a foreign key would reject them.
  station_code       text not null check (station_code ~ '^[A-Z]{3}$'),

  passengers         integer not null check (passengers >= 0),  -- got off here
  late_passengers    integer not null check (late_passengers >= 0),
  avg_minutes_late   integer,            -- late passengers only; null ('--' in the file) = nobody was late
  -- How late counts as "late". 15 for everything except Acela up to FY2025 Q4,
  -- which used 10. Don't add up rows that have different values here.
  late_after_minutes smallint not null default 15 check (late_after_minutes in (10, 15)),

  -- One row per train, station and quarter: loading a file twice can't duplicate it.
  primary key (fiscal_year, fiscal_quarter, train_number, station_code),
  check (late_passengers <= passengers),
  check ((late_passengers = 0) = (avg_minutes_late is null))
);
