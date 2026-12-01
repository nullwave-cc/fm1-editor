// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The piano roll and the arrangement against the emulator: notes drawn, made longer, moved, their velocity set and
// taken away, read back from the FM-1 (0x71); a drum channel on its lanes; another pattern picked; the song built on
// the timeline (scenes added, a block dragged), written and read back (0x72).
import { expect, test, type Page } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
type W = { nwEditor: { fm1: { views: { readBar(c: number, b: number): Promise<{ notes: Array<{ step: number; note: number; length: number; velocity: number }> }>;
  song(): Promise<{ steps: Array<{ scene: number; bars: number; repeats: number }> }>; state(): Promise<{ channels: Array<{ pattern: number }> }> } } } };
const bar0 = (ed: Page, ch: number) => ed.evaluate(async (c) => (await (window as unknown as W).nwEditor.fm1.views.readBar(c, 0)).notes, ch);

async function open(context: import("@playwright/test").BrowserContext): Promise<Page> {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  return ed;
}

test("the piano roll: draw, lengthen, move, velocity, take away; a kit on its lanes; another pattern", async ({ context }) => {
  const ed = await open(context);
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.getByRole("tab", { name: "Pattern" }).click();
  const grid = ed.locator(".rgrid");
  await expect(grid).toBeVisible();
  const g = (await grid.boundingBox())!;
  const col = g.width / 16;                                    // (one bar, 16 steps across the frame)
  const rowY = async (note: number) => { const r = (await ed.locator(`.rkey[data-note="${note}"]`).boundingBox())!; return r.y + r.height / 2; };

  // draw C4 on step 3, dragged out to four steps
  let y = await rowY(60);
  await ed.mouse.move(g.x + col * 2 + 3, y);
  await ed.mouse.down();
  await ed.mouse.move(g.x + col * 5.9, y, { steps: 6 });
  await ed.mouse.up();
  await expect(ed.getByTestId("roll-status")).toContainText("written: bar 1, 1 note");
  await expect.poll(() => bar0(ed, 0)).toEqual([expect.objectContaining({ step: 2, note: 60, length: 16 })]);

  // move it two steps on and up to E4
  const note = ed.locator(".rnote").first();
  const nb = (await note.boundingBox())!;
  await ed.mouse.move(nb.x + 6, nb.y + nb.height / 2);
  await ed.mouse.down();
  y = await rowY(64);
  await ed.mouse.move(nb.x + 6 + col * 2, y, { steps: 6 });
  await ed.mouse.up();
  await expect.poll(() => bar0(ed, 0)).toEqual([expect.objectContaining({ step: 4, note: 64, length: 16 })]);

  // its velocity, drawn low in the lane under it
  await ed.locator(".rvel").scrollIntoViewIfNeeded();
  const vel = (await ed.locator(".rvel").boundingBox())!;
  const nx = (await ed.locator(".rnote").first().boundingBox())!.x;
  await ed.mouse.move(nx + 2, vel.y + vel.height * 0.75);
  await ed.mouse.down();
  await ed.mouse.up();
  await expect.poll(async () => (await bar0(ed, 0))[0]?.velocity).toBeLessThan(45);
  await expect(ed.getByTestId("note-inspector")).toContainText("E4 · bar 1 · step 5");

  // the arrow keys move the selected note an octave up (Shift), Delete takes it away
  await ed.locator(".rscroll").focus();
  await ed.keyboard.press("Shift+ArrowUp");
  await expect.poll(async () => (await bar0(ed, 0))[0]?.note).toBe(76);
  await ed.keyboard.press("Delete");
  await expect.poll(() => bar0(ed, 0)).toEqual([]);

  // a right-click takes a note away
  y = await rowY(60);
  await ed.mouse.click(g.x + col * 8 + 3, y);
  await expect.poll(async () => (await bar0(ed, 0)).length).toBe(1);
  await ed.mouse.click(g.x + col * 8 + 3, y, { button: "right" });
  await expect.poll(() => bar0(ed, 0)).toEqual([]);

  // the drum channel: its kit's lanes as rows; a SNARE on step 5
  await ed.locator(".strip[data-ch='5'] .sel").click();
  await expect(ed.locator(".rkey")).toHaveText(["KICK", "SNARE", "CLAP", "HATCL", "HATOP", "TOM", "RIM", "BELL"]);
  const kg = (await grid.boundingBox())!;
  const sn = (await ed.locator('.rkey:text-is("SNARE")').boundingBox())!;
  await ed.mouse.click(kg.x + (kg.width / 16) * 4 + 3, sn.y + sn.height / 2);
  await expect.poll(async () => (await bar0(ed, 5)).map((x) => [x.step, x.note])).toContainEqual([4, 38]);

  // another pattern for the channel (stopped: at once), empty
  await ed.getByTestId("pattern-pick").selectOption("2");
  await expect.poll(() => ed.evaluate(async () => (await (window as unknown as W).nwEditor.fm1.views.state()).channels[5].pattern)).toBe(2);
  await expect(ed.getByTestId("roll-info")).toContainText("0 notes");
  expect(errors).toEqual([]);
});

test("the arrangement: scenes added from the palette, a block dragged, the song written", async ({ context }) => {
  const ed = await open(context);
  await ed.getByRole("tab", { name: "Song" }).click();
  const tl = ed.getByTestId("timeline");
  await expect(tl).toBeVisible();
  // start from an empty song
  while (await tl.locator(".tblock").count()) {
    await tl.locator(".tblock").first().click();
    await tl.locator('.tedit button:text-is("Remove")').click();
  }
  for (const s of [0, 1, 2]) await tl.locator(`.tchip[data-add="${s}"]`).click();
  await expect(tl.locator(".tblock")).toHaveCount(3);
  await expect(tl.locator(".tblock .tl")).toHaveText(["S1", "S2", "S3"]);
  // S3 dragged in front of S1
  await tl.locator('.tblock[data-section="2"]').dragTo(tl.locator('.tgap[data-at="0"]'));
  await expect(tl.locator(".tblock .tl")).toHaveText(["S3", "S1", "S2"]);
  // S2 dragged from the palette between S3 and S1
  await tl.locator('.tchip[data-add="1"]').dragTo(tl.locator('.tgap[data-at="1"]'));
  await expect(tl.locator(".tblock .tl")).toHaveText(["S3", "S2", "S1", "S2"]);
  // its section picked on the timeline is edited there: 2 repeats make the block twice as long
  const b1 = tl.locator('.tblock[data-section="1"]');
  if (!/\bsel\b/.test(await b1.getAttribute("class") ?? "")) await b1.click();       // (the one just dropped is picked already)
  const w1 = (await tl.locator('.tblock[data-section="1"]').boundingBox())!.width;
  await ed.getByLabel("Section 2 repeats").fill("2");
  await ed.getByLabel("Section 2 repeats").dispatchEvent("change");
  await expect.poll(async () => (await tl.locator('.tblock[data-section="1"]').boundingBox())!.width).toBeGreaterThan(w1 * 1.8);
  await ed.locator('[data-act="write-song"]').click();
  await expect(ed.getByTestId("song-status")).toContainText("song written: 4 sections");
  expect((await ed.evaluate(async () => (await (window as unknown as W).nwEditor.fm1.views.song()).steps)).map((s) => [s.scene, s.repeats]))
    .toEqual([[2, 1], [1, 2], [0, 1], [1, 1]]);
});
