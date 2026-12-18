
export type CbeTransactionType = "EXPENSE" | "INCOME";

export interface ParsedCbeTransaction {
  provider: "CBE";
  type: CbeTransactionType;
  source: "SMS";

  transactionAmount: number;
  totalDeducted: number | null;

  serviceCharge: number;
  vat: number;
  disasterRecovery: number;

  amount: number;

  accountNumber: string | null;
  toAccountNumber: string | null;

  recipient: string | null;
  transactionNumber: string | null;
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
 * Extract last four visible digits.
 *
 * 100012******3456 -> 3456
 * 1********1762    -> 1762
 * 1**1762          -> 1762
 */
const extractAccountLastDigits = (
  account?: string | null
): string | null => {
  if (!account) return null;

  const digits = account.replace(/\D/g, "");

  return digits.length >= 4 ? digits.slice(-4) : null;
};

/**
 * Extract the CBE receipt URL.
 */
const extractReceiptUrl = (message: string): string | null => {
  const urls =
    message.match(/https?:\/\/[^\s<>"\]]+/gi) ?? [];

  const cleanedUrls = urls.map((url) =>
    url.replace(/[),.;]+$/, "")
  );

  return (
    cleanedUrls.find((url) => {
      try {
        return (
          new URL(url).hostname.toLowerCase() ===
          "mbreciept.cbe.com.et"
        );
      } catch {
        return false;
      }
    }) ?? null
  );
};

/**
 * Extract transaction ID from CBE receipt URL.
 *
 * https://mbreciept.cbe.com.et/v2-ABC123
 * Returns ABC123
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
 * Extract account number using multiple patterns.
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
 * Extract recipient name from account parentheses.
 */
const extractRecipientFromAccount = (
  text: string
): string | null => {
  const match = text.match(
    /(?:from|to) account\s+[0-9*xX]+\s*\(([^)]+)\)/i
  );

  return match?.[1]?.trim() || null;
};

/**
 * Parse CBE SMS messages.
 *
 * Supported:
 *
 * 1. You have received ETB ...
 * 2. You have successfully transferred ETB ...
 * 3. You transferred ETB ...
 * 4. You transfered ETB ... (alternative spelling)
 * 5. A debit transaction of ETB ...
 *
 * Business rules:
 * - Received money = INCOME
 * - Outgoing transfers = EXPENSE
 * - Debit transactions = EXPENSE
 */
export const parseCbeSms = (
  message: string
): ParsedCbeTransaction | null => {
  const text = message
    .replace(/\\:/g, ":")
    .replace(/\\\//g, "/")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!text) return null;

  // Confirm CBE message.
  if (!/Thanks for Banking with CBE/i.test(text)) {
    return null;
  }

  let type: CbeTransactionType;
  let transactionAmount: number | null = null;

  // --------------------------------------------------
  // 1. INCOMING TRANSACTION
  // --------------------------------------------------

  const receivedMatch = text.match(
    /you have received\s+ETB\s*([\d,]+(?:\.\d+)?)/i
  );

  if (receivedMatch) {
    type = "INCOME";
    transactionAmount = parseMoney(receivedMatch[1])!;
  }

  // --------------------------------------------------
  // 2. OUTGOING TRANSFER
  // --------------------------------------------------

  else {
    const transferMatch = text.match(
      /(?:you\s+have\s+)?(?:successfully\s+)?transfer(?:red|ed)\s+ETB\s*([\d,]+(?:\.\d+)?)/i
    );

    if (transferMatch) {
      type = "EXPENSE";
      transactionAmount = parseMoney(transferMatch[1])!;
    }

    // --------------------------------------------------
    // 3. DEBIT TRANSACTION
    // --------------------------------------------------

    else {
      const debitMatch = text.match(
        /a debit transaction of\s+ETB\s*([\d,]+(?:\.\d+)?)/i
      );

      if (debitMatch) {
        type = "EXPENSE";
        transactionAmount = parseMoney(debitMatch[1])!;
      } else {
        return null;
      }
    }
  }

  if (transactionAmount === null) {
    return null;
  }

  // --------------------------------------------------
  // 4. SERVICE CHARGE
  // --------------------------------------------------

  const serviceCharge =
    extractMoney(
      /service charge of\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // --------------------------------------------------
  // 5. VAT
  // --------------------------------------------------

  const vat =
    extractMoney(
      /VAT\s*\(?\s*15%\s*\)?\s*of\s*(?:ETB\s*)?([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // --------------------------------------------------
  // 6. DISASTER RECOVERY
  // --------------------------------------------------

  const disasterRecovery =
    extractMoney(
      /Disaster\s+Recovery\s*\(?\s*5%\s*\)?\s*of\s*(?:ETB\s*)?([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  // --------------------------------------------------
  // 7. TOTAL DEDUCTED
  // --------------------------------------------------

  const totalDeducted = extractMoney(
    /total(?:\s+of)?\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
    text
  );

  // --------------------------------------------------
  // 8. BALANCE AFTER TRANSACTION
  // --------------------------------------------------

  const balanceAfter = extractMoney(
    /your current balance is\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
    text
  );

  // --------------------------------------------------
  // 9. ACCOUNT NUMBER EXTRACTION
  // --------------------------------------------------

  let accountNumber: string | null = null;
  let toAccountNumber: string | null = null;

  if (type === "INCOME") {
    /*
     * Incoming:
     *
     * from account 17436 (Sender)
     * to your account 1762
     *
     * The user's account is 1762.
     */

    accountNumber = extractAccountNumber(text, [
      /to your account\s+([0-9*xX]+)/i,
    ]);
  } else {
    /*
     * Outgoing transfer:
     *
     * from account 1762
     * to account 8197
     *
     * accountNumber = 1762
     * toAccountNumber = 8197
     *
     * Debit transaction:
     *
     * on your account 1762
     *
     * accountNumber = 1762
     */

    accountNumber = extractAccountNumber(text, [
      /from account\s+([0-9*xX]+)/i,
      /on your account\s+([0-9*xX]+)/i,
    ]);

    toAccountNumber = extractAccountNumber(text, [
      /to account\s+([0-9*xX]+)/i,
    ]);
  }

  // --------------------------------------------------
  // 10. RECIPIENT


  // --------------------------------------------------

  let recipient: string | null = null;
  

  if (type === "INCOME") {
    // Sender name in received transaction.
    recipient = extractRecipientFromAccount(
      text.replace(
        /from account\s+([0-9*xX]+)/i,
        "from account $1"
      )
    );
  } else {
    // Destination recipient in outgoing transfer.
    const transferRecipientMatch = text.match(
      /to account\s+[0-9*xX]+\s*\(([^)]+)\)/i
    );

    recipient =
      transferRecipientMatch?.[1]?.trim() || null;
  }

  // --------------------------------------------------
  // 11. AMOUNT TO RECORD
  // --------------------------------------------------

  /*
   * Income:
   * Record received transaction amount.
   *
   * Expense:
   * Prefer bank-provided total deducted.
   * Otherwise calculate transaction amount + fees.
   */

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

  // --------------------------------------------------
  // 12. RECEIPT URL AND TRANSACTION NUMBER
  // --------------------------------------------------

  const receiptUrl = extractReceiptUrl(text);

  const transactionNumber =
    extractTransactionNumber(receiptUrl);

  // --------------------------------------------------
  // 13. RETURN PARSED TRANSACTION
  // --------------------------------------------------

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

    transactionNumber,
    balanceAfter,
    receiptUrl,
  };
};
