import type { StaffBooking } from "./booking";
import type { JoinRequest, Portion } from "./types";

/** Later features. Each is off until its name is listed in OPERATIONS_FEATURES. */
export const FEATURES = ["arrival", "waitlist", "preorders", "service", "sharedtable"] as const;
export type Feature = (typeof FEATURES)[number];

/** How long an offered table is kept for a waiting party. */
export const HOLD_MINUTES = 15;
/** Whole minutes left on an offer. Capped, because a phone clock can run behind the server. */
export const holdMinutesLeft = (expiresAt: number, now: number) =>
  Math.min(HOLD_MINUTES, Math.max(0, Math.ceil((expiresAt - now) / 60_000)));
/** How early a guest may check in for a booking. */
export const EARLY_ARRIVAL_MINUTES = 60;

export const OCCASIONS = ["Birthday", "Anniversary", "Family gathering", "Business meal", "Something else"] as const;
export const EXTRA_REQUESTS = ["cutlery", "other"] as const;
export const ISSUE_CATEGORIES = ["Food", "Service", "Bill", "Cleanliness", "Something else"] as const;

export const WAITLIST_CLOSED = "The online waitlist is closed. Please speak to the team.";
export type WaitStatus = "waiting" | "offered" | "seated" | "completed" | "expired" | "left";
/** What the waiting party sees through its private link. */
export interface WaitEntry {
  name: string;
  guests: number;
  status: WaitStatus;
  ahead: number;
  table: string | null;
  offerExpiresAt: number | null;
}
export interface StaffWait extends WaitEntry {
  id: string;
  phone: string;
  seating: string;
  joinedAt: number;
  revision: number;
}

export type PreorderStatus = "submitted" | "approved" | "rejected" | "handed-off" | "cancelled";
export interface PreorderLine {
  menuId: string;
  name: string;
  portion: Portion;
  spice: string;
  note: string;
  quantity: number;
  unitPrice: number;
}
export interface Preorder {
  status: PreorderStatus;
  staffNote: string;
  revision: number;
  lines: PreorderLine[];
}
export interface StaffPreorder extends Preorder {
  booking: StaffBooking;
}

export interface TableClosure {
  id: string;
  table: string;
  day: string;
  start: number;
  end: number;
  reason: string;
}

export type IssueStatus = "open" | "acknowledged" | "resolved";
export interface GuestIssue {
  id: string;
  category: string;
  message: string;
  status: IssueStatus;
  createdAt: number;
}
export interface StaffIssue extends GuestIssue {
  tableNumber: number;
}

export interface Operations {
  features: Feature[];
  tables: { id: string; seats: number }[];
  graceMinutes: number;
  arrivals: StaffBooking[];
  closures: TableClosure[];
  waitlist: StaffWait[];
  preorders: StaffPreorder[];
  issues: StaffIssue[];
  /** Guests waiting to join a table that is already taken. */
  joins: JoinRequest[];
  /** How mobile numbers are checked. Null while shared tables are off. */
  phoneCheck: "sms" | "test" | "off" | null;
  /** False on a live site without the bot check. Guests then cannot book or join the waitlist online. */
  formsOpen: boolean;
}
