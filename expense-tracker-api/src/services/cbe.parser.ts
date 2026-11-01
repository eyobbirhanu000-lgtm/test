
export type CbeTransactionType = "EXPENSE" | "INCOME";

export interface ParsedCbeTransaction {
  provider: "CBE";
  type: CbeTransactionType;
  source: "SMS";

  // Original transaction amount before any additional fees
  transactionAmount: number;

  // Explicit total deducted, if the SMS contains it
  totalDeducted: number | null;

  // Individual charges
  serviceCharge: number;
  vat: number;
  disasterRecovery: number;

  // Final amount to record against the account balance
  amount: number;

  // Last visible account digits, when available
  accountNumber: string | null;
  toAccountNumber: string | null;

  recipient: string | null;
  transactionNumber:string| null;
  balanceAfter: number | null;
  receiptUrl: string | null;
}

const parseMoney = (value?: string | null): number | null => {
  if (!value) return null;

  const normalized = value.replace(/,/g, "").trim();
  const amount = Number(normalized);

  if (!normalized || !Number.isFinite(amount) || amount < 0) {
    return null;
  }

  return amount;
};

const extractMoney = (
  pattern: RegExp,
  message: string
): number | null => {
  const match = message.match(pattern);
  return parseMoney(match?.[1]);
};

/**
 * Extracts the last four visible digits from an account number.
 *
 * Example:
 * 100012******3456 -> 3456
 * ****1234         -> 1234
 */
const extractAccountLastDigits = (
  account?: string | null
): string | null => {
  if (!account) return null;

  const digits = account.replace(/\D/g, "");

  return digits.length >= 4 ? digits.slice(-4) : null;
};

/**
 * Extract a URL from the SMS.
 * Prefer URLs that look like receipt links, but don't assume
 * a specific CBE hostname without confirming the real SMS format.
 */
const extractReceiptUrl = (message: string): string | null => {
  const urls =
    message.match(/https?:\/\/[^\s<>"\]]+/gi) ?? [];

  const cleanedUrls = urls.map((url) =>
    url.replace(/[),.;]+$/, "")
  );

  return (
    cleanedUrls.find((url) =>
      /^https?:\/\/mbreciept\.cbe\.com\.et\//i.test(url)
    ) ?? null
  );
};

/**
 * Extract transaction number from the CBE receipt URL.
 *
 * Example:
 * https://mbreciept.cbe.com.et/v2-hfHCxHNAkK6XzLjrex9K
 *
 * Returns:
 * hfHCxHNAkK6XzLjrex9K
 */
const extractTransactionNumber = (
  receiptUrl: string | null
): string | null => {
  if (!receiptUrl) return null;

  try {
    const url = new URL(receiptUrl);

    if (
      url.hostname.toLowerCase() !==
      "mbreciept.cbe.com.et"
    ) {
      return null;
    }

    const match = url.pathname.match(
      /^\/v2-([a-zA-Z0-9]+)\/?$/
    );

    return match?.[1] ?? null;
  } catch {
    return null;
  }
};

/**
 * Extract an account number following a phrase such as:
 * "from account 1000****1234"
 * or "on your account 1000****1234".
 */
const extractAccountNumber = (
  text: string,
  patterns: RegExp[]
): string | null => {
  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match?.[1]) {
      const account = extractAccountLastDigits(match[1]);

      if (account) return account;
    }
  }

  return null;
};

/**
 * Parse a CBE SMS into the transaction fields used by the app.
 *
 * Important:
 * - "successfully transferred" => EXPENSE
 * - "debit transaction"         => EXPENSE
 * - "you have received"         => INCOME
 *
 * This parser does not create TRANSFER transactions.
 */
export const parseCbeSms = (
  message: string
): ParsedCbeTransaction | null => {
  const text = message
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  // Confirm that this is a CBE message.
  if (!/Thanks for Banking with CBE/i.test(text)) {
    return null;
  }

  let type: CbeTransactionType;
  let transactionAmount: number | null = null;

  // Incoming money must be detected as income.
  if (
    /you have received\s+ETB\s*\*?\s*[\d,]+(?:\.\d+)?/i.test(
      text
    )
  ) {
    type = "INCOME";

    transactionAmount = extractMoney(
      /you have received\s+ETB\s*\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    );
  } else if (
    /successfully transferred\s+ETB\s*\*?\s*[\d,]+(?:\.\d+)?/i.test(
      text
    )
  ) {
    // Outgoing transfers are expenses, as requested.
    type = "EXPENSE";

    transactionAmount = extractMoney(
      /successfully transferred\s+ETB\s*\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    );
  } else if (
    /a debit transaction of\s+ETB\s*\*?\s*[\d,]+(?:\.\d+)?/i.test(
      text
    )
  ) {
    // Debit transactions are also expenses.
    type = "EXPENSE";

    transactionAmount = extractMoney(
      /a debit transaction of\s+ETB\s*\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    );
  } else {
    // Unknown CBE SMS format: don't create a transaction.
    return null;
  }

  if (transactionAmount === null) {
    return null;
  }

  // Service charge
  const serviceCharge =
    extractMoney(
      /service charge of\s*ETB\s*\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // VAT (15%), supporting:
  // "VAT (15%) of ETB 1.50"
  // "VAT 15% of ETB 1.50"
  // "VAT (15%) of 1.50"
  const vat =
    extractMoney(
      /VAT\s*\(?\s*15%\s*\)?\s*of\s*(?:ETB\s*)?\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // Disaster Recovery (5%)
  const disasterRecovery =
    extractMoney(
      /Disaster\s+Recovery\s*\(?\s*5%\s*\)?\s*of\s*(?:ETB\s*)?\*?\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // Explicit total deducted, if present.
  const totalDeducted = extractMoney(
    /total(?:\s+of)?\s*ETB\s*\*?\s*([\d,]+(?:\.\d+)?)(?=\s|[,.]|$)/i,
    text
  );

  // Current account balance after the transaction.
  const balanceAfter = extractMoney(
    /your current balance is\s*ETB\s*\*?\s*([\d,]+(?:\.\d+)?)/i,
    text
  );

  // Extract source account details.
  const accountNumber = extractAccountNumber(text, [
    /from account\s+([0-9*xX]+)/i,
    /on your account\s+([0-9*xX]+)/i,
    /your account\s+([0-9*xX]+)/i,
    /account number\s*:?\s*([0-9*xX]+)/i,
  ]);

  // Extract destination account and recipient when present.
  let toAccountNumber: string | null = null;
  let recipient: string | null = null;

  const transferMatch = text.match(
    /from account\s+([0-9*xX]+)\s+to account\s+([0-9*xX]+)\s*\(([^)]+)\)/i
  );

  if (transferMatch) {
    toAccountNumber = extractAccountLastDigits(
      transferMatch[2]
    );

    recipient = transferMatch[3].trim() || null;
  } else {
    // Alternative wording: "to account ...", with an optional
    // recipient name following the account number.
    const destinationMatch = text.match(
      /to account\s+([0-9*xX]+)/i
    );

    if (destinationMatch?.[1]) {
      toAccountNumber = extractAccountLastDigits(
        destinationMatch[1]
      );
    }

    const recipientMatch = text.match(
      /successfully transferred\s+ETB\s*\*?\s*[\d,]+(?:\.\d+)?\s+to\s+(.+?)(?=\s+(?:from account|on your account|your current balance|Service charge|VAT|Disaster Recovery|total of)\b|$)/i
    );

    if (recipientMatch?.[1]) {
      recipient = recipientMatch[1]
        .replace(/[.,;]+$/, "")
        .trim() || null;
    }
  }

  // Prefer the bank-provided total. If it is absent, calculate
  // the estimated deduction from the transaction amount and fees.
  //
  // This fallback assumes the extracted fee values are additional
  // charges and are not already included in transactionAmount.
  const amount =
    type === "INCOME"
      ? transactionAmount
      : totalDeducted ??
        Number(
          (
            transactionAmount +
            serviceCharge +
            vat +
            disasterRecovery
          ).toFixed(2)
        );

  const receiptUrl = extractReceiptUrl(text);

  const transactionNumber =
  extractTransactionNumber(receiptUrl);


  return {
    provider: "CBE",
    type,
    source: "SMS",
    transactionAmount,
    totalDeducted,
    serviceCharge,
    vat,
    disasterRecovery,
    amount,
    accountNumber,
    toAccountNumber,
    recipient,
    balanceAfter,
    transactionNumber:transactionNumber,
    receiptUrl: receiptUrl,
  };
};
