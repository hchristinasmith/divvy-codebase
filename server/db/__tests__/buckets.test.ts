import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import connection from '../connection.ts'
import { assertInMemory } from '../../test-utils/app.ts'
import { BucketsDataError, readBuckets } from '../buckets.ts'
import * as drawings from '../drawings.ts'
import * as incomeBuckets from '../../../shared/income-buckets.ts'

// The real shared function and drawing loader, behind spies, so a test can
// read what was handed over and make either throw what it throws.
vi.mock('../../../shared/income-buckets.ts', async (importOriginal) => {
  const real =
    await importOriginal<typeof import('../../../shared/income-buckets.ts')>()
  return { ...real, incomeBucketsForWeek: vi.fn(real.incomeBucketsForWeek) }
})
vi.mock('../drawings.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../drawings.ts')>()
  return { ...real, loadDrawingIds: vi.fn(real.loadDrawingIds) }
})

// The buckets data module (#492), against a fresh in-memory database: what
// it hands `incomeBucketsForWeek` (ids as text, roles, the window, drawings
// laid over, tags, percentages, verdicts) and which failures become which
// fixed text. The route test covers the figures over HTTP. Every value is
// invented. The clock is passed in: 23:30 UTC on 26 November 2026 is 12:30
// NZDT on Friday the 27th; payday is Tuesday, so the week starts on the
// 24th and transfer pairing reads from the 22nd.

const NOW = new Date('2026-11-26T23:30:00Z')
const STAMP = '2026-11-01T00:00:00.000Z'

type Row = Record<string, unknown>

beforeEach(async () => {
  assertInMemory(connection)
  await connection.migrate.rollback(undefined, true)
  await connection.migrate.latest()
})

afterEach(() => {
  vi.mocked(incomeBuckets.incomeBucketsForWeek).mockClear()
  vi.mocked(drawings.loadDrawingIds).mockClear()
  vi.restoreAllMocks()
})

afterAll(async () => {
  await connection.destroy()
})

const EVERYDAY = 'acc_sentinel_everyday'
const SAVER = 'acc_sentinel_saver'
const BUSINESS = 'acc_sentinel_business'

function tx(
  accountId: string,
  date: string | null,
  amountCents: number | null,
  fields: Row = {},
): Row {
  return {
    account_id: accountId,
    date,
    amount_cents: amountCents,
    description: 'SENTINEL TEXT',
    status: 'settled',
    source: 'akahu',
    category: null,
    category_source: 'akahu',
    ...fields,
  }
}

async function insertAll(table: string, rows: Row[]) {
  // One insert per row, so a left-out key takes its column default.
  for (const row of rows) await connection(table).insert(row)
}

async function seed(rows: Row[] = []) {
  await insertAll(
    'accounts',
    [
      { id: 11, akahu_id: EVERYDAY, scope: 'personal' },
      { id: 12, akahu_id: SAVER, scope: 'personal' },
      { id: 13, akahu_id: BUSINESS, scope: 'strawb' },
    ].map((row) => ({
      source: 'akahu',
      name: 'Invented account',
      created_at: STAMP,
      updated_at: STAMP,
      ...row,
    })),
  )
  await insertAll('account_settings', [
    { account_id: 12, role: 'savings', updated_at: STAMP },
  ])
  await insertAll('settings', [
    { key: 'payday_weekday', value: '2', updated_at: STAMP },
  ])
  await insertAll('transactions', rows)
}

const FULL_SET: Row[] = [
  { bucket: 'investments', basis_points: 1000 },
  { bucket: 'trading', basis_points: 1000 },
  { bucket: 'spending', basis_points: 5000 },
  { bucket: 'saving', basis_points: 2000 },
  { bucket: 'emergency', basis_points: 1000 },
].map((row) => ({ ...row, updated_at: STAMP }))

function handedOver(): incomeBuckets.IncomeBucketsInput {
  const calls = vi.mocked(incomeBuckets.incomeBucketsForWeek).mock.calls
  expect(calls).toHaveLength(1)
  return calls[0][0]
}

describe('readBuckets', () => {
  it('hands the shared function every account by its row id as text, with its scope and role', async () => {
    await seed()

    await readBuckets(NOW, connection)

    const input = handedOver()
    expect(input.today).toBe('2026-11-27')
    expect(input.paydayWeekday).toBe(2)
    expect(input.accounts).toStrictEqual([
      { id: '11', scope: 'personal', role: null },
      { id: '12', scope: 'personal', role: 'savings' },
      { id: '13', scope: 'strawb', role: null },
    ])
  })

  it('hands over rows with text ids, the account row id, the NZ date and every field the function reads', async () => {
    await seed([
      tx(EVERYDAY, '2026-11-24T23:00:00.000Z', 1234, {
        merchant_id: 'merchant_invented',
        merchant_name: 'Invented Merchant',
        particulars: 'INV PART',
        reference: 'INV REF',
        category: 'Cafes Invented',
      }),
    ])
    const { id } = await connection('transactions').first('id')

    await readBuckets(NOW, connection)

    expect(handedOver().transactions).toStrictEqual([
      {
        id: String(id),
        accountId: '11',
        // 23:00 UTC on the 24th is the 25th in NZ.
        date: '2026-11-25',
        amountCents: 1234,
        status: 'settled',
        category: 'Cafes Invented',
        merchantId: 'merchant_invented',
        merchantName: 'Invented Merchant',
        description: 'SENTINEL TEXT',
        particulars: 'INV PART',
        reference: 'INV REF',
      },
    ])
  })

  it('reads from the UTC day before the NZ date two days before the week starts, settled and pending', async () => {
    await seed([
      // NZ 22nd at 01:00 is stored on the 21st in UTC: read.
      tx(SAVER, '2026-11-21T12:00:00.000Z', -700),
      // NZ 21st at 13:00: before the window's stored start; not read.
      tx(SAVER, '2026-11-20T00:00:00.000Z', -800),
      tx(EVERYDAY, '2026-11-25T00:00:00.000Z', -900, { status: 'pending' }),
    ])

    await readBuckets(NOW, connection)

    expect(
      handedOver().transactions.map((t) => [t.date, t.amountCents, t.status]),
    ).toStrictEqual([
      ['2026-11-22', -700, 'settled'],
      ['2026-11-25', -900, 'pending'],
    ])
  })

  it('takes the week and the stored range from the saved payday weekday, not the default', async () => {
    await seed([
      // Payday Thursday: the week starts on the 26th and pairing reads from
      // the 24th, so the stored range starts on the 23rd in UTC.
      tx(SAVER, '2026-11-23T12:00:00.000Z', -700),
      // NZ 22nd at 13:00: read under the Tuesday default, not under Thursday.
      tx(SAVER, '2026-11-22T00:00:00.000Z', -800),
    ])
    await connection('settings')
      .where({ key: 'payday_weekday' })
      .update({ value: '4' })

    const result = await readBuckets(NOW, connection)

    const input = handedOver()
    expect(input.paydayWeekday).toBe(4)
    expect(result.weekStart).toBe('2026-11-26')
    expect(input.transactions.map((t) => t.amountCents)).toStrictEqual([-700])
  })

  it('hands over no tag on an account that is not from Akahu', async () => {
    await seed()
    await insertAll('accounts', [
      {
        id: 14,
        akahu_id: null,
        source: 'xero',
        scope: 'personal',
        name: 'Invented account',
        created_at: STAMP,
        updated_at: STAMP,
      },
    ])
    await insertAll('account_buckets', [
      { id: 1, account_id: 14, bucket: 'saving', updated_at: STAMP },
      { id: 2, account_id: 12, bucket: 'saving', updated_at: STAMP },
    ])

    await readBuckets(NOW, connection)

    expect(handedOver().tags).toStrictEqual([
      { id: 2, accountId: '12', bucket: 'saving' },
    ])
  })

  it('lays drawings over the category and hands the drawing ids over as text', async () => {
    await seed([
      tx(BUSINESS, '2026-11-24T00:00:00.000Z', -50000),
      tx(EVERYDAY, '2026-11-25T00:00:00.000Z', 50000),
      tx(EVERYDAY, '2026-11-25T00:00:00.000Z', -2000, {
        category: 'Cafes Invented',
      }),
    ])
    const ids = (await connection('transactions').orderBy('id').select('id'))
      .map((r: { id: number }) => String(r.id))

    await readBuckets(NOW, connection)

    const input = handedOver()
    expect([...input.drawingIds].sort()).toStrictEqual([ids[0], ids[1]].sort())
    for (const id of input.drawingIds) expect(typeof id).toBe('string')
    expect(input.transactions.map((t) => [t.id, t.category])).toStrictEqual([
      [ids[0], 'Drawings'],
      [ids[1], 'Drawings'],
      [ids[2], 'Cafes Invented'],
    ])
    expect(vi.mocked(drawings.loadDrawingIds)).toHaveBeenCalledTimes(1)
  })

  it('hands over tags by account row id in tag order, and verdicts by transaction id as text', async () => {
    await seed([tx(EVERYDAY, '2026-11-25T00:00:00.000Z', 3000)])
    const { id: txId } = await connection('transactions').first('id')
    await insertAll('account_buckets', [
      { id: 7, account_id: 12, bucket: 'saving', updated_at: STAMP },
      { id: 4, account_id: 11, bucket: 'spending', updated_at: STAMP },
    ])
    await insertAll('income_overrides', [
      { transaction_id: txId, verdict: 'not_income', updated_at: STAMP },
    ])

    await readBuckets(NOW, connection)

    const input = handedOver()
    expect(input.tags).toStrictEqual([
      { id: 4, accountId: '11', bucket: 'spending' },
      { id: 7, accountId: '12', bucket: 'saving' },
    ])
    expect([...input.verdicts]).toStrictEqual([[String(txId), 'not_income']])
  })

  it('hands over null percentages until every bucket has a row, then the saved set', async () => {
    await seed()
    await insertAll('bucket_targets', FULL_SET.slice(0, 4))

    const partial = await readBuckets(NOW, connection)
    expect(handedOver().percentages).toBeNull()
    expect(partial).toStrictEqual({
      state: 'percentages_not_set',
      weekStart: '2026-11-24',
      today: '2026-11-27',
    })

    vi.mocked(incomeBuckets.incomeBucketsForWeek).mockClear()
    await insertAll('bucket_targets', FULL_SET.slice(4))
    await readBuckets(NOW, connection)
    expect(handedOver().percentages).toStrictEqual({
      investments: 1000,
      trading: 1000,
      spending: 5000,
      saving: 2000,
      emergency: 1000,
    })
  })

  it('returns the shared function’s result object unchanged', async () => {
    await seed()
    await insertAll('bucket_targets', FULL_SET)

    const result = await readBuckets(NOW, connection)

    const returned = vi.mocked(incomeBuckets.incomeBucketsForWeek).mock
      .results[0]
    expect(returned.type).toBe('return')
    expect(result).toBe(returned.value)
  })

  it('refuses a row with no date or no amount as an incomplete transaction', async () => {
    for (const row of [
      tx(EVERYDAY, null, 100),
      tx(EVERYDAY, '2026-11-25T00:00:00.000Z', null),
    ]) {
      await connection.migrate.rollback(undefined, true)
      await connection.migrate.latest()
      await seed([row])

      await expect(readBuckets(NOW, connection)).rejects.toStrictEqual(
        new BucketsDataError('a transaction is incomplete'),
      )
    }
  })

  it('turns the shared function’s RangeError or TypeError into the fixed text', async () => {
    await seed()
    for (const thrown of [
      new RangeError('transaction 123 is on account acc_sentinel_everyday'),
      new TypeError('amountCents of transaction 9 is 1.5'),
    ]) {
      vi.mocked(incomeBuckets.incomeBucketsForWeek).mockImplementationOnce(
        () => {
          throw thrown
        },
      )

      const err = await readBuckets(NOW, connection).catch((e: unknown) => e)

      expect(err).toBeInstanceOf(BucketsDataError)
      expect((err as Error).message).toBe('buckets input invalid')
    }
  })

  it('turns the drawing matcher’s RangeError into the fixed text', async () => {
    await seed()
    vi.mocked(drawings.loadDrawingIds).mockRejectedValueOnce(
      new RangeError('candidate 42 has 1.5 cents'),
    )

    const err = await readBuckets(NOW, connection).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(BucketsDataError)
    expect((err as Error).message).toBe('buckets input invalid')
  })
})

// prd-06 Ruling 11 and #492's first Done-when: every figure comes from the
// wave 1 function. The route and this module may move money values from a
// row into the function's input and its result out, never compute one.
describe('no money arithmetic outside the shared function', () => {
  const FILES = [
    ['server/db/buckets.ts', '../buckets.ts'],
    ['server/routes/buckets.ts', '../../routes/buckets.ts'],
  ].map(([name, rel]) => ({
    name,
    path: fileURLToPath(new URL(rel, import.meta.url)),
  }))

  // Comments explain the rule and may name what is forbidden.
  function code(path: string): string {
    return readFileSync(path, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/\s\/\/.*$/gm, '')
  }

  it('the data module imports incomeBucketsForWeek from shared/income-buckets.ts and calls it', () => {
    const source = code(FILES[0].path)
    expect(source).toMatch(
      /import\s*\{[^}]*\bincomeBucketsForWeek\b[^}]*\}\s*from\s*'\.\.\/\.\.\/shared\/income-buckets\.ts'/,
    )
    expect(source).toMatch(/\bincomeBucketsForWeek\(\{/)
  })

  it.each(FILES)('$name sums, rounds and clamps nothing', ({ path }) => {
    const source = code(path)
    expect(source).not.toMatch(/\bsumCents\b/)
    expect(source).not.toMatch(/\bsplitIncome\b/)
    expect(source).not.toMatch(/\bMath\./)
    expect(source).not.toMatch(/\.reduce\(/)
    expect(source).not.toMatch(/\btoFixed\(/)
  })

  it.each(FILES)(
    '$name puts no arithmetic operator on a line that names cents or basis points',
    ({ path }) => {
      const offending = code(path)
        .split('\n')
        .filter((line) => /cents|basis_?points|bp\b/i.test(line))
        // `=>` and `?.` are not arithmetic; `-` inside an identifier is not
        // possible in TypeScript, so any other operator character counts.
        .filter((line) => /[+*/%]|(?<![=<>!])-(?!>)/.test(line))
      expect(offending).toStrictEqual([])
    },
  )
})
