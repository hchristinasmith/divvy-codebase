# PRD 06 — Income buckets

> **Status:** drafted 2026-11-30 from Hannah's decisions of that day. Blessed by Hannah 2026-11-30. No milestone and no issues exist.

**Kind: specifying (money).** This PRD runs long because "what counts as income" is a money rule that nothing in the repo defines, and a stranger building it needs each edge ruled. Hannah's words, 2026-11-30: "i want the app to hold a certain budget in % of my income for each of investments, trading, spending, saving, emergency"; "it should be able to track categories from transactions and show on dashboard what money i need to move to what account"; "if it looks like someone is paying me back/refunding me this shouldnt be count as income".

**Prerequisites.** Waves 1 to 3 need only code already on main. Wave 4 (acceptance on a real week) needs prd-01 deployed with data syncing (issue #37 is the operator act that closes it). prd-02 has landed the Overview, Settings, account roles and drawings (Ruling 15). The own-account transfer pairing (`findOwnTransfers`, #431) is on main. prd-03, prd-04 and prd-05 are not required.

**Territory.** This PRD owns `shared/income-buckets.ts` (a new file in prd-02's `shared/`), one migration for its three tables, `server/db/buckets.ts`, its routes in `server/routes/`, `client/screens/Overview/BucketsCard.tsx` and `client/screens/Settings/Buckets*.tsx`. Declared exceptions, each recorded on the PR before the change: one mount line in `server/routes/index.ts` per route file, one mount in `client/screens/Overview/index.tsx`, one mount in `client/screens/Settings/index.tsx`. No wave here enters `shared/safe-to-spend.ts` or `shared/safe-to-spend-inputs.ts` (prd-02 Rulings 1 and 2 stand), `shared/contracts.ts`, `server/sync/**` (prd-01), `mcp/**` (prd-03), `server/agents/**` (prd-04) or `server/xero/**` (prd-05). It consumes `accounts`, `account_settings`, `transactions`, `loadDrawingIds` (`server/db/drawings.ts`), `findOwnTransfers` (`shared/habits.ts`), `countsAsSpending` (`shared/spending.ts`) and `lastPayday` (`shared/safe-to-spend.ts`).

## What we're building

Each week Divvy adds up the money that landed in your personal accounts: drawings from Strawb and any other pay. Refunds and paybacks are left out. It splits that total by five percentages you set, one each for investments, trading, spending, saving and emergency. The Overview then shows, per bucket, what the week's share is, how much has already been moved there, and a plain instruction such as "Move $120.00 to Savings" for what is still owed. You tag each personal account with a bucket once, in Settings, and a transfer into a tagged account counts toward its bucket by itself. Divvy only shows this. It never moves money and it does not change safe-to-spend.

## Why this first

1. What counts as income is the part that cannot be fixed after release. Hannah moves real money on the instruction, so a wrong income figure produces a wrong transfer. The income rule, its refund exclusion and its override are therefore the first things built and the most tested.
2. The thinnest visible slice is one card on the Overview and one panel in Settings, fed by the rows already synced. Nothing new is fetched from the bank.
3. Safe-to-spend is the number she trusts. Leaving it alone keeps this iteration from touching the formula every other screen and the advisor read.

Rejected alternatives:

- *Typed income*: a weekly figure Hannah types. Rejected by Hannah (2026-11-30): income is measured from bank rows.
- *Buckets by category*: each bucket owns a set of transaction categories. Rejected by Hannah (2026-11-30): tracking is by bank account. Categories feed only the spending bucket's "spent" (Ruling 8).
- *Spending bucket caps safe-to-spend*: rejected for this iteration by Hannah (2026-11-30); see Out of scope.
- *A seventh "tax" bucket*: not asked for. Tax stays prd-02's separate hold (Ruling 10).

## Evidence

- **Drawings are already detected, and they are income by structure.** `findDrawingIds` in `shared/drawings.ts` pairs a `strawb` outflow with a `personal` inflow of the same cents, the inflow landing from 1 day before to 3 days after (`DRAWING_DAYS_BEFORE`, `DRAWING_DAYS_AFTER`); `loadDrawingIds` in `server/db/drawings.ts` loads them all-time. Verified.
- **Payday is one weekday every week.** prd-02 Ruling 9 (Hannah's is Tuesday); `lastPayday`, `nextPayday` in `shared/safe-to-spend.ts`; setting `payday_weekday` in `server/db/settings.ts`. On payday itself the last payday is today. Verified.
- **Transfers between her own accounts are already paired.** `findOwnTransfers` in `shared/habits.ts` pairs an outflow and an inflow of equal cents on different accounts within `TRANSFER_WINDOW_DAYS = 2`; `transferLegsInView` runs it over non-drawing rows only, so a drawing half cannot take another row's partner. Both legs must be synced, so a transfer to an account Akahu cannot see has no partner. Verified.
- **Spending already leaves out drawings and transfer legs, and money in never offsets it.** `shared/spending.ts` header and `countsAsSpending`; prd-02 Ruling 2 (`budgetSpentCents`: effective-category outflow, settled and pending, since the last payday). Verified.
- **A role is about liquidity, one per account, and cannot be empty.** `account_settings` in `server/db/migrations/20261025120000_prd02_budgets_bills_goals_roles_dismissals.js` has `account_id` unique and `role` NOT NULL with four values (`AccountRole` in `shared/contracts.ts:53`: `current`, `savings`, `tax_pot`, `credit_card`). The migration comment says "no row means no role". `safeToSpend` reads the role to decide what is liquid, so changing the role enum touches the formula. Verified.
- **The settings route validates one key at a time.** `validateSettingsPatch` in `server/db/settings.ts` accepts a partial body and checks each field alone, so a rule that five values sum to 100 cannot be held there. Verified.
- **A synced inflow carries a type, an optional merchant, bank text and Akahu's category.** `SettledTransaction` in `server/sync/types.ts` (`type`, `merchant`, `meta.particulars`, `meta.reference`, `meta.other_account`, `akahu_category`). In the recorded fixture `server/sync/__fixtures__/akahu-transactions.json`, a pay row is type `CREDIT` with no merchant, and a bakery refund is a positive `EFTPOS` row with a merchant and a spending category on a card account. The fixture ids are synthetic (`nzfcc_fixture…`), so real BNZ `type` and merchant values are **not verified**.
- **The category taxonomy in the repo has no income group.** `data/cats.js` has ten groups (Appearance, Education, Food, Health, Household, Housing, Lifestyle, Professional Services, Transport, Utilities), none for income or transfers; the fixture's "Salary" and "Transfers" categories are invented. So a category is not a usable income test. Whether Akahu sends an income category in production is **not verified**.
- **Pending rows cannot carry a verdict.** `docs/akahu-pending-semantics.md` §2: a pending row has no id, no merchant and no category, and its local id is deleted and reissued on the next sync. A settled row keeps its id (`akahu_id` upsert, prd-01 Ruling 1).
- **Sync must never write the user's column.** prd-01 Ruling 4; `category_corrections` is the existing user-owned table sync does not touch. Verified.
- **The personal tax hold is a typed amount, not a rate.** `personalTaxOwedCents` in `shared/safe-to-spend.ts`, prd-02 Ruling 11. No personal tax rate exists anywhere in settings. Verified.
- **Divvy cannot move money.** prd-02 Ruling 5. Verified.
- **The MCP tool list is fixed at seven.** prd-03 Ruling 1: "any new tool is a new PRD amendment, not a code change"; prd-03 Ruling 2: the read-only replica drops every non-allowlisted table, so this PRD's tables are invisible to it. Verified.
- **The Overview and Settings are cards that take a new card.** `client/screens/Overview/index.tsx` (`SpendingCard`, `TaxCard`), `client/screens/Settings/AccountRoles.tsx`. The handoff hides the Personal card in Strawb scope (`docs/design/handoff.md`, scope toggle section). Verified.

## In scope

- Three tables: `bucket_targets` (five rows), `account_buckets` (an account's bucket tag), `income_overrides` (Hannah's per-row verdicts).
- `shared/income-buckets.ts`: the income test, the refund test, the split with exact rounding, moved and owed, all pure on integer cents, with a fixed test table.
- A read route returning the week's income, targets, moved, owed, spent and the counted inflows; write routes for the five percentages, the account tags and the override.
- The Overview card, and the Settings panel for percentages and tags.

## Out of scope

| Item | Goes instead to |
|---|---|
| Spending bucket capping safe-to-spend, or any change to the safe-to-spend formula | A later amendment to prd-02 Ruling 2; Hannah ruled show-only (2026-11-30) |
| Divvy moving money, or a "done" button that claims it did | Never; prd-02 Ruling 5 |
| Splitting Strawb revenue | Hannah ruled personal only (2026-11-30) |
| Hand-entered balances for an account Akahu cannot see | Not chosen (Hannah, 2026-11-30) |
| Marking an outflow as "moved to an account Divvy cannot see" | Open question below; until ruled it counts as spent (Ruling 8) |
| Tax taken before the split | Open question below; needs a personal tax rate setting |
| Categories feeding the other four buckets | A later PRD; only spending's "spent" uses categories here |
| A `get_buckets` MCP tool | A prd-03 amendment; the tool list is fixed |
| Per-week history, charts, streaks of bucket targets met | Later; this card shows only the current week |
| Pending inflows counting as income | Later; a pending row has no id to hold an override |
| A bucket per Strawb account, tax-pot accounts or credit cards | Refused by Ruling 5 |

## Done when

1. The weekly split is exact. *Not met while* the five targets for any income figure in the test table fail to sum to that income to the cent, or the same inputs in a different row order give a different split.
2. Percentages must total 100. *Not met while* the server saves five percentages that do not total 10000 basis points, or saves fewer than five, or saves some of a set and not the rest.
3. Income is measured from rows and matches Hannah's own arithmetic. For one real week, the income the card shows equals what she adds up from her bank app for pay and drawings, to the cent. *Not met while* a refund, a payback, or a transfer between her own accounts is in the total, or a drawing or pay is missing from it.
4. A row can be overridden both ways and the verdict survives sync. *Not met while* a "not income" row is counted after the next sync, a forced "income" row is dropped after it, or a sync run writes any of the three new tables.
5. Moved follows the bank. *Not met while* a transfer into a tagged account does not raise that bucket's net placement by its amount on the next read (moved is net placement shown no lower than 0, Ruling 6), a transfer between two accounts tagged to the same bucket changes that bucket's net placement, a repayment to a credit card lowers any bucket, or one row is counted twice.
6. The instruction names an account and an amount. *Not met while* a bucket with a tagged account and money still owed shows no "Move $X to <account>" line, the line names an account that is not tagged to that bucket, or Divvy offers any control that moves money.
7. An unseen account is shown honestly. *Not met while* a bucket with no tagged account shows a moved figure, an owed figure, or "$0 moved".
8. Safe-to-spend is unchanged. *Not met while* any figure from `safeToSpend` for the same inputs differs before and after this PRD, or `git diff` shows an edit to `shared/safe-to-spend.ts` or `shared/safe-to-spend-inputs.ts`.
9. Strawb scope hides the card, and All and Personal show the same personal figures. *Not met while* a Strawb row changes any figure on the card.

Items 1, 2, 4, 5, 8 and 9 are tests (the code does what is written). Items 3, 6 and 7 need a real-data check. **Only 3 matters:** the income figure is what Hannah would call her income, with the paybacks she knows about left out. Whether the refund rule is right is judged only by her, on her own week.

## Rulings

## Ruling 1 — Five fixed buckets, percentages stored in basis points and saved as one set (Hannah, 2026-11-30, with the sum rule added here)
The buckets are `investments`, `trading`, `spending`, `saving`, `emergency`, in that fixed order, which is also the tie-break order in Ruling 7. Each has a percentage Hannah sets, stored as integer basis points in `bucket_targets` (one row per bucket). The five must total exactly 10000. A bucket may be 0. They are written by one request that carries all five and checks the total, in one database transaction, never key by key. Until a set has been saved the card shows "Set your percentages" and no figures; no default split is invented. Why: Hannah chose the five buckets and the percentage-of-income shape. The total-100 rule is added so that the targets can be exactly the income (Ruling 7) with no "unallocated" remainder to explain, and the settings route cannot hold it because it validates one key at a time (`validateSettingsPatch`). Extends to: the Settings panel edits all five and shows the running total.

## Ruling 2 — Income is settled money landing in personal accounts this payday week, found by structure, not by category (Hannah, 2026-11-30; definition made exact here)
The week runs from `lastPayday(today, payday_weekday)` through today, in NZ calendar dates, so it is the same week budgets use (prd-02 Ruling 9). A row counts as income only when all of these hold:
- its account's `scope` is `personal` and its role is not `credit_card`;
- it is settled (a pending row is ignored; see Evidence);
- its amount is greater than zero;
- it is not a leg of an own-account transfer, found by `findOwnTransfers` over the week's personal non-drawing rows plus the `TRANSFER_WINDOW_DAYS` before the week starts, so a Friday transfer posting on Monday still finds its partner;
- it is not a refund or payback (Ruling 3);
- it has no `not_income` override (Ruling 4).
A forced `income` override beats the transfer and refund tests but never the first three conditions. The week's income is the sum of counted rows in integer cents.
This states the two cases precisely. A drawing arriving in a personal account is income: the Strawb outflow is not a personal row, and the personal inflow is excluded from the pairing first (as `transferLegsInView` does) so nothing can pair it away. A transfer between two personal accounts is not income: both legs are personal rows of equal cents within the window, so they pair, and both drop out of income. They count as a bucket move instead (Ruling 6). A Strawb-to-personal transfer that the drawing match did not take counts as income, because nothing in the data says otherwise; Hannah can override it.
Why: the category is no income test (Evidence), and the structural facts needed (scope, sign, status, pairing) are all already in the database. Extends to: the income figure grows as pay lands during the week, so a target can rise mid-week and the card says "so far this week". Nothing about income is stored; it is computed on every read.
Amended 2026-11-30, Hannah, #510: an outflow on a `credit_card` account never pairs with an inflow on a non-card account, so a card purchase of the same cents as pay leaves the pay counted as income and the purchase counted as spent. A card repayment (out of a non-card account, into the card) still pairs, and Ruling 6's rule that a paired leg out to a card is not subtracted stands. Known limits: the Overview's spending card (`shared/spending.ts`) still pairs such a purchase with the pay, so on that one case it and the buckets card differ despite Ruling 8's "same rule" until #521 is ruled; and with two or more credit cards a card-to-card transfer can lose its inflow to a repayment-shaped outflow (#520).

## Ruling 3 — A refund or payback is detected by two thin signals, and the rest is left to the override
A positive row that would otherwise count is treated as a refund or payback when either holds:
- it carries a merchant (`merchant_id` or `merchant_name` present). A shop paying back is a merchant row; in the fixture a pay row has none;
- its description, `meta.particulars` or `meta.reference` contains a word from a fixed hint list, a named constant in `shared/income-buckets.ts` with tests: `refund`, `reversal`, `reimburse`, `payback`, `pay back`, `repay`. The match is case-insensitive and in code only, never passed to a model (the text is written by the payer; prd-04 treats such fields as untrusted, `docs/prds/prd-04-background-agents.md:21`).
A friend's plain bank transfer with none of these is indistinguishable from pay in the synced data, so it counts as income until Hannah marks it. The card therefore lists every counted inflow of the week with a "Not income" control, so a miss is one tap and visible. Why: this is the thinnest rule that uses only fields the sync already stores. A rule that matched a refund to an earlier purchase would need the purchase history and still miss a friend's transfer. The risk is the merchant signal: if real BNZ pay rows carry a merchant, pay would be excluded as a refund. The forced `income` override recovers it, and Done-when 3 on a real week is what catches it. The signal stays only if that check passes. Extends to: the hint list is a constant changed by amending this PRD.
Amended 2026-11-30, Hannah, #511: a row in the drawing-id set (`loadDrawingIds`) skips this test, so a drawing is income whatever merchant or reference the bank attaches. A `not_income` verdict still removes it.

## Ruling 4 — A per-row verdict lives in its own table and sync never touches it
`income_overrides` holds one row per transaction id: the verdict `income` or `not_income` and when. It is written only by the override route. Sync writes only Akahu-owned fields (prd-01 Ruling 4), and this is a separate table, so a sync cannot revert it. Only a settled row can take a verdict. Known limit: Akahu occasionally deletes and reissues a settled transaction under a new id (`docs/akahu-pending-semantics.md` §2, open in prd-01); an override does not follow the new id. Why a table and not a category: a category feeds budgets and spending, and "not income" is not a spending category.

## Ruling 5 — A bucket is a tag beside the role, not a role (decided here, not chosen by Hannah)
`account_buckets` has one row per tagged account (`account_id` unique, `bucket`). It sits beside `account_settings`, not as a new column on it and not derived from `role`. Why: `role` answers "is this money liquid", it is NOT NULL, and `safeToSpend` branches on it, so adding bucket meanings to it would change the formula's inputs. Role does not determine bucket either: a `savings` account may be saving, emergency or investments, and a `current` account may be spending or trading. A column on `account_settings` would also force a role onto an account that only needs a tag. Many accounts may share a bucket; one account has at most one. When a bucket has several tagged accounts, the "Move $X to <account>" line names the one tagged earliest (lowest `account_buckets` id), so the instruction is always one account and does not change between reads (decided in the review of #488). Only a personal-scope, Akahu-sourced account whose role is not `tax_pot` or `credit_card` can be tagged: the route refuses the rest. A transfer into a tax pot or a card therefore counts for no bucket. The tag is set once in Settings, beside the role.

## Ruling 6 — Moved is the week's net placement into a bucket's tagged accounts (decided here; confirmed by Hannah, 2026-11-30)
For each bucket, net placement is the sum over its tagged accounts, over settled rows since the last payday, of: counted income landing in the account, plus paired own-account transfer legs coming in, minus paired transfer legs going out. Each row is counted once: a paired inflow leg that Hannah has forced to `income` (Ruling 2) is counted as income and not again as a transfer leg in; its partner outflow is still a leg out of its own account. A paired leg going out to a `credit_card` account is not subtracted: paying the card settles spending that Ruling 8 already counted, so it must not produce a "Move $X to Spending" line (decided in the review of #488, not chosen by Hannah). Net placement may be negative. Moved, the figure the card shows, is `max(0, net placement)`. Purchases and fees are not netted; they are spent. A transfer between two accounts of the same bucket nets to zero. A transfer to an untagged account that is not a credit card lowers the source bucket and raises nothing.
Why: if pay lands in the account tagged "spending", then everything that lands there is already in that bucket, and what Hannah later moves out to savings is no longer there. Counting only transfers in would show spending as untouched while it holds the whole week's pay, and counting only income would never show savings moved. The consequence she should expect: until she has moved money out, the spending bucket reads above its target by the amount that belongs elsewhere, and the card says so ("$X above target"). Owed is `max(0, target − moved)` for every bucket, using moved as shown (never below 0). Hannah confirmed this rule on 2026-11-30 (open question 1).

## Ruling 7 — Targets are split by largest remainder, so they equal income exactly (decided here)
Let income be `I` cents and a bucket's share `bp`. Each bucket's base is `floor(I × bp / 10000)` computed in integers, with the remainder `I × bp mod 10000` kept. The cents left over after summing the bases (always fewer than five) go one each to the buckets with the largest remainders; equal remainders go in the fixed bucket order of Ruling 1. The five targets then sum to `I` exactly. A zero income gives five zero targets. `I × bp` must be a safe integer or the function throws, so the sum is never silently wrong. Why: five independent roundings can drift by a few cents, and a money app should not show a split that is short or over.

## Ruling 8 — The spending bucket's "spent" comes from categorised outflow under the budgets' rules (Hannah, 2026-11-30; rule made exact here)
Spent is the week's personal outflow since the last payday, settled and pending, that `countsAsSpending` (not Drawings) and is not a leg of an own-account transfer, the same two tests `shared/spending.ts` uses, so it applies the same rule as the Overview's spending card, over the payday week where that card uses the month. It can differ from the sum of the budgets' spent: `budgetSpentCents` (`shared/safe-to-spend.ts`) leaves out Drawings but does not drop own-transfer legs, and this PRD does not change that. A spend on a credit card counts, as in prd-02 Ruling 2. Uncategorised outflow counts in the total and is shown as its own "of which uncategorised" figure, so the number is not flattered. Only the spending bucket shows spent; the other four show target, moved and owed. Known limit: money sent to an account Divvy cannot see has no partner, so it counts as spent here and in budgets today. Open question 2 asks how Hannah wants that handled; until ruled it is a stated limit, not a silent one.

## Ruling 9 — A bucket with no tagged account shows its target and says it is not tracked (Hannah, 2026-11-30: hand entry not chosen)
For a bucket with no tagged account, for example a trading platform Akahu cannot read, the card shows the week's target and the text "Not tracked: no account tagged". It shows no moved figure, no owed figure and no instruction, because Divvy cannot know whether the money was moved and a permanent "$X owed" would be false. The target is still the amount Hannah should move. Why: a moved of $0 would claim she did nothing.

## Ruling 10 — The five percentages are of gross counted income, and tax stays separate (decided here; open question 3 remains)
The split is of the income in Ruling 2 with nothing taken out first. The personal tax hold stays prd-02's typed amount against a personal tax pot (`personalTaxOwedCents`, Ruling 11), and a transfer into a tax-pot account is a transfer to no bucket (Ruling 5). Why: the code has no personal tax rate to take tax out with, and Hannah named five buckets, none for tax. Extends to: if she wants tax set aside first, that is one subtraction before the split plus a new setting, and it needs its own ruling.

## Ruling 11 — This is show only, computed on the server, and displayed without client sums (Hannah, 2026-11-30)
Safe-to-spend and its formula are unchanged (prd-02 Rulings 1 and 2). `shared/income-buckets.ts` is a pure function on integer cents with a fixed test table, in `shared/` as money math is (`CLAUDE.md`); the server loads rows and calls it; the client displays what it returns. It imports `lastPayday` and the date helpers from `shared/safe-to-spend.ts` and edits nothing there. Write routes carry the same cross-site guard as `POST /api/v1/sync/run` (`fromThisSite` in `server/http.ts`). The card is hidden in Strawb scope. No MCP tool is added (prd-03 Ruling 1).

## Sequencing

Waves are **layers**: issues in a wave are fenced apart and built in parallel; one PR per wave. This is how prd-01 to prd-05 define a wave.

**Wave 0 — operator acts (not dispatchable):**
- Done 2026-11-30: Hannah confirmed Ruling 6 (open question 1) and blessed the PRD, Rulings 3 and 7 included.
- Decide the five percentages and which personal account takes which bucket. These are entered in Settings once wave 3 has landed; deciding them early lets wave 4 run the same day.
- Look at one real recent week in the bank app and write down, for yourself, the pay and drawings that landed and any paybacks, to compare against in wave 4. Nothing about this goes in the repository (it is public).

**Wave 1 — the keystone (contracts, additive):**
- `prd06 w1: the weekly split is one pure function with a fixed test table` — creates `shared/income-buckets.ts` and its test: the income test, the refund test and hint list, the largest-remainder split, moved and owed, spent, and the response types.
- `prd06 w1: bucket percentages, account tags and income overrides exist as tables` — creates the migration; schema-reviewed.

**Wave 2 — behaviour (parallel):**
- `prd06 w2: GET /buckets returns the week's income, targets, moved, owed and spent from synced rows` — creates `server/db/buckets.ts` and `server/routes/buckets.ts`; one mount line in the barrel.
- `prd06 w2: the five percentages, account tags and income verdicts can be saved` — creates the write module and `server/routes/buckets-settings.ts`; the total-100 and taggable-account checks; one mount line in the barrel (a trivial merge beside the first issue's line).

**Wave 3 — the visible slice (parallel):**
- `prd06 w3: the Overview shows each bucket's target, moved and what to move where, and the income behind it` — creates `client/screens/Overview/BucketsCard.tsx` including the counted-inflow list and its "Not income" control; mounts it in the Overview (declared).
- `prd06 w3: Settings sets the five percentages and tags each personal account` — creates `client/screens/Settings/Buckets*.tsx`; mounts it in Settings (declared).

**Wave 4 — acceptance:**
- `prd06 w4: one real week's income and instructions were compared with the bank app` — operator-run: Done-when 3, 6 and 7.

Unfiled work implied, described not numbered: a way to mark an outflow as a move to an unseen account (open question 2); tax taken before the split (open question 3); a spending-bucket cap, if ever ruled; a `get_buckets` tool by amending prd-03.

## Open questions that block this

1. Is Ruling 6 (moved as net placement, so the account where pay lands reads above target until money is moved out) what Hannah wants the card to say? It decides what every moved figure means. Open, not ruled. Confirm at blessing. — ANSWERED (Hannah, 2026-11-30): yes. Ruling 6 stands as written.

**Not blocking, deliberately open:**

2. Her trading platform and likely her investments sit outside Akahu, so money sent there counts as spent in the spending bucket and in budgets (Ruling 8). Should an outflow be markable as "moved to an account Divvy cannot see", and under what name? Not needed to build the card; it makes the spending figure wrong by the amounts she sends, which she should expect until ruled. Open, not ruled.
3. Does she want tax set aside before the five-way split? If yes this needs a personal tax rate setting and a new ruling. Not blocking: Ruling 10 builds on gross income, and the change would be one subtraction. Open, not ruled.
4. On which day do her drawings usually land relative to Tuesday? A drawing that lands the day before payday counts in the week that ends, not the one that starts, so a new week can show no income for a day or two. This does not change the build. It only changes how early in the week the card is useful. Open, not ruled.
5. Whether the five percentages ever change week to week (a different split for a lean week). Not needed: one saved set applies to every week. Open, not ruled.

## The one risk worth watching

Scope expansion into enforcement. A cap from the spending bucket, a "mark as moved" button, or a change to safe-to-spend all sound small and each reaches the formula the whole app and the advisor trust. Hold the line at show only. The second risk is the refund rule failing quietly: if it excludes real pay or counts a payback, every target is off by that amount and she moves the wrong sum. That is why the counted inflows are listed on the card with an override, and why Done-when 3 is judged on a real week by Hannah, not by the tests.
