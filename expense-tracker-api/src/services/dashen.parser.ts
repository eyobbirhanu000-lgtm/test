export type DashenTransactionType = "INCOME" | "EXPENSE";

export interface ParsedDashenTransaction {
  provider: "DASHEN";
  type: DashenTransactionType;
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


export const parseDashenSMS = (
  sms: string
): ParsedDashenTransaction | null => {
  const message = sms.trim();

  // Check whether this is a Dashen Bank SMS
  if (!/Dashen Bank/i.test(message)) {
    return null;
  }

  // Determine transaction type
  const isCredit = /account .*? is credited with/i.test(message);
  const isDebit = /account .*? is debited with/i.test(message);

  if (!isCredit && !isDebit) {
    return null;
  }

  // Extract transaction amount
  const amountMatch = message.match(
    /(?:credited|debited) with ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  if (!amountMatch) {
    return null;
  }

  const transactionAmount = Number(
    amountMatch[1].replace(/,/g, "")
  );

  // Extract account number
  const accountMatch = message.match(
    /account\s+['"]?([^'"]+)['"]?\s+is\s+(?:credited|debited)/i
  );

  const accountNumber = accountMatch?.[1]?.trim() ?? null;

  // Extract balance
  const balanceMatch = message.match(
    /current balance is ETB\s*([\d,]+(?:\.\d{1,2})?)/i
  );

  const balanceAfter = balanceMatch
    ? Number(balanceMatch[1].replace(/,/g, ""))
    : null;

  // Extract transaction date and time
  const dateMatch = message.match(
    /on\s+(\d{2}\/\d{2}\/\d{4})\s+at\s+(\d{1,2}:\d{2}:\d{2}\s*[AP]M)/i
  );

  let transactedAt: string | null = null;

  if (dateMatch) {
    const [, date, time] = dateMatch;

    const [day, month, year] = date.split("/");
    const normalizedTime = time.replace(/\s+/g, " ").trim();

    const parsedDate = new Date(
      `${year}-${month}-${day} ${normalizedTime}`
    );

    if (!Number.isNaN(parsedDate.getTime())) {
      transactedAt = parsedDate.toISOString();
    }
  }

  return {
    provider: "DASHEN",
    type: isCredit ? "INCOME" : "EXPENSE",
    source: "SMS",

    transactionAmount,
    totalDeducted: 0,
    amount: transactionAmount,

    serviceCharge: 0,
    vat: 0,

    accountNumber,
    toAccountNumber: null,
    disasterRecovery: 0,
    recipient: null,

    description: isCredit
      ? "Dashen Bank account credited"
      : "Dashen Bank account debited",

    balanceAfter,
    transactedAt,

    transactionNumber: null,
    receiptUrl: null,
  };
};