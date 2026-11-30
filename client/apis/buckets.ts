import { queryOptions } from '@tanstack/react-query'
import { queryKeys } from './queryKeys.ts'
import { request } from './http.ts'
import type { Scope } from '../../shared/contracts.ts'
import type { IncomeBucketsResult } from '../../shared/income-buckets.ts'

// The income buckets' read (prd-06, issue #492), for the Overview card and
// the Settings panel (wave 3). Every figure is the server's, from
// `incomeBucketsForWeek`; nothing here sums or rounds (prd-06 Ruling 11).
// A refused request rejects with an Error whose message is the server's
// own `{ error }` text (./http.ts).
//
// Strawb scope has no card (prd-06 Done-when 9): the server answers 204
// with no body, and this answers null. `call` in ./http.ts parses every
// success as JSON, so this reads the response itself; a success that is
// not JSON rejects with the same fixed text `call` uses.

const UNREADABLE = 'The server sent a reply Divvy could not read'

export async function grabBuckets(
  scope: Scope,
): Promise<IncomeBucketsResult | null> {
  const response = await request(`/buckets?scope=${encodeURIComponent(scope)}`)
  if (response.status === 204) return null
  try {
    return (await response.json()) as IncomeBucketsResult
  } catch {
    throw new Error(UNREADABLE)
  }
}

// The one definition of the buckets query, so both wave 3 screens share
// one cache entry per scope. No `retry` here: a per-query value would
// override the client's default.
export function bucketsQuery(scope: Scope) {
  return queryOptions({
    queryKey: queryKeys.buckets.scoped(scope),
    queryFn: () => grabBuckets(scope),
  })
}
