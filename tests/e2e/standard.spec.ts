// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1 sounds standard against the emulator: a pack of each kind sent to the user slots (the soundbank's, in the
// standard; a .fm1pack file; a pack's sounds.json from before the standard), then its FM6 sounds and a SUPER sound
// loaded from their slots and read back: the same values as the pack from before the standard (nullwave-pack v1)
// gives when sent itself.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { packToZip, parsePackJson, type PresetJson } from "../../src/protocol";

const EDITOR = process.env.BASE || "/fm1/editor/";
const v1 = (n: string) => readFileSync(new URL(`../unit/fixtures/v1/${n}.json`, import.meta.url), "utf8");
type Read = { name: string; engine: string; params: Record<string, number>; mods?: unknown[]; fm6?: string };
type Ed = { nwEditor: { logs: Array<{ text: string }>; fm1: {
  sendPreset(j: PresetJson, o?: { store?: boolean; slot?: number }): Promise<void>;
  readPresetJson(): Promise<Read>;
  views: { load(ch: number, kind: number, engine: number, index: number): Promise<unknown>; user(f: number, n: number): Promise<Array<{ slot: number; used: boolean; name: string }>> };
} } };

async function open(context: import("@playwright/test").BrowserContext): Promise<Page> {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await ed.getByRole("tab", { name: "Library" }).click();
  await ed.locator('[data-source="packs"]').click();
  return ed;
}
const logs = (ed: Page) => ed.evaluate(() => (window as unknown as Ed).nwEditor.logs.map((l) => l.text).join("\n"));
/** a user slot (0..63) loaded on channel 1 and read back */
const fromSlot = (ed: Page, slot: number) => ed.evaluate(async (s) => {
  const f = (window as unknown as Ed).nwEditor.fm1;
  await f.views.load(0, 1, 0, s);
  return f.readPresetJson();
}, slot);
/** the v1 preset sent itself (played on channel 1, not kept) and read back */
const direct = (ed: Page, j: PresetJson) => ed.evaluate(async (p) => {
  const f = (window as unknown as Ed).nwEditor.fm1;
  await f.sendPreset(p, { store: false });
  return f.readPresetJson();
}, j);
const same = (a: Read, b: Read, what: string) => {
  expect(a.engine, what).toBe(b.engine);
  expect(a.name, what).toBe(b.name);
  expect(a.params, what).toEqual(b.params);
  expect(a.mods, what).toEqual(b.mods);
  expect(a.fm6, what).toBe(b.fm6);
};

/** the pack's sounds of these names, from their slots, against the v1 pack's sent itself */
async function check(ed: Page, v1raw: string, names: string[], slotOf: (name: string) => number) {
  const old = parsePackJson(v1raw);
  for (const n of names) {
    const j = old.sounds.find((s) => s.name === n)!;
    const got = await fromSlot(ed, slotOf(n));
    const want = await direct(ed, j);
    expect(Object.keys(got.params).length, n).toBeGreaterThan(50);
    expect(got.name, n).toBe(n);
    same(got, want, n);
    if (j.engine === "FM6") expect(got.fm6, n).toBe(j.fm6);
  }
}

test("the soundbank's Gunmetal, in the standard: its FM6 sounds and a SUPER sound land as before", async ({ context }) => {
  const ed = await open(context);
  await ed.locator('.packcard[data-pack="gunmetal"]').click();
  await expect(ed.locator(".btable")).toHaveAttribute("data-total", "10");
  await ed.locator('[data-act="send-pack"]').click();
  await ed.getByRole("dialog").getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Gunmetal: USER 11–20, /);
  const slot: Record<string, number> = { "SCREAM GROWL": 10, WARHEAD: 18, "VOLTAGE SCREAM": 12 };
  await check(ed, v1("gunmetal"), Object.keys(slot), (n) => slot[n]);
});

test("a .fm1pack file (Parallax): opened, sent, its FM6 sounds and a SUPER sound land as before", async ({ context }) => {
  const ed = await open(context);
  const zip = packToZip(parsePackJson(v1("parallax")), { license: "MPL-2.0" });
  const pick = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await pick).setFiles({ name: "parallax.fm1pack", mimeType: "application/zip", buffer: Buffer.from(zip) });
  // (told a pack, shown in the Library's packs as a card of its own, picked)
  await expect(ed.locator('.packcard[data-pack="parallax"][data-from="file"]')).toHaveAttribute("aria-pressed", "true");
  await expect(ed.locator(".btable")).toHaveAttribute("data-total", "10");
  await ed.locator('[data-act="send-pack"]').click();
  await ed.getByRole("dialog").getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Parallax: USER 3, /);
  const slot: Record<string, number> = { "GLASS BELLS": 11, "HULL STRIKE": 26, "NEBULA LEAD": 8 };
  await check(ed, v1("parallax"), Object.keys(slot), (n) => slot[n]);
});

test("a pack's sounds.json from before the standard (Rainlight) still opens and lands as before", async ({ context }) => {
  const ed = await open(context);
  const pick = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await pick).setFiles({ name: "rainlight-sounds.json", mimeType: "application/json", buffer: Buffer.from(v1("rainlight")) });
  await expect(ed.locator('.packcard[data-pack="rainlight"][data-from="file"]')).toHaveAttribute("aria-pressed", "true");
  await expect(ed.locator(".btable")).toHaveAttribute("data-total", "10");
  await ed.locator('[data-act="send-pack"]').click();
  await ed.getByRole("dialog").getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Rainlight: USER 1–10/);
  const order = parsePackJson(v1("rainlight")).sounds.map((s) => s.name);
  await check(ed, v1("rainlight"), ["GLASS ECHO", "SKYLINE BRASS"], (n) => order.indexOf(n));
});
