# Retro: #493 prd06 w2, the five percentages, account tags and income verdicts can be saved

Gear 4 as stamped; no shift. The implementer ran on opus. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (two dispatches), reviewer, test-guard, security-auditor, this retro. Verify passed on the final tree: tsc clean, lint clean, vitest 190 files / 6956 tests. I did not re-run it for this retro.

Commits: db3a230 (build), ac4ff7f (review fix), then this retro. 9 files, about +1,700, mostly tests.

## What was built

- **Kind of code:** three PUT routes under `/api/v1/buckets-settings` (the five percentages, one account tag, one income verdict), a db module `server/db/buckets-settings.ts`, client API functions, and three test files.
- **Pattern:** modelled on the existing habits verdict route: 409 on a pending row, null clears, onConflict-merge keeps the row id. `assertPercentages` in `shared/income-buckets.ts` is now exported so the route reuses the split's own validation.
- **Why this shape:** copying a working route kept the behaviour consistent. No real alternative was contested.

## What went wrong

1. **The issue's fence missed the barrel test (Missed-by: plan).** Done-when said "one mount line in the barrel and `barrel.test.ts` still passes". That test checks every mounted layer against a hard-coded `EXISTING` list, so any new mount fails until the name is appended, and the test file was not in the fence. The implementer stopped before writing code, proved it with a stub mount, and reverted it. Every earlier lane that added a mount edited that line (latest #317). The sibling #492 has the same hole.
   - Cost: one implementer round trip before any code.
   - The lane recorded the one-entry widening as a comment on the issue (no PR existed yet) and resumed. Nobody approved it beforehand. It is flagged in the PR body for the conductor.
2. **A second widening was needed (`export` on `assertPercentages`).** The conductor granted it up front in the handoff, so it cost nothing. It is listed here because it is the same kind of gap: the fence did not match what the Done-when needed.
3. **Review found one real fix.** A route header comment said errors never echo sent values. That was false for `Unknown field: <key>` and the total. The reviewer corrected the comment. No correctness defects; it confirmed each Done-when by mutation, including that a verdict on a pending row makes the next sync fail (`sync_failed: write`).
4. **Two things the reviewer flagged for other lanes, not fixed here.** Stale tags persist if an account later becomes a tax pot, credit card or Strawb, so the #492 read route must ignore them. Request and response types live in `server/db/` with a type-only client import (precedent: `client/apis/sync.ts`), while CLAUDE.md says shared types live in `models/`.
5. **Pre-existing hole found by security-auditor.** Three older write routes (`PATCH /settings`, `PUT /settings/accounts/:id`, `PATCH /transactions/:id`) have no same-site check. Judged not browser-reachable today (preflight, no CORS headers). Nothing in this diff. Filed as #514 (Housekeeping, Spawned-by #493, Missed-by none).

## Root causes

- **The slicer did not check a mount-line issue against the barrel test (item 1).** The Done-when named the test but the fence did not include it, and the slice was written without looking at how earlier mounts were done. The record does not show why #492 and #493 were sliced from the same template; that part is unclear.
- **Fences are written from the issue text, not from the Done-when's checks (item 2).** Same family as item 1; two instances in one issue.

## What worked, keep it

- **The implementer stopped and proved the conflict instead of guessing or editing outside the fence.** It cost one round trip and no wrong code. Recording the widening on the issue left a trail.
- **Granting a known widening in the handoff.** The `export` change cost nothing.
- **Copying the habits verdict route.** The reviewer found no behaviour defects.
- **Mutation checks by both author (six guards) and reviewer.** The reviewer's checks covered the pending-row sync failure, the case most likely to be wrong.
- **Staging the build before review.** The reviewer's fix stayed unstaged, so build and review fix are separate commits after all seats ran, with one gate run.
- **Security-auditor scoped to the diff.** It separated "nothing here" from the older routes and filed those instead of folding them in.

## Surfaced, not absorbed

- #514 (above).
- For #492: ignore stale tags on accounts that are no longer eligible.
- Types location versus the `models/` rule: precedent exists, left as built, for the conductor to decide.

## Recommended changes

1. **Any issue that adds a mount line to `server/routes/index.ts` includes `server/routes/__tests__/barrel.test.ts` in its fence.** Artifact: the issue-slicing checklist or template used by the conductor. High leverage. This is the second sibling issue with the miss, and the first the lane hit, so apply it to #492 now and encode it in the template if another mount issue misses it.
2. **Optional:** have the barrel test derive `EXISTING` from the mounts, so a new mount does not need a test edit. Artifact: `server/routes/__tests__/barrel.test.ts`. Worth a Housekeeping issue; it removes the trap rather than documenting it.

## Highest-leverage next step

Add `barrel.test.ts` to the fence of #492 before its lane starts, then add the "mount line means barrel test in the fence" rule to the slicing checklist.

## Open items for the PR body

- Gear 4 as stamped; no shift.
- Fence widened by one entry (`barrel.test.ts`, one name appended) and one word (`export`); the first recorded on the issue, not approved beforehand.
- Reviewer: no correctness defect, one comment fix. Test-guard: covered. Security-auditor: nothing in the diff; #514 filed.
- Gate green at ac4ff7f: tsc clean, lint clean, 190 files / 6956 tests.
