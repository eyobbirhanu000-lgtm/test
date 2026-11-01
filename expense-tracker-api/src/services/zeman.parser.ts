
export type ZemenTransactionType = "INCOME" | "EXPENSE" | "TRANSFER";

export interface ParsedZemenTransaction {
  provider: "ZEMEN";
  type: ZemenTransactionType;
  source: "SMS";

  transactionAmount: number;
  totalDeducted: number | null;
  amount: number;

  serviceCharge: number;
  vat: number;
  disasterRecovery: number;

  accountNumber: string | null;
  toAccountNumber: string | null;
  recipient: string | null;

  balanceAfter: number | null;
  transactedAt: string | null;

  transactionNumber: string | null;
  referenceId: string | null;
  receiptUrl: string | null;
}

const parseMoney = (value: string | undefined): number | null => {
  if (!value) return null;

  const amount = Number(value.replace(/,/g, ""));

  return Number.isFinite(amount) ? amount : null;
};

const extractMoney = (
  pattern: RegExp,
  message: string
): number | null => {
  const match = message.match(pattern);
  return parseMoney(match?.[1]);
};

const extractAccountNumber = (message: string): string | null => {
  const match = message.match(
    /your\s+account\s+([0-9x*]+)/i
  );

  if (!match) return null;

  // Preserve only the visible trailing digits of the masked account.
  const digits = match[1].replace(/\D/g, "");

  return digits.length > 0 ? digits.slice(-4) : null;
};

const extractTransactionDate = (
  message: string
): string | null => {
  const match = message.match(
    /\bon\s+(\d{1,2}-[A-Za-z]{3}-\d{4})\b/i
  );

  if (!match) return null;

  const dateMatch = match[1].match(
    /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/i
  );

  if (!dateMatch) return null;

  const [, day, monthText, year] = dateMatch;

  const months: Record<string, string> = {
    jan: "01",
    feb: "02",
    mar: "03",
    apr: "04",
    may: "05",
    jun: "06",
    jul: "07",
    aug: "08",
    sep: "09",
    oct: "10",
    nov: "11",
    dec: "12",
  };

  const month = months[monthText.toLowerCase()];

  if (!month) return null;

  const normalizedDay = day.padStart(2, "0");
  const isoDate = `${year}-${month}-${normalizedDay}`;

  // Validate the calendar date before returning it.
  const parsedDate = new Date(`${isoDate}T00:00:00Z`);

  if (
    Number.isNaN(parsedDate.getTime()) ||
    parsedDate.toISOString().slice(0, 10) !== isoDate
  ) {
    return null;
  }

  // Zemen SMS provides a date but no transaction time.
  // Use midnight as a placeholder, with Ethiopia's UTC+03:00 offset.
  return `${isoDate}T00:00:00+03:00`;
};

const extractReferenceId = (message: string): string | null => {
  const match = message.match(
    /\bwith\s+reference\s+([A-Z0-9]+)/i
  );

  return match?.[1] ?? null;
};

const extractReceiptUrl = (message: string): string | null => {
  const match = message.match(
    /https?:\/\/share\.zemenbank\.com\/rt\/[^\s<>"']+/i
  );

  return match?.[0]?.replace(/[.,;]+$/, "") ?? null;
};

const extractDestination = (
  message: string
): { accountNumber: string | null; recipient: string | null } => {
  const match = message.match(
    /\bto\s+telebirr\s+wallet\s+(\d{6,})\b/i
  );

  if (!match) {
    return {
      accountNumber: null,
      recipient: null,
    };
  }

  return {
    accountNumber: match[1],
    recipient: "Telebirr wallet",
  };
};

export const parseZemenSms = (
  rawMessage: string
): ParsedZemenTransaction | null => {
  if (!rawMessage?.trim()) return null;

  const message = rawMessage
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Avoid parsing unrelated SMS messages.
  if (!/Thank you for banking with Zemen Bank/i.test(message)) {
    return null;
  }

  const transactionMatch = message.match(
    /\byour\s+account\s+[0-9x*]+\s+has\s+been\s+(credited|debited)\s+with\s+ETB\s*([\d,]+(?:\.\d+)?)/i
  );

  if (!transactionMatch) return null;

  const [, transactionDirection, amountText] = transactionMatch;
  const transactionAmount = parseMoney(amountText);

  if (transactionAmount === null) return null;

  const direction = transactionDirection.toLowerCase();

  const isCredit = direction === "credited";
  const isDebit = direction === "debited";

  const balanceAfter = extractMoney(
    /\bYour\s+Current\s+Balance\s+is\s+ETB\s*([\d,]+(?:\.\d+)?)/i,
    message
  );

  const accountNumber = extractAccountNumber(message);
  const transactedAt = extractTransactionDate(message);
  const referenceId = extractReferenceId(message);
  const receiptUrl = extractReceiptUrl(message);

  const destination = isDebit
    ? extractDestination(message)
    : { accountNumber: null, recipient: null };

  // An outgoing wallet transfer is represented as TRANSFER,
  // rather than an ordinary EXPENSE.
  const type: ZemenTransactionType = isCredit
    ? "INCOME"
    : destination.accountNumber
      ? "TRANSFER"
      : "EXPENSE";

  return {
    provider: "ZEMEN",
    type,
    source: "SMS",

    transactionAmount,
    totalDeducted: isDebit ? transactionAmount : null,
    amount: transactionAmount,

    // These SMS formats do not disclose separate transaction fees.
    serviceCharge: 0,
    vat: 0,
    disasterRecovery: 0,

    accountNumber,
    toAccountNumber: destination.accountNumber,
    recipient: destination.recipient,

    balanceAfter,
    transactedAt,

    // The bank's reference ID is kept separate from its receipt URL.
    transactionNumber: referenceId,
    referenceId,
    receiptUrl,
  };
};
