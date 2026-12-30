import type { GuestIssue, Operations } from "./operations";

/** Response shapes shared by the server and the pages. Money here is in rupees; the server stores paise. */

export type Portion = "full" | "half";
export type SpiceLevel = "mild" | "medium" | "hot";
export type OrderStatus = "submitted" | "cooking" | "ready" | "served" | "cancelled";
export type PaymentMethod = "cash" | "razorpay" | "split";
export type ShareMethod = "cash" | "bank" | "razorpay";

export interface MenuItem {
  id: string;
  name: string;
  category: string;
  section: string;
  description: string;
  price: number;
  halfPrice: number | null;
  image: string | null;
  imageLabel: string | null;
  imageSourceUrl: string | null;
  veg: boolean;
  allergens: string[];
  spice: string;
  station: string;
  available: boolean;
  addon: { menuId: string; price: number } | null;
  source: { url: string; label: string } | null;
  dietaryNote: string | null;
}

export interface OrderItem {
  id: string;
  menuId: string;
  name: string;
  quantity: number;
  portion: Portion;
  spice: string;
  note: string;
  station: string;
  unitPrice: number;
  total: number;
}

export interface GuestOrder {
  id: string;
  status: OrderStatus;
  total: number;
  createdAt: number;
  updatedAt: number;
  estimatedReadyAt: number | null;
  items: OrderItem[];
  /** Shared tables only: whether this phone's guest placed it. */
  mine?: boolean;
  /** Shared tables only, and only for the host: who placed it. */
  by?: string;
}

export type RequestStatus = "open" | "resolved";
export interface ServiceRequest {
  id: string;
  kind: string;
  note: string;
  status: RequestStatus;
  acknowledgedAt: number | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface Bill {
  subtotal: number;
  tax: number;
  tip: number;
  total: number;
  split: number;
  paid: boolean;
  paymentRequested: boolean;
  status: "open" | "requested" | "paid";
}

export interface BillShare {
  id: string;
  name: string;
  amount: number;
  method: ShareMethod | null;
  status: "open" | "requested" | "pending" | "paid";
  reference: string;
  paidAt: number | null;
}

/** A guest on a shared bill. Only the end of a mobile number is ever sent, and only to staff. */
export interface PartyMember {
  id: string;
  name: string;
  role: "host" | "guest";
  phoneEnd: string | null;
}
/** Somebody who scanned a table that is already taken and waits for a yes. */
export interface JoinRequest {
  id: string;
  tableNumber: number;
  name: string;
  phoneEnd: string;
  createdAt: number;
}
export interface TableParty {
  /** The name this guest gave. */
  me: string;
  count: number;
  /** Both lists are empty for everybody except the host. */
  members: PartyMember[];
  waiting: JoinRequest[];
}

export interface GuestState {
  session: {
    id: string;
    table: number;
    status: "open" | "paid" | "closed";
    role: "host" | "guest";
    paymentStatus: "unpaid" | "requested" | "paid";
    paymentMethod: PaymentMethod | null;
  };
  orders: GuestOrder[];
  requests: ServiceRequest[];
  bill: Bill;
  shares: BillShare[];
  balance: number;
  bankTransfer: string | null;
  wifi: { configured: boolean; network: string | null; password: string | null };
  rewards: { points: number; walletPoints: number };
  integrations: { onlinePayments: boolean; emailReceipts: boolean; challengeKey: string | null };
  /** Present only when the service features are on. */
  issues?: GuestIssue[];
  /** Present only while shared tables are on. */
  party?: TableParty;
}

export type Marker = "X" | "O";
export type Board = (Marker | null)[];
export interface Game {
  code: string;
  marker: Marker;
  board: Board;
  joined: boolean;
  currentPlayer: Marker;
  winner: Marker | "draw" | null;
}

export interface Quiz {
  code: string;
  host: boolean;
  joined: boolean;
  finished: boolean;
  round: number;
  totalRounds: number;
  scores: { host: number; guest: number };
  last: { correct: string; explanation: string } | null;
  question: { text: string; options: string[] } | null;
  answered: boolean;
}

/** `items` is empty once the bill is settled. The desk then shows the total only. */
export interface StaffOrder extends GuestOrder {
  sessionId: string;
  tableNumber: number;
  /** Who placed it. Empty while shared tables are off. */
  guestName: string;
  stationStates: Record<string, "cooking" | "ready">;
}
export interface StaffRequest extends ServiceRequest {
  tableNumber: number;
}
export interface StaffSession {
  id: string;
  tableNumber: number;
  status: "open" | "paid";
  paymentRequested: boolean;
  paymentMethod: PaymentMethod | null;
  tip: number;
  tax: number;
  split: number;
  createdAt: number;
  paidAt: number | null;
  /** They went without paying. The bill waits here, and the table is free. */
  guestsLeft: boolean;
  /** The guests on this bill, host first. Empty while shared tables are off. */
  party: PartyMember[];
}
export interface StaffShare extends BillShare {
  sessionId: string;
  /** The same bank reference was given for another share, now or earlier. */
  referenceUsed: boolean;
}
export interface PaymentReview {
  id: string;
  /** Money that fits no open bill, or money taken back from a bill that shows as paid. */
  kind: "mismatch" | "refund" | "dispute";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  receivedAt: number;
  tableNumber: number | null;
}
/** What a key opens. The main key also manages the team, and a kitchen key opens the kitchen screen and nothing else. */
export type StaffRole = "owner" | "full" | "kitchen";
export type MemberRole = Exclude<StaffRole, "owner">;
/** Somebody who signs in with a key of their own. */
export interface TeamMember {
  id: string;
  name: string;
  role: MemberRole;
  createdAt: number;
  lastSignIn: number | null;
  signedIn: boolean;
}
export interface TeamState {
  members: TeamMember[];
  /** Newest first. `who` is null for the main key. */
  history: { id: string; at: number; who: string | null; what: string; table: number | null }[];
}
export interface StaffState {
  /** Who is signed in on this browser. The name is null for the main key. */
  me: { name: string | null; role: StaffRole };
  orders: StaffOrder[];
  requests: StaffRequest[];
  sessions: StaffSession[];
  shares: StaffShare[];
  stats: { activeTables: number; pendingOrders: number; openRequests: number; revenue: number };
  paymentReviews: PaymentReview[];
  /** The secret inside each table's QR code. Staff only. */
  tableCodes: Record<number, string>;
  operations: Operations | null;
}
