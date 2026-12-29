import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type Browser, Installation, servedBill } from "./harness";

const KEYS = { RAZORPAY_KEY_ID: "rzp_test_example", RAZORPAY_KEY_SECRET: "example-secret", RAZORPAY_WEBHOOK_SECRET: "example-hook-secret-0001" };
const sign = (secret: string, value: string) => createHmac("sha256", secret).update(value).digest("hex");

/** Stands in for the provider. Nothing in these tests leaves the machine. */
class Provider {
  orders: { id: string; amount: number; currency: string }[] = [];
  payments: Record<string, any[]> = {};
  down = false;
  sent = 0;
  constructor(readonly site: Installation) {
    Object.assign(site.settings, KEYS);
    site.outside = async (url, init) => {
      if (this.down) throw new Error("offline");
      if (url === "https://api.razorpay.com/v1/orders") {
        const { amount, currency } = JSON.parse(String(init?.body));
        const order = { id: `order_${this.orders.length + 1}`, amount, currency };
        this.orders.push(order);
        return Response.json(order);
      }
      const match = /orders\/([^/]+)\/payments$/.exec(url);
      if (match) return Response.json({ items: this.payments[match[1]!] ?? [] });
      throw new Error(`Unexpected call ${url}`);
    };
  }
  capture(orderId: string, amount: number, extra: Record<string, unknown> = {}) {
    const payment = { id: `pay_${orderId}`, order_id: orderId, amount, currency: "INR", status: "captured", ...extra };
    (this.payments[orderId] ??= []).push(payment);
    return payment;
  }
  deliver(payment: any, secret = KEYS.RAZORPAY_WEBHOOK_SECRET) {
    return this.send("payment.captured", { payment: { entity: payment } }, secret);
  }
  /** The time makes every delivery differ, as when the provider sends the same news again. */
  send(event: string, payload: Record<string, unknown>, secret = KEYS.RAZORPAY_WEBHOOK_SECRET) {
    const body = JSON.stringify({ event, payload, created_at: ++this.sent });
    return this.site.webhook(body, sign(secret, body));
  }
}
const success = (orderId: string, paymentId: string) => ({
  razorpay_order_id: orderId,
  razorpay_payment_id: paymentId,
  razorpay_signature: sign(KEYS.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`),
});
const counts = (site: Installation) => ["settlements", "receipts", "reward_ledger"].map((table) => site.value(`SELECT COUNT(*) FROM ${table}`));
const paid = async (guest: Browser) => (await guest.read("state")).bill.paid;

describe("opening checkout (08.4)", () => {
  it("stays off without keys, and refuses live keys outside approved production", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 500);
    expect((await guest.post("razorpayOrder", { tip: 0 })).body.code).toBe("not_configured");
    Object.assign(site.settings, KEYS, { RAZORPAY_KEY_ID: "rzp_live_example" });
    expect((await guest.read("state")).integrations.onlinePayments).toBe(false);
    expect((await guest.post("razorpayOrder", { tip: 0 })).status).toBe(409);
    Object.assign(site.settings, { ENVIRONMENT: "production", LIVE_PAYMENTS_APPROVED: "yes" });
    expect((await guest.read("state")).integrations.onlinePayments).toBe(false);
  });

  it("refuses test cards on the real restaurant, and on a copy that does not say what it is", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 500);
    const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
    const payment = provider.capture(orderId, 50_000);
    for (const name of ["production", "Production", "prod", "live", "", undefined]) {
      site.settings.ENVIRONMENT = name;
      expect((await guest.read("state")).integrations.onlinePayments, String(name)).toBe(false);
      for (const action of ["razorpayOrder", "checkPayment"]) expect((await guest.post(action, { tip: 0 })).body.code).toBe("not_configured");
      await expect(provider.deliver(payment)).rejects.toMatchObject({ code: "not_configured" });
    }
    expect(counts(site)).toEqual([0, 0, 0]);
    for (const name of ["development", "staging"]) {
      site.settings.ENVIRONMENT = name;
      expect((await guest.read("state")).integrations.onlinePayments, name).toBe(true);
    }
  });

  it("lets only one of cash and online win when two phones pay one share at once", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 500);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["A", "B"] });
    const answer = site.outside;
    let cash = 0;
    site.outside = async (url, init) => {
      cash = (await guest.post("sharePayment", { shareId: shares[0].id, method: "cash", reference: "" })).status;
      return answer(url, init);
    };
    expect((await guest.post("shareRazorpayOrder", { shareId: shares[0].id })).status).toBe(200);
    expect(cash).toBe(409);
    site.outside = answer;
    await guest.ok("sharePayment", { shareId: shares[1].id, method: "cash", reference: "" });
    expect((await guest.post("shareRazorpayOrder", { shareId: shares[1].id })).status).toBe(409);
    expect(provider.orders).toHaveLength(1);
  });

  it("charges the stored bill whatever amount the page sends, and reuses one checkout", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 500);
    const first = await guest.ok("razorpayOrder", { tip: 20, amount: 1, total: 1 });
    const again = await guest.ok("razorpayOrder", { tip: 0, amount: 1 });
    expect(first).toMatchObject({ amount: 52_000, currency: "INR", orderId: "order_1", testMode: true });
    expect(again).toEqual(first);
    expect(provider.orders).toHaveLength(1);
    expect(await paid(guest)).toBe(false);
  });

  it("frees the bill when the provider is down", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 500);
    provider.down = true;
    expect((await guest.post("razorpayOrder", { tip: 0 })).status).toBe(502);
    expect((await guest.read("state")).session.paymentStatus).toBe("unpaid");
    const other = await servedBill(site, 500, 6);
    const { shares } = await other.guest.ok("splitBill", { tip: 0, names: ["A", "B"] });
    expect((await other.guest.post("shareRazorpayOrder", { shareId: shares[0].id })).status).toBe(502);
    await other.guest.ok("sharePayment", { shareId: shares[0].id, method: "cash", reference: "" });
    provider.down = false;
    expect((await guest.ok("razorpayOrder", { tip: 0 })).amount).toBe(50_000);
  });

  it("checks the challenge token with the server, for this site and this action", async () => {
    const site = new Installation();
    new Provider(site);
    Object.assign(site.settings, { TURNSTILE_SITE_KEY: "site", TURNSTILE_SECRET_KEY: "secret" });
    const { guest } = await servedBill(site, 500);
    const provider = site.outside;
    let answer: object = { success: true, hostname: "orchid.test", action: "checkout" };
    site.outside = async (url, init) => (url.includes("turnstile") ? Response.json(answer) : provider(url, init));
    expect((await guest.post("razorpayOrder", { tip: 0 })).status).toBe(403);
    for (const bad of [{ success: false }, { success: true, hostname: "other.test", action: "checkout" }, { success: true, hostname: "orchid.test", action: "login" }]) {
      answer = bad;
      expect((await guest.post("razorpayOrder", { tip: 0, challengeToken: "t" })).status).toBe(403);
    }
    answer = { success: true, hostname: "orchid.test", action: "checkout" };
    expect((await guest.post("razorpayOrder", { tip: 0, challengeToken: "t" })).status).toBe(200);
  });

  it("limits checkout attempts", async () => {
    const site = new Installation();
    new Provider(site);
    const { guest } = await servedBill(site, 500);
    for (let attempt = 0; attempt < 6; attempt++) await guest.post("razorpayOrder", { tip: 0 });
    expect((await guest.post("razorpayOrder", { tip: 0 })).status).toBe(429);
  });
});

describe("settling online (08.4, 08.5, 08.6)", () => {
  it("does not trust the browser's success screen", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 500);
    const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
    expect(await guest.ok("razorpayVerify", success(orderId, "pay_fake"))).toMatchObject({ paid: false });
    const forged = { ...success(orderId, "pay_1"), razorpay_signature: "0".repeat(64) };
    expect((await guest.post("razorpayVerify", forged)).status).toBe(400);
    provider.capture(orderId, 50_000);
    expect(await guest.ok("razorpayVerify", success(orderId, `pay_${orderId}`))).toMatchObject({ paid: true });
    expect(counts(site)).toEqual([1, 1, 1]);
  });

  it("waits for the signed event when payments are live", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    Object.assign(site.settings, { RAZORPAY_KEY_ID: "rzp_live_example", ENVIRONMENT: "production", LIVE_PAYMENTS_APPROVED: "yes", TURNSTILE_SITE_KEY: "s", TURNSTILE_SECRET_KEY: "s" });
    const stub = site.outside;
    site.outside = async (url, init) => (url.includes("turnstile") ? Response.json({ success: true, hostname: "orchid.test", action: "checkout" }) : stub(url, init));
    const { guest } = await servedBill(site, 500);
    const { orderId, testMode } = await guest.ok("razorpayOrder", { tip: 0, challengeToken: "t" });
    expect(testMode).toBe(false);
    const payment = provider.capture(orderId, 50_000);
    expect(await guest.ok("razorpayVerify", success(orderId, payment.id))).toMatchObject({ paid: false });
    expect(await guest.ok("checkPayment")).toMatchObject({ paid: false });
    expect(await provider.deliver(payment)).toEqual({ outcome: "settled" });
    expect(await guest.ok("checkPayment")).toMatchObject({ paid: true });
  });

  it("settles a whole bill and one share once, however often events are replayed", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const whole = await servedBill(site, 500, 5);
    const bill = await whole.guest.ok("razorpayOrder", { tip: 0 });
    const payment = provider.capture(bill.orderId, 50_000);
    expect((await provider.deliver(payment)).outcome).toBe("settled");
    expect((await provider.deliver(payment)).outcome).toBe("duplicate");
    const exact = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
    for (let copy = 0; copy < 2; copy++)
      expect((await site.webhook(exact, sign(KEYS.RAZORPAY_WEBHOOK_SECRET, exact))).outcome).toBe("duplicate");
    expect(counts(site)).toEqual([1, 1, 1]);

    const split = await servedBill(site, 1000, 6);
    const { shares } = await split.guest.ok("splitBill", { tip: 0, names: ["A", "B"] });
    const checkout = await split.guest.ok("shareRazorpayOrder", { shareId: shares[1].id });
    expect(checkout.amount).toBe(50_000);
    const part = provider.capture(checkout.orderId, 50_000);
    expect((await Promise.all([provider.deliver(part), provider.deliver(part)])).map((reply) => reply.outcome).sort()).toEqual(["duplicate", "settled"]);
    const state = await split.guest.read("state");
    expect(state.shares.map((share: any) => share.status)).toEqual(["open", "paid"]);
    expect(state.balance).toBe(500);
    expect(state.bill.paid).toBe(false);
    expect((await split.staff.read("staff")).stats.revenue).toBe(1000);
  });

  it("refuses unsigned events and sends mismatches to staff without crediting anyone", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest, staff } = await servedBill(site, 500);
    const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
    const good = { id: "pay_1", order_id: orderId, amount: 50_000, currency: "INR", status: "captured" };
    await expect(provider.deliver(good, "wrong-secret")).rejects.toMatchObject({ status: 401 });
    await expect(site.webhook(JSON.stringify(good), null)).rejects.toMatchObject({ status: 401 });
    const wrong = [{ amount: 100 }, { currency: "USD" }, { status: "authorized" }, { order_id: "order_unknown" }];
    for (const [index, change] of wrong.entries())
      expect((await provider.deliver({ ...good, id: `pay_wrong_${index}`, ...change })).outcome).toBe("needs_review");
    expect(counts(site)).toEqual([0, 0, 0]);
    expect(await paid(guest)).toBe(false);
    const { paymentReviews } = await staff.read("staff");
    expect(paymentReviews).toHaveLength(4);
    await staff.ok("paymentReviewed", { eventId: paymentReviews[0].id });
    expect((await staff.read("staff")).paymentReviews).toHaveLength(3);
  });

  it("finds a delayed payment on the right share without starting a second charge", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest } = await servedBill(site, 900);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["A", "B", "C"] });
    const { orderId } = await guest.ok("shareRazorpayOrder", { shareId: shares[2].id });
    expect((await guest.read("state")).shares[2].status).toBe("pending");
    provider.down = true;
    expect((await guest.post("checkPayment", { shareId: shares[2].id })).status).toBe(502);
    provider.down = false;
    provider.capture(orderId, 30_000);
    expect(await guest.ok("checkPayment", { shareId: shares[2].id })).toEqual({ paid: true, bill: { paid: false } });
    expect((await guest.read("state")).shares.map((share: any) => share.status)).toEqual(["open", "open", "paid"]);
    expect((await guest.post("shareRazorpayOrder", { shareId: shares[2].id })).status).toBe(409);
    expect(provider.orders).toHaveLength(1);
  });

  it("lets staff release an abandoned checkout, and flags money that arrives after it was paid in cash", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest, staff } = await servedBill(site, 500);
    const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
    const sessionId = (await guest.read("state")).session.id;
    expect(await staff.ok("reconcilePayment", { sessionId })).toMatchObject({ paid: false, released: false });
    expect((await guest.post("payment", { tip: 0, split: 1, method: "cash" })).status).toBe(409);
    site.minutes(21);
    expect(await staff.ok("reconcilePayment", { sessionId })).toMatchObject({ released: true });
    await guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    await staff.ok("settle", { sessionId });
    const late = provider.capture(orderId, 50_000);
    expect((await provider.deliver(late)).outcome).toBe("needs_review");
    expect(counts(site)).toEqual([1, 1, 1]);
    expect((await staff.read("staff")).stats.revenue).toBe(500);
  });

  it("accepts a late payment for an unchanged bill, and flags it once the bill has changed", async () => {
    for (const changed of [false, true]) {
      const site = new Installation();
      const provider = new Provider(site);
      const { guest, staff } = await servedBill(site, 500);
      const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
      site.minutes(21);
      const sessionId = (await guest.read("state")).session.id;
      expect(await staff.ok("reconcilePayment", { sessionId })).toMatchObject({ released: true });
      if (changed) site.sqlite.exec("UPDATE visits SET tip_paise = 100");
      expect((await provider.deliver(provider.capture(orderId, 50_000))).outcome).toBe(changed ? "needs_review" : "settled");
      expect((await guest.read("state")).session).toMatchObject(changed ? { status: "open", paymentStatus: "unpaid" } : { status: "paid", paymentMethod: "razorpay" });
      expect(counts(site)).toEqual(changed ? [0, 0, 0] : [1, 1, 1]);
    }
  });

  it("stops staff from taking cash for a share that was just paid online", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest, staff } = await servedBill(site, 500);
    const { shares } = await guest.ok("splitBill", { tip: 0, names: ["A", "B"] });
    const shareId = shares[0].id;
    const { orderId } = await guest.ok("shareRazorpayOrder", { shareId });
    site.minutes(21);
    await staff.ok("reconcilePayment", { shareId });
    await guest.ok("sharePayment", { shareId, method: "cash", reference: "" });
    expect((await provider.deliver(provider.capture(orderId, 25_000))).outcome).toBe("settled");
    expect((await staff.post("settleShare", { shareId })).body.code).toBe("paid_online");
    expect(site.value("SELECT COUNT(*) FROM settlements")).toBe(1);
  });

  it("tells staff once when a paid bill is refunded or disputed, and changes nothing by itself", async () => {
    const site = new Installation();
    const provider = new Provider(site);
    const { guest, staff } = await servedBill(site, 500);
    const { orderId } = await guest.ok("razorpayOrder", { tip: 0 });
    const payment = provider.capture(orderId, 50_000);
    await provider.deliver(payment);
    const refund = { refund: { entity: { id: "rfnd_1", payment_id: payment.id, amount: 50_000 } }, payment: { entity: payment } };
    const dispute = { dispute: { entity: { id: "disp_1", payment_id: payment.id } }, payment: { entity: payment } };
    await expect(provider.send("refund.processed", refund, "wrong-secret")).rejects.toMatchObject({ status: 401 });
    const outcomes = [];
    for (const [event, payload] of [["refund.processed", refund], ["refund.processed", refund], ["payment.dispute.created", dispute], ["payment.failed", { payment: { entity: payment } }]] as const)
      outcomes.push((await provider.send(event, payload)).outcome);
    expect(outcomes).toEqual(["needs_review", "duplicate", "needs_review", "ignored"]);
    expect((await provider.send("refund.processed", { refund: { entity: { id: "rfnd_2", payment_id: "pay_other" } } })).outcome).toBe("ignored");
    const { paymentReviews, stats } = await staff.read("staff");
    expect(paymentReviews.map((review: any) => [review.kind, review.tableNumber]).sort()).toEqual([["dispute", 5], ["refund", 5]]);
    expect(stats.revenue).toBe(500);
    expect(await paid(guest)).toBe(true);
    for (let click = 0; click < 2; click++) await staff.ok("paymentReviewed", { eventId: paymentReviews[0].id });
    await staff.ok("paymentReviewed", { eventId: "made-up" });
    expect(site.value("SELECT COUNT(*) FROM staff_audit WHERE action = 'paymentReviewed'")).toBe(1);
  });
});
