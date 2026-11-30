import { call } from './http.ts'
import type {
  Bucket,
  BucketPercentages,
  IncomeVerdict,
} from '../../shared/income-buckets.ts'
// Type only: erased from the client bundle.
import type {
  AccountBucketResponse,
  BucketsSettingsResponse,
  IncomeVerdictResponse,
  SetAccountBucketRequest,
  SetIncomeVerdictRequest,
} from '../../server/db/buckets-settings.ts'

// The income-buckets settings (prd-06 wave 2, issues #493, #519; the route
// is server/routes/buckets-settings.ts): one read, of the saved percentages
// and each taggable account's bucket, and the writes of the five
// percentages as one set, an account's bucket tag, and a row's income
// verdict. Wave 3's Settings panel and Overview card call these. A refused
// request rejects with an Error whose message is the server's own
// `{ error }` text, so the screen can show it as it is.
//
// None of these moves money or safe-to-spend (prd-06 Ruling 11). A screen
// caches the read under `queryKeys.bucketsSettings.all` (./queryKeys.ts),
// and a caller of a write here invalidates that key; the week's figures are
// client/apis/buckets.ts's read, under `queryKeys.buckets`.

/** GET: the saved percentages (or null) and every taggable account. */
export function grabBucketsSettings(): Promise<BucketsSettingsResponse> {
  return call('/buckets-settings')
}

function put<T>(path: string, body: object): Promise<T> {
  return call(path, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/**
 * PUT: every bucket's basis points, totalling 10000, saved as one set.
 * Answers the set as stored.
 */
export function savePercentages(
  percentages: BucketPercentages,
): Promise<BucketPercentages> {
  return put('/buckets-settings/percentages', percentages)
}

/** PUT: tags an account with a bucket. Answers the tag. */
export function setAccountBucket(
  accountId: string,
  bucket: Bucket,
): Promise<AccountBucketResponse> {
  const body: SetAccountBucketRequest = { bucket }
  return put(
    `/buckets-settings/accounts/${encodeURIComponent(accountId)}`,
    body,
  )
}

/** PUT: removes an account's bucket tag. */
export function clearAccountBucket(
  accountId: string,
): Promise<AccountBucketResponse> {
  const body: SetAccountBucketRequest = { bucket: null }
  return put(
    `/buckets-settings/accounts/${encodeURIComponent(accountId)}`,
    body,
  )
}

/** PUT: marks a settled row `income` or `not_income`. Answers the verdict. */
export function setIncomeVerdict(
  transactionId: string,
  verdict: IncomeVerdict,
): Promise<IncomeVerdictResponse> {
  const body: SetIncomeVerdictRequest = { verdict }
  return put(
    `/buckets-settings/verdicts/${encodeURIComponent(transactionId)}`,
    body,
  )
}

/** PUT: removes a row's verdict, so the income rule decides it again. */
export function clearIncomeVerdict(
  transactionId: string,
): Promise<IncomeVerdictResponse> {
  const body: SetIncomeVerdictRequest = { verdict: null }
  return put(
    `/buckets-settings/verdicts/${encodeURIComponent(transactionId)}`,
    body,
  )
}
