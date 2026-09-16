import { parseCBESMS } from "./cbe.parser";
import { parseDashenSMS } from "./dashen.parser";
import { ParsedSMSTransaction } from "./types";

export const parseBankSMS = (
  message: string,
  sender?: string
): ParsedSMSTransaction | null => {

  // CBE
  if (
    sender?.toLowerCase().includes("cbe") ||
    message.includes("Thanks for Banking with CBE")
  ) {
    return parseCBESMS(message);
  }

  // Dashen
  if (
    sender?.toLowerCase().includes("dashen") ||
    message.includes("Dashen Bank")
  ) {
    return parseDashenSMS(message);
  }

  return null;
};