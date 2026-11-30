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
import {
  closeDb,
  freshApp,
  serveOnLoopback,
  type LoopbackApi,
} from '../../test-utils/app.ts'
import type { AccountRole, RowScope } from '../../../shared/contracts.ts'

// /api/v1/buckets-settings (prd-06 wave 2, issues #493, #519; Rulings 1,
// 4, 5, 11): reading what Settings shows, and saving the five percentages,
// an account's bucket tag and a row's income verdict, over the real app and
// a fresh in-memory database. The module's rules are tested in
// server/db/__tests__/buckets-settings.test.ts; this file pins the HTTP
// surface: status, body, the site check, and that a refusal writes nothing.
// Every value is invented.

let served: LoopbackApi | undefined
let api: LoopbackApi['api']

beforeEach(async () => {
  served = await serveOnLoopback(await freshApp())
  api = served.api
})

afterEach(async () => {
  vi.restoreAllMocks()
  await served?.close() // beforeEach can fail before the server listens
  served = undefined
})

afterAll(closeDb)

const STAMP = '2026-11-30T00:00:00.000Z'
const BASE = '/api/v1/buckets-settings'

const SET_A = {
  investments: 1000,
  trading: 500,
  spending: 6000,
  saving: 1500,
  emergency: 1000,
}
const SET_B = {
  investments: 2000,
  trading: 0,
  spending: 5000,
  saving: 2000,
  emergency: 1000,
}

function targets() {
  return connection('bucket_targets').orderBy('id').select()
}
function tags() {
  return connection('account_buckets').orderBy('id').select()
}
function verdicts() {
  return connection('income_overrides').orderBy('id').select()
}

let accountSeq = 0
async function account(
  fields: {
    scope?: RowScope
    source?: 'akahu' | 'xero'
    role?: AccountRole
    name?: string
  } = {},
): Promise<number> {
  const source = fields.source ?? 'akahu'
  accountSeq += 1
  const [id] = await connection('accounts').insert({
    source,
    akahu_id: source === 'akahu' ? `acc_invented_${accountSeq}` : null,
    scope: fields.scope ?? 'personal',
    name: fields.name ?? 'Invented account',
    created_at: STAMP,
    updated_at: STAMP,
  })
  if (fields.role !== undefined) {
    await connection('account_settings').insert({
      account_id: id,
      role: fields.role,
      updated_at: STAMP,
    })
  }
  return id
}

async function transaction(status: 'settled' | 'pending'): Promise<number> {
  const [id] = await connection('transactions').insert({
    account_id: 'acc_invented_everyday',
    date: '2026-11-28',
    amount_cents: 100_000,
    description: 'INVENTED PAY',
    status,
    source: 'akahu',
  })
  return id
}

// A JSON body that is not an object. Only an array reaches a route: a bare
// string, number or null is refused by express.json's strict mode first,
// with the app's own 400 (see the test under PUT /percentages).
const NOT_OBJECT: [string, unknown][] = [['an array', [1, 2]]]

describe('GET /', () => {
  const RESPONSE_KEYS = ['percentages', 'accounts']
  const ACCOUNT_KEYS = ['id', 'name', 'bucket']

  it('answers null percentages and no accounts before anything is saved', async () => {
    const res = await api.get(BASE)

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual({ percentages: null, accounts: [] })
    expect(Object.keys(res.body).sort()).toEqual([...RESPONSE_KEYS].sort())
  })

  it('answers the saved set and each taggable account with its bucket, and no other account column', async () => {
    await api.put(`${BASE}/percentages`).send(SET_A)
    const everyday = await account({ name: 'Invented everyday' })
    const saver = await account({ role: 'savings', name: 'Invented saver' })
    await account({ scope: 'strawb', name: 'Invented business' })
    await account({ source: 'xero', name: 'Invented ledger' })
    await account({ role: 'tax_pot', name: 'Invented tax pot' })
    await account({ role: 'credit_card', name: 'Invented card' })
    await api.put(`${BASE}/accounts/${saver}`).send({ bucket: 'saving' })
    await connection('accounts').update({
      formatted_account: '00-0000-0000000-00',
      balance_cents: 123_456,
      available_balance_cents: 123_456,
    })

    const res = await api.get(BASE)

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual({
      percentages: SET_A,
      accounts: [
        { id: String(everyday), name: 'Invented everyday', bucket: null },
        { id: String(saver), name: 'Invented saver', bucket: 'saving' },
      ],
    })
    expect(Object.keys(res.body).sort()).toEqual([...RESPONSE_KEYS].sort())
    for (const entry of res.body.accounts) {
      expect(Object.keys(entry).sort()).toEqual([...ACCOUNT_KEYS].sort())
    }
    expect(res.text).not.toContain('acc_invented_')
    expect(res.text).not.toContain('00-0000-0000000-00')
    expect(res.text).not.toContain('123456')
  })

  it('every account it lists, PUT /accounts/:id accepts', async () => {
    for (const role of [undefined, 'current', 'savings'] as const) {
      await account({ role })
    }
    await account({ role: 'tax_pot' })

    const res = await api.get(BASE)
    expect(res.body.accounts).toHaveLength(3)

    for (const { id } of res.body.accounts as { id: string }[]) {
      const put = await api
        .put(`${BASE}/accounts/${id}`)
        .send({ bucket: 'trading' })
      expect(put.status).toBe(200)
    }
  })

  it('writes nothing', async () => {
    await api.put(`${BASE}/percentages`).send(SET_A)
    const id = await account()
    await api.put(`${BASE}/accounts/${id}`).send({ bucket: 'saving' })
    const before = { targets: await targets(), tags: await tags() }

    await api.get(BASE)

    expect({ targets: await targets(), tags: await tags() }).toStrictEqual(
      before,
    )
  })

  it('a database failure is a 500 that logs only the error class', async () => {
    await account()
    await connection.raw('ALTER TABLE account_buckets RENAME TO gone')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    try {
      const res = await api.get(BASE)

      expect(res.status).toBe(500)
      expect(res.body).toStrictEqual({
        error: 'Could not read buckets settings',
      })
      expect(log.mock.calls).toEqual([
        ['buckets settings: could not read buckets settings', 'Error'],
      ])
    } finally {
      // freshApp's rollback drops the table by name.
      await connection.raw('ALTER TABLE gone RENAME TO account_buckets')
    }
  })
})

describe('PUT /percentages', () => {
  const put = (body: unknown) =>
    api.put(`${BASE}/percentages`).send(body as object)

  it('saves all five and answers the set', async () => {
    const res = await put(SET_A)

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual(SET_A)
    expect(Object.keys(res.body).sort()).toEqual(Object.keys(SET_A).sort())
    expect(await targets()).toHaveLength(5)
  })

  it('a second save replaces the first', async () => {
    await put(SET_A)

    const res = await put(SET_B)

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual(SET_B)
    const rows = await targets()
    expect(rows).toHaveLength(5)
    expect(
      Object.fromEntries(rows.map((r) => [r.bucket, r.basis_points])),
    ).toStrictEqual(SET_B)
  })

  it.each([
    [
      'totalling 9999',
      { ...SET_A, emergency: 999 },
      'bucket basis points must total 10000, got 9999',
    ],
    [
      'totalling 10001',
      { ...SET_A, emergency: 1001 },
      'bucket basis points must total 10000, got 10001',
    ],
    [
      'with four buckets',
      { investments: 1000, trading: 500, spending: 7000, saving: 1500 },
      'Missing field: emergency',
    ],
    ['with an unknown key', { ...SET_A, tax: 0 }, 'Unknown field: tax'],
    [
      'with a fraction',
      { ...SET_A, saving: 1500.5 },
      'saving must be a whole number of basis points from 0 to 10000',
    ],
    [
      'with a numeric string',
      { ...SET_A, saving: '1500' },
      'saving must be a whole number of basis points from 0 to 10000',
    ],
    [
      'with a negative',
      { ...SET_A, trading: -500, spending: 7000 },
      'trading must be a whole number of basis points from 0 to 10000',
    ],
  ])(
    'a set %s is a 400 naming why, and writes nothing',
    async (_name, body, error) => {
      await put(SET_A)
      const before = await targets()

      const res = await put(body)

      expect(res.status).toBe(400)
      expect(res.body).toStrictEqual({ error })
      expect(await targets()).toStrictEqual(before)
    },
  )

  it.each(NOT_OBJECT)('%s as the body is a 400', async (_name, body) => {
    const res = await api
      .put(`${BASE}/percentages`)
      .set('content-type', 'application/json')
      .send(JSON.stringify(body))

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'Body must be a JSON object' })
    expect(await targets()).toHaveLength(0)
  })

  it.each([
    ['a bare JSON string', '"income"'],
    ['JSON null', 'null'],
    ['malformed JSON', '{"investments":'],
  ])(
    "%s is the app's 400 before the route, never a 500",
    async (_name, raw) => {
      const res = await api
        .put(`${BASE}/percentages`)
        .set('content-type', 'application/json')
        .send(raw)

      expect(res.status).toBe(400)
      expect(res.body).toStrictEqual({ error: 'Bad request' })
      expect(await targets()).toHaveLength(0)
    },
  )

  it('an empty body is a 400', async () => {
    const res = await api.put(`${BASE}/percentages`)

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'Missing field: investments' })
  })

  it('a cross-site request is a 403 and writes nothing', async () => {
    const res = await put(SET_A).set('Sec-Fetch-Site', 'cross-site')

    expect(res.status).toBe(403)
    expect(res.body).toStrictEqual({ error: 'Forbidden' })
    expect(await targets()).toHaveLength(0)
  })

  it('a foreign Origin is a 403 and writes nothing', async () => {
    const res = await put(SET_A).set('Origin', 'https://evil.example')

    expect(res.status).toBe(403)
    expect(res.body).toStrictEqual({ error: 'Forbidden' })
    expect(await targets()).toHaveLength(0)
  })

  it('a database failure is a 500 that logs only the error class, and keeps the previous set', async () => {
    await put(SET_A)
    const before = await targets()
    await connection.raw(
      `CREATE TRIGGER fail_emergency BEFORE UPDATE ON bucket_targets
       WHEN NEW.bucket = 'emergency' BEGIN SELECT RAISE(ABORT, 'invented failure'); END`,
    )
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await put(SET_B)

    expect(res.status).toBe(500)
    expect(res.body).toStrictEqual({ error: 'Could not save percentages' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]).toEqual([
      'buckets settings: could not save percentages',
      'Error',
    ])
    expect(await targets()).toStrictEqual(before)
  })
})

describe('PUT /accounts/:id', () => {
  const put = (id: number | string, body: unknown) =>
    api.put(`${BASE}/accounts/${id}`).send(body as object)

  it('tags a personal Akahu account with no role', async () => {
    const id = await account()

    const res = await put(id, { bucket: 'saving' })

    expect(res.status).toBe(200)
    expect(res.body).toStrictEqual({ accountId: String(id), bucket: 'saving' })
    expect(Object.keys(res.body).sort()).toEqual(['accountId', 'bucket'])
    expect(await tags()).toMatchObject([{ account_id: id, bucket: 'saving' }])
  })

  it('re-tagging keeps the row id; null clears it', async () => {
    const id = await account()
    await put(id, { bucket: 'saving' })
    const [first] = await tags()

    const retag = await put(id, { bucket: 'emergency' })
    expect(retag.status).toBe(200)
    const [after] = await tags()
    expect(after.id).toBe(first.id)
    expect(after.bucket).toBe('emergency')

    const clear = await put(id, { bucket: null })
    expect(clear.status).toBe(200)
    expect(clear.body).toStrictEqual({ accountId: String(id), bucket: null })
    expect(await tags()).toHaveLength(0)
  })

  it.each([
    [
      'a Strawb account',
      { scope: 'strawb' as const },
      'Only a personal account can take a bucket',
    ],
    [
      'a Xero account',
      { source: 'xero' as const },
      'Only an Akahu account can take a bucket',
    ],
    [
      'a tax pot',
      { role: 'tax_pot' as const },
      'A tax pot cannot take a bucket',
    ],
    [
      'a credit card',
      { role: 'credit_card' as const },
      'A credit card cannot take a bucket',
    ],
  ])(
    '%s is a 409 naming why, and writes nothing',
    async (_name, fields, error) => {
      const id = await account(fields)

      const res = await put(id, { bucket: 'saving' })

      expect(res.status).toBe(409)
      expect(res.body).toStrictEqual({ error })
      expect(await tags()).toHaveLength(0)
    },
  )

  it('an unknown account is a 404', async () => {
    const res = await put(999_999, { bucket: 'saving' })

    expect(res.status).toBe(404)
    expect(res.body).toStrictEqual({ error: 'Account not found' })
  })

  it.each(['0', '01', '1e3', 'abc', '-1'])('id %s is a 400', async (raw) => {
    const res = await put(raw, { bucket: 'saving' })

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'id must be a positive integer' })
  })

  it.each([
    [
      'an unknown bucket',
      { bucket: 'tax' },
      'bucket must be one of investments, trading, spending, saving, emergency, or null',
    ],
    [
      'a number',
      { bucket: 1 },
      'bucket must be one of investments, trading, spending, saving, emergency, or null',
    ],
    [
      'an unknown key',
      { bucket: 'saving', role: 'savings' },
      'Unknown field: role',
    ],
    ['no bucket key', {}, 'Missing field: bucket'],
  ])(
    '%s is a 400 naming the field, and writes nothing',
    async (_name, body, error) => {
      const id = await account()

      const res = await put(id, body)

      expect(res.status).toBe(400)
      expect(res.body).toStrictEqual({ error })
      expect(await tags()).toHaveLength(0)
    },
  )

  it.each(NOT_OBJECT)('%s as the body is a 400', async (_name, body) => {
    const id = await account()

    const res = await api
      .put(`${BASE}/accounts/${id}`)
      .set('content-type', 'application/json')
      .send(JSON.stringify(body))

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'Body must be a JSON object' })
  })

  it('a cross-site request is a 403 and writes nothing', async () => {
    const id = await account()

    const res = await put(id, { bucket: 'saving' }).set(
      'Sec-Fetch-Site',
      'cross-site',
    )

    expect(res.status).toBe(403)
    expect(res.body).toStrictEqual({ error: 'Forbidden' })
    expect(await tags()).toHaveLength(0)
  })

  it('a database failure is a 500 that logs only the error class', async () => {
    const id = await account()
    await connection.raw(
      `CREATE TRIGGER fail_tag BEFORE INSERT ON account_buckets
       BEGIN SELECT RAISE(ABORT, 'invented failure'); END`,
    )
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await put(id, { bucket: 'saving' })

    expect(res.status).toBe(500)
    expect(res.body).toStrictEqual({ error: 'Could not save account bucket' })
    expect(log.mock.calls).toEqual([
      ['buckets settings: could not save account bucket', 'Error'],
    ])
  })
})

describe('PUT /verdicts/:id', () => {
  const put = (id: number | string, body: unknown) =>
    api.put(`${BASE}/verdicts/${id}`).send(body as object)

  it('sets, changes and clears a verdict on a settled row', async () => {
    const id = await transaction('settled')

    const set = await put(id, { verdict: 'not_income' })
    expect(set.status).toBe(200)
    expect(set.body).toStrictEqual({
      transactionId: String(id),
      verdict: 'not_income',
    })
    expect(Object.keys(set.body).sort()).toEqual(['transactionId', 'verdict'])
    const [first] = await verdicts()

    const change = await put(id, { verdict: 'income' })
    expect(change.status).toBe(200)
    expect(change.body).toStrictEqual({
      transactionId: String(id),
      verdict: 'income',
    })
    const [changed] = await verdicts()
    expect(changed).toMatchObject({
      id: first.id,
      transaction_id: id,
      verdict: 'income',
    })

    const clear = await put(id, { verdict: null })
    expect(clear.status).toBe(200)
    expect(clear.body).toStrictEqual({
      transactionId: String(id),
      verdict: null,
    })
    expect(await verdicts()).toHaveLength(0)
  })

  it('a pending row is a 409 naming why, and writes nothing', async () => {
    const id = await transaction('pending')

    const res = await put(id, { verdict: 'not_income' })

    expect(res.status).toBe(409)
    expect(res.body).toStrictEqual({
      error:
        'Transaction is still pending; it can take a verdict once it settles',
    })
    expect(await verdicts()).toHaveLength(0)
  })

  it('an unknown transaction is a 404', async () => {
    const res = await put(999_999, { verdict: 'income' })

    expect(res.status).toBe(404)
    expect(res.body).toStrictEqual({ error: 'Transaction not found' })
  })

  it.each(['0', '1.5', '0x10', 'abc'])('id %s is a 400', async (raw) => {
    const res = await put(raw, { verdict: 'income' })

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'id must be a positive integer' })
  })

  it.each([
    [
      'an unknown verdict',
      { verdict: 'worth_it' },
      'verdict must be income, not_income or null',
    ],
    [
      'a boolean',
      { verdict: true },
      'verdict must be income, not_income or null',
    ],
    ['an unknown key', { verdict: 'income', note: 'x' }, 'Unknown field: note'],
    ['no verdict key', {}, 'Missing field: verdict'],
  ])(
    '%s is a 400 naming the field, and writes nothing',
    async (_name, body, error) => {
      const id = await transaction('settled')

      const res = await put(id, body)

      expect(res.status).toBe(400)
      expect(res.body).toStrictEqual({ error })
      expect(await verdicts()).toHaveLength(0)
    },
  )

  it.each(NOT_OBJECT)('%s as the body is a 400', async (_name, body) => {
    const id = await transaction('settled')

    const res = await api
      .put(`${BASE}/verdicts/${id}`)
      .set('content-type', 'application/json')
      .send(JSON.stringify(body))

    expect(res.status).toBe(400)
    expect(res.body).toStrictEqual({ error: 'Body must be a JSON object' })
  })

  it('a cross-site request is a 403 and writes nothing', async () => {
    const id = await transaction('settled')

    const res = await put(id, { verdict: 'income' }).set(
      'Sec-Fetch-Site',
      'cross-site',
    )

    expect(res.status).toBe(403)
    expect(res.body).toStrictEqual({ error: 'Forbidden' })
    expect(await verdicts()).toHaveLength(0)
  })

  it('a database failure is a 500 that logs only the error class', async () => {
    const id = await transaction('settled')
    await connection.raw(
      `CREATE TRIGGER fail_verdict BEFORE INSERT ON income_overrides
       BEGIN SELECT RAISE(ABORT, 'invented failure'); END`,
    )
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    const res = await put(id, { verdict: 'income' })

    expect(res.status).toBe(500)
    expect(res.body).toStrictEqual({ error: 'Could not save verdict' })
    expect(log.mock.calls).toEqual([
      ['buckets settings: could not save verdict', 'Error'],
    ])
  })
})
