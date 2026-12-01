// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The drawings you drag on the Sound tab, against the emulator: the envelope's handles, the filter's, the LFO's, and
// the modulation grid, each read back from the FM-1 (0x62 get); and the first screen without an FM-1.
import { expect, test, type Page } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
const get = (ed: Page, id: number) => ed.evaluate(async (i) => (await (window as unknown as { nwEditor: { fm1: { params: { get(ids: number[]): Promise<Map<number, number>> } } } })
  .nwEditor.fm1.params.get([i])).get(i), id);
async function drag(ed: Page, sel: string, dx: number, dy: number) {
  const b = (await ed.locator(sel).first().boundingBox())!;
  await ed.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await ed.mouse.down();
  await ed.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 8 });
  await ed.mouse.up();
}

test("without an FM-1: one welcome for Sound, Pattern and Song, with the two ways in; the Library still browses", async ({ page }) => {
  await page.goto(EDITOR);
  for (const t of ["Sound", "Pattern", "Song"]) {
    await page.getByRole("tab", { name: t }).click();
    const o = page.locator('.hellopanel [data-testid="onboarding"]');
    await expect(o).toBeVisible();
    await expect(page.locator('[data-testid="onboarding"]:visible')).toHaveCount(1);   // (one, not one a tab)
    await expect(o.locator('[data-act="hello-connect"]')).toHaveText("Connect your FM-1");
    await expect(o.locator('[data-act="hello-emulator"]')).toHaveAttribute("href", "/fm1/emulator/");
  }
  await page.getByRole("tab", { name: "Library" }).click();
  await expect(page.locator(".hellopanel")).toBeHidden();
  await page.locator('[data-source="factory"]').click();
  await expect(page.locator(".btable tbody tr[data-sound]").first()).toBeVisible();
  await page.getByRole("tab", { name: "FM-1" }).click();
  await page.locator('[data-part="editor"]').click();
  await expect(page.locator("#set-follow")).toBeVisible();
});

test("the drawings you drag: envelope, filter, LFO, the modulation grid", async ({ context }) => {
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

  // ENV: the attack handle dragged right makes ATK (0) longer; the decay handle down lowers SUS (11, 12)
  await ed.locator('.groups [data-group="env"]').click();
  const atk0 = await get(ed, 0);
  await drag(ed, '[data-viz="ENV"] [data-h="a"]', 60, 0);
  await expect.poll(() => get(ed, 0)).toBeGreaterThan(atk0 as number);
  const sus0 = await get(ed, 12);
  await drag(ed, '[data-viz="ENV"] [data-h="d"]', 0, 40);
  await expect.poll(() => get(ed, 12)).toBeLessThan(sus0 as number);
  await expect(ed.locator('.ctl[data-id="0"]')).toHaveAttribute("data-value", String(await get(ed, 0)));   // (its knob follows)

  // FILTER: LP on, then the handle left lowers CUT (16), up raises RES (17)
  await ed.locator('.groups [data-group="filter"]').click();
  await ed.locator('select[data-id="15"]').selectOption({ label: "LP" });
  const cut0 = await get(ed, 16), res0 = await get(ed, 17);
  await drag(ed, '[data-viz="FILTER"] [data-h="cut"]', -120, -30);
  await expect.poll(() => get(ed, 16)).toBeLessThan(cut0 as number);
  await expect.poll(() => get(ed, 17)).toBeGreaterThan(res0 as number);

  // LFO: the fade handle right sets FADE (35)
  await ed.locator('.groups [data-group="lfo"]').click();
  await drag(ed, '[data-viz="LFO"] [data-h="fade"]', 80, 0);
  await expect.poll(() => get(ed, 35)).toBeGreaterThan(10);
  await expect(ed.locator('[data-viz="LFO"] .dot')).toHaveAttribute("cx", /\d/);

  // MOD: LFO -> PIT dragged up takes a free slot (81..92: SRC, DEST, AMT a slot) with a positive amount
  await ed.locator('.groups [data-group="mod"]').click();
  await ed.locator('[data-act="show-grid"]').click();                 // (the grid a click away)
  const cell = ed.locator('.mc[data-src="LFO"][data-dst="PIT"]');
  await drag(ed, '.mc[data-src="LFO"][data-dst="PIT"]', 0, -30);
  await expect(cell).toHaveClass(/on/);
  const slots = await Promise.all([81, 84, 87, 90].map(async (s) => [await get(ed, s), await get(ed, s + 1), await get(ed, s + 2)]));
  expect(slots.some(([src, dst, amt]) => src === 3 && dst === 2 && (amt as number) > 5)).toBe(true);
  // the arrow keys move it too
  await cell.focus();
  const before = Number(await cell.locator(".n").textContent());
  await ed.keyboard.press("ArrowUp");
  await expect.poll(async () => Number(await cell.locator(".n").textContent())).toBe(before + 1);
  expect(errors).toEqual([]);
});
