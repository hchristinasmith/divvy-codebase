import express from 'express'

import { BucketsDataError, readBuckets } from '../db/buckets.ts'
import { errorClass } from '../error-class.ts'
import { parseScope } from '../http.ts'

// /api/v1/buckets (prd-06, issue #492): the income buckets' one read.
// Mounted by ./index.ts. Read-only: the percentages, tags and verdicts are
// written by ./buckets-settings.ts (#493), not here.
//
// GET /?scope=all|personal|strawb answers `IncomeBucketsResult` from
// shared/income-buckets.ts exactly as `readBuckets` got it from
// `incomeBucketsForWeek` (prd-06 Ruling 11); this router does no money
// arithmetic.
//
// Scope (prd-06 Done-when 9). The buckets are personal income only, so All
// and Personal answer the same personal result, and Strawb, where the card
// is hidden, answers 204 with no body and reads nothing.
//
// Errors are fixed text. A `BucketsDataError` carries one of its own
// constant messages, which name no id or value; anything else is a generic
// text. Only the error's class is logged.

const router = express.Router()

// GET /api/v1/buckets?scope=
router.get('/', async (req, res) => {
  const scope = parseScope(req.query.scope)
  if (scope === null) {
    res.status(400).json({ error: 'scope must be all, personal or strawb' })
    return
  }
  if (scope === 'strawb') {
    res.status(204).end()
    return
  }
  try {
    res.json(await readBuckets())
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('buckets: could not read buckets', errorClass(err))
    res.status(500).json({
      error:
        err instanceof BucketsDataError
          ? err.message
          : 'Could not read buckets',
    })
  }
})

export default router
