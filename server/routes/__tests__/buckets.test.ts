import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import connection from '../../db/connection.ts'
import * as bucketsDb from '../../db/buckets.ts'
import {
  closeDb,
  freshApp,
  serveOnLoopback,
  type LoopbackApi,
} from '../../test-utils/app.ts'
import type {
  BucketLine,
  IncomeBucketsReady,
} from '../../../shared/income-buckets.ts'

// The real data module, behind a spy, so a test can see whether the route
// read anything and make it throw.
vi.mock('../../db/buckets.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../db/buckets.ts')>()
  return { ...real, readBuckets: vi.fn(real.readBuckets) }
})

// /api/v1/buckets (prd-06, #492), over HTTP against the real app and a fresh
// in-memory database. The clock is fixed at 23:30 UTC on 26 November 2026,
// 12:30 NZDT on Friday the 27th; payday is Tuesday, so the week runs from
// the 24th. Every value below is invented.

let served: LoopbackApi | undefined
let api: LoopbackApi['api']

const NOW_ISO = '2026-11-26T23:30:00.000Z'

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW_ISO)
  served = await serveOnLoopback(await freshApp())
  api = served.api
})

afterEach(async () => {
  await served?.close() // beforeEach can fail before the server listens
  served = undefined
  vi.useRealTimers()
  vi.mocked(bucketsDb.readBuckets).mockClear()
  vi.restoreAllMocks()
})

afterAll(closeDb)

const STAMP = '2026-11-01T00:00:00.000Z'

type Row = Record<string, unknown>

async function insertAll(table: string, rows: Row[]) {
  // One insert per row: a multi-row insert binds NULL for a key a row
  // leaves out, which would skip the column defaults.
  for (const row of rows) await connection(table).insert(row)
}

// Account numbers, Akahu ids, connection ids and account names: never in a
// payload. The result type names an account only by its row id.
const SECRET_TOKENS = [
  'acc_sentinel_',
  '00-SENT-',
  'conn_sentinel_',
  'Sentinel Everyday',
  'Sentinel Saver',
  'Sentinel Card',
  'Sentinel Business',
]

// Row ids chosen so the earliest tag is not the lowest account id.
const EVERYDAY = { id: 21, akahu: 'acc_sentinel_everyday' }
const SAVER_B = { id: 22, akahu: 'acc_sentinel_saver_b' }
const SAVER_A = { id: 23, akahu: 'acc_sentinel_saver_a' }
const CARD = { id: 24, akahu: 'acc_sentinel_card' }
const BUSINESS = { id: 25, akahu: 'acc_sentinel_business' }

async function seedAccounts() {
  await insertAll(
    'accounts',
    [
      { ...EVERYDAY, scope: 'personal', name: 'Sentinel Everyday' },
      { ...SAVER_B, scope: 'personal', name: 'Sentinel Saver B' },
      { ...SAVER_A, scope: 'personal', name: 'Sentinel Saver A' },
      { ...CARD, scope: 'personal', name: 'Sentinel Card' },
      { ...BUSINESS, scope: 'strawb', name: 'Sentinel Business' },
    ].map(({ id, akahu, ...rest }, n) => ({
      id,
      akahu_id: akahu,
      source: 'akahu',
      formatted_account: `00-SENT-000${n}-00`,
      connection_id: 'conn_sentinel_bank',
      balance_cents: 123456,
      created_at: STAMP,
      updated_at: STAMP,
      ...rest,
    })),
  )
  // Everyday has no role row.
  await insertAll(
    'account_settings',
    [
      { account_id: SAVER_B.id, role: 'savings' },
      { account_id: SAVER_A.id, role: 'savings' },
      { account_id: CARD.id, role: 'credit_card' },
      { account_id: BUSINESS.id, role: 'current' },
    ].map((row) => ({ ...row, updated_at: STAMP })),
  )
  await insertAll('settings', [
    { key: 'payday_weekday', value: '2', updated_at: STAMP },
  ])
  // Saver A is tagged before Saver B, so saving's account is Saver A.
  await insertAll(
    'account_buckets',
    [
      { id: 1, account_id: SAVER_A.id, bucket: 'saving' },
      { id: 2, account_id: SAVER_B.id, bucket: 'saving' },
      { id: 3, account_id: EVERYDAY.id, bucket: 'spending' },
    ].map((row) => ({ ...row, updated_at: STAMP })),
  )
}

async function seedPercentages() {
  await insertAll(
    'bucket_targets',
    [
      { bucket: 'investments', basis_points: 1000 },
      { bucket: 'trading', basis_points: 1000 },
      { bucket: 'spending', basis_points: 5000 },
      { bucket: 'saving', basis_points: 2000 },
      { bucket: 'emergency', basis_points: 1000 },
    ].map((row) => ({ ...row, updated_at: STAMP })),
  )
}

/** A settled row on NZ date `day` (midnight UTC is 13:00 NZDT). */
async function addTx(
  account: { akahu: string },
  day: string,
  amountCents: number,
  fields: Row = {},
): Promise<string> {
  const [id] = await connection('transactions').insert({
    account_id: account.akahu,
    date: `${day}T00:00:00.000Z`,
    amount_cents: amountCents,
    description: 'INVENTED TEXT',
    status: 'settled',
    source: 'akahu',
    category: null,
    category_source: 'akahu',
    ...fields,
  })
  return String(id)
}

/** An own-account transfer: both legs on one NZ date. */
async function transfer(
  from: { akahu: string },
  to: { akahu: string },
  day: string,
  amountCents: number,
): Promise<{ out: string; into: string }> {
  const out = await addTx(from, day, -amountCents)
  const into = await addTx(to, day, amountCents)
  return { out, into }
}

/** Pay of 1000.00 into Everyday on payday, and the week's percentages. */
async function seedWeek(): Promise<string> {
  await seedAccounts()
  await seedPercentages()
  return addTx(EVERYDAY, '2026-11-24', 100000, { description: 'INVENTED PAY' })
}

async function read(scope = 'personal'): Promise<IncomeBucketsReady> {
  const res = await api.get(`/api/v1/buckets?scope=${scope}`)
  expect(res.status).toBe(200)
  expect(res.body.state).toBe('ready')
  return res.body as IncomeBucketsReady
}

function line(body: IncomeBucketsReady, bucket: string): BucketLine {
  const found = body.buckets.find((b) => b.bucket === bucket)
  if (found === undefined) throw new Error(`no ${bucket} line`)
  return found
}

function netOf(body: IncomeBucketsReady, bucket: string): number {
  const l = line(body, bucket)
  if (l.tracking !== 'tracked') throw new Error(`${bucket} is not tracked`)
  return l.netPlacementCents
}

const READY_KEYS = [
  'state',
  'weekStart',
  'today',
  'incomeSoFarCents',
  'buckets',
  'spending',
  'countedInflows',
  'excludedInflows',
]
const TRACKED_KEYS = [
  'bucket',
  'basisPoints',
  'targetCents',
  'tracking',
  'moveToAccountId',
  'netPlacementCents',
  'movedCents',
  'owedCents',
  'aboveTargetCents',
]
const UNTRACKED_KEYS = ['bucket', 'basisPoints', 'targetCents', 'tracking']
const COUNTED_KEYS = [
  'transactionId',
  'accountId',
  'date',
  'amountCents',
  'description',
  'forced',
]
const EXCLUDED_KEYS = [
  'transactionId',
  'accountId',
  'date',
  'amountCents',
  'description',
  'reason',
]

const sorted = (keys: readonly string[]) => [...keys].sort()

describe('GET /api/v1/buckets', () => {
  it('answers the week’s result from synced rows, with exactly the type’s keys', async () => {
    const pay = await seedWeek()
    const { into } = await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)

    const res = await api.get('/api/v1/buckets?scope=personal')

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual({
      state: 'ready',
      weekStart: '2026-11-24',
      today: '2026-11-27',
      incomeSoFarCents: 100000,
      buckets: [
        {
          bucket: 'investments',
          basisPoints: 1000,
          targetCents: 10000,
          tracking: 'not_tracked',
        },
        {
          bucket: 'trading',
          basisPoints: 1000,
          targetCents: 10000,
          tracking: 'not_tracked',
        },
        {
          bucket: 'spending',
          basisPoints: 5000,
          targetCents: 50000,
          tracking: 'tracked',
          moveToAccountId: String(EVERYDAY.id),
          netPlacementCents: 85000,
          movedCents: 85000,
          owedCents: 0,
          aboveTargetCents: 35000,
        },
        {
          bucket: 'saving',
          basisPoints: 2000,
          targetCents: 20000,
          tracking: 'tracked',
          moveToAccountId: String(SAVER_A.id),
          netPlacementCents: 15000,
          movedCents: 15000,
          owedCents: 5000,
          aboveTargetCents: 0,
        },
        {
          bucket: 'emergency',
          basisPoints: 1000,
          targetCents: 10000,
          tracking: 'not_tracked',
        },
      ],
      spending: { spentCents: 0, uncategorisedCents: 0 },
      countedInflows: [
        {
          transactionId: pay,
          accountId: String(EVERYDAY.id),
          date: '2026-11-24',
          amountCents: 100000,
          description: 'INVENTED PAY',
          forced: false,
        },
      ],
      excludedInflows: [
        {
          transactionId: into,
          accountId: String(SAVER_B.id),
          date: '2026-11-25',
          amountCents: 15000,
          description: 'INVENTED TEXT',
          reason: 'own_transfer',
        },
      ],
    })
    // toStrictEqual above already refuses an extra key; these name the sets.
    const body = res.body as IncomeBucketsReady
    expect(sorted(Object.keys(body))).toEqual(sorted(READY_KEYS))
    for (const l of body.buckets) {
      expect(sorted(Object.keys(l))).toEqual(
        sorted(l.tracking === 'tracked' ? TRACKED_KEYS : UNTRACKED_KEYS),
      )
    }
    expect(sorted(Object.keys(body.spending))).toEqual(
      sorted(['spentCents', 'uncategorisedCents']),
    )
    for (const c of body.countedInflows)
      expect(sorted(Object.keys(c))).toEqual(sorted(COUNTED_KEYS))
    for (const e of body.excludedInflows)
      expect(sorted(Object.keys(e))).toEqual(sorted(EXCLUDED_KEYS))
  })

  it('carries no account number, Akahu id, connection id or account name', async () => {
    await seedWeek()
    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)

    for (const scope of ['all', 'personal']) {
      const res = await api.get(`/api/v1/buckets?scope=${scope}`)
      expect(res.status).toBe(200)
      for (const token of SECRET_TOKENS) {
        expect(res.text, token).not.toContain(token)
      }
    }
  })

  it('answers percentages_not_set, and no figure, until a set is saved', async () => {
    await seedAccounts()
    await addTx(EVERYDAY, '2026-11-24', 100000)

    const res = await api.get('/api/v1/buckets?scope=all')

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual({
      state: 'percentages_not_set',
      weekStart: '2026-11-24',
      today: '2026-11-27',
    })
    expect(sorted(Object.keys(res.body))).toEqual(
      sorted(['state', 'weekStart', 'today']),
    )
  })
})

// prd-06 Done-when 5: moved follows the bank.
describe('moved follows the bank', () => {
  it('a transfer into a tagged account raises that bucket’s net placement by its amount on the next read', async () => {
    await seedWeek()
    const before = await read()

    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)
    const after = await read()

    expect(netOf(after, 'saving') - netOf(before, 'saving')).toBe(15000)
    // The source bucket loses it; the transfer is not income.
    expect(netOf(after, 'spending') - netOf(before, 'spending')).toBe(-15000)
    expect(after.incomeSoFarCents).toBe(before.incomeSoFarCents)
  })

  it('a transfer between two accounts of one bucket changes nothing', async () => {
    await seedWeek()
    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)
    const before = await read()

    await transfer(SAVER_B, SAVER_A, '2026-11-26', 5000)
    const after = await read()

    expect(after.buckets).toStrictEqual(before.buckets)
    expect(after.incomeSoFarCents).toBe(before.incomeSoFarCents)
    expect(after.countedInflows).toStrictEqual(before.countedInflows)
  })

  it('a credit-card repayment lowers no bucket', async () => {
    await seedWeek()
    await addTx(CARD, '2026-11-25', -3000, { category: 'Cafes Invented' })
    const before = await read()

    await transfer(EVERYDAY, CARD, '2026-11-26', 3000)
    const after = await read()

    expect(after.buckets).toStrictEqual(before.buckets)
    // The purchase is spent once; the repayment is not spent again.
    expect(after.spending).toStrictEqual({
      spentCents: 3000,
      uncategorisedCents: 0,
    })
    expect(after.spending).toStrictEqual(before.spending)
  })

  it('counts a forced-income transfer leg once, as income, not again as a leg in', async () => {
    await seedWeek()
    const { into } = await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)
    await insertAll('income_overrides', [
      { transaction_id: Number(into), verdict: 'income', updated_at: STAMP },
    ])

    const body = await read()

    expect(body.incomeSoFarCents).toBe(115000)
    expect(netOf(body, 'saving')).toBe(15000)
    expect(netOf(body, 'spending')).toBe(85000)
    expect(
      body.countedInflows.filter((c) => c.transactionId === into),
    ).toStrictEqual([
      {
        transactionId: into,
        accountId: String(SAVER_B.id),
        date: '2026-11-25',
        amountCents: 15000,
        description: 'INVENTED TEXT',
        forced: true,
      },
    ])
    expect(body.excludedInflows.map((e) => e.transactionId)).not.toContain(
      into,
    )
  })

  it('pairs a transfer leg dated two days before the week, so its inflow is not income', async () => {
    await seedWeek()
    // Sunday the 22nd at 01:00 NZDT is stored on Saturday the 21st in UTC.
    await connection('transactions').insert({
      account_id: EVERYDAY.akahu,
      date: '2026-11-21T12:00:00.000Z',
      amount_cents: -7000,
      description: 'INVENTED TEXT',
      status: 'settled',
      source: 'akahu',
      category: null,
      category_source: 'akahu',
    })
    await addTx(SAVER_B, '2026-11-24', 7000)

    const body = await read()

    expect(body.incomeSoFarCents).toBe(100000)
    expect(body.excludedInflows.map((e) => e.reason)).toStrictEqual([
      'own_transfer',
    ])
  })
})

// prd-06 Ruling 5 and Done-when 6: the instruction's account.
describe('the instruction', () => {
  it('names the bucket’s earliest-tagged account while money is owed, and owes nothing once it is moved', async () => {
    await seedWeek()

    const owed = line(await read(), 'saving')
    expect(owed).toMatchObject({
      tracking: 'tracked',
      // Saver A has the lowest tag id, though Saver B has the lower row id.
      moveToAccountId: String(SAVER_A.id),
      owedCents: 20000,
    })

    // Moved into the other saving account: still the same named account,
    // and nothing owed.
    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 20000)
    const paid = line(await read(), 'saving')
    expect(paid).toMatchObject({
      moveToAccountId: String(SAVER_A.id),
      movedCents: 20000,
      owedCents: 0,
    })
  })

  it('a bucket with no tagged account names no account and carries no moved or owed', async () => {
    await seedWeek()

    const body = await read()

    for (const bucket of ['investments', 'trading', 'emergency']) {
      expect(sorted(Object.keys(line(body, bucket)))).toEqual(
        sorted(UNTRACKED_KEYS),
      )
    }
  })
})

// prd-06 Done-when 9.
describe('scope', () => {
  it('strawb answers 204 with no body and reads nothing', async () => {
    await seedWeek()

    const res = await api.get('/api/v1/buckets?scope=strawb')

    expect(res.status).toBe(204)
    expect(res.text).toBe('')
    expect(res.headers['content-type']).toBeUndefined()
    expect(vi.mocked(bucketsDb.readBuckets)).not.toHaveBeenCalled()
  })

  it('all and personal answer the same personal figures', async () => {
    await seedWeek()
    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)
    await addTx(EVERYDAY, '2026-11-26', -2500, { category: 'Cafes Invented' })

    const all = await api.get('/api/v1/buckets?scope=all')
    const personal = await api.get('/api/v1/buckets?scope=personal')

    expect(all.status).toBe(200)
    expect(all.body.state).toBe('ready')
    expect(all.body).toStrictEqual(personal.body)
  })

  it('a Strawb row changes no figure', async () => {
    await seedWeek()
    await transfer(EVERYDAY, SAVER_B, '2026-11-25', 15000)
    const before = await read('all')

    // Strawb revenue, a Strawb purchase, and a tag on the Strawb account.
    // No amount equals a personal inflow, so no drawing is made.
    await addTx(BUSINESS, '2026-11-25', 40000, { description: 'INVENTED PAY' })
    await addTx(BUSINESS, '2026-11-26', -1234, { category: 'Software Invented' })
    await insertAll('account_buckets', [
      {
        id: 4,
        account_id: BUSINESS.id,
        bucket: 'investments',
        updated_at: STAMP,
      },
    ])
    const after = await read('all')

    expect(after).toStrictEqual(before)
    expect(await read('personal')).toStrictEqual(before)
  })
})

describe('refusals and errors', () => {
  it.each([
    ['/api/v1/buckets', 'no scope'],
    ['/api/v1/buckets?scope=business', 'an unknown scope'],
    ['/api/v1/buckets?scope=PERSONAL', 'a scope in the wrong case'],
  ])('%s (%s) is a 400 with the overview’s text', async (path) => {
    const res = await api.get(path)

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({
      error: 'scope must be all, personal or strawb',
    })
    expect(vi.mocked(bucketsDb.readBuckets)).not.toHaveBeenCalled()
  })

  it.each(['post', 'put', 'patch', 'delete'] as const)(
    '%s /api/v1/buckets reaches no handler',
    async (method) => {
      await seedWeek()

      const res = await api[method]('/api/v1/buckets?scope=personal').send({
        saving: 10000,
      })

      // server.ts's JSON 404 for an /api path no router answered.
      expect(res.status).toBe(404)
      expect(res.body).toStrictEqual({ error: 'Not found' })
      expect(vi.mocked(bucketsDb.readBuckets)).not.toHaveBeenCalled()
      expect(await connection('bucket_targets').count({ n: '*' })).toEqual([
        { n: 5 },
      ])
    },
  )

  it('a BucketsDataError answers 500 with its own text and logs only its class', async () => {
    await seedAccounts()
    await seedPercentages()
    // A row with no date is refused, not silently left out.
    await connection('transactions').insert({
      account_id: EVERYDAY.akahu,
      date: null,
      amount_cents: 500,
      status: 'settled',
      source: 'akahu',
      category_source: 'akahu',
    })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await api.get('/api/v1/buckets?scope=personal')

    expect(res.status).toBe(500)
    expect(res.body).toStrictEqual({ error: 'a transaction is incomplete' })
    expect(log.mock.calls).toStrictEqual([
      ['buckets: could not read buckets', 'BucketsDataError'],
    ])
  })

  it('any other failure answers 500 with a generic text and logs only its class', async () => {
    const secret = 'SELECT * FROM transactions WHERE account_id = acc_sentinel_x'
    vi.mocked(bucketsDb.readBuckets).mockRejectedValueOnce(new Error(secret))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await api.get('/api/v1/buckets?scope=all')

    expect(res.status).toBe(500)
    expect(res.body).toStrictEqual({ error: 'Could not read buckets' })
    expect(log.mock.calls).toStrictEqual([
      ['buckets: could not read buckets', 'Error'],
    ])
    expect(res.text).not.toContain('acc_sentinel_')
  })
})
