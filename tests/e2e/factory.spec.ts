// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1's own sounds in the Library: listed without an FM-1, by engine and by type, searched; one played on a
// channel, ticked ones loaded on channels 1..n, the default channels put back; and a song naming factory sounds loaded.
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const EDITOR = process.env.BASE || "/fm1/editor/";
const SONG = fileURLToPath(new URL("./fixtures/factory-lights.song.json", import.meta.url));
const ENGINES = ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS", "NOISE", "SLICE", "DRUM", "SUPER"];
const chans = (ed: Page) => ed.evaluate(async () => (await (window as unknown as { nwEditor: { fm1: { views: { state(): Promise<{ channels: Array<{ engine: number; preset: number }> }> } } } })
  .nwEditor.fm1.views.state()).channels.map((c) => [c.engine, c.preset]));

test("the FM-1's own sounds: listed, searched, played, ticked onto channels, defaults back; a song naming them", async ({ context }) => {
  const ed0 = await context.newPage();
  await ed0.goto(EDITOR);
  await ed0.getByRole("tab", { name: "Library" }).click();
  await ed0.locator('[data-source="factory"]').click();
  const rows0 = ed0.locator(".btable tbody tr[data-sound]");
  await expect(rows0.first()).toBeVisible();                                 // (without an FM-1: the list the editor carries)
  expect(Number(await ed0.locator(".btable").getAttribute("data-total"))).toBeGreaterThan(70);
  await ed0.locator('[data-type="bass"]').click();
  await expect(rows0.locator("td.cat").first()).toHaveText("Bass");
  await ed0.locator('[data-type="bass"]').click();                            // (again: every type)
  await ed0.getByTestId("library-search").fill("kit");
  await expect(rows0).toHaveText([/DRUM KIT/, /DEEP KIT/, /TIGHT KIT/, /PERC KIT/]);
  await ed0.close();

  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await ed.getByRole("tab", { name: "Library" }).click();
  await ed.locator('[data-source="factory"]').click();
  await expect(ed.locator(".bhead")).toContainText("from this FM-1");
  const search = ed.getByTestId("library-search");
  // SUB BASS on channel 3: the strip picks the channel, ▶ plays it there
  await ed.locator(".strip[data-ch='2'] .sel").click();
  await expect(ed.locator(".strip[data-ch='2']")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => ed.evaluate(() => (window as unknown as { nwEditor: { channel: number } }).nwEditor.channel)).toBe(2);
  await search.fill("sub bass");
  await ed.locator('tr[data-engine="ANALOG"][data-sound="SUB BASS"] [data-act="play"]').click();
  await expect.poll(async () => (await chans(ed))[2]).toEqual([0, 7]);
  // three ticked: onto channels 1, 2, 3 in the order ticked
  for (const [e, n] of [["SUPER", "SUPERSAW"], ["FM6", "BELL"], ["DRUM", "DEEP KIT"]]) {
    await search.fill(n.toLowerCase());
    await ed.locator(`tr[data-engine="${e}"][data-sound="${n}"] input[type=checkbox]`).check();
  }
  await ed.locator('[data-act="factory-ticked"]').click();
  await expect.poll(async () => (await chans(ed)).slice(0, 3)).toEqual([[13, 0], [1, 1], [12, 1]]);
  // and what a new song has, back
  await ed.locator('[data-act="factory-defaults"]').click();
  await expect.poll(() => chans(ed)).toEqual([[0, 0], [1, 0], [4, 0], [7, 0], [2, 0], [12, 0]]);

  // a song naming factory sounds, opened with Open file: told a song, sent from the Song tab
  const pick = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await pick).setFiles(SONG);
  await ed.getByRole("dialog").getByRole("button", { name: "Load the song" }).click();
  await expect(ed.getByRole("tab", { name: "Song" })).toHaveAttribute("aria-selected", "true");
  await expect(ed.getByTestId("song-status")).toContainText("Factory Lights loaded", { timeout: 90_000 });
  const want = [["ANALOG", "SUB BASS"], ["LOFI", "ARP 8BIT"], ["ANALOG", "SAW LEAD"], ["FM6", "TINE EP"], ["SUPER", "SQR PAD"], ["DRUM", "DRUM KIT"]];
  expect((await chans(ed)).map(([e]) => ENGINES[e])).toEqual(want.map(([e]) => e));
  expect(errors).toEqual([]);
});
