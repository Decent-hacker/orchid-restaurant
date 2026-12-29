const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 });
const exactRupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

/** ₹1,165 for whole rupees, ₹333.34 when there are paise. */
export const formatPrice = (value: number) => rupees.format(value);
/** Always two decimals, used for individual shares. */
export const formatRupees = (value: number) => exactRupees.format(value);

export const toRupees = (paise: number) => paise / 100;

/** Splits an amount into equal parts. The first parts carry the leftover paise, so the sum is exact. */
export function splitEvenly(totalPaise: number, count: number): number[] {
  const base = Math.floor(totalPaise / count);
  const leftover = totalPaise - base * count;
  return Array.from({ length: count }, (_, index) => base + (index < leftover ? 1 : 0));
}

/** Splits an amount in proportion to weights, handing leftover paise to the largest remainders. */
export function splitByWeight(totalPaise: number, weights: number[]): number[] {
  const weight = weights.reduce((sum, value) => sum + value, 0);
  if (weight === 0) return splitEvenly(totalPaise, weights.length);
  const parts = weights.map((value) => Math.floor((totalPaise * value) / weight));
  let leftover = totalPaise - parts.reduce((sum, value) => sum + value, 0);
  const order = weights
    .map((value, index) => ({ index, remainder: (totalPaise * value) % weight }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (leftover === 0) break;
    parts[index]! += 1;
    leftover -= 1;
  }
  return parts;
}
