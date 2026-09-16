export type ParsedSMSTransaction = {
  bank: "CBE" | "DASHEN" | "UNKNOWN";

  type: "INCOME" | "EXPENSE" | "TRANSFER";

  amount: string;

  accountNumberMasked?: string;

  toAccountNumberMasked?: string;

  recipientName?: string;

  balanceAfter?: string;

  serviceCharge?: string;

  vat?: string;

  disasterRecovery?: string;

  totalAmount?: string;

  transactedAt?: Date;

  referenceId?: string;

  rawMessage: string;
};