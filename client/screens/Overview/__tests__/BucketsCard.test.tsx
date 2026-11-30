import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { grabSettings } from '../../../apis/settings.ts'
import {
  pendingFetch,
  renderWithProviders,
} from '../../../components/Shell/__tests__/renderWithProviders.tsx'
import type { AccountSummary } from '../../../../shared/contracts.ts'
import type {
  IncomeBucketsNotSet,
  IncomeBucketsReady,
} from '../../../../shared/income-buckets.ts'
import BucketsCard from '../BucketsCard.tsx'
import Overview from '../index.tsx'
import { installFetch, overviewByScope } from './fixtures.ts'

// The Overview's income buckets card (prd-06, issue 494). Requests go
// through the real client/apis/buckets.ts and bucketsSettings.ts to a
// routing fetch stub written here (./fixtures.ts has no buckets route, and
// is outside this issue's fence). Every name, id and amount is invented.
//
// The figures are chosen so a client sum would get them wrong: the income
// is not the sum of the counted rows, and no owed or above-target figure
// is target − moved or moved − target. The card must show them as given.

vi.mock('../../../apis/settings.ts', () => ({ grabSettings: vi.fn() }))

const SAVINGS: AccountSummary = {
  id: '11',
  name: 'Savings Invented',
  scope: 'personal',
  role: 'savings',
  balanceCents: 10000,
}
const SPEND: AccountSummary = {
  id: '12',
  name: 'Spend Invented',
  scope: 'personal',
  role: 'current',
  balanceCents: 20000,
}
const ACCOUNTS = [SAVINGS, SPEND]

const HTML_DESCRIPTION = '<img src=x onerror="alert(1)"><b>Friend Invented</b>'

function readyFixture(): IncomeBucketsReady {
  return {
    state: 'ready',
    weekStart: '2026-11-24',
    today: '2026-11-30',
    // The counted rows below are 100000 + 5000; the server says 123457.
    incomeSoFarCents: 123457,
    buckets: [
      {
        bucket: 'investments',
        basisPoints: 2000,
        targetCents: 24691,
        tracking: 'tracked',
        moveToAccountId: '11',
        netPlacementCents: 3000,
        movedCents: 3000,
        // target − moved would be 21691.
        owedCents: 11111,
        aboveTargetCents: 0,
      },
      {
        bucket: 'trading',
        basisPoints: 1000,
        targetCents: 12346,
        tracking: 'not_tracked',
      },
      {
        bucket: 'spending',
        basisPoints: 4000,
        targetCents: 49383,
        tracking: 'tracked',
        moveToAccountId: '12',
        netPlacementCents: 90000,
        movedCents: 90000,
        owedCents: 0,
        // moved − target would be 40617.
        aboveTargetCents: 33333,
      },
      {
        bucket: 'saving',
        basisPoints: 2000,
        targetCents: 24691,
        tracking: 'tracked',
        moveToAccountId: '11',
        netPlacementCents: 0,
        movedCents: 0,
        // target − moved would be 24691: the server says nothing is owed.
        owedCents: 0,
        aboveTargetCents: 0,
      },
      {
        bucket: 'emergency',
        basisPoints: 1000,
        targetCents: 12346,
        tracking: 'tracked',
        // Not among the Overview's accounts.
        moveToAccountId: '99',
        netPlacementCents: 0,
        movedCents: 0,
        owedCents: 777,
        aboveTargetCents: 0,
      },
    ],
    spending: { spentCents: 45678, uncategorisedCents: 1234 },
    countedInflows: [
      {
        transactionId: '501',
        accountId: '12',
        date: '2026-11-25',
        amountCents: 100000,
        description: 'Pay Invented',
        forced: false,
      },
      {
        transactionId: '502',
        accountId: '12',
        date: '2026-11-26',
        amountCents: 5000,
        description: HTML_DESCRIPTION,
        forced: true,
      },
    ],
    excludedInflows: [
      {
        transactionId: '503',
        accountId: '11',
        date: '2026-11-27',
        amountCents: 2500,
        description: 'Refund Invented',
        reason: 'refund_or_payback',
      },
      {
        transactionId: '504',
        accountId: '12',
        date: '2026-11-28',
        amountCents: 7000,
        description: 'Back Invented',
        reason: 'not_income_verdict',
      },
    ],
  }
}

const NOT_SET: IncomeBucketsNotSet = {
  state: 'percentages_not_set',
  weekStart: '2026-11-24',
  today: '2026-11-30',
}

interface Call {
  method: string
  url: URL
  body: string | undefined
}

/** A JSON reply, or 204 with no body; undefined leaves the request pending. */
type Reply = { status?: number; body?: unknown } | undefined

interface BucketHandlers {
  get: (call: Call) => Reply
  put: (call: Call) => Reply
}

const BUCKETS = '/api/v1/buckets'
const VERDICT = /^\/api\/v1\/buckets-settings\/verdicts\/[^/]+$/

function stubFetch(initial: Partial<BucketHandlers> = {}) {
  const handlers: BucketHandlers = {
    get: () => ({ body: readyFixture() }),
    put: () => undefined,
    ...initial,
  }
  const calls: Call[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        method: (init?.method ?? 'GET').toUpperCase(),
        url: new URL(String(input)),
        body: typeof init?.body === 'string' ? init.body : undefined,
      }
      calls.push(call)
      const path = call.url.pathname
      let reply: Reply
      if (call.method === 'GET' && path === BUCKETS) reply = handlers.get(call)
      else if (call.method === 'PUT' && VERDICT.test(path))
        reply = handlers.put(call)
      if (reply === undefined) return pendingFetch()
      const status = reply.status ?? 200
      return Promise.resolve(
        new Response(status === 204 ? null : JSON.stringify(reply.body), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }),
  )
  return {
    handlers,
    calls,
    callsTo(method: string, path: string | RegExp): Call[] {
      return calls.filter(
        (c) =>
          c.method === method &&
          (typeof path === 'string'
            ? c.url.pathname === path
            : path.test(c.url.pathname)),
      )
    },
  }
}

beforeEach(() => {
  vi.mocked(grabSettings).mockReturnValue(new Promise(() => {}))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function card(): HTMLElement {
  return screen.getByTestId('buckets-card')
}

async function loaded(): Promise<HTMLElement> {
  await screen.findByTestId('buckets-income')
  return card()
}

function bucketRow(bucket: string): HTMLElement {
  const row = card().querySelector<HTMLElement>(`[data-bucket="${bucket}"]`)
  if (row === null) throw new Error(`no ${bucket} row`)
  return row
}

function inflowRow(id: string): HTMLElement {
  const row = card().querySelector<HTMLElement>(`[data-inflow-id="${id}"]`)
  if (row === null) throw new Error(`no inflow ${id}`)
  return row
}

function testIdText(row: HTMLElement, id: string): string | null {
  return row.querySelector(`[data-testid="${id}"]`)?.textContent ?? null
}

describe('the request', () => {
  it('asks for the scope it is given', async () => {
    const fx = stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const gets = fx.callsTo('GET', BUCKETS)
    expect(gets).toHaveLength(1)
    expect([...gets[0].url.searchParams]).toEqual([['scope', 'personal']])
  })
})

describe('the figures are the server’s', () => {
  it('shows the server’s income, not a sum of the counted rows', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="all" accounts={ACCOUNTS} />)
    await loaded()

    expect(screen.getByTestId('buckets-income').textContent).toBe('$1,234.57')
    expect(within(card()).getByText('Income so far this week')).not.toBeNull()
  })

  it('shows each bucket’s target and moved as given, in the server’s order', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const rows = [...card().querySelectorAll<HTMLElement>('[data-bucket]')]
    expect(rows.map((r) => r.getAttribute('data-bucket'))).toEqual([
      'investments',
      'trading',
      'spending',
      'saving',
      'emergency',
    ])
    expect(rows.map((r) => testIdText(r, 'bucket-target'))).toEqual([
      '$246.91',
      '$123.46',
      '$493.83',
      '$246.91',
      '$123.46',
    ])
    expect(rows.map((r) => testIdText(r, 'bucket-moved'))).toEqual([
      '$30.00',
      null,
      '$900.00',
      '$0.00',
      '$0.00',
    ])
  })

  it('shows the server’s above-target figure, not moved − target', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(testIdText(bucketRow('spending'), 'bucket-above')).toBe(
      '$333.33 above target',
    )
    expect(testIdText(bucketRow('investments'), 'bucket-above')).toBeNull()
  })

  it('shows the spending bucket’s spent and its uncategorised part, and only there', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const spending = bucketRow('spending')
    expect(testIdText(spending, 'bucket-spent')).toBe('$456.78')
    expect(testIdText(spending, 'bucket-uncategorised')).toBe('$12.34')
    expect(spending.textContent).toContain('of which uncategorised')
    expect(
      card().querySelectorAll('[data-testid="bucket-spent"]'),
    ).toHaveLength(1)
  })
})

describe('the Move line', () => {
  it('names the server’s owed figure and the account it named, when owed is above 0', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    // target − moved would be $216.91.
    expect(testIdText(bucketRow('investments'), 'bucket-move')).toBe(
      'Move $111.11 to Savings Invented',
    )
  })

  it('is hidden when the server says nothing is owed', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    // Saving's target is above its moved, but owed is 0.
    expect(testIdText(bucketRow('saving'), 'bucket-move')).toBeNull()
    expect(testIdText(bucketRow('spending'), 'bucket-move')).toBeNull()
  })

  it('says "the tagged account" when the named account is not among the Overview’s', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(testIdText(bucketRow('emergency'), 'bucket-move')).toBe(
      'Move $7.77 to the tagged account',
    )
  })

  it('comes with no control that moves money', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const labels = within(card())
      .getAllByRole('button')
      .map((b) => b.textContent)
    expect(new Set(labels)).toEqual(
      new Set(['Not income', 'Put back', 'Count as income']),
    )
    const bucketList = within(card()).getByRole('list', { name: 'Buckets' })
    expect(within(bucketList).queryAllByRole('button')).toHaveLength(0)
  })
})

describe('a bucket with no tagged account', () => {
  it('shows its target and "Not tracked: no account tagged", and no moved or owed figure', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const trading = bucketRow('trading')
    expect(testIdText(trading, 'bucket-target')).toBe('$123.46')
    expect(testIdText(trading, 'bucket-not-tracked')).toBe(
      'Not tracked: no account tagged',
    )
    expect(testIdText(trading, 'bucket-moved')).toBeNull()
    expect(testIdText(trading, 'bucket-move')).toBeNull()
    expect(testIdText(trading, 'bucket-above')).toBeNull()
    const text = trading.textContent ?? ''
    expect(text).not.toContain('moved')
    expect(text).not.toContain('Move')
    expect(text).not.toContain('$0.00')
  })
})

describe('before percentages are set', () => {
  it('says "Set your percentages" and shows no figure', async () => {
    stubFetch({ get: () => ({ body: NOT_SET }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)

    expect(
      await within(card()).findByText('Set your percentages'),
    ).not.toBeNull()
    expect(card().textContent).not.toContain('$')
    expect(within(card()).queryAllByRole('button')).toHaveLength(0)
    const link = within(card()).getByRole('link', { name: 'Go to Settings' })
    expect(link.getAttribute('href')).toBe('/settings')
  })
})

describe('the inflows', () => {
  it('lists each counted row with a Not income control, and the excluded rows apart', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const counted = within(card()).getByRole('list', {
      name: 'Counted as income',
    })
    const countedRows = within(counted).getAllByRole('listitem')
    expect(countedRows.map((r) => r.getAttribute('data-inflow-id'))).toEqual([
      '501',
      '502',
    ])
    for (const row of countedRows) {
      expect(within(row).getByRole('button').textContent).toBe('Not income')
    }
    expect(inflowRow('501').textContent).toContain('$1,000.00')
    expect(inflowRow('501').textContent).toContain('Spend Invented')
    expect(inflowRow('502').textContent).toContain('You marked it income')

    const excluded = within(card()).getByRole('list', { name: 'Not counted' })
    expect(
      within(excluded)
        .getAllByRole('listitem')
        .map((r) => r.getAttribute('data-inflow-id')),
    ).toEqual(['503', '504'])
    expect(inflowRow('503').textContent).toContain(
      'Looks like a refund or payback',
    )
    expect(within(inflowRow('503')).getByRole('button').textContent).toBe(
      'Count as income',
    )
    expect(within(inflowRow('504')).getByRole('button').textContent).toBe(
      'Put back',
    )
  })

  it('renders a description that looks like HTML as text', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const row = inflowRow('502')
    expect(testIdText(row, 'inflow-description')).toBe(HTML_DESCRIPTION)
    expect(card().querySelector('img')).toBeNull()
    expect(card().querySelector('b')).toBeNull()
  })
})

describe('a verdict', () => {
  it('Not income saves the verdict, then refetches and shows the server’s new figures', async () => {
    const fx = stubFetch({
      put: () => ({ body: { transactionId: '501', verdict: 'not_income' } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()
    expect(fx.callsTo('GET', BUCKETS)).toHaveLength(1)

    // After the save, the server moves the row and answers a new income.
    fx.handlers.get = () => {
      const next = readyFixture()
      const [pay, friend] = next.countedInflows
      next.incomeSoFarCents = 4321
      next.countedInflows = [friend]
      next.excludedInflows = [
        ...next.excludedInflows,
        {
          transactionId: pay.transactionId,
          accountId: pay.accountId,
          date: pay.date,
          amountCents: pay.amountCents,
          description: pay.description,
          reason: 'not_income_verdict',
        },
      ]
      return { body: next }
    }
    fireEvent.click(
      within(inflowRow('501')).getByRole('button', {
        name: 'Not income: Pay Invented, $1,000.00, 25 Nov',
      }),
    )

    await waitFor(() =>
      expect(screen.getByTestId('buckets-income').textContent).toBe('$43.21'),
    )
    const puts = fx.callsTo('PUT', VERDICT)
    expect(puts).toHaveLength(1)
    expect(puts[0].url.pathname).toBe('/api/v1/buckets-settings/verdicts/501')
    expect(JSON.parse(puts[0].body ?? '')).toEqual({ verdict: 'not_income' })
    expect(fx.callsTo('GET', BUCKETS)).toHaveLength(2)
    const excluded = within(card()).getByRole('list', { name: 'Not counted' })
    expect(
      within(within(excluded).getAllByRole('listitem')[2]).getByRole('button')
        .textContent,
    ).toBe('Put back')
  })

  it('Put back clears the verdict on a row marked not income', async () => {
    const fx = stubFetch({
      put: () => ({ body: { transactionId: '504', verdict: null } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    fireEvent.click(
      within(inflowRow('504')).getByRole('button', {
        name: 'Put back: Back Invented, $70.00, 28 Nov',
      }),
    )

    await waitFor(() => expect(fx.callsTo('GET', BUCKETS)).toHaveLength(2))
    const puts = fx.callsTo('PUT', VERDICT)
    expect(puts).toHaveLength(1)
    expect(puts[0].url.pathname).toBe('/api/v1/buckets-settings/verdicts/504')
    expect(JSON.parse(puts[0].body ?? '')).toEqual({ verdict: null })
  })

  it('Count as income forces income on a row the rule left out', async () => {
    const fx = stubFetch({
      put: () => ({ body: { transactionId: '503', verdict: 'income' } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    fireEvent.click(
      within(inflowRow('503')).getByRole('button', {
        name: 'Count as income: Refund Invented, $25.00, 27 Nov',
      }),
    )

    await waitFor(() => expect(fx.callsTo('GET', BUCKETS)).toHaveLength(2))
    const puts = fx.callsTo('PUT', VERDICT)
    expect(puts[0].url.pathname).toBe('/api/v1/buckets-settings/verdicts/503')
    expect(JSON.parse(puts[0].body ?? '')).toEqual({ verdict: 'income' })
  })

  it('disables the row’s control while it saves', async () => {
    stubFetch()
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const button = within(inflowRow('501')).getByRole('button')
    fireEvent.click(button)

    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(true))
    expect(inflowRow('501').textContent).toContain('Saving…')
    expect(
      within(inflowRow('502')).getByRole('button').hasAttribute('disabled'),
    ).toBe(false)
  })

  it('shows the server’s message under the row when the save is refused, and does not refetch', async () => {
    const message = 'Invented refusal: that row is still pending'
    const fx = stubFetch({
      put: () => ({ status: 409, body: { error: message } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    fireEvent.click(within(inflowRow('501')).getByRole('button'))

    const alert = await within(inflowRow('501')).findByRole('alert')
    expect(alert.textContent).toBe(message)
    expect(within(inflowRow('502')).queryByRole('alert')).toBeNull()
    expect(fx.callsTo('GET', BUCKETS)).toHaveLength(1)
  })
  it('keeps another row’s save from freeing this row or wiping its refusal', async () => {
    const message = 'Invented refusal: that row is still pending'
    const fx = stubFetch({
      // 501 is refused; 502's save stays in flight.
      put: (call) =>
        call.url.pathname.endsWith('/501')
          ? { status: 409, body: { error: message } }
          : undefined,
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    fireEvent.click(within(inflowRow('501')).getByRole('button'))
    await within(inflowRow('501')).findByRole('alert')
    const b502 = within(inflowRow('502')).getByRole('button')
    fireEvent.click(b502)
    await waitFor(() => expect(b502.hasAttribute('disabled')).toBe(true))

    // 503's save starts while 502's is still in flight.
    fireEvent.click(within(inflowRow('503')).getByRole('button'))
    await waitFor(() =>
      expect(fx.callsTo('PUT', /\/verdicts\/503$/)).toHaveLength(1),
    )
    expect(within(inflowRow('501')).getByRole('alert').textContent).toBe(
      message,
    )
    expect(b502.hasAttribute('disabled')).toBe(true)
    expect(inflowRow('502').textContent).toContain('Saving…')
    fireEvent.click(b502)
    expect(fx.callsTo('PUT', /\/verdicts\/502$/)).toHaveLength(1)
  })

  it('says the figures are stale when the refresh after a save fails', async () => {
    const fx = stubFetch({
      put: () => ({ body: { transactionId: '501', verdict: 'not_income' } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    fx.handlers.get = () => ({
      status: 500,
      body: { error: 'Invented refresh failure' },
    })
    fireEvent.click(within(inflowRow('501')).getByRole('button'))

    const alert = await within(card()).findByText(
      "Couldn't refresh. Showing the last numbers.",
    )
    expect(alert.closest('[role="alert"]')).not.toBeNull()
    // The last figures stay, marked as stale, not blanked.
    expect(screen.getByTestId('buckets-income').textContent).toBe('$1,234.57')

    fx.handlers.get = () => ({ body: readyFixture() })
    fireEvent.click(within(card()).getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(
        within(card()).queryByText(
          "Couldn't refresh. Showing the last numbers.",
        ),
      ).toBeNull(),
    )
  })

  it('names each control by its row’s text, amount and day, so two rows with the same text differ', async () => {
    const data = readyFixture()
    data.countedInflows[1].description = 'Pay Invented'
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const names = within(card())
      .getAllByRole('button')
      .map((b) => b.getAttribute('aria-label'))
    expect(new Set(names).size).toBe(names.length)
  })
})

describe('loading, failure and absence', () => {
  it('says it is loading while the read is in flight, with no figure', async () => {
    stubFetch({ get: () => undefined })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)

    const status = within(card()).getByRole('status')
    expect(status.textContent).toBe('Loading your buckets…')
    expect(card().textContent).not.toContain('$')
  })

  it('shows the server’s message and Try again when the read fails, with no figure', async () => {
    const fx = stubFetch({
      get: () => ({ status: 500, body: { error: 'Invented read failure' } }),
    })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)

    const alert = await within(card()).findByRole('alert')
    expect(alert.textContent).toContain('Invented read failure')
    expect(card().textContent).not.toContain('$')

    fx.handlers.get = () => ({ body: readyFixture() })
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect((await screen.findByTestId('buckets-income')).textContent).toBe(
      '$1,234.57',
    )
  })

  it('renders nothing and asks for nothing in Strawb scope', async () => {
    const fx = stubFetch()
    const { container } = renderWithProviders(
      <BucketsCard scope="strawb" accounts={ACCOUNTS} />,
    )

    // Give any request a turn to be made.
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(container.innerHTML).toBe('')
    expect(fx.callsTo('GET', BUCKETS)).toHaveLength(0)
  })

  it('renders nothing when the server answers 204', async () => {
    const fx = stubFetch({ get: () => ({ status: 204 }) })
    const { container } = renderWithProviders(
      <BucketsCard scope="personal" accounts={ACCOUNTS} />,
    )

    await waitFor(() => expect(fx.callsTo('GET', BUCKETS)).toHaveLength(1))
    await waitFor(() => expect(screen.queryByTestId('buckets-card')).toBeNull())
    expect(container.innerHTML).toBe('')
  })
})

describe('labels the server decides', () => {
  it('shows the server’s weekStart and each bucket’s basisPoints as given', async () => {
    const data = readyFixture()
    data.weekStart = '2026-11-23'
    data.buckets[0].basisPoints = 1050
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(card().textContent).toContain('Since 23 Nov')
    const rates = [
      ...card().querySelectorAll<HTMLElement>('[data-bucket]'),
    ].map((r) => r.querySelector('span > span')?.textContent)
    expect(rates).toEqual(['10.5%', '10%', '40%', '20%', '10%'])
  })
})

describe('inflow rows with missing or unmatched details', () => {
  it.each([
    ['null', null],
    ['blank', '  '],
  ])(
    'says "No description" for a %s description and still names its control',
    async (_label, description) => {
      const data = readyFixture()
      data.countedInflows[0].description = description
      stubFetch({ get: () => ({ body: data }) })
      renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
      await loaded()

      const row = inflowRow('501')
      expect(testIdText(row, 'inflow-description')).toBe('No description')
      expect(within(row).getByRole('button').getAttribute('aria-label')).toBe(
        'Not income: No description, $1,000.00, 25 Nov',
      )
    },
  )

  it('shows "A transfer between your accounts" and Count as income for an own_transfer row', async () => {
    const data = readyFixture()
    data.excludedInflows[0].reason = 'own_transfer'
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const row = inflowRow('503')
    expect(row.textContent).toContain('A transfer between your accounts')
    expect(within(row).getByRole('button').textContent).toBe('Count as income')
  })

  it('omits the account name and its separator when the account is not among the accounts', async () => {
    const data = readyFixture()
    data.countedInflows[0].accountId = '99'
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    const row = inflowRow('501')
    expect(row.textContent).not.toContain('Spend Invented')
    expect(row.textContent).not.toContain('·')
    // A row whose account is known still shows both.
    expect(inflowRow('502').textContent).toContain('Spend Invented')
    expect(inflowRow('502').textContent).toContain('·')
  })
})

describe('empty inflow lists', () => {
  it('says "No income counted yet this week." when nothing is counted', async () => {
    const data = readyFixture()
    data.countedInflows = []
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(
      within(card()).getByText('No income counted yet this week.'),
    ).not.toBeNull()
    expect(
      within(card()).queryByRole('list', { name: 'Counted as income' }),
    ).toBeNull()
  })

  it('hides the "Not counted" section when nothing is excluded', async () => {
    const data = readyFixture()
    data.excludedInflows = []
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(within(card()).queryByText('Not counted')).toBeNull()
    expect(
      within(card()).queryByRole('list', { name: 'Not counted' }),
    ).toBeNull()
  })
})

describe('a tracked bucket at or under its target', () => {
  it('shows no "above target" text when aboveTargetCents is 0', async () => {
    const data = readyFixture()
    for (const line of data.buckets) {
      if (line.tracking === 'tracked') line.aboveTargetCents = 0
    }
    stubFetch({ get: () => ({ body: data }) })
    renderWithProviders(<BucketsCard scope="personal" accounts={ACCOUNTS} />)
    await loaded()

    expect(bucketRow('investments').textContent).not.toContain('above target')
    expect(card().textContent).not.toContain('above target')
  })
})

describe('on the Overview', () => {
  it('is mounted in Personal and All, and not in Strawb, where nothing is asked for', async () => {
    for (const scope of ['personal', 'all', 'strawb'] as const) {
      const fx = installFetch({ overview: overviewByScope() })
      renderWithProviders(<Overview />, { initialScope: scope })
      await screen.findByTestId('spending-card')

      const gets = fx.callsTo('GET', BUCKETS)
      if (scope === 'strawb') {
        expect(gets).toHaveLength(0)
        expect(screen.queryByTestId('buckets-card')).toBeNull()
      } else {
        expect(gets).toHaveLength(1)
        expect(gets[0].url.searchParams.get('scope')).toBe(scope)
        expect(screen.getByTestId('buckets-card')).not.toBeNull()
      }
      cleanup()
      vi.unstubAllGlobals()
    }
  })
})
