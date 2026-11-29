// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Mute and solo on the channel strips against the emulator: buttons with firmware that takes them (editor_cmds 70:3,
// STATE ops 7 and 8), each a toggle the FM-1's state answers; shown only, and disabled, with firmware before that.
import { expect, test } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
type Win = { nwEditor: { canMuteSolo: boolean; channel: number; following: boolean; others: number; fm: { channel: number; channels: Array<{ flags: number }> };
  transport(what: string, fn: (v: { play(on: boolean): Promise<unknown> }) => Promise<unknown>): Promise<boolean> } };
async function connected(context: import("@playwright/test").BrowserContext) {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect.poll(() => ed.evaluate(() => !!(window as unknown as Win).nwEditor.fm)).toBe(true);
  return { emu, ed };
}
const chOf = (ed: import("@playwright/test").Page) => ed.evaluate(() => (window as unknown as Win).nwEditor.channel);

test("mute and solo from the channel strips", async ({ context }) => {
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
  await expect.poll(() => ed.evaluate(() => !!(window as unknown as Win).nwEditor.fm)).toBe(true);
  const can = await ed.evaluate(() => (window as unknown as Win).nwEditor.canMuteSolo);
  const m2 = ed.getByRole("button", { name: "Mute channel 2" }), s3 = ed.getByRole("button", { name: "Solo channel 3" });
  const flags = (ch: number) => ed.evaluate((c) => (window as unknown as Win).nwEditor.fm.channels[c].flags, ch);
  if (!can) {
    // (firmware before editor_cmds 70:3: the FM-1's mute and solo shown, not set from here)
    await expect(m2).toBeDisabled();
    await expect(s3).toBeDisabled();
    test.info().annotations.push({ type: "note", description: "this emulator has no STATE ops 7, 8: the toggles were not exercised" });
    return;
  }
  await m2.click();
  await expect(m2).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await flags(1)) & 1).toBe(1);
  await s3.click();
  await expect(s3).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await flags(2)) & 2).toBe(2);
  expect((await flags(1)) & 1).toBe(1);                 // (the other channel's mute kept)
  await m2.click();
  await s3.click();
  await expect(m2).toHaveAttribute("aria-pressed", "false");
  await expect(s3).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await flags(1)) & 3).toBe(0);
  expect(errors).toEqual([]);
});

test("the channel picked in the editor stays picked: playing, muting, soloing, off the FM-1's EDITOR page", async ({ context }) => {
  const { emu, ed } = await connected(context);
  test.skip(!(await ed.evaluate(() => (window as unknown as Win).nwEditor.canMuteSolo)), "this emulator has no STATE ops 7, 8");
  const pick = async (c: number) => { await ed.locator(`.strip[data-ch='${c}'] .sel`).click(); await expect.poll(() => chOf(ed)).toBe(c); };
  await pick(2);
  await ed.evaluate(() => (window as unknown as Win).nwEditor.transport("play", (v) => v.play(true)));
  // M and S on other channels: the selected one stays
  await ed.getByRole("button", { name: "Mute channel 5" }).click();
  await ed.getByRole("button", { name: "Solo channel 1" }).click();
  await ed.waitForTimeout(2500);                       // (STATE pushes keep coming while it plays)
  expect(await chOf(ed)).toBe(2);
  await expect(ed.locator(".strip[data-ch='2']")).toHaveAttribute("aria-selected", "true");
  // silent strips dim: channel 5 muted, and every one but 1 while 1 is soloed
  await expect(ed.locator(".strip[data-ch='4']")).toHaveAttribute("data-silent", "1");
  await expect(ed.locator(".strip[data-ch='0']")).toHaveAttribute("data-silent", "");
  await expect(ed.locator(".strip[data-ch='3']")).toHaveAttribute("data-silent", "1");
  // the keys M and S: the selected channel's
  await ed.locator("body").press("m");
  await expect.poll(async () => (await ed.evaluate(() => (window as unknown as Win).nwEditor.fm.channels[2].flags)) & 1).toBe(1);
  await ed.locator("body").press("m");
  await expect.poll(async () => (await ed.evaluate(() => (window as unknown as Win).nwEditor.fm.channels[2].flags)) & 1).toBe(0);
  // off the FM-1's EDITOR page (HOME), a channel picked in the editor still stays, while it plays
  const home = emu.getByRole("button", { name: "HOME", exact: true });
  if (await home.count()) {
    await home.click();
    await expect.poll(() => ed.evaluate(() => (window as unknown as Win).nwEditor.following)).toBe(false);
  }
  await pick(4);
  await ed.waitForTimeout(2500);
  expect(await chOf(ed)).toBe(4);
  // back as it was
  await ed.getByRole("button", { name: "Mute channel 5" }).click();
  await ed.getByRole("button", { name: "Solo channel 1" }).click();
  await ed.evaluate(() => (window as unknown as Win).nwEditor.transport("stop", (v) => v.play(false)));
});

test("a second editor tab connected in the same browser is told about", async ({ context }) => {
  const { ed } = await connected(context);
  const ed2 = await context.newPage();
  await ed2.goto(`${EDITOR}?emulator`);
  await ed2.getByTestId("connect").click();
  await expect.poll(() => ed.evaluate(() => (window as unknown as Win).nwEditor.others), { timeout: 8000 }).toBe(1);
  await expect(ed.locator(".chans .note.warn")).toContainText("Another editor tab");
  await ed2.getByTestId("connect").click({ trial: true }).catch(() => undefined);
  await ed2.close();
  await expect.poll(() => ed.evaluate(() => (window as unknown as Win).nwEditor.others), { timeout: 10_000 }).toBe(0);
});
