// Income buckets: the one definition of the week's income, its split by
// Hannah's percentages, and what has been moved to each bucket (prd-06,
// issue #490). The buckets route (prd-06 wave 2) loads rows and calls
// `incomeBucketsForWeek`; the Overview card and the Settings panel (wave 3)
// display what it returns, with no client sum (prd-06 Ruling 11). Nothing
// else re-derives income, a target, moved, owed or spent.
//
// - Buckets (prd-06 Ruling 1): `BUCKETS`, in a fixed order that is also the
//   split's tie-break order. Percentages are integer basis points that total
//   `BASIS_POINTS_TOTAL`; until a set is saved the result is
//   `percentages_not_set` and carries no figure. No default split exists.
// - The week (prd-06 Ruling 2): `lastPayday(today, paydayWeekday)` through
//   today, NZ calendar dates, the same week budgets use (prd-02 Ruling 9).
// - Income (prd-06 Ruling 2): a row counts when it is on a personal account
//   whose role is not `credit_card`, is settled, is money in, is dated in the
//   week, and then either has a forced `income` verdict, or is not a leg of
//   an own-account transfer, is not a refund or payback, and has no
//   `not_income` verdict. A forced `income` verdict beats the transfer and
//   refund tests and never the account, status, sign or week tests.
// - Own-account transfers: `findOwnTransfers` (./habits.ts), reused, over
//   the personal rows dated from `TRANSFER_WINDOW_DAYS` before the week
//   starts through today, settled and pending, with drawings dropped first
//   (as `transferLegsInView` and `transferLegIdsInView` do), so a drawing
//   half can never be paired away or take another row's partner. A row is a
//   drawing when its id is in `drawingIds` or its effective category is
//   Drawings (`countsAsSpending` says no). An outflow on a `credit_card`
//   account never pairs with an inflow on a non-card account (prd-06
//   Ruling 2, amended #510): the pool is paired first without card
//   outflows, then card outflows are paired with the card inflows still
//   free. So a card purchase of the same cents as pay leaves the pay income
//   and is itself spent, and cannot take a real transfer's inflow; a card
//   repayment (non-card out, card in) still pairs.
// - Refund or payback (prd-06 Ruling 3): `isRefundOrPayback`, a merchant on
//   the row or a `REFUND_HINTS` word in its bank text. Case-insensitive, in
//   code only; the text is the payer's and is never handed to a model. A row
//   whose id is in `drawingIds` skips this test (amended #511), so a matched
//   drawing is income unless it has a `not_income` verdict.
// - Split (prd-06 Ruling 7): `splitIncome`, largest remainder, so the
//   targets sum to the income to the cent.
// - Moved (prd-06 Ruling 6): per bucket, the week's net placement into its
//   tagged accounts over settled rows; moved is `max(0, net)`, owed is
//   `max(0, target − moved)`. A bucket with no tagged account is
//   `not_tracked` and carries no moved or owed (prd-06 Ruling 9).
// - Spent (prd-06 Ruling 8): the spending bucket's spent, with the
//   uncategorised part beside it.
//
// Pure: no database, clock or environment. Money is integer cents (M1 #8),
// summed with `sumCents`. The same inputs in any row order give the same
// result: lists are ordered by date then id, and the pairing is
// `findOwnTransfers`, which never reads input order.

import {
  ACCOUNT_ROLES,
  type AccountRole,
  type Cents,
  type IsoDate,
  type RowScope,
  type TransactionStatus,
} from './contracts.ts'
import {
  TRANSFER_WINDOW_DAYS,
  findOwnTransfers,
  type HabitTransaction,
} from './habits.ts'
import { sumCents } from './money.ts'
import { addDaysIso, parseIsoDate } from './nz-dates.ts'
import { lastPayday } from './safe-to-spend.ts'
import { countsAsSpending, type SpendingTransaction } from './spending.ts'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** The buckets, in the fixed order of prd-06 Ruling 1. */
export const BUCKETS = [
  'investments',
  'trading',
  'spending',
  'saving',
  'emergency',
] as const

export type Bucket = (typeof BUCKETS)[number]

/** The bucket percentages total exactly this many basis points: 100%. */
export const BASIS_POINTS_TOTAL = 10_000

/**
 * The words that mark an inflow as a refund or payback (prd-06 Ruling 3).
 * Matched case-insensitively, as a substring, against the description,
 * particulars and reference. Changed only by amending prd-06 Ruling 3.
 */
export const REFUND_HINTS: readonly string[] = [
  'refund',
  'reversal',
  'reimburse',
  'payback',
  'pay back',
  'repay',
]

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** Hannah's per-row verdict (prd-06 Ruling 4). */
export type IncomeVerdict = 'income' | 'not_income'

/** Basis points per bucket; every bucket present, totalling 10000. */
export type BucketPercentages = Readonly<Record<Bucket, number>>

export interface BucketAccount {
  id: string
  scope: RowScope
  /** Null when the account has no role row. */
  role: AccountRole | null
}

export interface BucketTransaction {
  /** `transactions.id` as decimal text: digits, no leading zero, unique. */
  id: string
  /** Must be one of the input accounts' `id`; its scope is the account's. */
  accountId: string
  /** The NZ calendar date, `YYYY-MM-DD`. */
  date: IsoDate
  /** Signed: negative is money out. */
  amountCents: Cents
  status: TransactionStatus
  /**
   * The effective category: the user's over Akahu's (prd-01 Ruling 4), with
   * drawings laid over (`effectiveCategory`, ./drawings.ts). Null when none.
   */
  category: string | null
  merchantId: string | null
  merchantName: string | null
  description: string | null
  /** `meta.particulars`. */
  particulars: string | null
  /** `meta.reference`. */
  reference: string | null
}

/** One `account_buckets` row (prd-06 Ruling 5). */
export interface BucketTag {
  /** `account_buckets.id`: the lowest of a bucket's tags names its account. */
  id: number
  accountId: string
  bucket: Bucket
}

export interface IncomeBucketsInput {
  /** Hannah's NZ calendar date. */
  today: IsoDate
  /** 0 (Sunday) to 6 (Saturday), as `lastPayday` takes it. */
  paydayWeekday: number
  /** Every account the rows and tags name. */
  accounts: readonly BucketAccount[]
  /**
   * At least every row dated from `TRANSFER_WINDOW_DAYS` before the week
   * starts through today. Rows outside that span, and Strawb rows, are
   * checked and otherwise ignored.
   */
  transactions: readonly BucketTransaction[]
  tags: readonly BucketTag[]
  /** Null until a set has been saved (prd-06 Ruling 1). */
  percentages: BucketPercentages | null
  /** Transaction id to verdict. A verdict on a pending row is ignored. */
  verdicts: ReadonlyMap<string, IncomeVerdict>
  /** Ids of both halves of every matched drawing (`loadDrawingIds`). */
  drawingIds: ReadonlySet<string>
}

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

/** A row counted in the week's income, listed with a "Not income" control. */
export interface CountedInflow {
  transactionId: string
  accountId: string
  date: IsoDate
  amountCents: Cents
  description: string | null
  /** True when it counts only because Hannah forced it to `income`. */
  forced: boolean
}

/** Why a settled personal inflow in the week is not income. */
export type InflowExclusion =
  | 'not_income_verdict'
  | 'own_transfer'
  | 'refund_or_payback'

/**
 * A settled inflow of the week on a personal account that is not a credit
 * card, which would be income but for `reason`; listed so it can be forced
 * to `income` (prd-06 Ruling 4: both ways).
 */
export interface ExcludedInflow {
  transactionId: string
  accountId: string
  date: IsoDate
  amountCents: Cents
  description: string | null
  reason: InflowExclusion
}

/** A bucket with at least one tagged account Divvy can read. */
export interface TrackedBucketLine {
  bucket: Bucket
  basisPoints: number
  targetCents: Cents
  tracking: 'tracked'
  /** The bucket's earliest-tagged account: the "Move $X to" line names it. */
  moveToAccountId: string
  /** The week's net placement; may be negative (prd-06 Ruling 6). */
  netPlacementCents: Cents
  /** `max(0, netPlacementCents)`. */
  movedCents: Cents
  /** `max(0, targetCents − movedCents)`. */
  owedCents: Cents
  /** `max(0, movedCents − targetCents)`: "$X above target". */
  aboveTargetCents: Cents
}

/**
 * A bucket with no tagged account: its target, and nothing that claims to
 * know what was moved (prd-06 Ruling 9).
 */
export interface UntrackedBucketLine {
  bucket: Bucket
  basisPoints: number
  targetCents: Cents
  tracking: 'not_tracked'
}

export type BucketLine = TrackedBucketLine | UntrackedBucketLine

/** The spending bucket's spent (prd-06 Ruling 8). */
export interface SpendingBucketSpent {
  spentCents: Cents
  /** The part of `spentCents` with no category. */
  uncategorisedCents: Cents
}

export interface IncomeBucketsReady {
  state: 'ready'
  /** The last payday: the week's first day. */
  weekStart: IsoDate
  /** The week so far runs through this date. */
  today: IsoDate
  /** The week's income so far: the sum of `countedInflows`. */
  incomeSoFarCents: Cents
  /** Every bucket, in `BUCKETS` order; targets sum to the income. */
  buckets: BucketLine[]
  spending: SpendingBucketSpent
  /** Ordered by date, then id. */
  countedInflows: CountedInflow[]
  /** Ordered by date, then id. */
  excludedInflows: ExcludedInflow[]
}

/** No percentages saved yet: "Set your percentages", and no figures. */
export interface IncomeBucketsNotSet {
  state: 'percentages_not_set'
  weekStart: IsoDate
  today: IsoDate
}

export type IncomeBucketsResult = IncomeBucketsReady | IncomeBucketsNotSet

// ---------------------------------------------------------------------------
// Refund or payback
// ---------------------------------------------------------------------------

function present(value: string | null): boolean {
  return value !== null && value.trim() !== ''
}

function hasHint(text: string | null): boolean {
  if (text === null) return false
  const folded = text.toLowerCase().replace(/\s+/g, ' ')
  return REFUND_HINTS.some((hint) => folded.includes(hint))
}

/**
 * Whether an inflow looks like a refund or payback (prd-06 Ruling 3): it
 * carries a merchant (id or name, not blank), or its description,
 * particulars or reference contains a `REFUND_HINTS` word, ignoring case
 * and with runs of whitespace read as one space.
 */
export function isRefundOrPayback(
  row: Pick<
    BucketTransaction,
    'merchantId' | 'merchantName' | 'description' | 'particulars' | 'reference'
  >,
): boolean {
  if (present(row.merchantId) || present(row.merchantName)) return true
  return (
    hasHint(row.description) ||
    hasHint(row.particulars) ||
    hasHint(row.reference)
  )
}

// ---------------------------------------------------------------------------
// Split
// ---------------------------------------------------------------------------

export function assertPercentages(percentages: BucketPercentages): void {
  const keys = Object.keys(percentages)
  const known: readonly string[] = BUCKETS
  if (
    keys.length !== BUCKETS.length ||
    !keys.every((key) => known.includes(key))
  ) {
    throw new RangeError('percentages must name every bucket and nothing else')
  }
  for (const bucket of BUCKETS) {
    const bp = percentages[bucket]
    if (!Number.isInteger(bp) || bp < 0 || bp > BASIS_POINTS_TOTAL) {
      throw new RangeError(
        `basis points of ${bucket} must be a whole number from 0 to ${BASIS_POINTS_TOTAL}, got ${bp}`,
      )
    }
  }
  const total = BUCKETS.reduce((sum, bucket) => sum + percentages[bucket], 0)
  if (total !== BASIS_POINTS_TOTAL) {
    throw new RangeError(
      `bucket basis points must total ${BASIS_POINTS_TOTAL}, got ${total}`,
    )
  }
}

/**
 * The week's income split into the buckets' targets by largest remainder
 * (prd-06 Ruling 7). Each base is `floor(I × bp / 10000)` in integers; the
 * cents left over go one each to the largest remainders, equal remainders
 * in `BUCKETS` order. The targets sum to `incomeCents` exactly; a bucket of
 * 0 basis points never gets a cent. Throws a RangeError when `I × bp` is
 * past the safe integers rather than rounding it.
 */
export function splitIncome(
  incomeCents: Cents,
  percentages: BucketPercentages,
): Record<Bucket, Cents> {
  if (!Number.isSafeInteger(incomeCents) || incomeCents < 0) {
    throw new RangeError(
      `incomeCents must be a whole, non-negative number of cents, got ${incomeCents}`,
    )
  }
  assertPercentages(percentages)
  const parts = BUCKETS.map((bucket, order) => {
    const product = incomeCents * percentages[bucket]
    if (!Number.isSafeInteger(product)) {
      throw new RangeError(
        `income × basis points of ${bucket} is past the safe integers`,
      )
    }
    const remainder = product % BASIS_POINTS_TOTAL
    return {
      bucket,
      order,
      base: (product - remainder) / BASIS_POINTS_TOTAL,
      remainder,
    }
  })
  let leftover = incomeCents - sumCents(parts.map((p) => p.base))
  const byRemainder = [...parts].sort(
    (a, b) => b.remainder - a.remainder || a.order - b.order,
  )
  const extra = new Set<Bucket>()
  for (const part of byRemainder) {
    if (leftover === 0) break
    extra.add(part.bucket)
    leftover -= 1
  }
  const targets = {} as Record<Bucket, Cents>
  for (const part of parts) {
    targets[part.bucket] = part.base + (extra.has(part.bucket) ? 1 : 0)
  }
  return targets
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

const ROW_ID = /^[1-9]\d*$/

function assertDate(value: IsoDate, what: string): void {
  try {
    parseIsoDate(value)
  } catch {
    throw new RangeError(`${what} must be a YYYY-MM-DD calendar date`)
  }
}

function textOrNull(value: string | null, what: string): void {
  if (value !== null && typeof value !== 'string') {
    throw new TypeError(`${what} must be text or null`)
  }
}

function checkAccounts(
  accounts: readonly BucketAccount[],
): Map<string, BucketAccount> {
  const byId = new Map<string, BucketAccount>()
  for (const a of accounts) {
    if (typeof a.id !== 'string')
      throw new TypeError('an account id must be text')
    if (byId.has(a.id)) throw new RangeError(`account "${a.id}" appears twice`)
    if (a.scope !== 'personal' && a.scope !== 'strawb') {
      throw new RangeError(
        `scope of account "${a.id}" must be personal or strawb`,
      )
    }
    if (a.role !== null && !ACCOUNT_ROLES.includes(a.role)) {
      throw new RangeError(`role of account "${a.id}" is not a role`)
    }
    byId.set(a.id, a)
  }
  return byId
}

function checkTransactions(
  transactions: readonly BucketTransaction[],
  accounts: ReadonlyMap<string, BucketAccount>,
): Map<string, BucketTransaction> {
  const byId = new Map<string, BucketTransaction>()
  transactions.forEach((tx, index) => {
    if (typeof tx.id !== 'string' || !ROW_ID.test(tx.id)) {
      throw new RangeError(
        `id of transaction ${index} must be a positive integer as text`,
      )
    }
    if (byId.has(tx.id)) {
      throw new RangeError(`id of transaction ${index} appears twice`)
    }
    if (!accounts.has(tx.accountId)) {
      throw new RangeError(`transaction ${index} is on an unknown account`)
    }
    assertDate(tx.date, `date of transaction ${index}`)
    if (!Number.isSafeInteger(tx.amountCents)) {
      throw new TypeError(
        `amountCents of transaction ${index} must be an integer number of cents`,
      )
    }
    if (tx.status !== 'settled' && tx.status !== 'pending') {
      throw new RangeError(
        `status of transaction ${index} must be settled or pending`,
      )
    }
    textOrNull(tx.category, `category of transaction ${index}`)
    textOrNull(tx.merchantId, `merchantId of transaction ${index}`)
    textOrNull(tx.merchantName, `merchantName of transaction ${index}`)
    textOrNull(tx.description, `description of transaction ${index}`)
    textOrNull(tx.particulars, `particulars of transaction ${index}`)
    textOrNull(tx.reference, `reference of transaction ${index}`)
    byId.set(tx.id, tx)
  })
  return byId
}

/**
 * A tag only an account prd-06 Ruling 5 lets be tagged can carry: personal,
 * not a tax pot, not a credit card. The write route refuses the rest; a tag
 * left on an account whose role changed since is not counted.
 */
function taggable(account: BucketAccount): boolean {
  return (
    account.scope === 'personal' &&
    account.role !== 'tax_pot' &&
    account.role !== 'credit_card'
  )
}

/** Each bucket's taggable accounts, earliest tag first. */
function checkTags(
  tags: readonly BucketTag[],
  accounts: ReadonlyMap<string, BucketAccount>,
): Map<Bucket, string[]> {
  const known: readonly string[] = BUCKETS
  const tagIds = new Set<number>()
  const tagged = new Set<string>()
  for (const tag of tags) {
    if (!Number.isSafeInteger(tag.id) || tag.id < 1) {
      throw new RangeError('a tag id must be a positive whole number')
    }
    if (tagIds.has(tag.id)) throw new RangeError(`tag ${tag.id} appears twice`)
    tagIds.add(tag.id)
    if (!known.includes(tag.bucket)) {
      throw new RangeError(`tag ${tag.id} names no bucket`)
    }
    if (!accounts.has(tag.accountId)) {
      throw new RangeError(`tag ${tag.id} is on an unknown account`)
    }
    if (tagged.has(tag.accountId)) {
      throw new RangeError(`account "${tag.accountId}" is tagged twice`)
    }
    tagged.add(tag.accountId)
  }
  const byBucket = new Map<Bucket, string[]>()
  const ordered = [...tags].sort((a, b) => a.id - b.id)
  for (const tag of ordered) {
    const account = accounts.get(tag.accountId)
    if (account === undefined || !taggable(account)) continue
    const list = byBucket.get(tag.bucket)
    if (list === undefined) byBucket.set(tag.bucket, [tag.accountId])
    else list.push(tag.accountId)
  }
  return byBucket
}

function checkVerdicts(verdicts: ReadonlyMap<string, IncomeVerdict>): void {
  for (const [id, verdict] of verdicts) {
    if (verdict !== 'income' && verdict !== 'not_income') {
      throw new RangeError(
        `the verdict on transaction "${id}" is not a verdict`,
      )
    }
  }
}

// ---------------------------------------------------------------------------
// The week
// ---------------------------------------------------------------------------

/** Ids compare as the integers they spell. */
function compareIds(a: string, b: string): number {
  if (a.length !== b.length) return a.length - b.length
  return a < b ? -1 : a > b ? 1 : 0
}

function byDateThenId(
  a: { date: IsoDate; transactionId: string },
  b: { date: IsoDate; transactionId: string },
): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  return compareIds(a.transactionId, b.transactionId)
}

function asSpending(
  tx: BucketTransaction,
  scope: RowScope,
): SpendingTransaction {
  return {
    id: tx.id,
    accountId: tx.accountId,
    scope,
    date: tx.date,
    amountCents: tx.amountCents,
    status: tx.status,
    category: tx.category,
  }
}

/**
 * The week's income, its split, moved and owed per bucket, and the spending
 * bucket's spent. See the header for each rule. A bad input is a RangeError
 * or a TypeError, checked in full whether or not percentages are set.
 */
export function incomeBucketsForWeek(
  input: IncomeBucketsInput,
): IncomeBucketsResult {
  const { today } = input
  const weekStart = lastPayday(today, input.paydayWeekday)
  const pairFrom = addDaysIso(weekStart, -TRANSFER_WINDOW_DAYS)
  if (input.percentages !== null) assertPercentages(input.percentages)
  const accounts = checkAccounts(input.accounts)
  const rows = checkTransactions(input.transactions, accounts)
  const tagged = checkTags(input.tags, accounts)
  checkVerdicts(input.verdicts)

  const accountOf = (tx: BucketTransaction): BucketAccount => {
    const account = accounts.get(tx.accountId)
    if (account === undefined) throw new RangeError('unknown account')
    return account
  }
  const isPersonal = (tx: BucketTransaction): boolean =>
    accountOf(tx).scope === 'personal'
  // ISO dates compare correctly as strings.
  const inWeek = (tx: BucketTransaction): boolean =>
    tx.date >= weekStart && tx.date <= today

  // Own-account transfers: personal rows only, drawings dropped first.
  const pool: HabitTransaction[] = []
  for (const tx of rows.values()) {
    if (!isPersonal(tx)) continue
    if (tx.date < pairFrom || tx.date > today) continue
    if (input.drawingIds.has(tx.id)) continue
    if (!countsAsSpending(asSpending(tx, 'personal'))) continue
    pool.push({
      id: tx.id,
      accountId: tx.accountId,
      date: tx.date,
      amountCents: tx.amountCents,
      status: tx.status,
      balanceCents: null,
      category: tx.category,
    })
  }
  // A card outflow never pairs with a non-card inflow (prd-06 Ruling 2,
  // amended #510). Pass one pairs the pool without card outflows, so a card
  // purchase cannot take an inflow from its real partner; pass two pairs the
  // card outflows only with card inflows pass one left free.
  const onCard = (row: HabitTransaction): boolean =>
    accounts.get(row.accountId)?.role === 'credit_card'
  const cardOut = (row: HabitTransaction): boolean =>
    row.amountCents < 0 && onCard(row)
  const partnerOf = findOwnTransfers(pool.filter((row) => !cardOut(row)))
  const cardPairs = findOwnTransfers(
    pool.filter(
      (row) =>
        cardOut(row) ||
        (row.amountCents > 0 && onCard(row) && !partnerOf.has(row.id)),
    ),
  )
  for (const [id, partnerId] of cardPairs) partnerOf.set(id, partnerId)

  // Income (prd-06 Ruling 2).
  const counted: CountedInflow[] = []
  const excluded: ExcludedInflow[] = []
  for (const tx of rows.values()) {
    const account = accountOf(tx)
    if (account.scope !== 'personal' || account.role === 'credit_card') continue
    if (tx.status !== 'settled') continue
    if (tx.amountCents <= 0) continue
    if (!inWeek(tx)) continue
    const verdict = input.verdicts.get(tx.id)
    const line = {
      transactionId: tx.id,
      accountId: tx.accountId,
      date: tx.date,
      amountCents: tx.amountCents,
      description: tx.description,
    }
    let reason: InflowExclusion | null = null
    if (verdict === 'not_income') reason = 'not_income_verdict'
    else if (verdict !== 'income') {
      if (partnerOf.has(tx.id)) reason = 'own_transfer'
      // A matched drawing skips the refund test (prd-06 Ruling 3, amended
      // #511): it is income whatever merchant or hint word the bank attaches.
      else if (!input.drawingIds.has(tx.id) && isRefundOrPayback(tx)) {
        reason = 'refund_or_payback'
      }
    }
    if (reason === null) counted.push({ ...line, forced: verdict === 'income' })
    else excluded.push({ ...line, reason })
  }
  counted.sort(byDateThenId)
  excluded.sort(byDateThenId)
  const incomeSoFarCents = sumCents(counted.map((c) => c.amountCents))
  const countedIds = new Set(counted.map((c) => c.transactionId))

  // Net placement per account (prd-06 Ruling 6), settled rows of the week.
  const netOf = new Map<string, Cents[]>()
  for (const tx of rows.values()) {
    if (tx.status !== 'settled' || !inWeek(tx) || !isPersonal(tx)) continue
    let placed: Cents
    if (countedIds.has(tx.id)) {
      // Income, counted once: a forced-income leg in is not also a leg in.
      placed = tx.amountCents
    } else {
      const partnerId = partnerOf.get(tx.id)
      if (partnerId === undefined) continue
      if (tx.amountCents > 0) placed = tx.amountCents
      else {
        const partner = rows.get(partnerId)
        // Paying the card settles spending already counted as spent.
        if (
          partner !== undefined &&
          accountOf(partner).role === 'credit_card'
        ) {
          continue
        }
        placed = tx.amountCents
      }
    }
    const list = netOf.get(tx.accountId)
    if (list === undefined) netOf.set(tx.accountId, [placed])
    else list.push(placed)
  }

  // Spent (prd-06 Ruling 8): settled and pending outflow of the week.
  const spent: Cents[] = []
  const uncategorised: Cents[] = []
  for (const tx of rows.values()) {
    if (!isPersonal(tx) || !inWeek(tx)) continue
    if (tx.amountCents >= 0) continue
    if (!countsAsSpending(asSpending(tx, 'personal'))) continue
    if (partnerOf.has(tx.id)) continue
    spent.push(-tx.amountCents)
    if (tx.category === null) uncategorised.push(-tx.amountCents)
  }

  if (input.percentages === null) {
    return { state: 'percentages_not_set', weekStart, today }
  }
  const percentages = input.percentages
  const targets = splitIncome(incomeSoFarCents, percentages)
  const buckets: BucketLine[] = BUCKETS.map((bucket) => {
    const basisPoints = percentages[bucket]
    const targetCents = targets[bucket]
    const accountIds = tagged.get(bucket)
    if (accountIds === undefined || accountIds.length === 0) {
      return { bucket, basisPoints, targetCents, tracking: 'not_tracked' }
    }
    const netPlacementCents = sumCents(
      accountIds.flatMap((id) => netOf.get(id) ?? []),
    )
    const movedCents = Math.max(0, netPlacementCents)
    return {
      bucket,
      basisPoints,
      targetCents,
      tracking: 'tracked',
      moveToAccountId: accountIds[0],
      netPlacementCents,
      movedCents,
      owedCents: Math.max(0, targetCents - movedCents),
      aboveTargetCents: Math.max(0, movedCents - targetCents),
    }
  })

  return {
    state: 'ready',
    weekStart,
    today,
    incomeSoFarCents,
    buckets,
    spending: {
      spentCents: sumCents(spent),
      uncategorisedCents: sumCents(uncategorised),
    },
    countedInflows: counted,
    excludedInflows: excluded,
  }
}
