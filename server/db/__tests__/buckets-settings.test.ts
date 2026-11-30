import { afterAll, beforeEach, describe, expect, it } from 'vitest'

import {
  readBucketsSettings,
  savePercentages,
  setAccountBucket,
  setIncomeVerdict,
  validatePercentages,
} from '../buckets-settings.ts'
import {
  BUCKETS,
  type BucketPercentages,
} from '../../../shared/income-buckets.ts'
import {
  ACCOUNT_ROLES,
  ROW_SCOPES,
  type AccountRole,
  type RowScope,
} from '../../../shared/contracts.ts'
import { runSync } from '../../sync/run.ts'
import {
  at,
  closeDb,
  db,
  fakeAkahu,
  freshDb,
  MINUTE_MS,
  NOW,
} from '../../sync/__tests__/harness.ts'

// The income-buckets write module (prd-06 wave 2, issue #493; Rulings 1,
// 4, 5). Each test starts from an empty, freshly migrated in-memory
// database (the sync harness's `freshDb`, so the survives-sync test can run
// a real sync over the recorded fixtures). Every value is invented.

beforeEach(async () => {
  await freshDb()
})
afterAll(closeDb)

const STAMP = '2026-11-30T00:00:00.000Z'
const LATER = new Date('2026-12-01T00:00:00.000Z')

const SET_A: BucketPercentages = {
  investments: 1000,
  trading: 500,
  spending: 6000,
  saving: 1500,
  emergency: 1000,
}
const SET_B: BucketPercentages = {
  investments: 2000,
  trading: 0,
  spending: 5000,
  saving: 2000,
  emergency: 1000,
}

const TARGET_KEYS = ['id', 'bucket', 'basis_points', 'updated_at']
const TAG_KEYS = ['id', 'account_id', 'bucket', 'updated_at']
const VERDICT_KEYS = ['id', 'transaction_id', 'verdict', 'updated_at']

function targets() {
  return db('bucket_targets').orderBy('id').select()
}
function tags() {
  return db('account_buckets').orderBy('id').select()
}
function verdicts() {
  return db('income_overrides').orderBy('id').select()
}

async function account(
  fields: {
    scope?: RowScope
    source?: 'akahu' | 'xero'
    role?: AccountRole
    name?: string
  } = {},
): Promise<number> {
  const source = fields.source ?? 'akahu'
  const [id] = await db('accounts').insert({
    source,
    akahu_id: source === 'akahu' ? `acc_invented_${Math.random()}` : null,
    scope: fields.scope ?? 'personal',
    name: fields.name ?? 'Invented account',
    created_at: STAMP,
    updated_at: STAMP,
  })
  if (fields.role !== undefined) {
    await db('account_settings').insert({
      account_id: id,
      role: fields.role,
      updated_at: STAMP,
    })
  }
  return id
}

async function transaction(status: 'settled' | 'pending'): Promise<number> {
  const [id] = await db('transactions').insert({
    account_id: 'acc_invented_everyday',
    date: '2026-11-28',
    amount_cents: 100_000,
    description: 'INVENTED PAY',
    status,
    source: 'akahu',
  })
  return id
}

describe('validatePercentages', () => {
  it('accepts every bucket totalling 10000, as sent', () => {
    expect(validatePercentages({ ...SET_A })).toStrictEqual({
      percentages: SET_A,
    })
  })

  it('accepts a bucket of 0', () => {
    expect(validatePercentages({ ...SET_B })).toStrictEqual({
      percentages: SET_B,
    })
  })

  it.each([
    ['null', null],
    ['an array', [1000, 500, 6000, 1500, 1000]],
    ['a string', 'investments'],
    ['a number', 10000],
  ])('refuses %s as the body', (_name, body) => {
    expect(validatePercentages(body)).toStrictEqual({
      error: 'Body must be a JSON object',
    })
  })

  it('names an unknown key, even beside all five buckets', () => {
    expect(validatePercentages({ ...SET_A, tax: 0 })).toStrictEqual({
      error: 'Unknown field: tax',
    })
  })

  it('names the missing bucket when fewer than five are sent', () => {
    const four = {
      investments: 1000,
      trading: 500,
      spending: 7000,
      saving: 1500,
    }
    expect(validatePercentages(four)).toStrictEqual({
      error: 'Missing field: emergency',
    })
  })

  it.each([
    ['a fraction', 1000.5],
    ['a numeric string', '1000'],
    ['null', null],
    ['a negative', -1],
    ['more than 10000', 10001],
    ['a boolean', true],
  ])('names the bucket whose value is %s', (_name, value) => {
    expect(validatePercentages({ ...SET_A, trading: value })).toStrictEqual({
      error: 'trading must be a whole number of basis points from 0 to 10000',
    })
  })

  it.each([
    ['under', { ...SET_A, emergency: 999 }, 9999],
    ['over', { ...SET_A, emergency: 1001 }, 10001],
    [
      'at zero',
      { investments: 0, trading: 0, spending: 0, saving: 0, emergency: 0 },
      0,
    ],
  ])('refuses a set %s 10000, naming the total', (_name, body, total) => {
    expect(validatePercentages(body)).toStrictEqual({
      error: `bucket basis points must total 10000, got ${total}`,
    })
  })
})

describe('savePercentages', () => {
  it('writes one row per bucket and answers the set', async () => {
    const saved = await savePercentages(SET_A, new Date(STAMP))

    expect(saved).toStrictEqual(SET_A)
    const rows = await targets()
    expect(rows).toHaveLength(5)
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([...TARGET_KEYS].sort())
      expect(row.updated_at).toBe(STAMP)
      expect(row.basis_points).toBe(
        SET_A[row.bucket as keyof BucketPercentages],
      )
    }
  })

  it('replaces a saved set in place, keeping each row', async () => {
    await savePercentages(SET_A, new Date(STAMP))
    const before = await targets()

    const saved = await savePercentages(SET_B, LATER)

    expect(saved).toStrictEqual(SET_B)
    const after = await targets()
    expect(after.map((r) => [r.id, r.bucket])).toEqual(
      before.map((r) => [r.id, r.bucket]),
    )
    expect(after.map((r) => r.basis_points)).toEqual(
      after.map((r) => SET_B[r.bucket as keyof BucketPercentages]),
    )
    expect(after.every((r) => r.updated_at === LATER.toISOString())).toBe(true)
  })

  it('throws a RangeError and writes nothing for a set that does not total 10000', async () => {
    await expect(savePercentages({ ...SET_A, emergency: 999 })).rejects.toThrow(
      new RangeError('bucket basis points must total 10000, got 9999'),
    )
    expect(await targets()).toHaveLength(0)
  })

  it('a failure part-way through the set leaves the previous set intact', async () => {
    await savePercentages(SET_A, new Date(STAMP))
    const before = await targets()
    // The last bucket written fails, after the other four were written in
    // the same transaction. An upsert fires BEFORE INSERT, then BEFORE
    // UPDATE on conflict, so both are caught.
    for (const event of ['INSERT', 'UPDATE']) {
      await db.raw(
        `CREATE TRIGGER fail_emergency_${event.toLowerCase()} BEFORE ${event} ON bucket_targets
         WHEN NEW.bucket = 'emergency' BEGIN SELECT RAISE(ABORT, 'invented failure'); END`,
      )
    }

    await expect(savePercentages(SET_B, LATER)).rejects.toThrow(
      'invented failure',
    )

    expect(await targets()).toStrictEqual(before)
  })

  it('a failure on a first save leaves no rows at all', async () => {
    await db.raw(
      `CREATE TRIGGER fail_emergency BEFORE INSERT ON bucket_targets
       WHEN NEW.bucket = 'emergency' BEGIN SELECT RAISE(ABORT, 'invented failure'); END`,
    )

    await expect(savePercentages(SET_A)).rejects.toThrow('invented failure')

    expect(await targets()).toHaveLength(0)
  })
})

describe('setAccountBucket', () => {
  it.each<[string, AccountRole | undefined]>([
    ['no role', undefined],
    ['the current role', 'current'],
    ['the savings role', 'savings'],
  ])('tags a personal Akahu account with %s', async (_name, role) => {
    const id = await account({ role })

    const stored = await setAccountBucket(id, 'saving', new Date(STAMP))

    expect(stored).toStrictEqual({ accountId: String(id), bucket: 'saving' })
    const rows = await tags()
    expect(rows).toHaveLength(1)
    expect(Object.keys(rows[0]).sort()).toEqual([...TAG_KEYS].sort())
    expect(rows[0]).toMatchObject({
      account_id: id,
      bucket: 'saving',
      updated_at: STAMP,
    })
  })

  it('re-tagging updates the row in place: its id is kept', async () => {
    const first = await account()
    const second = await account()
    await setAccountBucket(first, 'saving', new Date(STAMP))
    await setAccountBucket(second, 'saving', new Date(STAMP))
    const [firstRow] = await tags()

    await setAccountBucket(first, 'emergency', LATER)

    const rows = await tags()
    expect(rows).toHaveLength(2)
    // Still the lowest id: the earliest-tagged account of its bucket.
    expect(rows[0]).toStrictEqual({
      ...firstRow,
      bucket: 'emergency',
      updated_at: LATER.toISOString(),
    })
  })

  it('clearing deletes the row; clearing again is a no-op', async () => {
    const id = await account()
    await setAccountBucket(id, 'spending')

    expect(await setAccountBucket(id, null)).toStrictEqual({
      accountId: String(id),
      bucket: null,
    })
    expect(await tags()).toHaveLength(0)
    expect(await setAccountBucket(id, null)).toStrictEqual({
      accountId: String(id),
      bucket: null,
    })
  })

  it.each([
    ['a Strawb account', { scope: 'strawb' as const }, 'not_personal'],
    ['a Xero account', { source: 'xero' as const }, 'not_akahu'],
    ['a tax pot', { role: 'tax_pot' as const }, 'tax_pot'],
    ['a credit card', { role: 'credit_card' as const }, 'credit_card'],
  ])('refuses %s and writes nothing', async (_name, fields, reason) => {
    const id = await account(fields)

    expect(await setAccountBucket(id, 'saving')).toStrictEqual({
      refused: reason,
    })
    expect(await tags()).toHaveLength(0)
  })

  it('refusing a re-tag leaves the existing tag as it was', async () => {
    const id = await account()
    await setAccountBucket(id, 'saving', new Date(STAMP))
    const before = await tags()
    await db('account_settings').insert({
      account_id: id,
      role: 'tax_pot',
      updated_at: STAMP,
    })

    expect(await setAccountBucket(id, 'spending', LATER)).toStrictEqual({
      refused: 'tax_pot',
    })
    expect(await tags()).toStrictEqual(before)
  })

  it('clears a tag left on an account that has since become a tax pot', async () => {
    const id = await account()
    await setAccountBucket(id, 'saving')
    await db('account_settings').insert({
      account_id: id,
      role: 'tax_pot',
      updated_at: STAMP,
    })

    expect(await setAccountBucket(id, null)).toStrictEqual({
      accountId: String(id),
      bucket: null,
    })
    expect(await tags()).toHaveLength(0)
  })

  it('answers not_found for an unknown account and writes nothing', async () => {
    expect(await setAccountBucket(999_999, 'saving')).toBe('not_found')
    expect(await setAccountBucket(999_999, null)).toBe('not_found')
    expect(await tags()).toHaveLength(0)
  })
})

describe('setIncomeVerdict', () => {
  it('sets, changes in place and clears a verdict on a settled row', async () => {
    const id = await transaction('settled')

    expect(
      await setIncomeVerdict(id, 'not_income', new Date(STAMP)),
    ).toStrictEqual({
      transactionId: String(id),
      verdict: 'not_income',
    })
    const [set] = await verdicts()
    expect(Object.keys(set).sort()).toEqual([...VERDICT_KEYS].sort())
    expect(set).toMatchObject({
      transaction_id: id,
      verdict: 'not_income',
      updated_at: STAMP,
    })

    expect(await setIncomeVerdict(id, 'income', LATER)).toStrictEqual({
      transactionId: String(id),
      verdict: 'income',
    })
    expect(await verdicts()).toStrictEqual([
      { ...set, verdict: 'income', updated_at: LATER.toISOString() },
    ])

    expect(await setIncomeVerdict(id, null)).toStrictEqual({
      transactionId: String(id),
      verdict: null,
    })
    expect(await verdicts()).toHaveLength(0)
  })

  it.each(['income', 'not_income', null] as const)(
    'refuses a pending row (verdict %s) and writes nothing',
    async (verdict) => {
      const id = await transaction('pending')

      expect(await setIncomeVerdict(id, verdict)).toBe('pending')
      expect(await verdicts()).toHaveLength(0)
    },
  )

  it('answers not_found for an unknown row and writes nothing', async () => {
    expect(await setIncomeVerdict(999_999, 'income')).toBe('not_found')
    expect(await verdicts()).toHaveLength(0)
  })
})

describe('readBucketsSettings', () => {
  const RESPONSE_KEYS = ['percentages', 'accounts']
  const ACCOUNT_KEYS = ['id', 'name', 'bucket']

  it('answers null percentages and no accounts on an empty database', async () => {
    const read = await readBucketsSettings()

    expect(read).toStrictEqual({ percentages: null, accounts: [] })
    expect(Object.keys(read).sort()).toEqual([...RESPONSE_KEYS].sort())
  })

  it('answers the saved set as stored', async () => {
    await savePercentages(SET_A, new Date(STAMP))

    expect((await readBucketsSettings()).percentages).toStrictEqual(SET_A)
  })

  it('answers null percentages while any bucket has no row', async () => {
    // Fewer than five rows can only come from outside savePercentages,
    // which writes every row or none; the read still refuses half a set.
    await db('bucket_targets').insert(
      BUCKETS.filter((bucket) => bucket !== 'emergency').map((bucket) => ({
        bucket,
        basis_points: 2500,
        updated_at: STAMP,
      })),
    )

    expect((await readBucketsSettings()).percentages).toBeNull()
  })

  it('lists each taggable account in id order with its bucket or null, and nothing else', async () => {
    const plain = await account({ name: 'Invented everyday' })
    await account({ scope: 'strawb', name: 'Invented business' })
    const savings = await account({ role: 'savings', name: 'Invented saver' })
    await account({ role: 'tax_pot', name: 'Invented tax pot' })
    await account({ role: 'credit_card', name: 'Invented card' })
    await account({ source: 'xero', name: 'Invented ledger' })
    await setAccountBucket(savings, 'emergency', new Date(STAMP))
    // Columns the read must never carry, filled so a leak would show.
    await db('accounts').update({
      formatted_account: '00-0000-0000000-00',
      balance_cents: 123_456,
      available_balance_cents: 123_456,
    })

    const read = await readBucketsSettings()

    expect(read.accounts).toStrictEqual([
      { id: String(plain), name: 'Invented everyday', bucket: null },
      { id: String(savings), name: 'Invented saver', bucket: 'emergency' },
    ])
    for (const entry of read.accounts) {
      expect(Object.keys(entry).sort()).toEqual([...ACCOUNT_KEYS].sort())
    }
  })

  it('does not list an account whose tag predates its becoming a tax pot', async () => {
    const id = await account()
    await setAccountBucket(id, 'saving', new Date(STAMP))
    await db('account_settings').insert({
      account_id: id,
      role: 'tax_pot',
      updated_at: STAMP,
    })

    expect((await readBucketsSettings()).accounts).toStrictEqual([])
  })

  it('lists exactly the accounts setAccountBucket accepts, over every source, scope and role', async () => {
    const roles: (AccountRole | undefined)[] = [undefined, ...ACCOUNT_ROLES]
    const ids: number[] = []
    for (const source of ['akahu', 'xero'] as const) {
      for (const scope of ROW_SCOPES) {
        for (const role of roles) {
          ids.push(await account({ source, scope, role }))
        }
      }
    }

    // Read first: the writes below tag every account they accept.
    const listed = (await readBucketsSettings()).accounts.map((a) => a.id)
    const accepted: string[] = []
    for (const id of ids) {
      const stored = await setAccountBucket(id, 'saving')
      if (typeof stored === 'object' && !('refused' in stored)) {
        accepted.push(String(id))
      }
    }

    // Both sides non-trivial, so agreement is not two empty lists.
    expect(accepted.length).toBeGreaterThan(0)
    expect(accepted.length).toBeLessThan(ids.length)
    expect(listed).toStrictEqual(accepted)
  })
})

describe('the three tables survive a sync (prd-06 Done-when 4, Ruling 4)', () => {
  it('a sync over the fixtures leaves every percentage, tag and verdict row as it was', async () => {
    const first = await runSync({
      client: fakeAkahu().client,
      db,
      now: () => NOW,
    })
    expect(first.outcome).toBe('success')

    const everyday: { id: number } = await db('accounts')
      .where({ akahu_id: 'acc_fixture0001everyday' })
      .first('id')
    const savings: { id: number } = await db('accounts')
      .where({ akahu_id: 'acc_fixture0002savings' })
      .first('id')
    const settled: { id: number }[] = await db('transactions')
      .where({ status: 'settled' })
      .orderBy('id')
      .select('id')
    expect(settled.length).toBeGreaterThanOrEqual(2)

    await savePercentages(SET_A, new Date(STAMP))
    expect(
      await setAccountBucket(everyday.id, 'spending', new Date(STAMP)),
    ).toMatchObject({ bucket: 'spending' })
    expect(
      await setAccountBucket(savings.id, 'saving', new Date(STAMP)),
    ).toMatchObject({ bucket: 'saving' })
    expect(
      await setIncomeVerdict(settled[0].id, 'not_income', new Date(STAMP)),
    ).toMatchObject({ verdict: 'not_income' })
    expect(
      await setIncomeVerdict(settled[1].id, 'income', new Date(STAMP)),
    ).toMatchObject({ verdict: 'income' })

    const before = {
      targets: await targets(),
      tags: await tags(),
      verdicts: await verdicts(),
    }
    expect(before.targets).toHaveLength(5)
    expect(before.tags).toHaveLength(2)
    expect(before.verdicts).toHaveLength(2)

    const second = await runSync({
      client: fakeAkahu().client,
      db,
      now: () => at(60 * MINUTE_MS),
    })

    // A real second run: it rewrote the pending mirror, the one delete
    // that could meet a verdict's foreign key.
    expect(second).toMatchObject({ outcome: 'success' })
    expect(second).toHaveProperty('pendingMirroredCount')
    expect(
      (second as { pendingMirroredCount: number }).pendingMirroredCount,
    ).toBeGreaterThan(0)
    expect({
      targets: await targets(),
      tags: await tags(),
      verdicts: await verdicts(),
    }).toStrictEqual(before)
  })
})
