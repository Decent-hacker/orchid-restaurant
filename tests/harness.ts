import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type { Database, Settings, Statement } from "../lib/server/context";
import { newToken, sha256 } from "../lib/server/crypto";
import { createContext } from "../lib/server/http";
import { handleWebhook } from "../lib/server/payments";
import { handleChange, handleRead } from "../lib/server/router";

export const STAFF_KEY = "test-staff-key-not-a-secret";
const root = new URL("../", import.meta.url);
export const migrationFiles = readdirSync(new URL("migrations/", root)).filter((name) => name.endsWith(".sql")).sort();
export const readMigration = (name: string) => readFileSync(new URL(`migrations/${name}`, root), "utf8");
const seed = readFileSync(new URL("seed/catalog.sql", root), "utf8");

class LocalStatement implements Statement {
  constructor(
    private readonly db: LocalDatabase,
    private readonly sql: string,
    private readonly values: SQLInputValue[] = [],
  ) {}
  bind(...values: unknown[]) {
    if (values.some((value) => value === undefined)) throw new TypeError(`undefined bound in: ${this.sql}`);
    return new LocalStatement(this.db, this.sql, values as SQLInputValue[]);
  }
  async first<T>() {
    if (this.db.between) await this.db.between();
    return (this.db.sqlite.prepare(this.sql).get(...this.values) ?? null) as T | null;
  }
  async all<T>() {
    if (this.db.between) await this.db.between();
    return { results: this.db.sqlite.prepare(this.sql).all(...this.values) as T[] };
  }
  runNow() {
    return { meta: { changes: Number(this.db.sqlite.prepare(this.sql).run(...this.values).changes) } };
  }
  async run() {
    if (this.db.between) await this.db.between();
    return this.runNow();
  }
}

/** The D1 calls the app makes, over an in-memory database. A batch is one transaction, as in D1. */
class LocalDatabase implements Database {
  /** Lets a test do something before each step that a request takes in the database, as somebody else could. */
  between: (() => Promise<void>) | null = null;
  constructor(readonly sqlite: DatabaseSync) {}
  prepare(sql: string) {
    return new LocalStatement(this, sql);
  }
  async batch(statements: Statement[]) {
    if (this.between) await this.between();
    this.sqlite.exec("BEGIN IMMEDIATE");
    try {
      const results = statements.map((statement) => (statement as LocalStatement).runNow());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

export type Reply<T = any> = { status: number; body: T; headers: Headers };

/** One isolated installation with its own database, clock, settings and stubbed outside services. */
export class Installation {
  readonly sqlite = new DatabaseSync(":memory:");
  readonly db = new LocalDatabase(this.sqlite);
  now = Date.parse("2026-12-01T06:00:00Z"); // 11:30 in Bihar Sharif
  origin = "https://orchid.test";
  settings: Settings = { ENVIRONMENT: "test", STAFF_ACCESS_KEY: STAFF_KEY, OPERATIONS_FEATURES: process.env.TEST_FEATURES ?? "" };
  outside: (url: string, init?: RequestInit) => Promise<Response> = async (url) => {
    throw new Error(`Unexpected outside call: ${url}`);
  };

  constructor(options: { migrations?: string[]; seed?: boolean } = {}) {
    for (const name of options.migrations ?? migrationFiles) this.sqlite.exec(readMigration(name));
    if (options.seed !== false) this.seedCatalog();
  }
  seedCatalog() {
    this.sqlite.exec(`BEGIN;${seed}COMMIT;`);
  }
  minutes(count: number) {
    this.now += count * 60_000;
  }
  context(request: Request) {
    const ctx = createContext(request, this.db, this.settings);
    ctx.now = this.now;
    ctx.fetch = (input, init) => this.outside(String(input), init);
    return ctx;
  }
  browser(ip?: string) {
    return new Browser(this, ip);
  }
  async staff() {
    const browser = this.browser();
    const reply = await browser.post("staffLogin", { key: STAFF_KEY });
    if (reply.status !== 200) throw new Error(`staff sign-in failed: ${JSON.stringify(reply.body)}`);
    return browser;
  }
  /** Seats a guest at a table. */
  async guest(table = 5, extra: Record<string, unknown> = {}) {
    const browser = this.browser();
    await browser.sit(table, extra);
    return browser;
  }
  /** The secret on a table's card, as a guest who scans it has. */
  tableCode(table: unknown) {
    const code = `TABLE${String(table).padStart(3, "0")}`;
    this.sqlite.prepare("INSERT OR IGNORE INTO table_codes (table_number, code, changed_at) SELECT ?1, ?2, 0 WHERE ?1 BETWEEN 1 AND 12").run(table as number, code);
    return this.value<string | undefined>("SELECT code FROM table_codes WHERE table_number = ?", table as number) ?? code;
  }
  get shared() {
    return (this.settings.OPERATIONS_FEATURES ?? "").includes("sharedtable");
  }
  /** For tests about the time before shared tables, when each phone at a table could open its own bill. */
  withoutSharedTables() {
    this.settings.OPERATIONS_FEATURES = (this.settings.OPERATIONS_FEATURES ?? "").replace(/,?sharedtable/, "");
    return this;
  }
  webhook(body: string, signature: string | null) {
    return handleWebhook(this.context(new Request(`${this.origin}/api/payments/razorpay`, { method: "POST" })), body, signature);
  }
  value<T = number>(sql: string, ...values: SQLInputValue[]) {
    const row = this.sqlite.prepare(sql).get(...values) as Record<string, unknown> | undefined;
    return (row ? Object.values(row)[0] : undefined) as T;
  }
}

let phones = 0;

export class Browser {
  token: string | null = null;
  loyalty: string | null = null;
  /** Shared tables: this guest's own number, and the proof this browser holds for it. */
  phone = `98${String(++phones).padStart(8, "0")}`;
  pass: string | null = null;
  cookies = new Map<string, string>([["__Host-orchid_csrf", "csrf-token-for-tests"]]);
  constructor(
    readonly site: Installation,
    readonly ip = "203.0.113.10",
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return new Headers({
      cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      "cf-connecting-ip": this.ip,
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
      ...extra,
    });
  }
  private async reply(response: Response): Promise<Reply> {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const [name, ...value] = pair!.split("=");
      if (value.join("=")) this.cookies.set(name!, value.join("="));
      else this.cookies.delete(name!);
    }
    const text = await response.text();
    const isJson = response.headers.get("content-type")?.includes("json");
    return { status: response.status, body: isJson ? JSON.parse(text) : text, headers: response.headers };
  }
  async get(action: string) {
    const request = new Request(`${this.site.origin}/api/restaurant?action=${action}`, { headers: this.headers() });
    return this.reply(await handleRead(request, this.site.context(request)));
  }
  async post(action: string, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
    // Tests about something else still take a seat. With shared tables on they do it as a guest with a checked number.
    if (this.site.shared && (action === "session" || action === "joinSession") && !("name" in body))
      body = { name: "Test guest", phonePass: this.pass ?? (await this.checkedAlready()), ...body };
    return this.raw(JSON.stringify({ action, ...body }), headers);
  }
  async raw(body: string, headers: Record<string, string> = {}, omit: string[] = []) {
    const all = this.headers({
      origin: this.site.origin,
      "content-type": "application/json",
      "x-orchid-csrf": this.cookies.get("__Host-orchid_csrf") ?? "",
      ...headers,
    });
    for (const name of omit) all.delete(name);
    const request = new Request(`${this.site.origin}/api/restaurant`, { method: "POST", headers: all, body });
    return this.reply(await handleChange(request, this.site.context(request)));
  }
  async ok<T = any>(action: string, body: Record<string, unknown> = {}): Promise<T> {
    const reply = await this.post(action, body);
    if (reply.status !== 200) throw new Error(`${action} failed: ${reply.status} ${JSON.stringify(reply.body)}`);
    return reply.body as T;
  }
  async read<T = any>(action: string): Promise<T> {
    const reply = await this.get(action);
    if (reply.status !== 200) throw new Error(`${action} failed: ${reply.status} ${JSON.stringify(reply.body)}`);
    return reply.body as T;
  }
  /** Puts this guest's number on file directly, as if it had been checked on an earlier visit. */
  async checkedAlready() {
    this.pass = newToken();
    this.site.sqlite.prepare("INSERT OR IGNORE INTO diners VALUES (?, ?, 0)").run(`diner-${this.phone}`, `91${this.phone}`);
    this.site.sqlite.prepare("INSERT INTO diner_passes SELECT ?, id, ?, ? FROM diners WHERE phone = ?").run(await sha256(`pass:${this.pass}`), this.site.now, this.site.now + 30 * 86_400_000, `91${this.phone}`);
    return this.pass;
  }
  /** Proves the number with the code that a test copy shows instead of sending it. */
  async prove(table: number) {
    const { checkId, testCode } = await this.ok("phoneCode", { table, tableCode: this.site.tableCode(table), phone: this.phone });
    this.pass = (await this.ok("phoneVerify", { checkId, code: testCode })).pass as string;
    return this.pass;
  }
  /** Scans a shared table under a name. The reply says whether the guest sits, or waits for the host. */
  async scan(table: number, name: string, extra: Record<string, unknown> = {}) {
    if (!this.pass) await this.prove(table);
    const reply = await this.post(extra.inviteCode ? "joinSession" : "session", { table, name, phonePass: this.pass, loyaltyToken: this.loyalty, ...(extra.inviteCode ? {} : { tableCode: this.site.tableCode(table) }), ...extra });
    if (reply.status === 200) {
      this.token = reply.body.token;
      this.loyalty = reply.body.loyaltyToken;
    }
    return reply;
  }
  async sit(table: number, extra: Record<string, unknown> = {}) {
    const reply = await this.post(extra.inviteCode ? "joinSession" : "session", { table, loyaltyToken: this.loyalty, ...(extra.inviteCode ? {} : { tableCode: this.site.tableCode(table) }), ...extra });
    if (reply.status === 200) {
      this.token = reply.body.token;
      this.loyalty = reply.body.loyaltyToken;
    }
    return reply;
  }
  order(items: Record<string, unknown>[], key: string = crypto.randomUUID(), extra: Record<string, unknown> = {}) {
    return this.post("order", { items: items.map((item) => line(item)), idempotencyKey: key, ...extra });
  }
}

export const line = (item: Record<string, unknown>) => ({ quantity: 1, portion: "full", spice: "medium", note: "", addOn: false, ...item });

export const DISH = { paneerBiryani: "swiggy-biryani-ki-bahaar-paneer-biryani" };
const catalog = JSON.parse(readFileSync(new URL("data/catalog.json", root), "utf8")) as {
  items: { id: string; name: string; price: number; station: string; spice: string; category: string }[];
};
export const dish = (name: string) => {
  const found = catalog.items.find((item) => item.name === name);
  if (!found) throw new Error(`No dish called ${name}`);
  return found;
};
export const catalogItems = catalog.items;

/**
 * Repeats one request on a fresh installation, with something else happening just before its first database step, then
 * just before its second, and so on. Two people who press a button in the same instant can meet at any of them.
 */
export async function atEveryStep(run: (meet: (event: () => Promise<unknown>) => LocalDatabase["between"], step: number) => Promise<void>) {
  for (let step = 1; ; step++) {
    let steps = 0;
    await run((event) => async () => void (++steps === step && (await event())), step);
    if (steps < step) return step - 1;
  }
}

/** Walks one order from the guest to the table. */
export async function serveOrder(staff: Browser, orderId: string) {
  for (const status of ["cooking", "ready", "served"]) await staff.ok("orderStatus", { orderId, status });
}

/** Seats a guest, orders dishes worth exactly these rupees and serves them. */
export async function servedBill(site: Installation, rupees: number, table = 5) {
  const staff = await site.staff();
  const guest = await site.guest(table);
  const id = DISH.paneerBiryani;
  await staff.ok("menuUpdate", { menuId: id, price: rupees, halfPrice: null, available: true, addon: null });
  const { body } = await guest.order([{ menuId: id }]);
  await serveOrder(staff, body.order.id);
  return { staff, guest, orderId: body.order.id as string };
}
