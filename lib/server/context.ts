/** The parts of D1 this app uses. Tests provide the same shape over an isolated SQLite file. */
export interface Statement {
  bind(...values: unknown[]): Statement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}
export interface Database {
  prepare(sql: string): Statement;
  batch(statements: Statement[]): Promise<{ meta: { changes: number }; results?: unknown[] }[]>;
}

export interface Settings {
  ENVIRONMENT?: string;
  GUEST_USE_APPROVED?: string;
  STAFF_ACCESS_KEY?: string;
  STAFF_SESSION_SECRET?: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  LIVE_PAYMENTS_APPROVED?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  RESEND_API_KEY?: string;
  RECEIPT_FROM?: string;
  MSG91_AUTH_KEY?: string;
  MSG91_TEMPLATE_ID?: string;
  BANK_TRANSFER_DETAILS?: string;
  WIFI_NETWORK?: string;
  WIFI_PASSWORD?: string;
  OPERATIONS_FEATURES?: string;
  NO_SHOW_GRACE_MINUTES?: string;
  GUEST_DATA_DAYS?: string;
}

export interface Context {
  db: Database;
  settings: Settings;
  now: number;
  /** Address supplied by the hosting edge, never by the page. */
  ip: string;
  /** What attempts are counted against: one IPv4 address, or one IPv6 connection however many addresses it uses. */
  network: string;
  origin: string;
  hostname: string;
  secure: boolean;
  cookies: Map<string, string>;
  bearer: string | null;
  requestId: string;
  fetch: typeof fetch;
}

/** A failure that is safe to show. Anything else becomes a generic message. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export const isUniqueViolation = (error: unknown) =>
  error instanceof Error && /UNIQUE constraint failed/i.test(error.message);

export const rows = async <T>(statement: Statement) => (await statement.all<T>()).results;
