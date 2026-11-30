import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import {
  clearAccountBucket,
  setAccountBucket,
} from '../../apis/bucketsSettings.ts'
import { queryKeys } from '../../apis/queryKeys.ts'
import { BUCKETS, type Bucket } from '../../../shared/income-buckets.ts'
import type { BucketAccountRow } from '../../../server/db/buckets-settings.ts'
import { ERROR, HINT, LABEL, SELECT } from './styles.ts'

// Each taggable account's bucket (issue 495; prd-06 Ruling 5). The list is
// exactly what `GET /buckets-settings` returns: the server decides which
// accounts can take a tag (personal, Akahu-sourced, not a tax pot or credit
// card), and this screen does not filter again. A refusal is shown beside
// the account in the server's own words.

/** The buckets as the screen names them. */
export const BUCKET_LABELS: Record<Bucket, string> = {
  investments: 'Investments',
  trading: 'Trading',
  spending: 'Spending',
  saving: 'Saving',
  emergency: 'Emergency',
}

function toBucket(value: string): Bucket | null {
  return BUCKETS.find((bucket) => bucket === value) ?? null
}

/**
 * After any buckets write: this section's read, and the Overview's Buckets
 * card in every scope.
 */
export function refreshBuckets(client: QueryClient): Promise<unknown> {
  return Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.bucketsSettings.all }),
    client.invalidateQueries({ queryKey: queryKeys.buckets.all }),
  ])
}

export default function BucketsAccounts({
  accounts,
}: {
  accounts: BucketAccountRow[]
}) {
  return (
    <div className="mt-6 flex flex-col gap-1.5">
      <h3 className={`m-0 ${LABEL}`}>Account tags</h3>
      <p className={HINT}>
        Money that lands in or moves to a tagged account counts as moved to
        that bucket.
      </p>
      {accounts.length === 0 ? (
        <p className={`mt-3 ${HINT}`}>
          No account can take a bucket yet. Personal accounts that are not a
          tax pot or credit card appear here after a sync.
        </p>
      ) : (
        <ul className="m-0 mt-3 flex list-none flex-col gap-4 p-0">
          {accounts.map((account) => (
            <AccountBucketRow key={account.id} account={account} />
          ))}
        </ul>
      )}
    </div>
  )
}

function AccountBucketRow({ account }: { account: BucketAccountRow }) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (bucket: Bucket | null) =>
      bucket === null
        ? clearAccountBucket(account.id)
        : setAccountBucket(account.id, bucket),
    onSuccess: () => refreshBuckets(queryClient),
  })

  // While a change is in flight the picker shows it; otherwise (including
  // after a refusal) it shows what the server says. Nothing is optimistic.
  const shown = mutation.isPending ? mutation.variables : account.bucket

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-body-14 font-semibold text-ink">
          {account.name}
        </span>
        <select
          aria-label={`Bucket for ${account.name}`}
          className={SELECT}
          value={shown ?? ''}
          disabled={mutation.isPending}
          onChange={(event) => mutation.mutate(toBucket(event.target.value))}
        >
          <option value="">No bucket</option>
          {BUCKETS.map((bucket) => (
            <option key={bucket} value={bucket}>
              {BUCKET_LABELS[bucket]}
            </option>
          ))}
        </select>
      </div>
      {mutation.isError && (
        <p role="alert" className={ERROR}>
          {mutation.error.message}
        </p>
      )}
    </li>
  )
}
