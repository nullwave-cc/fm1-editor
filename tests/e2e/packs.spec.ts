// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Sound packs against the emulator: the soundbank (../soundbank, served by the dev server at /soundbank/) listed in
// the Library's Sound packs, as cards from its index. Three ways to send: one whole pack (its own user slots, channels
// 1-6 loaded), every pack at once (each to its own block), and the sounds ticked across the packs (each to its pack's
// slot; on an FM-1 with 32 slots, said, with the update a click away).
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
  await ed.locator('[data-source="packs"]').click();
  await expect(ed.locator(".btable")).toHaveAttribute("data-total", /^\d+$/);
  return ed;
}
const slots = (ed: Page) => ed.evaluate(async () => {
  const v = (window as unknown as Win).nwEditor.fm1.views;
  return [...await v.user(0, 16), ...await v.user(16, 16)];
});
const channels = (ed: Page) => ed.evaluate(async () => (await (window as unknown as Win).nwEditor.fm1.views.state()).channels.map((c) => ({ engine: c.engine, name: c.name })));
const logs = (ed: Page) => ed.evaluate(() => (window as unknown as { nwEditor: { logs: Array<{ text: string }> } }).nwEditor.logs.map((l) => l.text).join("\n"));

const card = (ed: Page, p: string) => ed.locator(`.packcard[data-pack="${p}"]`);
const rows = (ed: Page) => ed.locator(".btable tbody tr[data-sound]");
const total = (ed: Page) => ed.locator(".btable").getAttribute("data-total").then(Number);
const search = (ed: Page, q: string) => ed.getByTestId("library-search").fill(q);
const userSlots = (ed: Page) => ed.evaluate(() => (window as unknown as { nwEditor: { userSlots: number } }).nwEditor.userSlots);

test("the packs come from the soundbank's index, as cards; one pack whole: Ochre in its slots and on channels 1-6", async ({ context }) => {
  const ed = await open(context);
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  for (const n of ["ochre", "gunmetal", "parallax", "rainlight"]) await expect(card(ed, n)).toBeVisible();
  await expect(ed.locator('.packcard[data-act="new-pack"]')).toBeVisible();
  await card(ed, "ochre").click();
  await expect.poll(() => total(ed)).toBe(10);
  await expect(rows(ed)).toHaveCount(10);                              // (a pack's ten: one page at 1440 x 900)
  await expect(ed.locator('tr[data-sound="BASALT SUB"]')).toContainText("USER 1");
  await expect(ed.locator('tr[data-sound="BASALT SUB"]')).toContainText("CH 1 BASS");
  // by what each sound is for, in the fixed order
  await expect(rows(ed).locator("td.cat")).toHaveText(["Bass", "Motion", "Lead", "Keys", "Pad", "Drums", "Texture", "Drone", "Hit", "FX"]);
  await expect(ed.locator('tr[data-sound="SAND DERVISH"]')).toContainText("USER 3");
  await expect(ed.getByTestId("pack-start")).toHaveCount(0);           // (each sound its own slot: no start to pick)

  await ed.locator('[data-act="send-pack"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("USER 1–10");
  await expect(dialog).toContainText("Those slots are empty now");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre: USER 1–10, on channels 1, 2, 3, 4, 5, 6/);

  const u = await slots(ed);
  const bySlot = await rows(ed).evaluateAll((rs) => rs.map((r) => [Number(/USER (\d+)/.exec(r.textContent ?? "")![1]), r.getAttribute("data-sound")]));
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual(bySlot.sort((a, b) => (a[0] as number) - (b[0] as number)));
  expect((await channels(ed)).map((c) => ENGINES[c.engine])).toEqual(["ANALOG", "PHYS", "FM6", "PHYS", "VOICE", "DRUM"]);
  await expect.poll(() => logs(ed)).toContain("pack: channel 3 (LEAD): USER 3 SAND DERVISH");
  // the Library's own list of the FM-1's user slots shows them too
  await ed.locator('[data-source="user"]').click();
  await expect(ed.locator('tr[data-user="0"]')).toContainText("BASALT SUB");
  expect(errors).toEqual([]);
});

test("three of Gunmetal's ten, ticked: only their slots change, only their channels load", async ({ context }) => {
  const ed = await open(context);
  await card(ed, "gunmetal").click();
  await expect.poll(() => total(ed)).toBe(10);
  const before = await channels(ed);
  const own = () => ed.evaluate(async () => ((await (window as unknown as { nwEditor: { fm1: { readPresetJson(): Promise<{ name: string; engine: string }> } } })
    .nwEditor.fm1.readPresetJson())));
  const mine = await own();
  await expect(ed.getByTestId("selection")).toHaveCount(0);            // (nothing ticked: no bar)
  for (const n of ["RUSH STUTTER", "STEEL HORIZON", "WARHEAD"]) await ed.locator(`tr[data-sound="${n}"] input[type=checkbox]`).check();
  const bar = ed.getByTestId("selection");
  await expect(bar).toContainText("3 selected");
  await bar.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("3 sounds from Gunmetal go into USER 12, USER 15, USER 19");
  await expect(dialog.getByTestId("channel-plan").locator("select")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Gunmetal: USER 12, USER 15, USER 19, on channels 2, 5/);

  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual([[12, "RUSH STUTTER"], [15, "STEEL HORIZON"], [19, "WARHEAD"]]);
  const after = await channels(ed);
  expect(ENGINES[after[1].engine]).toBe("SUPER");
  expect(ENGINES[after[4].engine]).toBe("SUPER");
  expect(ENGINES[before[1].engine]).not.toBe("SUPER");
  for (const c of [0, 2, 3, 5]) expect(after[c]).toEqual(before[c]);
  // the selected channel (1) has its own sound back, though each sound played on it on its way to its slot
  expect(await own()).toMatchObject({ name: mine.name, engine: mine.engine });
  await bar.locator('[data-act="clear-picked"]').click();
  await expect(ed.getByTestId("selection")).toHaveCount(0);
});

test("by type, across the packs: one sound from each, a search, only their slots change", async ({ context }) => {
  const ed = await open(context);
  expect(await total(ed)).toBe(40);                                  // (every pack, by type, then by slot)
  await expect(rows(ed).first()).toHaveAttribute("data-sound", "BASALT SUB");
  await expect(rows(ed).nth(1)).toContainText("Gunmetal · USER 11");
  await expect(rows(ed).first().locator("td.cat")).toHaveText("Bass");
  // a search narrows it; clearing it brings everything back
  await search(ed, "reese");
  await expect(rows(ed)).toHaveCount(1);
  for (const [p, n] of [["ochre", "SAND DERVISH"], ["gunmetal", "REESE TORQUE"], ["parallax", "STAR SWEEP"]]) {
    await search(ed, n.toLowerCase());
    await ed.locator(`tr[data-of="${p}"][data-sound="${n}"] input[type=checkbox]`).check();
  }
  await search(ed, "");
  expect(await total(ed)).toBe(40);
  const bar = ed.getByTestId("selection");
  await expect(bar).toContainText("3 selected");
  await bar.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("3 sounds from Ochre, Gunmetal, Parallax go into USER 3, USER 18, USER 30");
  await expect(dialog.getByTestId("channel-plan").locator("select")).toHaveCount(1);
  await expect(dialog.locator('select[data-channel="3"]')).toHaveValue("ochre:2");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre, Gunmetal, Parallax: USER 3, USER 18, USER 30, on channel 3/);
  const u = await slots(ed);
  expect(u.filter((s) => s.used).map((s) => [s.slot + 1, s.name])).toEqual([[3, "SAND DERVISH"], [18, "REESE TORQUE"], [30, "STAR SWEEP"]]);
  expect(ENGINES[(await channels(ed))[2].engine]).toBe("FM6");
  // where the Library was is remembered
  await ed.reload();
  await ed.getByRole("tab", { name: "Library" }).click();
  await expect(ed.locator('[data-source="packs"]')).toHaveAttribute("aria-pressed", "true");
});

test("two whole packs at once, ticked: every slot written, one sound a channel, chosen in the dialog", async ({ context }) => {
  const ed = await open(context);
  for (const p of ["ochre", "gunmetal"]) {
    await card(ed, p).click();
    await ed.locator('[data-act="pick-shown"]').check();
  }
  await card(ed, "gunmetal").click();                                 // (no card: every pack)
  const bar = ed.getByTestId("selection");
  await expect(bar).toContainText("20 selected");
  await bar.locator('[data-act="send-types"]').click();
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
  expect(u.filter((s) => s.used).map((s) => s.slot + 1)).toEqual(Array.from({ length: 20 }, (_, k) => k + 1));
  expect((await channels(ed)).map((c) => ENGINES[c.engine])).toEqual(["ANALOG", "PHYS", "FM6", "PHYS", "VOICE", "DRUM"]);

  // again (still ticked), channel 1 from Gunmetal, channel 2 kept as it is
  const before = await channels(ed);
  await bar.locator('[data-act="send-types"]').click();
  dialog = ed.getByRole("dialog");
  await dialog.locator('select[data-channel="1"]').selectOption("gunmetal:0");
  await dialog.locator('select[data-channel="2"]').selectOption("");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 60_000 }).toMatch(/sent Ochre, Gunmetal: .*, on channels 1, 3, 4, 5, 6$/m);
  const after = await channels(ed);
  expect(ENGINES[after[0].engine]).toBe("FM6");
  expect(after[1]).toEqual(before[1]);
});

test("an FM-1 with 32 user slots (older firmware): all four packs ticked, the update to 1.0 offered, the extra ones unticked if wanted", async ({ context }) => {
  const ed = await open(context);
  test.skip(await userSlots(ed) !== 32, "an FM-1 with 32 user slots (fm1 0.1.x: FM1_EMU at a 0.1.x emulator)");
  await ed.locator('[data-act="pick-shown"]').check();
  const bar = ed.getByTestId("selection");
  const over = bar.getByTestId("too-many");
  await expect(over).toContainText("This FM-1 has 32 slots.");
  await expect(over.getByRole("link", { name: "Update to nullwave 1.0 for 64" })).toHaveAttribute("href", /\/fm1\/installer\//);
  await expect(bar.locator('[data-act="send-types"]')).toBeDisabled();
  await over.getByRole("button", { name: "or untick the 8 that don't fit" }).click();
  await expect(ed.getByTestId("too-many")).toHaveCount(0);
  await expect(bar).toContainText("32 selected");
  await bar.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("go into USER 1–32");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // Send all on it: the packs that fit, the rest said
  await expect(ed.getByTestId("all-packs").getByTestId("too-many")).toContainText("Send all leaves out Rainlight");
});

test("all four packs ticked on an FM-1 with 64 user slots (fm1 1.0): each to its slot, 24 left free", async ({ context }) => {
  const ed = await open(context);
  test.skip(await userSlots(ed) !== 64, "an FM-1 with 64 user slots (fm1 1.0)");
  await ed.locator('[data-act="pick-shown"]').check();
  const bar = ed.getByTestId("selection");
  await expect(bar.getByTestId("too-many")).toHaveCount(0);
  await expect(bar).toContainText("40 selected");
  await search(ed, "night sub");
  await expect(ed.locator('tr[data-of="rainlight"][data-sound="NIGHT SUB"]')).toContainText("USER 31");
  await search(ed, "tower rise");
  await expect(ed.locator('tr[data-of="rainlight"][data-sound="TOWER RISE"]')).toContainText("USER 40");
  await bar.locator('[data-act="send-types"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("go into USER 1–40");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // the FM-1's user slots: all 64 listed, a page at a time
  await ed.locator('[data-source="user"]').click();
  await expect(ed.getByTestId("pager")).toContainText("of 64", { timeout: 20_000 });
});

test("Send all packs: every pack whole, each to its own block (64 user slots)", async ({ context }) => {
  test.setTimeout(240_000);
  const ed = await open(context);
  test.skip(await userSlots(ed) !== 64, "an FM-1 with 64 user slots (fm1 1.0)");
  await ed.locator('[data-act="send-all"]').click();
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("Send 4 packs to the FM-1?");
  await expect(dialog).toContainText("go into USER 1–40");
  await expect(dialog.getByTestId("channel-plan").locator("select")).toHaveCount(6);
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 180_000 }).toMatch(/sent Ochre, Gunmetal, Parallax, Rainlight: USER 1–40/);
  const u = await ed.evaluate(async () => {
    const v = (window as unknown as { nwEditor: { fm1: { views: { user(f: number, n: number): Promise<Array<{ slot: number; used: boolean; name: string }>> } } } }).nwEditor.fm1.views;
    const out = []; for (let f = 0; f < 64; f += 16) out.push(...await v.user(f, 16)); return out;
  });
  expect(u.filter((s) => s.used).map((s) => s.slot + 1)).toEqual(Array.from({ length: 40 }, (_, k) => k + 1));
  expect(u[0].name).toBe("BASALT SUB");
  expect(u[10].name).toBe("SCREAM GROWL");
  expect(u[30].name).toBe("NIGHT SUB");
  expect(u[39].name).toBe("TOWER RISE");
});

test("a pack of my own: made, a sound added from another pack, sent whole from its start slot, exported", async ({ context }) => {
  const ed = await open(context);
  await ed.locator('.packcard[data-act="new-pack"]').click();
  let dialog = ed.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Night drive");
  await dialog.getByLabel("Start slot").selectOption("50");
  await dialog.getByRole("button", { name: "Make the pack" }).click();
  await expect(card(ed, "my-night-drive")).toBeVisible();
  await expect(card(ed, "my-night-drive")).toContainText("no sounds yet");
  // a sound from Gunmetal added to it
  await card(ed, "gunmetal").click();
  await ed.locator('tr[data-sound="WARHEAD"]').click();
  await ed.getByTestId("detail").locator('[data-act="add-to-pack"]').click();
  dialog = ed.getByRole("dialog");
  await dialog.getByTestId("pack-choice").selectOption({ label: "Night drive (0)" });
  await dialog.getByRole("button", { name: "Add it" }).click();
  await expect(card(ed, "my-night-drive")).toContainText("1 sound · from USER 50");
  await card(ed, "my-night-drive").click();
  await expect(rows(ed)).toHaveCount(1);
  await expect(rows(ed).first()).toContainText("USER 50");
  // sent whole, like any pack
  await ed.locator('[data-act="send-pack"]').click();
  dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("USER 50");
  await dialog.getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Night drive: USER 50/);
  const u = await ed.evaluate(() => (window as unknown as Win).nwEditor.fm1.views.user(48, 4));
  expect(u.find((s) => s.slot === 49)?.name).toBe("WARHEAD");
  // exported as a .fm1pack; kept across a reload
  const dl = ed.waitForEvent("download");
  await ed.locator('[data-act="export-pack"]').click();
  expect((await dl).suggestedFilename()).toBe("my-night-drive.fm1pack");
  await ed.reload();
  await ed.getByRole("tab", { name: "Library" }).click();
  await expect(card(ed, "my-night-drive")).toBeVisible();
});

test("the packs in the user slots: each slot's pack named, an edit said, the slots filtered by pack", async ({ context }) => {
  const ed = await open(context);
  type Ed = { nwEditor: { sendPreset(j: unknown, o: { store: boolean; slot: number }): Promise<void>;
    fm1: { keepsPacks: boolean; readPresetJson(): Promise<{ name: string; params: Record<string, number> }>; sendPreset(j: unknown, o: { store: boolean; slot: number; pack?: string }): Promise<void>;
      views: { load(c: number, k: number, e: number, i: number): Promise<unknown>; user(f: number, n: number): Promise<Array<{ slot: number; name: string; pack?: string }>> } } } };
  // (from rc4 the FM-1 keeps each slot's pack itself; before, the editor tells them by name and bytes)
  const keeps = await ed.evaluate(() => (window as unknown as Ed).nwEditor.fm1.keepsPacks);
  // a sound of my own in USER 25
  await ed.evaluate(async () => {
    const e = (window as unknown as Ed).nwEditor;
    await e.sendPreset({ ...await e.fm1.readPresetJson(), name: "MY OWN" }, { store: true, slot: 24 });
  });
  await card(ed, "ochre").click();
  await ed.locator('[data-act="send-pack"]').click();
  await ed.getByRole("dialog").getByRole("button", { name: "Send to the FM-1" }).click();
  await expect.poll(() => logs(ed), { timeout: 30_000 }).toMatch(/sent Ochre: USER 1–10/);
  if (keeps) expect((await ed.evaluate(() => (window as unknown as Ed).nwEditor.fm1.views.user(0, 2))).map((u) => u.pack)).toEqual(["OCHRE", "OCHRE"]);
  await ed.evaluate(async () => {
    const e = (window as unknown as Ed).nwEditor;
    // in USER 22 Ochre's CARAVAN with a change, kept as Ochre's (as a save on the FM-1 keeps a pack sound's pack)
    await e.fm1.views.load(0, 1, 0, 1);
    const c = await e.fm1.readPresetJson();
    await e.fm1.sendPreset({ ...c, params: { ...c.params, 7: (c.params[7] ?? 0) > 60 ? 20 : 100 } }, { store: true, slot: 21, pack: "Ochre" });
    // in USER 21 a sound named as Ochre's CARAVAN that isn't it (BASALT SUB's), kept without a pack (the editor's
    // own send: the lists read again)
    await e.fm1.views.load(0, 1, 0, 0);
    await e.sendPreset({ ...await e.fm1.readPresetJson(), name: "CARAVAN" }, { store: true, slot: 20 });
  });

  // the Library's user slots
  await ed.locator('[data-source="user"]').click();
  await expect(ed.locator('tr[data-user="1"] td.size')).toHaveText("USER 2 · Ochre");
  await search(ed, "caravan");
  await expect(ed.locator('tr[data-user="20"] td.size')).toHaveText(keeps ? "USER 21" : "USER 21 · Ochre, edited");
  await expect(ed.locator('tr[data-user="21"] td.size')).toHaveText("USER 22 · Ochre, edited");
  await search(ed, "");
  // by pack
  const of = ed.getByTestId("user-filter");
  await of.selectOption("ochre");
  await expect(ed.locator("tr[data-user]")).toHaveCount(keeps ? 11 : 12);        // (its ten, and the CARAVANs said to be its)
  await of.selectOption("none");
  await expect(ed.locator("tr[data-user] td.name")).toHaveText(keeps ? ["CARAVAN", "MY OWN"] : ["MY OWN"]);
  await of.selectOption("");
  // "Keep in a user slot…": the slots named with their packs, the first picked
  await search(ed, "my own");
  await ed.locator('tr[data-user="24"]').click();
  await ed.getByTestId("detail").locator('[data-act="keep-slot"]').click();
  let dialog = ed.getByRole("dialog");
  await expect(dialog.locator("#slot option").nth(3)).toHaveText("USER 4 · OUD STRINGS · Ochre");
  await expect(dialog.locator("#slot option").nth(29)).toHaveText("USER 30");
  await expect(dialog.locator("#slot")).toHaveValue("0");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  // the pack's dialog: what it replaces, with its pack
  await ed.locator('[data-source="packs"]').click();
  if (await card(ed, "ochre").getAttribute("aria-pressed") !== "true") await card(ed, "ochre").click();   // (the card picked before is still picked)
  await ed.locator('[data-act="send-pack"]').click();
  dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("Holding something now, and replaced: USER 1 · BASALT SUB · Ochre, USER 2 · CARAVAN · Ochre,");
  await dialog.getByRole("button", { name: "Cancel" }).click();
});
