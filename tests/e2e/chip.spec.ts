// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// LOFI's CHIP oscillator against the emulator: drawn from its own CHIP, WAVE and DUTY, not left without a drawing.
import { expect, test } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";

test("LOFI's CHIP: a stepped wave drawn from CHIP, WAVE and DUTY", async ({ context }) => {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await ed.locator('.groups [data-group="osc"]').click();
  await ed.locator('select[data-id="1000"]').selectOption({ label: "LOFI" });
  await expect(ed.getByTestId("waveform")).toHaveText("CHIP PULSE", { timeout: 15_000 });
  await expect(ed.locator(".sound .drawing svg polyline.wv")).toHaveCount(1);
  await expect(ed.locator(".sound .drawing")).not.toContainText("no fixed cycle");
  await ed.locator('select[data-id="4"]').selectOption({ label: "TRI" });
  await expect(ed.getByTestId("waveform")).toHaveText("CHIP TRI");
  expect(errors).toEqual([]);
});
