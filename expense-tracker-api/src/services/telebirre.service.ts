
export type TelebirrTransactionType = "INCOME" | "EXPENSE";

export interface ParsedTelebirrTransaction {
  provider: "TELEBIRR";
  type: TelebirrTransactionType;
  source: string | null;
  transactionAmount: number;
  totalDeducted: number;
  amount: number;
  serviceCharge: number;
  vat: number;
  accountNumber: string | null;
  toAccountNumber: string | null;
  recipient: string | null;
  disasterRecovery: number;
  description: string | null;
  balanceAfter: number | null;
  transactedAt: string | null;
  transactionNumber: string | null;
  receiptUrl: string | null;
}

// --------------------------------------------------
// HELPERS
// --------------------------------------------------

const normalize = (message: string): string =>
  message.replace(/\s+/g, " ").trim();

const toAmount = (value?: string | null): number => {
  if (!value) return 0;

  const amount = Number(value.replace(/,/g, ""));
  return Number.isFinite(amount) ? amount : 0;
};

const getAmount = (
  message: string,
  pattern: RegExp
): number | null => {
  const match = message.match(pattern);
  return match?.[1] ? toAmount(match[1]) : null;
};

const getDate = (message: string): string | null => {
  const patterns = [
    /\b\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}\b/,
    /\b\d{2}\/\d{2}\/\d{4}\s+\d{2}:\d{2}:\d{2}\b/,
    /\b\d{2}-\d{2}-\d{4}\s+\d{2}:\d{2}:\d{2}\b/,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match) return match[0];
  }

  return null;
};

const getTransactionNumber = (
  message: string
): string | null => {
  const patterns = [
    /transaction number\s*(?:is)?\s*([A-Z0-9]+)/i,
    /by transaction number\s+([A-Z0-9]+)/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match?.[1]) return match[1].trim();
  }

  return null;
};

const getBalance = (message: string): number | null => {
  const patterns = [
    /current\s+(?:e-money\s+)?(?:account\s+)?balance\s+is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i,
    /current balance\s*[:\-]?\s*ETB\s*([\d,]+(?:\.\d{1,2})?)/i,
  ];

  for (const pattern of patterns) {
    const amount = getAmount(message, pattern);
    if (amount !== null) return amount;
  }

  return null;
};

const getAccountNumber = (message: string): string | null => {
  const patterns = [
    /your telebirr account\s+(\d{9,15})/i,
    /to your telebirr account\s+(\d{9,15})/i,
    /your account\s+(\d{9,15})/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);

    if (match?.[1]) {
      const accountNumber = match[1];

      // Remove Ethiopia's country code (251).
      return accountNumber.startsWith("251")
        ? accountNumber.slice(3)
        : accountNumber;
    }
  }

  return null;
};

const getReceiptUrl = (
  message: string,
  transactionNumber?: string | null
): string | null => {
  const match = message.match(
    /https?:\/\/[^\s]+\/receipt\/[A-Z0-9]+/i
  );

  if (match?.[0]) {
    return match[0].replace(/[.,]+$/, "");
  }

  if (transactionNumber) {
    return `https://transactioninfo.ethiotelecom.et/receipt/${transactionNumber}`;
  }

  return null;
};

const getGreetingName = (message: string): string | null => {
  const match = message.match(/^Dear\s+([^,.]+)[,\s]/i);
  return match?.[1]?.trim() ?? null;
};

const getServiceCharge = (message: string): number =>
  getAmount(
    message,
    /service fee\s+is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  ) ?? 0;

const getVat = (message: string): number =>
  getAmount(
    message,
    /VAT\s+(?:on\s+the\s+service\s+fee\s+)?is\s+ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  ) ?? 0;

const getDisasterRecovery = (message: string): number =>
  getAmount(
    message,
    /disaster recovery(?:\s+contribution)?\s*(?:is|of)?\s*ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  ) ?? 0;

// --------------------------------------------------
// MAIN TELEBIRR PARSER
// --------------------------------------------------

export const parseTelebirrSms = (
  rawMessage: string
): ParsedTelebirrTransaction | null => {
  if (!rawMessage?.trim()) return null;

  const message = normalize(rawMessage);

  if (!/telebirr|ethio telecom/i.test(message)) {
    return null;
  }

  const greetingName = getGreetingName(message);
  const transactionNumber = getTransactionNumber(message);
  const transactedAt = getDate(message);
  const accountNumber = getAccountNumber(message);
  const balanceAfter = getBalance(message);
  const receiptUrl = getReceiptUrl(message, transactionNumber);

  // --------------------------------------------------
  // 1. Incoming: Telebirr agent credit
  // --------------------------------------------------

  const agentMatch = message.match(
    /your telebirr account\s+(\d{9,15})\s+has been credited with ETB\s*([\d,]+(?:\.\d{1,2})?)\s+on\s+(.+?)\s+via\s+(.+?)\.\s*your transaction number/i
  );

  if (agentMatch) {
    const amount = toAmount(agentMatch[2]);
    const sender = agentMatch[4].trim();

    return {
      provider: "TELEBIRR",
      type: "INCOME",
      source: "SMS",
      transactionAmount: amount,
      totalDeducted: 0,
      amount,
      serviceCharge: 0,
      vat: 0,
      accountNumber: getAccountNumber(message),
      toAccountNumber: null,
      recipient: greetingName,
      disasterRecovery: 0,
      description: `Received via ${sender}`,
      balanceAfter,
      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 2. Incoming: Bank-to-Telebirr transfer
  // --------------------------------------------------

  const bankReceivedMatch = message.match(
    /you have received ETB\s*([\d,]+(?:\.\d{1,2})?)\s+by transaction number\s+([A-Z0-9]+)\s+on\s+(.+?)\s+from\s+(.+?)\s+to your telebirr account\s+(\d{9,15})\s*-\s*(.+?)(?:\.\s*your current balance|$)/i
  );

  if (bankReceivedMatch) {
    const amount = toAmount(bankReceivedMatch[1]);
    const sender = bankReceivedMatch[4].trim();
    const recipient = bankReceivedMatch[6].trim();

    return {
      provider: "TELEBIRR",
      type: "INCOME",
      source: "SMS",
      transactionAmount: amount,
      totalDeducted: 0,
      amount,
      serviceCharge: 0,
      vat: 0,
      accountNumber: getAccountNumber(message),
      toAccountNumber: null,
      recipient,
      disasterRecovery: 0,
      description: `Received from ${sender}`,
      balanceAfter,
      transactedAt,
      transactionNumber: bankReceivedMatch[2],
      receiptUrl: getReceiptUrl(message, bankReceivedMatch[2]),
    };
  }

  // --------------------------------------------------
  // 3. Incoming: Telebirr user-to-user transfer
  // --------------------------------------------------

  const userReceivedMatch = message.match(
    /you have received ETB\s*([\d,]+(?:\.\d{1,2})?)\s+from\s+(.+?)\s*\(([^)]+)\)\s+on\s+(.+?)(?:\.\s*your transaction number|$)/i
  );

  if (userReceivedMatch) {
    const amount = toAmount(userReceivedMatch[1]);
    const sender = userReceivedMatch[2].trim();
    const senderAccount = userReceivedMatch[3].trim();

    return {
      provider: "TELEBIRR",
      type: "INCOME",
      source: "SMS",
      transactionAmount: amount,
      totalDeducted: 0,
      amount,
      serviceCharge: 0,
      vat: 0,
      accountNumber,
      toAccountNumber: senderAccount,
      recipient: sender,
      disasterRecovery: 0,
      description: `Received from ${sender}`,
      balanceAfter,
      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 4. Outgoing: Telebirr transfer
  // IMPORTANT: EXPENSE allows your controller to
  // identify and pair it with a matching INCOME SMS.
  // --------------------------------------------------

  const transferMatch = message.match(
    /you have transferred ETB\s*([\d,]+(?:\.\d{1,2})?)\s+to\s+(.+?)\s+\(([^)]+)\)\s+on\s+(.+?)(?:\.\s*your transaction number|$)/i
  );

  if (transferMatch) {
    const amount = toAmount(transferMatch[1]);
    const recipient = transferMatch[2].trim();
    const recipientAccount = transferMatch[3].trim();

    const serviceCharge = getServiceCharge(message);
    const vat = getVat(message);
    const disasterRecovery = getDisasterRecovery(message);

    const totalDeducted =
      amount + serviceCharge + vat + disasterRecovery;

    return {
      provider: "TELEBIRR",
      type: "EXPENSE",
      source: "SMS",
      transactionAmount: amount,
      totalDeducted,
      amount,
      serviceCharge,
      vat,
      accountNumber,
      toAccountNumber: recipientAccount,
      recipient,
      disasterRecovery,
      description: `Transfer to ${recipient}`,
      balanceAfter,
      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  // --------------------------------------------------
  // 5. Outgoing: Internet package / service purchase
  // --------------------------------------------------

  const packageMatch = message.match(
    /you have paid ETB\s*([\d,]+(?:\.\d{1,2})?)\s+for\s+(.+?)\s+purchase made for\s+(\d{6,15})\s+on\s+(.+?)(?:\.\s*your transaction number|$)/i
  );

  if (packageMatch) {
    const amount = toAmount(packageMatch[1]);
    const packageName = packageMatch[2].trim();
    const targetNumber = packageMatch[3].trim();

    const serviceCharge = getServiceCharge(message);
    const vat = getVat(message);
    const disasterRecovery = getDisasterRecovery(message);

    const totalDeducted =
      amount + serviceCharge + vat + disasterRecovery;

    return {
      provider: "TELEBIRR",
      type: "EXPENSE",
      source: "SMS",
      transactionAmount: amount,
      totalDeducted,
      amount,
      serviceCharge,
      vat,
      accountNumber,
      toAccountNumber: targetNumber,
      recipient: packageName,
      disasterRecovery,
      description: `Purchase: ${packageName}`,
      balanceAfter,
      transactedAt,
      transactionNumber,
      receiptUrl,
    };
  }

  return null;
};
