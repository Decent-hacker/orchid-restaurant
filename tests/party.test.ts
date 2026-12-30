import { beforeEach, describe, expect, it } from "vitest";
import { type Browser, catalogItems, dish, Installation, line, serveOrder } from "./harness";

const FEATURE = "sharedtable";
let site: Installation;
let staff: Browser;
beforeEach(async () => {
  site = new Installation();
  site.settings.OPERATIONS_FEATURES = FEATURE;
  staff = await site.staff();
});

const status = async (guest: Browser) => (await guest.ok<{ status: string }>("joinStatus")).status;
/** Rahul opens the table, the others scan it and he lets them in. */
async function party(table = 5, names = ["Rahul", "Aman", "Priya", "Rohit"]) {
  const guests = names.map(() => site.browser());
  for (const [index, guest] of guests.entries()) {
    site.now += 1000;
    const { body } = await guest.scan(table, names[index]!);
    if (index) expect(body.waiting).toBe(true);
  }
  const [host] = guests as [Browser, ...Browser[]];
  for (const { id } of (await host.read("state")).party.waiting) {
    site.now += 1000;
    await host.ok("joinAnswer", { id, accept: true });
  }
  return guests as [Browser, Browser, Browser, Browser];
}
const order = async (guest: Browser, name: string, quantity = 1, extra: Record<string, unknown> = {}) => {
  site.now += 1000;
  const reply = await guest.order([{ menuId: dish(name).id, quantity, ...extra }]);
  if (reply.status !== 200) throw new Error(JSON.stringify(reply.body));
  return reply.body.order as { id: string; total: number };
};
const [first, second, third, fourth] = catalogItems.filter((item) => item.price > 0).slice(0, 4).map((item) => item.name) as [string, string, string, string];

describe("one table, one session", () => {
  it("1. four guests scanning at the same moment share one bill with one host", async () => {
    const guests = Array.from({ length: 4 }, () => site.browser());
    for (const guest of guests) await guest.prove(5);
    const replies = await Promise.all(guests.map((guest, index) => guest.scan(5, `Guest ${index}`)));
    expect(replies.map((reply) => reply.status)).toEqual([200, 200, 200, 200]);
    expect(replies.filter((reply) => !reply.body.waiting)).toHaveLength(1);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(1);
    expect(site.value("SELECT COUNT(*) FROM visit_members WHERE role = 'host'")).toBe(1);
    expect(site.value("SELECT COUNT(*) FROM join_requests WHERE status = 'waiting'")).toBe(3);
    const host = guests[replies.findIndex((reply) => !reply.body.waiting)]!;
    for (const { id } of (await host.read("state")).party.waiting) await host.ok("joinAnswer", { id, accept: true });
    const states = await Promise.all(guests.map((guest) => guest.read("state")));
    expect(new Set(states.map((state) => state.session.id)).size).toBe(1);
    expect(states.map((state) => state.party.count)).toEqual([4, 4, 4, 4]);
  });

  it("the database itself refuses a second open bill, whatever the code does", async () => {
    await party(5, ["Rahul"]);
    expect(() => site.sqlite.exec("INSERT INTO visits (id, table_number, created_at, shared) VALUES ('x', 5, 1, 1)")).toThrow(/UNIQUE/);
    expect(() => site.sqlite.exec("INSERT INTO visit_members (id, visit_id, role, token_hash, wallet_hash, created_at, expires_at) SELECT 'y', id, 'host', 't', 'w', 1, 1 FROM visits")).toThrow(/UNIQUE/);
  });

  it("a waiting guest sees nothing until the host says yes, and a no stays a no", async () => {
    const [host] = await party(5, ["Rahul"]);
    await order(host, first);
    const aman = site.browser();
    await aman.scan(5, "Aman");
    expect(await status(aman)).toBe("waiting");
    for (const read of ["state", "receipt"]) expect((await aman.get(read)).status).toBe(401);
    expect((await aman.order([{ menuId: dish(first).id }])).status).toBe(401);
    expect((await aman.post("payment", { method: "cash", tip: 0, split: 1 })).status).toBe(401);
    const [request] = (await host.read("state")).party.waiting;
    expect(request).toMatchObject({ name: "Aman", phoneEnd: aman.phone.slice(-4) });
    expect(JSON.stringify(request)).not.toContain(aman.phone);
    await host.ok("joinAnswer", { id: request.id, accept: false });
    expect(await status(aman)).toBe("declined");
    expect((await aman.get("state")).status).toBe(401);
    expect((await host.post("joinAnswer", { id: request.id, accept: true })).body.code).toBe("join_changed");
    expect((await aman.get("state")).status).toBe(401);
  });

  it("only this table's host or the staff can say yes", async () => {
    const [, aman] = await party(5, ["Rahul", "Aman"]);
    const [other] = await party(6, ["Meera"]);
    const priya = site.browser();
    await priya.scan(5, "Priya");
    const id = site.value<string>("SELECT id FROM join_requests WHERE status = 'waiting'");
    expect((await aman.post("joinAnswer", { id, accept: true })).body.code).toBe("host_only");
    expect((await priya.post("joinAnswer", { id, accept: true })).status).toBe(401);
    expect((await other.post("joinAnswer", { id, accept: true })).status).toBe(404);
    expect((await aman.post("joinReview", { id, accept: true })).status).toBe(401);
    expect(await status(priya)).toBe("waiting");
    expect((await staff.read("staff")).operations.joins).toMatchObject([{ id, name: "Priya", tableNumber: 5 }]);
    for (let twice = 0; twice < 2; twice++) await staff.ok("joinReview", { id, accept: true });
    expect((await priya.read("state")).party.count).toBe(3);
    expect((await staff.read("team")).history[0]).toMatchObject({ what: "let Priya join the table", table: 5 });
  });

  it("a guest who stops waiting is not asked about any more, and a yes that was faster is given back", async () => {
    const [host, aman] = [site.browser(), site.browser()];
    await host.scan(5, "Rahul");
    await aman.scan(5, "Aman");
    const [{ id }] = (await host.read("state")).party.waiting;
    for (let twice = 0; twice < 2; twice++) await aman.ok("joinStop");
    expect((await host.read("state")).party.waiting).toEqual([]);
    expect((await staff.read("staff")).operations.joins).toEqual([]);
    expect((await host.post("joinAnswer", { id, accept: true })).body.code).toBe("join_changed");
    expect((await aman.scan(5, "Aman")).body.waiting).toBe(true);
    await host.ok("joinAnswer", { id: (await host.read("state")).party.waiting[0].id, accept: true });
    expect((await host.read("state")).party.count).toBe(2);
    await aman.ok("joinStop");
    expect((await aman.get("state")).status).toBe(401);
    expect((await host.read("state")).party.count).toBe(1);
    await host.ok("joinStop"); // means nothing for a phone that never waited
    expect((await host.read("state")).session.role).toBe("host");
  });

  it("an invite from the host lets a friend straight in, for half an hour", async () => {
    const [host, aman] = await party(5, ["Rahul", "Aman"]);
    expect((await aman.post("invite")).body.code).toBe("host_only");
    const { code } = await host.ok<{ code: string }>("invite");
    const priya = site.browser();
    expect((await priya.scan(5, "Priya", { inviteCode: code })).body.waiting).toBeUndefined();
    expect((await priya.read("state")).party).toMatchObject({ me: "Priya", count: 3, members: [], waiting: [] });
    // 9 and 10: a made-up code, the wrong table, and an old code get the same answer.
    const rohit = site.browser();
    expect((await rohit.scan(5, "Rohit", { inviteCode: "NOTACODE" })).status).toBe(404);
    expect((await rohit.scan(6, "Rohit", { inviteCode: code })).status).toBe(404);
    site.minutes(31);
    expect((await rohit.scan(5, "Rohit", { inviteCode: code })).body.code).toBe("invite_not_valid");
  });
});

describe("coming back", () => {
  it("3, 4, 5. the same number on a second phone gets the same place, and the first phone stops", async () => {
    const [host, aman] = await party(5, ["Rahul", "Aman"]);
    await order(aman, first);
    const before = await aman.read("state");
    expect(await aman.read("state")).toEqual(before); // a refresh
    const other = site.browser();
    other.phone = aman.phone;
    site.minutes(1); // the wait between two codes to one number
    const reply = await other.scan(5, "Somebody else");
    expect(reply.body).toMatchObject({ restored: true });
    const state = await other.read("state");
    expect(state.party).toMatchObject({ me: "Aman", count: 2 });
    expect(state.orders).toMatchObject([{ mine: true }]);
    expect((await aman.get("state")).status).toBe(401);
    expect(site.value("SELECT COUNT(*) FROM visit_members")).toBe(2);
    // The host keeps being host on a new phone.
    const tablet = site.browser();
    tablet.phone = host.phone;
    await tablet.scan(5, "Rahul");
    expect((await tablet.read("state")).session.role).toBe("host");
  });

  it("6. when the host has gone, staff hand the table to somebody else", async () => {
    const [host, aman] = await party(5, ["Rahul", "Aman"]);
    await order(host, first);
    const { sessions } = await staff.read("staff");
    expect(sessions[0].party).toEqual([
      { id: expect.any(String), name: "Rahul", role: "host", phoneEnd: host.phone.slice(-4) },
      { id: expect.any(String), name: "Aman", role: "guest", phoneEnd: aman.phone.slice(-4) },
    ]);
    expect((await aman.post("hostChange", { memberId: sessions[0].party[1].id })).status).toBe(401);
    await staff.ok("hostChange", { memberId: sessions[0].party[1].id });
    expect((await aman.read("state")).session.role).toBe("host");
    expect((await host.read("state")).session.role).toBe("guest");
    const priya = site.browser();
    await priya.scan(5, "Priya");
    await aman.ok("joinAnswer", { id: (await aman.read("state")).party.waiting[0].id, accept: true });
    expect((await priya.read("state")).bill.total).toBe((await host.read("state")).bill.total);
  });

  it("6. a host who moves to another table before ordering leaves it to the next guest", async () => {
    const [host, aman] = await party(5, ["Rahul", "Aman"]);
    await host.scan(6, "Rahul");
    expect((await aman.read("state")).session.role).toBe("host");
    expect((await aman.read("state")).party.count).toBe(1);
    expect((await host.read("state")).session).toMatchObject({ table: 6, role: "host" });
  });

  it("frees a table where nobody ordered and every phone went quiet, but never one with an order", async () => {
    await party(5, ["Rahul"]);
    const [seated] = await party(6, ["Meera"]);
    await order(seated, first);
    site.minutes(14);
    expect((await site.browser().scan(5, "Early")).body.waiting).toBe(true);
    site.minutes(2);
    const priya = site.browser();
    expect((await priya.scan(5, "Priya")).body.waiting).toBeUndefined();
    expect((await priya.read("state")).session.role).toBe("host");
    expect((await site.browser().scan(6, "Late")).body.waiting).toBe(true);
  });

  it("keeps a table whose guests are still reading the menu", async () => {
    const [host] = await party(5, ["Rahul"]);
    for (let minute = 0; minute < 20; minute++) {
      site.minutes(1);
      await host.read("state");
    }
    expect((await site.browser().scan(5, "Aman")).body.waiting).toBe(true);
  });
});

describe("separate orders, one bill", () => {
  it("2. records who ordered what and adds everything into one bill", async () => {
    const guests = await party();
    const wanted = [[first, 1], [second, 3], [third, 1], [fourth, 2]] as const;
    const orders = await Promise.all(guests.map((guest, index) => order(guest, wanted[index]![0], wanted[index]![1])));
    const total = orders.reduce((sum, entry) => sum + entry.total, 0);
    expect(total).toBe(wanted.reduce((sum, [name, quantity]) => sum + dish(name).price * quantity, 0));
    for (const guest of guests) expect((await guest.read("state")).bill).toMatchObject({ subtotal: total, total });
    const host = await guests[0].read("state");
    expect(Object.fromEntries(host.orders.map((entry: { by: string; items: { name: string; quantity: number }[] }) => [entry.by, [entry.items[0]!.name, entry.items[0]!.quantity]]))).toEqual({
      Rahul: [first, 1], Aman: [second, 3], Priya: [third, 1], Rohit: [fourth, 2],
    });
    expect(host.party.members.map((member: { name: string }) => member.name)).toEqual(["Rahul", "Aman", "Priya", "Rohit"]);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(1);
    const desk = await staff.read("staff");
    expect(desk.orders.map((entry: { guestName: string }) => entry.guestName).sort()).toEqual(["Aman", "Priya", "Rahul", "Rohit"]);
    expect(desk.orders.every((entry: { tableNumber: number }) => entry.tableNumber === 5)).toBe(true);
  });

  it("tells other guests what is on the bill, but not whose it is, nor their notes", async () => {
    const [host, aman, priya] = await party();
    await order(host, first, 1, { note: "I am allergic to nuts" });
    await order(aman, second, 1, { note: "Birthday surprise" });
    const text = JSON.stringify(await aman.read("state"));
    const seen = JSON.parse(text);
    expect(seen.orders.map((entry: { mine: boolean }) => entry.mine).sort()).toEqual([false, true]);
    expect(seen.orders.some((entry: object) => "by" in entry)).toBe(false);
    for (const secret of ["Rahul", "Priya", "Rohit", "allergic", host.phone, aman.phone, priya.phone]) expect(text, secret).not.toContain(secret);
    // A random id can hold the same four digits by chance, so ids are left out here.
    const withoutIds = text.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "");
    for (const guest of [host, aman, priya]) expect(withoutIds).not.toContain(guest.phone.slice(-4));
    expect(text).toContain("Birthday surprise");
    const hostText = JSON.stringify(await host.read("state"));
    for (const guest of [aman, priya]) expect(hostText).not.toContain(guest.phone);
    for (const guest of [host, aman]) expect(JSON.stringify(await staff.read("staff"))).not.toContain(guest.phone);
  });

  it("7, 8. a resend after a lost reply is one order, also when both arrive together", async () => {
    const [, aman] = await party();
    const key = crypto.randomUUID();
    const send = () => aman.order([{ menuId: dish(first).id, quantity: 2 }], key);
    const replies = await Promise.all([send(), send(), send()]);
    expect(new Set(replies.map((reply) => reply.body.order.id)).size).toBe(1);
    expect((await aman.read("state")).bill.total).toBe(dish(first).price * 2);
  });

  it("two guests may send the same order reference without losing either order", async () => {
    // References are random in the page. The bill keeps one reference per visit, so a clash is answered, not hidden.
    const [host, aman] = await party();
    const key = crypto.randomUUID();
    await host.order([{ menuId: dish(first).id }], key);
    const clash = await aman.order([{ menuId: dish(second).id }], key);
    expect([clash.status, clash.body.code]).toEqual([409, "key_reused"]);
  });

  it("nobody can order, or act, under another guest's name", async () => {
    const [host, aman] = await party();
    const mine = site.value<string>("SELECT id FROM visit_members WHERE name = 'Rahul'");
    await aman.ok("order", { items: [line({ menuId: dish(first).id })], idempotencyKey: crypto.randomUUID(), memberId: mine, member_id: mine, name: "Rahul", by: "Rahul", role: "host" });
    expect((await host.read("state")).orders[0].by).toBe("Aman");
    expect((await aman.read("state")).session.role).toBe("guest");
  });

  it("11. takes a cancelled order off the bill, and only staff can cancel", async () => {
    const [host, aman] = await party();
    const [kept, dropped] = [await order(host, first), await order(aman, second)];
    for (const guest of [host, aman]) expect((await guest.post("orderStatus", { orderId: dropped.id, status: "cancelled" })).status).toBe(401);
    await staff.ok("orderStatus", { orderId: dropped.id, status: "cancelled" });
    for (const guest of [host, aman]) expect((await guest.read("state")).bill.total).toBe(kept.total);
  });
});

describe("the bill", () => {
  it("20. joins equal dishes on the receipt without changing the total, and names nobody", async () => {
    const [host, aman, priya] = await party();
    await order(host, first, 1, { note: "for Rahul" });
    await order(aman, first, 2);
    await order(priya, first, 1, { spice: "hot" });
    await order(priya, second);
    const { orders, bill } = await host.read("state");
    for (const { id } of orders) await serveOrder(staff, id);
    const unpaid = (await host.get("receipt")).body as string;
    await host.ok("splitBill", { tip: 0.01, names: ["Rahul", "Aman Kumar", "Priya"] });
    const shares = (await host.read("state")).shares as { id: string; amount: number }[];
    for (const share of shares) {
      await aman.ok("sharePayment", { shareId: share.id, method: "cash" });
      await staff.ok("settleShare", { shareId: share.id });
    }
    const receipt = (await priya.get("receipt")).body as string;
    for (const paper of [unpaid, receipt])
      for (const secret of ["Rahul", "Aman", "Priya", "Rohit", host.phone, host.phone.slice(-4)]) expect(paper, secret).not.toContain(secret);
    expect(receipt).toContain("Share 1 of 3 (paid)");
    const rows = receipt.split("\n").filter((entry) => /^\d+ x /.test(entry));
    const separate = dish(first).spice === "None" ? 2 : 3;
    expect(rows).toHaveLength(separate);
    expect(rows[0]).toMatch(new RegExp(`^${separate === 2 ? 4 : 3} x `));
    const money = (text: string) => Math.round(Number(/Rs ([\d,.]+)/.exec(text)![1]!.replaceAll(",", "")) * 100);
    const food = rows.concat(receipt.split("\n").filter((entry) => /^\s+Rs /.test(entry)));
    expect(food.filter((entry) => entry.includes("Rs ")).reduce((sum, entry) => sum + money(entry), 0)).toBe(Math.round(bill.subtotal * 100));
    expect(receipt).toContain("TOTAL");
    expect(shares.reduce((sum, share) => sum + Math.round(share.amount * 100), 0)).toBe(Math.round(bill.subtotal * 100) + 1);
    expect(site.value("SELECT COUNT(*) FROM receipts")).toBe(1);
  });

  it("12, 13. stops orders once the bill is asked for, however often it is asked for", async () => {
    const [host, aman, priya] = await party();
    await order(host, first);
    const [bill, late] = await Promise.all([aman.post("payment", { method: "cash", tip: 0, split: 1 }), priya.order([{ menuId: dish(second).id }])]);
    expect(bill.status).toBe(200);
    if (late.status !== 200) expect(late.body.code).toBe("bill_requested");
    for (const guest of [host, aman, priya]) expect((await guest.post("payment", { method: "cash", tip: 0, split: 1 })).status).toBe(200);
    for (const guest of [host, aman, priya]) expect((await guest.order([{ menuId: dish(second).id }])).body.code).toBe("bill_requested");
    const state = await host.read("state");
    expect(state.bill.total).toBe(state.orders.reduce((sum: number, entry: { total: number }) => sum + entry.total, 0));
  });

  it("13. the second of two guests who ask at the same moment is not told that nothing was ordered", async () => {
    const [host, aman] = await party();
    await order(host, first);
    const prepare = site.db.prepare.bind(site.db);
    let raced = false;
    // The host's request lands after Aman's phone was checked and before Aman's own request is stored.
    site.db.prepare = (sql: string) => {
      if (!raced && sql.includes("payment_method = 'cash', tip_paise = ?")) {
        raced = true;
        site.sqlite.exec("UPDATE visits SET payment_requested = 1, payment_method = 'cash' WHERE status = 'open'");
      }
      return prepare(sql);
    };
    expect((await aman.post("payment", { method: "cash", tip: 0, split: 1 })).body).toEqual({ requested: true });
    expect(raced).toBe(true);
  });

  it("frees the table when guests leave without paying, and keeps their bill until it is paid", async () => {
    const [host, aman] = await party();
    const { id: orderId, total } = await order(host, first);
    const { code: inviteCode } = await host.ok("invite");
    const [meera, late] = [site.browser(), site.browser()];
    expect((await meera.scan(5, "Meera")).body.waiting).toBe(true);
    const find = async (id: string) => (await staff.read("staff")).sessions.find((session: { id: string }) => session.id === id);
    const sessionId = (await staff.read("staff")).sessions[0].id;
    expect((await host.post("guestsLeft", { sessionId })).status).toBe(401);
    for (let twice = 0; twice < 2; twice++) await staff.ok("guestsLeft", { sessionId });
    expect((await staff.read("staff")).stats.activeTables).toBe(0);
    expect(await find(sessionId)).toMatchObject({ status: "open", guestsLeft: true, paymentRequested: true, paymentMethod: "cash" });
    // The next guests, one of whom was already waiting, find an ordinary free table.
    expect(await status(meera)).toBe("ended");
    expect((await late.scan(5, "Late", { inviteCode })).body.code).toBe("invite_not_valid");
    expect((await meera.scan(5, "Meera")).body.waiting).toBeUndefined();
    const state = await meera.read("state");
    expect(state).toMatchObject({ orders: [], session: { role: "host" }, bill: { total: 0 }, party: { count: 1 } });
    expect(JSON.stringify(state)).not.toMatch(/Rahul|Aman|Priya|Rohit/);
    // The old bill takes no more orders, cannot get the table back, and is still paid in the usual way.
    expect((await aman.order([{ menuId: dish(second).id }])).body.code).toBe("bill_requested");
    expect((await staff.post("billReopen", { sessionId })).body.code).toBe("table_taken");
    await serveOrder(staff, orderId);
    await staff.ok("settle", { sessionId });
    expect(site.value("SELECT SUM(amount_paise) FROM settlements WHERE visit_id = ?", sessionId)).toBe(total * 100);
    expect(await find(sessionId)).toMatchObject({ status: "paid" });
    expect((await staff.read("team")).history.filter((entry: { what: string; table: number }) => entry.what.startsWith("freed the table") && entry.table === 5)).toHaveLength(1);
  });

  it("gives the table back when the guests had not left after all", async () => {
    const [host] = await party();
    await order(host, first);
    const sessionId = (await staff.read("staff")).sessions[0].id;
    await staff.ok("guestsLeft", { sessionId });
    await staff.ok("billReopen", { sessionId });
    await order(host, second);
    expect((await site.browser().scan(5, "Meera")).body.waiting).toBe(true);
  });

  it("frees a table with separate balances, and staff can still confirm each one", async () => {
    const [host] = await party();
    await serveOrder(staff, (await order(host, first)).id);
    await host.ok("splitBill", { tip: 0, names: ["One", "Two"] });
    const [one] = (await host.read("state")).shares;
    await host.ok("sharePayment", { shareId: one.id, method: "cash" });
    await staff.ok("settleShare", { shareId: one.id });
    const sessionId = (await staff.read("staff")).sessions[0].id;
    await staff.ok("guestsLeft", { sessionId });
    const left = (await staff.read("staff")).shares.find((share: { paidAt: number | null }) => !share.paidAt);
    expect(left).toMatchObject({ method: "cash", status: "requested" });
    await staff.ok("settleShare", { shareId: left.id });
    expect((await staff.read("staff")).sessions[0].status).toBe("paid");
  });

  it("closes an empty table instead of calling its bill unpaid", async () => {
    await site.browser().scan(5, "Rahul");
    const sessionId = (await staff.read("staff")).sessions[0].id;
    expect((await staff.post("guestsLeft", { sessionId })).body.code).toBe("nothing_to_pay");
    await staff.ok("resetTable", { sessionId });
  });

  it("lets staff take back a request for the bill, until money is involved", async () => {
    const [host, aman] = await party();
    const { id } = await order(host, first);
    await aman.ok("payment", { method: "cash", tip: 20, split: 2 });
    const sessionId = (await staff.read("staff")).sessions[0].id;
    expect((await host.post("billReopen", { sessionId })).status).toBe(401);
    for (let twice = 0; twice < 2; twice++) await staff.ok("billReopen", { sessionId });
    const { id: more } = await order(aman, second);
    for (const orderId of [id, more]) await serveOrder(staff, orderId);
    await host.ok("splitBill", { tip: 0, names: ["One", "Two"] });
    await staff.ok("billReopen", { sessionId });
    expect((await host.read("state")).shares).toEqual([]);
    await host.ok("splitBill", { tip: 0, names: ["One", "Two"] });
    const [share] = (await host.read("state")).shares;
    await host.ok("sharePayment", { shareId: share.id, method: "cash" });
    expect((await staff.post("billReopen", { sessionId })).body.code).toBe("payment_started");
    await staff.ok("settleShare", { shareId: share.id });
    expect((await staff.post("billReopen", { sessionId })).body.code).toBe("payment_started");
    expect((await host.read("state")).balance).toBe((await host.read("state")).shares[1].amount);
  });

  it("14, 15. new guests at the same table start clean, and the old phones stop", async () => {
    const guests = await party();
    const { id } = await order(guests[1], first);
    await serveOrder(staff, id);
    await guests[0].ok("payment", { method: "cash", tip: 0, split: 1 });
    const sessionId = (await staff.read("staff")).sessions[0].id;
    await staff.ok("settle", { sessionId });
    expect((await guests[2].order([{ menuId: dish(first).id }])).body.code).toBe("visit_settled");
    const late = site.browser();
    expect((await late.scan(5, "Meera")).body.waiting).toBeUndefined(); // paid, not yet cleared
    const state = await late.read("state");
    expect(state).toMatchObject({ orders: [], shares: [], session: { role: "host" }, bill: { total: 0 }, party: { count: 1 } });
    expect(JSON.stringify(state)).not.toMatch(/Rahul|Aman|Priya|Rohit/);
    await staff.ok("resetTable", { sessionId });
    for (const guest of guests) {
      expect((await guest.get("state")).status).toBe(401);
      expect((await guest.order([{ menuId: dish(first).id }])).status).toBe(401);
    }
    expect(site.value("SELECT COUNT(*) FROM orders WHERE visit_id = ?", sessionId)).toBe(1); // history stays
    expect((await late.read("state")).party.count).toBe(1);
  });
});

describe("proving a mobile number", () => {
  const ask = (guest: Browser, phone: unknown = guest.phone, extra: Record<string, unknown> = {}) =>
    guest.post("phoneCode", { table: 5, tableCode: site.tableCode(5), phone, ...extra });

  it("needs a checked number and a name for a seat", async () => {
    const guest = site.browser();
    const seat = (extra: Record<string, unknown>) => guest.post("session", { table: 5, tableCode: site.tableCode(5), name: "Rahul", ...extra });
    for (const phonePass of [undefined, "", "x".repeat(43), 7, null]) expect((await seat({ phonePass })).body.code).toBe("phone_check_needed");
    // A page that does not know yet that the table asks for these is told so, also on a signed-in staff tablet.
    expect((await seat({ name: undefined })).body.code).toBe("phone_check_needed");
    expect((await staff.post("session", { table: 5, tableCode: site.tableCode(5), name: undefined })).body.code).toBe("phone_check_needed");
    const phonePass = await guest.prove(5);
    expect((await seat({ phonePass, name: "  " })).status).toBe(400);
    expect((await seat({ phonePass, name: "x".repeat(41) })).status).toBe(400);
    expect((await seat({ phonePass, tableCode: "WRONGONE" })).status).toBe(403);
    expect((await seat({ phonePass })).status).toBe(200);
    site.minutes(31 * 24 * 60);
    expect((await seat({ phonePass })).body.code).toBe("phone_check_needed");
  });

  it("16. refuses wrong, old, used and replaced codes", async () => {
    const guest = site.browser();
    const { body } = await ask(guest);
    const wrong = body.testCode === "000000" ? "111111" : "000000";
    for (let left = 4; left >= 0; left--) {
      const reply = await guest.post("phoneVerify", { checkId: body.checkId, code: wrong });
      expect(reply.status).toBe(403);
      if (left) expect(reply.body.error).toContain(`${left} tr`);
    }
    expect((await guest.post("phoneVerify", { checkId: body.checkId, code: body.testCode })).body.code).toBe("code_expired");
    site.minutes(1);
    const next = (await ask(guest)).body;
    site.minutes(1);
    const newest = (await ask(guest)).body;
    expect((await guest.post("phoneVerify", { checkId: next.checkId, code: next.testCode })).body.code).toBe("code_expired");
    expect((await guest.post("phoneVerify", { checkId: newest.checkId, code: ` ${newest.testCode} ` })).status).toBe(200);
    expect((await guest.post("phoneVerify", { checkId: newest.checkId, code: newest.testCode })).body.code).toBe("code_expired");
    site.minutes(1);
    const late = (await ask(guest)).body;
    site.minutes(5);
    expect((await guest.post("phoneVerify", { checkId: late.checkId, code: late.testCode })).body.code).toBe("code_expired");
    expect((await guest.post("phoneVerify", { checkId: "made-up", code: "123456" })).body.code).toBe("code_expired");
  });

  it("limits how many codes one number and one table can cause", async () => {
    const guest = site.browser();
    expect((await ask(guest)).status).toBe(200);
    expect((await ask(guest)).body.code).toBe("code_just_sent");
    for (let sent = 1; sent < 5; sent++) {
      site.minutes(1);
      expect((await ask(guest)).status).toBe(200);
    }
    site.minutes(1);
    expect((await ask(guest)).body.code).toBe("too_many_requests");
    expect((await ask(site.browser())).status).toBe(200); // the next guest on the same Wi-Fi is not affected
  });

  it("lets no single table use up the codes of the others, with its card or with an invite", async () => {
    const [host] = await party(5, ["Rahul"]);
    const { code: inviteCode } = await host.ok("invite");
    const askWith = (proof: Record<string, unknown>) => site.browser("198.51.100.20").post("phoneCode", { table: 5, phone: site.browser().phone, ...proof });
    const flood = async (proof: () => Record<string, unknown>) => {
      let sent = 0;
      // Eight hours of trying as fast as the shorter limit allows.
      for (let round = 0; round < 48; round++, site.minutes(10)) {
        let reply = await askWith(proof());
        for (; reply.status === 200; reply = await askWith(proof())) sent++;
        expect(reply.status).toBe(429);
        if (/ask the team to seat you/.test(reply.body.error)) return sent;
      }
      return sent;
    };
    const { code: other } = await host.ok("invite"); // the newest one counts
    expect(other).not.toBe(inviteCode);
    const byInvite = await askWith({ inviteCode: other });
    expect(byInvite.status).toBe(200);
    expect(await flood(() => ({ tableCode: site.tableCode(5) }))).toBe(82 - 1); // Rahul's own code and the invite's count too
    expect((await askWith({ inviteCode: (await host.ok("invite")).code })).body.error).toMatch(/ask the team/);
    // Every other table still gets all of its own.
    for (const table of [1, 6, 12]) expect((await site.browser().post("phoneCode", { table, tableCode: site.tableCode(table), phone: site.browser().phone })).status, `table ${table}`).toBe(200);
    // A new card on the table starts afresh.
    await (await site.staff()).ok("tableCodeChange", { table: 5 });
    expect((await askWith({ tableCode: site.tableCode(5) })).status).toBe(200);
  }, 30_000);

  it("sends a code only to somebody at the table, and only to Indian mobiles", async () => {
    const guest = site.browser();
    expect((await ask(guest, guest.phone, { tableCode: "" })).body.code).toBe("table_code_needed");
    expect((await ask(guest, guest.phone, { tableCode: "AAAAAAAA" })).body.code).toBe("table_code_not_valid");
    for (const phone of ["", "12345", "1234567890", "+1 415 555 0100", "+44 7700 900123", "98765432101234", "98765x3210", 9876543210, null]) expect((await ask(guest, phone)).status, String(phone)).toBe(400);
    expect(site.value("SELECT COUNT(*) FROM phone_codes")).toBe(0);
    for (const phone of ["98765 43210", "+91 98765-43210", "09876543210"]) {
      expect((await ask(guest, phone)).status, phone).toBe(200);
      site.minutes(1);
    }
    expect(site.value("SELECT COUNT(DISTINCT phone) FROM phone_codes")).toBe(1);
  });

  it("uses the text message service when it is set up, and never shows the code then", async () => {
    Object.assign(site.settings, { ENVIRONMENT: "production", STAFF_ACCESS_KEY: "a-production-key-of-24-letters", MSG91_AUTH_KEY: "auth-key", MSG91_TEMPLATE_ID: "template" });
    const calls: { url: URL; init: RequestInit }[] = [];
    let answer: unknown = { type: "success", request_id: "1" };
    site.outside = async (url, init) => {
      calls.push({ url: new URL(url), init: init! });
      return Response.json(answer);
    };
    const guest = site.browser();
    const { body, status: sent } = await ask(guest);
    expect(sent).toBe(200);
    expect(body).toEqual({ checkId: expect.any(String), resendIn: 30 });
    const [{ url, init }] = calls as [(typeof calls)[0]];
    expect(url.origin + url.pathname).toBe("https://control.msg91.com/api/v5/otp");
    expect(Object.fromEntries(url.searchParams)).toEqual({ template_id: "template", mobile: `91${guest.phone}`, otp: expect.stringMatching(/^\d{6}$/), otp_expiry: "5" });
    expect(new Headers(init.headers).get("authkey")).toBe("auth-key");
    expect(url.href).not.toContain("auth-key");
    expect((await guest.post("phoneVerify", { checkId: body.checkId, code: url.searchParams.get("otp") })).status).toBe(200);
    // A refusal arrives with status 200 as well. The guest may try again at once.
    answer = { type: "error", message: "template missing" };
    const other = site.browser();
    const refused = await ask(other);
    expect([refused.status, refused.body.code]).toEqual([502, "code_not_sent"]);
    expect(refused.body.error).not.toContain("template");
    answer = { type: "success" };
    expect((await ask(other)).status).toBe(200);
  });

  it("refuses guests in production without a text message service, and staff can still seat them", async () => {
    for (const environment of ["production", undefined, "prod"]) {
      site = new Installation();
      Object.assign(site.settings, { OPERATIONS_FEATURES: FEATURE, ENVIRONMENT: environment, STAFF_ACCESS_KEY: "a-production-key-of-24-letters" });
      const guest = site.browser();
      const reply = await ask(guest);
      expect([reply.status, reply.body.code]).toEqual([503, "phone_check_unavailable"]);
      expect(Object.keys(reply.body).sort()).toEqual(["code", "error", "requestId"]); // no code to read off the screen
      expect((await guest.post("session", { table: 5, tableCode: site.tableCode(5), name: "Rahul" })).status).toBe(403);
      const tablet = site.browser();
      await tablet.ok("staffLogin", { key: "a-production-key-of-24-letters" });
      expect((await tablet.read("staff")).operations.phoneCheck).toBe("off");
      const seat = await tablet.ok("session", { table: 5, tableCode: site.tableCode(5), name: "Grandfather" });
      tablet.token = seat.token;
      expect((await tablet.read("state")).party).toMatchObject({ me: "Grandfather", count: 1 });
      const joined = await tablet.ok("session", { table: 5, tableCode: site.tableCode(5), name: "Grandmother" });
      expect(joined.waiting).toBeUndefined();
      expect((await tablet.read("team")).history.map((entry: { what: string }) => entry.what)).toEqual(expect.arrayContaining(["seated Grandfather without a mobile number", "seated Grandmother without a mobile number"]));
    }
  });
});

describe("while the switch is off", () => {
  it("17, 18, 19. nothing changes: no names, no codes, and two bills at one table", async () => {
    site.settings.OPERATIONS_FEATURES = "";
    const [one, two] = [await site.guest(5), await site.guest(5)];
    await one.order([{ menuId: dish(first).id }]);
    expect(site.value("SELECT COUNT(*) FROM visits WHERE status = 'open'")).toBe(2);
    const state = await one.read("state");
    expect("party" in state).toBe(false);
    expect("mine" in state.orders[0]).toBe(false);
    for (const action of ["phoneCode", "phoneVerify", "joinStatus", "joinStop", "joinAnswer"]) expect((await two.post(action)).body.code, action).toBe("unknown_action");
    for (const action of ["joinReview", "hostChange", "guestsLeft", "billReopen"]) expect((await staff.post(action)).body.code, action).toBe("unknown_action");
    const desk = await staff.read("staff");
    expect(desk.operations).toBeNull();
    expect(desk.sessions.every((session: { party: unknown[] }) => session.party.length === 0)).toBe(true);
    expect((await one.get("receipt")).body).not.toContain("Share");
  });

  it("guests who sat down before the switch keep their bill, and new ones join it", async () => {
    site.settings.OPERATIONS_FEATURES = "";
    const earlier = await site.guest(5);
    await earlier.order([{ menuId: dish(first).id }]);
    site.settings.OPERATIONS_FEATURES = FEATURE;
    const state = await earlier.read("state");
    expect(state.party).toMatchObject({ me: "Host", count: 1 });
    const aman = site.browser();
    expect((await aman.scan(5, "Aman")).body.waiting).toBe(true);
    await earlier.ok("joinAnswer", { id: (await earlier.read("state")).party.waiting[0].id, accept: true });
    expect((await aman.read("state")).bill.total).toBe(state.bill.total);
    site.settings.OPERATIONS_FEATURES = "";
    for (const guest of [earlier, aman]) expect((await guest.read("state")).bill.total).toBe(state.bill.total);
  });
});
