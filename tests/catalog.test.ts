import { describe, expect, it } from "vitest";
import { catalogItems, dish, Installation } from "./harness";

describe("catalogue (05.1, 05.2, 05.7)", () => {
  it("imports 265 unique dishes in 32 sections with 40 combos", async () => {
    const { items } = await new Installation().browser().read("menu");
    expect(items).toHaveLength(265);
    expect(new Set(items.map((item: any) => item.id)).size).toBe(265);
    expect(new Set(items.map((item: any) => item.section)).size).toBe(32);
    expect(items.filter((item: any) => item.category.includes("Combo"))).toHaveLength(40);
  });

  it("keeps the reported image and price mix, with a source for every record", async () => {
    const { items } = await new Installation().browser().read("menu");
    const count = (key: string, match: (value: string) => boolean) =>
      items.filter((item: any) => match(key === "price" ? item.source.label : item.imageLabel)).length;
    expect(count("image", (label) => label === "Swiggy listing photo")).toBe(137);
    expect(count("image", (label) => label === "Dish reference photo")).toBe(80);
    expect(count("image", (label) => label.includes("illustration"))).toBe(48);
    expect(count("price", (label) => label.toLowerCase().includes("printed menu"))).toBe(175);
    expect(count("price", (label) => label.startsWith("Swiggy menu"))).toBe(90);
    expect(items.every((item: any) => item.image && item.source.url)).toBe(true);
    expect(dish("Butter Chicken Half").price).toBe(310);
    expect(dish("Butter Chicken Full").price).toBe(499);
  });

  it("can be imported twice without duplicates or lost staff settings", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const id = catalogItems[0]!.id;
    await staff.ok("menuUpdate", { menuId: id, price: 512.5, halfPrice: 300, available: false, addon: null });
    site.seedCatalog();
    const { items } = await site.browser().read("menu");
    expect(items).toHaveLength(265);
    expect(items[0]).toMatchObject({ price: 512.5, halfPrice: 300, available: false });
    expect(site.value("SELECT COUNT(*) FROM price_references")).toBe(265);
  });

  it("refuses invalid prices and pairings, and signed-out edits", async () => {
    const site = new Installation();
    const staff = await site.staff();
    const [first, second] = catalogItems;
    const base = { menuId: first!.id, price: 100, halfPrice: null, available: true, addon: null };
    for (const bad of [
      { price: -5 },
      { price: 0 },
      { price: 10.555 },
      { price: 50_001 },
      { halfPrice: 100 },
      { halfPrice: -1 },
      { addon: { menuId: first!.id, price: 20 } },
      { addon: { menuId: "missing", price: 20 } },
      { addon: { menuId: second!.id, price: -1 } },
      { available: "yes" },
    ])
      expect((await staff.post("menuUpdate", { ...base, ...bad })).status, JSON.stringify(bad)).toBe(400);
    await staff.ok("menuUpdate", { ...base, menuId: second!.id, available: false });
    expect((await staff.post("menuUpdate", { ...base, addon: { menuId: second!.id, price: 20 } })).status).toBe(400);
    expect((await site.browser().post("menuUpdate", base)).status).toBe(401);
    expect((await site.browser().get("menuSettings")).status).toBe(401);
  });
});
