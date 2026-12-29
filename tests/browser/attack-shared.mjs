// Attacks on shared tables: phone codes, the host's yes, and guests who try to be somebody else.
// Started by attack.mjs against its own throwaway server with "sharedtable" switched on. All numbers are made up.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function attackSharedTables({ Client, check, refused, staff, codes, dish, serverLog }) {
  let next = 0;
  const numbers = [];
  const guest = (ip) => Object.assign(new Client(ip), { phone: `98${String(++next).padStart(3, "0")}73519` });
  const ask = (client, table, phone = client.phone) => client.post("phoneCode", { table, tableCode: codes[table], phone });
  const prove = async (client, table) => {
    const { body } = await ask(client, table);
    numbers.push(client.phone);
    client.pass = (await client.ok("phoneVerify", { checkId: body.checkId, code: body.testCode })).pass;
    return client;
  };
  const scan = async (client, table, name) => {
    if (!client.pass) await prove(client, table);
    const seat = await client.ok("session", { table, tableCode: codes[table], name, phonePass: client.pass });
    return Object.assign(client, { token: seat.token, waiting: seat.waiting });
  };
  const tables = async () => (await staff.get("staff")).body.sessions;
  const order = (client, extra = {}) => client.post("order", { idempotencyKey: randomUUID(), items: [{ menuId: dish.id, quantity: 1, portion: "full", spice: "medium", note: "", addOn: false }], ...extra });

  await check("OTP", "nobody sits down without a checked mobile number", async () => {
    const outsider = new Client("203.0.113.90");
    for (const phonePass of [undefined, "", null, 1, {}, [], "x".repeat(43), "' OR '1'='1"])
      refused(await outsider.post("session", { table: 1, tableCode: codes[1], name: "Nobody", phonePass }), 403);
    assert.equal((await tables()).length, 0);
  });
  await check("OTP", "a code cannot be guessed, also with many guesses at once", async () => {
    const guesser = guest("203.0.113.91");
    const { checkId, testCode } = (await ask(guesser, 1)).body;
    const wrong = Array.from({ length: 40 }, (_, index) => String((Number(testCode) + index + 1) % 1_000_000).padStart(6, "0"));
    const replies = await Promise.all(wrong.map((code) => guesser.post("phoneVerify", { checkId, code })));
    assert.equal(replies.filter((reply) => reply.body.code === "code_wrong").length, 5, "more than five guesses were compared");
    for (const reply of replies) refused(reply, 403, 409);
    refused(await guesser.post("phoneVerify", { checkId, code: testCode }), 409);
    return "5 of 40 guesses compared, then the code was dead";
  });
  await check("OTP", "a code works once, and only for its own request", async () => {
    const [one, two] = [guest(), guest()];
    const [first, second] = [(await ask(one, 1)).body, (await ask(two, 1)).body];
    if (first.testCode !== second.testCode) refused(await two.post("phoneVerify", { checkId: second.checkId, code: first.testCode }), 403);
    const replies = await Promise.all(Array.from({ length: 5 }, () => one.post("phoneVerify", { checkId: first.checkId, code: first.testCode })));
    assert.equal(replies.filter((reply) => reply.status === 200).length, 1);
  });
  await check("OTP", "nobody can run up a bill for text messages", async () => {
    const prankster = guest("203.0.113.92");
    const same = await Promise.all(Array.from({ length: 30 }, () => ask(prankster, 2)));
    assert.equal(same.filter((reply) => reply.status === 200).length, 1, "one number was sent several codes at once");
    refused(await prankster.post("phoneCode", { table: 2, phone: "9800000001" }), 403);
    refused(await prankster.post("phoneCode", { table: 2, tableCode: codes[3], phone: "9800000001" }), 403);
    refused(await prankster.post("phoneCode", { table: 2, inviteCode: "AAAAAAAA", phone: "9800000001" }), 404);
    for (const phone of ["+1 900 555 0100", "+44 7700 900123", "+91 1234567890"]) refused(await ask(prankster, 2, phone), 400);
    const many = [];
    for (let batch = 0; batch < 6; batch++) many.push(...(await Promise.all(Array.from({ length: 10 }, (_, index) => ask(prankster, 2, `97${String(batch * 10 + index).padStart(8, "0")}`)))));
    assert.ok(many.some((reply) => reply.status === 429), "60 numbers were sent a code from one table");
    refused(await ask(guest(), 4), 200); // the next table is not affected
  });

  await check("JOIN", "ten phones at the same moment still make one bill with one host", async () => {
    const phones = await Promise.all(Array.from({ length: 10 }, () => prove(guest(), 5)));
    await Promise.all(phones.map((phone, index) => scan(phone, 5, `Guest ${index}`)));
    const open = (await tables()).filter((session) => session.tableNumber === 5);
    assert.equal(open.length, 1);
    assert.equal(phones.filter((phone) => !phone.waiting).length, 1);
    assert.equal(open[0].party.filter((member) => member.role === "host").length, 1);
  });
  await check("JOIN", "a stranger with a photo of the QR code learns nothing and orders nothing", async () => {
    const host = await scan(guest(), 6, "Meera");
    await order(host);
    const stranger = await scan(guest("203.0.113.93"), 6, "Stranger");
    assert.equal(stranger.waiting, true);
    for (const read of ["state", "receipt", "game", "quiz"]) refused(await stranger.get(read), 401);
    for (const [action, body] of [["order", { idempotencyKey: randomUUID(), items: [] }], ["payment", { method: "cash", tip: 0, split: 1 }], ["splitBill", { tip: 0, names: ["A", "B"] }], ["invite", {}], ["request", { kind: "water" }], ["review", { rating: 1 }]])
      refused(await stranger.post(action, body), 401);
    refused(await order(stranger), 401);
    const id = (await host.get("state")).body.party.waiting[0].id;
    const neighbour = await scan(guest(), 7, "Neighbour");
    refused(await stranger.post("joinAnswer", { id, accept: true }), 401);
    refused(await neighbour.post("joinAnswer", { id, accept: true }), 404);
    refused(await stranger.post("joinReview", { id, accept: true }), 401);
    refused(await host.post("joinAnswer", { id, accept: true }, { origin: "https://evil.example" }), 403);
    refused(await host.post("joinAnswer", { id, accept: "yes" }), 400);
    await host.ok("joinAnswer", { id, accept: false });
    refused(await stranger.get("state"), 401);
    refused(await host.post("joinAnswer", { id, accept: true }), 409);
  });
  await check("JOIN", "a guest cannot become the host, act for another guest or touch their order", async () => {
    const host = await scan(guest(), 8, "Rahul");
    const friend = await scan(guest(), 8, "Aman");
    await host.ok("joinAnswer", { id: (await host.get("state")).body.party.waiting[0].id, accept: true });
    const { order: placed } = await order(host).then((reply) => reply.body);
    const { party } = (await tables()).find((session) => session.tableNumber === 8);
    const rahul = party.find((member) => member.role === "host").id;
    await order(friend, { memberId: rahul, member_id: rahul, by: "Rahul", role: "host" });
    const orders = (await host.get("state")).body.orders;
    assert.deepEqual(orders.map((entry) => entry.by).sort(), ["Aman", "Rahul"]);
    for (const [action, body] of [["hostChange", { memberId: party.find((member) => member.name === "Aman").id }], ["orderStatus", { orderId: placed.id, status: "cancelled" }], ["billReopen", { sessionId: "x" }], ["guestsLeft", { sessionId: "x" }], ["teamAdd", { name: "Me" }], ["settle", { sessionId: "x" }]])
      refused(await friend.post(action, body), 401);
    refused(await friend.post("invite"), 403);
    const state = (await friend.get("state")).body;
    assert.deepEqual([state.session.role, state.party.members, state.party.waiting], ["guest", [], []]);
    assert.ok(!JSON.stringify(state).includes("Rahul"));
  });
  await check("JOIN", "a mobile number is needed to take over a seat, knowing the name is not enough", async () => {
    const host = await scan(guest(), 9, "Priya");
    const impostor = await scan(guest("203.0.113.94"), 9, "Priya");
    assert.equal(impostor.waiting, true);
    refused(await host.get("state"), 200);
    refused(await impostor.get("state"), 401);
  });
  await check("JOIN", "guests who left without paying cannot order again or see who sits there next", async () => {
    const before = await scan(guest(), 11, "Before");
    await order(before);
    const { code: inviteCode } = await before.ok("invite");
    const sessionId = (await tables()).find((session) => session.tableNumber === 11).id;
    refused(await before.post("guestsLeft", { sessionId }), 401);
    await staff.ok("guestsLeft", { sessionId });
    const after = await scan(guest(), 11, "After");
    assert.equal(after.waiting, undefined);
    await order(after);
    refused(await order(before), 409);
    const late = await prove(guest(), 11);
    refused(await late.post("joinSession", { table: 11, inviteCode, name: "Late", phonePass: late.pass }), 404);
    const [old, now] = [(await before.get("state")).body, (await after.get("state")).body];
    assert.deepEqual([old.orders.length, now.orders.length, now.party.count], [1, 1, 1]);
    assert.ok(!JSON.stringify(old).includes("After") && !JSON.stringify(now).includes("Before"));
    refused(await staff.post("billReopen", { sessionId }), 409);
    return "old bill still unpaid, new bill separate";
  });
  await check("12", "database commands in a name, number or code are just text", async () => {
    const client = guest("203.0.113.95");
    for (const text of ["' OR 1=1; --", `"; DROP TABLE diners; --`, "\ud800\u0000", "<img src=x onerror=alert(1)>"]) {
      refused(await client.post("phoneCode", { table: 10, tableCode: codes[10], phone: text }), 400);
      refused(await client.post("phoneVerify", { checkId: text, code: text }), 409, 400);
      refused(await client.post("joinAnswer", { id: text, accept: true }), 401);
    }
    const host = await scan(client, 10, "'; DROP TABLE visits;--");
    assert.equal((await host.get("state")).body.party.me, "'; DROP TABLE visits;--");
  });
  await check("all", "no full mobile number leaves the server or reaches its log", async () => {
    const seen = JSON.stringify((await staff.get("staff")).body) + JSON.stringify((await staff.get("team")).body) + serverLog();
    for (const number of numbers) assert.ok(!seen.includes(number), `${number.slice(0, 4)}… can be read`);
    return `${numbers.length} numbers looked for`;
  });
}
