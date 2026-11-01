
export type BoaTransactionType = "INCOME" | "EXPENSE";

export interface ParsedBoaTransaction {
  provider: "ABYSSINIA";
  type: BoaTransactionType;
  source: "SMS";

  transactionAmount: number;
  totalDeducted: number | null;
  amount: number;

  serviceCharge: number;
  vat: number;
  disasterRecovery: number;

  accountNumber: string | null;
  toAccountNumber: null;
  recipient: string | null;

  balanceAfter: number | null;
  transactedAt: null;

  transactionNumber: string | null;
  referenceId: string | null;
  receiptUrl: string | null;
}

const parseMoney = (value?: string | null): number | null => {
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

const extractBoaAccount = (message: string): string | null => {
  const match = message.match(
    /your account\s+([0-9*x]+)/i
  );

  if (!match) return null;

  // Return only the visible trailing digits.
  const digits = match[1].replace(/\D/g, "");

  return digits.length >= 2
    ? digits.slice(-2)
    : null;
};

const extractBoaReceiptUrl = (
  message: string
): string | null => {
  const match = message.match(
    /Receipt:\s*(https?:\/\/cs\.bankofabyssinia\.com\/slip\/\?[^\s]+)/i
  );

  return match?.[1]?.replace(/[.,;]+$/, "") ?? null;
};

const extractBoaReceiptReference = (
  receiptUrl: string | null
): string | null => {
  if (!receiptUrl) return null;

  const match = receiptUrl.match(/[?&]trx=([^&]+)/i);
  return match?.[1] ?? null;
};

export const parseBoaSms = (
  message: string
): ParsedBoaTransaction | null => {
  const text = message
    .replace(/\r?\n/g, " ")
    .replace(/\\\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!/Bank of Abyssinia\.?$/i.test(text)) {
    return null;
  }

  const transactionMatch = text.match(
    /your account\s+[0-9*x]+\s+was\s+(credited|debited)\s+with\s+ETB\s*([\d,]+(?:\.\d+)?)/i
  );

  if (!transactionMatch) return null;

  const [, direction, amountText] = transactionMatch;
  const transactionAmount = parseMoney(amountText);

  if (transactionAmount === null) return null;

  const type: BoaTransactionType =
    direction.toLowerCase() === "credited"
      ? "INCOME"
      : "EXPENSE";

  const balanceAfter = extractMoney(
    /Available Balance:\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
    text
  );

  const accountNumber = extractBoaAccount(text);

  const referenceMatch = text.match(
    /\bby Reference\s+([A-Z0-9]+)/i
  );

  const referenceId = referenceMatch?.[1] ?? null;

  const receiptUrl = extractBoaReceiptUrl(text);
  const receiptReference = extractBoaReceiptReference(receiptUrl);

  return {
    provider: "ABYSSINIA",
    type,
    source: "SMS",

    transactionAmount,
    totalDeducted:
      type === "EXPENSE" ? transactionAmount : null,
    amount: transactionAmount,

    serviceCharge: 0,
    vat: 0,
    disasterRecovery: 0,

    accountNumber,
    toAccountNumber: null,
    recipient: null,

    balanceAfter,
    transactedAt: null,

    transactionNumber: receiptReference,
    referenceId,
    receiptUrl,
  };
};
