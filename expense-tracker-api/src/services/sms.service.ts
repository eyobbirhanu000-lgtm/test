import { parseBoaSms } from "./boa.parser";
import { parseCbeSms } from "./cbe.parser";
import { parseDashenSMS } from "./dashen.parser";
import { parseTelebirrSms } from "./telebirre.service";
import { parseZemenSms } from "./zeman.parser";






export const parseBankSMS = (
  message: string,
  sender?: string
) => {
  const normalizedMessage = message.toLowerCase();
  const normalizedSender = sender?.toLowerCase() ?? "";

  // CBE
  if (
    normalizedSender.includes("cbe") ||
    normalizedMessage.includes("thanks for banking with cbe")
  ) {
    const data =parseCbeSms(message);
    console.log(data)
    return data;
  }

  // Dashen
  if (
    normalizedSender.includes("dashen") ||
    normalizedMessage.includes("dashen bank")
  ) {
    const data =parseDashenSMS(message);
    console.log(data);
    return data;
  }

  // Telebirr
  if (
    normalizedSender.includes("127") ||
    normalizedSender.includes("telebirr") ||
    normalizedMessage.includes("telebirr") ||
    normalizedMessage.includes("ethio telecom")
  ) {
    return parseTelebirrSms(message);
  }

  // Bank of Abyssinia
  if (
    normalizedSender.includes("boa") ||
    normalizedSender.includes("abyssinia") ||
    normalizedMessage.includes("bank of abyssinia")
  ) {
    return parseBoaSms(message);
  }

  // Zemen Bank
  if (
    normalizedSender.includes("zemen") ||
    normalizedMessage.includes("zemen bank")
  ) {
    return parseZemenSms(message);
  }

  return null;
};


// const sender = "dashen";
// const message = "Dear Customer, your account '5021**011' is credited with ETB 405.75 on 29/04/2026 at 05:15:16 PM. Your current balance is ETB 22,039.72.Dashen Bank - Always one step ahead!.Feedback: https://forms.gle/VUEBDtQu2WFg8VBJ9"

// parseBankSMS(message,sender);

export type ParsedBankSMS = NonNullable<
  ReturnType<typeof parseBankSMS>
>;
