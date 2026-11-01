
export type TelebirrTransactionType = "INCOME" | "EXPENSE";


export interface ParsedTelebirrTransaction {
  provider: "TELEBIRR";
  type: TelebirrTransactionType;
  source: "SMS";

  transactionAmount: number;
  totalDeducted: number | null;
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

const extractTransactionNumber = (
  message: string
): string | null => {
  const patterns = [
    /by transaction number\s+([A-Z0-9]+)/i,
    /Your transaction number is\s+([A-Z0-9]+)/i,
    /transaction number\s+([A-Z0-9]+)/i,
  ];

  for (const pattern of patterns) {
    const match = message.match(pattern);
    if (match) return match[1].toUpperCase();
  }

  return null;
};

const extractReceiptUrl = (
  message: string,
  transactionNumber: string | null
): string | null => {
  const match = message.match(
    /https?:\/\/transactioninfo\.ethiotelecom\.et\/receipt\/([A-Z0-9]+)/i
  );

  // Prefer the actual URL included in the SMS.
  if (match) {
    return match[0].replace(/[.,;]+$/, "");
  }

  // Construct the receipt URL using the observed Telebirr format.
  // Confirm this pattern for each transaction type before relying on it.
  if (transactionNumber) {
    return `https://transactioninfo.ethiotelecom.et/receipt/${transactionNumber}`;
  }

  return null;
};


const extractAccountNumber = (
  message: string
): string | null => {
  const match = message.match(
    /to your telebirr Account\s+([+\d]+)/i
  );

  return match?.[1].slice(3) ?? null;
};

const extractRecipient = (
  message: string
): string | null => {
  const patterns = [
    /from\s+(.+?)\s*\(([^)]*)\)\s+on\s+\d{2}\/\d{2}\/\d{4}/i,
    /transferred\s+ETB\s*[\d,]+(?:\.\d+)?\s+to\s+(.+?)\s*\(([^)]*)\)\s+on\s+\d{2}\/\d{2}\/\d{4}/i,
  ];

  // Outgoing transfer recipient.
  const outgoing = message.match(patterns[1]);

  if (outgoing) {
    return outgoing[1].trim();
  }

  // Incoming sender.
  const incoming = message.match(patterns[0]);

  if (incoming) {
    return incoming[1].trim();
  }

  return null;
};

const extractCounterpartyNumber = (
  message: string,
  type: TelebirrTransactionType
): string | null => {
  const match = message.match(
    /\((\+?\d[\d* ]{4,})\)/
  );

  if (match) {
    // Preserve the displayed number, including masking.
    return match[1].replace(/\s+/g, "");
  }

  if (type === "INCOME") {
    return null;
  }

  return null;
};

const extractTransactionDate = (
  message: string
): string | null => {
  // Format 1: 2026-10-22 17:10:07
  const isoMatch = message.match(
    /on\s+(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/i
  );

  if (isoMatch) {
    const [, year, month, day, hour, minute, second] =
      isoMatch;

    return `${year}-${month}-${day}T${hour}:${minute}:${second}+03:00`;
  }

  // Format 2: 22/10/2026 17:10:07
  // Telebirr examples use DD/MM/YYYY.
  const localMatch = message.match(
    /on\s+(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/i
  );

  if (localMatch) {
    const [, day, month, year, hour, minute, second] =
      localMatch;

    return `${year}-${month}-${day}T${hour}:${minute}:${second}+03:00`;
  }

  return null;
};


export const parseTelebirrSms = (
  message: string
): ParsedTelebirrTransaction | null => {
  const text = message
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!/Thank you for using telebirr/i.test(text)) {
    return null;
  }

  let type: TelebirrTransactionType;
  let transactionAmount: number | null;
  let description: string | null = null;
  let recipient: string | null = null;
  let toAccountNumber: string | null = null;

  const receivedMatch = text.match(
    /You have received\s+ETB\s*([\d,]+(?:\.\d+)?)/i
  );

  const transferredMatch = text.match(
    /You have transferred\s+ETB\s*([\d,]+(?:\.\d+)?)/i
  );

  const paidMatch = text.match(
    /You have paid\s+ETB\s*([\d,]+(?:\.\d+)?)\s+for\s+(.+?)\s+purchase made for\s+([+\d]+)\s+on\s+/i
  );

  if (transferredMatch) {
    type = "EXPENSE";
    transactionAmount = parseMoney(transferredMatch[1]);

    const transferDetails = text.match(
      /You have transferred\s+ETB\s*[\d,]+(?:\.\d+)?\s+to\s+(.+?)\s*\(([^)]*)\)\s+on\s+/i
    );

    if (transferDetails) {
      recipient = transferDetails[1].trim();
      toAccountNumber = transferDetails[2]
        .trim()
        .replace(/\s+/g, "");
    }
  } else if (paidMatch) {
    type = "EXPENSE";
    transactionAmount = parseMoney(paidMatch[1]);
    description = paidMatch[2].trim();
    recipient = description;
    toAccountNumber = paidMatch[3];
  } else if (receivedMatch) {
    type = "INCOME";
    transactionAmount = parseMoney(receivedMatch[1]);

    const incomingDetails = text.match(
      /You have received\s+ETB\s*[\d,]+(?:\.\d+)?\s+from\s+(.+?)\s*\(([^)]*)\)\s+on\s+/i
    );

    if (incomingDetails) {
      recipient = incomingDetails[1].trim();
      toAccountNumber = incomingDetails[2]
        .trim()
        .replace(/\s+/g, "");
    }
  } else {
    return null;
  }

  if (transactionAmount === null) return null;

  const serviceCharge =
    extractMoney(
      /The service fee is\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  const vat =
    extractMoney(
      /15%\s*VAT on the service fee is\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
      text
    ) ?? 0;

  const balanceAfter = extractMoney(
    /current (?:E-Money Account )?balance is\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
    text
  );

  const transactionNumber = extractTransactionNumber(text);

  const totalDeducted =
    type === "EXPENSE"
      ? extractMoney(
          /(?:total deducted|total of)\s*ETB\s*([\d,]+(?:\.\d+)?)/i,
          text
        ) ?? transactionAmount + serviceCharge + vat
      : null;

  const accountNumber = extractAccountNumber(text);

  return {
    provider: "TELEBIRR",
    type,
    source: "SMS",

    transactionAmount,
    totalDeducted,
    amount:
      type === "EXPENSE"
        ? totalDeducted!
        : transactionAmount,

    serviceCharge,
    vat,
    disasterRecovery: 0,

    accountNumber,
    toAccountNumber,
    recipient,
    description,

    balanceAfter,
    transactedAt: extractTransactionDate(text),

    transactionNumber,
    receiptUrl: extractReceiptUrl(text, transactionNumber),
  };
};
