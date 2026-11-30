# Retro: #492 prd06 w2, GET /buckets returns the week's split from synced rows

Gear 4 as stamped; no shift. The implementer ran on opus. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (build, two rounds), reviewer, security-auditor, test-guard, this retro. No architect: the handoff did not ask for one. Verify passed on the final tree: tsc 0, lint 0, vitest 190 files / 6903 tests. I did not re-run it for this retro.

Commits: 9d5fcfd (tests), b6f0d01 (build), bd33f81 (review fixes). 10 files, +1578 / -4.

## What was built

- **Kind of code:** a read-only route, `GET /api/v1/buckets?scope=`, a loader in `server/db/buckets.ts`, and a client read with `buckets` query keys for wave 3.
- **Pattern:** the loader gathers accounts, roles, transactions, tags, percentages, verdicts and drawing ids and calls `incomeBucketsForWeek` from `shared/income-buckets.ts`. The route returns the result unchanged and does no money arithmetic (prd-02 Ruling 1). Strawb scope answers 204 with no body; `all` and `personal` are identical.
- **Why 204:** the shared response type has no "hidden in Strawb scope" state and `shared/**` was off-limits. The lane chose it without a ruling.

## What went wrong

1. **The fence was wrong twice.** `client/apis/__tests__/queryKeys.test.ts` pins the exact list of key domains and `server/routes/__tests__/barrel.test.ts` pins the exact list of mounted routers. The two fenced edits (query keys, mount line) each needed a one-word edit in an unfenced test. The lane caught the first before dispatch. The second only showed as a red gate after the build, because the implementer stopped rather than edit the file. Cost: one extra implementer round and one full roughly 3-minute suite run. Both exceptions were declared on the issue before the edit. Earlier lanes that added a router edited that list (#259), so the slicer could have known. Sibling #493 hits the same barrel line.
2. **The lane's brief paraphrased the issue wrongly.** It told the implementer the barrel test must pass "unchanged"; the issue says "still passes". That wording is why the implementer stopped instead of making the edit.
3. **No "hidden" state in the shared type forced a workaround.** With 204, the client read cannot use the shared `call` helper, so it bypasses it and copies an unexported error text from `client/apis/http.ts`. The copy can drift.
4. **The implementer's tests let two mutations through.** The reviewer found a hard-coded payday weekday (every fixture used the default) and the Akahu-only filter on the tag query. Both got tests in bd33f81.
5. **The payday weekday is read two ways.** `getSettings` falls back to a default on a non-standard stored value; the overview's reader parses or refuses. With a hand-written value such as "05" the buckets week and the budgets week differ. Not fixed: the shared reader is off-limits. Filed as a follow-up.
6. **Test-guard suggestions not acted on.** The tag-order test would probably survive dropping the `orderBy`; the same-bucket transfer test cannot tell "netted" from "ignored". Both low.

## Root causes

- **The slice's fence was written from the files the feature names, not from the tests that pin them (items 1, 2).** Two pinning tests list every key domain and every router, and any new one trips them. Earlier lanes had already hit this. The slice did not look.
- **The brief restated a Done-when in the lane's own words (item 2).** The paraphrase was stricter than the issue and turned a one-word edit into a stop.
- **The shared response type was designed without a scope-hidden case (item 3).** No ruling covered it, and the fence forbade adding one. Cause of the omission is unclear from the record.
- **Fixtures all used defaults (item 4).** The implementer's tests never varied the saved weekday or the tag source, so the mutants lived. Review caught them.
- **Two readers of one setting (item 5).** Cause unclear; likely grown separately. First occurrence on this route.

## What worked, keep it

- **Declaring each fence exception on the issue before editing**, with the exact one-word change and a note in the PR body.
- **The route doing no money arithmetic.** It is a thin pass-through over a tested pure function, so the route tests only check shape, scope and wiring.
- **Reviewer mutations.** They found two real test gaps the author missed.
- **Stopping rather than editing an unfenced file** when the brief seemed to forbid it. It cost a round, but no fence was crossed silently.
- **Staying gear 4**, with security-auditor run on the new route.

## Surfaced, not absorbed

- The two-readers payday weekday (follow-up filed).
- **Question for Hannah, not a defect of this route:** a Strawb outflow that matches a personal inflow makes it a drawing, so a Strawb row can change personal figures through the drawing rule. Done-when 9's test uses amounts that match nothing, so it does not touch this.
- The 204 choice needs a ruling before wave 3 reads it.

## Recommended changes

1. **When an issue's fence adds a route mount or a query key, the slicer names `server/routes/__tests__/barrel.test.ts` and `client/apis/__tests__/queryKeys.test.ts` in the fence.** Artifact: the issue slicing checklist for gear 3-4 route issues. Second occurrence now (#259, #492, and #493 pending), so this is worth encoding.
2. **A lane brief quotes Done-when wording verbatim rather than paraphrasing it.** Artifact: the lane handoff template. First occurrence; hold until it repeats.
3. **Do not encode the test-guard gaps.** Low, first occurrence.

## Highest-leverage next step

Add the two pinning test files to the fence of #493 now, since it hits the same barrel line, then put the rule in the slicing checklist.

## Open items for the PR body

- Gear 4 as stamped; no shift. Two declared fence exceptions: one-word edits in `queryKeys.test.ts` and `barrel.test.ts`.
- 204 for Strawb scope was chosen without a ruling; client read bypasses the shared `call` helper because of it.
- Reviewer: two mutations let through, tested in bd33f81. Payday weekday two-reader mismatch filed. Security-auditor and test-guard ran.
- Gate green at bd33f81: tsc 0, lint 0, 190 files / 6903 tests.

## Baseline narratives

### narrative_code_type

A read-only Express route, `GET /api/v1/buckets?scope=`, with a loader in `server/db/buckets.ts` and a client read with query keys for wave 3. Gear 4.

### narrative_built

The loader gathers accounts, roles, transactions, tags, percentages, verdicts and drawing ids and calls `incomeBucketsForWeek` from `shared/income-buckets.ts`. The route returns the result unchanged and does no money arithmetic. Strawb scope answers 204 with no body; all and personal are identical. 10 files, +1578 / -4; 190 test files and 6903 tests at the end.

### narrative_how

The implementer on opus built it in two rounds across three commits: tests, build, review fixes. Security-auditor, reviewer and test-guard ran; no architect, as the handoff did not ask for one. The reviewer's mutations found two gaps (a hard-coded payday weekday and the Akahu-only tag filter), and both got tests. Gate green on the final tree.

### narrative_wrong

The issue's fence was wrong twice: `queryKeys.test.ts` and `barrel.test.ts` pin exact lists, so the key and mount edits each needed a one-word edit outside the fence. The second showed only as a red gate after the build, because the lane's brief said the barrel test must pass "unchanged" where the issue says "still passes", so the implementer stopped. Cost: one extra round and one full suite run. The shared type has no hidden-in-Strawb state and `shared/**` was off-limits, so 204 was chosen without a ruling and the client read bypasses the shared `call` helper. The payday weekday is read two ways in the codebase and differs on a hand-written value; filed as a follow-up. A Strawb outflow can change personal figures through the drawing rule, which is a question for Hannah.
