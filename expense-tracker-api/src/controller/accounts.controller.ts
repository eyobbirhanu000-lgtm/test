import { Request, Response } from "express";
import { accounts, NewAccount, transactions } from "../db/schema";
import { db } from "../db";
import { eq } from "drizzle-orm";

export const linkAccount = async (req: Request, res: Response) => {
  try {
    const { accounts: listAccounts } = req.body;
    const userId = req.user?.id;

    // Check authentication
    if (!userId) {
      return res.status(401).json({
        message: "Unauthorized",
      });
    }

    // Check accounts
    if (!Array.isArray(listAccounts) || listAccounts.length === 0) {
      return res.status(400).json({
        message: "Accounts are required",
      });
    }

    // Add userId to every account
    const accountsToInsert: NewAccount[] = listAccounts.map(
      (account: NewAccount) => ({
        ...account,
        userId,
      })
    );

    // Insert all accounts in one query
    const insertedAccounts = await db
      .insert(accounts)
      .values(accountsToInsert)
      .returning();

    return res.status(201).json({
      message: "Accounts linked successfully",
      accounts: insertedAccounts,
    });
  } catch (error) {
    console.error("Error on linkAccount controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
};

export const getAccounts=async(req:Request,res:Response)=>{
  try {
    const userId = req.user?.id;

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

    const transacion= await db
      .select()
      .from(transactions)
      .where(eq(transactions.accountId, accountId));

    if (!transacion || transacion.length === 0) {
      return res.status(404).json({
        message: "no transactions found for this account",
      });
    }

    return res.status(200).json({
      message: "Account summary fetched successfully",
      transactions: transacion,
    });
    
  } catch (error) {
    console.error("Error on getAccountSummary controller:", error);

    return res.status(500).json({
      message: "Internal server error",
    });
  }
}