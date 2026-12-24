
import type { Request, Response } from "express";
import {
  and,
  desc,
  eq,
  gte,
  like,
  sql,
} from "drizzle-orm";

import { db } from "../db";
import {
  transactions,
  accounts,
  categories,
} from "../db/schema";
import { alias } from "drizzle-orm/pg-core";


import { createHash } from "node:crypto";

import { ExternalTransaction } from "../db/model";
import { parseBankSMS, ParsedBankSMS} from "../services/sms.service";
import mongoose from "mongoose";

// --------------------------------------------------
// TYPES
// --------------------------------------------------

type TransactionType = "INCOME" | "EXPENSE" | "TRANSFER";

type TransactionSource = "MANUAL" | "SMS";

type TransactionInput = {
  userId: string;
  accountId?: string | null;
  toAccountId?: string | null;
  categoryId?: string | null;
  amount: string;
  type: TransactionType;
  serviceCharge:number;
  vat:number;
  disasterRecovery:number;
  source:string;
};

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

class TransactionError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message);
    this.name = "TransactionError";
  }
}

function sendTransactionError(
  res: Response,
  error: unknown
) {
  if (error instanceof TransactionError) {
    const errors: Record<
      string,
      { status: number; message: string }
    > = {
      SOURCE_ACCOUNT_REQUIRED: {
        status: 400,
        message: "Please select a source account",
      },
      SOURCE_ACCOUNT_NOT_FOUND: {
        status: 404,
        message: "Source account not found",
      },
      DESTINATION_ACCOUNT_REQUIRED: {
        status: 400,
        message: "Destination account is required for transfers",
      },
      DESTINATION_ACCOUNT_NOT_FOUND: {
        status: 404,
        message: "Destination account not found",
      },
      SAME_TRANSFER_ACCOUNT: {
        status: 400,
        message: "Source and destination accounts must differ",
      },
      INSUFFICIENT_BALANCE: {
        status: 400,
        message: "Insufficient balance for this transfer",
      },
      CATEGORY_NOT_FOUND: {
        status: 404,
        message: "Category not found",
      },
    };

    const knownError = errors[error.code];

    if (knownError) {
      return res.status(knownError.status).json({
        message: knownError.message,
      });
    }
  }

  console.error("Transaction controller error:", error);

  return res.status(500).json({
    message: "Failed to process transaction",
  });
}

function validateAmount(amount: unknown): string | null {
  if (
    amount === undefined ||
    amount === null ||
    typeof amount === "boolean" ||
    typeof amount === "object" ||
    String(amount).trim() === ""
  ) {
    return null;
  }

  const value = String(amount).trim();

  // Allow up to 10 integer digits and 2 decimal places.
  // The database column is decimal(12, 2).
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) {
    return null;
  }

  if (!Number.isFinite(Number(value)) || Number(value) <= 0) {
    return null;
  }

  return value;
}

function validateDate(value: unknown): Date | null {
  if (
    typeof value !== "string" &&
    !(value instanceof Date)
  ) {
    return null;
  }

  if (typeof value === "string" && !value.trim()) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date;
}

function validateType(
  value: unknown,
  allowTransfer: boolean
): value is TransactionType {
  if (allowTransfer) {
    return (
      value === "INCOME" ||
      value === "EXPENSE" ||
      value === "TRANSFER"
    );
  }

  return value === "INCOME" || value === "EXPENSE";
}

// Verify that an account belongs to the authenticated user.
async function verifyAccount(
  tx: any,
  userId: string,
  accountId: string
) {
  const [account] = await tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.userId, userId)
      )
    )
    .limit(1);

  return account;
}

// Verify that a category belongs to this user.
// If you support shared default categories, adjust this query
// to allow your actual default-category ownership rules.
async function verifyCategory(
  tx: any,
  userId: string,
  categoryId: string
) {
  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        eq(categories.id, categoryId),
        sql`(${categories.userId} = ${userId} OR ${categories.userId} IS NULL)`
      )
    )
    .limit(1);
    

  if (!category) {
    throw new TransactionError(
      "CATEGORY_NOT_FOUND",
      "Category not found"
    );
  }
}

// --------------------------------------------------
// BALANCE UPDATES
// --------------------------------------------------


async function updateAccountBalances(
  tx: any,
  input: TransactionInput
) {
  const {
    userId,
    accountId,
    toAccountId,
    amount,
    type,
    serviceCharge,
    vat,
    disasterRecovery,
  } = input;

  // Normalize monetary values.
  const transactionAmount = Number(amount);
  const serviceChargeAmount = Number(serviceCharge ?? 0);
  const vatAmount = Number(vat ?? 0);
  const disasterRecoveryAmount = Number(disasterRecovery ?? 0);

  // Validate monetary values.
  if (
    !Number.isFinite(transactionAmount) ||
    transactionAmount <= 0 ||
    !Number.isFinite(serviceChargeAmount) ||
    serviceChargeAmount < 0 ||
    !Number.isFinite(vatAmount) ||
    vatAmount < 0 ||
    !Number.isFinite(disasterRecoveryAmount) ||
    disasterRecoveryAmount < 0
  ) {
    throw new TransactionError(
      "INVALID_AMOUNT",
      "Invalid transaction amount or fees"
    );
  }

  // Calculate total amount deducted from source account.
  const totalAmount =
    transactionAmount +
    serviceChargeAmount +
    vatAmount +
    disasterRecoveryAmount;

  // Transfers always require both accounts.
  if (type === "TRANSFER") {
    if (!accountId) {
      throw new TransactionError(
        "SOURCE_ACCOUNT_REQUIRED",
        "Source account is required"
      );
    }

    if (!toAccountId) {
      throw new TransactionError(
        "DESTINATION_ACCOUNT_REQUIRED",
        "Destination account is required"
      );
    }

    if (accountId === toAccountId) {
      throw new TransactionError(
        "SAME_TRANSFER_ACCOUNT",
        "Source and destination must differ"
      );
    }
  }

  // Income/expense transactions without an account
  // can still be recorded.
  if (!accountId) {
    return;
  }

  const sourceAccount = await verifyAccount(
    tx,
    userId,
    accountId
  );

  if (!sourceAccount) {
    throw new TransactionError(
      "SOURCE_ACCOUNT_NOT_FOUND",
      "Source account not found"
    );
  }

  // INCOME: increase source account balance.
  if (type === "INCOME") {
    console.log("hiiiii")
    await tx
      .update(accounts)
      .set({
        balance: sql`${accounts.balance} + ${transactionAmount}`,
      })
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.userId, userId)
        )
      );

    return;
  }

  // EXPENSE: decrease source account balance.
  if (type === "EXPENSE") {
    await tx
      .update(accounts)
      .set({
        balance: sql`${accounts.balance} - ${totalAmount}`,
      })
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.userId, userId)
        )
      );

    return;
  }

  // TRANSFER: verify destination account ownership.
  const destinationAccount = await verifyAccount(
    tx,
    userId,
    toAccountId!
  );

  if (!destinationAccount) {
    throw new TransactionError(
      "DESTINATION_ACCOUNT_NOT_FOUND",
      "Destination account not found"
    );
  }

  // Debit source account, including applicable fees.
  // Check against the actual total deduction.
  const [debitedAccount] = await tx
    .update(accounts)
    .set({
      balance: sql`${accounts.balance} - ${totalAmount}`,
    })
    .where(
      and(
        eq(accounts.id, accountId),
        eq(accounts.userId, userId),
        gte(accounts.balance, `${totalAmount}`)
      )
    )
    .returning({ id: accounts.id });

  if (!debitedAccount) {
    throw new TransactionError(
      "INSUFFICIENT_BALANCE",
      "Insufficient balance"
    );
  }

  // Credit destination account with the actual
  // transferred amount, excluding source bank fees.
  await tx
    .update(accounts)
    .set({
      balance: sql`${accounts.balance} + ${transactionAmount}`,
    })
    .where(
      and(
        eq(accounts.id, toAccountId!),
        eq(accounts.userId, userId)
      )
    );
}



type SmsCoreType = "INCOME" | "EXPENSE" | "TRANSFER";



function getDigits(value: unknown): string {
  return typeof value === "string"
    ? value.replace(/\D/g, "")
    : "";
}

function isValidCoreType(value: unknown): value is SmsCoreType {
  return (
    value === "INCOME" ||
    value === "EXPENSE" ||
    value === "TRANSFER"
  );
}

async function findSmsSourceAccount(
  userId: string,
  provider: string,
  parsedAccountNumber: unknown
) {
  const accountProvider = providerToAccountProvider[provider];
  const parsedNumber =
    typeof parsedAccountNumber === "string"
      ? parsedAccountNumber.trim()
      : "";

  if (!accountProvider || !parsedNumber) {
    return null;
  }

  const userAccounts = await db
    .select({
      id: accounts.id,
      accountNumber: accounts.accountNumber,
    })
    .from(accounts)
    .where(
      and(
        eq(accounts.userId, userId),
        eq(
          accounts.accountProvider,
          accountProvider as (typeof accounts.accountProvider.enumValues)[number]
        )
      )
    );

  // Prefer an exact match.
  const exactMatches = userAccounts.filter(
    (account) =>
      getDigits(account.accountNumber) === getDigits(parsedNumber)
  );

  if (exactMatches.length === 1) {
    return exactMatches[0].id;
  }

  if (exactMatches.length > 1) {
    return null;
  }

  // Masked account numbers should only match when the suffix is unique.
  if (/[x*•]/i.test(parsedNumber)) {
    const suffix = getDigits(parsedNumber).slice(-4);

    if (suffix.length !== 4) {
      return null;
    }

    const suffixMatches = userAccounts.filter((account) =>
      getDigits(account.accountNumber).endsWith(suffix)
    );

    return suffixMatches.length === 1
      ? suffixMatches[0].id
      : null;
  }

  return null;
}

async function findLinkedDestinationAccount(
  userId: string,
  parsedDestination: unknown
) {
  if (typeof parsedDestination !== "string") {
    return null;
  }

  const destinationNumber = getDigits(parsedDestination);

  // Do not match short or masked destination numbers to a real account.
  if (destinationNumber.length < 6 || /[x*•]/i.test(parsedDestination)) {
    return null;
  }

  const userAccounts = await db
    .select({
      id: accounts.id,
      accountNumber: accounts.accountNumber,
    })
    .from(accounts)
    .where(eq(accounts.userId, userId));

  const matches = userAccounts.filter(
    (account) =>
      getDigits(account.accountNumber) === destinationNumber
  );

  return matches.length === 1 ? matches[0].id : null;
}

// src/controller/transaction.controller.ts

// Keep your other existing imports here.

// 1. Add this near the top, after your imports.
const providerToAccountProvider: Record<
  string,
  (typeof accounts.$inferInsert)["accountProvider"]
> = {
  CBE: "CBE",
  DASHEN: "DASHN",
  TELEBIRR: "TELEBIRR",
  ABYSSINIA: "ABYSSINIA",
  ZEMEN: "ZEMEN",
};

// 2. Keep your other helper functions here.
// For example: validateAmount(), validateDate(),
// findSmsSourceAccount(), and updateAccountBalances().

// 3. Your controllers follow.


// --------------------------------------------------
// 1. CREATE MANUAL TRANSACTION
// --------------------------------------------------

export const createManualTransaction = async (
  req: Request,
  res: Response
) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    const {
      accountId,
      toAccountId,
      categoryId,
      amount,
      type,
      notes,
      transactedAt,
    } = req.body;

    const validAmount = validateAmount(amount);

    if (!validAmount) {
      return res.status(400).json({
        message: "Amount must be a positive number with at most 2 decimal places",
      });
    }

    if (!validateType(type, true)) {
      return res.status(400).json({
        message: "Invalid transaction type",
      });
    }

    if (type === "TRANSFER") {
      if (!accountId) {
        return res.status(400).json({
          message: "Source account is required for transfers",
        });
      }

      if (!toAccountId) {
        return res.status(400).json({
          message: "Destination account is required for transfers",
        });
      }

      if (accountId === toAccountId) {
        return res.status(400).json({
          message: "Source and destination accounts must differ",
        });
      }
    }

    const parsedDate =
      transactedAt === undefined ||
      transactedAt === null ||
      transactedAt === ""
        ? new Date()
        : validateDate(transactedAt);

    if (!parsedDate) {
      return res.status(400).json({
        message: "Invalid transaction date",
      });
    }

    if (
      notes !== undefined &&
      notes !== null &&
      typeof notes !== "string"
    ) {
      return res.status(400).json({
        message: "Notes must be a string",
      });
    }

    if (
      accountId !== undefined &&
      accountId !== null &&
      typeof accountId !== "string"
    ) {
      return res.status(400).json({
        message: "Invalid source account",
      });
    }

    if (
      toAccountId !== undefined &&
      toAccountId !== null &&
      typeof toAccountId !== "string"
    ) {
      return res.status(400).json({
        message: "Invalid destination account",
      });
    }

    if (
      categoryId !== undefined &&
      categoryId !== null &&
      typeof categoryId !== "string"
    ) {
      return res.status(400).json({
        message: "Invalid category",
      });
    }

    const transaction = await db.transaction(async (tx) => {
      if (categoryId) {
        await verifyCategory(tx, userId, categoryId);
      }

      // Update balances and insert the transaction atomically.
      await updateAccountBalances(tx, {
        userId,
        accountId: accountId || null,
        toAccountId:
          type === "TRANSFER" ? toAccountId : null,
        categoryId: type === "TRANSFER"
          ? null
          : categoryId || null,
        amount: validAmount,
        type,
        serviceCharge:0,
        vat:0,
        disasterRecovery:0,
        source:"MANUAL"
      });

      const [createdTransaction] = await tx
        .insert(transactions)
        .values({
          userId,
          accountId: accountId || null,
          toAccountId:
            type === "TRANSFER" ? toAccountId : null,
          categoryId:
            type === "TRANSFER" ? null : categoryId || null,
          amount: validAmount,
          type,
          source: "MANUAL",
          referenceId: null,
          externalDataId: null,
          notes: notes?.trim() || null,
          transactedAt: parsedDate,
        })
        .returning();


      return createdTransaction;
    });

    return res.status(201).json({
      message: "Transaction created successfully",
      transaction,
    });
  } catch (error) {
    return sendTransactionError(res, error);
  }
};

// --------------------------------------------------
// 2. CREATE SMS TRANSACTION
// --------------------------------------------------




export const getTransactions = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    // Optional transaction limit
    const requestedLimit = Number(req.query.limit);

    if (
      req.query.limit !== undefined &&
      (!Number.isInteger(requestedLimit) || requestedLimit <= 0)
    ) {
      return res.status(400).json({
        message: "Limit must be a positive integer",
      });
    }

    const query = db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        type: transactions.type,
        category: categories.name,
        accountName: accounts.accountName,
        accountProvider: accounts.accountProvider,
        notes: transactions.notes,
        transactedAt: transactions.transactedAt,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .leftJoin(
        categories,
        eq(transactions.categoryId, categories.id)
      )
      .leftJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .where(eq(transactions.userId, userId))
      .orderBy(desc(transactions.transactedAt))
      .$dynamic();

    const userTransactions =
      req.query.limit !== undefined
        ? await query.limit(requestedLimit)
        : await query;

    return res.status(200).json({
      message: "Transactions fetched successfully",
      transactions: userTransactions,
    });

  } catch (error) {
    console.error("Error on getTransactions controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};











type ParsedSms = ParsedBankSMS & {
  timestamp: Date;
  rawMessage: string;
};
const getAccountId = async (
  provider: typeof accounts.$inferSelect.accountProvider,
  userId: string,
  accountNum?: string | null
): Promise<string | null> => {
  try {
    // 1. If the SMS contains an account number, match it normally.
    if (accountNum) {
      const [account] = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.accountProvider, provider),
            like(accounts.accountNumber, `%${accountNum}`)
          )
        )
        .limit(1);

      return account?.id ?? null;
    }

    // 2. Telebirr: users can register only one account.
    if (provider === "TELEBIRR") {
      const matchingAccounts = await db
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.accountProvider, provider)
          )
        )
        .limit(2);

      if (matchingAccounts.length === 1) {
        return matchingAccounts[0].id;
      }

      console.log(
        `Telebirr account resolution failed. Matching accounts: ${matchingAccounts.length}`
      );

      return null;
    }

    // 3. Other banks can have multiple accounts.
    // Without an account number, we cannot safely identify the account.
    console.log(
      `Cannot resolve ${provider} account: SMS does not contain an account number.`
    );

    return null;
  } catch (error) {
    console.error("Failed to resolve SMS account:", error);
    throw error;
  }
};





type IncomingSms = {
  sender: string;
  rawMessage: string;
  timestamp: string | Date;
};

type SmsPair = {
  expense: ParsedSms;
  income: ParsedSms;
};

type ProcessResult = {
  status: "created" | "duplicate" | "unprocessed" | "failed";
  type?: "INCOME" | "EXPENSE" | "TRANSFER";
  transactionId?: string;
  message: string;
};

// --------------------------------------------------
// HELPER 1: Normalize bank provider names
// --------------------------------------------------

function normalizeProvider(
  provider: string
): typeof accounts.$inferSelect.accountProvider {
  const normalized = provider.trim().toUpperCase();

  if (normalized === "DASHEN") {
    return "DASHN";
  }

  return normalized as typeof accounts.$inferSelect.accountProvider;
}

// --------------------------------------------------
// HELPER 2: Convert amounts to minor units for matching
// --------------------------------------------------

function toMinorUnits(amount: unknown): number | null {
  const value = Number(amount);

  if (!Number.isFinite(value) || value < 0) {
    return null;
  }

  return Math.round(value * 100);
}

// --------------------------------------------------
// HELPER 3: Check whether two SMS messages are a transfer
// --------------------------------------------------

function findTransferPair(messages: ParsedSms[]): SmsPair | null {
  if (messages.length !== 2) {
    return null;
  }

  const expense = messages.find((m) => m.type === "EXPENSE");
  const income = messages.find((m) => m.type === "INCOME");

  if (!expense || !income) {
    return null;
  }

  const expenseAmount = toMinorUnits(expense.transactionAmount);
  const incomeAmount = toMinorUnits(income.transactionAmount);

  if (
    expenseAmount === null ||
    incomeAmount === null ||
    expenseAmount !== incomeAmount
  ) {
    return null;
  }

  const timeDifference = Math.abs(
    expense.timestamp.getTime() - income.timestamp.getTime()
  );

  const withinTwoMinutes = timeDifference <= 2 * 60 * 1000;

  if (!withinTwoMinutes) {
    return null;
  }

  return { expense, income };
}

// --------------------------------------------------
// HELPER 4: Generate a stable reference ID
// --------------------------------------------------

function createSmsReference(messages: ParsedSms[]): string {
  const referenceParts = messages
    .map((message) =>
      [
        message.provider,
        message.transactionNumber ?? "",
        message.accountNumber ?? "",
        message.timestamp.toISOString(),
      ].join("|")
    )
    .sort();

  const hash = createHash("sha256")
    .update(referenceParts.join("||"))
    .digest("hex");

  return `SMS-${hash}`;
}

// --------------------------------------------------
// HELPER 5: Get an account ID from the parsed SMS
// --------------------------------------------------

async function resolveSmsAccount(
  message: ParsedSms,
  userId: string
): Promise<string | null> {
  const provider = normalizeProvider(message.provider);

  return getAccountId(
    provider,
    userId,
    message.accountNumber
  );
}

// --------------------------------------------------
// HELPER 6: Save one transaction
// --------------------------------------------------

async function saveSmsTransaction({
  userId,
  messages,
  type,
  accountId,
  toAccountId,
  amount,
  balanceMessage,
  transactedAt,
}: {
  userId: string;
  messages: ParsedSms[];
  type: "INCOME" | "EXPENSE" | "TRANSFER";
  accountId: string;
  toAccountId: string | null;
  amount: string;
  balanceMessage: ParsedSms;
  transactedAt: Date;
}) {
  const referenceId = createSmsReference(messages);

  // Check for an existing transaction before saving to MongoDB.
  const existing = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        eq(transactions.source, "SMS"),
        eq(transactions.referenceId, referenceId)
      )
    )
    .limit(1);

  if (existing.length > 0) {
    return {
      duplicate: true,
      transactionId: existing[0].id,
    };
  }

  // Save the original SMS messages and parsed information in MongoDB.
  const externalDoc = new ExternalTransaction({
    userId,

    sender: messages.map((m) => m.provider).join(", "),

    rawMessage: messages
      .map((m) => m.rawMessage)
      .join("\n\n"),

    parsedData: {
      messages: messages.map((m) => ({
        provider: m.provider,
        accountNumber: m.accountNumber,
        transactionAmount: m.transactionAmount,
        totalDeducted: m.totalDeducted,
        serviceCharge: m.serviceCharge,
        vat: m.vat,
        disasterRecovery: m.disasterRecovery,
        recipient: m.recipient,
        transactionNumber: m.transactionNumber,
        source: m.source,
        amount: m.amount,
        receiptUrl: m.receiptUrl,
        type: m.type,
        timestamp: m.timestamp,
      })),

      coreType: type,
      referenceId,
    },

    receivedAt: new Date(),
  });

  await externalDoc.save();

  try {
    const result = await db.transaction(async (tx) => {
      // Check again inside the PostgreSQL transaction.
      const duplicate = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(
          and(
            eq(transactions.userId, userId),
            eq(transactions.source, "SMS"),
            eq(transactions.referenceId, referenceId)
          )
        )
        .limit(1);

      if (duplicate.length > 0) {
        return {
          duplicate: true,
          transactionId: duplicate[0].id,
        };
      }

      // Update account balances.
      //
      // For an expense, this must include the applicable fees.
      // For a transfer, the helper must debit the sender correctly
      // and credit the receiver with the actual transfer amount.
      await updateAccountBalances(tx, {
        userId,
        accountId,
        toAccountId: type === "TRANSFER" ? toAccountId : null,
        categoryId: null,

        amount: String(balanceMessage.transactionAmount),

        type,

        serviceCharge: balanceMessage.serviceCharge,
        vat: balanceMessage.vat,
        disasterRecovery: balanceMessage.disasterRecovery,
        source: balanceMessage.source ?? "SMS",
      });

      const [created] = await tx
        .insert(transactions)
        .values({
          userId,
          accountId,
          toAccountId: type === "TRANSFER" ? toAccountId : null,
          categoryId: null,
          amount,
          type,
          source: "SMS",
          referenceId,
          externalDataId: externalDoc._id.toString(),
          notes: balanceMessage.recipient
            ? `Recipient: ${balanceMessage.recipient}`
            : null,
          transactedAt,
        })
        .returning({
          id: transactions.id,
        });

      return {
        duplicate: false,
        transactionId: created.id,
      };
    });

    if (result.duplicate) {
      await ExternalTransaction.deleteOne({
        _id: externalDoc._id,
      });

      return result;
    }

    return {
      duplicate: false,
      transactionId: result.transactionId,
      externalDataId: externalDoc._id.toString(),
      referenceId,
    };
  } catch (error) {
    // Remove the MongoDB document if PostgreSQL fails.
    try {
      await ExternalTransaction.deleteOne({
        _id: externalDoc._id,
      });
    } catch (cleanupError) {
      console.error("Failed to clean up external SMS document:", cleanupError);
    }

    throw error;
  }
}

// --------------------------------------------------
// HELPER 7: Process one SMS as an individual transaction
// --------------------------------------------------

async function processIndividualSms(
  message: ParsedSms,
  userId: string
): Promise<ProcessResult> {
  const accountId = await resolveSmsAccount(message, userId);

  if (!accountId) {
    return {
      status: "unprocessed",
      message: `No matching account found for ${message.provider}`,
    };
  }

  if (message.type !== "INCOME" && message.type !== "EXPENSE") {
    return {
      status: "unprocessed",
      message: `Unsupported individual transaction type: ${message.type}`,
    };
  }

  const amount = String(
    message.amount ?? message.transactionAmount
  );

  const result = await saveSmsTransaction({
    userId,
    messages: [message],
    type: message.type,
    accountId,
    toAccountId: null,
    amount,
    balanceMessage: message,
    transactedAt: message.timestamp,
  });

  if (result.duplicate) {
    return {
      status: "duplicate",
      transactionId: result.transactionId,
      message: "This SMS transaction has already been recorded",
    };
  }

  return {
    status: "created",
    type: message.type,
    transactionId: result.transactionId,
    message: "Transaction recorded successfully",
  };
}

// --------------------------------------------------
// MAIN CONTROLLER
// --------------------------------------------------

export const createSMSTransaction = async (
  req: Request,
  res: Response
) => {
  try {
    console.log(
      "SMS REQUEST BODY:",
      JSON.stringify(req.body, null, 2)
    );
    // 1. Authentication
    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    // 2. Validate request
    const { sms } = req.body ?? {};

    if (
      !Array.isArray(sms) ||
      sms.length < 1 ||
      sms.length > 2
    ) {
      return res.status(400).json({
        message:
          "Request body must contain one or two SMS messages",
      });
    }

    for (const item of sms) {
      if (
        !item ||
        typeof item.sender !== "string" ||
        typeof item.rawMessage !== "string" ||
        !item.rawMessage.trim() ||
        !item.sender.trim() ||
        !item.timestamp
      ) {
        return res.status(400).json({
          message: "Each SMS must have sender, rawMessage, and timestamp",
        });
      }

      if (Number.isNaN(new Date(item.timestamp).getTime())) {
        return res.status(400).json({
          message: "Invalid SMS timestamp",
        });
      }
    }

    // 3. Parse incoming messages
    const parsedMessages: ParsedSms[] = [];
    const parseFailures: Array<{
      sender: string;
      message: string;
    }> = [];

    for (const item of sms as IncomingSms[]) {
      const parsed = parseBankSMS(
        item.rawMessage,
        item.sender
      );

      if (!parsed) {
        parseFailures.push({
          sender: item.sender,
          message: "Unsupported bank SMS format",
        });

        continue;
      }

      parsedMessages.push({
        ...parsed,
        timestamp: new Date(item.timestamp),
        rawMessage: item.rawMessage,
      } as ParsedSms);
    }

    if (parsedMessages.length === 0) {
      return res.status(422).json({
        message: "No SMS messages could be parsed",
        failures: parseFailures,
      });
    }

    // 4. Check whether the messages form a transfer
    const paired = findTransferPair(parsedMessages);

    const outcomes: ProcessResult[] = [];
    const processedMessages = new Set<ParsedSms>();

    // 5. Process a matched transfer
    if (paired) {
      const [expenseAccount, incomeAccount] = await Promise.all([
        resolveSmsAccount(paired.expense, userId),
        resolveSmsAccount(paired.income, userId),
      ]);

      // Both accounts exist: save one TRANSFER.
      if (expenseAccount && incomeAccount) {
        const result = await saveSmsTransaction({
          userId,
          messages: [paired.expense, paired.income],
          type: "TRANSFER",
          accountId: expenseAccount,
          toAccountId: incomeAccount,

          // Keep the transfer's transaction amount consistent
          // with the expense-side parsed amount.
          amount: String(
            paired.expense.amount ??
              paired.expense.transactionAmount
          ),

          // The expense SMS contains the sender's fee information.
          balanceMessage: paired.expense,
          transactedAt: paired.expense.timestamp,
        });

        outcomes.push(
          result.duplicate
            ? {
                status: "duplicate",
                transactionId: result.transactionId,
                message: "Transfer has already been recorded",
              }
            : {
                status: "created",
                type: "TRANSFER",
                transactionId: result.transactionId,
                message: "Transfer recorded successfully",
              }
        );

        processedMessages.add(paired.expense);
        processedMessages.add(paired.income);
      }

      // Only the receiving account exists.
      else if (incomeAccount) {
        const result = await processIndividualSms(
          paired.income,
          userId
        );

        outcomes.push(result);

        processedMessages.add(paired.income);
      }

      // Only the sending account exists.
      else if (expenseAccount) {
        const result = await processIndividualSms(
          paired.expense,
          userId
        );

        outcomes.push(result);

        processedMessages.add(paired.expense);
      }

      // Neither account exists.
      else {
        outcomes.push({
          status: "unprocessed",
          message: "Neither transfer account could be matched",
        });
      }
    }

    // 6. Process every message that was not part of a saved transfer.
    //
    // This also handles two messages that do not match as a transfer.
    for (const message of parsedMessages) {
      if (processedMessages.has(message)) {
        continue;
      }

      const result = await processIndividualSms(
        message,
        userId
      );

      outcomes.push(result);
    }

    // 7. Return a summary
    const created = outcomes.filter(
      (item) => item.status === "created"
    ).length;

    const duplicates = outcomes.filter(
      (item) => item.status === "duplicate"
    ).length;

    const unprocessed = outcomes.filter(
      (item) => item.status === "unprocessed"
    ).length;

    const failed = outcomes.filter(
      (item) => item.status === "failed"
    ).length;

    return res.status(created > 0 ? 201 : 200).json({
      message: "SMS processing completed",
      summary: {
        received: sms.length,
        parsed: parsedMessages.length,
        created,
        duplicates,
        unprocessed,
        failed,
      },
      transactions: outcomes,
      parseFailures,
    });
  } catch (error) {
    console.error("SMS transaction controller error:", error);

    return res.status(500).json({
      message: "Failed to process SMS transactions",
    });
  }
};






export const getTransactionDetail = async (
  req: Request,
  res: Response
) => {
  try {
    const userId = req.user?.id;
    const { id } = req.params;

    // 1. Validate authentication
    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    // 2. Validate transaction ID
    if (typeof id !== "string" || !id) {
      return res.status(400).json({
        message: "Transaction ID is required",
      });
    }

    // 3. Alias destination account
    const toAccount = alias(accounts, "to_account");

    // 4. Fetch transaction from PostgreSQL
    const [transaction] = await db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        type: transactions.type,
        source: transactions.source,
        referenceId: transactions.referenceId,
        externalDataId: transactions.externalDataId,
        notes: transactions.notes,
        transactedAt: transactions.transactedAt,
        createdAt: transactions.createdAt,
        updatedAt: transactions.updatedAt,

        accountId: accounts.id,
        accountName: accounts.accountName,
        accountProvider:accounts.accountProvider,

        toAccountId: toAccount.id,
        toAccountName: toAccount.accountName,
        toAccountProvider:toAccount.accountProvider,

        categoryId: categories.id,
        categoryName: categories.name,
      })
      .from(transactions)
      .leftJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .leftJoin(
        toAccount,
        eq(transactions.toAccountId, toAccount.id)
      )
      .leftJoin(
        categories,
        eq(transactions.categoryId, categories.id)
      )
      .where(
        and(
          eq(transactions.id, id),
          eq(transactions.userId, userId)
        )
      )
      .limit(1);

    // 5. Check transaction existence
    if (!transaction) {
      return res.status(404).json({
        message: "Transaction not found",
      });
    }

    // 6. Fetch MongoDB external transaction data
    let externalData = null;

    if (
      transaction.externalDataId &&
      mongoose.Types.ObjectId.isValid(transaction.externalDataId)
    ) {
      try {
        externalData = await ExternalTransaction.findById(
          transaction.externalDataId
        )
          .select("sender rawMessage parsedData receivedAt createdAt")
          .lean();
      } catch (mongoError) {
        console.error(
          "Error fetching external transaction data:",
          mongoError
        );
      }
    }

    // 7. Build response
    return res.status(200).json({
      message: "Transaction details fetched successfully",

      transaction: {
        id: transaction.id,
        amount: transaction.amount,
        type: transaction.type,
        source: transaction.source,
        referenceId: transaction.referenceId,
        notes: transaction.notes,
        transactedAt: transaction.transactedAt,
        createdAt: transaction.createdAt,
        updatedAt: transaction.updatedAt,

        account: transaction.accountId
          ? {
              id: transaction.accountId,
              accountName: transaction.accountName,
              accountProvider: transaction.accountProvider,
            }
          : null,

        toAccount: transaction.toAccountId
          ? {
              id: transaction.toAccountId,
              accountName: transaction.toAccountName,
              accountProvider: transaction.toAccountProvider,
            }
          : null,

        category: transaction.categoryId
          ? {
              id: transaction.categoryId,
              name: transaction.categoryName,
            }
          : null,

        externalData: externalData ?? null,
      },
    });
  } catch (error) {
    console.error("Error on getTransactionDetail:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};
