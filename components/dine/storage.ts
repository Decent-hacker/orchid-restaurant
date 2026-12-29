/** Browser storage that never breaks the page when it is blocked or full. */
export const KEYS = {
  guest: "orchid.guest.v1",
  cart: "orchid.cart.v1",
  loyalty: "orchid.loyalty.v1",
  order: "orchid.order.v1",
  phone: "orchid.phone.v1",
  waiting: "orchid.waiting.v1",
} as const;

/**
 * A page that staff open from the floor plan belongs to one table. It keeps that table's seat and basket apart from
 * the others, so one tablet can look after the whole room.
 */
export const fromDesk = () => new URLSearchParams(window.location.search).get("desk") === "1";
const place = (key: string) => (fromDesk() ? `${key}.table-${Number(new URLSearchParams(window.location.search).get("table"))}` : key);

export function readStored<T>(key: string): T | null {
  try {
    const value = localStorage.getItem(place(key));
    return value ? (JSON.parse(value) as T) : null;
  } catch {
    return null;
  }
}

export function store(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(place(key));
    else localStorage.setItem(place(key), JSON.stringify(value));
  } catch {
    // Private browsing: the page still works, but nothing is remembered.
  }
}

/** The rewards code is stored as plain text, as earlier versions did. */
export function readText(key: string) {
  try {
    return localStorage.getItem(place(key));
  } catch {
    return null;
  }
}
export function storeText(key: string, value: string) {
  try {
    localStorage.setItem(place(key), value);
  } catch {
    // As above.
  }
}

export interface TableCode {
  table: number;
  code: string;
}
const TABLE_CODE = "orchid.table.v1";
const DAY = 24 * 60 * 60 * 1000;

/**
 * Takes the code out of a scanned table link. It then leaves the address bar, so a guest who shares the menu
 * with a friend does not share the table.
 */
export function takeTableCode(table: number): TableCode | null {
  const code = window.location.hash.slice(1);
  if (!/^[A-Za-z0-9]{8}$/.test(code)) return null;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return { table, code };
}

/** Kept for this browser tab only and for one day, so a reload at the table does not ask for a new scan. */
export function keepTableCode(value: TableCode | null) {
  try {
    if (value) sessionStorage.setItem(TABLE_CODE, JSON.stringify({ ...value, at: Date.now() }));
    else sessionStorage.removeItem(TABLE_CODE);
  } catch {
    // The guest can scan again.
  }
}
export function keptTableCode(): TableCode | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(TABLE_CODE) ?? "null") as (TableCode & { at: number }) | null;
    return kept && Date.now() - kept.at < DAY ? { table: kept.table, code: kept.code } : null;
  } catch {
    return null;
  }
}
