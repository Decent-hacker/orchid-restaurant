import { readdirSync, readFileSync } from "node:fs";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Settings } from "../lib/server/context";
import { openToGuests, seal } from "../lib/server/security";
import { wording } from "../lib/shared/wording";
import { Installation, servedBill } from "./harness";

const settings = vi.hoisted(() => ({}) as Record<string, string | undefined>);
vi.mock("cloudflare:workers", () => ({ env: settings }));
// The framework fills these in when it builds the site.
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("next/image", () => ({ default: () => null }));

const OPEN: Settings = { ENVIRONMENT: "production", GUEST_USE_APPROVED: "yes" };
/** Words that tell a guest that this is not the real thing. */
const TRIAL = /evaluat|installation|website concept|demonstrat|not connected to|reference prices|need restaurant|require restaurant/i;

/** What a visitor reads on each page before touching anything. */
async function pages(now: Settings) {
  for (const name of Object.keys(settings)) delete settings[name];
  Object.assign(settings, now);
  const read = async (load: Promise<{ default: () => ReactElement }>) =>
    renderToStaticMarkup(createElement((await load).default)).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
  return { home: await read(import("../app/page")), dine: await read(import("../app/dine/page")), staff: await read(import("../app/staff/page")), privacy: await read(import("../app/privacy/page")) };
}

describe("a test copy says so, and an approved one does not", () => {
  it("changes only for the live site with a written yes", () => {
    expect(openToGuests(OPEN)).toBe(true);
    for (const change of [{ GUEST_USE_APPROVED: undefined }, { GUEST_USE_APPROVED: "Yes, later" }, { ENVIRONMENT: "staging" }, { ENVIRONMENT: "development" }, { ENVIRONMENT: "prod" }, { ENVIRONMENT: undefined }])
      expect(openToGuests({ ...OPEN, ...change }), JSON.stringify(change)).toBe(false);
  });

  it("warns on every page until then", async () => {
    const trial = wording(false);
    for (const now of [{ ENVIRONMENT: "development" }, { ENVIRONMENT: "production" }, { ENVIRONMENT: "staging", GUEST_USE_APPROVED: "yes" }]) {
      const { home, dine, staff, privacy } = await pages(now);
      for (const text of [trial.faqOrdering, trial.faqDiet, trial.dishes, trial.dining, trial.interior, trial.copyright, trial.footer]) expect(home).toContain(text);
      expect(dine).toContain(trial.dineBanner);
      expect(staff).toContain(trial.staffBanner);
      for (const text of [trial.privacyIntro, trial.privacyData, trial.privacyPayments, trial.privacyFood, trial.privacyRecords]) expect(privacy).toContain(text);
    }
  });

  it("leaves no trace of the test afterwards, on the pages or in any window", async () => {
    for (const [name, text] of Object.entries(await pages(OPEN))) expect(text, name).not.toMatch(TRIAL);
    for (const [name, text] of Object.entries(wording(true))) expect(text, name).not.toMatch(TRIAL);
    // Every such sentence lives in the wording file, so a new one on a page cannot slip past the setting.
    const sources = ["app", "components"].flatMap((folder) => readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".tsx")).map((name) => `${folder}/${name.replaceAll("\\", "/")}`));
    expect(sources.length).toBeGreaterThan(40);
    const rows = sources.flatMap((path) => readFileSync(path, "utf8").split("\n").map((row) => `${path}: ${row.replace(/className="[^"]*"/g, "").trim()}`));
    expect(rows.filter((row) => /evaluat|installation|website concept|demonstrat/i.test(row) && !/: (\/\/|\*|\/\*)/.test(row))).toEqual([]);
  });

  it("tells guests when their details are removed, and only once that is decided", async () => {
    const promise = /removed \d+ days after a visit/;
    for (const GUEST_DATA_DAYS of [undefined, "", "0", "7", "-90", "90.5", "90 days", "99999"]) expect((await pages({ ...OPEN, GUEST_DATA_DAYS })).privacy, String(GUEST_DATA_DAYS)).not.toMatch(promise);
    for (const now of [OPEN, { ENVIRONMENT: "development" }]) expect((await pages({ ...now, GUEST_DATA_DAYS: "90" })).privacy).toContain("removed 90 days after a visit or booking");
  });

  it("keeps test copies out of search engines", () => {
    const reply = (now: Settings) => seal(new Request("https://orchid.example/"), new Response(""), now).headers.get("X-Robots-Tag");
    expect(reply({ ENVIRONMENT: "production" })).toBe("noindex");
    expect(reply(OPEN)).toBeNull();
  });

  it("prints the matching line on the bill and tells the menu's readers", async () => {
    const site = new Installation();
    const { guest } = await servedBill(site, 200);
    expect((await guest.get("receipt")).body).toContain("Private evaluation installation. Not a tax invoice.");
    expect((await guest.read("menu")).demonstration).toBe(true);
    Object.assign(site.settings, OPEN);
    const paper = (await guest.get("receipt")).body as string;
    expect(paper).not.toMatch(TRIAL);
    expect(paper).toContain("\nNot a tax invoice.\n");
    expect((await guest.read("menu")).demonstration).toBe(false);
  });
});
