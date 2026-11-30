// Income buckets (prd-06, #490): the week's income, its split, moved and
// owed per bucket, and the spending bucket's spent, all from
// `shared/income-buckets.ts`. Every expected figure is worked by hand in the
// comment beside it and written as a literal; none is computed by the code
// under test. Accounts, merchants and amounts are invented, in integer
// cents.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import Path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DRAWINGS_CATEGORY } from '../drawings.ts'
import {
  BASIS_POINTS_TOTAL,
  BUCKETS,
  REFUND_HINTS,
  incomeBucketsForWeek,
  isRefundOrPayback,
  splitIncome,
  type Bucket,
  type BucketAccount,
  type BucketLine,
  type BucketPercentages,
  type BucketTag,
  type BucketTransaction,
  type IncomeBucketsInput,
  type IncomeBucketsReady,
  type IncomeBucketsResult,
  type IncomeVerdict,
  type TrackedBucketLine,
} from '../income-buckets.ts'

const HERE = Path.dirname(fileURLToPath(import.meta.url))
const MODULE_PATH = Path.join(HERE, '..', 'income-buckets.ts')

// Tuesday 24 November 2026 is payday (weekday 2); today is Friday the 27th.
const PAYDAY_TUESDAY = 2
const TODAY = '2026-11-27'
const WEEK_START = '2026-11-24'

const ACCOUNTS: BucketAccount[] = [
  { id: 'acc_everyday', scope: 'personal', role: 'current' },
  { id: 'acc_saver', scope: 'personal', role: 'savings' },
  { id: 'acc_saver_two', scope: 'personal', role: 'savings' },
  { id: 'acc_rainy', scope: 'personal', role: 'savings' },
  { id: 'acc_invest', scope: 'personal', role: 'savings' },
  { id: 'acc_spare', scope: 'personal', role: 'current' },
  { id: 'acc_norole', scope: 'personal', role: null },
  { id: 'acc_card', scope: 'personal', role: 'credit_card' },
  { id: 'acc_pot', scope: 'personal', role: 'tax_pot' },
  { id: 'acc_biz', scope: 'strawb', role: 'current' },
]

// Trading has no tag. Saving has two accounts; the lower tag id (2) is
// saver_two, listed second here so input order cannot be what picks it.
const TAGS: BucketTag[] = [
  { id: 4, accountId: 'acc_saver', bucket: 'saving' },
  { id: 2, accountId: 'acc_saver_two', bucket: 'saving' },
  { id: 3, accountId: 'acc_everyday', bucket: 'spending' },
  { id: 5, accountId: 'acc_rainy', bucket: 'emergency' },
  { id: 1, accountId: 'acc_invest', bucket: 'investments' },
]

// 10% / 10% / 50% / 20% / 10%.
const PERCENTAGES: BucketPercentages = {
  investments: 1000,
  trading: 1000,
  spending: 5000,
  saving: 2000,
  emergency: 1000,
}

let nextId = 100
function tx(fields: Partial<BucketTransaction> = {}): BucketTransaction {
  nextId += 1
  return {
    id: String(nextId),
    accountId: 'acc_everyday',
    date: '2026-11-25',
    amountCents: 10000,
    status: 'settled',
    category: null,
    merchantId: null,
    merchantName: null,
    description: null,
    particulars: null,
    reference: null,
    ...fields,
  }
}

/** An own-account transfer: the out leg on `from`, the in leg on `to`. */
function transfer(
  from: string,
  to: string,
  cents: number,
  fields: { outDate?: string; inDate?: string } = {},
): [BucketTransaction, BucketTransaction] {
  return [
    tx({
      accountId: from,
      amountCents: -cents,
      date: fields.outDate ?? '2026-11-25',
    }),
    tx({
      accountId: to,
      amountCents: cents,
      date: fields.inDate ?? '2026-11-25',
    }),
  ]
}

function input(
  transactions: BucketTransaction[],
  fields: Partial<IncomeBucketsInput> = {},
): IncomeBucketsInput {
  return {
    today: TODAY,
    paydayWeekday: PAYDAY_TUESDAY,
    accounts: ACCOUNTS,
    transactions,
    tags: TAGS,
    percentages: PERCENTAGES,
    verdicts: new Map(),
    drawingIds: new Set(),
    ...fields,
  }
}

function ready(result: IncomeBucketsResult): IncomeBucketsReady {
  if (result.state !== 'ready') throw new Error('expected a ready result')
  return result
}

function run(
  transactions: BucketTransaction[],
  fields: Partial<IncomeBucketsInput> = {},
): IncomeBucketsReady {
  return ready(incomeBucketsForWeek(input(transactions, fields)))
}

function line(result: IncomeBucketsReady, bucket: Bucket): BucketLine {
  const found = result.buckets.find((b) => b.bucket === bucket)
  if (found === undefined) throw new Error(`no line for ${bucket}`)
  return found
}

function tracked(
  result: IncomeBucketsReady,
  bucket: Bucket,
): TrackedBucketLine {
  const found = line(result, bucket)
  if (found.tracking !== 'tracked') throw new Error(`${bucket} is not tracked`)
  return found
}

function net(result: IncomeBucketsReady, bucket: Bucket): number {
  return tracked(result, bucket).netPlacementCents
}

/** Every tracked bucket's net placement, by bucket. */
function nets(result: IncomeBucketsReady): Partial<Record<Bucket, number>> {
  const out: Partial<Record<Bucket, number>> = {}
  for (const b of result.buckets) {
    if (b.tracking === 'tracked') out[b.bucket] = b.netPlacementCents
  }
  return out
}

function countedIds(result: IncomeBucketsReady): string[] {
  return result.countedInflows.map((c) => c.transactionId)
}

function verdicts(
  entries: [BucketTransaction, IncomeVerdict][],
): Map<string, IncomeVerdict> {
  return new Map(entries.map(([row, verdict]) => [row.id, verdict]))
}

// ---------------------------------------------------------------------------
// Constants and the module source
// ---------------------------------------------------------------------------

describe('constants', () => {
  it('holds the buckets of prd-06 Ruling 1 in their fixed order', () => {
    expect([...BUCKETS]).toEqual([
      'investments',
      'trading',
      'spending',
      'saving',
      'emergency',
    ])
    expect(BUCKETS.length).toBe(5)
    expect(BASIS_POINTS_TOTAL).toBe(10_000)
  })

  it('holds exactly the hint words of prd-06 Ruling 3', () => {
    expect([...REFUND_HINTS]).toEqual([
      'refund',
      'reversal',
      'reimburse',
      'payback',
      'pay back',
      'repay',
    ])
  })
})

describe('the module source', () => {
  const source = readFileSync(MODULE_PATH, 'utf8')

  it('writes each hint word once, in REFUND_HINTS', () => {
    for (const hint of REFUND_HINTS) {
      const quoted = new RegExp(`['"\`]${hint}['"\`]`, 'gi')
      expect([...source.matchAll(quoted)].length, hint).toBe(1)
    }
  })

  it('has no copy of a hint word in production code anywhere else', () => {
    const quoted = new RegExp(`['"\`](${REFUND_HINTS.join('|')})['"\`]`, 'i')
    const root = Path.join(HERE, '..', '..')
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '__tests__') continue
        const path = Path.join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (/\.(ts|tsx|js|jsx)$/.test(name) && path !== MODULE_PATH) {
          if (quoted.test(readFileSync(path, 'utf8'))) offenders.push(path)
        }
      }
    }
    for (const top of ['shared', 'server', 'client', 'mcp', 'models']) {
      walk(Path.join(root, top))
    }
    expect(offenders).toEqual([])
  })

  it('imports only shared/ modules, and reads no clock or environment', () => {
    const specifiers = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
      (m) => m[1],
    )
    expect(specifiers).toEqual([
      './contracts.ts',
      './habits.ts',
      './money.ts',
      './nz-dates.ts',
      './safe-to-spend.ts',
      './spending.ts',
    ])
    expect(source).not.toMatch(/process\.env|Date\.now|new Date\(/)
  })

  it('imports lastPayday, findOwnTransfers and countsAsSpending rather than restating them', () => {
    // Any formatting of the import braces; the name must sit inside them.
    const imports = (name: string, from: string): RegExp =>
      new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'${from}'`)
    expect(source).toMatch(imports('lastPayday', '\\./safe-to-spend\\.ts'))
    expect(source).toMatch(imports('findOwnTransfers', '\\./habits\\.ts'))
    expect(source).toMatch(imports('countsAsSpending', '\\./spending\\.ts'))
    expect(source).not.toMatch(
      /function (lastPayday|findOwnTransfers|countsAsSpending)\b/,
    )
  })
})

// ---------------------------------------------------------------------------
// The split (prd-06 Ruling 7)
// ---------------------------------------------------------------------------

function pct(
  investments: number,
  trading: number,
  spending: number,
  saving: number,
  emergency: number,
): BucketPercentages {
  return { investments, trading, spending, saving, emergency }
}

const EVEN = pct(2000, 2000, 2000, 2000, 2000)

// [income, percentages, expected targets in BUCKETS order]
const SPLIT_TABLE: [number, BucketPercentages, number[]][] = [
  // Zero income: a zero target for every bucket.
  [0, PERCENTAGES, [0, 0, 0, 0, 0]],
  // 1 cent, even: remainders all 2000, the tie goes to investments.
  [1, EVEN, [1, 0, 0, 0, 0]],
  // 4 cents, even: remainders all 8000, ties in bucket order.
  [4, EVEN, [1, 1, 1, 1, 0]],
  // 99999 even: bases 19999 (rem 8000) ×5 = 99995; 4 left, bucket order.
  [99999, EVEN, [20000, 20000, 20000, 20000, 19999]],
  // 300000 at the house split: exact, no remainder.
  [300000, PERCENTAGES, [30000, 30000, 150000, 60000, 30000]],
  // 7 at 1000/2500/4000/2500/0: bases 0,1,2,1,0 = 4; rems 7000, 7500,
  // 8000, 7500, 0; 3 left → spending, then trading before saving (tie).
  [7, pct(1000, 2500, 4000, 2500, 0), [0, 2, 3, 2, 0]],
  // 123457 at 1500/500/5000/2000/1000: bases 18518, 6172, 61728, 24691,
  // 12345 = 123454; rems 5500, 8500, 5000, 4000, 7000; 3 left → trading,
  // emergency, investments.
  [
    123457,
    pct(1500, 500, 5000, 2000, 1000),
    [18519, 6173, 61728, 24691, 12346],
  ],
  // 100 at 3333/3333/3334/0/0: bases 33,33,33 = 99; rems 3300, 3300, 3400;
  // 1 left → spending.
  [100, pct(3333, 3333, 3334, 0, 0), [33, 33, 34, 0, 0]],
  // 2 at 3333/3333/3334/0/0: rems 6666, 6666, 6668; 2 left → spending,
  // then investments before trading (tie).
  [2, pct(3333, 3333, 3334, 0, 0), [1, 0, 1, 0, 0]],
  // 1 at 0/0/0/5000/5000: the zero buckets come first in order but have
  // remainder 0; the tie between saving and emergency goes to saving.
  [1, pct(0, 0, 0, 5000, 5000), [0, 0, 0, 1, 0]],
  // All to one bucket.
  [100001, pct(10000, 0, 0, 0, 0), [100001, 0, 0, 0, 0]],
  // A large week: 12345678901 × 2500 = 30864197252500; base 3086419725
  // rem 2500 ×4 = 12345678900; 1 left → investments.
  [
    12345678901,
    pct(2500, 2500, 2500, 2500, 0),
    [3086419726, 3086419725, 3086419725, 3086419725, 0],
  ],
  // 33 at 1/1/1/1/9996: bases 0,0,0,0,32 (32.9868, rem 9868); rems 33 ×4;
  // 1 left → emergency, the largest remainder, not the first bucket.
  [33, pct(1, 1, 1, 1, 9996), [0, 0, 0, 0, 33]],
]

describe('splitIncome', () => {
  it.each(SPLIT_TABLE)(
    'splits %i cents exactly, to the hand-worked targets',
    (income, percentages, expected) => {
      const targets = splitIncome(income, percentages)
      expect(BUCKETS.map((b) => targets[b])).toEqual(expected)
      expect(Object.keys(targets).sort()).toEqual([...BUCKETS].sort())
      expect(expected.reduce((a, b) => a + b, 0)).toBe(income)
    },
  )

  it('sums to the income to the cent for every income from 0 to 2000 under awkward splits', () => {
    const splits = [
      EVEN,
      PERCENTAGES,
      pct(3333, 3333, 3334, 0, 0),
      pct(1, 1, 1, 1, 9996),
      pct(1700, 2900, 1300, 3100, 1000),
      pct(0, 0, 0, 0, 10000),
    ]
    for (const percentages of splits) {
      for (let income = 0; income <= 2000; income += 1) {
        const targets = splitIncome(income, percentages)
        const total = BUCKETS.reduce((sum, b) => sum + targets[b], 0)
        expect(total).toBe(income)
        for (const b of BUCKETS) {
          if (percentages[b] === 0) expect(targets[b]).toBe(0)
        }
      }
    }
  })

  it('throws rather than rounding when income × basis points is past the safe integers', () => {
    // 10^12 × 10000 = 10^16 > 2^53.
    expect(() =>
      splitIncome(1_000_000_000_000, pct(10000, 0, 0, 0, 0)),
    ).toThrow(/past the safe integers/)
    // 10^11 × 10000 = 10^15 is safe.
    expect(
      splitIncome(100_000_000_000, pct(10000, 0, 0, 0, 0)).investments,
    ).toBe(100_000_000_000)
  })

  it.each([
    ['total 9999', pct(2000, 2000, 2000, 2000, 1999)],
    ['total 10001', pct(2000, 2000, 2000, 2000, 2001)],
    ['a negative share', pct(-1, 2001, 2000, 2000, 2000)],
    ['a fractional share', pct(1999.5, 2000.5, 2000, 2000, 2000)],
  ])('refuses percentages with %s', (_what, percentages) => {
    expect(() => splitIncome(100, percentages)).toThrow(RangeError)
  })

  it('refuses percentages that miss a bucket or name another', () => {
    const missing = {
      investments: 5000,
      trading: 5000,
    } as unknown as BucketPercentages
    const extra = { ...EVEN, tax: 0 } as unknown as BucketPercentages
    expect(() => splitIncome(100, missing)).toThrow(/every bucket/)
    expect(() => splitIncome(100, extra)).toThrow(/every bucket/)
  })

  it('refuses a negative or fractional income', () => {
    expect(() => splitIncome(-1, EVEN)).toThrow(RangeError)
    expect(() => splitIncome(1.5, EVEN)).toThrow(RangeError)
  })
})

// ---------------------------------------------------------------------------
// The refund test (prd-06 Ruling 3)
// ---------------------------------------------------------------------------

describe('isRefundOrPayback', () => {
  it('is false for a plain inflow with no merchant and no hint', () => {
    expect(
      isRefundOrPayback(
        tx({ description: 'Invented Employer Ltd', reference: 'WAGES' }),
      ),
    ).toBe(false)
  })

  it('is true when the row carries a merchant id or a merchant name', () => {
    expect(isRefundOrPayback(tx({ merchantId: 'merchant_invented_1' }))).toBe(
      true,
    )
    expect(isRefundOrPayback(tx({ merchantName: 'Invented Bakery' }))).toBe(
      true,
    )
  })

  it('reads a blank merchant as no merchant', () => {
    expect(isRefundOrPayback(tx({ merchantId: '', merchantName: '   ' }))).toBe(
      false,
    )
  })

  it('finds every hint word in each bank text field, in any case', () => {
    const fields = ['description', 'particulars', 'reference'] as const
    for (const hint of REFUND_HINTS) {
      for (const field of fields) {
        for (const text of [
          hint,
          hint.toUpperCase(),
          `Invented ${hint}ed thing`,
        ]) {
          expect(
            isRefundOrPayback(tx({ [field]: text })),
            `${field}: ${text}`,
          ).toBe(true)
        }
      }
    }
  })

  it('reads a run of whitespace as one space', () => {
    const spaced = REFUND_HINTS.filter((h) => h.includes(' '))
    expect(spaced.length).toBeGreaterThan(0)
    for (const hint of spaced) {
      const doubled = hint.toUpperCase().replace(' ', '  \t')
      expect(isRefundOrPayback(tx({ particulars: doubled }))).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// Income (prd-06 Ruling 2)
// ---------------------------------------------------------------------------

describe('income: which rows count', () => {
  it('counts a settled inflow on a personal account in the payday week', () => {
    const pay = tx({
      amountCents: 200000,
      description: 'Invented Employer Ltd',
    })
    const r = run([pay])
    expect(r.weekStart).toBe(WEEK_START)
    expect(r.today).toBe(TODAY)
    expect(r.incomeSoFarCents).toBe(200000)
    expect(r.countedInflows).toEqual([
      {
        transactionId: pay.id,
        accountId: 'acc_everyday',
        date: '2026-11-25',
        amountCents: 200000,
        description: 'Invented Employer Ltd',
        forced: false,
      },
    ])
    expect(Object.keys(r.countedInflows[0]).sort()).toEqual(
      [
        'accountId',
        'amountCents',
        'date',
        'description',
        'forced',
        'transactionId',
      ].sort(),
    )
  })

  it('counts an inflow on a personal account with no role, and on a savings account', () => {
    const a = tx({ accountId: 'acc_norole', amountCents: 1100 })
    const b = tx({ accountId: 'acc_saver', amountCents: 2200 })
    expect(run([a, b]).incomeSoFarCents).toBe(3300)
  })

  it('ignores a pending inflow, an outflow and a zero row', () => {
    const r = run([
      tx({ amountCents: 50000, status: 'pending' }),
      tx({ amountCents: -50000 }),
      tx({ amountCents: 0 }),
    ])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.countedInflows).toEqual([])
    expect(r.excludedInflows).toEqual([])
  })

  it('ignores a Strawb inflow and an inflow on a personal credit card', () => {
    const r = run([
      tx({ accountId: 'acc_biz', amountCents: 70000 }),
      tx({ accountId: 'acc_card', amountCents: 2000 }),
    ])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows).toEqual([])
  })

  it('reads the week from the last payday through today, both included', () => {
    const before = tx({ date: '2026-11-23', amountCents: 1 })
    const first = tx({ date: WEEK_START, amountCents: 10 })
    const last = tx({ date: TODAY, amountCents: 100 })
    const after = tx({ date: '2026-11-28', amountCents: 1000 })
    const r = run([before, first, last, after])
    expect(r.incomeSoFarCents).toBe(110)
    expect(countedIds(r)).toEqual([first.id, last.id])
  })

  it('starts the week today on payday itself', () => {
    const yesterday = tx({ date: '2026-11-23', amountCents: 1 })
    const today = tx({ date: '2026-11-24', amountCents: 10 })
    const r = run([yesterday, today], { today: '2026-11-24' })
    expect(r.weekStart).toBe('2026-11-24')
    expect(r.incomeSoFarCents).toBe(10)
  })

  it('leaves out both legs of a transfer between two personal accounts', () => {
    const [out, inn] = transfer('acc_spare', 'acc_saver', 40000)
    const r = run([out, inn])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      [inn.id, 'own_transfer'],
    ])
  })

  it('pairs a leg dated before the week start with its partner in the week', () => {
    // Payday Monday 23 Nov; the out leg is Saturday 21st, TRANSFER_WINDOW_DAYS
    // (2) before the in leg on Monday.
    const [out, inn] = transfer('acc_spare', 'acc_saver', 12000, {
      outDate: '2026-11-21',
      inDate: '2026-11-23',
    })
    const r = run([out, inn], { today: '2026-11-25', paydayWeekday: 1 })
    expect(r.weekStart).toBe('2026-11-23')
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => e.reason)).toEqual(['own_transfer'])
  })

  it('does not pair a leg more than TRANSFER_WINDOW_DAYS before its partner', () => {
    // Friday 20th to Monday 23rd is 3 days, past the window of 2: the in
    // leg has no partner and counts until Hannah marks it.
    const [out, inn] = transfer('acc_spare', 'acc_saver', 12000, {
      outDate: '2026-11-20',
      inDate: '2026-11-23',
    })
    const r = run([out, inn], { today: '2026-11-25', paydayWeekday: 1 })
    expect(r.incomeSoFarCents).toBe(12000)
  })

  it('leaves out a refund by merchant and a payback by hint word', () => {
    const refund = tx({ amountCents: 2500, merchantName: 'Invented Bakery' })
    const payback = tx({
      amountCents: 4000,
      description: `Invented friend ${REFUND_HINTS[3]}`,
    })
    const r = run([refund, payback])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      [refund.id, 'refund_or_payback'],
      [payback.id, 'refund_or_payback'],
    ])
    expect(Object.keys(r.excludedInflows[0]).sort()).toEqual(
      [
        'accountId',
        'amountCents',
        'date',
        'description',
        'reason',
        'transactionId',
      ].sort(),
    )
  })

  it('leaves out a row with a not_income verdict, whatever else it is', () => {
    const plain = tx({ amountCents: 3000 })
    const refund = tx({ amountCents: 500, merchantId: 'merchant_invented_2' })
    const r = run([plain, refund], {
      verdicts: verdicts([
        [plain, 'not_income'],
        [refund, 'not_income'],
      ]),
    })
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => e.reason)).toEqual([
      'not_income_verdict',
      'not_income_verdict',
    ])
  })

  it('counts a forced-income refund and a forced-income transfer leg, once each', () => {
    const refund = tx({ amountCents: 2500, merchantName: 'Invented Bakery' })
    const [out, inn] = transfer('acc_spare', 'acc_saver', 6000)
    const r = run([refund, out, inn], {
      verdicts: verdicts([
        [refund, 'income'],
        [inn, 'income'],
      ]),
    })
    // 2500 + 6000.
    expect(r.incomeSoFarCents).toBe(8500)
    expect(countedIds(r)).toEqual([refund.id, inn.id])
    expect(r.countedInflows.every((c) => c.forced)).toBe(true)
    expect(r.excludedInflows).toEqual([])
    // The partner is still a leg, so it is not spent.
    expect(r.spending.spentCents).toBe(0)
  })

  it('never lets a forced income verdict beat the account, status, sign or week tests', () => {
    const pending = tx({ amountCents: 100, status: 'pending' })
    const strawb = tx({ accountId: 'acc_biz', amountCents: 200 })
    const card = tx({ accountId: 'acc_card', amountCents: 400 })
    const out = tx({ amountCents: -800 })
    const early = tx({ amountCents: 1600, date: '2026-11-23' })
    const rows = [pending, strawb, card, out, early]
    const r = run(rows, {
      verdicts: new Map(rows.map((row) => [row.id, 'income' as const])),
    })
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.countedInflows).toEqual([])
  })

  it('counts a drawing, which is dropped before pairing and cannot be paired away', () => {
    // A drawing lands; an unrelated outflow of the same cents leaves another
    // personal account the same day. Paired, the drawing would vanish.
    const drawing = tx({ amountCents: 50000, category: DRAWINGS_CATEGORY })
    const strawbHalf = tx({
      accountId: 'acc_biz',
      amountCents: -50000,
      category: DRAWINGS_CATEGORY,
    })
    const other = tx({ accountId: 'acc_spare', amountCents: -50000 })
    const r = run([drawing, strawbHalf, other], {
      drawingIds: new Set([drawing.id, strawbHalf.id]),
    })
    expect(r.incomeSoFarCents).toBe(50000)
    // The unrelated outflow has no partner, so it is spent.
    expect(r.spending.spentCents).toBe(50000)
  })

  it('drops a drawing by its effective category alone, and by its id alone', () => {
    const byCategory = tx({ amountCents: 30000, category: DRAWINGS_CATEGORY })
    const otherA = tx({ accountId: 'acc_spare', amountCents: -30000 })
    expect(run([byCategory, otherA]).incomeSoFarCents).toBe(30000)

    // Hannah gave the half a category by hand; it is still a matched drawing.
    const byId = tx({ amountCents: 20000, category: 'Invented Pay' })
    const otherB = tx({ accountId: 'acc_spare', amountCents: -20000 })
    expect(
      run([byId, otherB], { drawingIds: new Set([byId.id]) }).incomeSoFarCents,
    ).toBe(20000)
  })

  it('counts a Strawb-to-personal transfer the drawing match did not take', () => {
    const out = tx({ accountId: 'acc_biz', amountCents: -30000 })
    const inn = tx({ amountCents: 30000 })
    expect(run([out, inn]).incomeSoFarCents).toBe(30000)
  })
})

// ---------------------------------------------------------------------------
// Card purchases and pairing (#510), drawings and the refund test (#511)
// ---------------------------------------------------------------------------

describe('card purchases and pairing (prd-06 Ruling 2, #510)', () => {
  it('never pairs a card purchase with pay of the same cents: pay is income and the purchase is spent', () => {
    const pay = tx({
      amountCents: 120000,
      description: 'Invented Employer Ltd',
    })
    const purchase = tx({
      accountId: 'acc_card',
      amountCents: -120000,
      date: '2026-11-26',
      category: 'Invented Electronics',
    })
    const r = run([pay, purchase])
    expect(r.incomeSoFarCents).toBe(120000)
    expect(countedIds(r)).toEqual([pay.id])
    expect(r.excludedInflows).toEqual([])
    // The purchase is categorised, so none of it is uncategorised.
    expect(r.spending).toEqual({ spentCents: 120000, uncategorisedCents: 0 })
    // The pay is now income landing in everyday: still +120000.
    expect(net(r, 'spending')).toBe(120000)
  })

  it('leaves a real transfer paired when a nearer card purchase of the same cents could take its inflow', () => {
    // Everyday −5000 on the 24th, saver +5000 on the 25th (gap 1); a card
    // purchase of −5000 on the 25th (gap 0) is nearer, but a card outflow
    // may not pair with the saver inflow, so the transfer keeps its legs.
    const [out, inn] = transfer('acc_everyday', 'acc_saver', 5000, {
      outDate: '2026-11-24',
    })
    const purchase = tx({
      accountId: 'acc_card',
      amountCents: -5000,
      category: 'Invented Shoes',
    })
    const r = run([out, inn, purchase])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      [inn.id, 'own_transfer'],
    ])
    // Only the card purchase is spent, and it is categorised; the everyday
    // out leg is a transfer leg.
    expect(r.spending).toEqual({ spentCents: 5000, uncategorisedCents: 0 })
    // Everyday −5000 leg out, saver +5000 leg in.
    expect(net(r, 'spending')).toBe(-5000)
    expect(net(r, 'saving')).toBe(5000)
  })

  it('still pairs a card repayment when a card purchase of the same cents sits beside it', () => {
    // Everyday −8000 into the card, and a card purchase of −8000 the same
    // day. The purchase cannot pair with the card's own inflow (same
    // account) nor with any non-card inflow, so it is spent; the
    // repayment pairs and lowers no bucket (prd-06 Ruling 6).
    const [out, inn] = transfer('acc_everyday', 'acc_card', 8000)
    const purchase = tx({
      accountId: 'acc_card',
      amountCents: -8000,
      category: 'Invented Groceries',
    })
    const pay = tx({ amountCents: 100000, date: WEEK_START })
    const r = run([pay, out, inn, purchase])
    expect(r.incomeSoFarCents).toBe(100000)
    expect(net(r, 'spending')).toBe(100000)
    expect(r.spending).toEqual({ spentCents: 8000, uncategorisedCents: 0 })
  })

  it('never lets one card inflow cancel both a repayment and a card outflow', () => {
    // Everyday −6000 into the card (gap 0), and the second card −6000 the
    // same day. The card inflow pairs with the repayment; the second card's
    // outflow has no partner left, so it is spent.
    const accounts: BucketAccount[] = [
      ...ACCOUNTS,
      { id: 'acc_card_two', scope: 'personal', role: 'credit_card' },
    ]
    const [out, inn] = transfer('acc_everyday', 'acc_card', 6000)
    const cardTwoOut = tx({
      accountId: 'acc_card_two',
      amountCents: -6000,
      category: 'Invented Books',
    })
    const r = run([out, inn, cardTwoOut], { accounts })
    expect(r.spending).toEqual({ spentCents: 6000, uncategorisedCents: 0 })
  })

  it('pairs a transfer between two credit cards, so neither leg is spent', () => {
    const accounts: BucketAccount[] = [
      ...ACCOUNTS,
      { id: 'acc_card_two', scope: 'personal', role: 'credit_card' },
    ]
    const [out, inn] = transfer('acc_card', 'acc_card_two', 7000)
    const r = run([out, inn], { accounts })
    expect(r.spending).toEqual({ spentCents: 0, uncategorisedCents: 0 })
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows).toEqual([])
  })
})

describe('drawings and the refund test (prd-06 Ruling 3, #511)', () => {
  const drawingRow = (fields: Partial<BucketTransaction>): BucketTransaction =>
    tx({ amountCents: 50000, ...fields })

  it('counts a drawing that carries a merchant as income', () => {
    const drawing = drawingRow({ merchantName: 'Invented Trading Co' })
    const r = run([drawing], { drawingIds: new Set([drawing.id]) })
    expect(r.incomeSoFarCents).toBe(50000)
    expect(countedIds(r)).toEqual([drawing.id])
    expect(r.countedInflows[0].forced).toBe(false)
    expect(r.excludedInflows).toEqual([])
  })

  it('counts a drawing whose bank text carries a hint word as income', () => {
    const drawing = drawingRow({
      reference: `Invented ${REFUND_HINTS[5].toUpperCase()}`,
    })
    const r = run([drawing], { drawingIds: new Set([drawing.id]) })
    expect(r.incomeSoFarCents).toBe(50000)
    expect(countedIds(r)).toEqual([drawing.id])
    expect(r.excludedInflows).toEqual([])
  })

  it('still applies the refund test to the same row when it is not a matched drawing', () => {
    const merchant = drawingRow({ merchantName: 'Invented Trading Co' })
    const hint = drawingRow({
      reference: `Invented ${REFUND_HINTS[5].toUpperCase()}`,
    })
    const r = run([merchant, hint])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      [merchant.id, 'refund_or_payback'],
      [hint.id, 'refund_or_payback'],
    ])
  })

  it('excludes a drawing with a not_income verdict, with or without a merchant', () => {
    const plain = drawingRow({})
    const withMerchant = drawingRow({ merchantId: 'merchant_invented_3' })
    const r = run([plain, withMerchant], {
      drawingIds: new Set([plain.id, withMerchant.id]),
      verdicts: verdicts([
        [plain, 'not_income'],
        [withMerchant, 'not_income'],
      ]),
    })
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      [plain.id, 'not_income_verdict'],
      [withMerchant.id, 'not_income_verdict'],
    ])
  })
})

// ---------------------------------------------------------------------------
// Moved and owed (prd-06 Ruling 6, Done-when 5)
// ---------------------------------------------------------------------------

describe('moved: net placement', () => {
  const pay = (): BucketTransaction =>
    tx({
      amountCents: 100000,
      date: WEEK_START,
      description: 'Invented Employer Ltd',
    })

  it('counts income landing in a tagged account', () => {
    const r = run([pay()])
    // Spending's target is 50% of 100000; all 100000 landed there.
    expect(tracked(r, 'spending')).toMatchObject({
      targetCents: 50000,
      netPlacementCents: 100000,
      movedCents: 100000,
      owedCents: 0,
      aboveTargetCents: 50000,
    })
  })

  it('raises a bucket by exactly the amount transferred into its account', () => {
    const base = [pay()]
    const [out, inn] = transfer('acc_spare', 'acc_saver', 7000)
    const before = run(base)
    const after = run([...base, out, inn])
    expect(net(after, 'saving') - net(before, 'saving')).toBe(7000)
    expect({ ...nets(after), saving: 0 }).toEqual({
      ...nets(before),
      saving: 0,
    })
    expect(tracked(after, 'saving')).toMatchObject({
      targetCents: 20000,
      movedCents: 7000,
      owedCents: 13000,
    })
  })

  it('nets a transfer between two accounts of the same bucket to zero', () => {
    const base = [pay()]
    const [out, inn] = transfer('acc_saver', 'acc_saver_two', 5000)
    const after = run([...base, out, inn])
    expect(nets(after)).toEqual(nets(run(base)))
    expect(net(after, 'saving')).toBe(0)
    expect(after.incomeSoFarCents).toBe(100000)
    expect(after.spending.spentCents).toBe(0)
  })

  it('does not lower any bucket for a repayment to a credit card', () => {
    const base = [pay()]
    const [out, inn] = transfer('acc_everyday', 'acc_card', 8000)
    const after = run([...base, out, inn])
    expect(nets(after)).toEqual(nets(run(base)))
    expect(after.spending.spentCents).toBe(0)
  })

  it('lowers the source bucket and raises none for a transfer to a tax pot or an untagged account', () => {
    const base = [pay()]
    const [toPot, potIn] = transfer('acc_everyday', 'acc_pot', 4000)
    const [toSpare, spareIn] = transfer('acc_everyday', 'acc_spare', 3000)
    const before = run(base)
    const after = run([...base, toPot, potIn, toSpare, spareIn])
    // 100000 − 4000 − 3000.
    expect(net(after, 'spending')).toBe(93000)
    expect({ ...nets(after), spending: 0 }).toEqual({
      ...nets(before),
      spending: 0,
    })
  })

  it('counts a forced-income transfer leg once, and its partner still as a leg out', () => {
    const [out, inn] = transfer('acc_everyday', 'acc_saver', 6000)
    const r = run([pay(), out, inn], { verdicts: verdicts([[inn, 'income']]) })
    expect(r.incomeSoFarCents).toBe(106000)
    // Saver: +6000 as income, not 12000.
    expect(net(r, 'saving')).toBe(6000)
    // Everyday: +100000 income, −6000 leg out.
    expect(net(r, 'spending')).toBe(94000)
  })

  it('shows moved no lower than 0 and owed from moved as shown', () => {
    const [out, inn] = transfer('acc_saver', 'acc_spare', 9000)
    const r = run([pay(), out, inn])
    expect(tracked(r, 'saving')).toMatchObject({
      targetCents: 20000,
      netPlacementCents: -9000,
      movedCents: 0,
      owedCents: 20000,
      aboveTargetCents: 0,
    })
  })

  it('reads settled rows only: a pending leg in does not raise its bucket', () => {
    const [out, inn] = transfer('acc_spare', 'acc_saver', 3000)
    const pendingIn = { ...inn, status: 'pending' as const }
    const r = run([pay(), out, pendingIn])
    expect(net(r, 'saving')).toBe(0)
    // Still paired, so neither income nor spent.
    expect(r.incomeSoFarCents).toBe(100000)
    expect(r.spending.spentCents).toBe(0)
  })

  it('ignores a leg out dated before the week start', () => {
    const [out, inn] = transfer('acc_everyday', 'acc_saver', 12000, {
      outDate: '2026-11-22',
      inDate: WEEK_START,
    })
    const r = run([pay(), out, inn])
    expect(net(r, 'spending')).toBe(100000)
    expect(net(r, 'saving')).toBe(12000)
  })

  it('lets no Strawb row change any figure', () => {
    const base = [pay(), ...transfer('acc_everyday', 'acc_saver', 10000)]
    const strawb = [
      tx({ accountId: 'acc_biz', amountCents: 80000 }),
      tx({
        accountId: 'acc_biz',
        amountCents: -25000,
        category: 'Invented Supplies',
      }),
      tx({ accountId: 'acc_biz', amountCents: -10000 }),
    ]
    expect(run([...base, ...strawb])).toEqual(run(base))
  })
})

// ---------------------------------------------------------------------------
// A bucket Divvy cannot see (prd-06 Ruling 9)
// ---------------------------------------------------------------------------

describe('a bucket with no tagged account', () => {
  const UNTRACKED_KEYS = ['basisPoints', 'bucket', 'targetCents', 'tracking']
  const TRACKED_KEYS = [
    'aboveTargetCents',
    'basisPoints',
    'bucket',
    'moveToAccountId',
    'movedCents',
    'netPlacementCents',
    'owedCents',
    'targetCents',
    'tracking',
  ]

  it('shows its target and not_tracked, and no moved or owed key at all', () => {
    const r = run([tx({ amountCents: 100000 })])
    const trading = line(r, 'trading')
    expect(trading).toEqual({
      bucket: 'trading',
      basisPoints: 1000,
      targetCents: 10000,
      tracking: 'not_tracked',
    })
    expect(Object.keys(trading).sort()).toEqual(UNTRACKED_KEYS)
    expect(Object.keys(tracked(r, 'saving')).sort()).toEqual(TRACKED_KEYS)
  })

  it('treats a tag left on a card, a tax pot or a Strawb account as no tag', () => {
    const tags: BucketTag[] = [
      { id: 1, accountId: 'acc_card', bucket: 'trading' },
      { id: 2, accountId: 'acc_pot', bucket: 'investments' },
      { id: 3, accountId: 'acc_biz', bucket: 'emergency' },
    ]
    const r = run([tx({ amountCents: 100000 })], { tags })
    for (const b of BUCKETS) {
      expect(line(r, b).tracking, b).toBe('not_tracked')
      expect(Object.keys(line(r, b)).sort()).toEqual(UNTRACKED_KEYS)
    }
  })

  it('names the earliest-tagged account in the instruction, whatever the input order', () => {
    const r = run([])
    expect(tracked(r, 'saving').moveToAccountId).toBe('acc_saver_two')
    const reversed = run([], { tags: [...TAGS].reverse() })
    expect(tracked(reversed, 'saving').moveToAccountId).toBe('acc_saver_two')
  })
})

// ---------------------------------------------------------------------------
// Spent (prd-06 Ruling 8)
// ---------------------------------------------------------------------------

describe('the spending bucket spent', () => {
  it('counts settled and pending outflow, card spend included, uncategorised kept apart', () => {
    const r = run([
      tx({ amountCents: -6000, category: 'Invented Groceries' }),
      tx({ amountCents: -500, status: 'pending' }),
      tx({
        accountId: 'acc_card',
        amountCents: -3000,
        category: 'Invented Eating Out',
      }),
      tx({ accountId: 'acc_spare', amountCents: -700 }),
    ])
    // 6000 + 500 + 3000 + 700; uncategorised 500 + 700.
    expect(r.spending).toEqual({ spentCents: 10200, uncategorisedCents: 1200 })
    expect(Object.keys(r.spending).sort()).toEqual([
      'spentCents',
      'uncategorisedCents',
    ])
  })

  it('ignores a pending inflow for income but counts a pending outflow as spent', () => {
    const r = run([
      tx({ amountCents: 9000, status: 'pending' }),
      tx({
        amountCents: -900,
        status: 'pending',
        category: 'Invented Groceries',
      }),
    ])
    expect(r.incomeSoFarCents).toBe(0)
    expect(r.spending.spentCents).toBe(900)
  })

  it('leaves out Drawings, transfer legs, money in, Strawb outflow and rows outside the week', () => {
    const r = run([
      tx({ amountCents: -1000, category: DRAWINGS_CATEGORY }),
      ...transfer('acc_everyday', 'acc_saver', 2000),
      tx({ amountCents: 4000, merchantName: 'Invented Bakery' }),
      tx({ accountId: 'acc_biz', amountCents: -8000 }),
      tx({ amountCents: -16000, date: '2026-11-23' }),
      tx({ amountCents: -32000, date: '2026-11-28' }),
      tx({ amountCents: -100, category: 'Invented Groceries' }),
    ])
    expect(r.spending).toEqual({ spentCents: 100, uncategorisedCents: 0 })
  })

  it('leaves out a pending transfer leg out whose settled partner has landed', () => {
    const [out, inn] = transfer('acc_everyday', 'acc_saver', 2500)
    const r = run([{ ...out, status: 'pending' }, inn])
    expect(r.spending.spentCents).toBe(0)
    expect(r.incomeSoFarCents).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// A whole week, and its order
// ---------------------------------------------------------------------------

function wholeWeek(): { rows: BucketTransaction[]; drawingIds: Set<string> } {
  const pay = tx({
    id: '1',
    amountCents: 200000,
    date: '2026-11-24',
    description: 'Invented Employer Ltd',
  })
  const drawing = tx({
    id: '2',
    amountCents: 100000,
    category: DRAWINGS_CATEGORY,
  })
  const strawbHalf = tx({
    id: '3',
    accountId: 'acc_biz',
    amountCents: -100000,
    category: DRAWINGS_CATEGORY,
  })
  const toSaver = tx({ id: '4', amountCents: -40000 })
  const intoSaver = tx({ id: '5', accountId: 'acc_saver', amountCents: 40000 })
  const toCard = tx({ id: '6', amountCents: -10000, date: '2026-11-26' })
  const intoCard = tx({
    id: '7',
    accountId: 'acc_card',
    amountCents: 10000,
    date: '2026-11-26',
  })
  const refund = tx({
    id: '8',
    amountCents: 2500,
    date: '2026-11-26',
    merchantName: 'Invented Bakery',
  })
  const groceries = tx({
    id: '9',
    amountCents: -6000,
    date: '2026-11-26',
    category: 'Invented Groceries',
  })
  const coffee = tx({
    id: '10',
    amountCents: -500,
    date: '2026-11-27',
    status: 'pending',
  })
  const cardMeal = tx({
    id: '11',
    accountId: 'acc_card',
    amountCents: -3000,
    category: 'Invented Eating Out',
  })
  return {
    rows: [
      pay,
      drawing,
      strawbHalf,
      toSaver,
      intoSaver,
      toCard,
      intoCard,
      refund,
      groceries,
      coffee,
      cardMeal,
    ],
    drawingIds: new Set(['2', '3']),
  }
}

describe('a whole week', () => {
  it('gives the hand-worked figures', () => {
    const { rows, drawingIds } = wholeWeek()
    const r = run(rows, { drawingIds })
    expect(Object.keys(r).sort()).toEqual(
      [
        'buckets',
        'countedInflows',
        'excludedInflows',
        'incomeSoFarCents',
        'spending',
        'state',
        'today',
        'weekStart',
      ].sort(),
    )
    // Pay 200000 + drawing 100000.
    expect(r.incomeSoFarCents).toBe(300000)
    expect(countedIds(r)).toEqual(['1', '2'])
    expect(r.excludedInflows.map((e) => [e.transactionId, e.reason])).toEqual([
      ['5', 'own_transfer'],
      ['8', 'refund_or_payback'],
    ])
    expect(r.buckets.map((b) => b.bucket)).toEqual([...BUCKETS])
    expect(r.buckets).toEqual([
      {
        bucket: 'investments',
        basisPoints: 1000,
        targetCents: 30000,
        tracking: 'tracked',
        moveToAccountId: 'acc_invest',
        netPlacementCents: 0,
        movedCents: 0,
        owedCents: 30000,
        aboveTargetCents: 0,
      },
      {
        bucket: 'trading',
        basisPoints: 1000,
        targetCents: 30000,
        tracking: 'not_tracked',
      },
      {
        // 300000 income − 40000 to saver; the card repayment is not subtracted.
        bucket: 'spending',
        basisPoints: 5000,
        targetCents: 150000,
        tracking: 'tracked',
        moveToAccountId: 'acc_everyday',
        netPlacementCents: 260000,
        movedCents: 260000,
        owedCents: 0,
        aboveTargetCents: 110000,
      },
      {
        bucket: 'saving',
        basisPoints: 2000,
        targetCents: 60000,
        tracking: 'tracked',
        moveToAccountId: 'acc_saver_two',
        netPlacementCents: 40000,
        movedCents: 40000,
        owedCents: 20000,
        aboveTargetCents: 0,
      },
      {
        bucket: 'emergency',
        basisPoints: 1000,
        targetCents: 30000,
        tracking: 'tracked',
        moveToAccountId: 'acc_rainy',
        netPlacementCents: 0,
        movedCents: 0,
        owedCents: 30000,
        aboveTargetCents: 0,
      },
    ])
    // Groceries 6000 + pending coffee 500 + card meal 3000; coffee uncategorised.
    expect(r.spending).toEqual({ spentCents: 9500, uncategorisedCents: 500 })
  })

  it('gives the same result for the same inputs in any order', () => {
    const { rows, drawingIds } = wholeWeek()
    const expected = run(rows, { drawingIds })
    const rotate = <T>(list: readonly T[], by: number): T[] => [
      ...list.slice(by),
      ...list.slice(0, by),
    ]
    const orders = [
      [...rows].reverse(),
      rotate(rows, 3),
      rotate(rows, 7),
      [...rows].sort((a, b) => a.amountCents - b.amountCents),
    ]
    for (const order of orders) {
      const r = run(order, {
        drawingIds: new Set([...drawingIds].reverse()),
        accounts: [...ACCOUNTS].reverse(),
        tags: rotate(TAGS, 2),
      })
      expect(r).toEqual(expected)
    }
  })

  it('pairs the same legs in any order when several rows share the cents', () => {
    // Two outs of 5000 the same day, one in: only one out can be the leg.
    // `findOwnTransfers` takes equal gaps by lowest out id, never by input
    // order, so out 21 (everyday) is the leg and out 22 (rainy) is spent.
    // Everyday −5000, saver +5000, rainy 0; spent 5000.
    const rows = [
      tx({ id: '21', amountCents: -5000 }),
      tx({ id: '22', accountId: 'acc_rainy', amountCents: -5000 }),
      tx({ id: '23', accountId: 'acc_saver', amountCents: 5000 }),
    ]
    const expected = {
      investments: 0,
      spending: -5000,
      saving: 5000,
      emergency: 0,
    }
    for (const order of [
      rows,
      [...rows].reverse(),
      [rows[1], rows[2], rows[0]],
    ]) {
      const r = run(order)
      expect(nets(r)).toEqual(expected)
      expect(r.incomeSoFarCents).toBe(0)
      expect(r.spending.spentCents).toBe(5000)
    }
  })
})

// ---------------------------------------------------------------------------
// No percentages yet (prd-06 Ruling 1)
// ---------------------------------------------------------------------------

describe('before any percentages are saved', () => {
  it('returns percentages_not_set with no figure', () => {
    const { rows, drawingIds } = wholeWeek()
    const r = incomeBucketsForWeek(
      input(rows, { drawingIds, percentages: null }),
    )
    expect(r).toEqual({
      state: 'percentages_not_set',
      weekStart: WEEK_START,
      today: TODAY,
    })
    expect(Object.keys(r).sort()).toEqual(['state', 'today', 'weekStart'])
  })

  it('still checks every row', () => {
    const bad = tx({ accountId: 'acc_unknown' })
    expect(() =>
      incomeBucketsForWeek(input([bad], { percentages: null })),
    ).toThrow(/unknown account/)
  })
})

// ---------------------------------------------------------------------------
// Input checks
// ---------------------------------------------------------------------------

describe('input checks', () => {
  it('refuses a row on an unknown account, a repeated id, a bad status or fractional cents', () => {
    expect(() => run([tx({ accountId: 'acc_unknown' })])).toThrow(
      /unknown account/,
    )
    const row = tx()
    expect(() => run([row, { ...row }])).toThrow(/appears twice/)
    expect(() =>
      run([
        tx({ status: 'cleared' as unknown as BucketTransaction['status'] }),
      ]),
    ).toThrow(/settled or pending/)
    expect(() => run([tx({ amountCents: 10.5 })])).toThrow(TypeError)
    expect(() => run([tx({ date: '2026-11-31' })])).toThrow(/calendar date/)
    expect(() => run([tx({ id: '01' })])).toThrow(/positive integer as text/)
  })

  it('refuses a bad verdict, a doubly tagged account and a tag naming no bucket', () => {
    const row = tx()
    expect(() =>
      run([row], {
        verdicts: new Map([[row.id, 'maybe' as unknown as IncomeVerdict]]),
      }),
    ).toThrow(/not a verdict/)
    expect(() =>
      run([], {
        tags: [
          { id: 1, accountId: 'acc_saver', bucket: 'saving' },
          { id: 2, accountId: 'acc_saver', bucket: 'emergency' },
        ],
      }),
    ).toThrow(/tagged twice/)
    expect(() =>
      run([], {
        tags: [
          { id: 1, accountId: 'acc_saver', bucket: 'tax' as unknown as Bucket },
        ],
      }),
    ).toThrow(/names no bucket/)
  })

  it('refuses percentages that do not total 10000, before any figure', () => {
    expect(() =>
      run([], { percentages: pct(2000, 2000, 2000, 2000, 1000) }),
    ).toThrow(/must total 10000/)
  })

  it('refuses a bad today or payday weekday', () => {
    expect(() => run([], { today: '2026-13-01' })).toThrow(RangeError)
    expect(() => run([], { paydayWeekday: 7 })).toThrow(RangeError)
  })
})
