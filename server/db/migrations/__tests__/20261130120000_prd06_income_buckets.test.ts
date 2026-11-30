// Issue #491 (prd-06 Done-when 2 and 4, the schema half): `bucket_targets`,
// `account_buckets` and `income_overrides`. Pins that the migration adds
// exactly those three tables and touches no other, that each table refuses
// the rows prd-06 Rulings 1, 4 and 5 rule out, and that removing an account
// or a transaction can never leave a tag or a verdict dangling.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import knex, { Knex } from 'knex'
import config from '../../knexfile.js'
import { migrateToJustBefore } from '../../__tests__/migrateToJustBefore.ts'
import { columns, count, notNullColumns } from '../../__tests__/schemaInfo.ts'

const MIGRATION = '20261130120000_prd06_income_buckets.js'
const NEW_TABLES = ['account_buckets', 'bucket_targets', 'income_overrides']
const BUCKETS = ['investments', 'trading', 'spending', 'saving', 'emergency']
const AT = '2026-11-30T01:00:00.000Z'

const COLUMNS: Record<string, string[]> = {
  bucket_targets: ['id', 'bucket', 'basis_points', 'updated_at'],
  account_buckets: ['id', 'account_id', 'bucket', 'updated_at'],
  income_overrides: ['id', 'transaction_id', 'verdict', 'updated_at'],
}

type Row = Record<string, unknown>
type SchemaObject = {
  type: string
  name: string
  tbl_name: string
  rootpage: number
  sql: string | null
}

let db: Knex
let accountId: number
let otherAccountId: number
let settledId: number
let otherSettledId: number
let schemaBefore: SchemaObject[]

// Every table, index and trigger SQLite holds, with its CREATE text and root
// page. A changed column or constraint changes `sql`; a rebuild changes
// `rootpage`.
async function schema(): Promise<SchemaObject[]> {
  return db('sqlite_master')
    .select('type', 'name', 'tbl_name', 'rootpage', 'sql')
    .orderBy(['type', 'name'])
}

async function tableNames(): Promise<string[]> {
  return db('sqlite_master').where({ type: 'table' }).orderBy('name').pluck('name')
}

// Rows of `child` whose `column` names no row of `parent`.
async function dangling(child: string, column: string, parent: string): Promise<Row[]> {
  return db(child)
    .leftJoin(parent, `${child}.${column}`, `${parent}.id`)
    .whereNull(`${parent}.id`)
    .select(`${child}.*`)
}

const target = (fields: Row = {}): Row => ({
  bucket: 'saving',
  basis_points: 2000,
  updated_at: AT,
  ...fields,
})
const tag = (fields: Row = {}): Row => ({
  account_id: accountId,
  bucket: 'saving',
  updated_at: AT,
  ...fields,
})
const override = (fields: Row = {}): Row => ({
  transaction_id: settledId,
  verdict: 'not_income',
  updated_at: AT,
  ...fields,
})

async function insertId(table: string, row: Row): Promise<number> {
  const [id] = await db(table).insert(row)
  return id
}

beforeEach(async () => {
  db = knex(config.test)
  await migrateToJustBefore(db, MIGRATION)

  accountId = await insertId('accounts', {
    akahu_id: 'acc_fixture_491_everyday',
    name: 'Everyday',
    created_at: AT,
    updated_at: AT,
  })
  otherAccountId = await insertId('accounts', {
    akahu_id: 'acc_fixture_491_savings',
    name: 'Savings',
    created_at: AT,
    updated_at: AT,
  })
  settledId = await insertId('transactions', {
    akahu_id: 'trans_fixture_491_pay',
    account_id: 'acc_fixture_491_everyday',
    amount_cents: 100000,
    status: 'settled',
    source: 'akahu',
  })
  otherSettledId = await insertId('transactions', {
    akahu_id: 'trans_fixture_491_refund',
    account_id: 'acc_fixture_491_everyday',
    amount_cents: 1250,
    status: 'settled',
    source: 'akahu',
  })

  schemaBefore = await schema()
})

afterEach(async () => {
  await db.destroy()
})

describe(MIGRATION, () => {
  describe('#491 Done-when 1: creates exactly the three tables, changes no other, and down removes exactly them', () => {
    it('up adds exactly the three table names and leaves every existing table, index and trigger as it was', async () => {
      const namesBefore = await tableNames()

      await db.migrate.up()

      const namesAfter = await tableNames()
      expect(namesAfter.filter((n) => !namesBefore.includes(n)).sort()).toStrictEqual(NEW_TABLES)
      expect(namesBefore.filter((n) => !namesAfter.includes(n))).toStrictEqual([])

      const untouched = (await schema()).filter((o) => !NEW_TABLES.includes(o.tbl_name))
      expect(untouched).toStrictEqual(schemaBefore)
    })

    it.each(Object.entries(COLUMNS))(
      '%s has exactly its columns, every one bar id NOT NULL with no default',
      async (table, expected) => {
        await db.migrate.up()

        expect(await columns(db, table)).toStrictEqual(expected)
        expect(await notNullColumns(db, table)).toStrictEqual(
          expected.filter((c) => c !== 'id').map((name) => ({ name, dflt_value: null })),
        )
      },
    )

    it('down removes exactly the three tables, leaving the schema as before up', async () => {
      const namesBefore = await tableNames()
      await db.migrate.up()
      await db('bucket_targets').insert(target())
      await db('account_buckets').insert(tag())
      await db('income_overrides').insert(override())

      await db.migrate.down()

      expect(await tableNames()).toStrictEqual(namesBefore)
      expect(await schema()).toStrictEqual(schemaBefore)
      expect(await count(db, 'accounts')).toBe(2)
      expect(await count(db, 'transactions')).toBe(2)
    })
  })

  describe('#491 Done-when 2: each table refuses the rows prd-06 rules out', () => {
    beforeEach(async () => {
      await db.migrate.up()
    })

    it('bucket_targets accepts each of the five buckets, and 0 and 10000 basis points', async () => {
      const points = [0, 10000, 2500, 2500, 5000]
      for (const [i, bucket] of BUCKETS.entries()) {
        await db('bucket_targets').insert(target({ bucket, basis_points: points[i] }))
      }

      const rows: Row[] = await db('bucket_targets').orderBy('id')
      for (const row of rows) {
        expect(Object.keys(row).sort()).toStrictEqual([...COLUMNS.bucket_targets].sort())
      }
      expect(rows.map((r) => [r.bucket, r.basis_points])).toStrictEqual(
        BUCKETS.map((bucket, i) => [bucket, points[i]]),
      )
    })

    it.each(['tax', 'Saving', 'savings', ''])('bucket_targets refuses bucket %j', async (bucket) => {
      await expect(db('bucket_targets').insert(target({ bucket }))).rejects.toThrow(
        /CHECK constraint failed: bucket/,
      )
      expect(await count(db, 'bucket_targets')).toBe(0)
    })

    it.each([[-1], [10001], [12.5]])('bucket_targets refuses basis_points %j', async (basis_points) => {
      await expect(db('bucket_targets').insert(target({ basis_points }))).rejects.toThrow(
        /CHECK constraint failed: bucket_targets_basis_points_0_to_10000/,
      )
      expect(await count(db, 'bucket_targets')).toBe(0)
    })

    it('bucket_targets holds one row per bucket', async () => {
      await db('bucket_targets').insert(target({ basis_points: 2000 }))
      await expect(db('bucket_targets').insert(target({ basis_points: 3000 }))).rejects.toThrow(
        /UNIQUE constraint failed: bucket_targets.bucket/,
      )
      expect(await db('bucket_targets').pluck('basis_points')).toStrictEqual([2000])
    })

    it('account_buckets accepts each of the five buckets, one per account, and many accounts per bucket', async () => {
      await db('account_buckets').insert(tag({ bucket: 'emergency' }))
      await db('account_buckets').insert(tag({ account_id: otherAccountId, bucket: 'emergency' }))
      const rows: Row[] = await db('account_buckets').orderBy('id')
      for (const row of rows) {
        expect(Object.keys(row).sort()).toStrictEqual([...COLUMNS.account_buckets].sort())
      }
      expect(rows.map((r) => [r.account_id, r.bucket])).toStrictEqual([
        [accountId, 'emergency'],
        [otherAccountId, 'emergency'],
      ])

      for (const bucket of BUCKETS) {
        await db('account_buckets').where({ account_id: accountId }).update({ bucket })
        expect(await db('account_buckets').where({ account_id: accountId }).pluck('bucket')).toStrictEqual([bucket])
      }
    })

    it.each(['tax', 'Spending', 'tax_pot', ''])('account_buckets refuses bucket %j', async (bucket) => {
      await expect(db('account_buckets').insert(tag({ bucket }))).rejects.toThrow(
        /CHECK constraint failed: bucket/,
      )
      expect(await count(db, 'account_buckets')).toBe(0)
    })

    it('account_buckets holds at most one bucket per account', async () => {
      await db('account_buckets').insert(tag({ bucket: 'saving' }))
      await expect(db('account_buckets').insert(tag({ bucket: 'spending' }))).rejects.toThrow(
        /UNIQUE constraint failed: account_buckets.account_id/,
      )
      expect(await db('account_buckets').pluck('bucket')).toStrictEqual(['saving'])
    })

    it('account_buckets never reuses an id, so the lowest id stays the earliest tag (prd-06 Ruling 5)', async () => {
      const first = await insertId('account_buckets', tag())
      await db('account_buckets').where({ id: first }).delete()
      const second = await insertId('account_buckets', tag())
      expect(second).toBeGreaterThan(first)
    })

    it('income_overrides accepts income and not_income', async () => {
      await db('income_overrides').insert(override({ verdict: 'income' }))
      await db('income_overrides').insert(override({ transaction_id: otherSettledId, verdict: 'not_income' }))

      const rows: Row[] = await db('income_overrides').orderBy('id')
      for (const row of rows) {
        expect(Object.keys(row).sort()).toStrictEqual([...COLUMNS.income_overrides].sort())
      }
      expect(rows.map((r) => [r.transaction_id, r.verdict])).toStrictEqual([
        [settledId, 'income'],
        [otherSettledId, 'not_income'],
      ])
    })

    it.each(['refund', 'Income', 'not income', ''])('income_overrides refuses verdict %j', async (verdict) => {
      await expect(db('income_overrides').insert(override({ verdict }))).rejects.toThrow(
        /CHECK constraint failed: verdict/,
      )
      expect(await count(db, 'income_overrides')).toBe(0)
    })

    it('income_overrides holds at most one verdict per transaction', async () => {
      await db('income_overrides').insert(override({ verdict: 'income' }))
      await expect(db('income_overrides').insert(override({ verdict: 'not_income' }))).rejects.toThrow(
        /UNIQUE constraint failed: income_overrides.transaction_id/,
      )
      expect(await db('income_overrides').pluck('verdict')).toStrictEqual(['income'])
    })
  })

  describe('#491 Done-when 3: removing an account or a transaction leaves no dangling row', () => {
    beforeEach(async () => {
      await db.migrate.up()
    })

    it('runs on a connection that enforces foreign keys, as the app does (knexfile.js)', async () => {
      expect(await db.raw('PRAGMA foreign_keys')).toStrictEqual([{ foreign_keys: 1 }])
    })

    it('states ON DELETE RESTRICT on accounts.id and transactions.id, and nothing else', async () => {
      const keys = async (table: string) =>
        (
          (await db.raw('PRAGMA foreign_key_list(??)', [table])) as {
            table: string
            from: string
            to: string
            on_delete: string
          }[]
        ).map(({ table: parent, from, to, on_delete }) => ({ parent, from, to, on_delete }))

      expect(await keys('bucket_targets')).toStrictEqual([])
      expect(await keys('account_buckets')).toStrictEqual([
        { parent: 'accounts', from: 'account_id', to: 'id', on_delete: 'RESTRICT' },
      ])
      expect(await keys('income_overrides')).toStrictEqual([
        { parent: 'transactions', from: 'transaction_id', to: 'id', on_delete: 'RESTRICT' },
      ])
    })

    it('refuses a tag for an account, or a verdict for a transaction, that does not exist', async () => {
      await expect(db('account_buckets').insert(tag({ account_id: accountId + 100 }))).rejects.toThrow(
        /FOREIGN KEY constraint failed/,
      )
      await expect(
        db('income_overrides').insert(override({ transaction_id: settledId + 100 })),
      ).rejects.toThrow(/FOREIGN KEY constraint failed/)
      expect(await count(db, 'account_buckets')).toBe(0)
      expect(await count(db, 'income_overrides')).toBe(0)
    })

    it('refuses to delete a tagged account, so its tag never dangles; an untagged account deletes', async () => {
      await db('account_buckets').insert(tag())

      await expect(db('accounts').where({ id: accountId }).delete()).rejects.toThrow(
        /FOREIGN KEY constraint failed/,
      )
      expect(await db('accounts').where({ id: accountId }).pluck('id')).toStrictEqual([accountId])
      expect(await db('account_buckets').pluck('account_id')).toStrictEqual([accountId])

      await db('accounts').where({ id: otherAccountId }).delete()
      expect(await dangling('account_buckets', 'account_id', 'accounts')).toStrictEqual([])
      expect(await db.raw('PRAGMA foreign_key_check')).toStrictEqual([])
    })

    it('refuses to delete a transaction with a verdict, so its verdict never dangles; one without deletes', async () => {
      await db('income_overrides').insert(override())

      await expect(db('transactions').where({ id: settledId }).delete()).rejects.toThrow(
        /FOREIGN KEY constraint failed/,
      )
      expect(await db('transactions').where({ id: settledId }).pluck('id')).toStrictEqual([settledId])
      expect(await db('income_overrides').pluck('transaction_id')).toStrictEqual([settledId])

      await db('transactions').where({ id: otherSettledId }).delete()
      expect(await dangling('income_overrides', 'transaction_id', 'transactions')).toStrictEqual([])
      expect(await db.raw('PRAGMA foreign_key_check')).toStrictEqual([])
    })

    it("lets sync replace the pending mirror while settled rows carry verdicts (prd-06 Ruling 4)", async () => {
      await db('income_overrides').insert(override())
      await insertId('transactions', {
        account_id: 'acc_fixture_491_everyday',
        amount_cents: 4000,
        status: 'pending',
        source: 'akahu',
      })

      // The delete `replacePending` in server/sync/upsert.ts runs.
      await db('transactions').where({ status: 'pending', source: 'akahu' }).del()

      expect(await count(db, 'transactions')).toBe(2)
      expect(await db('income_overrides').pluck('transaction_id')).toStrictEqual([settledId])
    })

    it('makes that same sync delete throw, not drop the verdict, if a pending row ever had one', async () => {
      const pendingId = await insertId('transactions', {
        account_id: 'acc_fixture_491_everyday',
        amount_cents: 4000,
        status: 'pending',
        source: 'akahu',
      })
      await db('income_overrides').insert(override({ transaction_id: pendingId }))

      await expect(
        db('transactions').where({ status: 'pending', source: 'akahu' }).del(),
      ).rejects.toThrow(/FOREIGN KEY constraint failed/)
      expect(await db('income_overrides').pluck('transaction_id')).toStrictEqual([pendingId])
    })
  })
})
