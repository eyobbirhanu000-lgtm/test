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
    return parseTelebirrSms(message);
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


const sender = "boa";
const message = `Dear Rodas, your account 1*****81 was debited with ETB 13,058.00. Available Balance: ETB 48.50.
Receipt: https://cs.bankofabyssinia.com/slip/?trx=FT26296Y2QS698381
Feedback: https://cs.bankofabyssinia.com/cs/?trx=DFT26296Y2QS6
Link your Fayda: https://cs.bankofabyssinia.com/fayda_connect 
For help, call 8397 (24/7 Toll-Free). Bank of Abyssinia.`

parseBankSMS(message,sender);

export type ParsedBankSMS = NonNullable<
  ReturnType<typeof parseBankSMS>
>

