// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The top bar's transport follows the FM-1: PLAY becomes a red stop while it plays, whether the editor or the FM-1's
// own PLAY started it; and M and S on a firmware without mute and solo for the editor say why when clicked.
import { expect, test } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
type Win = { nwEditor: { fm1: { views: { ver: Record<number, number> } }; emit(t: string): void } };

test("PLAY turns into a stop while the FM-1 plays, started here or on the FM-1", async ({ context }) => {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  const play = ed.getByTestId("playing");
  await expect(play).toBeEnabled();
  await expect(play).toHaveAttribute("aria-label", "Play");
  await play.click();
  await expect(play).toHaveAttribute("aria-label", "Stop");
  await expect(play).toHaveAttribute("data-on", "1");
  await expect(play.locator("rect")).toHaveCount(1);                 // (the stop square)
  await expect(ed.locator(".beat")).toHaveAttribute("data-on", "1");
  await play.click();
  await expect(play).toHaveAttribute("aria-label", "Play");
  await expect(play.locator("path")).toHaveCount(1);                 // (the play triangle)
  // the FM-1's own PLAY: the editor follows its state
  const fmPlay = emu.getByRole("button", { name: /^PLAY/ }).first();
  // (a press held a moment, as a finger does: the FM-1 scans its buttons every few milliseconds)
  const press = async () => {
    const b = (await fmPlay.boundingBox())!;
    await emu.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await emu.mouse.down();
    await emu.waitForTimeout(150);
    await emu.mouse.up();
  };
  await press();
  await expect(play).toHaveAttribute("aria-label", "Stop");
  await emu.waitForTimeout(600);
  await press();
  await expect(play).toHaveAttribute("aria-label", "Play");
  // M and S where the firmware cannot take them from the editor: lamps, and a click says why
  await ed.evaluate(() => { const e = (window as unknown as Win).nwEditor; e.fm1.views.ver[0x70] = 2; e.emit("state"); });
  const m = ed.getByRole("button", { name: "Mute channel 2" });
  await expect(m).toHaveClass(/ind/);
  await m.click({ force: true });                                   // (aria-disabled: a lamp, but a click still says why)
  await expect(ed.locator(".chans .note")).toContainText("need nullwave firmware 0.1.5 or newer");
  expect(errors).toEqual([]);
});
