# Retro: #519 prd06 w2, Settings can read the saved percentages and each account's bucket

Gear 4 as stamped; no shift. The implementer ran on opus. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (one dispatch), reviewer, security-auditor, test-guard, this retro. No architect or researcher: the issue and handoff gave the route's shape in full, and the lane briefed the implementer directly. Verify passed on the final tree: tsc, lint, vitest 193 files / 7013 tests. I did not re-run it for this retro.

Commits: dbb8bb6 (tests), 28190ac (build), then this retro. 8 files, +380 / -35, all inside the issue's fence. There is no review-fix commit because the reviewer had no fixes.

## What was built

- **Kind of code:** one read route, `GET /api/v1/buckets-settings`, returning `{ percentages, accounts }`. A db function `readBucketsSettings` in `server/db/buckets-settings.ts`, a client `grabBucketsSettings()`, and a `bucketsSettings` query key added to the pinned key list.
- **Pattern:** the read reuses the module's private `readPercentages` and filters accounts through the same private `untaggable()` that `setAccountBucket` uses, so read and write cannot disagree on who is eligible (Done-when 2).
- **Why this shape:** one eligibility function was the issue's own requirement; no real alternative was contested.

## What went wrong

Very little. This lane ran clean, and I am not going to invent problems.

1. **The full gate ran three times on one unchanged tree.** The implementer, the reviewer and test-guard each ran tsc, lint and the whole suite (about 3.5 minutes each). The lane's briefs asked the implementer and reviewer for changed-files tests only, and both ran the full suite anyway. Only one run was needed.
   - Cost: about 7 minutes of wall clock and the tokens for two extra full-suite outputs. No wrong result came of it.
2. **A helper was written and then removed.** The implementer wrote a `queryOptions` helper and deleted it because the brief said no helpers nobody calls yet. #495 may want it back. Small cost, and it followed the brief.
3. **The slice had a hole, found after the work (Missed-by: plan).** The read lists only accounts the tag route would accept, as the issue's own rule says. A tag left on an account that later became a tax pot or credit card is therefore not listed, but `server/db/buckets.ts` filters on source only and still counts it. Settings can neither see nor clear it. #493's retro already flagged stale tags as something the read must handle; the #519 slice took "ignore them" and did not ask whether the split still counts them. Filed as #522.
4. **Pre-existing, found by security-auditor:** no GET in the app checks the Host header, so a DNS-rebinding page could in principle read the GET routes. Not caused by this diff and not specific to this route. Filed as #523 (Housekeeping, Missed-by none).

## Root causes

- **Briefs and the full-gate rule disagree in practice (item 1).** CLAUDE.md says run the full gate once per commit on the final tree, and helpers run only their own tests. The briefs said so, but the full suite is also the easiest way for a seat to feel sure of its result, and nothing stops it. The record does not show whether either seat considered the brief's instruction; that is unclear.
- **The slice specified the read's rule without checking who else reads the same tag (item 3).** Eligibility was defined for the Settings read and the write route; the split loader in `server/db/buckets.ts` was off-limits by the negative fence, so the mismatch could not be seen from inside the fence.

## What worked, keep it

- **Reviewer mutations.** Dropping `credit_card` from the filter (3 tests red), reading role as always null (5 red), leaking `akahu_id` or `balance_cents` into entries (db, route and client tests red), filling a missing bucket with 0 (3 red), and logging the whole error (1 red). Every Done-when "not met while" clause was shown to be guarded.
- **One eligibility function shared by read and write.** The two cannot drift, which was the point of Done-when 2.
- **A fully specified issue and handoff.** No architect was needed and the implementer built it in one pass of about 8 minutes.
- **The implementer honouring "no helpers nobody calls yet".**
- **Staging the build before review**, so any fix would have been its own commit. There were none, but the arrangement cost nothing.
- **Security-auditor and the follow-up discipline.** The auditor stayed on the diff, found nothing in it, and the app-wide gap went to its own issue rather than into this PR.

## Choices the issue did not dictate

- No site check on the GET, since no GET in the app has one (see #523).
- The list entry's key is `id`, while the write response uses `accountId`. The client for #495 should know.
- Percentages and accounts are read in two queries, not one transaction. A save landing between them could show a mixed view; for a single-user app this was judged not worth a transaction.

## Surfaced, not absorbed

- #522 (stale tags, Missed-by plan, a phase item for prd-06 Ruling 5).
- #523 (Host header on GETs, Housekeeping).
- `docs/prds/prd-06-income-buckets.md:145` still describes `server/routes/buckets-settings.ts` as the writes. It is a historical sequencing line, outside the fence, and was left.

## Recommended changes

1. **Lane briefs say "do not run the full suite; the lane runs the gate once" and the implementer and reviewer agent definitions say the same.** Artifact: the lane handoff template and `.claude/agents/` source definitions, wherever the conductor keeps them. Medium leverage. The previous retros (#492, #493) each also show gate runs repeated, so check whether this is now a second occurrence before encoding; if it is, encode it.
2. **When an issue defines an eligibility or filter rule for a read, the slicer lists every other reader of the same data and states whether they must agree.** Artifact: the issue-slicing checklist. First occurrence of this exact cause, so hold it until it repeats. #522 is the fix for this instance.
3. **Optional:** keep the `queryOptions` helper question for #495 rather than building it now. No change needed.

## Highest-leverage next step

Decide #522 before #495 starts, because the Settings screen will otherwise ship unable to show or clear a tag the split still counts.

## Open items for the PR body

- Gear 4 as stamped; no shift; no fence exceptions.
- Reviewer: approve, no findings, nothing edited. Security-auditor: nothing from the diff. Test-guard: covered, no warnings.
- Follow-ups #522 and #523 filed.
- Gate green at 28190ac: tsc, lint, 193 files / 7013 tests.

## Baseline narratives

### narrative_code_type

A read-only Express route, `GET /api/v1/buckets-settings`, with a db reader in `server/db/buckets-settings.ts`, a client read function and a query key for the Settings screen. Gear 4.

### narrative_built

`readBucketsSettings` returns `{ percentages, accounts }`. It reuses the module's `readPercentages` and filters accounts through the same private `untaggable()` that `setAccountBucket` uses, so read and write share one eligibility rule. Entries carry only id, name and bucket; no account number, balance or Akahu id. The client gets `grabBucketsSettings()` and a `bucketsSettings` key in the pinned list. 8 files, +380 / -35, all inside the fence; 193 test files and 7013 tests at the end.

### narrative_how

The implementer on opus built it in one pass of about 8 minutes from a fully specified issue; no architect. Tests were committed first, then the code. The reviewer approved with no findings after mutation checks (dropping the credit card filter, leaking fields, filling a missing bucket with 0, logging the whole error), each turning tests red. Security-auditor and test-guard ran with nothing against the diff. Gate green on the final tree.

### narrative_wrong

Little went wrong. The full gate (about 3.5 minutes) ran three times on one unchanged tree because the implementer and reviewer ran the whole suite despite briefs asking for changed-files tests. The implementer wrote and removed an uncalled `queryOptions` helper. The slice missed that a tag left on an account that later became a tax pot or credit card is not listed by this read, yet `server/db/buckets.ts` still counts it, so Settings cannot see or clear it (#522, Missed-by plan). Security-auditor found that no GET checks the Host header, pre-existing and app-wide (#523).
