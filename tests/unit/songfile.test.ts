// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Song files: the demo song read, and what is refused.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { END, parseSongJson, SongFileError, songSteps } from "../../src/protocol";

const text = readFileSync(new URL("../e2e/fixtures/gunmetal-run.song.json", import.meta.url), "utf8");
const mod = (f: (o: Record<string, any>) => void) => { const o = JSON.parse(text); f(o); return JSON.stringify(o); };

describe("parseSongJson", () => {
  it("reads the demo song: 0-based inside, as the commands take it", () => {
    const s = parseSongJson(text);
    expect(s.title).toBe("Gunmetal Run");
    expect(s.tempo).toBe(140);
    expect(s.channels.map((c) => [c.channel, c.sound?.name])).toEqual([[0, "SCREAM GROWL"], [1, "RUSH STUTTER"], [2, "VOLTAGE SCREAM"], [3, "HAMMER STABS"], [4, "STEEL HORIZON"], [5, "BREACH KIT"]]);
    expect(s.channels[0].sound?.fm6).toBeTruthy();
    expect(s.channels[5].patterns.map((p) => p.pattern)).toEqual([0, 1, 2, 3, 4]);
    expect(s.channels[0].patterns[0].notes[0]).toEqual({ bar: 0, step: 0, offset: 0, note: 38, velocity: 90, length: 64, flags: 0 });
    expect(s.scenes[0]).toMatchObject({ scene: 0, name: "intro", patterns: [0, 0, 0, 0, 0, 0], mute: 0b1101, solo: 0, levels: [100, 100, 100, 100, 100, 100] });
    expect(s.end).toBe(END.STOP);
    expect(s.sections).toEqual([[0, 8], [1, 8], [2, 16], [3, 8], [1, 4], [4, 16]].map(([scene, bars]) => ({ scene, bars, repeats: 1 })));
    expect(songSteps(s)).toBe(1 + 6 + 5 + 24 + 5 + 2);           // (tempo, 6 sounds, 5 patterns, 24 channel patterns, 5 scenes, song, done)
  });
  it("refuses what is not a song for the FM-1, or out of range", () => {
    expect(() => parseSongJson("{")).toThrow(SongFileError);
    expect(() => parseSongJson(mod((o) => { o.format = "nullwave-pack"; }))).toThrow(/format/);
    expect(() => parseSongJson(mod((o) => { o.tempo = 300; }))).toThrow(/tempo 300/);
    expect(() => parseSongJson(mod((o) => { o.channels[1].channel = 1; }))).toThrow(/channel 1 twice/);
    expect(() => parseSongJson(mod((o) => { o.channels[0].patterns[0].pattern = 17; }))).toThrow(/pattern: 17/);
    expect(() => parseSongJson(mod((o) => { o.channels[0].patterns[0].notes[0].note = 128; }))).toThrow(/note 1 note: 128/);
    expect(() => parseSongJson(mod((o) => { o.scenes[0].patterns = [1, 1]; }))).toThrow(/six channels/);
    expect(() => parseSongJson(mod((o) => { o.song.sections[0].bars = 65; }))).toThrow(/section 1 bars/);
    expect(() => parseSongJson(mod((o) => { o.channels[0].sound.engine = "BANJO"; }))).toThrow(/channel 1's sound: unknown engine BANJO/);
  });
});
