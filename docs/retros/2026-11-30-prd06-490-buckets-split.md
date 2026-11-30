# Retro: #490 prd06 w1, the weekly split is one pure function with a fixed test table

Gear 3 as stamped; no shift (new exported module; no migration, no file outside the fence). The implementer ran on opus. Fence: `shared/income-buckets.ts` and `shared/__tests__/income-buckets.test.ts`, and the diff is those two files. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (build, one pass, about 10 minutes), reviewer, test-guard, this retro. No architect: the PRD rulings were exact enough to build from. Verify passed on the final code tree: tsc clean, lint clean, vitest 186 files / 6825 tests. I did not re-run it for this retro.

Commits: 0b483c6 (build), c0a17ea (review fixes), then this retro. 2 files, +1914.

## What was built

- **Kind of code:** a pure money function in `shared/` (`splitIncome` and its helpers, 711 lines) plus a fixed test table (74 tests). Integer cents, no I/O, no migration.
- **Pattern:** one function takes a week's rows and returns the bucket split. It reuses `lastPayday`, `findOwnTransfers` and `countsAsSpending` from existing modules and applies prd-06 Rulings 2 to 11 on top.
- **Why this shape:** prd-02 Ruling 1 puts money math in `shared/`, imported by client and server, so there was no real alternative.

## What went wrong

1. **The PRD was blessed with two holes that only showed when the rules met code (Missed-by: plan).** Both are followed as written, so they were filed for a ruling, not fixed in the build.
   - #510: a card purchase of the same cents as pay, within 2 days, pairs with it as an own-transfer. Income and spent both drop.
   - #511: Ruling 2's condition list applies the refund test to drawings, so a drawing carrying a merchant or hint word is excluded.
2. **The PRD's own example is wrong (Missed-by: plan).** Ruling 2 says a Friday transfer posting on Monday still finds its partner. `TRANSFER_WINDOW_DAYS` is 2, and Friday to Monday is 3 days. The implementer caught it and pinned both the Saturday (pairs) and Friday (does not) cases. Filed as #512, housekeeping.
3. **Review found test weaknesses, not a correctness defect.** The reviewer ran 30 mutants (all caught) and 1,500 row-order shuffles (0 differences) and found nothing wrong against the rulings. It fixed two tests: the import-statement regexes only matched one line wrapping, and nothing tested that equal-cents tie pairing is order-independent (73 to 74 tests). Both were test gaps the author's own mutation checks did not reach.
4. **The implementer made 14 judgement calls where the PRD was silent.** All were reported. One departs from an existing module: a row counts as a drawing if its id is in `drawingIds` OR its effective category is Drawings, where `shared/spending.ts` goes by category only. The reviewer showed the two modules give different spent figures only when a drawing half has been re-categorised by hand. Left as built and surfaced on the PR.
5. **Three additions beyond the issue text** (`excludedInflows`, `moveToAccountId`, `aboveTargetCents`). The reviewer agreed each is needed by a ruling (4, 5, 6/11). They are new exported surface; they were reported, not hidden.
6. **The full gate ran twice.** The pipeline says review the working diff before commit, and also that review fixes are a separate commit. The lane committed the build after a green gate, had the reviewer read `origin/main...HEAD`, then gated again after the fixes. Cost: one extra full-suite run.
7. **The handoff missed two flags `baseline finish` needs** (`--files-touched`, `--diff-size-lines`). The conductor sent them mid-lane. Cost: an interruption, no rework.

## Root causes

- **Rulings were not run against example data before blessing (items 1, 2).** The rules read cleanly in prose and broke only when two of them met on the same row, or when an example's dates were counted. The PRD had no worked example that was checked against the constants. This is the cause of three of the seven items.
- **The author's mutation checks stop short of order and layout (item 3).** Cause beyond that is unclear from the record.
- **Two pipeline rules point at different moments for review (item 6).** The lane resolved it sensibly; the double gate is the price.
- **The handoff template lacks the `baseline finish` flags (item 7).** First occurrence.

## What worked, keep it

- **Building from exact rulings with no architect.** One pass, a fence that held, and no design rework.
- **The implementer reporting every silent-PRD choice and the one departure from `spending.ts`.** Nothing hidden, so review and the PR could judge each.
- **Filing PRD holes for a ruling instead of fixing them in code.** The function stays faithful to the rulings; the decisions stay Hannah's.
- **The reviewer's mutants and shuffles.** 30 mutants and 1,500 shuffles are strong evidence for a pure function, and they led to the two test fixes.
- **The handoff's "believed" locations.** All three existing functions were where it said.
- **Separate build and review-fix commits.**

## Surfaced, not absorbed

- #510, #511, #512 (above). The drawing-id versus category departure from `shared/spending.ts` is on the PR for a decision.
- Test-guard: covered and gated. Four low gaps left unbuilt: untested defensive input-validation branches; a forced-income verdict on a plain row; net placement when a pending out leg pairs with a settled in leg; no order test for `splitIncome` alone.

## Recommended changes

1. **Before a PRD is blessed, each ruling that sets a window, threshold or example gets one worked row checked against the code constants.** Artifact: the PRD checklist in `docs/prds/` (or the PRD template, if one exists). High leverage; hold the edit until the next PRD hits the same kind of miss, since this is the first occurrence.
2. **Add `--files-touched` and `--diff-size-lines` to the `baseline finish` line in the lane handoff template.** Artifact: the handoff template used with `baseline start --handoff-file`. Optional, first occurrence.
3. **Do not change the review-before-commit rule.** One extra gate run is cheap, and a separate fix commit is worth it.

## Highest-leverage next step

Add a "worked example against the constants" check to the PRD checklist in `docs/prds/`, so a Friday-to-Monday style slip and rulings that collide on one row are found before blessing and not by the implementer.

## Open items for the PR body

- Gear 3 as stamped; no shift. Fence held.
- Reviewer: no correctness defect; 2 test fixes. Test-guard: covered, 4 low gaps listed.
- Filed: #510, #511 (both `Missed-by: plan`), #512 (housekeeping).
- Gate green at c0a17ea: tsc clean, lint clean, 186 files / 6825 tests.
