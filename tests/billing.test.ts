import { describe, expect, it } from "vitest";
import { settle } from "../lib/server/billing";
import { type Browser, DISH, Installation, servedBill, serveOrder } from "./harness";

const cash = { tip: 0, split: 1, method: "cash" };

describe("bill and settlement (08.1, 08.3)", () => {
  it("settles once, and only then counts as revenue", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 498.5);
    await guest.ok("payment", { ...cash, tip: 50 });
    const sessionId = (await guest.read("state")).session.id;
    expect((await staff.read("staff")).stats.revenue).toBe(0);
    await Promise.all([staff.ok("settle", { sessionId }), staff.ok("settle", { sessionId }), staff.ok("settle", { sessionId })]);
    const state = await guest.read("state");
    expect(state.bill).toMatchObject({ subtotal: 498.5, tip: 50, total: 548.5, paid: true });
    expect(state.balance).toBe(0);
    const desk = await staff.read("staff");
    expect(desk.stats.revenue).toBe(548.5);
    expect(desk.sessions[0].status).toBe("paid");
    expect(site.value("SELECT COUNT(*) FROM settlements")).toBe(1);
    const receipt = await guest.get("receipt");
    expect(receipt.body).toContain("Rs 548.50");
    expect(receipt.headers.get("content-disposition")).toContain("orchid-table-5-receipt.txt");
  });

  it("refuses payment before service, without a request, and new orders after a request", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    expect((await guest.post("payment", cash)).status).toBe(409);
    const { body } = await guest.order([{ menuId: DISH.paneerBiryani }]);
    const sessionId = (await guest.read("state")).session.id;
    expect((await staff.post("settle", { sessionId })).status).toBe(409);
    await guest.ok("payment", cash);
    expect((await staff.post("settle", { sessionId })).body.code).toBe("not_served");
    expect((await guest.order([{ menuId: DISH.paneerBiryani }])).status).toBe(409);
    await serveOrder(staff, body.order.id);
    await staff.ok("settle", { sessionId });
    for (const tip of [-1, 10_001, 1.005, "5"]) expect((await guest.post("payment", { ...cash, tip })).status).toBeGreaterThanOrEqual(400);
  });

  it("closes a visit only when settled, and starts the next one clean", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 400);
    const { code } = await guest.ok("invite");
    const sessionId = (await guest.read("state")).session.id;
    expect((await staff.post("resetTable", { sessionId })).status).toBe(409);
    await guest.ok("payment", cash);
    await staff.ok("settle", { sessionId });
    await staff.ok("resetTable", { sessionId });
    expect((await guest.get("state")).status).toBe(401);
    expect((await guest.get("receipt")).status).toBe(401);
    expect((await site.browser().sit(5, { inviteCode: code })).status).toBe(404);
    const next = await site.guest(5);
    const state = await next.read("state");
    expect([state.orders, state.shares, state.bill.paid]).toEqual([[], [], false]);
  });

  it("keeps a paid receipt unchanged after menu edits", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 640);
    await guest.ok("payment", cash);
    await staff.ok("settle", { sessionId: (await guest.read("state")).session.id });
    const before = (await guest.get("receipt")).body;
    await staff.ok("menuUpdate", { menuId: DISH.paneerBiryani, price: 999, halfPrice: null, available: true, addon: null });
    site.minutes(30);
    expect((await guest.get("receipt")).body).toBe(before);
  });
});

describe("splitting (08.2)", () => {
  it("divides ₹1,000 by three to the paisa and settles each share once", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 1000);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["Asha", "Ravi", "Noor"] });
    expect(shares.map((share: any) => share.amount)).toEqual([333.34, 333.33, 333.33]);
    for (const [index, share] of shares.entries()) {
      await guest.ok("sharePayment", { shareId: share.id, method: "cash", reference: "" });
      await Promise.all([staff.ok("settleShare", { shareId: share.id }), staff.ok("settleShare", { shareId: share.id })]);
      const state = await guest.read("state");
      expect(state.balance).toBe([666.66, 333.33, 0][index]);
      expect(state.bill.paid).toBe(index === 2);
    }
    expect((await staff.read("staff")).stats.revenue).toBe(1000);
    expect(site.value("SELECT COUNT(*) FROM settlements")).toBe(3);
    expect(site.value("SELECT COUNT(*) FROM receipts")).toBe(1);
  });

  it("records one settlement when two confirmations pass the first check together", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 1000);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["Asha", "Ravi"] });
    const ctx = site.context(new Request(site.origin));
    const visitId = site.value<string>("SELECT id FROM visits");
    const payment = { visitId, shareId: shares[0].id, amountPaise: 50_000, method: "cash" as const, actor: "owner" };
    const results = [await settle(ctx, payment), await settle(ctx, payment)];
    expect(results.map((result) => result.settled)).toEqual([true, false]);
    expect(site.value("SELECT SUM(amount_paise) FROM settlements")).toBe(50_000);
    expect((await settle(ctx, { ...payment, shareId: shares[1].id, amountPaise: 49_999 })).settled).toBe(false);
  });

  it("splits by dish with one payer per line and no paise lost", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const { body } = await guest.order([
      { menuId: DISH.paneerBiryani },
      { menuId: DISH.paneerBiryani, quantity: 2, note: "less oil" },
      { menuId: DISH.paneerBiryani, note: "extra raita" },
    ]);
    const lines = (await guest.read("state")).orders[0].items;
    const names = ["Asha", "Ravi"];
    const assign = (...guests: number[]) => lines.map((line: any, index: number) => ({ lineId: line.id, guest: guests[index] }));
    expect((await guest.post("splitBill", { tip: 0, names, assignments: assign(0, 1, 1) })).body.code).toBe("not_served");
    await serveOrder(staff, body.order.id);
    const twice = [...assign(0, 1, 1), { lineId: lines[0].id, guest: 1 }];
    for (const assignments of [twice, assign(0, 1, 1).slice(1), assign(0, 0, 0), assign(0, 1, 2), [{ lineId: "x", guest: 0 }]])
      expect((await guest.post("splitBill", { tip: 0, names, assignments })).status).toBe(400);
    expect(site.value("SELECT COUNT(*) FROM bill_shares")).toBe(0);
    const { shares } = await guest.ok("splitBill", { tip: 100.01, names, assignments: assign(0, 1, 1) });
    const total = (await guest.read("state")).bill.total;
    expect(Math.round((shares[0].amount + shares[1].amount) * 100)).toBe(Math.round(total * 100));
    expect(shares[1].amount).toBeGreaterThan(shares[0].amount * 2.9);
    expect(site.value("SELECT COUNT(*) FROM share_lines")).toBe(3);
  });

  it("locks a bill once, however many phones press split together", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 900);
    const replies = await Promise.all([1, 2, 3].map(() => guest.post("splitBill", { tip: 0, names: ["A", "B"] })));
    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409, 409]);
    expect(site.value("SELECT SUM(amount_paise) FROM bill_shares")).toBe(90_000);
    expect((await guest.post("splitBill", { tip: 0, names: [] })).status).toBe(400);
    expect((await guest.post("splitBill", { tip: 0, names: Array(13).fill("A") })).status).toBe(400);
  });

  it("warns staff when a bank reference was already given for another share", async () => {
    const site = new Installation();
    site.settings.BANK_TRANSFER_DETAILS = "TEST ONLY";
    const first = await servedBill(site, 500, 5);
    const pay = async (guest: Browser, shareId: string, reference: string) => guest.ok("sharePayment", { shareId, method: "bank", reference });
    const old = (await first.guest.ok("splitBill", { tip: 0, names: ["A", "B"] })).shares;
    await pay(first.guest, old[0].id, "UTR 4021-7788");
    const warned = async () => (await first.staff.read("staff")).shares.filter((share: any) => share.referenceUsed).map((share: any) => share.id);
    expect(await warned()).toEqual([]);
    await first.staff.ok("settleShare", { shareId: old[0].id });
    const second = await servedBill(site, 500, 6);
    const { shares } = await second.guest.ok("splitBill", { tip: 0, names: ["C", "D"] });
    await pay(second.guest, shares[0].id, "utr40217788"); // the same receipt shown again at another table
    await pay(second.guest, shares[1].id, "UTR 9999-0000");
    expect(await warned()).toEqual([shares[0].id]);
    expect((await second.guest.read("state")).shares[0]).not.toHaveProperty("referenceUsed");
    await second.staff.ok("settleShare", { shareId: shares[0].id }); // staff decide, nothing is blocked
  });

  it("offers bank transfer only when details are configured, and never settles it by itself", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 500);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["A"] });
    const pay = { shareId: shares[0].id, method: "bank", reference: "UTR123" };
    expect((await guest.post("sharePayment", pay)).status).toBe(409);
    site.settings.BANK_TRANSFER_DETAILS = "Test account for QA";
    expect((await guest.post("sharePayment", { ...pay, reference: "" })).status).toBe(400);
    await guest.ok("sharePayment", pay);
    expect((await guest.read("state")).bill.paid).toBe(false);
    expect((await staff.read("staff")).shares[0]).toMatchObject({ method: "bank", status: "requested", reference: "UTR123" });
    await staff.ok("settleShare", { shareId: shares[0].id });
    expect((await guest.read("state")).bill.paid).toBe(true);
  });
});

describe("rewards (09.2)", () => {
  it("gives two points for ₹299 of food, ignoring the tip and retries, once per visit", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 299);
    const { code } = await guest.ok("invite");
    const friend = site.browser();
    await friend.sit(5, { inviteCode: code });
    await guest.ok("payment", { ...cash, tip: 500 });
    const sessionId = (await guest.read("state")).session.id;
    await staff.ok("settle", { sessionId });
    await staff.ok("settle", { sessionId });
    expect((await guest.read("state")).rewards).toEqual({ points: 2, walletPoints: 2 });
    expect((await friend.read("state")).rewards.walletPoints).toBe(0);
    await staff.ok("resetTable", { sessionId });
    await guest.sit(5);
    expect((await guest.read("state")).rewards).toEqual({ points: 0, walletPoints: 2 });
  });
});

describe("receipt email and feedback (08.7)", () => {
  it("never undoes a payment when email fails, and stores feedback after settlement", async () => {
    const site = new Installation();
    const { staff, guest } = await servedBill(site, 300);
    expect((await guest.post("review", { rating: 5, comment: "" })).status).toBe(409);
    await guest.ok("payment", cash);
    await staff.ok("settle", { sessionId: (await guest.read("state")).session.id });
    expect((await guest.post("emailReceipt", { email: "guest@example.test" })).status).toBe(409);
    Object.assign(site.settings, { RESEND_API_KEY: "test", RECEIPT_FROM: "orchid@example.test" });
    site.outside = async () => new Response("down", { status: 500 });
    expect((await guest.post("emailReceipt", { email: "guest@example.test" })).status).toBe(502);
    expect((await guest.read("state")).bill.paid).toBe(true);
    const sent: any[] = [];
    site.outside = async (url, init) => {
      sent.push([url, JSON.parse(String(init?.body))]);
      return Response.json({ id: "email" });
    };
    await guest.ok("emailReceipt", { email: "guest@example.test" });
    expect(sent[0][0]).toBe("https://api.resend.com/emails");
    expect(sent[0][1].text).toContain("RECEIPT OR-");
    expect((await guest.post("emailReceipt", { email: "not-an-email" })).status).toBe(400);
    await guest.ok("review", { rating: 4, comment: "Lovely" });
    await guest.ok("review", { rating: 5, comment: "Lovely" });
    expect(site.value("SELECT COUNT(*) FROM reviews")).toBe(1);
    expect((await guest.post("review", { rating: 6, comment: "" })).status).toBe(400);
  });
});

describe("Wi-Fi (09.1)", () => {
  it("shows the password only to guests whose order staff accepted", async () => {
    const site = new Installation();
    Object.assign(site.settings, { WIFI_NETWORK: "Orchid Guest", WIFI_PASSWORD: "qa-only" });
    const staff = await site.staff();
    const guest = await site.guest();
    expect((await guest.read("state")).wifi).toEqual({ configured: true, network: null, password: null });
    const orderId = (await guest.order([{ menuId: DISH.paneerBiryani }])).body.order.id;
    expect((await guest.read("state")).wifi.password).toBeNull();
    await staff.ok("orderStatus", { orderId, status: "cooking" });
    expect((await guest.read("state")).wifi.password).toBe("qa-only");
  });
});
