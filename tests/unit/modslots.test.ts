// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// editor_mod 2 (docs/EDITOR-PROTOCOL.md): eight mod slots whose ids are not side by side (slots 5..8 after 1..4,
// each slot's VIA after all of them), the modulation's level from the capability, the LFOs' rates and times, and
// the preset JSON's eight slots with VIA.
import { describe, expect, it } from "vitest";
import {
  deviceToJson, editorMod, editorSupport, engineValueId, isModId, jsonToDevice, lfoHz, lfoTimeMs, MOD_SOURCES, MOD_TARGETS,
  modIds, parsePresetJson, slewMs, slotIds, slotOf, targetIndex, viaId, type Capability,
} from "../../src/protocol";

const cap = (extras: Record<string, string>) => ({ extras }) as unknown as Capability;

describe("the slots' ids", () => {
  it("slots 1..4 at 81.., 5..8 at 93.., VIA at 104 + n", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => slotIds(n - 1))).toEqual([
      [81, 82, 83, 105], [84, 85, 86, 106], [87, 88, 89, 107], [90, 91, 92, 108],
      [93, 94, 95, 109], [96, 97, 98, 110], [99, 100, 101, 111], [102, 103, 104, 112],
    ]);
    for (let n = 0; n < 8; n++) expect(viaId(n)).toBe(104 + n + 1);
  });
  it("tells which slot and field an id is", () => {
    expect(slotOf(81)).toEqual({ slot: 0, field: 0 });
    expect(slotOf(92)).toEqual({ slot: 3, field: 2 });
    expect(slotOf(93)).toEqual({ slot: 4, field: 0 });
    expect(slotOf(104)).toEqual({ slot: 7, field: 2 });
    expect(slotOf(105)).toEqual({ slot: 0, field: 3 });
    expect(slotOf(112)).toEqual({ slot: 7, field: 3 });
    expect(slotOf(80)).toBeNull();
    expect(slotOf(113)).toBeNull();
    for (let n = 0; n < 8; n++) slotIds(n).forEach((id, f) => expect(slotOf(id)).toEqual({ slot: n, field: f }));
  });
  it("knows a slot's ids from the sound's", () => {
    expect(isModId(80)).toBe(false);
    expect(isModId(81)).toBe(true);
    expect(isModId(112)).toBe(true);
    expect(isModId(113)).toBe(false);     // (LFO 2's RATE: a value, kept in params)
    expect(isModId(127)).toBe(false);
  });
  it("names the sources and targets by value, E1..E8 the engine's ids 3..10", () => {
    expect(MOD_SOURCES).toEqual(["OFF", "ENV", "ENV2", "LFO", "VEL", "PRS", "RND", "LFO2", "MW", "KEY"]);
    expect(MOD_TARGETS).toHaveLength(24);
    expect(MOD_TARGETS[15]).toBe("GLD");
    expect(targetIndex("GLIDE")).toBe(15);       // (the FM-1's label since 0.1.4)
    expect(engineValueId(16)).toBe(3);
    expect(engineValueId(23)).toBe(10);
    expect(engineValueId(15)).toBeNull();
  });
});

describe("editor_mod", () => {
  it("reads the modulation's level, 1 without the tag", () => {
    expect(editorMod(cap({ editor: "nullwave/3" }))).toBe(1);
    expect(editorMod(cap({ editor: "nullwave/3", editor_mod: "4" }))).toBe(4);
    expect(editorMod(cap({ editor_mod: "x" }))).toBe(1);
    expect(editorSupport(cap({ editor: "nullwave/3", editor_mod: "2" })).mod).toBe(2);
    expect(editorSupport(cap({ editor: "nullwave/3" })).mod).toBe(1);
  });
  it("keeps nullwave/3 in full with any editor_mod", () => {
    const s = editorSupport(cap({ editor: "nullwave/3", editor_mod: "4", editor_cmds: "70:2,71:2,72:1,73:1,74:1,75:1,76:1,77:1" }));
    expect(s.level).toBe("full");
    expect(s.why).toBe("");
    expect(s.cmds[0x70]).toBe(2);
    expect(s.cmds[0x77]).toBeUndefined();        // (a command this editor does not speak)
  });
});

describe("rates and times", () => {
  it("follows the protocol's table", () => {
    expect(lfoHz(0, false)).toBeCloseTo(0.05, 3);
    expect(lfoHz(61, false)).toBeCloseTo(1.0, 1);
    expect(lfoHz(127, false)).toBeCloseTo(26.9, 0);
    expect(lfoHz(0, true)).toBeCloseTo(0.01, 3);
    expect(lfoHz(59, true)).toBeCloseTo(1.0, 1);
    expect(lfoHz(127, true)).toBeGreaterThan(190);
    expect(lfoTimeMs(0)).toBe(0);
    expect(lfoTimeMs(1)).toBeCloseTo(1, 0);
    expect(lfoTimeMs(64)).toBeCloseTo(512, -1);
    expect(lfoTimeMs(127)).toBeCloseTo(4001, 0);
    expect(slewMs(0)).toBe(0);
    expect(slewMs(32)).toBeCloseTo(23, 0);
    expect(slewMs(127)).toBeCloseTo(354, -1);
  });
});

describe("JSON presets with eight slots", () => {
  const J = `{"format":"nullwave-preset","version":1,"name":"Wheel pad","engine":"SUPER","params":{"113":60},
    "mods":[{"src":"ENV2","dst":"CUT","amt":32},{"src":"OFF","dst":"OFF","amt":0},{"src":"LFO2","dst":"PIT","amt":-12,"via":"MW"},
      {"src":"VEL","dst":"AMP","amt":20},{"src":"KEY","dst":"E2","amt":10,"via":"VEL"},{"src":"MW","dst":"GLIDE","amt":5},
      {"src":"PRS","dst":"L2RT","amt":63},{"src":"RND","dst":"PAN","amt":-64,"via":"PRS"},{"src":"LFO","dst":"CUT","amt":1}]}`;
  it("reads up to eight, with VIA (a ninth is left out)", () => {
    const j = parsePresetJson(J);
    expect(j.mods).toHaveLength(8);
    expect(j.mods![2]).toEqual({ src: "LFO2", dst: "PIT", amt: -12, via: "MW" });
    expect(j.mods![0].via).toBeUndefined();
  });
  it("sends each slot's four ids, positionally", () => {
    const v = new Map(jsonToDevice(parsePresetJson(J)).values);
    const at = (n: number) => slotIds(n).map((id) => v.get(id));
    expect(at(0)).toEqual([2, 1, 32, 0]);
    expect(at(1)).toEqual([0, 0, 0, 0]);         // (a slot kept empty in the middle stays empty)
    expect(at(2)).toEqual([7, 2, -12, 3]);
    expect(at(4)).toEqual([9, 17, 10, 1]);
    expect(at(5)).toEqual([8, 15, 5, 0]);        // (GLIDE: GLD)
    expect(at(7)).toEqual([6, 5, -64, 2]);
    expect(v.get(113)).toBe(60);                 // (LFO 2's RATE: a param like the others)
  });
  it("comes back the same", () => {
    const j = parsePresetJson(J), back = deviceToJson(jsonToDevice(j));
    expect(back.mods).toHaveLength(8);
    expect(back.mods![2]).toEqual({ src: "LFO2", dst: "PIT", amt: -12, via: "MW" });
    expect(back.mods![5]).toEqual({ src: "MW", dst: "GLD", amt: 5 });
    expect(back.mods![1]).toEqual({ src: "OFF", dst: "OFF", amt: 0 });
    expect(back.params["113"]).toBe(60);
    expect(Object.keys(back.params).some((k) => isModId(Number(k)))).toBe(false);
  });
  it("loads an older preset (four slots, no VIA) and clears the rest", () => {
    const old = parsePresetJson(`{"format":"nullwave-preset","version":1,"name":"Old","engine":"ANALOG","params":{},
      "mods":[{"src":"LFO","dst":"SHP","amt":40}]}`);
    const v = new Map(jsonToDevice(old).values);
    expect(slotIds(0).map((id) => v.get(id))).toEqual([3, 3, 40, 0]);
    for (let n = 1; n < 8; n++) expect(slotIds(n).map((id) => v.get(id))).toEqual([0, 0, 0, 0]);
  });
  it("reads what an older FM-1 sends back: four slots, no VIA ids", () => {
    const vals: Array<[number, number]> = [[16, 90], ...modIds(0).map((id, k) => [id, [3, 2, 20][k]] as [number, number]),
      ...[1, 2, 3].flatMap((n) => modIds(n).map((id) => [id, 0] as [number, number]))];
    const j = deviceToJson({ version: 1, engine: 0, flags: 1, slot: 0, name: "OLD", values: vals, fm6: null });
    expect(j.mods).toEqual([{ src: "LFO", dst: "PIT", amt: 20 }]);
  });
  it("refuses a VIA it does not know", () => {
    expect(() => jsonToDevice(parsePresetJson(`{"format":"nullwave-preset","version":1,"name":"X","engine":"ANALOG","params":{},
      "mods":[{"src":"LFO","dst":"PIT","amt":1,"via":"TILT"}]}`))).toThrow(/via/);
  });
});

describe("CHIP's drawing (LOFI)", () => {
  it("draws each WAVE at CHIP's levels, the pulse from DUTY", async () => {
    const { chipWave, CHIP_LEVELS } = await import("../../src/protocol");
    const pls = chipWave(0, 0, 0.25, 100);
    expect(pls.name).toBe("CHIP PULSE");
    expect(pls.points!.filter((y) => y === 1).length).toBeGreaterThan(20);
    expect(pls.points!.filter((y) => y === 1).length).toBeLessThan(35);
    // 4BIT: at most 16 levels; 1BIT: two
    for (const w of [1, 2, 4]) {
      expect(new Set(chipWave(w, 0, 0.5, 400).points).size).toBeLessThanOrEqual(CHIP_LEVELS[0]);
      expect(new Set(chipWave(w, 3, 0.5, 400).points).size).toBeLessThanOrEqual(2);
    }
    expect(chipWave(2, 2, 0.5, 100).points![0]).toBeCloseTo(-1, 1);   // (SAW rises)
    expect(chipWave(3, 0, 0.5, 100).points!.every((y) => y >= -1 && y <= 1)).toBe(true);
  });
});
