<!--
Write-up #1 (roadmap D): eval methodology. PURIYA'S TO WRITE (PRD D12).
Claude interviews, fact-checks every number against eval/RESULTS.md, and tightens drafts.
Target: ~800–1,200 words, one table, screenshots instead of links (the app is behind SSO).
Outline agreed 2026-12-13. Each section is filled from Puriya's own answers.
-->

# [Title: Puriya's]

## 1. The problem
<!-- The chat box that confidently answered what it couldn't. Hook: v1 said "Yes" to a
Washington → New York trip on the Cardinal, which you can't board at Washington. -->

## 2. Measure first
<!-- From Puriya's answer to Q1 (2026-12-13). Numbers: eval/RESULTS.md rows 2026-10-23 (v1)
and 2026-10-24 (v3, scorer 1). Draft: edit freely. -->

I knew what was broken: the assistant had no way to look up a timetable. The obvious move was to
build that tool. I didn't, not first. I wanted two things before touching the fix.

**A baseline metric.** I wrote 40 test questions with the answers I expected and ran them against
the broken version: **27 of 40** passed, and **0 of 13** schedule questions. Without that number,
"it's better now" would just be an opinion.

**A check that the fix didn't break something else.** The same 40 questions covered more than
schedules: easy lookups, ambiguous station names, and questions the assistant should refuse. After
adding the schedule tools, schedules went to 12 of 13, while easy and ambiguous questions held at
9 of 9 and 8 of 8. One refusal case did flag as broken. It turned out to be the test, not the
assistant (section 4).


## 3. The method
<!-- 42 hand-written cases, 4 categories; deterministic scoring, no LLM judge; named failure
types; prompt version on every run. The one table: v1 → v6. -->

## 4. The twist: the scorer was wrong more often than the model
<!-- Every failure after the baseline (3 of 3) was the scorer: anchorage-refusal and
weekend-generic-philadelphia (v3, scorer 1), cardinal-no-boarding-was-nyc (v5, scorer 2).
So the scorer got its own tests: 80 adversarial fixtures, versions frozen and compared. -->

## 5. Blind spots, and what's next
<!-- The eval scores text, not the page (render-answer.test.js); a 42/42 run still had a muddled
"how many trains" headline. Structural checks on tool input (v6) instead of wording. -->
