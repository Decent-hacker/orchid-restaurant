import { describe, expect, it } from "vitest";
import { catalogItems, dish, DISH, Installation, line, serveOrder } from "./harness";

describe("visits and invites (02.4, 06.2, 06.3)", () => {
  it("gives two guests at one table separate bills unless invited", async () => {
    const site = new Installation().withoutSharedTables();
    const first = await site.guest(4);
    const second = await site.guest(4);
    await first.order([{ menuId: DISH.paneerBiryani }]);
    expect((await first.read("state")).orders).toHaveLength(1);
    expect((await second.read("state")).orders).toHaveLength(0);
    const { code } = await first.ok("invite");
    const friend = site.browser();
    expect((await friend.sit(4, { inviteCode: code.toLowerCase() })).status).toBe(200);
    expect((await friend.read("state")).orders).toHaveLength(1);
  });

  it("answers wrong-table, expired, replaced and made-up codes identically", async () => {
    const site = new Installation();
    const host = await site.guest(4);
    const old = (await host.ok("invite")).code;
    const { code } = await host.ok("invite");
    const attempts = [
      await site.browser("10.0.0.1").sit(5, { inviteCode: code }),
      await site.browser("10.0.0.2").sit(4, { inviteCode: old }),
      await site.browser("10.0.0.3").sit(4, { inviteCode: "ZZZZZZZZ" }),
    ];
    site.minutes(24 * 60 + 1);
    attempts.push(await site.browser("10.0.0.4").sit(4, { inviteCode: code }));
    for (const reply of attempts) {
      expect(reply.status).toBe(404);
      expect(reply.body.error).toBe(attempts[0]!.body.error);
      expect(JSON.stringify(reply.body)).not.toContain("token");
    }
  });

  it("limits repeated invite guesses", async () => {
    const site = new Installation();
    const browser = site.browser();
    for (let attempt = 0; attempt < 30; attempt++) await browser.sit(4, { inviteCode: "ZZZZZZZZ" });
    expect((await browser.sit(4, { inviteCode: "ZZZZZZZZ" })).status).toBe(429);
  });

  it("refuses invalid tables and orders without a visit", async () => {
    const site = new Installation();
    for (const table of [0, 13, 1.5, "4", null]) expect((await site.browser().post("session", { table })).status).toBe(400);
    expect((await site.browser().order([{ menuId: DISH.paneerBiryani }])).status).toBe(401);
    expect(site.value("SELECT COUNT(*) FROM visits")).toBe(0);
  });

  it("closes an empty visit when its guest moves table", async () => {
    const site = new Installation();
    const guest = await site.guest(4);
    await guest.sit(6);
    expect(site.value("SELECT GROUP_CONCAT(table_number) FROM visits WHERE status = 'open'")).toBe("6");
  });
});

describe("placing orders (02.3, 06.4, 06.6)", () => {
  it("charges catalogue prices for every dish, whatever price the page claims", async () => {
    const site = new Installation();
    const guest = await site.guest();
    for (let start = 0; start < catalogItems.length; start += 40) {
      const items = catalogItems.slice(start, start + 40);
      const { status, body } = await guest.order(items.map((item) => ({ menuId: item.id, price: 1, unitPrice: 1 })));
      expect(status).toBe(200);
      expect(body.order.total).toBe(items.reduce((sum, item) => sum + item.price, 0));
    }
  });

  it("creates one order for a double tap and for a retry after a lost reply", async () => {
    const site = new Installation();
    const guest = await site.guest();
    const key = crypto.randomUUID();
    const items = [{ menuId: DISH.paneerBiryani, quantity: 2 }];
    const replies = await Promise.all([guest.order(items, key), guest.order(items, key), guest.order(items, key)]);
    expect(new Set(replies.map((reply) => reply.body.order.id)).size).toBe(1);
    await guest.ok("payment", { tip: 0, split: 1, method: "cash" });
    expect((await guest.order(items, key)).body.order.id).toBe(replies[0]!.body.order.id);
    expect(site.value("SELECT COUNT(*) FROM orders")).toBe(1);
    expect(site.value("SELECT COUNT(*) FROM order_lines")).toBe(1);
    expect((await guest.order([{ menuId: DISH.paneerBiryani, quantity: 3 }], key)).status).toBe(409);
  });

  it("accepts a 200 character note and refuses 201", async () => {
    const guest = await new Installation().guest();
    expect((await guest.order([{ menuId: DISH.paneerBiryani, note: "a".repeat(200) }])).status).toBe(200);
    expect((await guest.order([{ menuId: DISH.paneerBiryani, note: "a".repeat(201) }])).status).toBe(400);
  });

  it("writes nothing when any part of an order is invalid", async () => {
    const site = new Installation();
    const guest = await site.guest();
    const good = { menuId: DISH.paneerBiryani };
    for (const bad of [
      { quantity: 0 },
      { quantity: 21 },
      { quantity: 1.5 },
      { portion: "half" },
      { portion: "double" },
      { spice: "volcanic" },
      { addOn: true },
      { menuId: "missing" },
    ])
      expect((await guest.order([good, { ...good, ...bad }])).status, JSON.stringify(bad)).toBeGreaterThanOrEqual(400);
    expect((await guest.order([])).status).toBe(400);
    expect((await guest.post("order", { items: [line(good)], idempotencyKey: "short" })).status).toBe(400);
    expect(site.value("SELECT COUNT(*) FROM orders")).toBe(0);
    expect(site.value("SELECT COUNT(*) FROM order_lines")).toBe(0);
  });

  it("asks for review when a price or availability changed since the page loaded", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const base = { menuId: DISH.paneerBiryani, price: 520, halfPrice: 300, available: true, addon: null };
    await staff.ok("menuUpdate", base);
    const stale = await guest.order([{ menuId: DISH.paneerBiryani }], undefined, { expectedTotal: 498 });
    expect([stale.status, stale.body.code]).toEqual([409, "menu_changed"]);
    expect((await guest.order([{ menuId: DISH.paneerBiryani, portion: "half" }], undefined, { expectedTotal: 300 })).status).toBe(200);
    await staff.ok("menuUpdate", { ...base, available: false });
    expect((await guest.order([{ menuId: DISH.paneerBiryani }])).body.code).toBe("menu_changed");
  });

  it("keeps the purchase price, name, add-on and half portion after the menu changes", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const pairing = dish("Butter Chicken Half");
    const base = { menuId: DISH.paneerBiryani, price: 500, halfPrice: 260.5, available: true, addon: { menuId: pairing.id, price: 99.5 } };
    await staff.ok("menuUpdate", base);
    const { body } = await guest.order([{ menuId: DISH.paneerBiryani, portion: "half", addOn: true, quantity: 2 }]);
    expect(body.order.total).toBe(720);
    await staff.ok("menuUpdate", { ...base, price: 900, halfPrice: null, addon: null });
    const state = await guest.read("state");
    expect(state.bill.subtotal).toBe(720);
    expect(state.orders[0].items[0]).toMatchObject({ name: "Paneer Biryani + Butter Chicken Half", unitPrice: 360, total: 720, portion: "half" });
  });
});

describe("kitchen (07.3, 07.4, 07.5)", () => {
  const twoStations = () => {
    const curry = catalogItems.find((item) => item.station === "Curry")!;
    const tandoor = catalogItems.find((item) => item.station === "Tandoor")!;
    return [{ menuId: curry.id }, { menuId: tandoor.id }];
  };

  it("creates station tickets only once staff accept an order", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const { body } = await guest.order(twoStations());
    expect(site.value("SELECT COUNT(*) FROM station_tickets")).toBe(0);
    const send = { orderId: body.order.id, status: "cooking", etaMinutes: 20 };
    const replies = await Promise.all([staff.post("orderStatus", send), staff.post("orderStatus", send)]);
    expect(replies.map((reply) => reply.status)).toEqual([200, 200]);
    expect(site.value("SELECT COUNT(*) FROM station_tickets")).toBe(2);
    expect(site.value("SELECT COUNT(*) FROM staff_audit WHERE action = 'orderStatus'")).toBe(1);
    const state = await guest.read("state");
    expect(state.orders[0].estimatedReadyAt).toBe(site.now + 20 * 60_000);
  });

  it("is ready only when the last station is, and keeps the estimate across refreshes", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const { body } = await guest.order(twoStations());
    const orderId = body.order.id;
    await staff.ok("orderStatus", { orderId, status: "cooking", etaMinutes: 20 });
    const target = (await guest.read("state")).orders[0].estimatedReadyAt;
    site.minutes(10);
    expect((await staff.ok("stationReady", { orderId, station: "Curry" })).orderReady).toBe(false);
    expect((await guest.read("state")).orders[0]).toMatchObject({ status: "cooking", estimatedReadyAt: target });
    expect((await staff.ok("stationReady", { orderId, station: "Curry" })).orderReady).toBe(false);
    expect((await staff.ok("stationReady", { orderId, station: "Tandoor" })).orderReady).toBe(true);
    expect((await guest.read("state")).orders[0].status).toBe("ready");
    await staff.ok("orderStatus", { orderId, status: "served" });
    expect((await guest.read("state")).orders[0].status).toBe("served");
    expect((await staff.read("staff")).orders[0].status).toBe("served");
  });

  it("never moves an order backwards or skips a step", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest();
    const orderId = (await guest.order([{ menuId: DISH.paneerBiryani }])).body.order.id;
    expect((await staff.post("orderStatus", { orderId, status: "served" })).status).toBe(409);
    await serveOrder(staff, orderId);
    for (const status of ["cooking", "ready", "cancelled"]) expect((await staff.post("orderStatus", { orderId, status })).status).toBe(409);
    expect((await staff.post("orderStatus", { orderId, status: "cooking", etaMinutes: 181 })).status).toBe(400);
  });

  it("counts two bills at one table as one active table", async () => {
    const site = new Installation();
    const staff = await site.staff();
    await site.guest(3);
    await site.guest(3);
    await site.guest(7);
    expect((await staff.read("staff")).stats).toEqual({ activeTables: 2, pendingOrders: 0, openRequests: 0, revenue: 0 });
  });
});

describe("assistance (07.7)", () => {
  it("shows a request at the right table once and clears it after staff act", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const guest = await site.guest(9);
    await Promise.all([guest.ok("request", { kind: "water" }), guest.ok("request", { kind: "water" })]);
    const { requests } = await staff.read("staff");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ tableNumber: 9, kind: "water" });
    site.minutes(1);
    await staff.ok("resolveRequest", { requestId: requests[0].id });
    await staff.ok("resolveRequest", { requestId: requests[0].id });
    expect((await staff.read("staff")).requests).toHaveLength(0);
    const [seen] = (await guest.read("state")).requests;
    expect(seen).toMatchObject({ status: "resolved", resolvedAt: seen.createdAt + 60_000 });
    expect((await guest.post("request", { kind: "champagne" })).status).toBe(400);
    expect((await site.browser().post("request", { kind: "water" })).status).toBe(401);
  });
});
