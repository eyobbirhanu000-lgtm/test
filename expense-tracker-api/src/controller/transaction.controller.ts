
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

    // Alias accounts table for transfer destination
    const toAccount = alias(accounts, "to_account");

    const userTransactions = await db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        type: transactions.type,
        category: categories.name,
        accountName: accounts.accountName,
        accountProvider:accounts.accountProvider,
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
      
      
      ).where(eq(transactions.userId, userId))
      .orderBy(desc(transactions.transactedAt));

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



type ParsedBankIncominSMS = ParsedBankSMS & {
  timestamp: Date;
};

const getAccountId =async(provider:typeof accounts.$inferSelect.accountProvider,userId:string,accountNum:string)=>{
  try {

    const [account] = await db
      .select({
        id: accounts.id,
      })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, userId),
          eq(accounts.accountProvider, provider),
          like(accounts.accountNumber, `%${accountNum}`)
        )
      )
      .limit(1);

    return account? account?.id : null;

    
    

   
    // console.log(userAccounts)
    // return accountId

  } catch (error) {
    throw error;
  }
}

export const createSMSTransaction =async(req:Request,res:Response)=>{
  try {

    const userId = req.user?.id;

    if (!userId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const {sms} = req.body;


    if(
      !Array.isArray(sms) ||
      sms.length < 1 ||
      sms.length > 2
    ){
      return res.status(400).json({ message:"Request body must be an array containing one or two SMS messages"});
    }

    const incomingSmmParsedInfo:ParsedBankIncominSMS[]=[];

    for (const s of sms) {
      const parsedInfo = parseBankSMS(
        s.rawMessage,
        s.sender
      );

      if (!parsedInfo) {
        return res.status(422).json({
          message: `Unsupported bank SMS format for sender ${s.sender}`,
        });
      }

      const timestamp = new Date(s.timestamp);

      if (Number.isNaN(timestamp.getTime())) {
        return res.status(400).json({
          message: "Invalid SMS timestamp",
        });
      }

      incomingSmmParsedInfo.push({
        ...parsedInfo,
        timestamp,
      });
    }



  // console.log(incomingSmmParsedInfo);

    let paired: {
      expense: ParsedBankIncominSMS;
      income: ParsedBankIncominSMS;
    } | null = null;

    if(incomingSmmParsedInfo.length === 2 && incomingSmmParsedInfo[0] && incomingSmmParsedInfo[1]){
      const [a,b] = incomingSmmParsedInfo;

      const expense = a.type === "EXPENSE"?a:b.type==="EXPENSE"?b:null;
      const income = a.type === "INCOME"?a:b.type==="INCOME"?b:null;

      if(expense && income){
        const smaeTransactionAmount = Math.round(expense.transactionAmount) === Math.round(income.transactionAmount);
        const closeTimestamp =
            Math.abs(
              expense.timestamp.getTime() -
                income.timestamp.getTime()
            ) <=
            2 * 60 * 1000;

          if (smaeTransactionAmount && closeTimestamp) {
            paired = { expense, income };
          }
      }
      
    }


    if(paired){
      const incomeProvider = paired.income.provider === "DASHEN" ? "DASHN" : paired.income.provider;
      const expenseProvider = paired.expense.provider === "DASHEN" ? "DASHN" : paired.expense.provider;
      const incomeAccount = paired.income.accountNumber
        ?await getAccountId(incomeProvider, userId, paired.income.accountNumber)
        : null;
      const expenseAccount = paired.expense.accountNumber
        ? await getAccountId(expenseProvider, userId, paired.expense.accountNumber)
        : null;

      if(incomeAccount && expenseAccount){

        const {
          transactionAmount,
          totalDeducted,
          serviceCharge,
          vat,
          disasterRecovery,
          recipient,
          transactionNumber,
          source,
          amount,
          receiptUrl:expenseReceiptUrl,
        } = paired.expense;

        const type = "TRANSFER";
        const {receiptUrl:incomeReceiptUrl} = paired.income;
          const externalDoc = new ExternalTransaction({
            userId,
            rawMessage: [...sms].map((m) => m.rawMessage).join("\n\n"),
            parsedData: {
              transactionAmount,
              totalDeducted,
              serviceCharge,
              vat,
              disasterRecovery,
              recipient,
              transactionNumber,
              receiptUrl:[incomeReceiptUrl,expenseReceiptUrl]
            }
          });

          const savedDoc = await externalDoc.save();

          const externalDataId = savedDoc._id.toString();

          const expenseTransactionNumber =
          paired.expense.transactionNumber;

          const incomeTransactionNumber =
          paired.income.transactionNumber;

          const referenceId = `SMS-${createHash("sha256")
            .update(
              [
                paired.expense.provider,
                paired.income.provider,
                expenseTransactionNumber ?? "",
                incomeTransactionNumber ?? "",
                paired.expense.timestamp.toISOString(),
              ].join("|")
            )
            .digest("hex")}`;
              


          try {
            const result = await db.transaction(async (tx) => {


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

              if (duplicate.length) {
                return {
                  duplicate: true,
                  transactionId: duplicate[0].id,
                };
              }
            
              await updateAccountBalances(tx, {
                userId,
                accountId:expenseAccount,
                toAccountId: type === "TRANSFER" ? incomeAccount : null,
                categoryId: null,
                amount:`${transactionAmount}`,
                type,
                serviceCharge,
                vat,
                disasterRecovery,
                source
              });


              const [created] = await tx
                .insert(transactions)
                .values({
                  userId,
                  accountId:expenseAccount,
                  toAccountId: type === "TRANSFER" ? incomeAccount : null,
                  categoryId: null,
                  amount: `${amount}`,
                  type:type,
                  source: "SMS",
                  referenceId:referenceId,
                  externalDataId: externalDataId,
                  notes:null,
                  transactedAt:paired.expense.timestamp
                })
                .returning({ id: transactions.id });

              return {
                duplicate: false,
                transactionId: created.id,
              };
            });

            if (result.duplicate) {
              await ExternalTransaction.deleteOne({
                _id: externalDoc._id,
              });

              return res.status(200).json({
                transactionId: result.transactionId,
                message: "This SMS transaction has already been recorded",
              });
            }

            const transaction ={
              transactionId: result.transactionId,
              amount:amount,
              type:type,
              accountId:expenseAccount,
              toAccountId: type === "TRANSFER" ? incomeAccount : null,
              referenceId:referenceId,
              externalDataId: externalDoc._id.toString(),
              transactedAt:paired.expense.timestamp,
            }


          // This update requires transactionId to exist in the Mongoose schema.
          return res.status(201).json({message:"transaction created successfuly",transaction});
            
          
          } catch (error) {
            await ExternalTransaction.deleteOne({
              _id: externalDoc._id,
            });
            throw error;
          }
      }

      if(incomeAccount && !expenseAccount){
        const {
          transactionAmount,
          totalDeducted,
          serviceCharge,
          vat,
          disasterRecovery,
          recipient,
          transactionNumber,
          source,
          amount,
          receiptUrl,
          type,
          provider
        } = paired.income;

        const externalDoc = new ExternalTransaction({
          userId,
          rawMessage: [...sms].find((s) => s.sender?.toUpperCase() === provider.toUpperCase())?.rawMessage,
          parsedData: {
              transactionAmount,
              totalDeducted,
              serviceCharge,
              vat,
              disasterRecovery,
              recipient,
              transactionNumber,
              receiptUrl:receiptUrl
            }
        })

        const savedDoc = await externalDoc.save();

        const externalDataId = savedDoc._id.toString();

        const referenceId = `SMS-${createHash("sha256")
            .update(
              [
                paired.income.provider,
                transactionNumber ?? "",
                paired.income.timestamp.toISOString(),
              ].join("|")
            )
            .digest("hex")}`;


            try {
              const result = await db.transaction(async (tx) => {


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

                if (duplicate.length) {
                  return {
                    duplicate: true,
                    transactionId: duplicate[0].id,
                  };
                }
              
                await updateAccountBalances(tx, {
                  userId,
                  accountId:incomeAccount,
                  toAccountId:null,
                  categoryId: null,
                  amount:`${transactionAmount}`,
                  type,
                  serviceCharge,
                  vat,
                  disasterRecovery,
                  source
                });


                const [created] = await tx
                  .insert(transactions)
                  .values({
                    userId,
                    accountId:incomeAccount,
                    toAccountId: null,
                    categoryId: null,
                    amount: `${amount}`,
                    type:type,
                    source: "SMS",
                    referenceId:referenceId,
                    externalDataId: externalDataId,
                    notes:null,
                    transactedAt:paired.expense.timestamp
                  })
                  .returning({ id: transactions.id });

                return {
                  duplicate: false,
                  transactionId: created.id,
                };
              });

              if (result.duplicate) {
                await ExternalTransaction.deleteOne({
                  _id: externalDoc._id,
                });

                console.log(result.duplicate)

                return res.status(200).json({
                  transactionId: result.transactionId,
                  message: "This SMS transaction has already been recorded",
                });
              }

            const transaction ={
              transactionId: result.transactionId,
              amount:amount,
              type:type,
              accountId:incomeAccount,
              toAccountId: null,
              referenceId:referenceId,
              externalDataId: externalDoc._id.toString(),
              transactedAt:paired.income.timestamp,
            }


          // This update requires transactionId to exist in the Mongoose schema.
          return res.status(201).json({message:"transaction created successfuly",transaction});
            
          
          } catch (error) {
            await ExternalTransaction.deleteOne({
              _id: externalDoc._id,
            });
            throw error;
          }



      }
      if(expenseAccount && !incomeAccount){

        console.log("hi")
        const {
          transactionAmount,
          totalDeducted,
          serviceCharge,
          vat,
          disasterRecovery,
          recipient,
          transactionNumber,
          source,
          amount,
          receiptUrl,
          type,
          provider
        } = paired.expense;

        const externalDoc = new ExternalTransaction({
          userId,
          rawMessage: [...sms].find((s) => s.sender?.toUpperCase() === provider.toUpperCase())?.rawMessage,
          parsedData: {
              transactionAmount,
              totalDeducted,
              serviceCharge,
              vat,
              disasterRecovery,
              recipient,
              transactionNumber,
              receiptUrl:receiptUrl
            }
        })

        const savedDoc = await externalDoc.save();

        const externalDataId = savedDoc._id.toString();

        const referenceId = `SMS-${createHash("sha256")
            .update(
              [
                paired.expense.provider,
                transactionNumber ?? "",
                paired.expense.timestamp.toISOString(),
              ].join("|")
            )
            .digest("hex")}`;


            try {
              const result = await db.transaction(async (tx) => {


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

                if (duplicate.length) {
                  return {
                    duplicate: true,
                    transactionId: duplicate[0].id,
                  };
                }
              
                await updateAccountBalances(tx, {
                  userId,
                  accountId:expenseAccount,
                  toAccountId:null,
                  categoryId: null,
                  amount:`${transactionAmount}`,
                  type,
                  serviceCharge,
                  vat,
                  disasterRecovery,
                  source
                });


                const [created] = await tx
                  .insert(transactions)
                  .values({
                    userId,
                    accountId:expenseAccount,
                    toAccountId: null,
                    categoryId: null,
                    amount: `${amount}`,
                    type:type,
                    source: "SMS",
                    referenceId:referenceId,
                    externalDataId: externalDataId,
                    notes:null,
                    transactedAt:incomingSmmParsedInfo[0].timestamp
                  })
                  .returning({ id: transactions.id });

                return {
                  duplicate: false,
                  transactionId: created.id,
                };
              });

              if (result.duplicate) {
                await ExternalTransaction.deleteOne({
                  _id: externalDoc._id,
                });

                console.log(result.duplicate)

                return res.status(200).json({
                  transactionId: result.transactionId,
                  message: "This SMS transaction has already been recorded",
                });
              }

            const transaction ={
              transactionId: result.transactionId,
              amount:amount,
              type:type,
              accountId:expenseAccount,
              toAccountId: null,
              referenceId:referenceId,
              externalDataId: externalDoc._id.toString(),
              transactedAt:incomingSmmParsedInfo[0].timestamp,
            }



          // This update requires transactionId to exist in the Mongoose schema.
          return res.status(201).json({message:"transaction created successfuly",transaction});
            
          
          } catch (error) {
            await ExternalTransaction.deleteOne({
              _id: externalDoc._id,
            });
            throw error;
          }



      }

    }




    

    if(
      incomingSmmParsedInfo.length === 1 &&
      incomingSmmParsedInfo[0] &&
      incomingSmmParsedInfo[0].accountNumber !== null
    ){
      const accountId = await getAccountId(
        incomingSmmParsedInfo[0].provider === "DASHEN" ? "DASHN" : incomingSmmParsedInfo[0].provider,
        userId,
        incomingSmmParsedInfo[0].accountNumber
      );

      if(accountId){
        const {
          transactionAmount,
          totalDeducted,
          serviceCharge,
          vat,
          disasterRecovery,
          recipient,
          transactionNumber,
          source,
          amount,
          receiptUrl,
          type
        } = incomingSmmParsedInfo[0];

        console.log("HI")

        const externalDoc = new ExternalTransaction({
          userId,
          rawMessage: [...sms][0]?.rawMessage,
          parsedData: {
              transactionAmount,
              totalDeducted,
              serviceCharge,
              vat,
              disasterRecovery,
              recipient,
              transactionNumber,
              receiptUrl:receiptUrl
            }
        });



        const savedDoc = await externalDoc.save();

        const externalDataId = savedDoc._id.toString();

        const referenceId = `SMS-${createHash("sha256")
            .update(
              [
                incomingSmmParsedInfo[0].provider,
                transactionNumber ?? "",
                incomingSmmParsedInfo[0].timestamp.toISOString(),
              ].join("|")
            )
            .digest("hex")}`;


            try {
              const result = await db.transaction(async (tx) => {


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

                if (duplicate.length) {
                  return {
                    duplicate: true,
                    transactionId: duplicate[0].id,
                  };
                }
              
                await updateAccountBalances(tx, {
                  userId,
                  accountId,
                  toAccountId:null,
                  categoryId: null,
                  amount:`${transactionAmount}`,
                  type,
                  serviceCharge,
                  vat,
                  disasterRecovery,
                  source
                });


                const [created] = await tx
                  .insert(transactions)
                  .values({
                    userId,
                    accountId,
                    toAccountId: null,
                    categoryId: null,
                    amount: `${amount}`,
                    type:type,
                    source: "SMS",
                    referenceId:referenceId,
                    externalDataId: externalDataId,
                    notes:null,
                    transactedAt:incomingSmmParsedInfo[0].timestamp
                  })
                  .returning({ id: transactions.id });

                return {
                  duplicate: false,
                  transactionId: created.id,
                };
              });

              if (result.duplicate) {
                await ExternalTransaction.deleteOne({
                  _id: externalDoc._id,
                });

                console.log(result.duplicate)

                return res.status(200).json({
                  transactionId: result.transactionId,
                  message: "This SMS transaction has already been recorded",
                });
              }

            const transaction ={
              transactionId: result.transactionId,
              amount:amount,
              type:type,
              accountId,
              toAccountId: null,
              referenceId:referenceId,
              externalDataId: externalDoc._id.toString(),
              transactedAt:incomingSmmParsedInfo[0].timestamp,
            }



          // This update requires transactionId to exist in the Mongoose schema.
          return res.status(201).json({message:"transaction created successfuly",transaction});
            
          
          } catch (error) {
            await ExternalTransaction.deleteOne({
              _id: externalDoc._id,
            });
            throw error;
          }

      }
    }



  // return res.status(201).json({message:"Transaction Created successfully"})
    
  } catch (error) {
    return sendTransactionError(res, error);
  }
}



