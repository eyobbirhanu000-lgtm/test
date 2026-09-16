import { Request, Response } from "express"
import { parseBankSMS } from "../services/sms.service";
import { db } from "../db";
import { accounts, categories, transactions } from "../db/schema";
import { and, desc, eq, sql } from "drizzle-orm";


export const syncTransactions = async (req: Request, res: Response) => {}
export const updateTransaction = async (req: Request, res: Response) => {}
export const deleteTransaction = async (req: Request, res: Response) => {};

export const createTransactionFromSMS = async (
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
      message,
      sender,
      receivedAt,
    } = req.body;

    if (!message) {
      return res.status(400).json({
        message: "SMS message is required",
      });
    }

    // --------------------------------
    // Parse SMS
    // --------------------------------

    const parsed = parseBankSMS(
      message,
      sender
    );

    if (!parsed) {
      return res.status(400).json({
        message: "Unsupported or invalid bank SMS",
      });
    }

    // --------------------------------
    // Find source account
    // --------------------------------
    
    if (!parsed.accountNumberMasked) {
      return res.status(400).json({
        message: "Source account number could not be extracted",
      });
    }

    console.log(parsed.accountNumberMasked);

    const [account] = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(
            accounts.accountNumberMasked,
            parsed.accountNumberMasked
          )
        )
      )
      .limit(1);
      console.log(account);
    if (!account) {
      return res.status(404).json({
        message: "Bank account is not linked to this user",
      });
    }

    // --------------------------------
    // Find destination account
    // --------------------------------
    //
    // For example:
    //
    // CBE SMS:
    // to account 1********1096
    //
    // If that account belongs to another account
    // registered in this user's app, we link it.
    //
    // Otherwise toAccountId stays null.
    // --------------------------------

    let destinationAccount: typeof accounts.$inferSelect | undefined;

    if (parsed.toAccountNumberMasked) {
      const [foundDestination] = await db
        .select()
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(
              accounts.accountNumberMasked,
              parsed.toAccountNumberMasked
            )
          )
        )
        .limit(1);

      destinationAccount = foundDestination;
    }

    // --------------------------------
    // Create transaction
    // --------------------------------

    const transaction = await db.transaction(
      async (tx) => {
        // --------------------------------
        // Update source account balance
        // --------------------------------

        if (parsed.balanceAfter) {
          await tx
            .update(accounts)
            .set({
              balance: parsed.balanceAfter,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(accounts.id, account.id),
                eq(accounts.userId, userId)
              )
            );
        }

        // --------------------------------
        // Insert transaction
        // --------------------------------

        const [newTransaction] = await tx
          .insert(transactions)
          .values({
            userId,

            accountId: account.id,

            // Can be null when recipient is not registered
            // in our application.
            toAccountId:
              destinationAccount?.id ?? null,

            // Always preserve the destination reported
            // by the bank SMS.
            toAccountNumberMasked:
              parsed.toAccountNumberMasked ?? null,

            // Transfers do not require a category
            categoryId: null,

            amount: parsed.amount,

            type: parsed.type,

            source: "SMS",

            referenceId:
              parsed.referenceId ?? null,

            rawPayload: {
              bank: parsed.bank,
              sender,
              originalMessage: parsed.rawMessage,
              parsed,
            },

            notes: parsed.recipientName
              ? `Transfer to ${parsed.recipientName}`
              : null,

            transactedAt:
              parsed.transactedAt ??
              (receivedAt
                ? new Date(receivedAt)
                : new Date()),
          })
          .returning();

        return newTransaction;
      }
    );

    return res.status(201).json({
      message: "Transaction created successfully",
      transaction,
    });
  } catch (error) {
    console.error(
      "Error processing bank SMS:",
      error
    );

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};



export const getTransactions = async (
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

    const transactionsList = await db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        type: transactions.type,
        source: transactions.source,
        referenceId: transactions.referenceId,
        notes: transactions.notes,
        transactedAt: transactions.transactedAt,
        createdAt: transactions.createdAt,

        // Source account
        account: {
          id: accounts.id,
          name: accounts.name,
          type: accounts.type,
        },

        // Destination information
        toAccountId: transactions.toAccountId,
        toAccountNumberMasked: transactions.toAccountNumberMasked,

        // Category
        category: {
          id: categories.id,
          name: categories.name,
        },
      })
      .from(transactions)
      .leftJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .leftJoin(
        categories,
        eq(transactions.categoryId, categories.id)
      )
      .where(eq(transactions.userId, userId))
      .orderBy(desc(transactions.transactedAt));

    return res.status(200).json({
      message: "Transactions retrieved successfully",
      transactions: transactionsList,
    });
  } catch (error) {
    console.error("Get transactions error:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};


export const createTransaction = async (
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
      categoryId,
      amount,
      notes,
      transactedAt,
    } = req.body;

    // Validate required fields
    if (!categoryId || !amount) {
      return res.status(400).json({
        message: "categoryId and amount are required",
      });
    }

    // Validate amount
    const numericAmount = Number(amount);

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({
        message: "Amount must be greater than 0",
      });
    }

    // Find account belonging to the authenticated user
  

    // Find category belonging to the authenticated user
    const [category] = await db
      .select()
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.userId, userId)
        )
      )
      .limit(1);

    if (!category) {
      return res.status(404).json({
        message: "Category not found",
      });
    }

    // Create expense and update balance atomically
    const result = await db.transaction(async (tx) => {
      // Decrease account balance
      await tx
        .update(accounts)
        .set({
          balance: sql`${accounts.balance} - ${amount}`,
          updatedAt: new Date(),
        })

      // Create transaction
      const [transaction] = await tx
        .insert(transactions)
        .values({
          userId,
          categoryId,
          amount: amount.toString(),

          // Automatically set these
          type: "EXPENSE",
          source: "MANUAL",

          notes: notes || null,

          transactedAt: transactedAt
            ? new Date(transactedAt)
            : new Date(),
        })
        .returning();

      return transaction;
    });

    return res.status(201).json({
      message: "Expense created successfully",
      transaction: result,
    });
  } catch (error) {
    console.error("Create transaction error:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};