// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The preset file (0x61 "preset", version 1) and the library's JSON, against the firmware's own bytes: the preset
// tests/editor_test.py writes, and a preset the host simulator read back (SAW LEAD).
import { describe, expect, it } from "vitest";
import {
  decodePreset, deviceName, deviceToJson, encodePreset, FLAG_PLAY, FLAG_STORE, fromHex, hex, jsonToDevice, modIds,
  parsePresetJson, PresetError, presetPath, SP,
} from "../../src/protocol";
import V from "./fixtures/host-vectors.json";

// tests/editor_test.py's preset(13, [(E1, 100), (E2_ATK, 30), (M2_SRC, 3), (M2_DST, 3), (M2_AMT, 40), (9999, 5)])
const EDITOR_TEST = "4e 57 50 52 01 0d 01 00 04 54 45 53 54 00 00 00 00 00 00 00 00 00 00 00 00 06 04 00 64 00 4d 00 1e 00 54 00 03 00 55 00 03 00 56 00 28 00 0f 27 05 00 00";

describe("device preset", () => {
  it("encodes byte for byte as the firmware's test does", () => {
    const b = encodePreset({ version: 1, engine: 13, flags: FLAG_PLAY, slot: 0, name: "TEST", fm6: null,
      values: [[SP.E1, 100], [SP.E2_ATK, 30], [84, 3], [85, 3], [86, 40], [9999, 5]] });
    expect(hex(b)).toBe(EDITOR_TEST);
  });
  it("decodes what the FM-1 read back", () => {
    const p = decodePreset(fromHex(V.preset_read));
    expect(p.version).toBe(1);
    expect(p.engine).toBe(0);
    expect(p.name).toBe("SAW LEAD");
    expect(p.values).toHaveLength(54);
    expect(new Map(p.values).get(SP.CUT)).toBe(70);
    expect(p.fm6).toBeNull();
    expect(hex(encodePreset(p))).toBe(V.preset_read);
  });
  it("carries an FM6 patch", () => {
    const fm6 = Uint8Array.from({ length: 96 }, (_, i) => i);
    const b = encodePreset({ version: 1, engine: 1, flags: 3, slot: 31, name: "GLASS TOWER", values: [[16, -5]], fm6 });
    expect(b.length).toBe(26 + 4 + 1 + 96);
    expect(b[26 + 4]).toBe(1);
    const p = decodePreset(b);
    expect(Array.from(p.fm6!)).toEqual(Array.from(fm6));
    expect(p.values).toEqual([[16, -5]]);
    expect(p.slot).toBe(31);
    expect(p.flags).toBe(FLAG_PLAY | FLAG_STORE);
  });
  it("refuses what is not a preset", () => {
    expect(() => decodePreset(fromHex("58 58 58 58 01 00 01 00 00 " + "00 ".repeat(18)))).toThrow(PresetError);
    expect(() => decodePreset(Uint8Array.from([1, 2, 3]))).toThrow(PresetError);
    expect(() => encodePreset({ version: 1, engine: 0, flags: 1, slot: 64, name: "", values: [], fm6: null })).toThrow(PresetError);
    expect(() => encodePreset({ version: 1, engine: 0, flags: 3, slot: 63, name: "", values: [], fm6: null })).not.toThrow();   // (USER 64 on fm1 1.0)
  });
  it("names as the FM-1 shows them", () => {
    expect(deviceName("Wide pad 2")).toBe("WIDE PAD 2");
    expect(deviceName("a_b~c+d#e&f/g.h-i")).toBe("A B C+D#E&F/G.H-I".slice(0, 16));
  });
});

describe("JSON presets", () => {
  const WIDE = `{"format":"nullwave-preset","version":1,"name":"Wide pad","engine":"SUPER","tags":["pad"],
    "params":{"4":100,"77":30,"9999":5},"mods":[{"src":"ENV2","dst":"CUT","amt":32},{"src":"LFO","dst":"SHP","amt":40}],
    "later":"a key a later version adds"}`;
  it("parses and checks", () => {
    const j = parsePresetJson(WIDE);
    expect(j.engine).toBe("SUPER");
    expect(j.params).toEqual({ 4: 100, 77: 30, 9999: 5 });
    expect(j.mods).toHaveLength(2);
    expect(() => parsePresetJson("{}")).toThrow(PresetError);
    expect(() => parsePresetJson('{"format":"nullwave-preset","version":1,"engine":"BANJO"}')).toThrow(PresetError);
  });
  it("turns into the device format: engine by index, params by id, then each mod slot's three ids", () => {
    const d = jsonToDevice(parsePresetJson(WIDE));
    expect(d.engine).toBe(13);
    expect(d.name).toBe("WIDE PAD");
    const v = new Map(d.values);
    expect(v.get(4)).toBe(100);
    expect(v.get(9999)).toBe(5);                 // (unknown to this firmware: the FM-1 skips it)
    const [s1, d1, a1] = modIds(0), [s2, d2, a2] = modIds(1), [s4, d4, a4] = modIds(3);
    expect([v.get(s1), v.get(d1), v.get(a1)]).toEqual([2, 1, 32]);
    expect([v.get(s2), v.get(d2), v.get(a2)]).toEqual([3, 3, 40]);
    expect([v.get(s4), v.get(d4), v.get(a4)]).toEqual([0, 0, 0]);   // (a slot left out: off)
    expect(modIds(0)).toEqual([81, 82, 83]);
    const b = encodePreset(d);
    expect(b.length).toBe(26 + 4 * d.values.length + 1);
  });
  it("comes back from the device format", () => {
    const j = deviceToJson(decodePreset(fromHex(V.preset_read)), ["lead"]);
    expect(j.name).toBe("SAW LEAD");
    expect(j.engine).toBe("ANALOG");
    expect(j.mods).toEqual([{ src: "ENV2", dst: "CUT", amt: 0 }]);
    expect(j.params["81"]).toBeUndefined();
    expect(j.params["16"]).toBe(70);
    expect(presetPath(j)).toBe("presets/ANALOG/saw-lead.json");
    // and round trip: the same values on the device
    const again = new Map(jsonToDevice(j).values), first = new Map(decodePreset(fromHex(V.preset_read)).values);
    for (const [id, val] of first) expect(again.get(id), `id ${id}`).toBe(val);
  });
  it("keeps the FM6 patch in base64", () => {
    const fm6 = Uint8Array.from({ length: 96 }, (_, i) => 255 - i);
    const j = deviceToJson({ version: 1, engine: 1, flags: 1, slot: 0, name: "X", values: [], fm6 });
    expect(typeof j.fm6).toBe("string");
    expect(Array.from(jsonToDevice(j).fm6!)).toEqual(Array.from(fm6));
    expect(() => jsonToDevice({ ...j, fm6: "AAAA" })).toThrow(PresetError);
  });
});
