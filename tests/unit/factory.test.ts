// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1's own sounds the editor carries, their categories, and songs that name sounds instead of carrying them.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DEFAULT_CHANNELS, FACTORY, factoryCategory, factorySounds, findFactory } from "../../src/lib/factory";
import { ENGINES, parseSongJson, SongFileError, songSteps } from "../../src/protocol";

describe("the factory sounds", () => {
  it("lists every engine's, with a category each", () => {
    expect(FACTORY).toHaveLength(ENGINES.length);
    const all = factorySounds();
    expect(all.length).toBe(FACTORY.flat().length);
    expect(all.length).toBeGreaterThan(70);
    const cat = (e: string, n: string) => factoryCategory(ENGINES.indexOf(e), n);
    expect([cat("ANALOG", "SUB BASS"), cat("ANALOG", "SAW LEAD"), cat("ANALOG", "SOFT PAD"), cat("FM6", "TINE EP"), cat("DRUM", "DEEP KIT"),
      cat("LOFI", "ARP 8BIT"), cat("NOISE", "RAIN"), cat("WHEEL", "JAZZ PERC"), cat("PHYS", "HAND DRUM")])
      .toEqual(["bass", "lead", "pad", "keys", "drums", "motion", "fx", "keys", "drums"]);
    for (const s of all) expect(["bass", "motion", "lead", "keys", "pad", "drums", "texture", "drone", "hit", "fx"]).toContain(s.category);
  });
  it("finds one by engine and name; the default channels are each engine's first", () => {
    expect(findFactory("analog", "sub bass")).toEqual({ engine: 0, index: 7 });
    expect(findFactory("DRUM", "NO SUCH KIT")).toBeNull();
    expect(findFactory("BANJO", "X")).toBeNull();
    expect(DEFAULT_CHANNELS.map((d) => `${ENGINES[d.engine]} ${FACTORY[d.engine][d.index]}`))
      .toEqual(["ANALOG SAW LEAD", "FM6 TINE EP", "SAMPLE PIANO", "WHEEL FULL ORGAN", "PHASE BRASS", "DRUM DRUM KIT"]);
  });
});

describe("songs that name their sounds", () => {
  const text = readFileSync(new URL("../e2e/fixtures/factory-lights.song.json", import.meta.url), "utf8");
  it("reads factory sounds by name, and pack sounds by name", () => {
    const s = parseSongJson(text);
    expect(s.channels.map((c) => c.ref)).toEqual([["ANALOG", "SUB BASS"], ["LOFI", "ARP 8BIT"], ["ANALOG", "SAW LEAD"], ["FM6", "TINE EP"], ["SUPER", "SQR PAD"], ["DRUM", "DRUM KIT"]]
      .map(([engine, name]) => ({ factory: { engine, name } })));
    expect(s.channels.every((c) => c.sound === null)).toBe(true);
    expect(songSteps(s)).toBeGreaterThan(6);
    const o = JSON.parse(text);
    o.channels[0].sound = { pack: "gunmetal", name: "scream growl" };
    expect(parseSongJson(JSON.stringify(o)).channels[0].ref).toEqual({ pack: "gunmetal", name: "SCREAM GROWL" });
    o.channels[0].sound = { factory: { engine: "BANJO", name: "X" } };
    expect(() => parseSongJson(JSON.stringify(o))).toThrow(SongFileError);
    o.channels[0].sound = { pack: "gunmetal" };
    expect(() => parseSongJson(JSON.stringify(o))).toThrow(/pack sound needs/);
  });
});
