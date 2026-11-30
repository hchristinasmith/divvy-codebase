import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  grabBucketsSettings,
  savePercentages,
} from '../../apis/bucketsSettings.ts'
import { queryKeys } from '../../apis/queryKeys.ts'
import {
  BASIS_POINTS_TOTAL,
  BUCKETS,
  type Bucket,
  type BucketPercentages,
} from '../../../shared/income-buckets.ts'
import { basisPointsToPercentField, parsePercentField } from './fields.ts'
import BucketsAccounts, {
  BUCKET_LABELS,
  refreshBuckets,
} from './BucketsAccounts.tsx'
import {
  CARD,
  ERROR,
  FIELD_ERROR,
  HEADING,
  HINT,
  INPUT,
  LABEL,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
} from './styles.ts'

// The income buckets in Settings (issue 495; prd-06 Rulings 1 and 5,
// Done-when 2). The five percentages are typed as percent and saved as one
// set of integer basis points, only when they total 100%; until then the
// section says how far off the total is and Save is off, so the screen never
// sends a set the server would refuse. Typed text becomes basis points only
// through ./fields.ts (string arithmetic, never a float multiply). Beside
// them, each taggable account's bucket (./BucketsAccounts.tsx).

type Draft = Record<Bucket, string>

function toDraft(percentages: BucketPercentages | null): Draft {
  const draft = {} as Draft
  for (const bucket of BUCKETS) {
    draft[bucket] =
      percentages === null ? '' : basisPointsToPercentField(percentages[bucket])
  }
  return draft
}

function sameDraft(a: Draft, b: Draft): boolean {
  return BUCKETS.every((bucket) => a[bucket] === b[bucket])
}

/** "Total 100%", or how far short of or over 100% the valid fields are. */
function totalMessage(total: number): string {
  const shown = `Total ${basisPointsToPercentField(total)}%`
  if (total === BASIS_POINTS_TOTAL) return shown
  const off = basisPointsToPercentField(Math.abs(total - BASIS_POINTS_TOTAL))
  return total < BASIS_POINTS_TOTAL
    ? `${shown}: ${off}% short of 100%`
    : `${shown}: ${off}% over 100%`
}

export default function Buckets() {
  const settings = useQuery({
    queryKey: queryKeys.bucketsSettings.all,
    queryFn: grabBucketsSettings,
  })

  return (
    <section className={CARD} aria-labelledby="settings-buckets-heading">
      <h2 id="settings-buckets-heading" className={HEADING}>
        Income buckets
      </h2>
      <p className={`mt-1 ${HINT}`}>
        How each week&apos;s personal income is split. The five must total
        100%; a bucket may be 0.
      </p>
      {settings.isPending ? (
        <p className={`mt-5 ${HINT}`}>Loading buckets…</p>
      ) : settings.isError ? (
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <p role="alert" className={ERROR}>
            Buckets could not be loaded: {settings.error.message}
          </p>
          <button
            type="button"
            className={SECONDARY_BUTTON}
            onClick={() => void settings.refetch()}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <PercentageFields percentages={settings.data.percentages} />
          <BucketsAccounts accounts={settings.data.accounts} />
        </>
      )}
    </section>
  )
}

function PercentageFields({
  percentages,
}: {
  percentages: BucketPercentages | null
}) {
  const queryClient = useQueryClient()
  const totalId = useId()
  const [server, setServer] = useState(percentages)
  const [draft, setDraft] = useState(() => toDraft(percentages))
  const [saved, setSaved] = useState(false)

  const mutation = useMutation({
    mutationFn: savePercentages,
    onMutate: () => setSaved(false),
    onSuccess: (data) => {
      setServer(data)
      setDraft(toDraft(data))
      setSaved(true)
      // Not awaited, as in ./SettingsForm.tsx: the save is done once the
      // server has answered.
      void refreshBuckets(queryClient)
    },
  })

  const parsed = BUCKETS.map((bucket) => parsePercentField(draft[bucket]))
  let total = 0
  for (const result of parsed) if ('value' in result) total += result.value
  const anyEmpty = BUCKETS.some((bucket) => draft[bucket].trim() === '')
  const allValid = parsed.every((result) => 'value' in result)
  const unchanged = sameDraft(draft, toDraft(server))
  const locked = mutation.isPending
  const canSave =
    allValid && total === BASIS_POINTS_TOTAL && !unchanged && !locked

  function edit(bucket: Bucket, value: string) {
    setDraft((current) => ({ ...current, [bucket]: value }))
    setSaved(false)
    if (mutation.isError) mutation.reset()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!canSave) return
    const set = {} as Record<Bucket, number>
    BUCKETS.forEach((bucket, index) => {
      const result = parsed[index]
      if ('value' in result) set[bucket] = result.value
    })
    mutation.mutate(set)
  }

  return (
    <form className="mt-5 flex flex-col gap-5" onSubmit={submit} noValidate>
      {BUCKETS.map((bucket, index) => {
        const result = parsed[index]
        // An empty field is not an error to shout about while typing; it is
        // named once, below the total.
        const error =
          'error' in result && draft[bucket].trim() !== ''
            ? result.error
            : undefined
        return (
          <PercentField
            key={bucket}
            label={`${BUCKET_LABELS[bucket]} (%)`}
            value={draft[bucket]}
            disabled={locked}
            error={error}
            describedBy={totalId}
            onChange={(value) => edit(bucket, value)}
          />
        )
      })}

      <div className="flex flex-col gap-1.5">
        <p
          id={totalId}
          data-testid="buckets-total"
          aria-live="polite"
          className={
            total === BASIS_POINTS_TOTAL && allValid
              ? 'm-0 font-mono text-body-13 text-ink'
              : 'm-0 font-mono text-body-13 text-danger'
          }
        >
          {totalMessage(total)}
        </p>
        {anyEmpty && (
          <p className={HINT}>Every bucket needs a figure; 0 is allowed.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className={PRIMARY_BUTTON} disabled={!canSave}>
          {locked ? 'Saving…' : 'Save percentages'}
        </button>
        {mutation.isError && (
          <p role="alert" className={ERROR}>
            {mutation.error.message}
          </p>
        )}
        {saved && !locked && (
          <p role="status" className="text-body-13 font-semibold text-ok">
            Saved
          </p>
        )}
      </div>
    </form>
  )
}

function PercentField({
  label,
  value,
  disabled,
  error,
  describedBy,
  onChange,
}: {
  label: string
  value: string
  disabled: boolean
  error: string | undefined
  describedBy: string
  onChange: (value: string) => void
}) {
  const id = useId()
  const errorId = `${id}-error`
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode="decimal"
        className={INPUT}
        value={value}
        disabled={disabled}
        aria-invalid={error !== undefined}
        aria-describedby={
          error === undefined ? describedBy : `${errorId} ${describedBy}`
        }
        onChange={(event) => onChange(event.target.value)}
      />
      {error !== undefined && (
        <p id={errorId} role="alert" className={FIELD_ERROR}>
          {error}
        </p>
      )}
    </div>
  )
}
