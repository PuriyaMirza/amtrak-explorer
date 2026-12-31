# Handoff: start here

Updated **2026-12-31**, after "Which train?" (B11) was added to Route Search. Read this, then `CLAUDE.md` (how to work,
architecture, eval history) and `docs/PRD.md` (decisions; §7.1 is the browse spec).

## Paste this to start the next session

> Read `docs/HANDOFF.md` and `CLAUDE.md`. Then tell me in 3 bullets where things stand and offer
> me the choices under "What to do next". Don't start anything until I pick.

## Where things stand

- **Browse phase: done** (PRD §7.1 v2, PRs 29–37, 2026-12-12/13).
- **First-screen map phase: done** (PRs 40–53, 2026-12-13/16): almanac theme, a dot map in WebGL
  that follows "Your station" (400 mi, 600 in FL/WA/OR) on a globe you can turn, phones framed on
  the land, frosted content sheet, smaller denser dots, no background dots.
- **Test traffic is tagged** (PR 54, 2026-12-16): `metadata.env` on every events row, `?test` mode.
- **Mobile redesign: done** (PR 59, 2026-12-17), from the Figma frame "Amtrak Explorer · Mobile (390) ·
  NYP → DC result" (file `z1KG6ozWc2BW0Eg6SqX5QK`, node 599:2287). Title "Amtrak Explorations"; the
  floating search bar is the only station search; card 01 "Route Search" (From/To, stat tiles,
  Routes pills); the Weekend finder loads only after "View weekend trips".
- **Past delays: built** (PR 63, 2026-12-31; PRD §7.1 B10). Four quarters of official FRA figures (July 2025
  to June 2026) are in Neon; `delays.js` puts "44% of passengers arrived 15+ min late, by about 46 min" on
  every trip card leg and a "Past delays" block in Route Search. A train that has moved by an hour or more
  since June 2026 shows "Not enough delay data". The ask box doesn't use any of it.
- **"Which train?": built** (PR 64, 2026-12-31; PRD §7.2 B11). Route Search lists the day's trains; under each
  one, up to two clearly more punctual trains that leave within an hour, with what they cost in time. The card's
  date is now a date field. `scripts/check-delays.js` grades the suggestions on every new quarter (93% right on
  weekdays now).
- `npm test`: **544 pass**. Live on Vercel (behind SSO).
- **Write-up #1 (roadmap D): paused** after section 2. Draft on `main` in `docs/writeup-1-evals.md`.
- **Prompt still v6**, eval 42/42 (2026-10-30). Nothing since touched the AI path.

| PR | What shipped since the browse phase |
|---|---|
| #40–#46 | Dot-map first screen, almanac theme, rail-line pulses, shallow 3D, zoom 130%, station label style |
| #47, #48 | Map follows your station (400/600 mi); 10 short-named stations shown (Tampa, Reno...) |
| #49 | Frosted content sheet (65% + 8 px blur) |
| #50, #51 | Globe you can turn; phones frame the land ("Florida gap"); smaller, denser dots |
| #52, #53 | Removed unused map code; no-WebGL map: NYP ring only for NYP, no background dots |
| #54 | Test-traffic tags in the events log |
| #55 | Docs: open items refreshed after the 2026-12-16 review |
| #56 | Search finds stations by our names, nicknames ("NYC", "DC") and their city |
| #57, #58 | Phone map taller, reaching behind the title and faded under it; tighter title spacing; see-through search bar |
| #59 | **2026-12-17:** mobile redesign (above) + map tuning, see below |
| #60 | **2026-12-17:** background darker: `#0f100e` on phones, `#141513` on desktop (was `#191a18`) |
| #62 | **2026-12-18:** map re-measures its canvas when its box changes (the "squished" map) |
| #63 | **2026-12-31:** past delays (above), and trip cards that fit phones under 385 px |
| #64 | **2026-12-31:** the spec "Which train should I take?" (B11–B14) and its first part, B11 (above) |

**2026-12-17 in detail (PRs 59–60):**
- **Laptops:** the globe circle is 600 mi for every station (`WIDE_MILES`), drawn 1.25x bigger
  (`WIDE_GLOBE_ZOOM`). Phones keep 400 mi (600 in FL/WA/OR).
- **Phones, first screen:** title and "Your station" centred, title top at 6% of the screen
  (`6svh`; tried 15% and 10% first); no subtitle.
- **Phones, map framing** (`dotmap-motion.js`, all tested): drawn 0.88x (`phoneView`); land top
  pushed up to where the title fade ends (`alignTop`); short wide land zoomed in down to 16 px
  above the search bar (`fillDown`, width cap 1.7x the screen, zoom cap 3). The fade under the
  title now ends 20 px below the station line (was 70).
- **Cards:** rounded (19 px), 24 px titles, no "01" numbers; chips rounded with no check mark
  (44 px tap area kept); finder strip shows whole Sun–Sat weeks (past days greyed), "Ideal trip
  length", "Train preferences"; min-hours slider off the card (still read from the URL).
- **Background:** one variable, `--ground-rgb` in `styles.css`, switches at 761 px wide.

Database changes since 2026-12-13: `station_regions` +10 rows (535; short-named stations, 2026-12-15);
new table `fra_station_performance` (25,733 rows, `sql/004`, 2026-12-31).
PR 10 closed as a duplicate of #11 (2026-12-16).

## What to do next (Puriya picks)

1. **Resume the write-up** (roadmap D; it is Puriya's to write, Claude interviews and fact-checks).
   Next is **interview question 2, for section 3:** why fixed-rule scoring instead of an AI judge,
   and what that costs. The PRD credits D9 (no LLM judge) to Claude, so ask whether it was his
   call or one he agrees with. Decided already: repo draft (publish to the site later),
   ~800–1,200 words + one table, screenshots instead of links. Section 2 is done.
2. **Rebuild PR 27** (the "</>" SQL panel) on `main`; decided not to rescue the old branch.
3. **Raw feed name in a note:** `/api/destination` notes still say "Ny Moynihan Train Hall At
   Penn Station" (the "started the evening before" note from `findDirectTrains`) instead of
   "New York Penn Station". Small fix, but `schedule.js` notes also reach the ask box, so run
   `npm test` and check whether an eval case reads that text.
4. **Structural eval checks:** rewrite schedule cases to assert tool inputs (like v6's
   `toolInputHas`), so they can't drift with wording. Needs an eval run on the Mac.
5. **Card frost** (paused): pick opacity/blur in the "Card frost lab" artifact.
6. **Two open map questions from 2026-12-17** (quick, each one constant):
   - Laptop circle: keep 1.25x (`WIDE_GLOBE_ZOOM`) or try 1.5x, which runs the map under the search bar?
   - San Diego still leaves ~130 px empty above the search bar on phones (the land ends at the
     border); let it zoom further (`PHONE_FILL_MAX_WIDTH` above 1.7), at the cost of LA and the
     eastern stations running off the sides?

7. **Past delays, next steps** (any, or none):
   - **"Which train should I take?"** (PRD §7.2): B11 is built. Next is B12, "Arrive by"; then B13, a separate
     QA, and B14.
   - Let the ask box answer "how late is the 8am to Boston?": a new tool, prompt v7 and an eval run.
   - Add July to September 2026 once the FRA has it: Puriya downloads the file by hand, Claude loads it
     and runs `node scripts/check-delays.js`.

Decided 2026-12-16, don't reopen: **RLS on `events` stays** (inert, documented); **no eval "Run
all" button**; **no-WebGL map stays fixed** (no 2D version).

Fact-check already done, don't repeat it: the write-up claim is "every failure after the
baseline (3 of 3) was the scorer, not the model". The baseline's 13 failures were real.

## Things noticed, not fixed

- Toronto shows 0 trains from NYP (marked unavailable; possibly the border crossing). Unchecked.
- The finder's "best" pair can pick a very early or overnight train (most hours at the
  destination wins). Filters cover it; a "sensible hours" default was never decided.
- "Show on map" was tested with a stubbed map only (the map CDN is blocked in cloud sessions);
  confirm on the preview that it flies to the station and opens the popup.

**Evals** (`eval/RESULTS.md`, all run locally on Puriya's Mac):

| Date | Prompt | Scorer | Pass | Schedule | What happened |
|---|---|---|---|---|---|
| 10-23 | v1 | 1 | 27/40 | 0/13 | Baseline: only a station-search tool |
| 10-24 | v3 | 1 | 38/40 | 12/13 | `find_trains` + `plan_weekend`; both failures were **scorer** bugs |
| 10-24 | v3 | 2 | 40/40 | 13/13 | Scorer v2 fixes them |
| 10-24 | v4 | 2 | 41/41 | 14/14 | Home station; +1 case |
| 10-26 | v5 | 2 | 40/41 | 13/14 | Answer layout; the failure was a **scorer** bug (Cardinal) |
| 10-26 | v5 | 3 | 41/41 | 14/14 | Scorer v3; nothing else moved |
| 10-30 | v6 | 4 | **42/42** | 15/15 | Current time + bullets; new structural case passes |

## Write-up #1 reference (roadmap D): role, outline, raw material

**Goal:** a piece Puriya can point an interviewer to that proves "I shipped an AI feature and I
know how to tell if it's getting worse" (`CLAUDE.md`, "Why this exists"). The app proves you can
build; the write-up proves you can think about quality and measurement.

**Claude's role (D12: the write-up is Puriya's).** Help him write it; don't write it for him.
- Do: interview him to pull out his reasoning, propose an outline, fact-check every claim and
  number against the repo (`eval/RESULTS.md`, `eval/score.js`, tests, git log), point out gaps,
  tighten his drafts, flag anything an interviewer would poke at.
- Don't: hand him a finished essay, invent numbers, or round them up. If a number isn't in
  the repo, say so.
- One step at a time (`CLAUDE.md`); a section per step is a good unit.

**Decide at the start** (Claude asks, Puriya picks):
1. **Where it lives:** a Markdown file in this repo (`docs/writeup-1-evals.md`, versioned with
   the code), a Claude Doc (easy to share and comment on), or a case study on the portfolio site
   (`puriyamirza.com`). These can be combined: draft in one, publish in another.
2. **Audience and length:** hiring managers skimming (~800–1,200 words with one table), or a
   deeper technical piece. A guess, not a rule.
3. **Public or private:** the site is behind SSO (PRD D6), so links to the live app won't work
   for readers. Screenshots instead, or decide on public access.

**A possible outline** (a starting point to react to, not the answer):
1. The problem: a chat box over train data that confidently answered questions it couldn't.
2. The baseline: 27/40 before any fix, with schedule questions at 0/13. Why measure first (D1).
3. The method: 40 → 42 hand-written cases in 4 categories, deterministic scoring with no LLM
   judge (D9), a named failure taxonomy, prompt version recorded on every run.
4. The twist: **every failure after the baseline (3 of 3) was the scorer, not the model.**
   The Cardinal case as the centrepiece (below).
5. What the eval can't see, and what covers it: rendered page (`render-answer.test.js`),
   coherent summaries (the accepted headline issue).
6. What changed in how evals are written: structural checks on tool input (v6) instead of
   wording heuristics.
7. What's next / what I'd do differently.

**Raw material** (every number below is in the repo; re-check before quoting):
- **The run log tells two stories.** The aggregate (27 → 42/42) says "the prompt got better".
  The scorer story says "I understand measurement": tell it as "every failure after the baseline
  (3 of 3) was the evaluator", not just "27 → 42".
- **The strongest single case: `cardinal-no-boarding-was-nyc`, three outcomes on one
  question.** v1 said "Yes" to a trip you physically cannot board (ungrounded, sounded right).
  v5 said no, named the boarding restriction, and offered alternatives. Then the *scorer*
  marked that correct answer a failure, because it said no in phrasings the regex didn't know.
- **Test the evaluator too.** A narrow regex fix once broke ~10 other answers, and only an
  adversarial set caught it. Now `test/score-adversarial.test.js` holds 80 fixtures, scorer
  versions are frozen and compared ("19 fixed, 0 regressed" for v3), and rows from different
  scorer versions are marked as not directly comparable.
- **Structural beats wording (v6).** The new case `next-train-uses-current-time` can't pin a
  train (the right answer changes hourly), so it checks the *tool input*: did `find_trains` get
  an `HH:MM` `departAfter`? That can't drift when wording changes, which is exactly what bit the
  earlier cases. Idea for later: move more schedule cases to structural checks.
- **Know what the eval doesn't cover.** It scores answer text, never the page:
  `render-answer.test.js` exists because 41/41 couldn't catch a broken layout. And a 42/42 run
  still shipped a muddled "how many trains" headline (facts right, summary incoherent;
  accepted, see Open items). Naming the blind spots is part of the method.
- **The eval was wrong about the data once, too.** "First train on Thursday is 1150 at 6:53"
  was the GTFS service-day reading; travellers mean the physical day, so train 66 at 5:44 AM
  (a Wednesday-service train past midnight) is correct (`CLAUDE.md`, service day vs physical day).
- **Process rules that came out of it:** a presentation change (v5 line format) is still a
  prompt change, so it gets a version bump and an eval run. Evals run before merge, never in CI
  (cost, D5). v6 bundled two prompt changes into one run deliberately, and said so.
- **Security as part of quality:** the model never writes SQL (fixed tools only, D3); today,
  the current time and the home station come from the server or our own table, never from the
  request (`test/ask-handler.test.js`, `test/home-station.test.js`). A short paragraph at most;
  the write-up is about measurement.

## Backlog after the write-up

| Item | Size (guess) | Notes |
|---|---|---|
| **Structural eval checks** | 1 session | Rewrite schedule cases to assert tool inputs where possible. Feeds the write-up's last section. |
| **Stamp blues components (PRD §7.1 v2)** | Done | All nine steps shipped (B9 last, 2026-12-13). |
| **Count-headline wording** | Small + eval run | Only if it recurs (see below). Would be prompt v7. |
| **Route distance** | Resolved | No `shape_dist_traveled` in Neon (checked 2026-12-12). PRD §7.1 v2 B9: an "est., station to station" tile instead (shipped: `legMiles`, haversine + `LAG()` in SQL). |
| **Inert RLS on `events`** | Decided | Keep (2026-12-16): zero policies, documented as inert. |

## Open items

- **Known wording issue, accepted (Puriya, 2026-10-28, "option A"): muddled count headlines.**
  On the v6 preview, "how many trains to Philadelphia" (asked 12:51 PM) got: "41 direct trains...
  One of them is the 12:20 AM train, which has already left. The other 40 depart from midnight
  through 11:23 PM", while ~21 had already left. The facts were right; the summary sentence
  didn't hang together. Fix if it recurs: a rule like "for how-many questions give total,
  already left and still to come" (prompt v7 + eval). Write-up material (see above).
- **`.claude/settings.json`: all Figma tools auto-allowed again (2026-12-17, Puriya's request).**
  It was narrowed on 2026-12-10 to read-only Figma tools; `"mcp__Figma"` in the allow list now lets
  every Figma tool, edits included, run without a prompt. **Prompt-injection risk:** an instruction
  hidden in repo content, a Figma file or a tool result could edit Figma files unprompted. To
  narrow it again, delete the `"mcp__Figma"` line. `gh pr merge` is still not auto-allowed.
- **Anthropic key expiry:** the old Vercel key expired after 30 days and silently broke the
  live ask box (401s, visible as error rows in `events`). If it happens again, rotate the
  key in Vercel (Production + Preview), then **redeploy**.

## How to work (reuse)

- Follow `CLAUDE.md` "How to work on this project": plain-language explanations, one step
  at a time, name the file at the top of each step, push back when an approach seems wrong,
  flag scope creep, and **always flag prompt-injection risks**.
- Evals and anything needing `ANTHROPIC_API_KEY` / `DATABASE_URL` run on the Mac (`.env.local`
  via `vercel env pull`), **during the day** (the next-train case can misread "none left today"
  at night). The deployed site is behind Vercel SSO.
- `npm test` is free and offline; run it before every push. Run `npm ci` first in a fresh checkout,
  or test files fail with `ERR_MODULE_NOT_FOUND`.
- Branch → PR → squash-merge; Vercel auto-deploys `main`. Confirm pushes landed
  (`git status -sb`). Prompt changes get a version bump and an eval run before merge.
- Work happens from more than one place (cloud sessions, Claude Code on the Mac). GitHub is
  the meeting point: pull at the start, push at the end, and don't have two sessions editing
  the same branch at once.
