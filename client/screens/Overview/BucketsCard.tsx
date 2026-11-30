import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { bucketsQuery } from '../../apis/buckets.ts'
import {
  clearIncomeVerdict,
  setIncomeVerdict,
} from '../../apis/bucketsSettings.ts'
import { queryKeys } from '../../apis/queryKeys.ts'
import { formatCents } from '../../../shared/money.ts'
import type {
  AccountSummary,
  IsoDate,
  Scope,
} from '../../../shared/contracts.ts'
import type {
  Bucket,
  BucketLine,
  CountedInflow,
  ExcludedInflow,
  InflowExclusion,
  IncomeBucketsReady,
  SpendingBucketSpent,
} from '../../../shared/income-buckets.ts'
import { formatDay, formatRate } from './format.ts'
import {
  CARD,
  CARD_TITLE,
  ERROR,
  EYEBROW,
  LINK,
  MUTED,
  SECONDARY_BUTTON,
} from './styles.ts'

// The income buckets card (prd-06, issue 494): the week's income so far,
// each bucket's target and what has been moved there, a "Move $X to
// <account>" line where money is still owed, and the inflows behind the
// income, each with a control to say it is not income or to put it back.
//
// Every figure is the server's, from `incomeBucketsForWeek` through
// GET /buckets (prd-06 Ruling 11): this card adds, subtracts and rounds
// nothing. It only compares a figure with zero to decide whether a line is
// shown. It never moves money and has no control that claims money was
// moved (prd-06 Ruling 11, the PRD's one risk).
//
// - A bucket with no tagged account shows its target and "Not tracked: no
//   account tagged", and no moved, owed or instruction (prd-06 Ruling 9).
// - The "Move" line names the account the server named
//   (`moveToAccountId`, prd-06 Ruling 5), matched by id to the Overview's
//   own accounts: both are `String(accounts.id)`.
// - Strawb scope has no card (prd-06 Done-when 9): nothing renders and
//   nothing is fetched. A server 204 (null) renders nothing too.
// - A verdict saves through the buckets-settings route and refreshes every
//   scope's buckets read; safe-to-spend does not read verdicts, so the
//   overview key is left alone. A refused save shows the server's message
//   under its row (a pending row is a 409; only settled rows are listed).
//   If the refresh after a save fails, the last figures stay with a banner
//   saying so, as the Overview's own read does.
//
// An inflow's description is the payer's free text: it is rendered as
// React text only.

const BUCKET_LABELS: Record<Bucket, string> = {
  investments: 'Investments',
  trading: 'Trading',
  spending: 'Spending',
  saving: 'Saving',
  emergency: 'Emergency',
}

const EXCLUSION_LABELS: Record<InflowExclusion, string> = {
  not_income_verdict: 'You marked it not income',
  own_transfer: 'A transfer between your accounts',
  refund_or_payback: 'Looks like a refund or payback',
}

const SETTINGS_PATH = '/settings'

/** What a row's control does: mark not income, force income, or put back. */
type VerdictAction = 'not_income' | 'income' | 'clear'

export default function BucketsCard({
  scope,
  accounts,
}: {
  scope: Scope
  /** The Overview's accounts, to name the account a "Move" line names. */
  accounts: AccountSummary[]
}) {
  if (scope === 'strawb') return null
  return <BucketsCardFor scope={scope} accounts={accounts} />
}

function BucketsCardFor({
  scope,
  accounts,
}: {
  scope: Scope
  accounts: AccountSummary[]
}) {
  const buckets = useQuery(bucketsQuery(scope))
  // The server's 204: no card in this scope.
  if (buckets.data === null) return null

  return (
    <section
      aria-labelledby="buckets-heading"
      data-testid="buckets-card"
      className={`${CARD} flex flex-col gap-4 p-6`}
    >
      <h2 id="buckets-heading" className={`${CARD_TITLE} text-ink`}>
        Income buckets
      </h2>
      {buckets.isPending ? (
        <p role="status" className={MUTED}>
          Loading your buckets…
        </p>
      ) : buckets.data === undefined ? (
        <div role="alert" className="flex flex-col items-start gap-3">
          <p className={ERROR}>{buckets.error?.message}</p>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            onClick={() => void buckets.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          {/* A failed refetch (after a verdict, say) keeps the last figures,
              so say they are stale rather than show them as current. */}
          {buckets.isError && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3"
            >
              <p className={ERROR}>
                Couldn&apos;t refresh. Showing the last numbers.
              </p>
              <button
                type="button"
                className={SECONDARY_BUTTON}
                onClick={() => void buckets.refetch()}
              >
                Try again
              </button>
            </div>
          )}
          {buckets.data.state === 'percentages_not_set' ? (
            <div className="flex flex-col items-start gap-1">
              <p className={MUTED}>Set your percentages</p>
              <Link to={SETTINGS_PATH} className={`${LINK} text-body-13`}>
                Go to Settings
              </Link>
            </div>
          ) : (
            <BucketsBody data={buckets.data} accounts={accounts} />
          )}
        </>
      )}
    </section>
  )
}

function BucketsBody({
  data,
  accounts,
}: {
  data: IncomeBucketsReady
  accounts: AccountSummary[]
}) {
  const nameOf = (accountId: string): string | null =>
    accounts.find((account) => account.id === accountId)?.name ?? null

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className={`${EYEBROW} text-deep`}>Income so far this week</p>
        <span
          data-testid="buckets-income"
          className="font-display text-display-40 font-medium leading-none tracking-title text-ink"
        >
          {formatCents(data.incomeSoFarCents)}
        </span>
        <span className="text-body-12 text-ink-muted">
          Since {formatDay(data.weekStart, data.today)}
        </span>
      </div>

      <ul aria-label="Buckets" className="m-0 flex list-none flex-col p-0">
        {data.buckets.map((line) => (
          <BucketRow
            key={line.bucket}
            line={line}
            spending={line.bucket === 'spending' ? data.spending : null}
            accountName={
              line.tracking === 'tracked' ? nameOf(line.moveToAccountId) : null
            }
          />
        ))}
      </ul>

      <div className="flex flex-col gap-1">
        <h3 className={`${EYEBROW} text-deep`}>Counted as income</h3>
        {data.countedInflows.length === 0 ? (
          <p className={MUTED}>No income counted yet this week.</p>
        ) : (
          <ul
            aria-label="Counted as income"
            className="m-0 flex list-none flex-col p-0"
          >
            {data.countedInflows.map((row) => (
              <InflowRow
                key={row.transactionId}
                row={row}
                today={data.today}
                accountName={nameOf(row.accountId)}
                note={row.forced ? 'You marked it income' : null}
                control={{ label: 'Not income', action: 'not_income' }}
              />
            ))}
          </ul>
        )}
      </div>

      {data.excludedInflows.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className={`${EYEBROW} text-deep`}>Not counted</h3>
          <ul
            aria-label="Not counted"
            className="m-0 flex list-none flex-col p-0"
          >
            {data.excludedInflows.map((row) => (
              <InflowRow
                key={row.transactionId}
                row={row}
                today={data.today}
                accountName={nameOf(row.accountId)}
                note={EXCLUSION_LABELS[row.reason]}
                control={
                  row.reason === 'not_income_verdict'
                    ? { label: 'Put back', action: 'clear' }
                    : { label: 'Count as income', action: 'income' }
                }
              />
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

function BucketRow({
  line,
  spending,
  accountName,
}: {
  line: BucketLine
  /** The spending bucket's spent; null on every other bucket. */
  spending: SpendingBucketSpent | null
  /** The name of the account the "Move" line names, when it is known. */
  accountName: string | null
}) {
  return (
    <li
      data-bucket={line.bucket}
      data-tracking={line.tracking}
      className="flex flex-col gap-1 border-t border-divider py-3"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body-14 font-semibold text-ink">
          {BUCKET_LABELS[line.bucket]}{' '}
          <span className="font-normal text-ink-muted">
            {formatRate(line.basisPoints)}
          </span>
        </span>
        <span className="font-mono text-body-14 text-ink">
          <span data-testid="bucket-target">
            {formatCents(line.targetCents)}
          </span>{' '}
          <span className="font-sans text-body-12 text-ink-muted">target</span>
        </span>
      </div>
      {line.tracking === 'not_tracked' ? (
        <p
          data-testid="bucket-not-tracked"
          className="m-0 text-body-12 text-ink-muted"
        >
          Not tracked: no account tagged
        </p>
      ) : (
        <>
          <p className="m-0 text-body-12 text-ink-muted">
            <span data-testid="bucket-moved" className="font-mono text-ink">
              {formatCents(line.movedCents)}
            </span>{' '}
            moved
          </p>
          {line.owedCents > 0 && (
            <p
              data-testid="bucket-move"
              className="m-0 text-body-13 font-semibold text-deep"
            >
              Move {formatCents(line.owedCents)} to{' '}
              {accountName ?? 'the tagged account'}
            </p>
          )}
          {line.aboveTargetCents > 0 && (
            <p
              data-testid="bucket-above"
              className="m-0 text-body-12 text-ink-muted"
            >
              {formatCents(line.aboveTargetCents)} above target
            </p>
          )}
        </>
      )}
      {spending !== null && (
        <p className="m-0 text-body-12 text-ink-muted">
          <span data-testid="bucket-spent" className="font-mono text-ink">
            {formatCents(spending.spentCents)}
          </span>{' '}
          spent, of which uncategorised{' '}
          <span
            data-testid="bucket-uncategorised"
            className="font-mono text-ink"
          >
            {formatCents(spending.uncategorisedCents)}
          </span>
        </p>
      )}
    </li>
  )
}

function InflowRow({
  row,
  today,
  accountName,
  note,
  control,
}: {
  row: CountedInflow | ExcludedInflow
  today: IsoDate
  accountName: string | null
  /** Why the row is where it is, when that is worth saying. */
  note: string | null
  control: { label: string; action: VerdictAction }
}) {
  // One save per row, so a second row's save neither frees this row's
  // control while its own is in flight nor wipes this row's refusal.
  const client = useQueryClient()
  const verdict = useMutation({
    mutationFn: (action: VerdictAction) =>
      action === 'clear'
        ? clearIncomeVerdict(row.transactionId)
        : setIncomeVerdict(row.transactionId, action),
    // Returned, so the row stays busy until the refetch lands.
    onSuccess: () =>
      client.invalidateQueries({ queryKey: queryKeys.buckets.all }),
  })
  const saving = verdict.isPending
  const error = verdict.isError ? verdict.error.message : null

  const description =
    row.description === null || row.description.trim() === ''
      ? 'No description'
      : row.description
  const day = formatDay(row.date, today)
  return (
    <li
      data-inflow-id={row.transactionId}
      className="flex flex-col gap-1 border-t border-divider py-3"
    >
      <div className="grid grid-cols-[1fr_auto_auto] items-center gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span
            data-testid="inflow-description"
            className="truncate text-body-14 text-ink"
          >
            {description}
          </span>
          <span className="flex flex-wrap items-center gap-x-1.5 text-body-12 text-ink-muted">
            {accountName !== null && (
              <>
                <span>{accountName}</span>
                <span>·</span>
              </>
            )}
            <span>{day}</span>
            {note !== null && (
              <>
                <span>·</span>
                <span>{note}</span>
              </>
            )}
            {saving && <span>Saving…</span>}
          </span>
        </div>
        <span className="font-mono text-body-14 text-ok">
          {formatCents(row.amountCents)}
        </span>
        <button
          type="button"
          // The amount and day too, so two rows with the same payer text
          // still have distinct names.
          aria-label={`${control.label}: ${description}, ${formatCents(row.amountCents)}, ${day}`}
          disabled={saving}
          className={SECONDARY_BUTTON}
          onClick={() => verdict.mutate(control.action)}
        >
          {control.label}
        </button>
      </div>
      {error !== null && (
        <p role="alert" className={ERROR}>
          {error}
        </p>
      )}
    </li>
  )
}
