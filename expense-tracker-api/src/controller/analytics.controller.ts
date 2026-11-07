import { Request, Response } from "express";
import { and, eq, gte, lt, inArray, sql } from "drizzle-orm";

import { db } from "../db";
import { transactions } from "../db/schema";

const TIME_ZONE = "Africa/Addis_Ababa";
const ETHIOPIA_UTC_OFFSET_HOURS = 3;

type Period = "week" | "month" | "year";

interface DateRange {
  start: Date;
  end: Date;
}

interface AnalyticsPoint {
  label: string;
  date: string;
  income: number;
  expense: number;
}

/**
 * Returns today's date in Addis Ababa as YYYY-MM-DD.
 */
const getTodayInEthiopia = (): string => {
  const now = new Date();

  const ethiopiaTime = new Date(
    now.getTime() + ETHIOPIA_UTC_OFFSET_HOURS * 60 * 60 * 1000
  );

  return ethiopiaTime.toISOString().slice(0, 10);
};

/**
 * Validates and parses YYYY-MM-DD.
 *
 * We use UTC here only to perform calendar-date calculations.
 * The resulting dates are later converted to Addis Ababa UTC boundaries.
 */
const parseDate = (dateString: string): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    return null;
  }

  const date = new Date(`${dateString}T00:00:00.000Z`);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  if (date.toISOString().slice(0, 10) !== dateString) {
    return null;
  }

  return date;
};

/**
 * Formats a Date as YYYY-MM-DD using its UTC calendar date.
 */
const formatDate = (date: Date): string => {
  return date.toISOString().slice(0, 10);
};

/**
 * Converts an Addis Ababa calendar date to its actual UTC timestamp.
 *
 * Example:
 * Addis midnight: 2026-11-05 00:00
 * UTC equivalent: 2026-11-04 21:00
 */
const toEthiopiaUtc = (date: Date): Date => {
  return new Date(
    date.getTime() - ETHIOPIA_UTC_OFFSET_HOURS * 60 * 60 * 1000
  );
};

/**
 * Returns the start and exclusive end date of the selected period.
 */
const getPeriodRange = (
  selectedDate: Date,
  period: Period
): DateRange => {
  const year = selectedDate.getUTCFullYear();
  const month = selectedDate.getUTCMonth();
  const day = selectedDate.getUTCDate();

  let start: Date;
  let end: Date;

  switch (period) {
    case "week": {
      // Monday = 0, Sunday = 6
      const dayOfWeek = selectedDate.getUTCDay();
      const daysFromMonday = (dayOfWeek + 6) % 7;

      start = new Date(
        Date.UTC(year, month, day - daysFromMonday)
      );

      end = new Date(start);
      end.setUTCDate(end.getUTCDate() + 7);

      break;
    }

    case "month": {
      start = new Date(Date.UTC(year, month, 1));
      end = new Date(Date.UTC(year, month + 1, 1));

      break;
    }

    case "year": {
      start = new Date(Date.UTC(year, 0, 1));
      end = new Date(Date.UTC(year + 1, 0, 1));

      break;
    }
  }

  return {
    start: toEthiopiaUtc(start),
    end: toEthiopiaUtc(end),
  };
};

/**
 * Generates every date/month bucket in the selected period.
 *
 * This ensures dates without transactions are still returned with zero values.
 */
const generateBuckets = (
  selectedDate: Date,
  period: Period
): AnalyticsPoint[] => {
  const year = selectedDate.getUTCFullYear();
  const month = selectedDate.getUTCMonth();
  const day = selectedDate.getUTCDate();

  const buckets: AnalyticsPoint[] = [];

  if (period === "week") {
    const dayOfWeek = selectedDate.getUTCDay();
    const daysFromMonday = (dayOfWeek + 6) % 7;

    const monday = new Date(
      Date.UTC(year, month, day - daysFromMonday)
    );

    for (let i = 0; i < 7; i++) {
      const currentDate = new Date(monday);
      currentDate.setUTCDate(monday.getUTCDate() + i);

      const dateString = formatDate(currentDate);

      buckets.push({
        date: dateString,
        label: currentDate.toLocaleDateString("en-US", {
          weekday: "short",
          timeZone: "UTC",
        }),
        income: 0,
        expense: 0,
      });
    }
  }

  if (period === "month") {
    const daysInMonth = new Date(
      Date.UTC(year, month + 1, 0)
    ).getUTCDate();

    for (let i = 1; i <= daysInMonth; i++) {
      const currentDate = new Date(Date.UTC(year, month, i));

      const dateString = formatDate(currentDate);

      buckets.push({
        date: dateString,
        label: String(i),
        income: 0,
        expense: 0,
      });
    }
  }

  if (period === "year") {
    for (let i = 0; i < 12; i++) {
      const currentDate = new Date(Date.UTC(year, i, 1));

      const dateString = formatDate(currentDate);

      buckets.push({
        date: dateString,
        label: currentDate.toLocaleDateString("en-US", {
          month: "short",
          timeZone: "UTC",
        }),
        income: 0,
        expense: 0,
      });
    }
  }

  return buckets;
};

/**
 * GET /api/analytics/trends?period=month&date=2026-11-05
 */
export const getTransactionTrends = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const userId = req.user?.id;
    if(!userId){
      res.status(401).json({
            message: "Unauthorized access. User not found.",
        });
      return;
    }

    const periodValue = req.query.period as string | undefined;
    const dateValue = req.query.date as string | undefined;

    const period: Period = (
      periodValue || "month"
    ) as Period;

    if (!["week", "month", "year"].includes(period)) {
      res.status(400).json({
        message: "Invalid period. Use week, month, or year.",
      });
      return;
    }

    const selectedDateString =
      dateValue || getTodayInEthiopia();

    const selectedDate = parseDate(selectedDateString);

    if (!selectedDate) {
      res.status(400).json({
        message: "Invalid date. Use YYYY-MM-DD format.",
      });
      return;
    }

    const { start, end } = getPeriodRange(
      selectedDate,
      period
    );

    const buckets = generateBuckets(selectedDate, period);

    /**
     * Select the correct grouping format.
     *
     * week/month = one bucket per day
     * year = one bucket per month
     */
    const bucketFormat =
      period === "year" ? "YYYY-MM" : "YYYY-MM-DD";

    /**
     * Important:
     * - The timezone is a fixed SQL literal.
     * - GROUP BY 1 groups by the first selected expression.
     * - ORDER BY 1 sorts by that same expression.
     *
     * This avoids the PostgreSQL GROUP BY error caused by
     * repeating a parameterized expression.
     */
    const result = await db
      .select({
        bucket: sql<string>`
          to_char(
            ${transactions.transactedAt}
              AT TIME ZONE 'Africa/Addis_Ababa',
            ${sql.raw(`'${bucketFormat}'`)}
          )
        `,

        income: sql<string>`
          COALESCE(
            SUM(
              CASE
                WHEN ${transactions.type} = 'INCOME'
                THEN ${transactions.amount}::numeric
                ELSE 0
              END
            ),
            0
          )::text
        `,

        expense: sql<string>`
          COALESCE(
            SUM(
              CASE
                WHEN ${transactions.type} = 'EXPENSE'
                THEN ${transactions.amount}::numeric
                ELSE 0
              END
            ),
            0
          )::text
        `,
      })
      .from(transactions)
      .where(
        and(
          eq(transactions.userId, userId),
          gte(transactions.transactedAt, start),
          lt(transactions.transactedAt, end),
          inArray(transactions.type, ["INCOME", "EXPENSE"])
        )
      )
      .groupBy(sql`1`)
      .orderBy(sql`1`);

    /**
     * Map database results into the generated buckets.
     * Buckets without transactions remain zero.
     */
    const resultMap = new Map(
      result.map((item) => [
        item.bucket,
        {
          income: Number(item.income) || 0,
          expense: Number(item.expense) || 0,
        },
      ])
    );

    const data = buckets.map((bucket) => {
      const key =
        period === "year"
          ? bucket.date.slice(0, 7)
          : bucket.date;

      const values = resultMap.get(key);

      return {
        ...bucket,
        income: values?.income ?? 0,
        expense: values?.expense ?? 0,
      };
    });

    const totals = data.reduce(
      (acc, item) => ({
        income: acc.income + item.income,
        expense: acc.expense + item.expense,
      }),
      {
        income: 0,
        expense: 0,
      }
    );

    res.status(200).json({
      message: "Analytics fetched successfully",
      period,
      selectedDate: selectedDateString,
      timeZone: TIME_ZONE,
      totals,
      data,
    });
  } catch (error) {
    console.error("Get transaction trends error:", error);

    res.status(500).json({
      message: "Failed to fetch transaction analytics.",
    });
  }
};