/**
 * Puts the same dish with the same portion, spice and price on one row, whoever ordered it. Amounts are added up,
 * never worked out again, so the total cannot change.
 */
export function combineLines<T extends { name: string; portion: string; spice: string; quantity: number }>(
  lines: T[],
  unit: (line: T) => number,
  add: (into: T, line: T) => T,
): T[] {
  const byKey = new Map<string, T>();
  for (const line of lines) {
    const key = JSON.stringify([line.name, line.portion, line.spice, unit(line)]);
    const same = byKey.get(key);
    byKey.set(key, same ? { ...add(same, line), quantity: same.quantity + line.quantity } : line);
  }
  return [...byKey.values()];
}
