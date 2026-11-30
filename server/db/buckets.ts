import type {
  AccountRole,
  IsoDate,
  RowScope,
  TransactionStatus,
} from '../../shared/contracts.ts'
import type { CategorySource } from '../../models/transactions.ts'
import { effectiveCategory } from '../../shared/drawings.ts'
import { TRANSFER_WINDOW_DAYS } from '../../shared/habits.ts'
import {
  BUCKETS,
  incomeBucketsForWeek,
  type Bucket,
  type BucketAccount,
  type BucketPercentages,
  type BucketTag,
  type BucketTransaction,
  type IncomeBucketsResult,
  type IncomeVerdict,
} from '../../shared/income-buckets.ts'
import { addDaysIso, nzCalendarDate } from '../../shared/nz-dates.ts'
import { lastPayday } from '../../shared/safe-to-spend.ts'
import connection from './connection.ts'
import { loadDrawingIds } from './drawings.ts'
import { getSettings } from './settings.ts'
import { listAccounts } from './synced.ts'

// The income buckets' data module (prd-06, issue #492): the read behind
// GET /api/v1/buckets.
//
// This module does no money arithmetic (prd-06 Ruling 11). It loads rows,
// turns each transaction's instant into Hannah's NZ calendar date, lays
// drawings over each row's category, and hands everything to
// `incomeBucketsForWeek` in shared/income-buckets.ts, whose result it
// returns unchanged. Income, targets, moved, owed and spent are that
// function's alone. Nothing here writes, and nothing here is read by
// safe-to-spend.
//
// Ids. An account is `String(accounts.id)`, the id the Settings panel lists
// accounts by (`listAccountRoles`, ./settings.ts), never its Akahu id, so
// the result's `accountId` and `moveToAccountId` can be matched to a name
// there and no Akahu id reaches a response. A transaction's stored
// `account_id` is its account's Akahu id, so it is mapped to that string
// here. A transaction id is its row id as decimal text.
//
// Rows read:
// - Accounts: every stored Akahu account, both scopes, with its role from
//   `account_settings` (null when it has no role row). Strawb accounts are
//   handed over too; the shared function ignores their rows.
// - Transactions: Akahu rows on those accounts, settled and pending, both
//   signs, from `TRANSFER_WINDOW_DAYS` before the payday week starts, so a
//   transfer leg just before the week still finds its partner. Stored dates
//   are UTC instants and NZ is ahead of UTC, so the stored range starts one
//   day earlier still and the NZ date of each row decides. A row with no
//   date, or no amount, is read too, so it is refused rather than silently
//   left out (as ./spending.ts does).
// - Categories are effective ones: the user's over Akahu's (prd-01 Ruling
//   4) with drawings laid over (prd-02 Ruling 15, `effectiveCategory`).
// - Tags: `account_buckets` rows on stored Akahu accounts. A tag on any
//   other account could never be counted (prd-06 Ruling 5: only an Akahu
//   account may be tagged) and the shared function refuses a tag on an
//   account it was not handed.
// - Percentages: `bucket_targets`, or null unless every bucket has a row
//   (prd-06 Ruling 1: no default split, no partial set).
// - Verdicts: every `income_overrides` row, by transaction id.
// - Drawing ids: `loadDrawingIds`, all-time, as text.
//
// The week is the payday week of `payday_weekday` as the Settings screen
// reads it (`getSettings`): a stored value that fails its rule reads as the
// default there, and here.
//
// Errors the client may see are `BucketsDataError`s with a fixed text. The
// shared modules' RangeError and TypeError, whose messages name ids and
// values, are turned into one of those before leaving here.

/**
 * A failure the route may name to the client. The message is one of a
 * closed set of constant texts, so no stored value can reach a response
 * through it.
 */
export type BucketsDataErrorMessage =
  | 'a transaction is incomplete'
  | 'buckets input invalid'

export class BucketsDataError extends Error {
  constructor(message: BucketsDataErrorMessage) {
    super(message)
    this.name = 'BucketsDataError'
  }
}

type Db = typeof connection

interface BucketsQueryRow {
  id: number
  account_id: string
  date: string | null
  amount_cents: number | null
  status: TransactionStatus
  category: string | null
  category_source: CategorySource
  merchant_id: string | null
  merchant_name: string | null
  description: string | null
  particulars: string | null
  reference: string | null
}

/** Runs shared code, turning its RangeError or TypeError into the fixed text. */
function guard<T>(fn: () => T): T {
  try {
    return fn()
  } catch (err) {
    if (err instanceof RangeError || err instanceof TypeError) {
      throw new BucketsDataError('buckets input invalid')
    }
    throw err
  }
}

/**
 * The drawing ids as text, with the shared matcher's RangeError or
 * TypeError turned into the fixed text.
 */
async function loadDrawings(db: Db): Promise<Set<string>> {
  let ids: Set<number>
  try {
    ids = await loadDrawingIds(db)
  } catch (err) {
    if (err instanceof RangeError || err instanceof TypeError) {
      throw new BucketsDataError('buckets input invalid')
    }
    throw err
  }
  return new Set([...ids].map((id) => String(id)))
}

function nzDate(instant: string | null): IsoDate {
  if (instant === null)
    throw new BucketsDataError('a transaction is incomplete')
  try {
    return nzCalendarDate(new Date(instant))
  } catch {
    throw new BucketsDataError('a transaction is incomplete')
  }
}

/** The saved set, or null unless every bucket has a row. */
function percentagesOf(
  rows: readonly { bucket: string; basis_points: number }[],
): BucketPercentages | null {
  const stored = new Map(rows.map((row) => [row.bucket, row.basis_points]))
  if (!BUCKETS.every((bucket) => stored.has(bucket))) return null
  const at = (bucket: Bucket): number => {
    const bp = stored.get(bucket)
    if (bp === undefined) throw new BucketsDataError('buckets input invalid')
    return bp
  }
  return {
    investments: at('investments'),
    trading: at('trading'),
    spending: at('spending'),
    saving: at('saving'),
    emergency: at('emergency'),
  }
}

/**
 * The payday week's income buckets, exactly as `incomeBucketsForWeek`
 * returned them. Every scope's: the route decides what a scope is shown.
 * Reads only.
 */
export async function readBuckets(
  now: Date = new Date(),
  db: Db = connection,
): Promise<IncomeBucketsResult> {
  const today = guard(() => nzCalendarDate(now))
  const { paydayWeekday } = await getSettings(db)
  const pairFrom = guard(() =>
    addDaysIso(lastPayday(today, paydayWeekday), -TRANSFER_WINDOW_DAYS),
  )
  // A row on NZ date `pairFrom` is stored no earlier than the UTC day before.
  const storedFrom = guard(() => addDaysIso(pairFrom, -1))

  const roleRows: { account_id: number; role: AccountRole }[] = await db(
    'account_settings',
  ).select('account_id', 'role')
  const roleOf = new Map(roleRows.map((row) => [row.account_id, row.role]))

  const accounts: BucketAccount[] = []
  const idOfAkahu = new Map<string, string>()
  for (const account of await listAccounts(db)) {
    const id = String(account.id)
    const scope: RowScope = account.scope
    accounts.push({ id, scope, role: roleOf.get(account.id) ?? null })
    if (account.akahu_id !== null) idOfAkahu.set(account.akahu_id, id)
  }

  const rows: BucketsQueryRow[] = await db('transactions')
    .select(
      'id',
      'account_id',
      'date',
      'amount_cents',
      'status',
      'category',
      'category_source',
      'merchant_id',
      'merchant_name',
      'description',
      'particulars',
      'reference',
    )
    .where({ source: 'akahu' })
    .whereIn('account_id', [...idOfAkahu.keys()])
    .where((q) => q.where('date', '>=', storedFrom).orWhereNull('date'))
    .orderBy('id', 'asc')
  const drawingIds = await loadDrawings(db)

  const transactions: BucketTransaction[] = rows.map((row) => {
    const accountId = idOfAkahu.get(row.account_id)
    if (accountId === undefined || row.amount_cents === null)
      throw new BucketsDataError('a transaction is incomplete')
    const id = String(row.id)
    return {
      id,
      accountId,
      date: nzDate(row.date),
      amountCents: row.amount_cents,
      status: row.status,
      category: effectiveCategory(
        { category: row.category, categorySource: row.category_source },
        drawingIds.has(id),
      ).category,
      merchantId: row.merchant_id,
      merchantName: row.merchant_name,
      description: row.description,
      particulars: row.particulars,
      reference: row.reference,
    }
  })

  const tagRows: { id: number; account_id: number; bucket: Bucket }[] =
    await db('account_buckets as b')
      .join('accounts as a', 'a.id', 'b.account_id')
      .where('a.source', 'akahu')
      .select('b.id', 'b.account_id', 'b.bucket')
      .orderBy('b.id', 'asc')
  const tags: BucketTag[] = tagRows.map((row) => ({
    id: row.id,
    accountId: String(row.account_id),
    bucket: row.bucket,
  }))

  const targetRows: { bucket: string; basis_points: number }[] = await db(
    'bucket_targets',
  ).select('bucket', 'basis_points')

  const verdictRows: { transaction_id: number; verdict: IncomeVerdict }[] =
    await db('income_overrides').select('transaction_id', 'verdict')
  const verdicts = new Map<string, IncomeVerdict>(
    verdictRows.map((row) => [String(row.transaction_id), row.verdict]),
  )

  return guard(() =>
    incomeBucketsForWeek({
      today,
      paydayWeekday,
      accounts,
      transactions,
      tags,
      percentages: percentagesOf(targetRows),
      verdicts,
      drawingIds,
    }),
  )
}
