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
  console.log(normalizedSender)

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
    (normalizedSender.includes("127") ||
    normalizedSender.includes("telebirr") ) &&(
    normalizedMessage.includes("telebirr") ||
    normalizedMessage.includes("ethio telecom"))
  ) {
    const data = parseTelebirrSms(message);
    console.log(data)
    return data
  }

  // Bank of Abyssinia
  if (
    normalizedSender.includes("boa") ||
    normalizedSender.includes("abyssinia") ||
    normalizedMessage.includes("bank of abyssinia")
  ) {
    const data =  parseBoaSms(message);
    console.log(data);
    return data;
  }

  // Zemen Bank
  if (
    normalizedSender.includes("zemen") &&
    normalizedMessage.includes("zemen bank")
  ) {
    const data = parseZemenSms(message);
    console.log(data)
    return data;
  }

  return null;
};



export type ParsedBankSMS = NonNullable<
  ReturnType<typeof parseBankSMS>
>

