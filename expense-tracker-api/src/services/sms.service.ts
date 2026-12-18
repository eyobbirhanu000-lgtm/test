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


const sender = "127";
const message = `Dear Eyob 
You have transferred ETB 2.00 to ASEGEDCH KASA (2519****0201) on 16/12/2026 22:14:56. Your transaction number is DLG0O0Z7PE. The service fee is  ETB 0.87 and  15% VAT on the service fee is ETB 0.13.
 Your current E-Money Account  balance is ETB 12.56. To download your payment information please click this link: https://transactioninfo.ethiotelecom.et/receipt/DLG0O0Z7PE.
Thank you for using telebirr
Ethio telecom`

parseBankSMS(message,sender);

export type ParsedBankSMS = NonNullable<
  ReturnType<typeof parseBankSMS>
>

