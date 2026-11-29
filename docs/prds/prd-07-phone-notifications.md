# PRD 07 — Phone notifications for new transactions

> **Status:** drafted 2026-11-30. Blessed by Hannah 2026-11-30. No milestone and no issues exist.

**Kind: specifying (privacy).** This PRD runs long because the part that cannot be fixed after release is what text leaves the tailnet in a push message, and a stranger building it needs that ruled. Hannah's words, 2026-11-30: "i also want to start up a server so that i get this on my phone and get live transaction notifications and how that transaction fits in my budget".

**Prerequisites.** The server deploy, issue #37 (M7, an operator act, never dispatchable to an agent). Its blockers #16, #17, #18, #22, #24, #27 and #32 are closed; #37 itself is open and is wave 0 of this PRD. It is not re-planned here. prd-01 is syncing on that server and prd-02 has landed budgets and the Overview. prd-06 is not required (Ruling 5).

**Territory.** This PRD owns `server/notify/**` (including its routes), one migration for its two tables, `public/sw.js`, `public/manifest.webmanifest` and `client/screens/Settings/Notifications.tsx`. Declared exceptions, each recorded on the PR before the change: one mount line in `server/routes/index.ts`; start and stop lines in `server/index.ts` (the same shape as the agent scheduler, #58); one mount in `client/screens/Settings/index.tsx`; a manifest link in `index.html`; the dependency in `package.json` and its lockfile; one line in `CLAUDE.md`'s Security section naming `VAPID_*`. No wave here enters `server/sync/**` (prd-01; this PRD only polls `sync_runs`), `fly.toml` (no public surface is added), `mcp/**` (prd-03), `server/agents/**` (prd-04), `server/xero/**` (prd-05), or `shared/safe-to-spend.ts`. It consumes `sync_runs`, `transactions`, `accounts`, `listBudgets` (`server/db/budgets.ts`), `loadDrawingIds` (`server/db/drawings.ts`) and `findOwnTransfers` (`shared/habits.ts`).

## What we're building

When the bank shows a new transaction and Divvy's next sync stores it as settled, the server sends a notification to Hannah's phone. Opened, it says the amount, the merchant, the category, and how much of that category's weekly budget is left. The phone has Divvy installed to its home screen. By default the lock screen shows only "New transaction", and the amounts are filled in on the phone from the server over Tailscale. A switch in Settings shows the full text on the lock screen. Only the id of the transaction passes through Apple's or Google's push service. "Live" means within one sync interval (15 minutes today) after the bank settles the row. Pending transactions do not notify.

## Why this first

1. What leaves the tailnet is the part that cannot be undone. A push message passes through a company's servers, and once a build ships text that includes an amount, that text has already left. So the payload is fixed in wave 1, with a test, before any sender exists.
2. The thinnest visible slice is a "Send test notification" button that lands on the phone, then real ones. Nothing here needs a new data source: it reads rows sync already writes.
3. The deploy (#37) is already planned, and Hannah's phone is the one device she has, so push is the first thing that makes the server useful away from her desk.

Rejected alternatives:

- *Webhook receiver*: let Akahu call the server the moment a transaction happens. Rejected for now: it needs a public HTTPS address, which D1, D4 and prd-01 Ruling 7 rule out, and the repo holds no evidence that Akahu offers it. Listed as open question 1.
- *Full text in the push message*: put amount and merchant in the payload. Rejected: the standard encrypts it, but that is not checkable in this repo and cannot be repaired after release; an id costs one fetch (Ruling 1).
- *Notify on pending rows*: Rejected for this iteration (Ruling 3); open question 2.
- *A relay app (Telegram, Pushover, ntfy)*: rejected: a third party reads the content, and D5 already chose web push.
- *Email*: D5 keeps email for the weekly check-in, not for live alerts.

## Evidence

- **The decision exists.** D5 in `docs/decisions.md`: "Web push for alerts ... Works on the phone from a home-screen install; Tailscale issues the HTTPS cert web push needs". prd-01 and prd-02 both list "Web push, alert engine" under "Later PRD (D5)" in their Out of scope tables. Verified.
- **Sync polls every 15 minutes and can be set faster.** `DEFAULT_SYNC_INTERVAL_MS = 900_000`, `MIN_SYNC_INTERVAL_MS = 60_000` and the `SYNC_INTERVAL_MS` variable in `server/sync/scheduler.ts:34-44`. Verified. How often Akahu allows calls is **not verified**.
- **The repo has no evidence for Akahu webhooks.** A search of the repo for "webhook" finds only `docs/audit-2026-10-23.md:118` (about email ingestion) and the lockfile. `docs/akahu-pending-semantics.md` cites Akahu's docs on pending rows, pagination and history only. Whether Akahu offers webhooks to a personal app is **not verified**.
- **A public receiver contradicts the deploy.** `docs/deploy.md` line 85 (`fly deploy --ha=false --no-public-ips`); `scripts/start.sh` refuses to start if `tailscale serve status` shows Funnel on; prd-01 Ruling 7. Verified.
- **A pending row carries no merchant, no category and no stable id.** `docs/akahu-pending-semantics.md` §2 (pending rows are deleted and reinserted on every sync; the settled twin arrives under a new id, "treat them as unrelated"). A settled row is keyed by `akahu_id` and keeps its local id (prd-01 Ruling 1). This is why only settled rows can carry a category, a budget fit and a once-only guarantee. Verified.
- **There is a pattern for a job that follows sync without editing it.** `server/agents/scheduler.ts` header: it polls `sync_runs` for the oldest successful run it has not yet processed, so `server/sync/**` is never edited (prd-04 Ruling 5); `server/index.ts` starts and stops it and waits for it to drain on shutdown. Verified.
- **The budget fit already exists in one place.** `listBudgets(scope, now)` at `server/db/budgets.ts:296` returns each budget's limit, spent and remaining for the current payday week, through `readOverview`; prd-02 Ruling 1 says nothing else re-derives it. Verified.
- **Own-account transfers and drawings can be recognised.** `findOwnTransfers` (`shared/habits.ts`), `loadDrawingIds` (`server/db/drawings.ts`). A leg whose partner has not synced yet cannot be recognised. Verified.
- **Nothing for a phone install exists yet.** There is no `public/` folder, no manifest and no service worker in the repo (`git ls-files` finds none; `index.html` has no manifest link). Vite builds to `dist/public` and `server/server.ts` serves static files from there, so a file in a new root `public/` folder is served at the site root. Verified.
- **No push library is installed.** `package.json` dependencies have no web-push package. Verified.
- **The server is reached over HTTPS on the tailnet.** `scripts/start.sh` runs `tailscale serve --https=443`; `docs/deploy.md` section on MagicDNS and HTTPS certificates. Verified.
- **State-changing routes already refuse cross-site requests.** `fromThisSite` in `server/http.ts`, used by `POST /api/v1/sync/run` in `server/routes/sync.ts`. Verified.
- **The Privacy screen has no outbound-call rows yet.** `client/screens/Privacy/ServerCard.tsx:12` omits them; `:76` is a mount point reserved for prd-05. Push adds an outbound destination. Verified.
- **Not verifiable in this repo, taken from the Web Push standards and platform behaviour:** push payloads are encrypted for the browser (RFC 8291); a VAPID header carries a contact address, the `sub` claim, to the push service (RFC 8292); an iPhone delivers web push only to a site installed to the home screen, and a permission prompt needs a tap. D5 states the home-screen part. Treat each as to be checked in wave 4 on the real phone.

## In scope

- Two tables: `push_subscriptions` (one row per device) and `notification_log` (one row per transaction considered).
- `server/notify/`: the payload type, the detector, the text builder, the sender, the scheduler, and its routes.
- A service worker and manifest so the phone can install Divvy and show the notification.
- A Settings "Notifications" panel: enable, send a test, choose lock-screen detail, list and remove devices.
- The budget-fit line for a spend. The spending-bucket line once prd-06 has landed (wave 5).

## Out of scope

| Item | Goes instead to |
|---|---|
| Akahu webhooks, or any public receiver | Open question 1; needs an amendment to D4 |
| Notifying on pending transactions | Open question 2 |
| Pushing prd-02's alerts (bill due, over budget) as their own messages | The alert engine PRD (D5); the over-budget state appears here only inside a transaction's fit line |
| Weekly check-in email | D5, a later PRD |
| Quiet hours, per-category mute, notification grouping | Later; one burst cap is all this iteration has (Ruling 4) |
| Offline caching or any other service worker job | Not needed; the worker only shows notifications |
| A Privacy-screen line naming the push service | A one-line follow-on in prd-05's reserved mount; the Settings panel says it in the meantime (Ruling 9) |
| A shorter sync interval | A config value Hannah sets (`SYNC_INTERVAL_MS`); no code here |
| A `get_notifications` MCP tool | A prd-03 amendment; the tables are not in the replica allowlist |
| Email or push to anyone but Hannah's devices | Not planned; one user |

## Done when

1. A test notification from Settings reaches the phone from the installed home-screen app. *Not met while* it does not arrive, or arrives only when the app is open.
2. The push payload carries no money data. *Not met while* the bytes handed to the push library, captured in a test, contain any key other than `v`, `kind`, `transactionId` and `count`, a `count` on anything but a summary, or any amount, merchant, description, category, account or balance.
3. A new settled spend after a sync produces exactly one notification. *Not met while* running the same sync again, restarting the server, or two syncs in a row sends it twice, or it sends nothing.
4. The full text agrees with the app. *Not met while* the remaining-budget figure differs by one cent from the Budgets screen for the same category and scope at the same moment, or a category with no budget is shown as having one.
5. Turning notifications on never sends history. *Not met while* any row dated more than 3 NZ days ago is sent, or one sync run sends more than 5 individual messages (a larger batch is one summary message).
6. Pending rows never notify. *Not met while* a pending row sends, or a transaction that was pending and then settled sends twice.
7. With Tailscale off on the phone, a notification still arrives and shows only the generic text (for a summary, the count line of Ruling 1). *Not met while* it fails to show, shows an error, or shows an amount.
8. A dead device does not stop the rest. *Not met while* one subscription the push service reports as gone blocks a send to another, stays in the table, or a send failure appears nowhere (it is logged with the error's class, never its message).
9. Nothing public was added. *Not met while* `fly ips list` shows an address, `fly.toml` gained a service, or the server answers a request from a device not on the tailnet.
10. The lag was measured on a real purchase. *Not met while* no real purchase has been made and timed from the bank showing it to the notification arriving, with `notification_log` and `sync_runs` timestamps recorded in a comment on the wave 4 issue (no amounts or merchants; the repo is public).

Items 2, 3, 4, 5, 6 and 8 are tests (the code does what is written). Items 1, 7, 9 and 10 are commands and a real phone. **Only 10 matters:** she buys something, and the notification that arrives is on time and says what she would have said herself. Whether "live" is soon enough is judged only by her.

## Rulings

## Ruling 1 — A push message carries an id and nothing else (decided here; confirmed by Hannah, 2026-11-30)
The payload is exactly `{ v: 1, kind: 'transaction', transactionId: number }` or `{ v: 1, kind: 'summary', count: number }`. The key set is `v`, `kind`, `transactionId` and `count`, and nothing else; `count` is how many transactions a summary stands for and is not money. No amount, merchant, description, category, account, balance or budget figure goes in any push byte. For a `transaction` message the service worker, woken by the message, asks the server for the text (`GET /api/v1/notify/events/:transactionId`, over the tailnet, same site), sending its own push subscription endpoint in a request header so the server can apply that device's `detail` (Ruling 2), and shows what comes back. A request with no endpoint header, or one the server does not know, is answered at `minimal`. A `summary` message makes no request: the worker shows "N new transactions. Open Divvy." from `count`, at either detail level, because a count of transactions is not money. If that request fails, because the phone is not on the tailnet or is offline, the worker shows the generic text "New transaction. Open Divvy." Why: the push service is a company outside the tailnet. The standard encrypts the payload, but nothing in this repo proves it, and a payload that carried money data could not be recalled after release. With an id only, a failure on the vendor side exposes timing and a device address, not money. Cost: the full text needs the phone to reach the tailnet at that moment, which is not verified (Done-when 7 covers the fallback). Extends to: adding any field to the payload is an amendment to this PRD, and a test fixes the key set.

## Ruling 2 — Lock-screen detail is a per-device switch, and the default is generic (decided here; default confirmed by Hannah, 2026-11-30)
Each `push_subscriptions` row has `detail`: `minimal` (default) shows "Divvy" and "New transaction"; `full` shows the text built by Ruling 5, for example "$12.40 at Kmart, Household. $38.00 left of $50.00 this week." The server builds the text at the level stored for the device that asks (Ruling 1 says how the device is identified); the worker only shows it. The switch lives in the Settings panel and changes only that device. Why: anyone who can see the lock screen sees a `full` notification, and Hannah, who asked for the fit, can turn it on in one tap. The phone's own preview setting still applies on top. Extends to: the setting is not in the `settings` table, so `shared/contracts.ts` is not touched.

## Ruling 3 — Only settled transactions notify, once each (decided here; open question 2)
A pending row has no merchant, no category and no id that survives the next sync, and its settled twin arrives under a new id with nothing linking them (`docs/akahu-pending-semantics.md` §2). Notifying on pending would send a message with no category and no budget fit, then a second for the same purchase. So the first iteration notifies when a row is stored as settled. "Live" is therefore one sync interval after the bank settles it, and how long that takes after a card swipe is **not known** and is what Done-when 10 measures. Each transaction id is notified at most once, recorded in `notification_log` with a unique key, so a restart or a repeated sync cannot resend it.

## Ruling 4 — What counts as new, and what is held back (decided here)
After each successful `sync_runs` row not yet processed (the polling shape of prd-04 Ruling 5), the detector takes settled rows with an id above a cursor. Enabling notifications for the first time sets the cursor to the highest settled id, so history never sends. A row whose NZ date is more than 3 days old is logged `skipped` and never sent, so a long outage or a backfill cannot flood her. At most 5 rows send individually per run; more than that sends one summary message ("N new transactions"). A row is also skipped when its effective category is Drawings, or when it is a leg of a paired own-account transfer. A leg whose partner has not synced yet is notified: that is a known limit. Inflows notify with amount and description only, with no fit line. A skipped row is logged with its reason so nothing disappears silently.

## Ruling 5 — The fit is read, not recomputed, and is built when the phone asks (decided here)
For a spend, the text names the amount, the merchant (or the bank description when there is none), the effective category, and that category's weekly budget remaining from `listBudgets` for the row's scope: "$38.00 left of $50.00 this week", "$6.00 over", or "no budget for Household". An uncategorised row says so. It is built when the worker asks, so it includes the transaction itself and is as current as the Budgets screen; nothing re-derives a budget figure (prd-02 Ruling 1). The text is assembled from a list of line providers in `server/notify/`. The spending-bucket line ("Spending bucket: $210 of $400 this week") is one more provider, added in wave 5 only after prd-06's read function exists. Without prd-06, the notification has the budget line only. This PRD never imports prd-06 code that is not yet on main, so it does not block on it.

## Ruling 6 — The code lives in `server/notify/**`, polls `sync_runs`, and writes only its own tables (decided here)
The scheduler follows `server/agents/scheduler.ts`: unstarted until `server/index.ts` starts it, one pass at a time, stopped and drained on shutdown, a failure logged as fixed text with the error's class and never retried in a loop. It writes only `push_subscriptions` and `notification_log`, never money state; a test in `server/notify/__tests__/` fails if a module there imports a function that writes `transactions`, budgets, bills, goals, settings or accounts. It reads budgets through `server/db/budgets.ts`. It does not edit `server/sync/**`.

## Ruling 7 — VAPID keys are Fly secrets read in one file, and the contact is not Hannah's name (decided here)
`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` are Fly secrets, read only in `server/notify/config.ts`, never logged, never bundled into the client. The public key is served to the client, as it is public by design. The private key is never in a response, a log or the read-only replica. The subject is the contact string the push service receives with every message (per RFC 8292, from the standard, not this repo), so it is an address Hannah makes for the purpose and not her personal one. One issue adds the push library and so the one dependency in the wave (the Node library `web-push` is the likely choice, named from memory and not checked against the registry). The `CLAUDE.md` Security line is the same shape as the `ANTHROPIC_*` line.

## Ruling 8 — A device is a row, and gone devices are removed (decided here)
`push_subscriptions` holds the endpoint and keys the browser gave, a label, `detail`, and created time. Subscribe, list, test and remove are routes behind `fromThisSite`. A subscription the push service reports as gone is deleted on that answer. The endpoint and keys can be used to push to the device by anyone holding the VAPID private key, so the table is never in the replica allowlist. A send failure is logged as fixed text; one failing device never stops the others.

## Ruling 9 — Notifications are turned on from an installed home-screen app, by a tap (D5)
The service worker is registered, and permission asked, only when Hannah taps "Enable notifications" in the Settings panel, so there is no edit to `client/index.tsx`. The panel says plainly what leaves the tailnet: that a push service run by the phone's maker receives a message with an id, never an amount, and that the text is fetched from this server. It says when the page is not running installed. The worker does no caching.

## Ruling 10 — "Live" is whatever the sync interval is, and this PRD changes nothing about it (decided here; open question 1)
No code in this PRD changes how often sync runs, and no public address is added. Hannah can shorten the interval with `SYNC_INTERVAL_MS` (60 seconds is the floor). Whether to do so, and whether Akahu would allow it, is not decided here.

## Sequencing

Waves are **layers**: issues in a wave are fenced apart and built in parallel; one PR per wave. This is how prd-01 to prd-05 define a wave. Where a route belongs to a wave 2 issue, it is built behind the placeholder router from wave 1, so each lane edits only its own file, as prd-02's barrel did.

**Wave 0 — operator acts (not dispatchable):**
- Deploy the server: issue #37 (M7).
- Generate a VAPID key pair and set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` as Fly secrets. Make an address for the subject that is not her personal one.
- Confirm the tailnet certificate is issued and the phone reaches `https://divvy.<tailnet>.ts.net` (`docs/deploy.md`).
- Done 2026-11-30: Hannah confirmed Rulings 1 and 2 and the `minimal` default (open questions 1 and 3).

**Wave 1 — the keystone (contracts, additive):**
- `prd07 w1: a push message is a typed id-only payload with a test that fixes its keys` — creates `server/notify/contracts.ts` and its test (payload, text, detail levels).
- `prd07 w1: push subscriptions and the notification log exist as tables` — creates the migration; schema-reviewed.
- `prd07 w1: the push library is installed and VAPID is read in one place` — creates `server/notify/config.ts`, `server/notify/routes/index.ts`, and the stub route files `server/notify/routes/events.ts` and `server/notify/routes/subscriptions.ts`, each mounted and answering 501, so each wave 2 lane edits only its own route file; adds the dependency and the `CLAUDE.md` line; one mount line in the barrel. The only dependency-adding issue.

**Wave 2 — behaviour (parallel):**
- `prd07 w2: new settled transactions are found once, without a flood` — creates the detector and its database access (cursor, age guard, burst cap, skips).
- `prd07 w2: a transaction's notification text is built from it and its budget` — creates the text builder and its line providers; fills in the stub `routes/events.ts`.
- `prd07 w2: devices can subscribe, be listed and removed, and a test push can be sent` — creates the sender; fills in the stub `routes/subscriptions.ts`; prunes gone devices.

**Wave 3 — the visible slice (parallel):**
- `prd07 w3: the scheduler sends a push for each new settled transaction after a sync` — creates `server/notify/scheduler.ts`; start and stop lines in `server/index.ts` (declared).
- `prd07 w3: the phone installs Divvy and its service worker shows the notification` — creates `public/sw.js` and `public/manifest.webmanifest`; the manifest link in `index.html` (declared).
- `prd07 w3: Settings can enable notifications, send a test and choose the lock-screen detail` — creates `client/screens/Settings/Notifications.tsx`; one mount in Settings (declared).

**Wave 4 — acceptance:**
- `prd07 w4: a real purchase notified Hannah's phone and the lag was measured` — operator-run: Done-when 1, 7, 9 and 10.

**Wave 5 — joins prd-06 (starts only once prd06 w2 has landed):**
- `prd07 w5: the notification names the spending bucket` — creates the bucket line provider in `server/notify/`.

Unfiled work implied, described not numbered: the Privacy-screen outbound line; pending notifications if ruled; a runbook for rotating the VAPID keys, which invalidates every subscription.

## Open questions that block this

1. Does Hannah accept Ruling 1 and 2 as they stand: only an id leaves the tailnet, and the lock screen is generic unless she flips the switch, falling back to generic whenever the phone cannot reach the tailnet? It is the part that cannot be changed after release. Open, not ruled. Confirm at blessing. — ANSWERED (Hannah, 2026-11-30): yes. Rulings 1 and 2 stand as written.

**Not blocking, deliberately open:**

2. Should a pending transaction notify? Option A, settled only (this PRD): complete and once-only, but late by however long the bank takes to settle a row. Option B, notify on pending with amount and the bank's description and no category, then suppress the settled twin by matching amount, account and date: earlier, but the match is a guess, so a failure is a double notice or a missed one. Open, not ruled.
3. Which lock-screen default does she want? The build has a per-device switch either way; the default is a value. Open, not ruled. — ANSWERED (Hannah, 2026-11-30): generic (`minimal`), as Ruling 2 has it.
4. What does "live" need to mean? Option A, polling, with a shorter `SYNC_INTERVAL_MS`: no code and no public surface; costs more Akahu calls, and Akahu's limits are not verified. Option B, a webhook from Akahu: soonest, but needs a public HTTPS receiver, which D1, D4 and prd-01 Ruling 7 rule out (it would need an amendment to D4 or a separate public relay), and the repo has no evidence Akahu offers it to a personal app. Check Akahu's docs before anyone asks for B. Open, not ruled.
5. Whether the Overview alerts (bill due, over budget) should also push. Not needed: they are the alert engine PRD. Open, not ruled.

## The one risk worth watching

The payload growing. "Just the amount" in the push message, or a figure added so the lock screen is useful when the phone is off the tailnet, each looks small and each sends money data through a company's servers for good. Hold the key set in Ruling 1 as a contract with a test, changed only by amending this PRD. The second risk is scope drifting into the alert engine, which would turn a transaction notice into a general notification system with its own rules.
