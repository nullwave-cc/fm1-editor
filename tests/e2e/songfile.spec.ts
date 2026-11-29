// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A song file loaded into the emulated FM-1 from the Song tab: its tempo, its six sounds, its patterns' notes, its
// scenes and its sections, all read back from the FM-1; then it plays in SONG mode.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SONG = fileURLToPath(new URL("./fixtures/gunmetal-run.song.json", import.meta.url));
const EDITOR = process.env.BASE || "/fm1/editor/";
type V = { nwEditor: { fm1: { views: {
  state(): Promise<{ bpm: number; transport: number; channels: Array<{ engine: number; pattern: number; name: string }> }>;
  readBar(c: number, b: number): Promise<{ notes: Array<{ step: number; note: number }> }>;
  scenes(): Promise<Array<{ patterns: number[]; mute: number }>>;
  song(): Promise<{ end: number; steps: Array<{ scene: number; bars: number; repeats: number }> }>;
} } } };

test("a song file: tempo, sounds, patterns, scenes and sections sent; it plays", async ({ context }) => {
  test.setTimeout(150_000);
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
  await ed.getByRole("tab", { name: "Song" }).click();
  const pick = ed.waitForEvent("filechooser");
  await ed.locator('[data-act="open-song"]').click();
  await (await pick).setFiles(SONG);
  const dialog = ed.getByRole("dialog");
  await expect(dialog).toContainText("Load Gunmetal Run?");
  await expect(dialog).toContainText("patterns P1, P2, P3, P4, P5");
  await dialog.getByRole("button", { name: "Load the song" }).click();
  await expect(ed.getByTestId("song-status")).toContainText("Gunmetal Run loaded: 6 sections", { timeout: 90_000 });

  const song = JSON.parse(readFileSync(SONG, "utf8"));
  const v = (fn: string) => ed.evaluate(`window.nwEditor.fm1.views.${fn}`);
  const st = (await v("state()")) as Awaited<ReturnType<V["nwEditor"]["fm1"]["views"]["state"]>>;
  expect(st.bpm).toBe(140);
  expect(st.transport & 16).toBe(16);                                // (SONG mode)
  expect(st.channels.map((c) => c.engine)).toEqual([1, 13, 13, 13, 13, 12]);   // (FM6, SUPER x4, DRUM)
  expect(((await v("song()")) as { steps: unknown[] }).steps).toEqual(song.song.sections.map((s: { scene: number; bars: number }) => ({ scene: s.scene - 1, bars: s.bars, repeats: 1 })));
  const scenes = (await v("scenes()")) as Array<{ patterns: number[]; mute: number }>;
  expect(scenes.slice(0, 5).map((s) => s.patterns)).toEqual([0, 1, 2, 3, 4].map((k) => new Array(6).fill(k)));
  expect(scenes.slice(0, 5).map((s) => s.mute)).toEqual(song.scenes.map((s: { mute: number[] }) => s.mute.reduce((m, c) => m | (1 << (c - 1)), 0)));
  // the drop's pattern (P3) on each channel holds the file's notes: the scene of the first section plays P1 now
  await ed.evaluate("window.nwEditor.transport('launch', (v) => v.launch(2))");
  await expect.poll(async () => ((await v("state()")) as { channels: Array<{ pattern: number }> }).channels[0].pattern).toBe(2);
  for (const c of song.channels) {
    const want = c.patterns.find((p: { pattern: number }) => p.pattern === 3)?.notes ?? [];
    const got = (await v(`readBar(${c.channel - 1}, 0)`)) as { notes: Array<{ step: number; note: number }> };
    expect(got.notes.map((n) => `${n.step}:${n.note}`).sort()).toEqual(want.map((n: { step: number; note: number }) => `${n.step}:${n.note}`).sort());
  }
  // it plays
  await ed.evaluate("window.nwEditor.transport('PLAY', (v) => v.play(true))");
  await expect.poll(async () => ((await v("state()")) as { transport: number }).transport & 1, { timeout: 5000 }).toBe(1);
  await ed.evaluate("window.nwEditor.transport('STOP', (v) => v.play(false))");
  expect(errors).toEqual([]);
});
