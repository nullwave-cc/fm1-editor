// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Sound packs against the emulator: the soundbank (../soundbank, served by the dev server at /soundbank/) listed in
// the Library, Ochre sent whole (its ten user slots, channels 1-6 loaded), then three of Gunmetal's ten (only those
// slots change, only the channels whose sound was picked).
import { expect, test, type Page } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
type Slot = { slot: number; used: boolean; engine: number | null; name: string };
type Win = { nwEditor: { fm1: { views: { user(f: number, n: number): Promise<Slot[]>; state(): Promise<{ channels: Array<{ engine: number; name: string }> }> } } } };
// (a channel's name in STATE is the channel's own, BASS or DRUMS, not its sound's: the sounds are checked by engine and in the log)
const ENGINES = ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS", "NOISE", "SLICE", "DRUM", "SUPER"];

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
  return ed;
}
const slots = (ed: Page) => ed.evaluate(async () => {
  const v = (window as unknown as Win).nwEditor.fm1.views;
  return [...await v.user(0, 16), ...await v.user(16, 16)];
});
const channels = (ed: Page) => ed.evaluate(async () => (await (window as unknown as Win).nwEditor.fm1.views.state()).channels.map((c) => ({ engine: c.engine, name: c.name })));
const logs = (ed: Page) => ed.evaluate(() => (window as unknown as { nwEditor: { logs: Array<{ text: string }> } }).nwEditor.logs.map((l) => l.text).join("\n"));

test("a whole pack from the soundbank: Ochre in USER 1-10 and on channels 1-6", async ({ context }) => {
  const ed = await open(context);
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  const pack = ed.locator('.pack[data-pack="ochre"]');
  await expect(pack).toBeVisible();
  for (const n of ["gunmetal", "parallax"]) await expect(ed.locator(`.pack[data-pack="${n}"]`)).toBeVisible();
  await expect(pack.locator("tr")).toHaveCount(10);
  await expect(pack.locator('tr[data-sound="OCHRE SUB"]')).toContainText("USER 1");
  await expect(pack.locator('tr[data-sound="OCHRE SUB"]')).toContainText("CH 1 BASS");

  await pack.locator('[data-act="send-pack"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("USER 1–10");
  await expect(dialog).toContainText("Those slots are empty now");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre: USER 1–10, on channels 1, 2, 3, 4, 5, 6/);

  const sounds = (await pack.locator("tr").evaluateAll((rs) => rs.map((r) => r.getAttribute("data-sound")))) as string[];
  const u = await slots(ed);
  expect(u.slice(0, 10).map((s) => s.name)).toEqual(sounds);
  expect(u.slice(10).every((s) => !s.used)).toBe(true);
  expect((await channels(ed)).map((c) => ENGINES[c.engine])).toEqual(["ANALOG", "PHYS", "VOICE", "SUPER", "VOICE", "DRUM"]);
  await expect.poll(() => logs(ed)).toContain("pack: channel 3 (LEAD): USER 3 DESERT WAIL");
  // the Library's own list of user slots shows them too
  await expect(ed.locator('tr[data-user="0"]')).toContainText("OCHRE SUB");
  expect(errors).toEqual([]);
});

test("three of Gunmetal's ten: only their slots change, only their channels load", async ({ context }) => {
  const ed = await open(context);
  const pack = ed.locator('.pack[data-pack="gunmetal"]');
  await expect(pack.locator("tr")).toHaveCount(10);
  const before = await channels(ed);
  const own = () => ed.evaluate(async () => ((await (window as unknown as { nwEditor: { fm1: { readPresetJson(): Promise<{ name: string; engine: string }> } } })
    .nwEditor.fm1.readPresetJson())));
  const mine = await own();
  await pack.getByRole("button", { name: "None", exact: true }).click();
  await expect(pack.locator('[data-act="send-pack"]')).toBeDisabled();
  for (const i of [1, 4, 8]) await pack.locator(`[data-pick="${i}"]`).check();
  await expect(pack.locator('[data-act="send-pack"]')).toHaveText("Send selected (3)");
  await pack.locator('[data-act="send-pack"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("3 of Gunmetal's sounds go into USER 12, USER 15, USER 19");
  await expect(dialog).toContainText("channels 2 ARP, 5 PAD load their sound; the other channels stay as they are");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Gunmetal: USER 12, USER 15, USER 19, on channels 2, 5/);

  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual([[12, "GATE STAB"], [15, "NEON DREAD"], [19, "TENSION RISER"]]);
  const after = await channels(ed);
  expect(ENGINES[after[1].engine]).toBe("SUPER");
  expect(ENGINES[after[4].engine]).toBe("SUPER");
  expect(ENGINES[before[1].engine]).not.toBe("SUPER");
  await expect.poll(() => logs(ed)).toContain("pack: channel 5 (PAD): USER 15 NEON DREAD");
  for (const c of [0, 2, 3, 5]) expect(after[c]).toEqual(before[c]);
  // the selected channel (1) has its own sound back, though each sound played on it on its way to its slot
  expect(await own()).toMatchObject({ name: mine.name, engine: mine.engine });
});
