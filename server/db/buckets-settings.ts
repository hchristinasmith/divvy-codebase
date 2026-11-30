import type { Knex } from 'knex'

import {
  BASIS_POINTS_TOTAL,
  BUCKETS,
  assertPercentages,
  type Bucket,
  type BucketPercentages,
  type IncomeVerdict,
} from '../../shared/income-buckets.ts'
import connection from './connection.ts'

// The income-buckets settings module (prd-06 wave 2, issues #493, #519):
// writes the five percentages, an account's bucket tag and a row's income
// verdict, and reads back what Settings shows (the saved percentages and
// each taggable account's tag). The route is ../routes/buckets-settings.ts;
// the week's figures are read by ./buckets.ts.
//
// - Percentages (prd-06 Ruling 1): `bucket_targets`, one row per bucket.
//   Saved only as a whole set that names every bucket and nothing else,
//   each an integer from 0 to `BASIS_POINTS_TOTAL`, totalling exactly
//   `BASIS_POINTS_TOTAL` (`assertPercentages`, the rule the split itself
//   checks), and written in one transaction: every row or none.
// - Account tag (prd-06 Ruling 5): `account_buckets`. Only a personal,
//   Akahu-sourced account whose role is not `tax_pot` or `credit_card` can
//   be tagged; no role row is no role, which is allowed. Re-tagging updates
//   the row in place, so its `id` (the lowest id names the bucket's account)
//   is kept. Clearing deletes the row, and is allowed on any account, so a
//   tag left behind by a later role change can still be removed.
// - Verdict (prd-06 Ruling 4): `income_overrides`. Only a settled row can
//   take one: a pending row's id is deleted and reissued every sync, and the
//   ON DELETE RESTRICT key would then make sync throw (see
//   20261130120000_prd06_income_buckets.js). Changing it updates the row in
//   place; clearing deletes it, so "no verdict" has one representation.
// - Settings read (#519): the percentages as saved, or null until a whole
//   set is, and every account the tag write would accept with its bucket.
//   Which accounts those are is decided by `untaggable`, the same function
//   `setAccountBucket` calls, so the list and the write cannot disagree. No
//   balance, account number or Akahu id is read.
//
// Sync never calls this module. Instants are ISO-8601 UTC strings.

type Db = Knex

/** `PUT /accounts/:id`'s body: a bucket, or null to clear the tag. */
export interface SetAccountBucketRequest {
  bucket: Bucket | null
}

/** An account's tag after a write. */
export interface AccountBucketResponse {
  /** `accounts.id` as decimal text. */
  accountId: string
  bucket: Bucket | null
}

/** `PUT /verdicts/:id`'s body: a verdict, or null to clear it. */
export interface SetIncomeVerdictRequest {
  verdict: IncomeVerdict | null
}

/** A row's verdict after a write. */
export interface IncomeVerdictResponse {
  /** `transactions.id` as decimal text. */
  transactionId: string
  verdict: IncomeVerdict | null
}

/** An account Settings can tag, as `GET /` lists it. */
export interface BucketAccountRow {
  /** `accounts.id` as decimal text. */
  id: string
  name: string
  /** Its tag, or null when it has none. */
  bucket: Bucket | null
}

/** `GET /`: what Settings shows for the income buckets. */
export interface BucketsSettingsResponse {
  /** The saved set in basis points, or null until every bucket is saved. */
  percentages: BucketPercentages | null
  /** Every account `PUT /accounts/:id` would tag, in `accounts.id` order. */
  accounts: BucketAccountRow[]
}

/** Why an account cannot take a bucket tag (prd-06 Ruling 5). */
export type UntaggableReason =
  | 'not_akahu'
  | 'not_personal'
  | 'tax_pot'
  | 'credit_card'

// ---------------------------------------------------------------------------
// Percentages
// ---------------------------------------------------------------------------

export type PercentagesResult =
  | { percentages: BucketPercentages }
  | { error: string }

const BUCKET_SET: ReadonlySet<string> = new Set(BUCKETS)

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Checks a `PUT /percentages` body: a JSON object with every bucket as a
 * key and nothing else, each a whole number of basis points from 0 to
 * `BASIS_POINTS_TOTAL`, totalling exactly `BASIS_POINTS_TOTAL`. Nothing is
 * coerced. The error names the first unknown key, then the first missing
 * bucket, then the first bad value, in `BUCKETS` order, then the total.
 */
export function validatePercentages(body: unknown): PercentagesResult {
  if (!isPlainObject(body)) return { error: 'Body must be a JSON object' }
  const unknown = Object.keys(body).find((key) => !BUCKET_SET.has(key))
  if (unknown !== undefined) return { error: `Unknown field: ${unknown}` }
  const missing = BUCKETS.find((bucket) => !(bucket in body))
  if (missing !== undefined) return { error: `Missing field: ${missing}` }

  const percentages = {} as Record<Bucket, number>
  for (const bucket of BUCKETS) {
    const value = body[bucket]
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 0 ||
      value > BASIS_POINTS_TOTAL
    ) {
      return {
        error: `${bucket} must be a whole number of basis points from 0 to ${BASIS_POINTS_TOTAL}`,
      }
    }
    percentages[bucket] = value
  }
  try {
    assertPercentages(percentages)
  } catch (err) {
    if (err instanceof RangeError) return { error: err.message }
    throw err
  }
  return { percentages }
}

/** The saved set, or null when any bucket has no row. */
async function readPercentages(db: Db): Promise<BucketPercentages | null> {
  const rows: { bucket: Bucket; basis_points: number }[] = await db(
    'bucket_targets',
  ).select('bucket', 'basis_points')
  const byBucket = new Map(rows.map((row) => [row.bucket, row.basis_points]))
  const percentages = {} as Record<Bucket, number>
  for (const bucket of BUCKETS) {
    const bp = byBucket.get(bucket)
    if (bp === undefined) return null
    percentages[bucket] = bp
  }
  return percentages
}

/**
 * Writes every bucket's basis points in one transaction and answers the set
 * as stored. Throws a RangeError, and writes nothing, unless `percentages`
 * passes `assertPercentages`.
 */
export async function savePercentages(
  percentages: BucketPercentages,
  now: Date = new Date(),
  db: Db = connection,
): Promise<BucketPercentages> {
  assertPercentages(percentages)
  const updatedAt = now.toISOString()
  return db.transaction(async (trx) => {
    for (const bucket of BUCKETS) {
      await trx('bucket_targets')
        .insert({
          bucket,
          basis_points: percentages[bucket],
          updated_at: updatedAt,
        })
        .onConflict('bucket')
        .merge(['basis_points', 'updated_at'])
    }
    const saved = await readPercentages(trx)
    if (saved === null) throw new Error('bucket_targets is incomplete')
    return saved
  })
}

// ---------------------------------------------------------------------------
// Account tag
// ---------------------------------------------------------------------------

export type AccountBucketResult =
  | AccountBucketResponse
  | 'not_found'
  | { refused: UntaggableReason }

function untaggable(account: {
  source: string
  scope: string
  role: string | null
}): UntaggableReason | null {
  if (account.source !== 'akahu') return 'not_akahu'
  if (account.scope !== 'personal') return 'not_personal'
  if (account.role === 'tax_pot') return 'tax_pot'
  if (account.role === 'credit_card') return 'credit_card'
  return null
}

/**
 * Tags account `accountId` (`accounts.id`) with `bucket`, or clears its tag
 * when `bucket` is null. Answers the tag afterwards, `'not_found'` for no
 * such account, or the reason the account cannot be tagged; nothing is
 * written then. A re-tag keeps the row's id.
 */
export async function setAccountBucket(
  accountId: number,
  bucket: Bucket | null,
  now: Date = new Date(),
  db: Db = connection,
): Promise<AccountBucketResult> {
  return db.transaction(async (trx) => {
    const account:
      | { source: string; scope: string; role: string | null }
      | undefined = await trx('accounts')
      .leftJoin(
        'account_settings',
        'account_settings.account_id',
        'accounts.id',
      )
      .where('accounts.id', accountId)
      .first('accounts.source', 'accounts.scope', 'account_settings.role')
    if (account === undefined) return 'not_found'

    if (bucket === null) {
      await trx('account_buckets').where({ account_id: accountId }).delete()
      return { accountId: String(accountId), bucket: null }
    }

    const reason = untaggable({ ...account, role: account.role ?? null })
    if (reason !== null) return { refused: reason }

    await trx('account_buckets')
      .insert({
        account_id: accountId,
        bucket,
        updated_at: now.toISOString(),
      })
      .onConflict('account_id')
      .merge(['bucket', 'updated_at'])
    return { accountId: String(accountId), bucket }
  })
}

// ---------------------------------------------------------------------------
// Settings read
// ---------------------------------------------------------------------------

/**
 * The saved percentages (null until a whole set is saved) and every account
 * `setAccountBucket` would tag, each with its bucket or null, in
 * `accounts.id` order. Eligibility is `untaggable`'s answer, not a second
 * rule in SQL: the query reads every account and `untaggable` filters.
 */
export async function readBucketsSettings(
  db: Db = connection,
): Promise<BucketsSettingsResponse> {
  const rows: {
    id: number
    name: string
    source: string
    scope: string
    role: string | null
    bucket: Bucket | null
  }[] = await db('accounts')
    .leftJoin(
      'account_settings',
      'account_settings.account_id',
      'accounts.id',
    )
    .leftJoin('account_buckets', 'account_buckets.account_id', 'accounts.id')
    .orderBy('accounts.id')
    .select(
      'accounts.id',
      'accounts.name',
      'accounts.source',
      'accounts.scope',
      'account_settings.role',
      'account_buckets.bucket',
    )
  const accounts = rows
    .filter((row) => untaggable({ ...row, role: row.role ?? null }) === null)
    .map((row) => ({
      id: String(row.id),
      name: row.name,
      bucket: row.bucket ?? null,
    }))
  return { percentages: await readPercentages(db), accounts }
}

// ---------------------------------------------------------------------------
// Verdict
// ---------------------------------------------------------------------------

export type IncomeVerdictResult =
  | IncomeVerdictResponse
  | 'not_found'
  | 'pending'

/**
 * Sets transaction `transactionId`'s verdict, or clears it when `verdict` is
 * null. Answers the verdict afterwards, `'not_found'` for no such row, or
 * `'pending'` for a row that is not settled; nothing is written then.
 */
export async function setIncomeVerdict(
  transactionId: number,
  verdict: IncomeVerdict | null,
  now: Date = new Date(),
  db: Db = connection,
): Promise<IncomeVerdictResult> {
  return db.transaction(async (trx) => {
    const row: { status: string } | undefined = await trx('transactions')
      .where({ id: transactionId })
      .first('status')
    if (row === undefined) return 'not_found'
    if (row.status !== 'settled') return 'pending'

    if (verdict === null) {
      await trx('income_overrides')
        .where({ transaction_id: transactionId })
        .delete()
    } else {
      await trx('income_overrides')
        .insert({
          transaction_id: transactionId,
          verdict,
          updated_at: now.toISOString(),
        })
        .onConflict('transaction_id')
        .merge(['verdict', 'updated_at'])
    }
    return { transactionId: String(transactionId), verdict }
  })
}
