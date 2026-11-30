# Retro: #491 prd06 w1, bucket percentages, account tags and income overrides exist as tables

Gear 3 as stamped; no shift. The implementer ran on opus. Fence: the migration and its test, two files; nothing outside it was touched. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (build), reviewer (pre-commit, working diff), schema-reviewer (no critical, two warnings), security-auditor (clean), test-guard (covered and gated), this retro. Verify passed on the final state: tsc 0, lint 0, vitest 186 files / 6785 tests passed. I did not re-run it for this retro.

Commit: 156abbc (build, including the reviewer's fixes). 2 files, +506.

## What was built

- **Kind of code:** one knex migration, `20261130120000_prd06_income_buckets.js`, creating `bucket_targets`, `account_buckets` and `income_overrides`, plus its test. No application code reads or writes them yet.
- **Pattern:** plain tables with foreign keys, schema pinned by a column test and a table-name diff. Both foreign keys are `ON DELETE RESTRICT`.
- **Why RESTRICT:** it was the only option inside the fence (below). The issue did not name the on-delete action.

## What went wrong

1. **The fence decided a design point.** The implementer tried CASCADE first. It turned `server/db/__tests__/migration-guards.test.ts` red, because every CASCADE or SET NULL child needs a `GUARDS` entry there, and that file is outside the fence. No FK (the `habit_verdicts` precedent) would fail the issue's "no dangling row" Done-when. RESTRICT was left. The choice has a cost that the issue never weighed, because the issue was silent on it.
2. **RESTRICT can wedge sync later.** If a pending transaction ever gets an `income_overrides` row, the `replacePending` delete in `server/sync/upsert.ts` throws, and every later sync fails until the row is removed. Nothing writes the table yet, so nothing is wrong today. Also `server/db/seeds/transactions.js` deletes all transactions and will refuse once verdicts exist (dev-only). Both are outside the fence and are raised on the PR, not fixed.
3. **Over-testing.** The implementer wrote 44 tests for a 3-table migration; 10 were redundant (a 9-case NULL-insert block and a "starts from" test, both already covered by the column pin and the table-name diff). The reviewer cut it to 34.
4. **The migration's header comment was incomplete.** It did not name the sync wedge, the `habit_verdicts` precedent or the seed. The reviewer had it fixed.
5. **Two pipeline rules cannot both hold here.** Review ran on the working diff before the first commit, as required, so the reviewer's fixes sit inside the build commit and there is no separate review-fixes commit.

## Root causes

- **The issue left the on-delete action open, and the fence plus a guard test closed it (items 1, 2).** The slice did not say which action, and the implementer found the constraint by running into a red test, not by reading it. The record shows no further cause.
- **Item 3:** unclear. Nothing in the brief asked for a test budget, and the redundancy was only visible after review.
- **Item 5:** structural. "Review before commit" and "review fixes in their own commit" conflict when the diff has no commit yet. First occurrence.

## What worked, keep it

- **Trying CASCADE, then reading the red guard test, then choosing in-fence** instead of widening the fence or editing the guard file.
- **Reviewer mutations.** 14 mutations, all caught; the tests pin what they claim to.
- **Review before the first commit.** It fixed the comment and the test bloat before anything was committed.
- **Schema-reviewer** named the sync consequence, which neither the gate nor the build could see.
- **Staying in the fence.** No gear shift, no touched neighbours.

## Surfaced, not absorbed

- The `replacePending` wedge and the seed refusal, above. Both are for the PR body and wave 2.
- Wave 2's override route must refuse pending rows, with a route test. This is the guard that stops the wedge.

## Recommended changes

1. **When an issue adds a table with foreign keys, the slice names the on-delete action** and says whether `migration-guards.test.ts` is in the fence. Artifact: the issue template for gear 3 migrations. Optional; first occurrence, hold until it repeats.
2. **Do not encode the review-versus-commit ordering yet.** First occurrence.

## Highest-leverage next step

Put the pending-row refusal in the wave-2 override route's issue as a Done-when with a route test, so the RESTRICT consequence is caught by a test and not remembered. Artifact: the wave-2 issue body for prd-06 (and `docs/prds/prd-06*` if the ruling belongs there).

## Open items for the PR body

- Gear 3 as stamped; no shift. Fence held: two files.
- On-delete is RESTRICT because CASCADE needs a `GUARDS` entry outside the fence and no-FK fails "no dangling row".
- `replacePending` in `server/sync/upsert.ts` and `server/db/seeds/transactions.js` are outside the fence and are raised, not fixed.
- Reviewer: 14 mutations caught; header comment and test count fixed in the build commit. Schema-reviewer: no critical, two warnings (above). Security-auditor: clean. Test-guard: covered and gated.
- Gate: tsc 0, lint 0, vitest 186 files / 6785 tests passed; no existing table-list test went red.

## Baseline narratives

### narrative_code_type

One knex migration and its test: `bucket_targets`, `account_buckets` and `income_overrides` tables for prd-06 Rulings 1, 4 and 5. No application code uses them yet. Gear 3.

### narrative_built

Three plain tables with foreign keys, both `ON DELETE RESTRICT`, with the schema pinned by a column test and a table-name diff. 2 files, +506; 186 test files and 6785 tests at the end. No existing table-list test went red.

### narrative_how

The implementer on opus built it in one pass inside the two-file fence. It tried CASCADE first, which turned `migration-guards.test.ts` red (outside the fence), and no-FK would fail the "no dangling row" Done-when, so RESTRICT was the only in-fence option. The reviewer ran 14 mutations, all caught, and had the header comment fixed and the tests cut from 44 to 34. Schema-reviewer found no critical issues, security-auditor was clean and test-guard found it covered. Review ran before the first commit, so its fixes are in the build commit.

### narrative_wrong

The issue did not name the on-delete action, so the fence decided it. RESTRICT means that if a pending transaction ever gets an `income_overrides` row, the `replacePending` delete in `server/sync/upsert.ts` throws and every later sync fails until the row is removed. Nothing writes the table yet. The wave-2 override route must refuse pending rows and have a route test. `server/db/seeds/transactions.js` will also refuse once verdicts exist (dev-only). Both are outside the fence and are raised on the PR. The implementer also wrote 44 tests where 34 were enough, and the migration's header comment missed the sync wedge until review.
