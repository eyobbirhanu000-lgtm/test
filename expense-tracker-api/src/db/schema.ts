import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  decimal,
  boolean,
  jsonb,
  check,
} from 'drizzle-orm/pg-core';
import { relations, sql } from 'drizzle-orm';

// -------------------- ENUMS --------------------
export const subscriptionPlanEnum = pgEnum('subscription_plan', [
  'FREE',
  'BASIC',
  'PREMIUM',
  'PRO',
]);

export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'ACTIVE',
  'CANCELED',
  'EXPIRED',
  'INCOMPLETE',
]);

export const paymentProviderEnum = pgEnum('payment_provider', [
  'CBE',
  'TELEBIRR',
]);

export const accountTypeEnum = pgEnum('account_type', [
  'WALLET',
  'BANK',
]);


export const accountNameEnum = pgEnum('account_name', [
  'CBE',
  'TELEBIRR',
  'DASHN',
]);

export const connectionModeEnum = pgEnum('connection_mode', [
  'SMS',
  'DIRECT_API',
]);


export const transactionTypeEnum = pgEnum('transaction_type', [
  'INCOME',
  'EXPENSE',
  'TRANSFER',
  'WITHDRAWAL',
]);


export const txSourceEnum = pgEnum('tx_source', [
  'MANUAL',
  'SMS',
  'DIRECT_API',
  'RECURRING',
]);

// -------------------- TABLES --------------------

// User
export const users = pgTable('user', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  username: text('username').notNull().unique(),
  password: text('password').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;   
export type NewUser = typeof users.$inferInsert; 
// Account
export const accounts = pgTable('account', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: accountNameEnum('name').notNull(),
  type: accountTypeEnum('type').notNull(),
  balance: decimal('balance', { precision: 12, scale: 2 }).notNull().default('0'),
  // connectionMode: connectionModeEnum('connection_mode').notNull(),
  // apiAccessToken: text('api_access_token'),
  // apiRefreshToken: text('api_refresh_token'),
  accountNumberMasked: text('account_number_masked'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

// Category
export const categories = pgTable('category', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Subscription
// Assumption: kept as ONE active subscription per user, matching the original
// `one(subscriptions)` relation — so userId is now `.unique()` to actually
// enforce that at the DB level (previously nothing did).
// If you'd rather keep subscription HISTORY (past cancellations, upgrades,
// resubscribes as separate rows), drop `.unique()` below and change
// `usersRelations.subscriptions` to `many(subscriptions)` instead.
export const subscriptions = pgTable('subscription', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: 'cascade' }),
  plan: subscriptionPlanEnum('plan').notNull(),
  status: subscriptionStatusEnum('status').notNull(),
  provider: paymentProviderEnum('provider'),
  externalTxId: text('external_tx_id'),
  currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  cancelAtPeriodEnd: boolean('cancel_at_period_end').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Transaction
export const transactions = pgTable(
  'transaction',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),

    // The account money came from / went out of
    accountId: uuid('account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),

    // Destination account IF that account also exists in our app
    toAccountId: uuid('to_account_id').references(() => accounts.id, {
      onDelete: 'set null',
    }),

    // Destination reported by the bank SMS.
    // This works even when the recipient does not use our app.
    toAccountNumberMasked: text('to_account_number_masked'),

    // NULL is allowed because transfers do not need a category
    categoryId: uuid('category_id').references(() => categories.id, {
      onDelete: 'set null',
    }),

    amount: decimal('amount', {
      precision: 12,
      scale: 2,
    }).notNull(),

    type: transactionTypeEnum('type').notNull(),

    source: txSourceEnum('source').notNull(),

    referenceId: text('reference_id'),

    rawPayload: jsonb('raw_payload'),

    notes: text('notes'),

    transactedAt: timestamp('transacted_at', {
      withTimezone: true,
    }).notNull(),

    createdAt: timestamp('created_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp('updated_at', {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },

  (table) => ({
    // A TRANSFER must have some destination information.
    // It does NOT require the destination to be a registered app account.
    transferRequiresDestination: check(
      'transfer_requires_destination',
      sql`
        (${table.type} <> 'TRANSFER')
        OR (
          ${table.toAccountId} IS NOT NULL
          OR ${table.toAccountNumberMasked} IS NOT NULL
        )
      `
    ),
  })
);

// -------------------- RELATIONS --------------------

export const usersRelations = relations(users, ({ many, one }) => ({
  subscriptions: one(subscriptions),
  accounts: many(accounts),
  categories: many(categories),
  transactions: many(transactions),
}));

export const subscriptionsRelations = relations(subscriptions, ({ one }) => ({
  user: one(users, {
    fields: [subscriptions.userId],
    references: [users.id],
  }),
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
  transactions: many(transactions, { relationName: 'accountTransactions' }),
  toTransactions: many(transactions, { relationName: 'toAccountTransactions' }),
}));

export const categoriesRelations = relations(categories, ({ one, many }) => ({
  user: one(users, {
    fields: [categories.userId],
    references: [users.id],
  }),
  transactions: many(transactions),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, {
    fields: [transactions.userId],
    references: [users.id],
  }),
  account: one(accounts, {
    fields: [transactions.accountId],
    references: [accounts.id],
    relationName: 'accountTransactions',
  }),
  toAccount: one(accounts, {
    fields: [transactions.toAccountId],
    references: [accounts.id],
    relationName: 'toAccountTransactions',
  }),
  category: one(categories, {
    fields: [transactions.categoryId],
    references: [categories.id],
  }),
}));