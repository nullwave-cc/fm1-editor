// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The MOD page against the emulator (editor_mod 2 on: eight slots with VIA): a click adds a route to the first free
// slot, VIA and the list set the FM-1's values, two slots on one pairing stack, a drag moves the amount, the FM-1's
// own changes come back, eight in use says so, the FM-1's knob pages go by slot, a preset with eight slots and VIA
// goes there and back; LFO 2 and the curves; and the same page for a firmware without editor_mod (four slots, one
// LFO, the rest greyed).
import { expect, test, type Page } from "@playwright/test";

const EDITOR = process.env.BASE || "/fm1/editor/";
type Win = { nwEditor: {
  fm1: { params: { get(ids: number[]): Promise<Map<number, number>>; set(id: number, v: number): Promise<number> }; readPresetJson(): Promise<Record<string, unknown>>; support: { mod: number } };
  set(id: number, v: number): void; sendPreset(j: unknown): Promise<void>; focusIds(): number[]; setPage(p: number): void;
  params: Array<{ id: number; max: number; labels: string[] }>; byId: Map<number, unknown>; emit(t: string): void;
} };
const get = (ed: Page, id: number) => ed.evaluate(async (i) => (await (window as unknown as Win).nwEditor.fm1.params.get([i])).get(i), id);
const slot = (ed: Page, n: number) => ed.evaluate(async (n) => {
  const ids = n < 4 ? [81 + 3 * n, 82 + 3 * n, 83 + 3 * n] : [93 + 3 * (n - 4), 94 + 3 * (n - 4), 95 + 3 * (n - 4)];
  const v = await (window as unknown as Win).nwEditor.fm1.params.get([...ids, 105 + n]);
  return [...ids, 105 + n].map((id) => v.get(id));
}, n);
const setAll = (ed: Page, pairs: Array<[number, number]>) => ed.evaluate((ps) => { for (const [i, v] of ps) (window as unknown as Win).nwEditor.set(i, v); }, pairs);
/** every slot empty, on the FM-1 */
const clearAll = (ed: Page) => setAll(ed, Array.from({ length: 8 }, (_, n) => {
  const s = n < 4 ? 81 + 3 * n : 93 + 3 * (n - 4);
  return [[s, 0], [s + 1, 0], [s + 2, 0], [105 + n, 0]] as Array<[number, number]>;
}).flat());

let emu: Page;
async function connect(context: import("@playwright/test").BrowserContext): Promise<Page> {
  emu = await context.newPage();
  await emu.goto("/fm1/emulator/");
  await emu.click("#go");
  await expect(emu.locator("#start")).toBeHidden({ timeout: 20_000 });
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await expect.poll(() => ed.evaluate(() => (window as unknown as Win).nwEditor.params.length)).toBeGreaterThan(50);
  return ed;
}

test("the MOD page: eight slots, VIA, routes added, stacked, dragged, cleared, live both ways", async ({ context }) => {
  const ed = await connect(context);
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  expect(await ed.evaluate(() => (window as unknown as Win).nwEditor.fm1.support.mod)).toBeGreaterThanOrEqual(2);
  await clearAll(ed);
  await ed.locator('.groups [data-group="mod"]').click();
  const page = ed.locator('[data-viz="MOD"]');
  await expect(page).toHaveAttribute("data-slots", "8");
  await expect(page.locator(".slot")).toHaveCount(8);
  await expect(page.locator('select[aria-label="mod 8 via"]')).toHaveCount(1);
  await expect(ed.getByTestId("mod-status")).toContainText("0 of 8 slots in use");
  // the list is the routes in use: none yet; the grid a click away
  await expect(page.locator(".slot:visible")).toHaveCount(0);
  await expect(ed.getByTestId("no-routes")).toBeVisible();
  await expect(page.locator(".mxwrap")).toBeHidden();
  await page.locator('[data-act="show-grid"]').click();
  await expect(page.locator(".mxwrap")).toBeVisible();
  // the sources down (with LFO2, MW, KEY), the targets across in families (the engine's values named)
  for (const s of ["ENV", "ENV2", "LFO", "LFO2", "VEL", "PRS", "MW", "KEY", "RND"]) await expect(page.locator(`.mc[data-src="${s}"][data-dst="CUT"]`)).toHaveCount(1);
  await expect(page.locator(".mx thead tr.fam th")).toHaveText(["", "Tone", "Pitch", "Level", "Mod", "FX", "Engine"]);
  await expect(page.locator('.mc[data-src="KEY"][data-dst="E1"]')).not.toHaveClass(/na/);

  // a click on an empty cell: the route in the first free slot (MOD 1), at +32
  await page.locator('.mc[data-src="MW"][data-dst="CUT"]').click();
  await expect.poll(() => slot(ed, 0)).toEqual([8, 1, 32, 0]);
  await expect(page.locator('.mc[data-src="MW"][data-dst="CUT"]')).toHaveClass(/on/);
  await expect(page.locator('.slot[data-slot="1"]')).toHaveClass(/sel/);
  await expect(page.locator(".slot:visible")).toHaveCount(1);
  await expect(ed.getByTestId("mod-count")).toHaveText(" · 1");            // (the routes in use, beside MOD in the list)
  // VIA from the list
  await page.locator('select[aria-label="mod 1 via"]').selectOption({ label: "VEL" });
  await expect.poll(async () => (await slot(ed, 0))[3]).toBe(1);
  await expect(page.locator('.mc[data-src="MW"][data-dst="CUT"] .via')).toHaveText("VEL");

  // two slots on one pairing stack: LFO -> PIT by a click (MOD 2), then MOD 3 set to the same in the list
  await page.locator('.mc[data-src="LFO"][data-dst="PIT"]').click();
  await page.locator('[data-act="add-route"]').click();               // (Add a route opens the first free slot: MOD 3)
  await expect(page.locator('select[aria-label="mod 3 source"]')).toBeFocused();
  await page.locator('select[aria-label="mod 3 source"]').selectOption({ label: "LFO" });
  await page.locator('select[aria-label="mod 3 target"]').selectOption({ label: "PIT" });
  await expect(page.locator('.mc[data-src="LFO"][data-dst="PIT"] .rt')).toHaveCount(2);
  await expect.poll(() => slot(ed, 2)).toEqual([3, 2, 0, 0]);
  // a click on a used cell picks its slot (again: the next one on it)
  await page.locator('.mc[data-src="MW"][data-dst="CUT"]').click();
  await expect(page.locator('.slot[data-slot="1"]')).toHaveClass(/sel/);

  // a drag up on a cell: a new route (MOD 4) with that amount; back to 0 frees it again
  const cell = page.locator('.mc[data-src="ENV2"][data-dst="RES"]');
  const b = (await cell.boundingBox())!;
  await ed.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await ed.mouse.down();
  await ed.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 40, { steps: 8 });
  await ed.mouse.up();
  await expect.poll(async () => (await slot(ed, 3)).slice(0, 2)).toEqual([2, 11]);
  await expect.poll(async () => (await slot(ed, 3))[2]).toBeGreaterThan(15);
  // (the drag's last value reaches the FM-1 after its throttle: the cell's number and the FM-1's agree once it has)
  const shown = async () => Number(await cell.locator(".n").textContent());
  await expect.poll(async () => (await slot(ed, 3))[2] === await shown()).toBe(true);
  await cell.focus();
  const amt = (await slot(ed, 3))[2] as number;
  await ed.keyboard.press("ArrowDown");
  await expect.poll(async () => (await slot(ed, 3))[2]).toBe(amt - 1);
  await ed.keyboard.press("Delete");
  await expect.poll(() => slot(ed, 3)).toEqual([0, 0, 0, 0]);
  await expect(cell).not.toHaveClass(/on/);

  // a change made on the FM-1: KNOB 3 on its EDITOR page is MOD 1's AMT (the page's FOCUS), here through the watch
  await expect(ed.getByTestId("knobsbar")).toContainText("MOD 1/4");
  const n1 = page.locator('.mc[data-src="MW"][data-dst="CUT"] .n');
  const knob3 = emu.getByRole("button", { name: "KNOB 3", exact: true });
  await knob3.focus();
  for (let k = 0; k < 3; k++) await knob3.press("ArrowUp");
  await expect.poll(async () => Number(await n1.textContent())).toBeGreaterThan(32);
  await expect.poll(async () => Number(await n1.textContent()), { timeout: 3000 }).toBe((await slot(ed, 0))[2]);
  await expect(page.locator('.slot[data-slot="1"] .amt')).toHaveText(`+${(await slot(ed, 0))[2]}`);

  // the clear button empties a slot
  await page.locator('.slot[data-slot="3"] [data-act="clear"]').click();
  await expect.poll(() => slot(ed, 2)).toEqual([0, 0, 0, 0]);
  await expect(page.locator('.mc[data-src="LFO"][data-dst="PIT"] .rt')).toHaveCount(1);

  // all eight in use: a click on an empty cell says so and takes nothing
  await setAll(ed, [2, 3, 4, 5, 6, 7].flatMap((n) => { const s = n < 4 ? 81 + 3 * n : 93 + 3 * (n - 4); return [[s, 4], [s + 1, 4 + (n % 2)], [s + 2, 10 + n]] as Array<[number, number]>; }));
  await expect(ed.getByTestId("mod-status")).toContainText("8 of 8 slots in use");
  await page.locator('.mc[data-src="RND"][data-dst="REV"]').click();
  await expect(ed.getByTestId("mod-status")).toContainText("All 8 slots are in use");
  await expect(page.locator('.mc[data-src="RND"][data-dst="REV"]')).not.toHaveClass(/on/);
  await expect(page.locator('[data-act="add-route"]')).toBeDisabled();
  expect(errors).toEqual([]);
});

test("the FM-1's knob pages go by slot: SRC, DEST, AMT, VIA, two slots a page", async ({ context }) => {
  const ed = await connect(context);
  await ed.locator('.groups [data-group="mod"]').click();
  const ids = () => ed.evaluate(() => (window as unknown as Win).nwEditor.focusIds());
  expect(await ids()).toEqual([81, 82, 83, 105, 84, 85, 86, 106]);
  await expect(ed.getByTestId("knobsbar")).toContainText("MOD 1/4");
  await expect(ed.locator('.slot[data-slot="1"]')).toHaveClass(/\bk\b/);
  await ed.getByRole("button", { name: "Next page of knobs" }).click();
  await expect.poll(ids).toEqual([87, 88, 89, 107, 90, 91, 92, 108]);
  await ed.evaluate(() => (window as unknown as Win).nwEditor.setPage(3));
  await expect.poll(ids).toEqual([99, 100, 101, 111, 102, 103, 104, 112]);
  await expect(ed.locator('.slot[data-slot="8"]')).toHaveClass(/\bk\b/);
  await expect(ed.locator('.slot[data-slot="1"]')).not.toHaveClass(/\bk\b/);
});

test("a preset with eight slots and VIA goes to the FM-1 and comes back the same", async ({ context }) => {
  const ed = await connect(context);
  const mods = [{ src: "ENV2", dst: "CUT", amt: 30 }, { src: "OFF", dst: "OFF", amt: 0 }, { src: "LFO2", dst: "PIT", amt: -12, via: "MW" },
    { src: "VEL", dst: "AMP", amt: 20 }, { src: "KEY", dst: "E2", amt: 10, via: "VEL" }, { src: "MW", dst: "GLD", amt: 5 },
    { src: "PRS", dst: "L2RT", amt: 63, via: "PRS" }, { src: "RND", dst: "PAN", amt: -64 }];
  const json = { format: "nullwave-preset", version: 1, name: "WHEEL PAD", engine: "ANALOG", tags: [],
    params: { "113": 70, "114": 7, "121": 40, "128": -20, "129": 1, "127": 12, "126": 1 }, mods };
  await ed.evaluate((j) => (window as unknown as Win).nwEditor.sendPreset(j), json);
  const back = await ed.evaluate(() => (window as unknown as Win).nwEditor.fm1.readPresetJson()) as { mods: unknown[]; params: Record<string, number>; name: string };
  expect(back.name).toBe("WHEEL PAD");
  expect(back.mods).toEqual(mods);
  for (const [k, v] of Object.entries(json.params)) expect(back.params[k], `id ${k}`).toBe(v);
  // the page shows it: the LFO2 -> PIT cell with MW, and slot 7's VIA
  await ed.locator('.groups [data-group="mod"]').click();
  await expect(ed.locator('.slot:visible')).toHaveCount(7);            // (the seven in use)
  await expect(ed.locator('.mc[data-src="LFO2"][data-dst="PIT"] .via')).toHaveText("MW");
  await expect(ed.locator('select[aria-label="mod 7 via"]')).toHaveValue("2");
});

test("LFO 2 and the curves: drawn, in Hz and ms, the loop shown", async ({ context }) => {
  const ed = await connect(context);
  await setAll(ed, [[113, 59], [114, 0], [121, 64], [122, 32], [126, 0], [32, 61], [129, 1], [128, 20]]);
  await ed.locator('.groups [data-group="lfo"]').click();
  await expect(ed.locator('.groups [data-group="lfo2"]')).toHaveText("LFO 2");
  await expect(ed.getByTestId("lfo1-readout")).toContainText("1.02 Hz");          // (NORM: 0.05 x 2^(61/14))
  await ed.getByRole("button", { name: "Next page of knobs" }).click();   // (RANGE: the second page of knobs)
  await ed.locator('select[data-id="126"]').selectOption({ label: "WIDE" });
  await expect(ed.getByTestId("lfo1-readout")).toContainText("1.14 Hz");          // (WIDE: 0.01 x 2^(61/8.92))
  await ed.locator('.groups [data-group="lfo2"]').click();
  const v2 = ed.locator('[data-viz="LFO 2"]');
  await expect(v2).toBeVisible();
  await expect(ed.getByTestId("lfo2-readout")).toContainText("0.980 Hz");          // (always WIDE: 0.01 x 2^(59/8.92))
  await expect(v2.locator(".cap")).toContainText("delay 513 ms");
  await expect(v2.locator(".cap")).toContainText("slew 23.2 ms");
  await expect(v2.locator('[data-h="depth"]')).toHaveCount(0);                       // (LFO 2 reaches its targets through the slots)
  const delay0 = await get(ed, 121);
  const d = (await v2.locator('[data-h="delay"]').boundingBox())!;
  await ed.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await ed.mouse.down();
  await ed.mouse.move(d.x + d.width / 2 + 50, d.y + d.height / 2, { steps: 6 });
  await ed.mouse.up();
  await expect.poll(() => get(ed, 121)).toBeGreaterThan(delay0 as number);
  await ed.locator('.groups [data-group="env"]').click();
  await expect(ed.locator('[data-viz="ENV 2"] [data-loop="on"]')).toHaveCount(1);
  await expect(ed.locator('[data-viz="ENV 2"] .cap')).toContainText("CURVE 20");
  await ed.getByRole("button", { name: "Next page of knobs" }).click();   // (E2 LOOP: the second page of knobs)
  await ed.locator('select[data-id="129"]').selectOption({ label: "OFF" });
  await expect(ed.locator('[data-viz="ENV 2"] [data-loop="on"]')).toHaveCount(0);
});

test("a firmware without editor_mod: four slots, one LFO, the rest greyed with what it needs", async ({ context }) => {
  const ed = await connect(context);
  // (the emulator is 0.1.4: its list cut back to what a firmware before editor_mod 2 has, as the editor would read it)
  await ed.evaluate(() => {
    const e = (window as unknown as Win).nwEditor;
    e.fm1.support.mod = 1;
    e.params = e.params.filter((p) => p.id < 93 || (p.id >= 1000));
    for (const p of e.params) {
      if ([81, 84, 87, 90].includes(p.id)) { p.max = 6; p.labels = p.labels.slice(0, 7); }
      if ([82, 85, 88, 91].includes(p.id)) { p.max = 6; p.labels = p.labels.slice(0, 7); }
    }
    e.byId = new Map(e.params.map((p) => [p.id, p]));
    e.emit("params");
  });
  await ed.locator('.groups [data-group="mod"]').click();
  const page = ed.locator('[data-viz="MOD"]');
  await page.locator('[data-act="show-grid"]').click();
  await expect(page).toHaveAttribute("data-slots", "4");
  await expect(page.locator(".slot")).toHaveCount(4);
  await expect(page.locator('select[aria-label="mod 1 via"]')).toHaveCount(0);
  await expect(ed.getByTestId("mod-older")).toContainText("nullwave 0.1.4 or newer");
  await expect(page.locator('.mc[data-src="LFO2"][data-dst="CUT"]')).toHaveClass(/na/);
  await expect(page.locator('.mc[data-src="MW"][data-dst="CUT"]')).toHaveClass(/na/);
  await expect(page.locator('.mc[data-src="LFO"][data-dst="RES"]')).toHaveClass(/na/);
  await expect(page.locator('.mc[data-src="LFO"][data-dst="PIT"]')).not.toHaveClass(/na/);
  expect(await ed.evaluate(() => (window as unknown as Win).nwEditor.focusIds())).toEqual([81, 82, 83, 84, 85, 86]);
  await expect(ed.locator('.groups [data-group="lfo2"]')).toHaveCount(0);
  await ed.locator('.groups [data-group="lfo"]').click();
  await expect(ed.getByTestId("lfo-older")).toBeVisible();
});
