import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import connection from '../../../server/db/connection.ts'
import {
  closeDb,
  freshApp,
  serveOnLoopback,
  type LoopbackApi,
} from '../../../server/test-utils/app.ts'

// Contract test (issues #493, #519): the income-buckets settings read and
// write functions against the real Express app over an in-memory database,
// so the method, path and payload the client sends are the ones the server
// accepts, and a refusal reaches the screen as the server's own message.
// Every value is invented.

let served: LoopbackApi | undefined
let api: typeof import('../bucketsSettings.ts')

beforeAll(async () => {
  served = await serveOnLoopback(await freshApp())
  const { address, port } = served.address
  // http.ts resolves its base URL from the page; give it this server.
  ;(globalThis as { document?: unknown }).document = {
    baseURI: `http://${address}:${port}/`,
  }
  api = await import('../bucketsSettings.ts')
})

beforeEach(async () => {
  await freshApp()
})

afterAll(async () => {
  await served?.close()
  await closeDb()
  delete (globalThis as { document?: unknown }).document
})

const STAMP = '2026-11-30T00:00:00.000Z'

const SET = {
  investments: 1000,
  trading: 500,
  spending: 6000,
  saving: 1500,
  emergency: 1000,
}

async function insertAccount(role?: 'tax_pot'): Promise<string> {
  const [id] = await connection('accounts').insert({
    source: 'akahu',
    akahu_id: 'acc_invented_1',
    scope: 'personal',
    name: 'Invented account',
    created_at: STAMP,
    updated_at: STAMP,
  })
  if (role !== undefined) {
    await connection('account_settings').insert({
      account_id: id,
      role,
      updated_at: STAMP,
    })
  }
  return String(id)
}

async function insertTransaction(
  status: 'settled' | 'pending',
): Promise<string> {
  const [id] = await connection('transactions').insert({
    account_id: 'acc_invented_1',
    date: '2026-11-28',
    amount_cents: 100_000,
    description: 'INVENTED PAY',
    status,
    source: 'akahu',
  })
  return String(id)
}

describe('settings read', () => {
  it('reads null percentages and no accounts before anything is saved', async () => {
    expect(await api.grabBucketsSettings()).toStrictEqual({
      percentages: null,
      accounts: [],
    })
  })

  it('reads back what the writes saved', async () => {
    const id = await insertAccount()
    await api.savePercentages(SET)
    await api.setAccountBucket(id, 'spending')

    const read = await api.grabBucketsSettings()

    expect(read).toStrictEqual({
      percentages: SET,
      accounts: [{ id, name: 'Invented account', bucket: 'spending' }],
    })
    expect(Object.keys(read).sort()).toEqual(['accounts', 'percentages'])
    expect(Object.keys(read.accounts[0]).sort()).toEqual([
      'bucket',
      'id',
      'name',
    ])
  })
})

describe('percentages', () => {
  it('saves the set and answers it', async () => {
    expect(await api.savePercentages(SET)).toStrictEqual(SET)
    const rows = await connection('bucket_targets').select(
      'bucket',
      'basis_points',
    )
    expect(
      Object.fromEntries(rows.map((r) => [r.bucket, r.basis_points])),
    ).toStrictEqual(SET)
  })

  it("rejects a set that does not total 10000 with the server's message", async () => {
    await expect(
      api.savePercentages({ ...SET, emergency: 999 }),
    ).rejects.toThrow(
      new Error('bucket basis points must total 10000, got 9999'),
    )
  })
})

describe('account bucket', () => {
  it('sets and clears a tag', async () => {
    const id = await insertAccount()

    expect(await api.setAccountBucket(id, 'saving')).toStrictEqual({
      accountId: id,
      bucket: 'saving',
    })
    expect(await connection('account_buckets').select('bucket')).toEqual([
      { bucket: 'saving' },
    ])

    expect(await api.clearAccountBucket(id)).toStrictEqual({
      accountId: id,
      bucket: null,
    })
    expect(await connection('account_buckets').select()).toHaveLength(0)
  })

  it("rejects a tax pot with the server's message", async () => {
    const id = await insertAccount('tax_pot')

    await expect(api.setAccountBucket(id, 'saving')).rejects.toThrow(
      new Error('A tax pot cannot take a bucket'),
    )
  })

  it('rejects an unknown account with Account not found', async () => {
    await expect(api.setAccountBucket('999999', 'saving')).rejects.toThrow(
      new Error('Account not found'),
    )
  })
})

describe('income verdict', () => {
  it('sets, changes and clears a verdict', async () => {
    const id = await insertTransaction('settled')

    expect(await api.setIncomeVerdict(id, 'not_income')).toStrictEqual({
      transactionId: id,
      verdict: 'not_income',
    })
    expect(await api.setIncomeVerdict(id, 'income')).toStrictEqual({
      transactionId: id,
      verdict: 'income',
    })
    expect(await connection('income_overrides').select('verdict')).toEqual([
      { verdict: 'income' },
    ])

    expect(await api.clearIncomeVerdict(id)).toStrictEqual({
      transactionId: id,
      verdict: null,
    })
    expect(await connection('income_overrides').select()).toHaveLength(0)
  })

  it("rejects a pending row with the server's message", async () => {
    const id = await insertTransaction('pending')

    await expect(api.setIncomeVerdict(id, 'income')).rejects.toThrow(
      new Error(
        'Transaction is still pending; it can take a verdict once it settles',
      ),
    )
  })
})
