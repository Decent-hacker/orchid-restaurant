export const RESERVATION_STATUSES = [
  "pending",
  "confirmed",
  "seated",
  "completed",
  "cancelled",
  "rejected",
  "no-show",
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** Status changes staff may make. Anything not listed is refused by the server. */
export const TRANSITIONS: Partial<Record<ReservationStatus, ReservationStatus[]>> = {
  pending: ["confirmed", "rejected", "cancelled"],
  confirmed: ["seated", "cancelled", "no-show"],
  seated: ["completed"],
};

export interface BookingTable {
  id: string;
  seats: number;
  active: boolean;
  area: string;
}
export interface BookingBlock {
  day: string;
  start: number;
  end: number;
}
export interface BookingPolicy {
  enabled: boolean;
  open: number;
  close: number;
  interval: number;
  duration: number;
  buffer: number;
  notice: number;
  horizon: number;
  cutoff: number;
  tables: BookingTable[];
  blocks: BookingBlock[];
}

/** Reference settings. They are test data until the restaurant confirms hours and seating. */
export const DEFAULT_POLICY: BookingPolicy = {
  enabled: false,
  open: 11 * 60,
  close: 22 * 60,
  interval: 30,
  duration: 90,
  buffer: 15,
  notice: 60,
  horizon: 30,
  cutoff: 120,
  tables: Array.from({ length: 12 }, (_, index) => ({
    id: String(index + 1),
    seats: 4,
    active: true,
    area: "",
  })),
  blocks: [],
};

const IST_OFFSET_MINUTES = 330;

/** 750 → "12:30" */
export const formatTime = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Calendar day in Asia/Kolkata. India has no daylight saving, so the offset is fixed. */
export const todayInKolkata = (now = Date.now()) =>
  new Date(now + IST_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);

/** Minutes since the Unix epoch for a Kolkata wall-clock time. */
export const kolkataEpochMinute = (day: string, minutes: number) =>
  Date.parse(`${day}T00:00:00Z`) / 60_000 - IST_OFFSET_MINUTES + minutes;

/** What a guest sees about their booking. Contact details are left out. */
export interface Booking {
  id: string;
  name: string;
  guests: number;
  day: string;
  start: number;
  place: string;
  status: ReservationStatus;
}
export interface StaffBooking extends Booking {
  phone: string;
  email: string;
  notes: string;
  revision: number;
  occasion: string;
  seating: string;
  arrivedAt: number | null;
  /** Set when arrivals are on: confirmed, past the grace time and not checked in. */
  overdue?: boolean;
}
