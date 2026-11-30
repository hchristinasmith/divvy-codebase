import express from 'express'
import type { Response } from 'express'

import * as db from '../db/buckets-settings.ts'
import type {
  BucketsSettingsResponse,
  UntaggableReason,
} from '../db/buckets-settings.ts'
import {
  BUCKETS,
  type Bucket,
  type IncomeVerdict,
} from '../../shared/income-buckets.ts'
import { errorClass } from '../error-class.ts'
import { fromThisSite, writableId } from '../http.ts'

// /api/v1/buckets-settings (prd-06 wave 2, issues #493, #519; Rulings 1, 4,
// 5, 11), mounted by ./index.ts. The income-buckets settings: one read for
// the Settings panel and the writes; the rules are in
// ../db/buckets-settings.ts.
//
// GET /                   the saved percentages (or null) and every account
//                         PUT /accounts/:id would tag, with its bucket.
// PUT /percentages        body: every bucket's basis points, as one set.
// PUT /accounts/:id       body: `{ bucket }`, a bucket or null to clear.
// PUT /verdicts/:id       body: `{ verdict }`, income, not_income or null.
//
// The read takes no body and writes nothing; like the app's other GET
// routes it has no site check. Every write checks the site first, as
// POST /api/v1/sync/run does (`fromThisSite`, prd-06 Ruling 11), then the
// id, then the body, and writes nothing on a refusal. Errors are
// `{ error: string }` naming a field or a reason; the only sent text echoed
// is an unknown key's name, as ./settings.ts does, and the percentages'
// total. Only an error's class is logged.

const router = express.Router()

function refuse(res: Response, status: number, error: string): void {
  res.status(status).json({ error })
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The one field a body may carry: its value, or an error naming the field.
 * A body that is not an object, has any other key, or lacks the field is
 * refused.
 */
function onlyField(
  body: unknown,
  field: string,
): { value: unknown } | { error: string } {
  if (!isPlainObject(body)) return { error: 'Body must be a JSON object' }
  const unknown = Object.keys(body).find((key) => key !== field)
  if (unknown !== undefined) return { error: `Unknown field: ${unknown}` }
  if (!(field in body)) return { error: `Missing field: ${field}` }
  return { value: body[field] }
}

function isBucket(value: unknown): value is Bucket {
  return (
    typeof value === 'string' && (BUCKETS as readonly string[]).includes(value)
  )
}

function isVerdict(value: unknown): value is IncomeVerdict {
  return value === 'income' || value === 'not_income'
}

const BUCKET_ERROR = `bucket must be one of ${BUCKETS.join(', ')}, or null`
const VERDICT_ERROR = 'verdict must be income, not_income or null'

const UNTAGGABLE: Record<UntaggableReason, string> = {
  not_akahu: 'Only an Akahu account can take a bucket',
  not_personal: 'Only a personal account can take a bucket',
  tax_pot: 'A tax pot cannot take a bucket',
  credit_card: 'A credit card cannot take a bucket',
}

// GET /api/v1/buckets-settings
router.get('/', async (_req, res) => {
  try {
    const body: BucketsSettingsResponse = await db.readBucketsSettings()
    res.json(body)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      'buckets settings: could not read buckets settings',
      errorClass(err),
    )
    refuse(res, 500, 'Could not read buckets settings')
  }
})

// PUT /api/v1/buckets-settings/percentages
router.put('/percentages', async (req, res) => {
  if (!fromThisSite(req)) {
    refuse(res, 403, 'Forbidden')
    return
  }
  const result = db.validatePercentages(req.body)
  if ('error' in result) {
    refuse(res, 400, result.error)
    return
  }
  try {
    res.json(await db.savePercentages(result.percentages))
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      'buckets settings: could not save percentages',
      errorClass(err),
    )
    refuse(res, 500, 'Could not save percentages')
  }
})

// PUT /api/v1/buckets-settings/accounts/:id
router.put('/accounts/:id', async (req, res) => {
  const id = writableId(req, res)
  if (id === null) return
  const field = onlyField(req.body, 'bucket')
  if ('error' in field) {
    refuse(res, 400, field.error)
    return
  }
  const bucket = field.value
  if (bucket !== null && !isBucket(bucket)) {
    refuse(res, 400, BUCKET_ERROR)
    return
  }
  try {
    const stored = await db.setAccountBucket(id, bucket)
    if (stored === 'not_found') {
      refuse(res, 404, 'Account not found')
      return
    }
    if ('refused' in stored) {
      refuse(res, 409, UNTAGGABLE[stored.refused])
      return
    }
    res.json(stored)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      'buckets settings: could not save account bucket',
      errorClass(err),
    )
    refuse(res, 500, 'Could not save account bucket')
  }
})

// PUT /api/v1/buckets-settings/verdicts/:id
router.put('/verdicts/:id', async (req, res) => {
  const id = writableId(req, res)
  if (id === null) return
  const field = onlyField(req.body, 'verdict')
  if ('error' in field) {
    refuse(res, 400, field.error)
    return
  }
  const verdict = field.value
  if (verdict !== null && !isVerdict(verdict)) {
    refuse(res, 400, VERDICT_ERROR)
    return
  }
  try {
    const stored = await db.setIncomeVerdict(id, verdict)
    if (stored === 'not_found') {
      refuse(res, 404, 'Transaction not found')
      return
    }
    if (stored === 'pending') {
      refuse(
        res,
        409,
        'Transaction is still pending; it can take a verdict once it settles',
      )
      return
    }
    res.json(stored)
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('buckets settings: could not save verdict', errorClass(err))
    refuse(res, 500, 'Could not save verdict')
  }
})

export default router
