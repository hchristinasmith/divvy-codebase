import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import type { QueryClient } from '@tanstack/react-query'
import {
  clearAccountBucket,
  grabBucketsSettings,
  savePercentages,
  setAccountBucket,
} from '../../../apis/bucketsSettings.ts'
import { queryKeys } from '../../../apis/queryKeys.ts'
import {
  pendingFetch,
  renderWithProviders,
} from '../../../components/Shell/__tests__/renderWithProviders.tsx'
import type { BucketPercentages } from '../../../../shared/income-buckets.ts'
import type {
  BucketAccountRow,
  BucketsSettingsResponse,
} from '../../../../server/db/buckets-settings.ts'
import Buckets from '../Buckets.tsx'

// The Settings Buckets section (issue #495; prd-06 Rulings 1 and 5,
// Done-when 2). The buckets-settings requests are mocked; every name, id and
// figure is invented.

vi.mock('../../../apis/bucketsSettings.ts', () => ({
  grabBucketsSettings: vi.fn(),
  savePercentages: vi.fn(),
  setAccountBucket: vi.fn(),
  clearAccountBucket: vi.fn(),
  setIncomeVerdict: vi.fn(),
  clearIncomeVerdict: vi.fn(),
}))
const grab = vi.mocked(grabBucketsSettings)
const save = vi.mocked(savePercentages)
const tag = vi.mocked(setAccountBucket)
const untag = vi.mocked(clearAccountBucket)

const SAVED: BucketPercentages = {
  investments: 2000,
  trading: 1000,
  spending: 4000,
  saving: 2000,
  emergency: 1000,
}

const EVERYDAY: BucketAccountRow = {
  id: '3',
  name: 'Everyday Invented',
  bucket: 'spending',
}
const RAINY: BucketAccountRow = {
  id: '9',
  name: 'Rainy Day Invented',
  bucket: null,
}

const LABELS = [
  'Investments (%)',
  'Trading (%)',
  'Spending (%)',
  'Saving (%)',
  'Emergency (%)',
] as const

function settings(
  change: Partial<BucketsSettingsResponse> = {},
): BucketsSettingsResponse {
  return { percentages: SAVED, accounts: [EVERYDAY, RAINY], ...change }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(pendingFetch))
  grab.mockResolvedValue(settings())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function field(label: string): HTMLInputElement {
  return screen.getByLabelText(label)
}
function type(label: string, value: string) {
  fireEvent.change(field(label), { target: { value } })
}
function saveButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Save percentages' })
}
function totalText(): string {
  return screen.getByTestId('buckets-total').textContent ?? ''
}
function picker(name: string): HTMLSelectElement {
  return screen.getByLabelText(`Bucket for ${name}`)
}
function rowOf(name: string): HTMLElement {
  return picker(name).closest('li') as HTMLElement
}

async function renderLoaded() {
  const rendered = renderWithProviders(<Buckets />, { path: '/settings' })
  await screen.findByLabelText('Investments (%)')
  return rendered
}

// Records the keys every invalidation names. The settings read is an active
// query, so it refetches at once and its `isInvalidated` flag cannot be
// read afterwards; the call itself is what is checked.
function watchInvalidations(client: QueryClient) {
  const spy = vi.spyOn(client, 'invalidateQueries')
  return () => {
    const keys = spy.mock.calls.map((call) => JSON.stringify(call[0]?.queryKey))
    return {
      bucketsSettings: keys.includes(
        JSON.stringify(queryKeys.bucketsSettings.all),
      ),
      buckets: keys.includes(JSON.stringify(queryKeys.buckets.all)),
    }
  }
}

describe('the five percentages', () => {
  it('shows each saved set as percent text, in the fixed bucket order', async () => {
    await renderLoaded()

    const inputs = screen.getAllByRole('textbox') as HTMLInputElement[]
    expect(inputs.map((input) => input.labels?.[0]?.textContent)).toEqual([
      ...LABELS,
    ])
    expect(inputs.map((input) => input.value)).toEqual([
      '20',
      '10',
      '40',
      '20',
      '10',
    ])
    expect(totalText()).toBe('Total 100%')
  })

  it('starts empty, invents no split, and cannot save, when no set is saved', async () => {
    grab.mockResolvedValue(settings({ percentages: null }))
    await renderLoaded()

    for (const label of LABELS) expect(field(label).value).toBe('')
    expect(totalText()).toBe('Total 0%: 100% short of 100%')
    expect(saveButton().disabled).toBe(true)
  })

  it('says how far short the total is and keeps Save off while it is under 100', async () => {
    await renderLoaded()

    type('Investments (%)', '15')

    expect(totalText()).toBe('Total 95%: 5% short of 100%')
    expect(saveButton().disabled).toBe(true)
    fireEvent.submit(saveButton().closest('form') as HTMLFormElement)
    expect(save).not.toHaveBeenCalled()
  })

  it('says how far over the total is and keeps Save off while it is above 100', async () => {
    await renderLoaded()

    type('Emergency (%)', '10.5')

    expect(totalText()).toBe('Total 100.5%: 0.5% over 100%')
    expect(saveButton().disabled).toBe(true)
    fireEvent.submit(saveButton().closest('form') as HTMLFormElement)
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps Save off while a field is empty, even if the rest total 100', async () => {
    grab.mockResolvedValue(settings({ percentages: null }))
    await renderLoaded()

    type('Investments (%)', '50')
    type('Trading (%)', '50')
    type('Spending (%)', '0')
    type('Saving (%)', '0')

    expect(screen.queryByText('Every bucket needs a figure; 0 is allowed.'))
      .not.toBeNull()
    expect(saveButton().disabled).toBe(true)
    fireEvent.submit(saveButton().closest('form') as HTMLFormElement)
    expect(save).not.toHaveBeenCalled()
  })

  it('names a field that is not a percentage and keeps Save off', async () => {
    await renderLoaded()

    type('Trading (%)', 'ten')

    const row = field('Trading (%)').parentElement as HTMLElement
    expect(within(row).getByRole('alert').textContent).toBe(
      'Enter a percentage, like 25 or 10.5',
    )
    expect(saveButton().disabled).toBe(true)
  })

  it('keeps Save off when nothing has changed from the saved set', async () => {
    await renderLoaded()

    expect(saveButton().disabled).toBe(true)
  })

  it('sends all five together as basis points, parsing a figure that does not divide evenly exactly', async () => {
    grab.mockResolvedValue(settings({ percentages: null }))
    const stored: BucketPercentages = {
      investments: 3333,
      trading: 3330,
      spending: 1665,
      saving: 1672,
      emergency: 0,
    }
    save.mockResolvedValue(stored)
    await renderLoaded()

    // 33.33 is a third of 100, rounded. In floating point 33.3 * 100 is
    // 3329.9999999999995 and 16.65 * 100 is 1664.9999999999998, so a
    // multiply-and-truncate would send 3329 and 1664 and the total would
    // fall short; the field must send 3330 and 1665.
    type('Investments (%)', '33.33')
    type('Trading (%)', '33.3')
    type('Spending (%)', '16.65')
    type('Saving (%)', '16.72')
    type('Emergency (%)', '0')
    expect(totalText()).toBe('Total 100%')
    expect(saveButton().disabled).toBe(false)
    fireEvent.click(saveButton())

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const sent = save.mock.calls[0][0]
    expect(Object.keys(sent).sort()).toEqual(
      ['emergency', 'investments', 'saving', 'spending', 'trading'].sort(),
    )
    expect(sent).toEqual(stored)
    for (const value of Object.values(sent)) {
      expect(Number.isInteger(value)).toBe(true)
    }
    expect((await screen.findByRole('status')).textContent).toBe('Saved')
  })

  it('refreshes the settings read and the Overview buckets after a save', async () => {
    const next = { ...SAVED, investments: 1500, emergency: 1500 }
    save.mockResolvedValue(next)
    const { client } = await renderLoaded()
    const invalidated = watchInvalidations(client)

    type('Investments (%)', '15')
    type('Emergency (%)', '15')
    fireEvent.click(saveButton())

    await screen.findByRole('status')
    expect(invalidated()).toEqual({
      bucketsSettings: true,
      buckets: true,
    })
  })

  it("shows the server's refusal text, and refreshes nothing", async () => {
    save.mockRejectedValue(
      new Error('Invented refusal: the percentages total 9990 basis points'),
    )
    const { client } = await renderLoaded()
    const invalidated = watchInvalidations(client)

    type('Investments (%)', '15')
    type('Emergency (%)', '15')
    fireEvent.click(saveButton())

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Invented refusal: the percentages total 9990 basis points',
    )
    expect(screen.queryByRole('status')).toBeNull()
    expect(invalidated()).toEqual({
      bucketsSettings: false,
      buckets: false,
    })
  })
})

describe('the account tags', () => {
  it('lists exactly the accounts the server returns, each with its tag', async () => {
    await renderLoaded()

    const list = screen.getByRole('list')
    const items = within(list).getAllByRole('listitem')
    expect(items.map((item) => item.querySelector('span')?.textContent))
      .toEqual(['Everyday Invented', 'Rainy Day Invented'])
    expect(within(list).getAllByRole('combobox')).toEqual([
      picker('Everyday Invented'),
      picker('Rainy Day Invented'),
    ])
    expect(picker('Everyday Invented').value).toBe('spending')
    expect(picker('Rainy Day Invented').value).toBe('')
  })

  it('offers no bucket and the five buckets, in the fixed order', async () => {
    await renderLoaded()

    expect(
      [...picker('Rainy Day Invented').options].map((o) => [
        o.value,
        o.textContent,
      ]),
    ).toEqual([
      ['', 'No bucket'],
      ['investments', 'Investments'],
      ['trading', 'Trading'],
      ['spending', 'Spending'],
      ['saving', 'Saving'],
      ['emergency', 'Emergency'],
    ])
  })

  it('says no account can be tagged when the server returns none', async () => {
    grab.mockResolvedValue(settings({ accounts: [] }))
    await renderLoaded()

    expect(screen.queryByRole('list')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(
      screen.queryByText(
        'No account can take a bucket yet. Personal accounts that are not a tax pot or credit card appear here after a sync.',
      ),
    ).not.toBeNull()
  })

  it('tags an account and refreshes the settings read and the Overview buckets', async () => {
    tag.mockResolvedValue({ accountId: '9', bucket: 'emergency' })
    const { client } = await renderLoaded()
    const invalidated = watchInvalidations(client)

    fireEvent.change(picker('Rainy Day Invented'), {
      target: { value: 'emergency' },
    })

    await waitFor(() => expect(tag).toHaveBeenCalledWith('9', 'emergency'))
    expect(untag).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(invalidated()).toEqual({
        bucketsSettings: true,
        buckets: true,
      }),
    )
  })

  it('clears a tag and refreshes the settings read and the Overview buckets', async () => {
    untag.mockResolvedValue({ accountId: '3', bucket: null })
    const { client } = await renderLoaded()
    const invalidated = watchInvalidations(client)

    fireEvent.change(picker('Everyday Invented'), { target: { value: '' } })

    await waitFor(() => expect(untag).toHaveBeenCalledWith('3'))
    expect(tag).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(invalidated()).toEqual({
        bucketsSettings: true,
        buckets: true,
      }),
    )
  })

  it("shows the server's refusal beside the account, and keeps the server's tag", async () => {
    tag.mockRejectedValue(
      new Error('Invented refusal: this account cannot take a bucket'),
    )
    const { client } = await renderLoaded()
    const invalidated = watchInvalidations(client)

    fireEvent.change(picker('Rainy Day Invented'), {
      target: { value: 'saving' },
    })

    const alert = await within(rowOf('Rainy Day Invented')).findByRole('alert')
    expect(alert.textContent).toBe(
      'Invented refusal: this account cannot take a bucket',
    )
    expect(picker('Rainy Day Invented').value).toBe('')
    expect(within(rowOf('Everyday Invented')).queryByRole('alert')).toBeNull()
    expect(invalidated()).toEqual({
      bucketsSettings: false,
      buckets: false,
    })
  })
})

describe('loading', () => {
  it('says the buckets could not be loaded and offers Try again', async () => {
    grab.mockRejectedValueOnce(new Error('Invented outage'))
    renderWithProviders(<Buckets />)

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Buckets could not be loaded: Invented outage',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByLabelText('Investments (%)')
  })
})

describe('tokens and type roles', () => {
  function classes(el: Element): string[] {
    return el.className.split(/\s+/)
  }

  it('uses the Settings card, mono number fields, sans pickers and the pink Save', async () => {
    grab.mockResolvedValue(settings({ percentages: null }))
    await renderLoaded()

    const card = screen
      .getByRole('heading', { name: 'Income buckets' })
      .closest('section') as HTMLElement
    expect(classes(card)).toEqual(
      expect.arrayContaining(['rounded-card', 'border-line', 'bg-surface']),
    )
    for (const label of LABELS) {
      expect(classes(field(label))).toContain('font-mono')
    }
    for (const select of screen.getAllByRole('combobox')) {
      expect(classes(select)).toContain('font-sans')
      expect(classes(select)).not.toContain('font-mono')
    }
    expect(classes(saveButton())).toEqual(
      expect.arrayContaining(['bg-pink', 'text-surface']),
    )
  })
})
