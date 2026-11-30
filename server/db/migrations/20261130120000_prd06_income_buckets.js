// prd-06 wave 1, issue #491 (Done-when 2 and 4, the schema half): the three
// tables the income-buckets routes stand on. Additive only: no existing table
// is created, altered or rebuilt here.
//
// bucket_targets (prd-06 Ruling 1): one row per bucket, its share of the
// week's income in integer basis points. `bucket` is UNIQUE and one of the
// five fixed names; `basis_points` is an integer from 0 to 10000 inclusive,
// checked by `typeof` as well, because a column with INTEGER affinity stores
// 12.5 as a REAL rather than refusing it. That the five rows total exactly
// 10000, and are written as one set in one transaction, is the write route's
// rule (prd-06 Ruling 1, wave 2), not this table's: a CHECK sees one row.
// No row means no saved set, and the card shows "Set your percentages".
//
// account_buckets (prd-06 Ruling 5): an account's bucket tag, beside
// `account_settings` and not a column on it, so a role stays a liquidity
// fact and an account can be tagged without a role. `account_id` is UNIQUE:
// one account has at most one bucket; many accounts may share one. The
// surrogate `id` is AUTOINCREMENT and load-bearing: the lowest id is the
// account "tagged earliest", which the "Move $X to <account>" line names, so
// an id is never reused. Which accounts may be tagged (personal, Akahu,
// not a tax pot or card) is the write route's rule.
//
// income_overrides (prd-06 Ruling 4): Hannah's per-transaction verdict,
// `income` or `not_income`, and when it was last set. `transaction_id` is
// UNIQUE: one verdict per row; changing it updates that row, clearing it
// deletes the row, so "no verdict" has one representation. Written only by
// the override route; sync never writes this table.
//
// Conventions, as in 20261025120000_prd02_budgets_bills_goals_roles_dismissals.js:
// - No `user_id`: Divvy has one user.
// - No `scope`: a tag's or verdict's scope is its account's, read by join.
// - Instants are ISO-8601 UTC strings ending in `Z`, written by the
//   application. There is no `CURRENT_TIMESTAMP` default.
// - A non-integer PRIMARY KEY in SQLite allows NULL, so every table keeps a
//   surrogate integer `id` and states NOT NULL on its natural key.
//
// Foreign keys are ON DELETE RESTRICT, both of them:
// - Removing an account or a transaction that still has a tag or a verdict
//   is refused, so no row here can dangle. Nothing deletes an account (see
//   20261024100001_accounts.js), and the only transaction delete in the app
//   is sync's replacement of the pending mirror (`replacePending`,
//   server/sync/upsert.ts). The dev seed (server/db/seeds/transactions.js)
//   also deletes every transaction, so it refuses to run over a verdict.
// - That delete never meets a verdict, because only a settled row can take
//   one (prd-06 Ruling 4: a pending row's id is deleted and reissued every
//   sync, docs/akahu-pending-semantics.md §2). The override route must refuse
//   a pending row. If one ever got a verdict, that sync and every sync after
//   it would throw until the verdict row is removed: a wedge, not a silent
//   loss. 20261025180000_prd02_habit_verdicts.js avoided the wedge by having
//   no key at all; this table cannot, because #491 requires that a delete
//   leave no dangling row.
// - Not CASCADE or SET NULL: those would put these tables among the children
//   the rebuild-cascade guard (server/db/__tests__/migration-guards.test.ts)
//   pins, because a later rebuild of `accounts` or `transactions` would then
//   delete every tag and verdict silently.
//
// Never rebuild `accounts` or `transactions` (the hazard in
// 20261023120000_money_as_cents.js). This migration does not touch either.
//
// Rolling back drops the three tables and every row in them.

const BUCKETS = ['investments', 'trading', 'spending', 'saving', 'emergency']
const VERDICTS = ['income', 'not_income']

const TABLES = ['bucket_targets', 'account_buckets', 'income_overrides']

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export async function up(knex) {
  await knex.schema.createTable('bucket_targets', (table) => {
    table.increments('id').primary()
    table.enu('bucket', BUCKETS).notNullable()
    table.integer('basis_points').notNullable()
    table.timestamp('updated_at').notNullable()

    table.unique(['bucket'], { indexName: 'bucket_targets_bucket_unique' })
    table.check(
      "typeof(??) = 'integer' AND ?? BETWEEN 0 AND 10000",
      ['basis_points', 'basis_points'],
      'bucket_targets_basis_points_0_to_10000',
    )
  })

  await knex.schema.createTable('account_buckets', (table) => {
    table.increments('id').primary()
    table
      .integer('account_id')
      .notNullable()
      .references('id')
      .inTable('accounts')
      .onDelete('RESTRICT')
    table.enu('bucket', BUCKETS).notNullable()
    table.timestamp('updated_at').notNullable()

    table.unique(['account_id'], {
      indexName: 'account_buckets_account_id_unique',
    })
  })

  await knex.schema.createTable('income_overrides', (table) => {
    table.increments('id').primary()
    table
      .integer('transaction_id')
      .notNullable()
      .references('id')
      .inTable('transactions')
      .onDelete('RESTRICT')
    table.enu('verdict', VERDICTS).notNullable()
    table.timestamp('updated_at').notNullable()

    table.unique(['transaction_id'], {
      indexName: 'income_overrides_transaction_id_unique',
    })
  })
}

/**
 * Drops `bucket_targets`, `account_buckets` and `income_overrides`, and every
 * row in them.
 *
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
export async function down(knex) {
  for (const name of [...TABLES].reverse()) {
    await knex.schema.dropTable(name)
  }
}
