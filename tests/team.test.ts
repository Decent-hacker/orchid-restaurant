import { describe, expect, it } from "vitest";
import { Installation, migrationFiles, readMigration, servedBill, STAFF_KEY } from "./harness";

const add = async (site: Installation, name: string) => {
  const owner = await site.staff();
  return { owner, ...(await owner.ok<{ id: string; key: string }>("teamAdd", { name })) };
};
const signIn = async (site: Installation, key: string, ip?: string) => {
  const browser = site.browser(ip);
  return { browser, reply: await browser.post("staffLogin", { key }) };
};

describe("a sign-in for each person on the team", () => {
  it("gives a key once, keeps only its hash, and signs that person in", async () => {
    const site = new Installation();
    const { id, key } = await add(site, "Asha");
    expect(key).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/);
    expect(JSON.stringify(site.sqlite.prepare("SELECT * FROM staff_members").all())).not.toContain(key.replaceAll("-", ""));
    const { browser, reply } = await signIn(site, ` ${key.toLowerCase().replaceAll("-", " ")} `);
    expect(reply.status).toBe(200);
    expect((await browser.read("staff")).me).toEqual({ name: "Asha", owner: false });
    expect((await (await site.staff()).read("staff")).me).toEqual({ name: null, owner: true });
    expect(site.value<string>("SELECT member_id FROM staff_sessions WHERE member_id IS NOT NULL")).toBe(id);
  });

  it("lets everyone do the restaurant's work, and only the main key manage the team", async () => {
    const site = new Installation();
    const { id, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(5);
    await guest.ok("request", { kind: "water" });
    const { requests } = await asha.read("staff");
    await asha.ok("resolveRequest", { requestId: requests[0].id });
    for (const [action, body] of [["teamAdd", { name: "Ravi" }], ["teamKey", { id }], ["teamRemove", { id }]] as const) {
      const refused = await asha.post(action, body);
      expect([refused.status, refused.body.code], action).toEqual([403, "owner_only"]);
      expect((await guest.post(action, body)).status, action).toBe(401);
    }
    expect((await asha.get("team")).status).toBe(403);
    expect((await guest.get("team")).status).toBe(401);
    expect(site.value("SELECT COUNT(*) FROM staff_members")).toBe(1);
  });

  it("names the person behind each change, also after they have left", async () => {
    const site = new Installation();
    const { owner, id, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(7);
    const { body } = await guest.order([{ menuId: "swiggy-biryani-ki-bahaar-paneer-biryani" }]);
    for (const status of ["cooking", "ready"]) await asha.ok("orderStatus", { orderId: body.order.id, status });
    site.minutes(1);
    await owner.ok("orderStatus", { orderId: body.order.id, status: "served" });
    await guest.ok("payment", { method: "cash", tip: 0, split: 1 });
    const visit = site.value<string>("SELECT id FROM visits");
    await asha.ok("settle", { sessionId: visit });
    await asha.ok("resetTable", { sessionId: visit });
    await owner.ok("tableCodeChange", { table: 3 });
    site.minutes(1);
    await owner.ok("teamRemove", { id });
    const { history, members } = await owner.read("team");
    const lines = history.map((entry: { who: string | null; what: string; table: number | null }) => `${entry.who ?? "main"}: ${entry.what} @${entry.table}`);
    expect(members).toEqual([]);
    expect(lines[0]).toBe("main: removed Asha from the team @null");
    expect(lines).toContain("Asha: sent an order to the kitchen @7");
    expect(lines).toContain("Asha: marked an order ready @7");
    expect(lines).toContain("main: marked an order served @7");
    expect(lines.some((line: string) => /^Asha: confirmed ₹[\d,.]+ received in cash @7$/.test(line))).toBe(true);
    expect(lines).toContain("Asha: closed the guest session @7");
    expect(lines).toContain("main: replaced the table’s QR code @3");
    expect(lines).toContain("main: added Asha to the team @null");
  });

  it("ends a person's access at once when their key is replaced or they are removed", async () => {
    const site = new Installation();
    const { owner, id, key } = await add(site, "Asha");
    const [tablet, phone] = [await signIn(site, key), await signIn(site, key)];
    const { key: next } = await owner.ok<{ key: string }>("teamKey", { id });
    for (const { browser } of [tablet, phone]) expect((await browser.get("staff")).status).toBe(401);
    expect((await signIn(site, key)).reply.status).toBe(401);
    const again = await signIn(site, next);
    expect(again.reply.status).toBe(200);
    await owner.ok("teamRemove", { id });
    expect((await again.browser.get("staff")).status).toBe(401);
    expect((await again.browser.post("tableCodeChange", { table: 1 })).status).toBe(401);
    expect((await signIn(site, next)).reply.status).toBe(401);
    expect((await owner.post("teamRemove", { id })).status).toBe(404);
    expect((await owner.post("teamKey", { id })).status).toBe(404);
    expect((await owner.get("staff")).status).toBe(200); // the main key is not disturbed
  });

  it("keeps two people apart and still counts wrong keys", async () => {
    const site = new Installation();
    const { owner } = await add(site, "Asha");
    const twin = await owner.post("teamAdd", { name: "asha" });
    expect([twin.status, twin.body.code]).toEqual([409, "name_taken"]);
    for (const name of ["", "   ", "x".repeat(41), 5]) expect((await owner.post("teamAdd", { name })).status).toBe(400);
    const guesser = "198.51.100.7";
    for (let attempt = 0; attempt < 8; attempt++) expect((await signIn(site, `AAAA-BBBB-CCCC-DDD${attempt + 2}`, guesser)).reply.status).toBe(401);
    expect((await signIn(site, STAFF_KEY, guesser)).reply.status).toBe(429);
  });

  it("records the jobs that left no name before", async () => {
    const site = new Installation();
    site.settings.OPERATIONS_FEATURES = "service,waitlist,arrival";
    const { owner, key } = await add(site, "Asha");
    const { browser: asha } = await signIn(site, key);
    const guest = await site.guest(2);
    await guest.ok("request", { kind: "napkins" });
    const requestId = (await asha.read("staff")).requests[0].id;
    for (let twice = 0; twice < 2; twice++) await asha.ok("acknowledgeRequest", { requestId });
    for (let twice = 0; twice < 2; twice++) await asha.ok("resolveRequest", { requestId });
    const { history } = await owner.read("team");
    const mine = history.filter((entry: { who: string }) => entry.who === "Asha").map((entry: { what: string }) => entry.what);
    expect(mine.sort()).toEqual(["resolved a guest request", "went to a guest request"]); // once each
  });

  it("keeps earlier sign-ins working when the new table is added", async () => {
    const site = new Installation({ migrations: migrationFiles.filter((name) => name < "0010"), seed: false });
    site.sqlite.exec("INSERT INTO staff_sessions VALUES ('earlier', 1, 9999999999999, NULL); INSERT INTO staff_audit VALUES ('a', 'staff:earlier1', 'tableCodeChange', 'table:4', '', 5)");
    for (const name of migrationFiles.filter((entry) => entry >= "0010")) site.sqlite.exec(readMigration(name));
    site.seedCatalog();
    expect(site.value("SELECT COUNT(*) FROM staff_sessions WHERE member_id IS NULL")).toBe(1);
    const { history } = await (await site.staff()).read("team");
    expect(history).toMatchObject([{ who: null, what: "replaced the table’s QR code", table: 4 }]);
  });

  it("does not change who may confirm money", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 200);
    await guest.ok("payment", { method: "cash", tip: 0, split: 1 });
    expect((await guest.post("settle", { sessionId: site.value<string>("SELECT id FROM visits") })).status).toBe(401);
  });
});
