// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The editor against the firmware's browser emulator in another tab: connect, the capability, the parameters, a value
// set, a change made on the FM-1's own knob (watched), the follow (FOCUS, NAV), a preset sent and read back, a backup.
import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const PRESET = fileURLToPath(new URL("./fixtures/wide-pad.json", import.meta.url));
const EDITOR = process.env.BASE || "/fm1/editor/";
type Ed = { nwEditor: { fm1: { params: { get(ids: number[]): Promise<Map<number, number>> }; readPresetJson(): Promise<Record<string, unknown>> }; channel: number } };

async function emulator(page: Page): Promise<void> {
  await page.goto("/fm1/emulator/");
  await page.click("#go");
  await expect(page.locator("#start")).toBeHidden({ timeout: 20_000 });
}
const deviceGet = (ed: Page, id: number) =>
  ed.evaluate(async (i) => (await (window as unknown as Ed).nwEditor.fm1.params.get([i])).get(i), id);
/** a value read until it holds still (two reads 200 ms apart agree): a knob glides (120 ms), the watch reports at 20 Hz
 *  and the editor's sends are throttled, so a value read right after a turn or a drag can still be on its way */
async function settled<T>(read: () => Promise<T>, timeout = 5000): Promise<T> {
  let last = await read();
  for (const end = Date.now() + timeout; Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 200));
    const now = await read();
    if (now === last) return now;
    last = now;
  }
  throw new Error(`no settled value in ${timeout} ms (last ${String(last)})`);
}

/* a line in the editor's log history (not only its last line: a value the FM-1 pushes meanwhile, FLASH WRITES say,
   can follow it there) */
async function logged(ed: Page, re: RegExp): Promise<void> {
  await expect.poll(() => ed.evaluate((src) => (window as unknown as { nwEditor: { logs: { text: string }[] } })
    .nwEditor.logs.some((l) => new RegExp(src).test(l.text)), re.source), { timeout: 10000 }).toBe(true);
}

test("the editor drives the emulated FM-1", async ({ context }) => {
  const emu = await context.newPage();
  await emulator(emu);

  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();

  // the capability query: nullwave, with the editor's tag
  await expect(ed.getByTestId("firmware")).toContainText("nullwave");
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await logged(ed, /connected: nullwave .* over the emulator/);

  // the parameters, listed by group from 0x62
  await expect(ed.locator('.groups [data-group="osc"]')).toBeVisible();
  for (const g of ["filter", "env", "lfo", "fx", "mod"]) await expect(ed.locator(`.groups [data-group="${g}"]`)).toBeVisible();
  await expect(ed.locator('.ctl[data-name="ENGINE"] select')).toHaveValue("0");
  await expect(ed.getByTestId("waveform")).toHaveText("SAW");
  await expect(ed.locator(".strip[data-ch='0']")).toHaveAttribute("aria-selected", "true");

  // a value set from the page reaches the FM-1: CUT (16) to its lowest, then 5 up
  await ed.locator('.groups [data-group="filter"]').click();
  const cut = ed.locator('.ctl[data-id="16"] .knob');
  await cut.focus();
  await cut.press("Home");
  for (let k = 0; k < 5; k++) await cut.press("ArrowUp");
  await expect(cut).toHaveAttribute("aria-valuenow", "5");
  await expect.poll(() => deviceGet(ed, 16)).toBe(5);
  // a drag sends while it moves, not only on release: the FM-1 has a new value before the button is let go
  const box = (await cut.boundingBox())!;
  await ed.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await ed.mouse.down();
  for (let k = 1; k <= 10; k++) await ed.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - k * 8);
  await expect.poll(() => deviceGet(ed, 16)).toBeGreaterThan(20);
  const mid = await deviceGet(ed, 16);
  for (let k = 11; k <= 16; k++) await ed.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - k * 8);
  await ed.mouse.up();
  // the last value the knob shows is the last one sent (the throttle always sends the last): the FM-1 ends there
  const sent = await settled(async () => Number(await cut.getAttribute("aria-valuenow")));
  await expect.poll(() => deviceGet(ed, 16), { timeout: 3000 }).toBe(sent);
  expect(sent).toBeGreaterThan(mid as number);

  // the follow: FOCUS put the FILTER page on the FM-1's knobs; KNOB 1 turned on the FM-1 moves it here (a watch)
  await expect(ed.getByTestId("knobsbar")).toContainText("FILTER");
  const k1 = ed.locator(".ctl:has(.k:text-is('K1'))");
  const id = Number(await k1.getAttribute("data-id"));
  const before = Number(await k1.getAttribute("data-value"));
  const knob1 = emu.getByRole("button", { name: "KNOB 1", exact: true });
  await knob1.focus();
  for (let k = 0; k < 3; k++) await knob1.press("ArrowUp");
  await expect.poll(async () => Number(await k1.getAttribute("data-value"))).toBeGreaterThan(before);
  await expect(ed.getByTestId("log")).toContainText("on the FM-1");
  // the FM-1's value once its knob has stopped, then the editor's watch catching up with it
  const onDevice = await settled(() => deviceGet(ed, id));
  await expect.poll(async () => Number(await k1.getAttribute("data-value")), { timeout: 3000 }).toBe(onDevice);
  expect(onDevice).toBeGreaterThan(before);

  // NAV: ALGORITHM on the FM-1's EDITOR page moves the channel, here too
  const algo = emu.getByRole("button", { name: "ALGORITHM", exact: true });
  await algo.focus();
  await algo.press("ArrowUp");
  await expect(ed.locator(".strip[data-ch='1']")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => ed.evaluate(() => (window as unknown as Ed).nwEditor.channel)).toBe(1);

  // the FM-1 tab lists its files
  await ed.getByRole("tab", { name: "FM-1" }).click();
  await ed.locator('[data-part="files"]').click();
  await expect(ed.locator('tr[data-file="preset"]')).toBeVisible();
  // a preset: opened with Open file (it goes to My presets), sent to the FM-1 (played on channel 2), read back
  const chooser = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await chooser).setFiles(PRESET);
  await expect(ed.getByRole("tab", { name: "Library" })).toHaveAttribute("aria-selected", "true");
  const row = ed.locator('tr[data-preset="Wide pad"]');
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute("aria-selected", "true");          // (the sound opened is the one selected)
  await ed.getByTestId("detail").locator('[data-act="load"]').click();
  await expect.poll(() => ed.evaluate(() => (window as unknown as { nwEditor: { logs: Array<{ text: string }> } }).nwEditor.logs.map((l) => l.text).join("\n")))
    .toContain("playing Wide pad on channel 2");
  const back = await ed.evaluate(() => (window as unknown as Ed).nwEditor.fm1.readPresetJson());
  expect(back.engine).toBe("SUPER");
  expect(back.name).toBe("WIDE PAD");
  expect((back.params as Record<string, number>)["4"]).toBe(100);
  expect((back.params as Record<string, number>)["77"]).toBe(30);
  expect(back.mods).toEqual([{ src: "ENV2", dst: "CUT", amt: 32 }, { src: "LFO", dst: "SHP", amt: 40 }]);
  await expect(ed.locator(".strip[data-ch='1'] .eng")).toHaveText("SUPER");

  // the Sound tab follows the new engine
  await ed.getByRole("tab", { name: "Sound" }).click();
  await ed.locator('.groups [data-group="osc"]').click();
  await expect(ed.locator('.ctl[data-name="ENGINE"] select')).toHaveValue("13");
  await expect(ed.getByTestId("waveform")).toHaveText("SUPERSAW");

  // back up all: one zip
  await ed.getByRole("tab", { name: "FM-1" }).click();
  await ed.locator('[data-part="backup"]').click();
  const dl = ed.waitForEvent("download");
  await ed.locator('[data-act="backup"]').click();
  // named by the unit's identity, as the capability answer gives it (FM-1_248 and the build's digits)
  const identity = await ed.evaluate(() => (window as unknown as { nwEditor: { cap: { identity: string } } }).nwEditor.cap.identity);
  expect(identity).toMatch(/^FM-1_248\d+$/);
  const name = (await dl).suggestedFilename();
  expect(name).toMatch(/^nullwave-FM-1_248\d+-\d{8}-\d{4}\.zip$/);
  expect(name.startsWith(`nullwave-${identity}-`)).toBe(true);
  await logged(ed, /backed up \d+ files/);

  // Pattern shows its piano roll, and the step grid a click away
  await ed.getByRole("tab", { name: "Pattern" }).click();
  await expect(ed.locator("#panel-pattern .rgrid")).toBeVisible();
  await ed.locator('#panel-pattern [data-view="steps"]').click();
  await expect(ed.locator("#panel-pattern .grid")).toBeVisible();
  await ed.locator('#panel-pattern [data-view="roll"]').click();
  expect(errors).toEqual([]);
});

test("the factory reset is never offered for writing", async ({ context }) => {
  const emu = await context.newPage();
  await emulator(emu);
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await ed.getByRole("tab", { name: "FM-1" }).click();
  await ed.locator('[data-part="files"]').click();
  const row = ed.locator('tr[data-file="factory-reset"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-act="upload"]')).toHaveCount(0);
  await expect(row).toContainText("on the FM-1 only");
});

test("restore sends only what changed; a preset kept in a user slot asks first", async ({ context }) => {
  const emu = await context.newPage();
  await emulator(emu);
  const ed = await context.newPage();
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  await ed.getByRole("tab", { name: "FM-1" }).click();
  await ed.locator('[data-part="files"]').click();
  await expect(ed.locator('tr[data-file="settings"]')).toBeVisible();
  await ed.locator('[data-part="backup"]').click();

  const dl = ed.waitForEvent("download");
  await ed.locator('[data-act="backup"]').click();
  const zipPath = await (await dl).path();
  await logged(ed, /backed up \d+ files/);
  const chooser = ed.waitForEvent("filechooser");
  await ed.locator('[data-act="restore"]').click();
  await (await chooser).setFiles(zipPath);
  await logged(ed, /restore: nothing to send/);
  // the same backup through the top bar's Open file: told a backup, restored from the FM-1 tab
  await ed.getByRole("tab", { name: "Sound" }).click();
  const again = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await again).setFiles(zipPath);
  await expect(ed.getByRole("tab", { name: "FM-1" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => ed.evaluate(() => (window as unknown as { nwEditor: { logs: Array<{ text: string }> } }).nwEditor.logs.filter((l) => /restore: nothing to send/.test(l.text)).length)).toBe(2);

  const pick = ed.waitForEvent("filechooser");
  await ed.getByTestId("topbar-open").click();
  await (await pick).setFiles(PRESET);
  await expect(ed.locator('tr[data-preset="Wide pad"]')).toHaveAttribute("aria-selected", "true");
  await ed.getByTestId("detail").locator('[data-act="keep-slot"]').click();
  const dialog = ed.getByRole("dialog");
  await dialog.locator("#slot").selectOption("31");
  await dialog.getByRole("button", { name: "Keep it" }).click();
  await expect.poll(() => ed.evaluate(() => (window as unknown as { nwEditor: { logs: Array<{ text: string }> } }).nwEditor.logs.map((l) => l.text).join("\n")))
    .toContain("asked to keep it in USER 32");
});

type Views = { nwEditor: { fm1: { views: {
  readBar(ch: number, bar: number): Promise<{ notes: Array<{ step: number; note: number; velocity: number }> }>;
  scenes(): Promise<Array<{ patterns: number[]; mute: number; levels: number[] }>>;
  song(): Promise<{ end: number; steps: Array<{ scene: number; bars: number; repeats: number }> }>;
  state(): Promise<{ channels: Array<{ engine: number; preset: number; name: string }> }>;
} } } };
const views = <T>(ed: Page, fn: (v: Views["nwEditor"]["fm1"]["views"]) => Promise<T>): Promise<T> =>
  ed.evaluate(`(${fn.toString()})(window.nwEditor.fm1.views)`) as Promise<T>;
/** PLAY on the emulator until the FM-1 says it plays (want) or not: a tap the emulated panel missed is tapped again */
async function setPlaying(emu: Page, ed: Page, want: boolean): Promise<void> {
  const playing = () => ed.evaluate(() => (window as unknown as { nwEditor: { fm1: { views: { state(): Promise<{ transport: number }> } } } })
    .nwEditor.fm1.views.state().then((s) => (s.transport & 1) === 1));
  for (let t = 0; t < 4 && (await playing()) !== want; t++) {
    await pressPlay(emu);
    await expect.poll(playing, { timeout: 1500 }).toBe(want).catch(() => undefined);
  }
  expect(await playing()).toBe(want);
}
async function pressPlay(emu: Page): Promise<void> {
  const k = emu.getByRole("button", { name: "SELECT", exact: true });
  await k.focus();
  await emu.keyboard.down("p");                    // (held a moment, as a finger does: the FM-1 reads its buttons a frame at a time)
  await emu.waitForTimeout(120);
  await emu.keyboard.up("p");
}

test("the views: state, steps, scenes, the song, factory presets", async ({ context }) => {
  const emu = await context.newPage();
  await emulator(emu);
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");

  // STATE: what the FM-1 is doing, and its channels
  await expect(ed.getByTestId("bpm")).toHaveText("120");
  await expect(ed.locator(".strip[data-ch='5'] .eng")).toHaveText("DRUM");
  await expect(ed.locator(".chans .note")).toBeHidden();
  await setPlaying(emu, ed, true);
  await expect(ed.getByTestId("playing")).toHaveAttribute("data-on", "1");
  await expect(ed.getByTestId("bar")).toHaveText(/^1\/1·\d+$/);
  await setPlaying(emu, ed, false);
  await expect(ed.getByTestId("playing")).toHaveAttribute("data-on", "");

  // STEPS: a note put on step 1, its velocity changed, read back from the FM-1
  await ed.getByRole("tab", { name: "Pattern" }).click();
  await ed.locator('[data-view="steps"]').click();                     // (the step grid: a bar at a time)
  await ed.locator('.cell[data-step="0"]').click();
  await expect(ed.getByTestId("pattern-status")).toContainText("written: channel 1, bar 1, 1 note");
  const vel = ed.getByTestId("step-editor").getByLabel("velocity");
  await vel.fill("77");
  await vel.press("Enter");
  await vel.blur();
  await expect.poll(() => views(ed, (v) => v.readBar(0, 0).then((b) => b.notes.map((n) => `${n.step}:${n.note}:${n.velocity}`).join()))).toBe("0:60:77");
  await ed.locator('.cell[data-step="8"]').click();
  await expect.poll(() => views(ed, (v) => v.readBar(0, 0).then((b) => b.notes.length))).toBe(2);
  // the playhead moves over the grid while the FM-1 plays
  await setPlaying(emu, ed, true);
  await expect(ed.locator(".cell.head")).toHaveCount(1);
  await setPlaying(emu, ed, false);

  // SCENES: scene 3, channel 2 on pattern 2 and muted
  await ed.getByRole("tab", { name: "Song" }).click();
  await ed.locator('.scene[data-scene="2"] .pick').click();
  const se = ed.getByTestId("scene-editor");
  await expect(se).toContainText("Scene 3");
  await se.getByLabel("Channel 2 pattern").selectOption("1");
  await se.getByLabel("Channel 2 mute").check();
  await se.locator('[data-act="write-scene"]').click();
  await expect(ed.getByTestId("song-status")).toContainText("scene 3 written");
  const sc = await views(ed, (v) => v.scenes());
  expect(sc[2].patterns[1]).toBe(1);
  expect(sc[2].mute & 2).toBe(2);

  // the SONG: S3, then S3 three times, END STOP
  await ed.locator('[data-act="add-section"]').click();
  await ed.locator('[data-act="add-section"]').click();
  await ed.getByLabel("Section 2 repeats").fill("3");
  await ed.getByLabel("Section 2 repeats").press("Enter");
  await ed.getByTestId("song-end").selectOption("1");
  await ed.locator('[data-act="write-song"]').click();
  await expect(ed.getByTestId("song-status")).toContainText("song written: 2 sections");
  expect(await views(ed, (v) => v.song())).toEqual({ end: 1, mode: 0, steps: [{ scene: 2, bars: 0, repeats: 1 }, { scene: 2, bars: 0, repeats: 3 }] });

  // PRESETS: SUPER's SUPERSAW from the Library's factory sounds onto channel 1 (its ▶), then FM6's FM BASS (Load)
  await ed.getByRole("tab", { name: "Library" }).click();
  await ed.locator('[data-source="factory"]').click();
  await ed.getByTestId("library-search").fill("supersaw");
  await ed.locator('tr[data-engine="SUPER"][data-sound="SUPERSAW"] [data-act="play"]').click();
  await expect(ed.locator(".strip[data-ch='0'] .eng")).toHaveText("SUPER");
  expect((await views(ed, (v) => v.state())).channels[0].engine).toBe(13);
  await ed.getByRole("tab", { name: "Sound" }).click();
  await expect(ed.locator('.ctl[data-name="ENGINE"] select')).toHaveValue("13");
  await ed.getByRole("tab", { name: "Library" }).click();
  await ed.getByTestId("library-search").fill("fm bass");
  await ed.locator('tr[data-engine="FM6"][data-sound="FM BASS"]').click();
  await expect(ed.getByTestId("detail")).toHaveAttribute("data-sound", "FM BASS");
  await ed.getByTestId("detail").locator('[data-act="load"]').click();
  await expect(ed.locator(".strip[data-ch='0'] .eng")).toHaveText("FM6");
  expect((await views(ed, (v) => v.state())).channels[0]).toMatchObject({ engine: 1, preset: 2 });
  expect(errors).toEqual([]);
});

test("v3: transport from the editor, tempo, scenes launched, mode, globals, kit lanes", async ({ context }) => {
  const emu = await context.newPage();
  await emulator(emu);
  const ed = await context.newPage();
  const errors: string[] = [];
  ed.on("pageerror", (e) => errors.push(e.message));
  await ed.goto(`${EDITOR}?emulator`);
  await ed.getByTestId("connect").click();
  await expect(ed.getByTestId("firmware")).toContainText("nullwave/3");
  type St = { transport: number; bpm: number; scene: number };
  const st = () => ed.evaluate(() => (window as unknown as { nwEditor: { fm1: { views: { state(): Promise<St> } } } }).nwEditor.fm1.views.state());
  const getParam = (id: number) => deviceGet(ed, id);

  // PLAY and STOP from the editor
  const play = ed.getByTestId("playing");
  await expect(play).toBeEnabled();
  await play.click();
  await expect.poll(async () => (await st()).transport & 1).toBe(1);
  await expect(play).toHaveAttribute("data-on", "1");
  await play.click();
  await expect.poll(async () => (await st()).transport & 1).toBe(0);
  await expect(play).toHaveAttribute("data-on", "");

  // REC: armed from the editor, then off
  await ed.getByTestId("rec").click();
  await expect(ed.getByTestId("rec")).toHaveAttribute("data-on", "armed");
  await ed.evaluate(() => (window as unknown as { nwEditor: { transport(w: string, f: (v: { rec(n: number): Promise<unknown> }) => Promise<unknown>): Promise<boolean> } }).nwEditor.transport("REC off", (v) => v.rec(2)));
  await expect(ed.getByTestId("rec")).toHaveAttribute("data-on", "");

  // the tempo, set here while the clock is the FM-1's own
  const tempo = ed.getByTestId("tempo");
  await tempo.fill("128.5");
  await tempo.press("Enter");
  await expect.poll(async () => (await st()).bpm).toBe(128.5);
  await expect(tempo).toHaveAttribute("data-value", "128.5");

  // the FM-1's settings (globals): CLOCK USB disables the tempo; ROOT D set and read back
  await ed.getByRole("tab", { name: "FM-1" }).click();
  await ed.locator('[data-part="settings"]').click();
  const clock = ed.locator('.ctl[data-name="CLOCK"] select');
  await clock.selectOption({ label: "USB" });
  await expect.poll(() => getParam(0xf020)).toBe(1);
  await expect(tempo).toBeDisabled();
  await clock.selectOption({ label: "INT" });
  await expect(tempo).toBeEnabled();
  const root = ed.locator('.ctl[data-name="ROOT"] select');
  await root.selectOption({ label: "D" });
  await expect.poll(() => getParam(0xf000)).toBe(2);
  // a global turned on the FM-1 (its KNOB 1 focused on ROOT) comes back by the watch
  await ed.evaluate(() => (window as unknown as { nwEditor: { fm1: { follow: { focus(f: unknown): Promise<boolean> } } } }).nwEditor.fm1.follow.focus({ channel: 0, title: "KEY", ids: [0xf000] }));
  const knob1 = emu.getByRole("button", { name: "KNOB 1", exact: true });
  await knob1.focus();
  await knob1.press("ArrowUp");
  await knob1.press("ArrowUp");
  await expect.poll(() => getParam(0xf000)).toBeGreaterThan(2);
  // (both read each time: the second step can land after the first is seen)
  await expect.poll(async () => Number(await root.inputValue()) === await getParam(0xf000)).toBe(true);

  // scenes launched from the Song tab, and LOOP / SONG
  await ed.getByRole("tab", { name: "Song" }).click();
  await ed.locator('.scene[data-scene="2"] [data-act="launch"]').click();
  await expect.poll(async () => (await st()).scene).toBe(2);
  await expect(ed.getByTestId("scene-now")).toContainText("playing S3");
  await ed.locator('[data-mode="SONG"]').click();
  await expect.poll(async () => (await st()).transport & 16).toBe(16);
  await expect(ed.locator('[data-mode="SONG"]')).toHaveAttribute("aria-checked", "true");
  await ed.locator('[data-mode="LOOP"]').click();
  await expect.poll(async () => (await st()).transport & 16).toBe(0);

  // a DRUM channel's pattern: the kit's eight lanes as rows; SNARE on step 5
  await ed.locator(".strip[data-ch='5'] .sel").click();
  await expect(ed.locator(".strip[data-ch='5']")).toHaveAttribute("aria-selected", "true");
  await ed.getByRole("tab", { name: "Pattern" }).click();
  await ed.locator('[data-view="steps"]').click();
  const lanes = ed.getByTestId("lanes");
  await expect(lanes.locator(".lane")).toHaveText(["KICK", "SNARE", "CLAP", "HATCL", "HATOP", "TOM", "RIM", "BELL"]);
  await lanes.locator('.lc[data-lane="1"][data-step="4"]').click();
  await expect(ed.getByTestId("pattern-status")).toContainText("written: channel 6");
  const bar = () => ed.evaluate(() => (window as unknown as { nwEditor: { fm1: { views: { readBar(c: number, b: number): Promise<{ notes: Array<{ step: number; note: number }> }> } } } })
    .nwEditor.fm1.views.readBar(5, 0).then((b) => b.notes.filter((n) => n.note === 38).map((n) => n.step)));
  await expect.poll(bar).toContain(4);
  await lanes.locator('.lc[data-lane="1"][data-step="4"]').click();
  await expect.poll(bar).not.toContain(4);
  expect(errors).toEqual([]);
});
