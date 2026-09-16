import { ParsedSMSTransaction } from "./types";

export const parseDashenSMS = (
  message: string
): ParsedSMSTransaction | null => {
  const accountMatch = message.match(
    /account '([^']+)'/
  );

  const amountMatch = message.match(
    /debited with ETB\s*([\d,]+\.\d{2})/
  );

  const dateMatch = message.match(
    /on (\d{2}\/\d{2}\/\d{4}) at (\d{2}:\d{2}:\d{2}) ([AP]M)/
  );

  const balanceMatch = message.match(
    /current balance is ETB\s*([\d,]+\.\d{2})/
  );

  if (!accountMatch || !amountMatch || !balanceMatch) {
    return null;
  }

  let transactedAt: Date | undefined;

  if (dateMatch) {
    const [, date, time, period] = dateMatch;

    const [day, month, year] = date.split("/");

    transactedAt = new Date(
      `${year}-${month}-${day} ${time} ${period}`
    );
  }

  return {
    bank: "DASHEN",

    type: "EXPENSE",

    amount: amountMatch[1].replace(/,/g, ""),

    accountNumberMasked: accountMatch[1],

    balanceAfter:
      balanceMatch[1].replace(/,/g, ""),

    transactedAt,

    rawMessage: message,
  };
};