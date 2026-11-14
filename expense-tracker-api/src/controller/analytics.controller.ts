
import type { Request, Response } from "express";
import { and, eq, gte, lt, inArray, asc, desc } from "drizzle-orm";

import { db } from "../db";
import { accounts, categories, transactions } from "../db/schema";

type AnalyticsPeriod = "week" | "month" | "year";

type BankTotals = {
  incomeCents: number;
  expenseCents: number;
};

type PeriodBucket = {
  key: string;
  totalIncomeCents: number;
  totalExpenseCents: number;
  banks: Map<string, BankTotals>;
};

// Get date key using normal JavaScript local time.
function getDateKey(date: Date, period: AnalyticsPeriod): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  if (period === "week") {
    return `${year}-${month}-${day}`;
  }

  if (period === "month") {
    return `${year}-${month}`;
  }

  return String(year);
}

// Generate the date range and period keys.
function getPeriodConfig(period: AnalyticsPeriod) {
  const today = new Date();

  const startDate = new Date(today);
  const endDate = new Date(today);

  const keys: string[] = [];

  if (period === "week") {
    // Last 7 days, including today.
    startDate.setHours(0, 0, 0, 0);
    startDate.setDate(startDate.getDate() - 6);

    endDate.setHours(0, 0, 0, 0);
    endDate.setDate(endDate.getDate() + 1);

    for (let i = 6; i >= 0; i--) {
      const date = new Date(today);

      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - i);

      keys.push(getDateKey(date, period));
    }
  }

  if (period === "month") {
    // Current month + previous 5 months.
    startDate.setDate(1);
    startDate.setHours(0, 0, 0, 0);
    startDate.setMonth(startDate.getMonth() - 5);

    endDate.setDate(1);
    endDate.setHours(0, 0, 0, 0);
    endDate.setMonth(endDate.getMonth() + 1);

    for (let i = 5; i >= 0; i--) {
      const date = new Date(
        today.getFullYear(),
        today.getMonth() - i,
        1
      );

      keys.push(getDateKey(date, period));
    }
  }

  if (period === "year") {
    // Current year + previous 5 years.
    startDate.setMonth(0, 1);
    startDate.setHours(0, 0, 0, 0);
    startDate.setFullYear(startDate.getFullYear() - 5);

    endDate.setMonth(0, 1);
    endDate.setHours(0, 0, 0, 0);
    endDate.setFullYear(endDate.getFullYear() + 1);

    for (let i = 5; i >= 0; i--) {
      const date = new Date(
        today.getFullYear() - i,
        0,
        1
      );

      keys.push(getDateKey(date, period));
    }
  }

  return {
    startDate,
    endDate,
    keys,
  };
}

// Convert amounts to integer cents to avoid floating-point
// arithmetic errors during aggregation.
function toCents(amount: string | number): number {
  return Math.round(Number(amount) * 100);
}

function fromCents(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

// GET /api/analytics/net?period=week|month|year
export const getNetAnalytics = async (
  req: Request,
  res: Response
) => {
  try {
    const user = req.user;

    if (!user?.id) {
      return res.status(401).json({
        message: "Unauthorized.",
      });
    }

    const userId = user.id;

    const period = req.query.period as string;

    // Validate requested period.
    if (!["week", "month", "year"].includes(period)) {
      return res.status(400).json({
        message: "Invalid period. Use week, month, or year.",
      });
    }

    const selectedPeriod = period as AnalyticsPeriod;

    const { startDate, endDate, keys } =
      getPeriodConfig(selectedPeriod);

    // 1. Get all bank providers belonging to this user.
    const userAccounts = await db
      .selectDistinct({
        provider: accounts.accountProvider,
      })
      .from(accounts)
      .where(eq(accounts.userId, userId));

    const providers = userAccounts
      .map((account) => account.provider)
      .filter((provider) => provider != null);

    // 2. Retrieve transactions within the requested date range.
    // Only INCOME and EXPENSE are included.
    // TRANSFER and WITHDRAWAL are excluded.
    const userTransactions = await db
      .select({
        amount: transactions.amount,
        type: transactions.type,
        createdAt: transactions.createdAt,
        provider: accounts.accountProvider,
      })
      .from(transactions)
      .innerJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.createdAt, startDate),
          lt(transactions.createdAt, endDate),
          inArray(transactions.type, ["INCOME", "EXPENSE"])
        )
      );

    // 3. Initialize all periods with zero values.
    const buckets = new Map<string, PeriodBucket>();

    for (const key of keys) {
      const banks = new Map<string, BankTotals>();

      for (const provider of providers) {
        banks.set(provider, {
          incomeCents: 0,
          expenseCents: 0,
        });
      }

      buckets.set(key, {
        key,
        totalIncomeCents: 0,
        totalExpenseCents: 0,
        banks,
      });
    }

    // 4. Aggregate transactions by date and bank.
    for (const transaction of userTransactions) {
      if (!transaction.provider) continue;

      const key = getDateKey(
        transaction.createdAt,
        selectedPeriod
      );

      const bucket = buckets.get(key);

      if (!bucket) continue;

      const bank = bucket.banks.get(transaction.provider);

      if (!bank) continue;

      const amount = toCents(transaction.amount);

      if (transaction.type === "INCOME") {
        bank.incomeCents += amount;
        bucket.totalIncomeCents += amount;
      }

      if (transaction.type === "EXPENSE") {
        bank.expenseCents += amount;
        bucket.totalExpenseCents += amount;
      }
    }

    // 5. Format each period's response.
    const data = Array.from(buckets.values()).map((bucket) => {
      const banks = Array.from(bucket.banks.entries()).map(
        ([provider, values]) => ({
          provider,

          income: fromCents(values.incomeCents),

          expense: fromCents(values.expenseCents),

          net: fromCents(
            values.incomeCents - values.expenseCents
          ),
        })
      );

      return {
        [selectedPeriod === "week"
          ? "date"
          : selectedPeriod === "month"
            ? "month"
            : "year"]: bucket.key,

        banks,

        totalIncome: fromCents(bucket.totalIncomeCents),

        totalExpense: fromCents(bucket.totalExpenseCents),

        net: fromCents(
          bucket.totalIncomeCents - bucket.totalExpenseCents
        ),
      };
    });

    // 6. Calculate overall summary.
    const totalIncomeCents = data.reduce(
      (sum, item) =>
        sum + Math.round(item.totalIncome * 100),
      0
    );

    const totalExpenseCents = data.reduce(
      (sum, item) =>
        sum + Math.round(item.totalExpense * 100),
      0
    );

    // 7. Return response.
    return res.status(200).json({
      period: selectedPeriod,

      summary: {
        totalIncome: fromCents(totalIncomeCents),

        totalExpense: fromCents(totalExpenseCents),

        net: fromCents(
          totalIncomeCents - totalExpenseCents
        ),
      },

      data,
    });
  } catch (error) {
    console.error("Get net analytics error:", error);

    return res.status(500).json({
      message: "Failed to retrieve net analytics.",
    });
  }
};





// Convert amounts to cents to avoid floating-point errors.

// Format date using normal JavaScript local time.
function getDateKeyDay(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

// GET /api/analytics/calendar?month=2026-11
export const getCalendarAnalytics = async (
  req: Request,
  res: Response
) => {
  try {
    const user = req.user;

    if (!user?.id) {
      return res.status(401).json({
        message: "Unauthorized.",
      });
    }

    const userId = user.id;

    // 1. Get requested month or use the current month.
    const requestedMonth = req.query.month as string | undefined;

    const today = new Date();

    let year = today.getFullYear();
    let monthIndex = today.getMonth();

    if (requestedMonth) {
      // Validate YYYY-MM format.
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)) {
        return res.status(400).json({
          message: "Invalid month format. Use YYYY-MM.",
        });
      }

      const [requestedYear, requestedMonthNumber] =
        requestedMonth.split("-").map(Number);

      year = requestedYear;
      monthIndex = requestedMonthNumber - 1;

      if (year < 1000) {
        return res.status(400).json({
          message: "Invalid year.",
        });
      }

      // Prevent requesting future months.
      const requestedDate = new Date(year, monthIndex, 1);
      const currentMonth = new Date(
        today.getFullYear(),
        today.getMonth(),
        1
      );

      if (requestedDate > currentMonth) {
        return res.status(400).json({
          message: "Future months are not available.",
        });
      }
    }

    // 2. Calculate the month's date boundaries.
    const startDate = new Date(year, monthIndex, 1);
    startDate.setHours(0, 0, 0, 0);

    // Get the number of days in the requested month.
    const daysInMonth = new Date(
      year,
      monthIndex + 1,
      0
    ).getDate();

    // If current month, stop at today.
    // If past month, include the entire month.
    const isCurrentMonth =
      year === today.getFullYear() &&
      monthIndex === today.getMonth();

    const lastDay = isCurrentMonth
      ? today.getDate()
      : daysInMonth;

    // Exclusive end date.
    const endDate = new Date(
      year,
      monthIndex,
      lastDay + 1
    );

    endDate.setHours(0, 0, 0, 0);

    // 3. Initialize every day with zero values.
    const dailyData = new Map<
      string,
      {
        date: string;
        day: number;
        incomeCents: number;
        expenseCents: number;
      }
    >();

    for (let day = 1; day <= lastDay; day++) {
      const date = new Date(year, monthIndex, day);

      const dateKey = getDateKeyDay(date);

      dailyData.set(dateKey, {
        date: dateKey,
        day,
        incomeCents: 0,
        expenseCents: 0,
      });
    }

    // 4. Retrieve authenticated user's transactions.
    // Only INCOME and EXPENSE are included.
    // TRANSFER and WITHDRAWAL are excluded.
    const userTransactions = await db
      .select({
        amount: transactions.amount,
        type: transactions.type,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .innerJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.createdAt, startDate),
          lt(transactions.createdAt, endDate),
          inArray(transactions.type, ["INCOME", "EXPENSE"])
        )
      );

    // 5. Aggregate transactions by day.
    for (const transaction of userTransactions) {
      const dateKey = getDateKeyDay(transaction.createdAt);

      const dayData = dailyData.get(dateKey);

      if (!dayData) continue;

      const amount = toCents(transaction.amount);

      if (transaction.type === "INCOME") {
        dayData.incomeCents += amount;
      }

      if (transaction.type === "EXPENSE") {
        dayData.expenseCents += amount;
      }
    }

    // 6. Format daily response.
    const data = Array.from(dailyData.values()).map((day) => ({
      date: day.date,
      day: day.day,

      income: fromCents(day.incomeCents),

      expense: fromCents(day.expenseCents),

    }));

    // 7. Calculate monthly summary.
    const totalIncomeCents = data.reduce(
      (sum, day) => sum + Math.round(day.income * 100),
      0
    );

    const totalExpenseCents = data.reduce(
      (sum, day) => sum + Math.round(day.expense * 100),
      0
    );

    // 8. Return response.
    return res.status(200).json({
      month: `${year}-${String(monthIndex + 1).padStart(2, "0")}`,

      summary: {
        totalIncome: fromCents(totalIncomeCents),

        totalExpense: fromCents(totalExpenseCents),

        net: fromCents(
          totalIncomeCents - totalExpenseCents
        ),
      },

      data,
    });
  } catch (error) {
    console.error("Get calendar analytics error:", error);

    return res.status(500).json({
      message: "Failed to retrieve calendar analytics.",
    });
  }
};







// Format date using normal JavaScript local time.


// GET /api/analytics/calendar/day?date=2026-11-13
export const getCalendarDayTransactions = async (
  req: Request,
  res: Response
) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Unauthorized.",
      });
    }

    const userId = req.user.id;

    // 1. Validate requested date.
    const requestedDate = req.query.date as string | undefined;

    if (!requestedDate || !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
      return res.status(400).json({
        message: "Invalid or missing date. Use YYYY-MM-DD.",
      });
    }

    const [year, month, day] = requestedDate.split("-").map(Number);

    const startDate = new Date(year, month - 1, day);
    startDate.setHours(0, 0, 0, 0);

    // Ensure the supplied date is a real calendar date.
    if (
      year < 1000 ||
      startDate.getFullYear() !== year ||
      startDate.getMonth() !== month - 1 ||
      startDate.getDate() !== day
    ) {
      return res.status(400).json({
        message: "Invalid calendar date.",
      });
    }

    // 2. Calculate exclusive end date.
    const endDate = new Date(year, month - 1, day + 1);
    endDate.setHours(0, 0, 0, 0);

    // 3. Retrieve the user's income and expense transactions.
    const userTransactions = await db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        type: transactions.type,
        createdAt: transactions.createdAt,

        categoryId: categories.id,
        categoryName: categories.name,

        accountId: accounts.id,
        accountName: accounts.accountName,
        accountProvider: accounts.accountProvider,
      })
      .from(transactions)
      .innerJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .leftJoin(
        categories,
        eq(transactions.categoryId, categories.id)
      )
      .where(
        and(
          eq(transactions.userId, userId),
          eq(accounts.userId, userId),
          gte(transactions.createdAt, startDate),
          lt(transactions.createdAt, endDate),
          inArray(transactions.type, ["INCOME", "EXPENSE"])
        )
      )
      .orderBy(asc(transactions.createdAt));

    // 4. Calculate daily summary.
    let totalIncomeCents = 0;
    let totalExpenseCents = 0;

    for (const transaction of userTransactions) {
      const amount = toCents(transaction.amount);

      if (transaction.type === "INCOME") {
        totalIncomeCents += amount;
      }

      if (transaction.type === "EXPENSE") {
        totalExpenseCents += amount;
      }
    }

    // 5. Format transactions.
    const formattedTransactions = userTransactions.map(
      (transaction) => ({
        id: transaction.id,
        amount: fromCents(toCents(transaction.amount)),
        type: transaction.type,
        createdAt: transaction.createdAt,

        category: transaction.categoryId
          ? {
              id: transaction.categoryId,
              name: transaction.categoryName,
            }
          : null,

        account: {
          id: transaction.accountId,
          name: transaction.accountName,
          provider: transaction.accountProvider,
        },
      })
    );

    // 6. Return response.
    return res.status(200).json({
      date: getDateKeyDay(startDate),

      summary: {
        totalIncome: fromCents(totalIncomeCents),
        totalExpense: fromCents(totalExpenseCents),
        net: fromCents(totalIncomeCents - totalExpenseCents),
        transactionCount: userTransactions.length,
      },

      transactions: formattedTransactions,
    });
  } catch (error) {
    console.error("Get calendar day transactions error:", error);

    return res.status(500).json({
      message: "Failed to retrieve daily transactions.",
    });
  }
};







// Calculate date boundaries using normal JavaScript local time.
function getPeriodDates(period: AnalyticsPeriod) {
  const today = new Date();

  const endDate = new Date(today);
  endDate.setHours(0, 0, 0, 0);
  endDate.setDate(endDate.getDate() + 1);

  let startDate: Date;

  switch (period) {
    case "week": {
      startDate = new Date(today);
      startDate.setHours(0, 0, 0, 0);
      startDate.setDate(startDate.getDate() - 6);
      break;
    }

    case "month": {
      startDate = new Date(
        today.getFullYear(),
        today.getMonth(),
        1
      );
      break;
    }

    case "year": {
      startDate = new Date(
        today.getFullYear(),
        0,
        1
      );
      break;
    }
  }

  return { startDate, endDate };
}

// GET /api/analytics/top-expenses?period=month
export const getTopExpenses = async (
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

    // 1. Get and validate requested period.
    const period = (
      req.query.period || "month"
    ) as string;

    const allowedPeriods: AnalyticsPeriod[] = [
      "week",
      "month",
      "year",
    ];

    if (!allowedPeriods.includes(period as AnalyticsPeriod)) {
      return res.status(400).json({
        message: "Invalid period. Use week, month, or year.",
      });
    }

    // 2. Calculate date boundaries.
    const { startDate, endDate } = getPeriodDates(
      period as AnalyticsPeriod
    );

    // 3. Fetch only the three largest expenses.
    const topExpenses = await db
      .select({
        id: transactions.id,
        amount: transactions.amount,
        createdAt: transactions.createdAt,

        categoryId: categories.id,
        categoryName: categories.name,

        accountId: accounts.id,
        accountName: accounts.accountName,
        accountProvider: accounts.accountProvider,
      })
      .from(transactions)
      .innerJoin(
        accounts,
        eq(transactions.accountId, accounts.id)
      )
      .leftJoin(
        categories,
        eq(transactions.categoryId, categories.id)
      )
      .where(
        and(
          eq(transactions.userId, userId),
          eq(accounts.userId, userId),
          eq(transactions.type, "EXPENSE"),
          gte(transactions.createdAt, startDate),
          lt(transactions.createdAt, endDate)
        )
      )
      .orderBy(desc(transactions.amount))
      .limit(3);

    // 4. Format response.
    const formattedTransactions = topExpenses.map(
      (transaction) => ({
        id: transaction.id,
        amount: fromCents(toCents(transaction.amount)),
        createdAt: transaction.createdAt,

        category: transaction.categoryId
          ? {
              id: transaction.categoryId,
              name: transaction.categoryName,
            }
          : null,

        account: {
          id: transaction.accountId,
          name: transaction.accountName,
          provider: transaction.accountProvider,
        },
      })
    );

    // 5. Return response.
    return res.status(200).json({
      period,
      count: formattedTransactions.length,
      transactions: formattedTransactions,
    });
  } catch (error) {
    console.error("Get top expenses error:", error);

    return res.status(500).json({
      message: "Failed to retrieve top expenses.",
    });
  }
};





// GET /api/accounts/overview
export const getAccountOverview = async (
  req: Request,
  res: Response
) => {
  try {
    const user = req.user;

    if (!user?.id) {
      return res.status(401).json({
        message: "Unauthorized.",
      });
    }

    const userId = user.id;

    // 1. Retrieve all accounts belonging to the authenticated user.
    const userAccounts = await db
      .select({
        id: accounts.id,
        name: accounts.accountName,
        provider: accounts.accountProvider,
        balance: accounts.balance,
      })
      .from(accounts)
      .where(eq(accounts.userId, userId))
      .orderBy(asc(accounts.accountName));

    // 2. Format response.
    const formattedAccounts = userAccounts.map((account) => ({
      id: account.id,
      name: account.name,
      provider: account.provider,
      balance: Number(account.balance),
    }));

    // 3. Return response.
    return res.status(200).json({
      count: formattedAccounts.length,
      accounts: formattedAccounts,
    });
  } catch (error) {
    console.error("Get account overview error:", error);

    return res.status(500).json({
      message: "Failed to retrieve account overview.",
    });
  }
};
