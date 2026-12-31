# PRD: amtrak-explorer, next phase

**Status:** approved by Puriya, 2026-10-23. PRs 1-4 shipped 2026-10-23/24 (UTC merge dates; #3-#6); PR 5 (docs, #7) opened 2026-10-24. Next phase: §7. · **Owner:** Puriya · **Built by:** Claude (orchestrator) + developer/QA agents

## 1. Problem

The ask box mostly refuses. `search_trains` only knows names and which routes serve which
stations, so "first train to Boston on a Thursday?" or "fastest train Chicago → LA?" get a
polite "I can't". The data to answer them is already in Neon (`stop_times` × `trips` × `calendar`).

The eval harness that should prove the fix (Phase C) has 9 of 40 planned cases, can't run
against the SSO-protected site, and doesn't record runs, so there is no baseline to compare
against.

## 2. Goals

1. **Measure first.** Get a 40-case eval set and a recorded **baseline** pass rate before
   changing the AI layer. This is the interview claim "I can tell if it's getting worse".
2. **Then answer real questions.** Times and durations, weekday-specific schedules, and
   weekend trip pairing, via narrow fixed-SQL tools. Show the before/after pass rate.
3. **Instrument the ask box** so Phase E (usage analysis) has data.

### Non-goals (this phase)
- Connections (multi-train trips). Too error-prone; stays parked.
- Browse UI growth (filters, map, weekend finder). The browse screen stays as is this phase; all three are committed for the next phase (§7).
- Text-to-SQL. The model never writes SQL.
- Public access. The site stays behind Vercel SSO; revisit at write-up time.
- Weather tool, fares, live delays, LLM-as-judge scoring.

## 3. Decisions

| # | Decision | Source |
|---|---|---|
| D1 | Order: evals → logging → schedule tools → weekend tool | Puriya |
| D2 | New question types: times/durations, weekday-specific, weekend pairing | Puriya |
| D3 | Few narrow fixed-SQL tools; model never writes SQL | Puriya (security) |
| D4 | Browse UI left as is this phase; filters + map + weekend finder next phase | Puriya |
| D5 | Anthropic spend < $5/month; hard limit set in Anthropic console; evals run on demand only, never in CI | Puriya (cost) |
| D6 | Access: keep Vercel SSO; decide public access at write-up time | Puriya (security) |
| D7 | One pinned model (`claude-sonnet-5-5`) for app and evals | Puriya (cost) |
| D8 | Supabase project: Puriya exports SQL snippets, then it's deleted (confirm before deleting) | Puriya |
| D9 | Eval scoring: deterministic checks only (strings + tool-call structure), no LLM judge, so it's free and repeatable | Claude |
| D10 | Ask logging records question, answer, tool calls, latency, tokens, model, prompt version | Claude |
| D11 | Usage data = Puriya's own use; write-up frames the schema and questions, not conclusions | Claude |
| D12 | Write-ups are Puriya's. The build provides the raw material (`eval/RESULTS.md` run log, failure taxonomy) | Claude |
| D13 | Tests use Node's built-in `node:test`, so no new dependency | Claude |
| D14 | Cheap guardrail even under SSO: question length cap (500 chars) | Claude |

## 4. Requirements by PR

Each PR is small, keeps `search.js`'s dependency-injection pattern (query modules take `sql`
as a parameter; endpoints have no query logic of their own), and ships tests.

### PR 1: Eval harness you can actually run
**Shipped: #3, 2026-10-23.** Baseline run (prompt v1) recorded in `eval/RESULTS.md`: 27/40, schedule 0/13.

- `eval/run.js` gains a **local mode** (default when `DATABASE_URL` + `ANTHROPIC_API_KEY`
  are set, e.g. after `vercel env pull`). It calls `askQuestion` (ask-core.js) in-process, with
  no HTTP and no SSO. Remote mode (`ASK_URL`) stays.
- Extract the ask logic into `ask-core.js` (`askQuestion({ anthropic, sql, question })`) so the
  endpoint, the eval runner and the tests share one implementation.
- `PROMPT_VERSION` constant; `MODEL` stays pinned.
- Each run appends a row to `eval/RESULTS.md`: date, model, prompt version, pass rate
  overall and per category, failed case ids.
- Grow `eval/cases.js` to **40 cases**: easy / ambiguous / adversarial, plus a new
  `schedule` category (times, weekday, weekend) that is expected to fail or decline at
  baseline. Expectations are verified against Neon data, with the SQL noted in a comment.
- Failure taxonomy: each failed check maps to a named failure type (e.g. `hallucinated-entity`,
  `missed-refusal`, `wrong-refusal`, `no-grounding`, `wrong-time`), and the runner prints counts.
- Unit tests (`npm test` → `node --test`): scorer, taxonomy, runner with mocked Anthropic.
- 500-char question cap in `/api/ask` (400 response).

### PR 2: Ask-box logging and cleanup
**Shipped: #4, 2026-10-23.**

- Every `/api/ask` call inserts one `events` row with `event_type = 'ask'`: `query_text` =
  question, and `metadata` = answer, tool calls (name, input, row count), rounds, latency_ms,
  input/output tokens, model, prompt_version, error if any. The insert happens server-side;
  a logging failure never fails the answer.
- Shared server-side insert helper, so `api/log.js` and `ask` use one column whitelist.
- Replace stale `sql/001_events_table.sql` with the live 15-column schema (from Neon), and
  document the inert RLS policies (no DB change).

### PR 3: Schedule tool (times, durations, weekdays)
**Shipped: #5, 2026-10-23** (prompt v2). Declared deviations from the spec below:
- A `weekday` with no `date` means the *next* such date (today counts), not "any day with that weekday flag", so one real timetable is used instead of mixing calendar windows. Days are physical days: a trip's service day is the requested date minus whole days of boarding offset.
- Added a `route` filter and a `summary` (earliest, latest, fastest over *all* trains), so a capped list (12 default, 20 max) still answers "first/last/fastest" correctly.

- New query module `schedule.js`: `findDirectTrains(sql, { from, to, date?, weekday?, departAfter?, departBefore? })`.
  - Matches station by id or name and returns direct trips only: same `trip_id`, `from`
    stop before `to` stop, pickup allowed at `from` and drop-off allowed at `to`.
  - Filters on calendar: `weekday` flag, and `date` between `start_date`/`end_date`.
  - Handles times past `24:00:00`: compute seconds, report a `+1 day` arrival, and compute
    duration correctly.
  - Returns train number, route, depart, arrive, duration, overnight flag, and the active
    calendar window. Results come back sorted by departure.
  - If the date falls outside the feed's calendar range, it says so explicitly.
- New tool `find_trains` in the ask loop, alongside `search_trains`. The system prompt is
  updated: the model may state times only if a tool returned them, and must warn that
  holidays aren't modelled (the feed has no `calendar_dates`).
- `PROMPT_VERSION` bump. `duration-constraint` and the schedule cases flip to expecting answers.
- Tests: SQL logic against fixture rows, including an overnight trip; tool wiring with mocked Anthropic.

### PR 4: Weekend trip tool
**Shipped: #6, 2026-10-24 (UTC merge)** (prompt v3). Declared deviations from the spec below:
- **Pair-cap rule:** each outbound train is paired only with its *latest* working return, then at most `limit` pairs are kept (default 10, max 20), rather than every outbound x return combination.
- **DST:** `hoursAtDestination` is real elapsed time (clock changes between the two days are accounted for, with a note), not wall-clock difference. `findDirectTrains` durations are still wall-clock and can be 1h off through the DST hour (CLAUDE.md, Known limitations).

- `planWeekend(sql, { from, to, outDay, returnDay, ... })`: pairs outbound and return direct
  trains and reports hours at destination (overnight outbound reduces it). Defaults to Fri → Sun.
- Exposed as tool `plan_weekend`; weekend eval cases.

### PR 5: Docs
**Shipped: #7** (this PR; docs only, no code changes).

- Update `CLAUDE.md` (files, tools, roadmap ticks, how to run evals locally) and the README.

## 5. Acceptance criteria (phase)
- `npm test` passes, with no network needed.
- `npm run eval` runs locally with `vercel env pull` credentials, and records a row in `eval/RESULTS.md`.
- A baseline row exists **before** PR 3 merges, and a post-PR-4 row shows the schedule category improving.
- "First train to Boston on Thursday" is answered with real times that match a direct SQL check.
- Ask questions appear in `events`.
- No secret in the repo or the browser. The site stays behind SSO.

## 6. Risks
- **Evals can't run in Claude's sandbox** (no API key; SSO). Puriya runs `npm run eval`
  locally at two checkpoints (baseline after PR 1; after PR 4). About $0.50–1 per run (a guess).
- **No holiday data:** answers must say so.
- **String checks are brittle on prose:** prefer `toolCalls` structure checks where possible.

## 7. Next phase (committed, not yet specced)

Browse screen growth. All three were requested; the order and details get decided when this phase ships.
- **Filters:** time of day, route.
- **Map:** station pins from `stops.stop_lat`/`stop_lon`. **Decided 2026-10-28 (Puriya): MapLibre GL JS + OpenFreeMap tiles.**
  Free, with no API key or registration and no stated limit on views ([openfreemap.org](https://openfreemap.org), checked 2026-10-28),
  so there's no secret in the browser. Loaded from a CDN `<script>` tag pinned to an exact version (no build step). Keep the
  attribution MapLibre adds automatically. Rejected: Leaflet + CARTO Positron, because CARTO raster tiles have
  required an API key since 2026-09-25 ([CARTO FAQ](https://docs.carto.com/faqs/carto-basemaps)). Station names in pin popups
  go through `escapeHtml`. Risk: OpenFreeMap is donation-funded with no SLA; if it goes away, swap the style URL (tiles are separate from MapLibre).
  **Built 2026-10-28** (PR "Map"): card 03 under Ask. `map.js` + `stations.js` + `GET /api/stations`.
  MapLibre **6.13.0** (v6 is ES-module only: `dist/maplibre-gl.mjs`, imported from jsDelivr; pinned
  to a release three weeks old rather than the newest), Positron style. Train stations only
  (route_type 2), clustered below zoom 8, home station as a lavender pin that follows the picker,
  pin tap → a popup **with a preview** (trains today, fastest, first – last, up to 3 routes; same
  `/api/destination` numbers as B3), no scrolling. Cluster tap → a popup listing its stations A–Z
  (up to 50, "+N more"), each a dropdown that loads its preview when opened, plus Zoom in.
  Previews are cached per home station for the visit; a failed one retries. Popups open on a fixed
  side (previews above, lists below) and the map slides so they fit; the phone map is 420px.
  Opening a preview logs `click` with `result_group = 'map'`. Pins keep a 5 px dot but get an
  invisible 22 px tap circle (44 px target, Apple's minimum); where circles overlap, the pin
  nearest the finger opens (`nearestFeature`). (Changed 2026-10-28 at Puriya's
  request: the first version opened the B3 header in Search, which meant scrolling up.)
  Lazy-loaded on scroll; a CDN or style failure only replaces this card with a message.
- **Weekend finder:** pick a weekend and see destinations with Fri-out/Sun-back train pairs. Reuses PR 4's `planWeekend`.

Design implication for this phase: keep `schedule.js` and `planWeekend` free of AI-specific shapes, so the browse UI can call them through a plain `/api/` endpoint later.

### 7.1 Browse components from the Stamp blues sheet

Source: Figma file `z1KG6ozWc2BW0Eg6SqX5QK`, frame `213:555` ("Proposed components · Stamp
blues"). The sheet was drawn for the old `amtrak-trip-planner` M3–M5 plan (static JSON, fare log),
so parts of it can't be backed by this repo's data. Each component is built against what the data
actually has, not against the mockup.

**History.** v1 (2026-10-28) kept three cards (03, 05, 07) and dropped the rest. **v2 (2026-12-12,
Puriya):** build the closest honest version of every card, with these decisions:

| Decision (2026-12-12) | Answer |
|---|---|
| Fares (sheet 04, 06; fare chips and pills) | **No.** Not built. Amtrak.com stays the place for prices |
| Regions (sheet 02, 07) | **Yes.** Hand-curated station → region table, plus a **West** region the sheet lacks |
| Holiday marker (sheet 01) | **Yes.** A computed list of US federal holidays, marked "schedule may differ" |
| Data freshness (sheet 08) | **Load date only.** No automatic refresh pipeline |
| "Sleeper available" pill (sheet 05) | **No** |

#### Data checked 2026-12-12 (live Neon)

- `stop_times` has **no `shape_dist_traveled`** and there is no `shapes` table, so there is no real
  route distance (closes v1 open question 1).
- Summing straight segments between consecutive stops gives NYP → PHL **85.6 mi** (the most-stops
  trip, 7 hops) against Amtrak's published 91 mi, and NYP → WAS 209 mi against 225: about **6–7% low**.
- No `calendar_dates` (no holidays), no fares, no regions or states on `stops`, no record of the
  load date. The calendar has 392 service ids covering 2026-09-06 to 2027-09-06.
- 49 train routes (`route_type = 2`), Acela among them. Four time zones on `stops`.

#### What gets built, card by card

| Sheet | Card | Built | Dropped, and why |
|---|---|---|---|
| 01 | Travel window & trip length | Two-week date strip from today, leave date, trip-length chips (Day trip, 1 night, 2 nights, 3+ nights) that set the back date, day-type dot, holiday ring ("N timetables" dropped, see B5) | Searching several leave dates at once (scope; later) |
| 02 | Smart filters | Skip Acela, No overnight, regions (8 chips), depart after / back before, min hours at destination, max one-way time, "N of M destinations match", Reset | Max fare (no fares) |
| 03 | Trip option card (B1) | Destination and route pill, OUT and BACK legs, hours at destination + bar, "Check fares on Amtrak.com →" | `$$` tier, "Seen $38–62" pill (no fares) |
| 04 | Fare provenance | — | Whole card (no fares) |
| 05 | Overnight leg timeline (B2) | Stops with times, `+N day` pill, Eastern-time note, duration pill, hours-lost note | "Sleeper available" (decision) |
| 06 | Quick fare log | — | Whole card (no fares) |
| 07 | Destination header (B3, built) | Adds the region eyebrow ("MID-ATLANTIC · PA"), Show on map, est. distance tile | — |
| 08 | Freshness & empty state | "Schedule data loaded <date> · covers <start>–<end>", feed-ending warning, "0 trips · try one change" | Weekly-refresh line and "Stale" pill (no pipeline) |
| 09 | Chip, Pill | CSS components used by everything above | — |

The browse cards 01, 02, 03 and 08 together make the **Weekend finder** (§7): a new page card
"04 Weekend finder" under the Map.

#### Rules for all of them
- **No AI in the path.** Plain `/api/` endpoints, thin like `api/search.js`. New query logic goes in
  `schedule.js` (or a module built on it), never inside an endpoint. Prompt stays v6; no eval run.
- **Every request value is validated before use** (prompt-injection and SQL hygiene, even with no
  model in the path): dates `YYYY-MM-DD` inside the feed window, times `HH:MM`, numbers clamped to
  the slider ranges, region ids from the fixed list, home station through `resolveHomeStation`.
  Unknown fields are ignored (copied field by field, never spread), as in `runTool`.
- **Times are Eastern.** Show "ET". A stop whose `stop_timezone` is not `America/New_York` gets a
  visible "times shown in Eastern" note.
- **Holiday caveat** on every card that shows a schedule (same wording as `schedule.js`).
- **Escape everything** from the database (`escapeHtml` before `innerHTML` / `data-*`, or `textContent`).
- **Theme tokens only** (Stamp blues + the sky theme from PR #26). No new colours.
- **Render tests lift the render function out of `index.html`**, as `test/render-answer.test.js` does.
  Fixture tests only, no network.
- **Logging:** a finder search logs a new browser event type `finder` (`metadata` = the validated
  filters and result count; `api/log.js` whitelist gets `finder`). Opening a trip card or timeline
  logs `click` with `result_group = 'finder'`.

#### B0: Chip and Pill (sheet 09)
- `.chip` (Default / Selected, a real `<button aria-pressed>`, 44 px min tap height) and `.pill`
  (Soft / Highlight / Accent / Dark) in `styles.css`. Existing route pills in B3 and the map popup move onto `.pill`.
- Acceptance: keyboard toggles a chip; selected state is visible without colour alone (border/weight).

#### B4: Weekend finder engine
The one real piece of new back-end work. Today `planWeekend` answers one destination; the finder
needs every destination from the home station at once. Calling `planWeekend` once per destination
would be 100+ queries from NYP.
- `findDirectTrainsFrom(sql, { from, date, today })` in `schedule.js`: one fixed query, every direct
  train from `from` on the physical `date` to **any** station (same service-day rule, pickup/drop-off
  rules and `arriveDayOffset` as `findDirectTrains`). And the reverse, `findDirectTrainsTo` (any → `from`).
- `weekend.js`: lift the existing pairing into a pure `pairLegs(outbound, inbound, opts)` so
  `planWeekend` and the finder share it. New `planWeekendAll(sql, { from, outDate, returnDate, filters })`
  → `{ destinations: [{ station, region[], best pair, pairCount }], total, matched, notes }`.
- Filters applied in JS on plain data: `skipAcela` (route name), `noOvernight` (`arriveDayOffset > 0`
  on either leg), `regions` (any match), `departAfter`, `backBefore` (return arrival, day offset
  included), `minHoursAtDestination`, `maxOneWayMinutes`.
- `GET /api/weekend?out=&back=&…filters` → `planWeekendAll`. Edge-cached briefly (results only change with the feed).
- Acceptance: for 3 destinations from NYP, `planWeekendAll` returns the same best pair and hours as
  `planWeekend` (test with fixture rows; one live spot check on the preview noted in the PR). Query
  time on the preview logged in the PR (target: under 1 s from NYP, a guess).

#### B5: Travel window (sheet 01)
- Strip of 14 days from today (New York date), two rows. Tap = leave date. Trip-length chips set the
  back date: Day trip = same day, 1 night = +1, 2 nights = +2, 3+ nights = +3 (and a stepper for more).
  "Leave from / Back by" boxes show the resolved dates.
- Dot per day by **day type**: weekday, Saturday, Sunday. A **ring** marks a US federal holiday
  (`holidays.js`: pure `usFederalHolidays(year)`, observed-date rules, unit-tested; the feed window
  holds 13 of them, Labor Day at both ends). Tooltip/legend: "Holiday: schedule may differ; holiday timetables aren't in our data."
- **Dropped (2026-12-12, option A): "N timetables in this window"** and `/api/calendar`. Checked
  on the live DB: every one of the next 14 days has its own set of active `service_id`s, and the
  same weekday differs week to week from Nov 8 to Jan 8 (it repeats Jan 9 to Mar 11, then changes
  again). So the count would always read about 14 and mean nothing. Side finding, unverified: the
  feed may encode holiday-season service through short calendar windows; the holiday caveat stays.
- No new endpoint: the strip is computed in the browser (`finder.js`, `holidays.js`); one
  `GET /api/weekend?out=&back=&from=` per settled change (250 ms debounce), result shown as one line
  ("51 destinations have a direct round trip from …") until B1 adds the cards. The 14-day strip
  always sits inside the feed window; an `outsideFeed` reply is still shown as its note.
- A holiday inside the chosen trip adds a line: "<holiday> is in this trip. Holiday schedules
  aren't in our data; confirm on amtrak.com."
- Logging: `finder` event (browser whitelist in `api/log.js`): `target_id` = from stop_id,
  `result_group` 'finder', metadata `{out, back, nights, matched, total}`.

#### B6: Smart filters + empty state (sheets 02, 08b)
- Controls from the B4 filter list. Sliders: depart after / back before 0–24 h (two thumbs, 15-min
  steps), min hours 0–24, max one-way 1–10 h. Region chips (B8). "N of M destinations match" + Reset.
- Filters change → one `/api/weekend` request (debounced ~300 ms). Filter state lives in the URL
  query string, so a view can be shared and reloaded.
- **Empty state:** when 0 destinations match, re-run with each single filter loosened (one at a time,
  in JS on the result already fetched with filters off), and show the 3 changes that unlock the most
  destinations as chips ("Max travel 5h +12"). Tapping one applies it. No extra request.
- Acceptance: empty-state suggestions are correct on a fixture (test); every slider is keyboard-operable.
- **Built 2026-12-13** (`filters.js`, `suggestLoosenings` in `weekend.js`). Changes from the above:
  - Suggestions are computed **on the server**, in the same response (`suggestions: [{key, value,
    unlock}]`, value in API units), not in the browser: the browser only has each destination's best
    pair, so it can't tell what a looser filter would unlock. Still no extra request.
  - Per active filter, the **smallest** loosening that unlocks something wins (2 h earlier/later/longer,
    half the min stay, then off); top 3 by destinations unlocked.
  - Sliders are native `<input type="range">` (two stacked on one rail for the window), 15-min steps;
    left end = "any" for depart, right end = "any" for back and max one-way (1–10 h, then Any).
  - URL keys = API keys (`skipAcela=1&departAfter=07:00…`), read with strict shapes (off-grid or
    crossed times dropped); defaults leave the URL clean. Region chips wait for B8.
  - `finder` events carry `metadata.filters`.

#### B1: Trip option card (sheet 03)
- One card per finder destination (best pair): destination name, region/route pill, an **OUT** and a
  **BACK** row (date, `depart → arrive` ET, train number and route, duration, `+1 day` pill when
  `arriveDayOffset > 0`), then "Time in <city>" with `hoursAtDestination` and a bar (0 → longest stay
  in the result set). "More times (N)" expands the other pairs.
- `hoursAtDestination` comes from `pairTrains` as is, **never recomputed in the browser**. Built
  2026-12-12: the finder sends `minutesAtDestination` too (exact; the card shows "53h 9m"), and the
  browser only formats it.
- Built: the stop_id sits beside the name ("New Haven" is NHV and STS; "Newark Amtrak" is Delaware)
  until B8 adds the state. The pill is the outbound route until B8 adds the region. **5 cards**, then
  "Show more (N left)" (Puriya, 2026-12-12).
- **The first 5 mix distances** (Puriya, 2026-12-12; `featuredOrder` in `trip-cards.js`): 2 places
  1–2 h away, 2 at 2–3 h, 1 at 3–5 h, by the fastest direct train. Within a band, most round-trip
  options (`pairCount`) wins; ties go to the faster place. A short band is topped up from the rest;
  cards 6+ keep the server's fastest-first order. Known weak spot: from NYP the 3–5 h pick is
  Route 128 (tied with Back Bay and South Station at 18 options). B8 regions could fix it.
- Each card has a "Fastest train: 2h 56m" pill (`fastestMinutes`, the band measure), because the trip
  shown is the one with the most time there and is often a slower train (WAS: card 3h 41m).
- **Only places more than an hour away** (Puriya, 2026-12-12): `planWeekendAll` drops a destination
  whose fastest direct outbound train takes 60 min or less (`MIN_AWAY_MINUTES`), before counting, so
  "N destinations" matches the cards. Fixed rule, not a filter chip. The AI's `plan_weekend` is unaffected.
- "More times (N)": `GET /api/weekend?...&to=<stop_id>` (shape-checked, compared only with our own
  ids) returns that one destination with every pair, fetched only when the card is expanded. Not
  sent for all destinations up front (~500 KB est. for 191 from NYP).
- Logging: `click` with `result_group` 'finder', `result_position` = card rank, `target_type`
  'trip_more_times' or 'amtrak_link'.
- Known, for B6: "best" = most hours at the destination, so it can pick a 12:11 AM outbound (NYP →
  Newark on Christmas weekend). B6's "depart after" filter is the fix; the rule itself stays.
- Button: "Check fares on Amtrak.com →" to `https://www.amtrak.com/` (no deep-link format is documented).
  Dropped from sheet 03: the `$$` fare estimate and the "Seen $38–$62" pill (no fares).
- `notes` (resolved dates, DST) as small text under the list.
- Acceptance: as v1 (same trains and hours as `planWeekend`; overnight `+1 day`; `<img onerror>` stop name renders as text).

#### B2: Overnight leg timeline (sheet 05)
**Built 2026-12-13** (as v1, minus the sleeper pill). What shipped, and where it differs from the plan:
- `tripStops(sql, { tripId, from, to })` in `schedule.js` → `{ ok, train, route, stops, durationMinutes, duration,
  otherTimezones }`, stops `[{ stopId, name, time, dayOffset, timezone, waitMinutes? }]`. No `serviceDate`
  argument: offsets are counted from the physical boarding day (board seconds floored to whole days), which
  is all the timeline needs. Each stop shows its departure, the last its arrival. `waitMinutes` on a middle
  stop the train sits at for 15+ min (real train 66 waits ~3 h at Philadelphia; 10 min flagged too many).
- The trip id goes only on the **finder's** legs (`findDirectTrainsAll` → `pairOf` in `weekend.js`).
  `findDirectTrains` / `planWeekend` (the ask tools) are unchanged, so nothing new reaches the model or the
  eval scorer (tested). A train number has several trip ids (one per calendar window), so the id is needed.
- `GET /api/trip?trip=&from=&to=`: trip digits only (trips.trip_id is a bigint), stop ids shape-checked,
  404 when the train doesn't run from → to, edge-cached a day. No AI in the path.
- Opens from a "Stops" button under each OUT/BACK row of a B1 card (loaded on first open, `onOpen('stops')`).
  Full rows for the two ends, smaller rows between; more than 8 middle stops fold behind "Show N stops".
  `+N day` pill on the first stop past each midnight **and always on the last stop** (so it survives the
  fold). Summary line "Train 49 · 18 stops · 19h 32m" (the duration pill); "All times Eastern (ET),
  including Chicago Union Station." for stops in other zones.
- Next-day arrival in a B1 card: already shipped in B1.
- Acceptance (test/trip.test.js): train 66 WAS → BOS (PHL 3:25 AM +1 day, 3 h stop) and NYP → BOS (5:44 AM,
  no +1: physical day); Lake Shore 49 NYP → CHI (order, +1 day, Chicago named in the Eastern note).

#### B8: Regions (sheets 02, 07)
- Table `station_regions(stop_id text primary key references stops, state text not null, region text not null)`,
  seeded by `sql/002_station_regions.sql`. A one-off script (`scripts/build-regions.js`, not run by
  the app) assigns each train station a state from its coordinates using a public-domain state
  boundary file, writes the seed, and lists anything it couldn't place for hand review. Puriya
  reviews the seed diff before it is applied. A table rather than a JS file, so regions can be joined
  in SQL (the learning goal).
- Regions (**signed off by Puriya 2026-12-13**, with one change: Yonkers, New Rochelle and
  Croton-Harmon are Upstate NY; only NYP is Mid-Atlantic):

  | Region | States |
  |---|---|
  | Northeast Corridor | **Not stored; a second label.** Washington–Boston main line only (Puriya, 2026-12-13): the 29 stations `NEC_STATIONS` in `regions.js`. "Served by Acela/Northeast Regional" alone would add 17 Virginia stations (Roanoke, Norfolk) and the Hartford–Springfield branch (7) |
  | New England | ME, NH, VT, MA, RI, CT |
  | Upstate NY | NY, except NYP |
  | Mid-Atlantic | NJ, PA, DE, MD, DC + NYP |
  | South | VA, WV, NC, SC, GA, FL, AL, MS, LA, TN, KY, AR, TX, OK |
  | Midwest | OH, MI, IN, IL, WI, MN, IA, MO, KS, NE, ND, SD |
  | West (new) | MT, ID, WY, CO, NM, AZ, UT, NV, CA, OR, WA |
  | Canada | stations outside the US |

- **Seed built 2026-12-13** (`regions.js` = the map + point-in-polygon, `scripts/build-regions.js`):
  boundaries from the `us-atlas` npm package (US Census, 1:10m; census.gov isn't reachable from the
  build sandbox). 525 stations: Mid-Atlantic 48, Upstate NY 25, New England 56, South 141,
  Midwest 120, West 126, Canada 9. A hand list (`HAND`) wins over the outline: the 9 Canadian
  stations by province (QC/ON/BC; NFS Niagara Falls ON sits 0.3 km from the New York outline), plus
  BLF Bellows Falls → VT and TXA Texarkana → AR (Amtrak's listing), both found by the script's
  "within 3 km of another state" report; the other 38 border stations were checked by hand and are
  right. CBN "Canadian Border" is a border stop on the NY side → Upstate NY.
- **Applied to Neon 2026-12-13** (one transaction; MD5 of all 525 rows matches the seed file; 0 train
  stations without a row).
- `listStations` and `destinationSummary` return `state` and `regions[]` (built 2026-12-13: `regions`
  = own region, then 'Northeast Corridor' if on the main line; `listStations` left-joins so a missing
  row never hides a pin; `destinationSummary` looks the region up via `regionOf` in `stations.js` and
  still returns its numbers if that lookup fails).
- **B3 header built 2026-12-13, Puriya's layout** (not the eyebrow above): the name becomes
  "Philadelphia, PA", with a highlight pill "Northeast Corridor" on the 29 main-line stations; the
  region name itself is not shown there, and the stop_id line is dropped (kept only if a station has
  no state). The eyebrow stays "FROM … · date · TIMES ET". The two feed "New Haven" stations (both
  CT) got display names, New Haven Union Station (NHV) and New Haven State Street (STS).
- **Region chips built 2026-12-13** (finder filters, first row): one chip per region that has any
  round trip from home on those dates, with a count ("New England (48)") computed with every OTHER
  filter applied, so the number says what tapping it would show. Multi-select = ANY of the chosen
  regions. URL/API `region=ne,nec` (keys in `REGION_FILTERS`, strict on both sides). Each finder
  destination now carries `state` + `regions`; `regionMap` (stations.js) is one extra query per
  search, run alongside the two train queries. Empty state can suggest "Any region".
- **Trip cards** (Puriya, 2026-12-13): title "Philadelphia, PA" (stop_id only without a state); the
  pill stays the **route**, not the region (dropped from the plan: the route is what you ride, and
  the region is already a filter). B3 shows the eyebrow
  "<REGION> · <STATE>" (Northeast Corridor not used as the eyebrow).
- Acceptance: every train station in `listStations` has a row (test against a fixture + a live count
  check in the PR); NYP is Mid-Atlantic + Northeast Corridor.

#### B9: Data freshness + B3 extras (sheets 08a, 07)
**Built 2026-12-13.** Both open questions decided by Puriya the same day (recommendations taken).
- Table `feed_info(id int primary key check (id = 1), loaded_on date not null, source text not null, note text)`:
  one hand-written row (`sql/003_feed_info.sql`, applied to Neon 2026-12-13). `loaded_on` = 2026-10-11,
  the day the data was copied into Neon; the original download date isn't recorded and the note says so.
  The covered dates come from `calendar` (min/max), not typed in. `feed.js` (`feedInfo`, pure `feedModel`),
  `GET /api/feed` (edge-cached a day). The line, in the footer and under the finder:
  "Schedule data: Amtrak GTFS, loaded Oct 11, 2026 · covers Sep 6, 2026 – Sep 6, 2027". Within 30 days
  of the end a pill "Feed ends <date>" ("Feed ended" after). No "refreshed" claim (tested).
- **Show on map** in the B3 header: scrolls to the map card, starts it if it hasn't loaded, flies to the
  station and opens its preview (`showStation` in map.js). Logged as a `click`, `target_type` `show_on_map`.
- **Distance tile:** "~86 mi", label "est., station to station", a fifth tile. `legMiles` in schedule.js:
  the train with the most stops between the two stations, straight lines between consecutive stops summed
  **in SQL** (`LAG()` window + haversine). NYP–PHL 86 (published ~91), NYP–BOS 207 (~231). The tooltip
  names the train and says the track is longer. Never called "route distance" (tested). Shown only when
  the lookup succeeds.
- Found on the way: B2's "Stops" clicks were logged as `trip_more_times`; now `trip_stops`.

#### B10: Past delays (not on the sheet)
**Built 2026-12-31.** Puriya: "I want data on past delays, not current", then "utilize this delay related
data in the app", trip cards included. No AI in the path; the prompt stays v6.
- **Data:** the FRA's quarterly Station Performance Metric (official, public domain), July 2025 to June
  2026, 25,733 rows in `fra_station_performance` (`sql/004`). Per train number and arrival station: how
  many got off, how many were 15+ min late, and by how many minutes on average (late ones only).
- **What it can't say, so the page never does:** a weekday ("the Friday 8am train"), a share of trains,
  or an average delay over everyone. Wording: "44% of passengers arrived 15+ min late, by about 46 min".
- **Trip cards:** one line under OUT (measured at the destination) and BACK (measured at home); "More
  times" rows get "15+ min late: 12% out · 30% back". One line above the cards gives the period; the notes
  below say where the numbers come from.
- **Route Search:** that day's trains added up in one sentence ("Data for 12 of 17 trains."), tiles for the
  lowest and highest share late (3+ records), "Train by train (17)" closed list (`click`, `target_type`
  `delay_list`), the source note. The list was replaced by "Which train?" the same day (§7.2 B11).
- **"Not enough delay data"** below 2 quarters or 100 passengers at the station, and for a train that now
  arrives an hour or more from its usual time. A number outlives its time: Acela 2265 left Boston at 9:25 AM
  until June 2026 and at 11:10 since, and its record is about the 9:25. The usual times come from Amtrak's
  public timetable file of June 2026 (`usual-times.js`). On that copy of the timetable 426 of 621 trains have
  a figure; 22 have a record but no figure, because they moved or didn't run in June 2026 (one-day specials
  like train 1003 among them); the rest have too little data.
- **Two exceptions, found by QA:** trains 58, 59, 354 and 355 were on temporary timetables in early June, so
  their usual times come from later weeks; and seven Arizona stops, which the feed puts an hour too late in
  winter, may be an hour off.
- **Minutes only on 20+ late passengers;** below that one bad day decides (3 people: "by about 2h 41m").
- **Seven rows of the file can't be right** (train 1689 at one stop: 3,126 min late, 0 at the next) and are
  left out by name (`BAD_ROWS`). `scripts/check-delays.js` finds new ones after each load.
- Acela counted 10+ min as late until September 2025; those rows are left out, never mixed in.
- **Checked:** every figure the running page returned (6,252 card legs, three weekends, eight home stations)
  against a second, separate calculation from the raw files: 0 differences. A separate QA agent reviewed it
  three times, with a calculation of its own (18,596 legs): 0 differences.
- Fixed on the way: trip cards were too wide on phones under ~385 px, the Route Search buttons under ~375 px.

#### Order and size (guesses)

| Step | PR | Size |
|---|---|---|
| 1 | This spec (PRD §7.1 v2, CLAUDE.md, HANDOFF) | done here |
| 2 | B0 Chip + Pill | small |
| 3 | B4 finder engine + `/api/weekend` (no UI) | medium |
| 4 | B5 travel window + card "04 Weekend finder" shell | medium |
| 5 | B1 trip option cards | small–medium |
| 6 | B6 filters + empty state | medium |
| 7 | B8 regions (seed, chips, B3 eyebrow) | medium |
| 8 | B2 overnight timeline | medium |
| 9 | B9 freshness + B3 extras | small |
| 10 | B10 past delays (added 2026-12-31) | medium |

B3 (destination header, built 2026-10-28) keeps its v1 notes below.

#### B3: Destination detail header (sheet 07)

**Built 2026-10-28** (PR #23). `destination.js` (no SQL of its own, built on `findDirectTrains`'
full list before the 12/20 cap), `GET /api/destination?to=&from=&date=`. Four tiles: fastest, median,
trains that day, first – last departure (ET). Opens on a station click in Search and in map popups.
`to` must be a stop_id; `from` goes through `resolveHomeStation` (invalid → NYP). Station names use
our display names. Not checked: "matches a direct SQL count" needs the live database (check NYP → PHL
on the preview). v2 additions are in B8 and B9.

#### Open questions (decide before the PR that needs them)
1. ~~**Load date (B9).**~~ Decided 2026-12-13: "loaded Oct 11, 2026" (the copy date). When was the GTFS feed downloaded from Amtrak? The Neon project was created
   2026-10-11 (data restored from Supabase), so the original load was earlier. If nobody knows,
   the line says "copied to this database Oct 11, 2026" rather than guessing.
2. ~~**Distance tile (B9).**~~ Decided 2026-12-13: shipped. Ship "~86 mi est., station to station", or keep the current four tiles?
   (Recommendation: ship it with that label; the 6–7% gap is stated in the tooltip.)
3. **State boundary file (B8).** Which public-domain source (US Census cartographic boundaries is
   the default)? Fetched once by the script, never at runtime.

### 7.2 Which train should I take? (B11–B14)

**Status:** B11 is built (2026-12-31, PR 64). B12–B14 are specs. Puriya took both defaults at the end. The
request: a feature "that helps frequent Amtrak travelers make decisions about which train to take".

**Problem.** B10 shows how late each train has run, but the reader has to compare the trains. Trains close to
each other can differ a lot: from New York to Boston, 37% of passengers on the 5:38 PM arrived 15+ min late,
against 14% on the 5:07 PM.

| | The traveler's question | What the app shows |
|---|---|---|
| **B11** | Is there a more punctual train close to mine? | The day's trains. Each one names a clearly more punctual train nearby, and what it costs in time |
| **B12** | I have to be there by noon. Which train? | For each train due before noon, how many passengers could have missed noon. The latest low-risk train is marked |
| **B13** | Does the Acela really save time? | One line per Acela: minutes saved on paper, and with delays |
| **B14** | How do my regular trains do? | Saved trains, their last four quarters, and any more punctual train nearby |

All four use data already in Neon. No AI in the path; the prompt stays v6.

#### What the data says (tested 2026-12-31)

Every direct route (here: from one station to another) on one weekday, Saturday and Sunday of June 2026,
against the four FRA quarters. B11's test is in the repo (step 5 of `scripts/check-delays.js`). The examples below are from the
live timetable for Fri, Jan 8, 2027.

| Question | Result | Rule that follows |
|---|---|---|
| Does the past predict the next quarter? | Mostly. Suggestions made without one quarter were right in that quarter in 88% of weekday, 85% of Saturday and 82% of Sunday cases. Counting each pair of trains once: 81%, 82%, 73% | 10+ points less late, within 60 min. Say "in the past year", never "will" |
| How often is there a suggestion? | Between seven big Northeast stations: for 26% of trains, and 56% of those late for 30%+ of passengers. Whole network (routes with 5+ trains, weekdays): 9% and 28% | Show it in the list, only where there is one |
| Is a train safe if arrival + its average delay is before the deadline? | No. For 21% of the trains this picks, more than 10% of passengers could have missed the deadline | Use the ceiling in B12 |
| Does a 10% ceiling work? | Yes. It finds a train in 93% of 24,409 route-and-deadline cases. In a quarter it hadn't seen, 87–92% of its picks stayed under 10%, and 98–100% under 20% | "Safer choice" = 10% or less |
| Do delays cancel the Acela's advantage? | Rarely. The median is 29 min saved on paper and 28 with delays; only 4 of 21 departures change by 10+ min | One line, not a card |
| Does a change between two quarters mean something? | Often not. Chance alone can move a weekday train by about 15 points, a weekend-only train by about 33 (an estimate) | Show the quarters; never say "getting worse" |

#### Shared by all four

- **Place:** Route Search. The new list "Which train?" replaces B10's "Train by train" table. The rest of
  the Past delays block stays.
- **Day:** the date at the top right of the card is a date field, from today to the end of the feed.
- **Data:** `/api/destination` returns the day's trains as a list of their own (times, duration, delay
  record), so they still show when the delay lookup fails. No new query. The longest list (New York →
  Philadelphia) is 12 KB, 3 KB compressed.
- **Logic:** `train-choice.js`, pure functions that run in the browser. Changing the time needs no request.
- **"With delays"** = timetable time + the minutes lost to delays of 15+ min, averaged over all passengers.
  B10 ruled out an average over everyone; this is the one exception. A note says that shorter delays
  aren't in the data, so the real figure is a little higher.
- **Words:** "late" means 15+ min, as a share of passengers, all days of the week together. Say "more
  punctual", not "better".
- **The rules of §7.1 apply:** validated input, holiday caveat, theme tokens, tests without a network.
- **Prompt injection:** nothing here reaches the model. Saved trains (B14) are text the visitor can edit, so
  they are shape-checked and only shown through `textContent`. If the ask box uses any of this later, only
  station ids found in our table and our own numbers may go into the prompt.
- **Logging:** `click` rows with `target_type` `punctual_pick`, `arrive_by`, `train_save` or `train_remove`;
  route, train and deadline in `metadata`.

#### B11: The day's trains, and a more punctual one nearby

```
Route Search                                 [ Fri, Jan 8 ]
Which train?     [ Leave after 11:00 AM ]     [ Arrive by ]

11:06 AM → 2:02 PM   Acela 2155                           ☆
2h 56m, 3h 23m with delays · 55% late
  More punctual:
  10:35 AM Regional · 23% late · leaves 31 min earlier, 19 min longer with delays
  11:16 AM Regional · 12% late · leaves 10 min later, 11 min longer with delays
```

- **A train is suggested when** it leaves within 60 min of yours (before or after), its share late is at
  least 10 points lower, and with delays its trip is at most 30 min longer. The last rule keeps out trains
  like the overnight 66, which is punctual but takes 7 hours to New York.
- **At most two:** the nearest one before and the nearest one after (or at the same minute).
- **No figure:** "Not enough delay data". Such a train gets no suggestion and is never suggested.
- **List:** starts now (today) or with the first train (other days); six trains, then "Show more". "Show
  earlier" adds the six before. The picked day and time stay for the next station.
- **Graded every quarter:** when a new FRA file is loaded, `scripts/check-delays.js` also reports how many
  suggestions from the older quarters were right in the new one. Under 80% on weekdays = stop and look.

Added while building:
- **Under 20 late passengers, no minutes are added,** as in B10: they can all come from one bad day.
- **Today, a train that is due to have left is never suggested.** In the list it reads "Earlier today".
- **A tapped suggestion** goes to that train in the list and marks it.

Checked:
- New York → Boston: the 5:38 PM suggests the 5:07 PM (14% late, 31 min earlier, 9 min shorter with delays).
- Every route on a Wednesday, a Saturday and a Sunday, and the Wednesday also as "today, 1:40 PM": 75,518
  lists, 169,769 rows and 6,270 suggestions, word for word the same as in a second calculation outside the
  app (June 2026 copy of the timetable, dates in January 2027).
- In Chromium from 320 to 1280 px, with the keyboard, with the delay lookup failing, and what a screen reader
  gets. Not on a real iPhone, in Safari, or with a real screen reader.
- The first grade, newest quarter: right in 93% of weekday, 90% of Saturday, 87% of Sunday suggestions.

#### B12: Arrive by

```
Which train?     [ Leave after ]     [ Arrive by 12:00 PM ]

9:00 AM → 11:59 AM   Acela 2151      Tight: 1 min to spare
8:23 AM → 11:41 AM   Regional 141    up to 14% would have missed it
8:20 AM → 11:22 AM   Acela 2109      Not enough delay data
7:35 AM → 10:30 AM   Acela 2107      up to 5% would have missed it   (Safer choice)
```

- **List:** the trains due before the deadline that day that haven't left yet, latest departure first. The
  "More punctual" lines are hidden here.
- **Under 15 min to spare:** "Tight", with no percentage. The data doesn't record delays under 15 min.
- **Otherwise "up to X%",** the most passengers that can have been later than the time to spare:
  `X = share late × (average delay − 15) ÷ (time to spare − 15)`, or the full share late when the time to
  spare is shorter than the average delay. It is a ceiling, because every late passenger was 15+ min late
  (the FRA's definition, 49 CFR 273.5): only so many can have been 90 min late before the average would have
  to be higher. Below 1% it reads "under 1%", never 0%.
- **"Safer choice"** marks the latest departure with X of 10% or less. If there is none, the list says so.
- **Eastern-time destinations only, for now.** The site shows Eastern times everywhere, so a deadline in
  Chicago or San Diego time would be 1 to 3 hours off. This leaves out 44% of the routes with 5+ trains a
  day, mostly in California (decision 2).
- **Said on the page:** cancelled trains aren't covered. The FRA only counts passengers who got off a train.
- Trains that left the evening before aren't offered.

Done when:
- The example above matches.
- New York → Washington by 9:00 AM: the 4:50 AM shows "up to 11%", and the list says that no train is a
  safer choice.
- Chicago → Milwaukee has no "Arrive by".

#### B13: Acela or Regional

- **One line on an Acela row,** against the Regional that leaves closest to it, within 60 min: "34 min faster
  than the 11:16 AM Regional on paper, 11 with delays."
- **If the Regional wins, say so:** Philadelphia → Washington, 10:10 AM Acela against the 9:50 AM Regional: 2
  min faster on paper, 4 min slower with delays.
- **No verdict on the price.** Fares aren't in the app; the card's Amtrak.com link stays the place for them.
- **Limit:** only 22 of the 50 Acela departures between New York and Washington or Boston have a figure. The
  others have moved or are new since June 2026. That needs newer FRA quarters and a rebuilt `usual-times.js`.

Done when: both examples match, and Boston → New York, 3:10 PM Acela against the 3:15 PM reads 25 min on
paper, 37 with delays.

#### B14: My trains

```
My trains
5:38 PM → 10:06 PM   Regional 94   New York → Boston   next: Fri, Jan 8   ✕
4h 28m, 4h 45m with delays · 37% late
Jul–Sep 40% · Oct–Dec 27% · Jan–Mar 37% · Apr–Jun 40%
  More punctual: 5:07 PM Regional · 14% late · leaves 31 min earlier, 9 min shorter with delays
```

- **Save** with the star in the list. Kept in this browser only, like "Your station": route, train number and
  weekday; up to 10. No account, so a phone and a laptop don't share them.
- **Card:** first on the page, hidden while empty. It asks `/api/destination` for the next such weekday, once
  per route and day. The weekday only selects the timetable; the figures still cover all days together.
- **A quarter with too little data says "no data",** not 0%. Acelas have three quarters until the next file.
- **Never another train by accident.** The API falls back to New York Penn for an unknown station, so the card
  checks that the answer is for the saved route. A train that doesn't run that day says so.
- **Weak point:** it only changes when a new FRA file is loaded by hand, about four times a year.

Done when: a saved train survives a reload; damaged storage and an unknown station show no wrong train; the
example above matches.

#### How we know it works
- **The rule:** the quarterly grade in B11 (weekdays: 88% over four quarters, 93% in the newest one).
- **Use,** once there is real traffic: how often a suggestion or a safer choice is tapped, and whether people
  with a saved train come back within 14 days more often than others.

#### Not in this phase
Delays per weekday ("the Friday 8 AM train": we would have to record arrivals ourselves), connections, fares,
live delays, reminders, and answers in the ask box (new tool, prompt v7, eval run).

#### Order and size (guesses; B10's first build took 1 hour, its QA and fixes 2)

| Step | PR | Claude's time |
|---|---|---|
| 1 | B11, with the date field and the quarterly grade | done |
| 2 | B12 | ~30 min |
| 3 | B13 | ~15 min |
| 4 | Separate QA of 1–3 | ~1 h |
| 5 | B14, after Puriya has used 1–3 | ~45 min |

#### Decisions (Puriya, 2026-12-31: both defaults)
1. **How strict is "Safer choice"?** Default: 10%. At 5%, the median pick leaves 77 min before the last train
   that works on paper; at 10% it is that same train.
2. **"Arrive by" outside the Eastern zone?** Default: not now. It needs local times first, and the feed has
   two errors there: seven Arizona stops are an hour late in winter, and five trains that start after 9 PM
   Pacific or 11 PM Central (2, 343, 422, 551, 595) are listed a day early. A step of its own (~1.5 h).
