import { ParsedSMSTransaction } from "./types";

export const parseCBESMS = (
  message: string
): ParsedSMSTransaction | null => {
  const amountMatch = message.match(
    /transferred ETB([\d,]+\.\d{2})/
  );

  const fromAccountMatch = message.match(
    /from account ([\d*]+)/
  );

  const toAccountMatch = message.match(
    /to account ([\d*]+)/
  );

  const recipientMatch = message.match(
    /to account [\d*]+ \(([^)]+)\)/
  );

  const balanceMatch = message.match(
    /current balance is ETB([\d,]+\.\d{2})/
  );

  const serviceChargeMatch = message.match(
    /Service charge of ETB\s*([\d,]+\.\d{2})/
  );

  const vatMatch = message.match(
    /VAT\(15%\) of ETB([\d,]+\.\d{2})/
  );

  const disasterRecoveryMatch = message.match(
    /Disaster Recovery\(5%\) of ([\d,]+\.\d{2})/
  );

  const totalMatch = message.match(
    /with total of ETB([\d,]+\.\d{2})/
  );

  if (
    !amountMatch ||
    !fromAccountMatch ||
    !toAccountMatch ||
    !balanceMatch
  ) {
    return null;
  }

  return {
    bank: "CBE",

    type: "TRANSFER",

    amount: amountMatch[1].replace(/,/g, ""),

    accountNumberMasked: fromAccountMatch[1],

    toAccountNumberMasked: toAccountMatch[1],

    recipientName: recipientMatch?.[1],

    balanceAfter: balanceMatch[1].replace(/,/g, ""),

    serviceCharge:
      serviceChargeMatch?.[1].replace(/,/g, ""),

    vat:
      vatMatch?.[1].replace(/,/g, ""),

    disasterRecovery:
      disasterRecoveryMatch?.[1].replace(/,/g, ""),

    totalAmount:
      totalMatch?.[1].replace(/,/g, ""),

    rawMessage: message,
  };
};