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
import { uniqueIndex } from "drizzle-orm/pg-core";
import { relations, sql } from 'drizzle-orm';
import { varchar } from 'drizzle-orm/pg-core';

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
  "ABYSSINIA",
  "AMHARA",
  "AWASH",
  "BUNNA",
  'CBE',
  "COOP",
  'DASHN',
  "ENAT",
  "HIBRET",
  "NIB",
  "OROMIA",
  "WEGAGEN",
  "ZEMEN",
  "TELEBIRR",
  "CBEBIRR",
  "MPESA",
  "AMOLE",
  "AWASHBIRR",
  "KACHA",
  "YAYA",
  "HELLOCASH"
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

export const categoryEnum = pgEnum("Category_type",[
  "INCOME",
  "EXPENSE"
])

// -------------------- TABLES --------------------

// User

export const users = pgTable("user", {
  id: uuid("id").primaryKey().defaultRandom(),

  email: text("email").notNull().unique(),

  username: text("username").notNull().unique(),

  // Null for Google-only accounts
  password: text("password"),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  }).defaultNow().notNull(),

  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  }).defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;


export const oauthAccounts = pgTable(
  "oauth_account",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, {
        onDelete: "cascade",
      }),

    provider: varchar("provider", { length: 30 })
      .notNull(),

    providerAccountId: varchar("provider_account_id", {
      length: 255,
    }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("oauth_provider_account_unique").on(
      table.provider,
      table.providerAccountId
    ),
    uniqueIndex("oauth_user_provider_unique").on(
      table.userId,
      table.provider
    ),
  ]
);
// Account
export const accounts = pgTable('account', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  accountType: accountTypeEnum('account_type').notNull(),
  accountProvider: accountNameEnum('account_provider').notNull(),
  accountName: text('account_name').notNull(),
  accountNumber: text('account_number').notNull().unique(),
  balance: decimal('balance', { precision: 12, scale: 2 }).notNull().default('0'),
  // connectionMode: connectionModeEnum('connection_mode').notNull(),
  // apiAccessToken: text('api_access_token'),
  // apiRefreshToken: text('api_refresh_token'),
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
  description: text('description'),
  isDefault: boolean("is_default").notNull().default(false),
  type:categoryEnum("categories_type").notNull(),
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
  "transaction",
  {
    id: uuid("id").primaryKey().defaultRandom(),

    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),

    // Account the money came from or went out of
    accountId: uuid("account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),

    // Destination account if registered in this app
    toAccountId: uuid("to_account_id").references(() => accounts.id, {
      onDelete: "set null",
    }),

    // Optional category; transfers may not require one
    categoryId: uuid("category_id").references(() => categories.id, {
      onDelete: "set null",
    }),

    amount: decimal("amount", {
      precision: 12,
      scale: 2,
    }).notNull(),

    type: transactionTypeEnum("type").notNull(),

    // MANUAL, SMS, or BANK_API
    source: txSourceEnum("source").notNull(),

    // Bank/wallet transaction reference, when available
    referenceId: text("reference_id"),

    // MongoDB document ObjectId stored as a string
    externalDataId: text("external_data_id"),

    // Optional user-editable description or note
    notes: text("notes"),

    // Date and time of the actual transaction
    transactedAt: timestamp("transacted_at", {
      withTimezone: true,
    }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => ({
    // Transfers must have a destination account
    transferRequiresDestination: check(
      "transfer_requires_destination",
      sql`
        (${table.type} <> 'TRANSFER')
        OR ${table.toAccountId} IS NOT NULL
      `
    ),

    smsReferenceUnique: uniqueIndex(
    "transaction_user_source_reference_unique"
  ).on(table.userId, table.source, table.referenceId),

    
  }),

  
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