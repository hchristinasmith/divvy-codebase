# Retro: #495 prd06 w3, Settings sets the five percentages and tags each personal account

Gear 3 as stamped; no shift. This file states no telemetry (model, duration, tokens, tool calls); the lane posts the four narratives to Baseline after `baseline finish`.

Seats run: implementer (one dispatch), reviewer, brand-checker, test-guard, this retro. Verify passed on the final tree: test-guard reported the gate green at 194 files / 7035 tests, then 7036 after the review fix. I did not re-run it for this retro.

Commits: a085840 (tests, red because nothing was built yet), 6cd84d8 (build), 52f9b95 (review fix), then this retro. 5 files, +820 / 0: four fenced files (`Buckets.tsx`, `BucketsAccounts.tsx`, `index.tsx`, `Buckets.test.tsx`) plus `Settings.test.tsx`. Nothing outside the fence.

## What was built

- **Kind of code:** a Settings UI section. `Buckets.tsx` has five percent fields, a running total and a save button. `BucketsAccounts.tsx` has a bucket picker per account. One mount line in `index.tsx`.
- **Pattern:** percent text goes to basis points through the existing string-based `parsePercentField` in `fields.ts`, with no float multiply. Save is enabled only when every field is valid, the total is 10000 and something changed; the submit handler checks the same condition. The account list is exactly what the server returns, with no client-side filter. A refused tag shows beside its row and the picker reverts. Both saves invalidate `bucketsSettings.all` and `buckets.all`.
- **Why this shape:** the string parser was already in the code, and a float multiply was the real alternative. See item 1 below.

## What went wrong

1. **The brief's "does not divide evenly" figure was not a test of anything.** The handoff gave 33.33. In JS `33.33 * 100` is exactly 3333, so a test using only that figure stayed green against a float multiply-and-truncate. The implementer found this by mutating the code, not by reading the figure. The tests now use 33.3 and 16.65, which a float multiply turns into 3329 and 1664.
   - Cost: a weak test shipped in the first tests commit and was fixed in the build commit, so the "tests red, then build" order is slightly muddied.
2. **The first full gate had 2 failures the diff caused.** `noHardcodedStyle.test.ts` read `#495` in file-header comments as a hex colour. Changed to "issue 495".
3. **The refresh tests were wrong the first time.** They checked the cached query's `isInvalidated` flag. It clears at once because the mounted settings read refetches, so the check could never fail. They now spy on `invalidateQueries`. Items 1 to 3 were fixed in the build commit, after the tests commit.
4. **The `<Buckets />` mount was unpinned (found by test-guard).** Deleting the line left the suite green. Fixed in 52f9b95 with one test in `Settings.test.tsx`, shown red with the mount removed. This is a real miss: the implementer pinned everything about the component and nothing about its being mounted.
5. **The implementer's first run took about 40 minutes of wall clock**, part of it waiting on its own background gate runs.
6. **Reviewer finding, not blocking and not fixed:** a failed refetch after a successful save replaces the whole section with "could not be loaded". With data present, TanStack v5 still reports `isError`. `SettingsForm.tsx` and `AccountRoles.tsx` do the same, and both are outside the fence. To be filed as one Housekeeping follow-up (Spawned-by #495, Missed-by none).

## Root causes

- **A test figure was taken from the brief without being checked against the failure it was meant to catch (items 1, 3).** Both the 33.33 fixture and the `isInvalidated` check looked right and could not fail. The tests commit was shown red only because nothing was built, not because each assertion could fail for its stated reason. The implementer's mutation pass caught both. Without a check that each assertion fails against the wrong implementation, "red because unbuilt" proves little.
- **A tests-first commit has no way to show that a mount is covered (item 4).** The component tests render the component directly, so the section being missing from the screen is invisible to them. Test-guard caught it, which is its job. Whether the implementer's brief named the mount is not clear from the record.
- **A repo test treats any `#` followed by 3 to 6 digits in a comment as a colour (item 2).** This is a tool quirk. The house convention of writing `#NNN` in file headers collides with it. It has now cost one gate run.
- **Item 5: unclear.** The record shows part of the time was waiting on the implementer's own background gate runs, but not how much.

## What worked, keep it

- **The implementer's mutation pass.** It found the 33.33 problem, which a read of the tests would not have.
- **Reviewer mutations.** 6 mutations, all turned tests red, and there were no fixes.
- **Test-guard catching the unpinned mount** and the fix being shown red with the mount removed.
- **Using the existing string-based `parsePercentField`** rather than a new parser. Money stayed out of floats.
- **No client-side account filter.** The server's list is the single source of who is taggable, so the client cannot drift from it (this follows #519's retro).
- **Staying inside the fence** and sending the out-of-fence error-state pattern to a follow-up instead of folding it in.
- **Brand-checker passing** with only duplicated class strings noted.

## Surfaced, not absorbed

- `BUCKET_LABELS` lives in a Settings file, and the Overview card lane (#494) needs the same five names. Someone should move it to a shared place; that is a new export, so it is not this PR's call.
- `Buckets.tsx` type-imports `BucketAccountRow` and `BucketsSettingsResponse` from `server/db/buckets-settings.ts`, as `client/apis/bucketsSettings.ts` already does. Type-only, but it crosses the client/server line. Worth deciding whether these types belong in `models/`.
- `noHardcodedStyle.test.ts` trips on any `#` plus 3 to 6 digits in a comment (item 2).
- The failed-refetch behaviour in item 6, as one follow-up covering three files.

## Recommended changes

1. **Fixtures for "does not divide evenly" should be named in the brief as values that break a float multiply (33.3, 16.65), not 33.33.** Artifact: the prd-06 handoff or the issue text for the next percent-input issue. Low cost. First occurrence, so correct the figure where it is written and do not encode a general rule yet.
2. **Narrow the `noHardcodedStyle.test.ts` hex rule so a `#` followed by digits in a comment is not a colour, or document "write issue NNN in comments".** Artifact: `client/**/noHardcodedStyle.test.ts` or `docs/testing.md`. First occurrence in this record; it is a one-line change either way, and I would do the test fix since it removes the trap rather than asking people to remember it.
3. **Any issue that adds a component to an existing screen should list "a test in the screen's test file that the component is mounted" in its Done-when.** Artifact: the issue template. First occurrence; hold it until it repeats, since test-guard caught it this time.
4. **File the Housekeeping follow-up for the failed-refetch state** across `Buckets.tsx`, `SettingsForm.tsx` and `AccountRoles.tsx`.

## Highest-leverage next step

Decide where `BUCKET_LABELS` lives before #494 starts, so the Overview card lane does not copy it.

## Open items for the PR body

- Gear 3 as stamped; no shift; no fence exceptions.
- Reviewer: 6 mutations red, no fixes, one non-blocking finding. Brand-checker: pass with notes. Test-guard: mount unpinned, fixed in 52f9b95.
- Gate green on the final tree: tsc, lint, 194 files / 7036 tests.

## Baseline narratives

### narrative_code_type

A Settings UI section in React: five percentage inputs with a running total and a save, plus a per-account bucket picker, mounted once in the Settings screen. Gear 3.

### narrative_built

`Buckets.tsx` turns five percent fields into basis points with the existing string-based `parsePercentField`. It shows the running total and "x% short of / over 100%". Save is enabled only when every field is valid, the total is 10000 and something changed, and the submit handler checks the same. `BucketsAccounts.tsx` has a picker for each account the server returns, with no client filter. A refused tag shows beside its row and the picker reverts. Both saves invalidate `bucketsSettings.all` and `buckets.all`. One mount line in `index.tsx`. 5 files, +820, all inside the fence; the suite ended at 194 files and 7036 tests.

### narrative_how

Tests were committed first (red because nothing was built), then the build, then one review fix. The implementer checked its own tests by mutating the code. The reviewer ran 6 mutations, all turning tests red, and asked for no fixes. Test-guard found the section's mount in the Settings screen was not covered, and one test was added and shown red with the mount removed. Brand-checker passed with notes about duplicated class strings. Gate green on the final tree.

### narrative_wrong

The brief's "does not divide evenly" figure, 33.33, multiplies to exactly 3333 in JS, so a test using only it stayed green against a float multiply-and-truncate; the implementer caught it by mutating, and the tests now use 33.3 and 16.65. The refresh tests first checked `isInvalidated`, which clears at once because the mounted read refetches, so they now spy on `invalidateQueries`. `noHardcodedStyle.test.ts` read `#495` in file headers as a hex colour and failed the first gate run. The `<Buckets />` mount was unpinned until test-guard found it. A failed refetch after a successful save replaces the section with "could not be loaded"; the same pattern is in `SettingsForm.tsx` and `AccountRoles.tsx`, outside the fence, to be filed as a Housekeeping follow-up. The implementer's first run took long, partly waiting on its own gate runs.
