import type { ShareRow } from "./billing";
import type { LineRow } from "./orders";

const WIDTH = 48;
const amount = (paise: number) => `Rs ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const row = (label: string, value: string) => {
  const space = WIDTH - label.length - value.length;
  return space > 0 ? label + " ".repeat(space) + value : `${label}\n${value.padStart(WIDTH)}`;
};
const METHOD: Record<string, string> = {
  cash: "Cash, confirmed by staff",
  razorpay: "Online, verified with the provider",
  split: "Individual payments",
};

/** Plain-text bill or receipt. Prices are the ones stored with the order, not today's menu. */
export function receiptText(input: {
  /** What this paper is not, in one line. */
  note: string;
  number: string | null;
  table: number;
  at: number;
  paid: boolean;
  method: string | null;
  lines: LineRow[];
  tipPaise: number;
  taxPaise: number;
  shares: ShareRow[];
}) {
  const food = input.lines.reduce((sum, line) => sum + line.total_paise, 0);
  const rule = "-".repeat(WIDTH);
  const when = new Date(input.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
  return [
    "ORCHID RESTAURANT",
    "Karma Complex, Ramchandrapur, Bihar Sharif",
    input.note,
    rule,
    input.paid ? `RECEIPT ${input.number}` : "BILL (UNPAID)",
    `Table ${input.table}`,
    `${when} IST`,
    rule,
    ...input.lines.flatMap((line) => [
      row(`${line.quantity} x ${line.name}`, amount(line.total_paise)),
      `    ${line.portion} portion at ${amount(line.unit_price_paise)}${line.spice === "none" ? "" : `, ${line.spice}`}`,
    ]),
    rule,
    row("Food subtotal", amount(food)),
    ...(input.taxPaise ? [row("Tax", amount(input.taxPaise))] : []),
    row("Tip", amount(input.tipPaise)),
    row("TOTAL", amount(food + input.taxPaise + input.tipPaise)),
    ...(input.shares.length
      ? [rule, ...input.shares.map((share) => row(`${share.name} (${share.paid_at ? "paid" : "unpaid"})`, amount(share.amount_paise)))]
      : []),
    rule,
    input.paid ? `Payment: ${METHOD[input.method ?? ""] ?? "Confirmed"}` : "No payment has been collected.",
    "Thank you. Good food is better together.",
    "",
  ].join("\n");
}
