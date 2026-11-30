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

test("a whole pack from the soundbank: Ochre in its slots (by type across the packs) and on channels 1-6", async ({ context }) => {
  const ed = await open(context);
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  const pack = ed.locator('.pack[data-pack="ochre"]');
  await expect(pack).toBeVisible();
  for (const n of ["gunmetal", "parallax"]) await expect(ed.locator(`.pack[data-pack="${n}"]`)).toBeVisible();
  await expect(pack.locator("tr[data-sound]")).toHaveCount(10);
  await expect(pack.locator('tr[data-sound="BASALT SUB"]')).toContainText("USER 1");
  await expect(pack.locator('tr[data-sound="BASALT SUB"]')).toContainText("CH 1 BASS");
  // grouped by what each sound is for, in the fixed order
  await expect(pack.locator("tr.cathead")).toHaveText(["Bass", "Motion", "Lead", "Keys", "Pad", "Drums", "Texture", "Drone", "Hit", "FX"]);
  await expect(pack.locator('tr[data-sound="SAND DERVISH"]')).toContainText("USER 7");
  await expect(pack.getByTestId("pack-start")).toHaveCount(0);           // (each sound its own slot: no start to pick)

  await pack.locator('[data-act="send-pack"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("USER 1, USER 4, USER 7, USER 10, USER 13, USER 16, USER 19, USER 22, USER 25, USER 28");
  await expect(dialog).toContainText("Those slots are empty now");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre: USER 1, USER 4, .*USER 28, on channels 1, 2, 3, 4, 5, 6/);

  const u = await slots(ed);
  const bySlot = await pack.locator("tr[data-sound]").evaluateAll((rs) => rs.map((r) => [Number(/USER (\d+)/.exec(r.textContent ?? "")![1]), r.getAttribute("data-sound")]));
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual(bySlot.sort((a, b) => (a[0] as number) - (b[0] as number)));
  expect((await channels(ed)).map((c) => ENGINES[c.engine])).toEqual(["ANALOG", "PHYS", "FM6", "PHYS", "VOICE", "DRUM"]);
  await expect.poll(() => logs(ed)).toContain("pack: channel 3 (LEAD): USER 7 SAND DERVISH");
  // the Library's own list of user slots shows them too
  await expect(ed.locator('tr[data-user="0"]')).toContainText("BASALT SUB");
  expect(errors).toEqual([]);
});

test("three of Gunmetal's ten: only their slots change, only their channels load", async ({ context }) => {
  const ed = await open(context);
  const pack = ed.locator('.pack[data-pack="gunmetal"]');
  await expect(pack.locator("tr[data-sound]")).toHaveCount(10);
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
  await expect(dialog).toContainText("3 of Gunmetal's sounds go into USER 5, USER 14, USER 26");
  await expect(dialog).toContainText("channels 2 MOTION, 5 PAD load their sound; the other channels stay as they are");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Gunmetal: USER 5, USER 14, USER 26, on channels 2, 5/);

  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual([[5, "RUSH STUTTER"], [14, "STEEL HORIZON"], [26, "WARHEAD"]]);
  const after = await channels(ed);
  expect(ENGINES[after[1].engine]).toBe("SUPER");
  expect(ENGINES[after[4].engine]).toBe("SUPER");
  expect(ENGINES[before[1].engine]).not.toBe("SUPER");
  await expect.poll(() => logs(ed)).toContain("pack: channel 5 (PAD): USER 14 STEEL HORIZON");
  for (const c of [0, 2, 3, 5]) expect(after[c]).toEqual(before[c]);
  // the selected channel (1) has its own sound back, though each sound played on it on its way to its slot
  expect(await own()).toMatchObject({ name: mine.name, engine: mine.engine });
});

test("by type, across the packs: one sound from each, a search, only their slots change", async ({ context }) => {
  const ed = await open(context);
  await expect(ed.locator('.pack[data-pack="ochre"] tr[data-sound]')).toHaveCount(10);
  await ed.locator('[data-view="type"]').click();
  const list = ed.getByTestId("by-type");
  await expect(list.locator("tr[data-sound]")).toHaveCount(40);                 // (the four packs: Rainlight unticked, no slots of its own)
  // the three basses first, by slot: Ochre's, Gunmetal's, Parallax's
  await expect(list.locator("tr[data-sound]").first()).toHaveAttribute("data-sound", "BASALT SUB");
  await expect(list.locator("tr[data-sound]").nth(1)).toContainText("Gunmetal · USER 2");
  await expect(list.locator("tr.cathead").first()).toHaveText("Bass");
  // a search narrows it; clearing it brings everything back
  await ed.getByTestId("packs-search").fill("reese");
  await expect(list.locator("tr[data-sound]")).toHaveCount(1);
  await ed.getByTestId("packs-search").fill("");
  await list.getByRole("button", { name: "None", exact: true }).click();
  await expect(list.locator('[data-act="send-types"]')).toBeDisabled();
  for (const [p, n] of [["ochre", "SAND DERVISH"], ["gunmetal", "REESE TORQUE"], ["parallax", "STAR SWEEP"]])
    await list.locator(`tr[data-of="${p}"][data-sound="${n}"] input[type=checkbox]`).check();
  await expect(list.locator('[data-act="send-types"]')).toHaveText("Send selected (3)");
  await list.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("3 sounds from Ochre, Gunmetal, Parallax go into USER 7, USER 23, USER 30");
  await expect(dialog.getByTestId("channel-plan").locator("select")).toHaveCount(1);
  await expect(dialog.locator('select[data-channel="3"]')).toHaveValue("ochre:2");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre, Gunmetal, Parallax: USER 7, USER 23, USER 30, on channel 3/);
  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual([[7, "SAND DERVISH"], [23, "REESE TORQUE"], [30, "STAR SWEEP"]]);
  expect(ENGINES[(await channels(ed))[2].engine]).toBe("FM6");
  // the view is remembered
  await ed.reload();
  await ed.getByRole("tab", { name: "Library" }).click();
  await expect(ed.getByTestId("by-type")).toBeVisible();
});

test("two whole packs at once: every slot written, one sound a channel, chosen in the dialog", async ({ context }) => {
  const ed = await open(context);
  await expect(ed.locator('.pack[data-pack="parallax"] tr[data-sound]')).toHaveCount(10);
  await ed.locator('.pack[data-pack="parallax"]').getByRole("button", { name: "None", exact: true }).click();
  await ed.locator('.pack[data-pack="rainlight"]').getByRole("button", { name: "None", exact: true }).click();   // (its own slots too, since 1.5.0)
  await ed.locator('[data-view="type"]').click();
  const list = ed.getByTestId("by-type");
  await expect(list.locator('[data-act="send-types"]')).toHaveText("Send selected (20)");
  await list.locator('[data-act="send-types"]').click();
  let dialog = ed.getByRole("dialog");
  const plan = dialog.getByTestId("channel-plan");
  // each channel: the first sound made for it by slot (Ochre's), the others to choose from, or keep
  await expect(plan.locator("select")).toHaveCount(6);
  await expect(plan.locator('select[data-channel="1"]')).toHaveValue("ochre:0");
  await expect(plan.locator('select[data-channel="1"] option')).toHaveText(["BASALT SUB · Ochre", "SCREAM GROWL · Gunmetal", "keep its sound"]);
  await expect(plan).toContainText("CH 1 BASS");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 60_000 }).toMatch(/sent Ochre, Gunmetal: .*, on channels 1, 2, 3, 4, 5, 6/);
  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => s.slot + 1)).toEqual([1, 2, 4, 5, 7, 8, 10, 11, 13, 14, 16, 17, 19, 20, 22, 23, 25, 26, 28, 29]);
  expect((await channels(ed)).map((c) => ENGINES[c.engine])).toEqual(["ANALOG", "PHYS", "FM6", "PHYS", "VOICE", "DRUM"]);

  // again, channel 1 from Gunmetal, channel 2 kept as it is
  const before = await channels(ed);
  await list.locator('[data-act="send-types"]').click();
  dialog = ed.getByRole("dialog");
  await dialog.locator('select[data-channel="1"]').selectOption("gunmetal:0");
  await dialog.locator('select[data-channel="2"]').selectOption("");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 60_000 }).toMatch(/sent Ochre, Gunmetal: .*, on channels 1, 3, 4, 5, 6$/m);
  const after = await channels(ed);
  expect(ENGINES[after[0].engine]).toBe("FM6");
  expect(after[1]).toEqual(before[1]);
});

const userSlots = (ed: Page) => ed.evaluate(() => (window as unknown as { nwEditor: { userSlots: number } }).nwEditor.userSlots);

test("all four packs picked by type: 40 sounds for 32 user slots, said plainly, the extra ones unticked in one click", async ({ context }) => {
  const ed = await open(context);
  test.skip(await userSlots(ed) !== 32, "an FM-1 with 32 user slots (fm1 0.1.x: FM1_EMU at a 0.1.x emulator)");
  await expect(ed.locator('.pack[data-pack="rainlight"] tr[data-sound]')).toHaveCount(10);
  await ed.locator('[data-view="type"]').click();
  const list = ed.getByTestId("by-type");
  await list.getByRole("button", { name: "All", exact: true }).click();
  const over = list.getByTestId("too-many");
  await expect(over).toContainText("40 sounds picked; the FM-1 has 32 user slots, so 32 fit. Left out:");
  await expect(over).toContainText("(Rainlight)");
  await expect(list.locator('[data-act="send-types"]')).toBeDisabled();
  await over.getByRole("button", { name: "Untick the 8 that don't fit" }).click();
  await expect(list.getByTestId("too-many")).toHaveCount(0);
  await expect(list.locator('[data-act="send-types"]')).toHaveText("Send selected (32)");
  await expect(list.locator('[data-act="send-types"]')).toBeEnabled();
  await list.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("go into USER 1–32");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});

test("all four packs on an FM-1 with 64 user slots (fm1 1.0): all 40 sounds go in, each to its slot", async ({ context }) => {
  test.setTimeout(240_000);
  const ed = await open(context);
  test.skip(await userSlots(ed) !== 64, "an FM-1 with 64 user slots (fm1 1.0)");
  await expect(ed.locator('.pack[data-pack="rainlight"] tr[data-sound]')).toHaveCount(10);
  await ed.locator('[data-view="type"]').click();
  const list = ed.getByTestId("by-type");
  const all = list.getByRole("button", { name: "All", exact: true });
  if (await all.isEnabled()) await all.click();          // (every pack with its own slots starts ticked: all 40 already)
  await expect(list.getByTestId("too-many")).toHaveCount(0);
  await expect(list.locator('tr[data-of="rainlight"][data-sound="NIGHT SUB"]')).toContainText("USER 31");
  await expect(list.locator('tr[data-of="rainlight"][data-sound="TOWER RISE"]')).toContainText("USER 40");
  await expect(list.locator('[data-act="send-types"]')).toHaveText("Send selected (40)");
  await list.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("go into USER 1–40");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 180_000 }).toMatch(/sent (Ochre|Gunmetal|Parallax|Rainlight)(, (Ochre|Gunmetal|Parallax|Rainlight)){3}: USER 1–40/);
  const u = await ed.evaluate(async () => {
    const v = (window as unknown as { nwEditor: { fm1: { views: { user(f: number, n: number): Promise<Array<{ slot: number; used: boolean; name: string }>> } } } }).nwEditor.fm1.views;
    const out = []; for (let f = 0; f < 64; f += 16) out.push(...await v.user(f, 16)); return out;
  });
  expect(u.filter((s) => s.used).map((s) => s.slot + 1)).toEqual(Array.from({ length: 40 }, (_, k) => k + 1));
  expect(u[30].name).toBe("NIGHT SUB");
  expect(u[39].name).toBe("TOWER RISE");
  // the Library's own list of user slots pages through all 64
  await expect(ed.getByRole("button", { name: "USER 49–64" })).toBeVisible();
});
