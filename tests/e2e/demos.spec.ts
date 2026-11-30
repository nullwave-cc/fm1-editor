// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Each pack's demo song loaded into the emulated FM-1 from the Song tab: its sounds named from the soundbank's packs
// (served by the dev server from ../soundbank), its tempo, its six channels' engines, its sections; then it plays.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const EDITOR = process.env.BASE || "/fm1/editor/";
const ENGINES = ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS", "NOISE", "SLICE", "DRUM", "SUPER"];
const BANK = process.env.SOUNDBANK_DIR || "../soundbank";
type St = { bpm: number; transport: number; channels: Array<{ engine: number }> };

for (const pack of ["ochre", "gunmetal", "parallax", "rainlight"]) {
  test(`the ${pack} demo: its pack's sounds by name, its tempo, its sections`, async ({ context }) => {
    test.setTimeout(150_000);
    const file = fileURLToPath(new URL(`./fixtures/${pack}-demo.song.json`, import.meta.url));
    const song = JSON.parse(readFileSync(file, "utf8"));
    // (the pack in the FM-1 sounds standard: each sound's name and engine in its native.nullwave block)
    const dir = `${BANK}/packs/fm1-${pack}`;
    const sounds = (JSON.parse(readFileSync(`${dir}/pack.json`, "utf8")).sounds as string[])
      .map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")).native.nullwave as { name: string; engine: string });
    const want = song.channels.map((c: { sound: { name: string } }) => sounds.find((s) => s.name === c.sound.name)!.engine);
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
    await (await pick).setFiles(file);
    await ed.getByRole("dialog").getByRole("button", { name: "Load the song" }).click();
    await expect(ed.getByTestId("song-status")).toContainText(`${song.title} loaded: ${song.song.sections.length} sections`, { timeout: 120_000 });
    const st = (await ed.evaluate("window.nwEditor.fm1.views.state()")) as St;
    expect(st.bpm).toBe(song.tempo);
    expect(st.channels.map((c) => ENGINES[c.engine])).toEqual(want);
    expect(((await ed.evaluate("window.nwEditor.fm1.views.song()")) as { steps: unknown[] }).steps).toHaveLength(song.song.sections.length);
    await ed.evaluate("window.nwEditor.transport('PLAY', (v) => v.play(true))");
    await expect.poll(async () => ((await ed.evaluate("window.nwEditor.fm1.views.state()")) as St).transport & 1).toBe(1);
    expect(errors).toEqual([]);
  });
}
