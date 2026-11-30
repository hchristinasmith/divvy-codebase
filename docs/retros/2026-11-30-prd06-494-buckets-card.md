# Retro: #494 prd06 w3, the Overview shows a Buckets card

Gear 3 as stamped; no shift. The fence held. The implementer ran on opus. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer, reviewer, test-guard, test-writer, brand-checker, this retro. Verify passed on the final tree: tsc 0, lint 0, vitest 194 files / 7036 tests. I did not re-run it for this retro.

Commits: 8dd6b5f (build), 6108c51 (review fixes and gap tests), then this retro. 3 files: `client/screens/Overview/BucketsCard.tsx` (new, 424 lines), its test (new, 847 lines), and one mount in `client/screens/Overview/index.tsx`. `Overview.test.tsx` did not need touching.

## What was built

- **Kind of code:** a client UI component, a card on the Overview screen, with a component test file.
- **Pattern:** TanStack Query reads the buckets figures and the Overview read; each row that can be saved owns its own mutation and its own error state. Account ids match between the two reads (both `String(accounts.id)`), which confirmed the handoff's "believed" fact.
- **Why this shape:** the sibling cards already follow this read-and-mutate pattern. No real alternative was contested.

## What went wrong

1. **The implementer's first gate run failed two tests.** `client/components/Shell/__tests__/noHardcodedStyle.test.ts` uses a hex-colour regex that read "#494" in code comments as a colour. Fixed by writing "issue 494". Cost: one gate round. The lane did not know about the regex; the record does not show any earlier warning.
2. **First placement broke an out-of-fence test.** The card went straight after the top cards, which broke the position test in `SpendingCard.test.tsx`. The implementer moved the card below the Alerts/Activity row instead of widening the fence. The fence held, but the placement is now a product question (see Open).
3. **Two additions that are not in the PRD.** A "Go to Settings" link in the percentages-not-set state, and a "the tagged account" fallback name. Both are small, but neither was asked for. The Settings link lands on a page with no buckets panel until the sibling lane merges.
4. **Review found four real defects in the build, all fixed in 6108c51.**
   - A failed refetch after a save left the old figures on screen with no message (medium). It now shows "Couldn't refresh. Showing the last numbers." with Try again.
   - One shared mutation meant a click on a second row re-enabled the first row's button mid-save, so a double PUT was possible. Each row now owns its mutation.
   - A refusal shown under one row was wiped by clicking another row.
   - Two rows with the same payer text had identical button names. Names now include amount and day.
5. **test-guard reported 9 untested branches; 7 were filled.** Filled: null/blank description, own_transfer label, unknown account on a row, "Since" day and rate labels, both empty lists, zero above-target. Not filled: the scope-switch `key` dropping a failed save's message, and a failed save followed by a success on another row. These two are known gaps.
6. **Seats in one tree waited on each other.** Reviewer, test-guard and brand-checker ran in parallel, but test-guard's gap list had to wait for the reviewer to finish with the same test file. Small cost, no wrong output.

## Root causes

- **The build was authored without the failure states for a save-then-refresh flow (item 4).** The first two defects are the same gap: the happy path was built and the refresh-failed and in-flight cases were not. The reviewer found them; the Done-when did not name them. Whether the implementer was given the failure states in the handoff is not clear from the record.
- **Repo rules that live in tests, not docs (items 1 and 2).** The hex-colour regex and the `SpendingCard` position test each enforce a convention nobody read about first. Both were found only by running the gate. Same family as the barrel-test miss in #493.
- **Spec gaps filled by the implementer (item 3).** Not in the PRD, so the implementer chose. Both were small and reversible, and both are reported here rather than absorbed.

## What worked, keep it

- **The implementer moved the card rather than edit an out-of-fence test.** The fence held and the cost was one placement question for Hannah.
- **Committing the build before review.** The review fixes became a separate commit, so the second reader sees only the response. Tradeoff: reviewers read a committed diff plus the working tree, not a purely uncommitted one.
- **Reviewer on the build, not just the tests.** It found a real user-visible defect (stale figures with no message) that passing tests did not.
- **test-guard against the Done-when.** Every line was covered, and the untested branches were listed explicitly, so the two unfilled gaps are stated rather than hidden.
- **brand-checker:** no violations; three low nits, no change.
- **Handoff fact marked "believed".** The implementer checked it, and it held.

## Surfaced, not absorbed

- `SpendingCard` has the same silent-stale gap as defect 1 (a failed refetch with no message). Left alone; a follow-up candidate. If filed: `Spawned-by: #494`, `Missed-by: none`, `Priority: housekeeping`.

## Recommended changes

1. **Optional, one occurrence so far:** if the hex-colour regex trips a second lane, make `noHardcodedStyle.test.ts` ignore comments, or require a word boundary and a hex length. Artifact: `client/components/Shell/__tests__/noHardcodedStyle.test.ts`. Not encoded in any runbook yet; one occurrence is a note, not a rule.
2. **Name the failure states in the Done-when for any card with a save.** Refresh failed, a second row clicked mid-save, a refusal kept per row. Artifact: the issue template used for client cards. Only encode it if the next card with a save also misses it.
3. **Optional:** file the `SpendingCard` stale-figures gap as a Housekeeping issue.

## Highest-leverage next step

Decide card placement and, if the card moves up, edit the `SpendingCard` position test in the same PR; the hex regex fix is cheap but waits for a second hit.

## Open for Hannah

- Card placement: it sits below Alerts/Activity. Moving it up needs an edit to the `SpendingCard` position test.
- A forced-income row takes two taps to undo.
- The "Go to Settings" link lands on a page with no buckets panel until the sibling lane merges.
- Gear 3 as stamped; no shift. Fence held.
- Gate green at 6108c51 with the retro the only later change: tsc 0, lint 0, 194 files / 7036 tests.
