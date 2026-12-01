// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Connecting before the emulator is switched on: the editor says so where every tab shows it, offers the emulator,
// and connects by itself once the emulator answers (no second Connect).
import { expect, test } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";

test("Connect before the emulator is on: told, the emulator offered, connected by itself once it is switched on", async ({ context }) => {
  const emu = await context.newPage();
  await emu.goto("/fm1/emulator/");                       // (open, not switched on yet)
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  const wait = ed.getByTestId("wait-emulator");
  await expect(wait).toBeVisible();
  await expect(wait).toContainText("Open the emulator and switch it on");
  await expect(wait.locator('[data-act="open-emulator"]')).toHaveAttribute("href", "/fm1/emulator/");
  await expect(ed.getByTestId("connect")).toHaveText("Stop waiting");
  // the emulator switched on: the editor connects, nothing pressed here
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3", { timeout: 20_000 });
  await expect(wait).toBeHidden();
  await expect(ed.getByTestId("connect")).toHaveText("Disconnect");
  expect(errors).toEqual([]);
});

test("Stop waiting ends the wait", async ({ page }) => {
  await page.goto(`${EDITOR}?emulator`);
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("wait-emulator")).toBeVisible();
  await page.getByTestId("connect").click();
  await expect(page.getByTestId("wait-emulator")).toBeHidden();
  await expect(page.getByTestId("connect")).toHaveText("Connect");
});
