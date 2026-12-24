
export type TelebirrTransactionType = "INCOME" | "EXPENSE" | "TRANSFER";

export interface ParsedTelebirrTransaction {
  provider: "TELEBIRR";
  type: TelebirrTransactionType;

  source: string | null;
  sender: string | null;
  recipient: string | null;

  transactionAmount: number;
  totalDeducted: number;
  amount: number;

  serviceCharge: number;
  vat: number;
  disasterRecovery: number;

  accountNumber: string | null;
  toAccountNumber: string | null;

  description: string | null;
  balanceAfter: number | null;

  transactedAt: string | null;
  transactionNumber: string | null;
  receiptUrl: string | null;
}

const clean = (value: string) =>
  value.replace(/\s+/g, " ").trim();

const parseAmount = (value?: string | null): number => {
  if (!value) return 0;

  const parsed = Number(value.replace(/,/g, "").trim());
  return Number.isFinite(parsed) ? parsed : 0;
};

const extractAmount = (pattern: RegExp, message: string): number | null => {
  const match = message.match(pattern);
  return match?.[1] ? parseAmount(match[1]) : null;
};

const extractDate = (message: string): string | null => {
  const patterns = [
    // 2026-10-29 09:25:09
    /\b(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})\b/i,

    // 24/12/2026 09:37:33
    /\b(\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2})\b/i,

    // 24-12-2026 09:37:33
    /\b(\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}:\d{2})\b/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
};

const extractTransactionNumber = (message: string): string | null => {
  const patterns = [
    /transaction number\s*(?:is|:)?\s*([A-Z0-9]+)/i,
    /transaction\s*(?:id|reference|ref)\s*(?:is|:)?\s*([A-Z0-9]+)/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match?.[1]) return match[1].trim();
  }

  return null;
};

const extractBalance = (message: string): number | null => {
  const patterns = [
    /current\s+(?:e-money\s+)?(?:account\s+)?balance\s+is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i,
    /current balance\s*[:\-]?\s*ETB\s*([\d,]+(?:\.\d{1,2})?)/i,
    /balance\s+is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];

  for (const pattern of patterns) {
    const value = extractAmount(pattern, message);
    if (value !== null) return value;
  }

  return null;
};

const extractAccountNumber = (message: string): string | null => {
  const patterns = [
    /your telebirr account\s+(\d{9,15})/i,
    /your telebirr account\s+(\d{3,15})/i,
    /to your telebirr account\s+(\d{9,15})/i,
    /your account\s+(\d{9,15})/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match?.[1]) return match[1];
  }

  return null;
};

const extractReceiptUrl = (message: string): string | null => {
  const match = message.match(
    /(https?:\/\/[^\s]+\/receipt\/[A-Z0-9]+)/i
  );

  return match?.[1]?.replace(/[.,]+$/, "") ?? null;
};

const extractGreetingName = (message: string): string | null => {
  const match = message.match(/^Dear\s+([^,.\n]+)[,\s]/i);
  return match?.[1]?.trim() ?? null;
};

const extractFee = (message: string, pattern: RegExp): number => {
  return extractAmount(pattern, message) ?? 0;
};

export const parseTelebirrSms = (
  rawMessage: string
): ParsedTelebirrTransaction | null => {
  if (!rawMessage?.trim()) return null;

  const message = clean(rawMessage);

  const isTelebirrMessage =
    /telebirr|ethio telecom/i.test(message);

  if (!isTelebirrMessage) return null;

  // Common transaction details
  const transactionNumber = extractTransactionNumber(message);
  const transactedAt = extractDate(message);
  const accountNumber = extractAccountNumber(message);
  const balanceAfter = extractBalance(message);
  const receiptUrl = extractReceiptUrl(message);

  const serviceCharge = extractFee(
    message,
    /service fee\s+is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  const vat = extractFee(
    message,
    /(?:15%\s+)?VAT\s+(?:on\s+the\s+service\s+fee\s+)?is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  const disasterRecovery = extractFee(
    message,
    /disaster recovery(?:\s+contribution)?\s*(?:is|of)?\s*ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  // --------------------------------------------------
  // 1. Incoming money: newer Telebirr agent format
  // Example:
  // Your telebirr account ... has been credited with ETB 200
  // --------------------------------------------------

  const creditedMatch = message.match(
    /your telebirr account\s+(\d{9,15})\s+has been credited with ETB\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+(.+?)\s+via\s+(.+?)\.\s*(?:your transaction number|$)/i
  );

  if (creditedMatch) {
    const userAccount = creditedMatch[1];
    const amount = parseAmount(creditedMatch[2]);
    const sender = creditedMatch[4].trim();

    return {
      provider: "TELEBIRR",
      type: "INCOME",

      source: sender,
      sender,
      recipient: extractGreetingName(message),

      transactionAmount: amount,
      totalDeducted: 0,
      amount,

      serviceCharge: 0,
      vat: 0,
      disasterRecovery: 0,

      accountNumber: userAccount,
      toAccountNumber: null,

      description: `Money received via ${sender}`,
      balanceAfter,

      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 2. Incoming money: older bank-to-Telebirr format
  // Example:
  // You have received ETB 1,000 by transaction number ...
  // from Commercial Bank of Ethiopia to your telebirr Account ...
  // --------------------------------------------------

  const receivedMatch = message.match(
    /you have received ETB\s*([\d,]+(?:\.\d{1,2})?)\s+by transaction number\s+([A-Z0-9]+)\s+on\s+(.+?)\s+from\s+(.+?)\s+to your telebirr account\s+(\d{9,15})\s*-\s*(.+?)(?:\.\s*your current balance|$)/i
  );

  if (receivedMatch) {
    const amount = parseAmount(receivedMatch[1]);
    const sender = receivedMatch[4].trim();
    const userAccount = receivedMatch[5].trim();
    const recipient = receivedMatch[6].trim();

    return {
      provider: "TELEBIRR",
      type: "INCOME",

      source: sender,
      sender,
      recipient,

      transactionAmount: amount,
      totalDeducted: 0,
      amount,

      serviceCharge: 0,
      vat: 0,
      disasterRecovery: 0,

      accountNumber: userAccount,
      toAccountNumber: null,

      description: `Money received from ${sender}`,
      balanceAfter,

      transactedAt,
      transactionNumber: receivedMatch[2].trim(),
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 3. Outgoing transfer
  // Example:
  // You have transferred ETB 10.00 to ABDULFUAD ABRAR
  // (2519****7787) on ...
  // --------------------------------------------------

  const transferMatch = message.match(
    /you have transferred ETB\s*([\d,]+(?:\.\d{1,2})?)\s+to\s+(.+?)\s+\(([^)]+)\)\s+on\s+(.+?)(?:\.\s*your transaction number|$)/i
  );

  if (transferMatch) {
    const amount = parseAmount(transferMatch[1]);
    const recipient = transferMatch[2].trim();
    const recipientAccount = transferMatch[3].trim();

    const totalDeducted =
      amount + serviceCharge + vat + disasterRecovery;

    return {
      provider: "TELEBIRR",
      type: "TRANSFER",

      source: "My Telebirr account",
      sender: extractGreetingName(message),
      recipient,

      transactionAmount: amount,
      totalDeducted,
      amount,

      serviceCharge,
      vat,
      disasterRecovery,

      accountNumber,
      toAccountNumber: recipientAccount,

      description: `Transfer to ${recipient}`,
      balanceAfter,

      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 4. Package purchase / service payment
  // Example:
  // You have paid ETB 5.00 for package Daily Internet
  // Package 120 MB purchase made for 956288489 on ...
  // --------------------------------------------------

  const packageMatch = message.match(
    /you have paid ETB\s*([\d,]+(?:\.\d{1,2})?)\s+for\s+(.+?)\s+purchase made for\s+(\d{6,15})\s+on\s+(.+?)(?:\.\s*your transaction number|$)/i
  );

  if (packageMatch) {
    const amount = parseAmount(packageMatch[1]);
    const packageName = packageMatch[2].trim();
    const targetNumber = packageMatch[3].trim();

    const totalDeducted =
      amount + serviceCharge + vat + disasterRecovery;

    return {
      provider: "TELEBIRR",
      type: "EXPENSE",

      source: "My Telebirr account",
      sender: extractGreetingName(message),
      recipient: packageName,

      transactionAmount: amount,
      totalDeducted,
      amount,

      serviceCharge,
      vat,
      disasterRecovery,

      accountNumber,
      toAccountNumber: targetNumber,

      description: `Purchase: ${packageName}`,
      balanceAfter,

      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 5. Generic incoming payment fallback
  // --------------------------------------------------

  const genericReceivedMatch = message.match(
    /you have received ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  if (genericReceivedMatch) {
    const amount = parseAmount(genericReceivedMatch[1]);

    return {
      provider: "TELEBIRR",
      type: "INCOME",

      source: null,
      sender: null,
      recipient: extractGreetingName(message),

      transactionAmount: amount,
      totalDeducted: 0,
      amount,

      serviceCharge: 0,
      vat: 0,
      disasterRecovery: 0,

      accountNumber,
      toAccountNumber: null,

      description: "Telebirr money received",
      balanceAfter,

      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // Unknown Telebirr SMS format.
  // Return null instead of creating an incorrect transaction.
  return null;
};
