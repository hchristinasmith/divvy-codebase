import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import connection from '../../../server/db/connection.ts'
import {
  closeDb,
  freshApp,
  serveOnLoopback,
  type LoopbackApi,
} from '../../../server/test-utils/app.ts'

// Contract test (#492): the buckets read against the real Express app over
// an in-memory database, so the path the client asks for is the one the
// server answers, Strawb's 204 reaches wave 3 as null, and a refusal
// reaches the screen as the server's own message. The route test pins the
// figures. Every value is invented.

let served: LoopbackApi | undefined
let api: typeof import('../buckets.ts')

beforeAll(async () => {
  served = await serveOnLoopback(await freshApp())
  const { address, port } = served.address
  // ./http.ts resolves its base URL from the page; give it this server.
  ;(globalThis as { document?: unknown }).document = {
    baseURI: `http://${address}:${port}/`,
  }
  api = await import('../buckets.ts')
})

beforeEach(async () => {
  await freshApp()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

afterAll(async () => {
  await served?.close()
  await closeDb()
  delete (globalThis as { document?: unknown }).document
})

const STAMP = '2026-11-01T00:00:00.000Z'

async function seedPercentages() {
  for (const [bucket, bp] of [
    ['investments', 1000],
    ['trading', 1000],
    ['spending', 5000],
    ['saving', 2000],
    ['emergency', 1000],
  ] as const) {
    await connection('bucket_targets').insert({
      bucket,
      basis_points: bp,
      updated_at: STAMP,
    })
  }
}

describe('grabBuckets', () => {
  it('asks for the scope and answers the result type for all and personal', async () => {
    const spy = vi.spyOn(globalThis, 'fetch')

    const notSet = await api.grabBuckets('personal')

    const url = new URL(String(spy.mock.calls[0][0]))
    expect(url.pathname).toBe('/api/v1/buckets')
    expect([...url.searchParams]).toEqual([['scope', 'personal']])
    expect(notSet).not.toBeNull()
    expect(Object.keys(notSet ?? {}).sort()).toEqual(
      ['state', 'weekStart', 'today'].sort(),
    )
    expect(notSet?.state).toBe('percentages_not_set')

    await seedPercentages()
    const ready = await api.grabBuckets('all')
    expect(ready?.state).toBe('ready')
    expect(Object.keys(ready ?? {}).sort()).toEqual(
      [
        'state',
        'weekStart',
        'today',
        'incomeSoFarCents',
        'buckets',
        'spending',
        'countedInflows',
        'excludedInflows',
      ].sort(),
    )
  })

  it('answers null for strawb, where the server sends 204 and no body', async () => {
    await seedPercentages()
    const spy = vi.spyOn(globalThis, 'fetch')

    const answer = await api.grabBuckets('strawb')

    expect(answer).toBeNull()
    const response = await spy.mock.results[0].value
    expect((response as Response).status).toBe(204)
  })

  it('rejects with the server’s own message', async () => {
    await connection('accounts').insert({
      source: 'akahu',
      akahu_id: 'acc_invented_1',
      scope: 'personal',
      name: 'Everyday Invented',
      created_at: STAMP,
      updated_at: STAMP,
    })
    await connection('transactions').insert({
      account_id: 'acc_invented_1',
      date: null,
      amount_cents: 500,
      status: 'settled',
      source: 'akahu',
      category_source: 'akahu',
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(api.grabBuckets('personal')).rejects.toThrow(
      new Error('a transaction is incomplete'),
    )
  })

  it('rejects a success that is not JSON with a fixed text', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>proxy</html>', { status: 200 })),
    )

    await expect(api.grabBuckets('all')).rejects.toThrow(
      new Error('The server sent a reply Divvy could not read'),
    )
  })
})

describe('bucketsQuery', () => {
  it('is keyed by the buckets domain and the scope', () => {
    for (const scope of ['all', 'personal', 'strawb'] as const) {
      expect(api.bucketsQuery(scope).queryKey).toEqual(['buckets', scope])
    }
  })
})
