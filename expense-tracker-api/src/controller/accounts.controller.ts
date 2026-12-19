import { Request, Response } from "express";
import { accounts, NewAccount, transactions } from "../db/schema";
import { db } from "../db";
import { and, desc, eq, or } from "drizzle-orm";

export const linkAccount = async (req: Request, res: Response) => {
  try {
    const {
      accountType,
      accountProvider,
      accountName,
      accountNumber,
      balance} = req.body;
    const userId = req.user?.id;

    if(!userId){
      return res.status(401).json({
        message: "Unauthorized",
      });

    }
    

    if (!accountType || !accountProvider || !accountName || !accountNumber || balance === undefined) {
      return res.status(400).json({
        message: "All fields are required",
      });
    }

    const existingAccount = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.accountNumber, accountNumber),
          eq(accounts.userId, userId)
        )
      )
      .execute();

    if (existingAccount.length > 0) {
      return res.status(400).json({
        message: "Account already exists",
      });
    }

    const newAccount = await db
      .insert(accounts)
      .values({
        accountType,
        accountProvider,
        accountName,
        accountNumber,
        balance,
        userId,
      })
      .returning()
      .execute();

    return res.status(201).json({
      message: "Account linked successfully",
      account: newAccount[0],
    });

  } catch (error) {
    console.error("Error on linkAccount controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
}



export const getAccounts=async(req:Request,res:Response)=>{
  try {
    const userId = req.user?.id;

    console.log("hi")
    // Check authentication
    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    // Fetch accounts for the user
    const userAccounts = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, userId));

    return res.status(200).json({
      message: "Accounts fetched successfully",
      accounts: userAccounts,
    });
    
  } catch (error) {
    console.error("Error on getAccounts controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
}

export const getAccountSummary = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    const accountId = req.params.id;

    // Check authentication and account ID
    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    if (typeof accountId !== "string") {
      return res.status(400).json({
        message: "Invalid account ID",
      });
    }

    // Check that the account belongs to the authenticated user
    const account = await db
      .select()
      .from(accounts)
      .where(
        and(
          eq(accounts.id, accountId),
          eq(accounts.userId, userId)
        )
      )
      .limit(1);

    if (account.length === 0) {
      return res.status(404).json({
        message: "Account not found",
      });
    }

    // Fetch income, expenses, and transfers involving this account
    const transaction = await db
      .select()
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          or(
            eq(transactions.accountId, accountId),
            eq(transactions.toAccountId, accountId)
          )
        )
      )
      .orderBy(desc(transactions.transactedAt));

    return res.status(200).json({
      message: "Account summary fetched successfully",
      account: account[0],
      transactions: transaction,
    });

  } catch (error) {
    console.error("Error on getAccountSummary controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};