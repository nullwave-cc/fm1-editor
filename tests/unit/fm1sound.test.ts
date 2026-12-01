// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1 sounds standard: every sound of the soundbank's four packs (as they were, nullwave-pack version 1) to an
// .fm1sound and back to the same device bytes; DX7 voices and banks both ways; the portable layer; packs as folders
// and as .fm1pack zips; the soundbank in its new layout.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bakeMacros, cutHz, decodeFm6, encodeFm6, encodePreset, envS, hzCut, initVoice, jsonToDevice, NATIVE_ID, packFromStandard,
  packFromZip, packToStandard, packToZip, parseFm1PackJson, parsePackJson, parseSound, parseSyx, patchesToVmem, patchToVced,
  paramKeys, portableOf, presetFromPortable, presetToSound, sEnv, soundToPreset, syxChecksumOk, unzip, vcedDataToPatch,
  type Fm1Sound, type PresetJson,
} from "../../src/protocol";
import { packsFromFile, readSoundbank } from "../../src/ui/packs";

const V1 = ["gunmetal", "ochre", "parallax", "rainlight"].map((n) => ({ n, raw: readFileSync(new URL(`./fixtures/v1/${n}.json`, import.meta.url), "utf8") }));
const bytes = (j: PresetJson) => [...encodePreset(jsonToDevice(j, { flags: 3, slot: 5 }))];
const all = V1.flatMap(({ n, raw }) => (JSON.parse(raw).sounds as Array<PresetJson & { slot?: number }>).map((s) => ({ pack: n, s })));
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

describe("a nullwave preset as an .fm1sound and back", () => {
  it("every sound of the four packs gives the same device bytes again (40 sounds)", () => {
    expect(all).toHaveLength(40);
    for (const { s } of all) {
      const snd = presetToSound(s, { license: "MPL-2.0", author: "nullwave", slot: s.slot });
      const back = soundToPreset(parseSound(JSON.stringify(snd)));
      expect(back.layer).toBe("native");
      expect(back.slot).toBe(s.slot);
      expect(bytes(back.json), s.name).toEqual(bytes(s));
      expect(back.json.category).toBe(s.category);
    }
  });

  it("names the values by group and name, with their ids", () => {
    const basalt = all.find((x) => x.s.name === "BASALT SUB")!.s;
    const nw = presetToSound(basalt).native![NATIVE_ID] as { params: Record<string, Record<string, number>>; ids: Record<string, number>; engine: string };
    expect(nw.engine).toBe("ANALOG");
    expect(nw.params.filter.CUT).toBe(basalt.params["7"]);       // (ANALOG's own cutoff)
    expect(nw.params.filter["CUT 2"]).toBe(basalt.params["16"]); // (the channel's)
    expect(nw.params.env["E2 ATK"]).toBe(basalt.params["77"]);
    expect(nw.params.fx.TRIM).toBe(basalt.params["133"]);
    expect(nw.ids["filter/CUT 2"]).toBe(16);
    expect(nw.params.arp.MODE).toBe(basalt.params["52"]);
  });

  it("every engine's keys are its own (no name twice in a group)", () => {
    for (const e of ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS", "NOISE", "SLICE", "DRUM", "SUPER"]) {
      const k = paramKeys(e);
      expect(k.byKey.size, e).toBe(k.byId.size);
    }
  });

  it("follows the standard: title, licence, category, tags", () => {
    const s = presetToSound(all.find((x) => x.s.name === "CARAVAN")!.s, { license: "MPL-2.0", author: "nullwave" });
    expect(s).toMatchObject({ fm1sound: 1, title: "Caravan", author: "nullwave", license: "MPL-2.0", category: "arp" });
    expect((s.native!.nullwave as { category: string }).category).toBe("motion");
    for (const t of s.tags ?? []) expect(t).toMatch(/^[a-z0-9][a-z0-9 -]*$/);
  });

  it("a sound whose native block names a value by name alone still finds its id", () => {
    const s = presetToSound(all.find((x) => x.s.name === "BASALT SUB")!.s);
    delete (s.native!.nullwave as { ids?: unknown }).ids;
    expect(bytes(soundToPreset(s).json)).toEqual(bytes(all.find((x) => x.s.name === "BASALT SUB")!.s));
  });
});

describe("DX7", () => {
  const fm6 = all.filter((x) => x.s.engine === "FM6");
  it("an FM6 sound carries its patch as a DX7 voice, checksum right, the macros baked in", () => {
    expect(fm6.length).toBe(7);
    for (const { s } of fm6) {
      const c = presetToSound(s).classic!;
      expect(c.kind).toBe("dx7-voice");
      const m = b64(c.syx);
      expect(m.length).toBe(163);
      expect([...m.subarray(0, 6)]).toEqual([0xf0, 0x43, 0x00, 0x00, 0x01, 0x1b]);
      expect(syxChecksumOk(m)).toBe(true);
      const p = vcedDataToPatch(m.subarray(6, 161));
      const want = bakeMacros(decodeFm6(b64(s.fm6!)), { alg: s.params["3"], fb: s.params["4"], mlvl: s.params["5"] });
      expect(p.op).toEqual(want.op);
      expect([p.alg, p.fb]).toEqual([want.alg, want.fb]);
    }
  });

  it("a patch through VCED and VMEM comes back the same", () => {
    for (const { s } of fm6) {
      const p = decodeFm6(b64(s.fm6!));
      const [v] = parseSyx(patchToVced(p));
      expect(v.kind).toBe("dx7-voice");
      expect(v.patches[0].op).toEqual(p.op);
      expect(v.patches[0].name.trimEnd()).toBe(p.name.replace(/\0/g, " ").trimEnd());
      const bank = patchesToVmem([p, p]);
      expect(bank.length).toBe(4104);
      expect(syxChecksumOk(bank)).toBe(true);
      const [b] = parseSyx(bank);
      expect(b.kind).toBe("dx7-bank");
      expect(b.patches[0].op).toEqual(p.op);
      expect(b.patches[2].name).toBe("INIT VOICE");
      expect(encodeFm6(decodeFm6(b64(s.fm6!)))).toEqual(b64(s.fm6!));
    }
  });

  it("a sound with only a classic voice plays as FM6, its patch its own", () => {
    const p = initVoice();
    const s: Fm1Sound = { fm1sound: 1, title: "Init", classic: { kind: "dx7-voice", syx: btoa(String.fromCharCode(...patchToVced(p))) } };
    const got = soundToPreset(s);
    expect(got.layer).toBe("classic");
    expect(got.json.engine).toBe("FM6");
    expect(got.json.params["10"]).toBe(8);                        // SLOT OWN
    expect(decodeFm6(b64(got.json.fm6!)).op).toEqual(p.op);
    expect(() => bytes(got.json)).not.toThrow();
  });

  it("refuses a voice whose checksum is wrong", () => {
    const m = patchToVced(initVoice());
    m[50] ^= 1;
    expect(() => parseSyx(m)).toThrow(/checksum/);
  });
});

describe("the portable layer", () => {
  it("uses the firmware's curves", () => {
    expect(cutHz(0)).toBeCloseTo(30);
    expect(cutHz(127)).toBeCloseTo(16000, -2);
    expect(hzCut(cutHz(80))).toBe(80);
    expect(envS(0)).toBeCloseTo(0.001);
    expect(envS(127)).toBeCloseTo(4.001);
    for (const v of [0, 10, 40, 90, 127]) expect(sEnv(envS(v))).toBe(v);
  });

  it("describes a SUPER sound and an ANALOG one, and an ANALOG preset comes back close", () => {
    const basalt = all.find((x) => x.s.name === "BASALT SUB")!.s;
    const p = portableOf(basalt)!;
    expect(p.osc).toBeUndefined();                                // (its WAVE is SUB: no wave of the standard's)
    expect(p.filter?.cutoff_hz).toBeGreaterThan(30);
    expect(p.amp_env?.sustain).toBeGreaterThanOrEqual(0);
    const back = presetFromPortable("BASALT SUB", p);
    for (const id of ["7", "0", "11", "12", "1"]) expect(Math.abs(back.params[id] - basalt.params[id]), id).toBeLessThanOrEqual(1);
    const sup = all.find((x) => x.s.engine === "SUPER")!.s;
    expect(portableOf(sup)?.osc?.[0].wave).toMatch(/saw|square|triangle|pulse/);
  });

  it("a sound with only a portable layer plays as ANALOG", () => {
    const s = parseSound(JSON.stringify({ fm1sound: 1, title: "Night Reese", category: "bass",
      portable: { osc: [{ wave: "saw" }], filter: { type: "lowpass", cutoff_hz: 420, resonance: 0.35 },
        amp_env: { attack_s: 0.005, decay_s: 0.4, sustain: 0.8, release_s: 0.3 }, lfo: [{ wave: "sine", rate_hz: 0.25, to: "cutoff", depth: 0.5, unit: "amount" }] } }));
    const got = soundToPreset(s);
    expect(got.layer).toBe("portable");
    expect(got.json).toMatchObject({ engine: "ANALOG", name: "NIGHT REESE", category: "bass" });
    expect(Math.abs(cutHz(got.json.params["7"]) / 420 - 1)).toBeLessThan(0.03);   // (a step is 5 %)
    expect(() => bytes(got.json)).not.toThrow();
  });

  it("every portable layer the packs make is in the standard's ranges", () => {
    for (const { s } of all) {
      const p = presetToSound(s).portable;
      if (!p) continue;
      for (const o of p.osc ?? []) expect(["sine", "triangle", "saw", "square", "pulse", "noise"]).toContain(o.wave);
      if (p.filter?.cutoff_hz !== undefined) expect(p.filter.cutoff_hz).toBeLessThanOrEqual(20000);
      if (p.level_db !== undefined) expect(p.level_db).toBeLessThanOrEqual(12);
      for (const l of p.lfo ?? []) { expect(l.rate_hz ?? l.sync).toBeDefined(); if (l.sync) expect(l.sync).toMatch(/^(1\/16|1\/8|1\/4|1\/2|1|2)[td]?$/); }
    }
  });
});

describe("packs in the standard", () => {
  const ochre = parsePackJson(V1[1].raw);
  it("a pack -> pack.json and its files -> the same pack (its slots, its channels)", () => {
    const { pack, files } = packToStandard(ochre, { license: "MPL-2.0", author: "nullwave", rights: "own", version: "1.4.0" });
    expect(pack).toMatchObject({ fm1pack: 1, title: "Ochre", license: "MPL-2.0", rights: "own", version: "1.4.0" });
    expect(pack.sounds).toHaveLength(10);
    expect(pack.sounds[0]).toBe("sounds/basalt-sub.fm1sound.json");
    expect(pack.banks).toEqual([{ kind: "dx7-bank", path: "banks/ochre.syx" }]);
    const bank = files.find((f) => f.path === "banks/ochre.syx")!.data;
    expect(syxChecksumOk(bank)).toBe(true);
    expect(parseSyx(bank)[0].patches.filter((p) => p.name !== "INIT VOICE")).toHaveLength(2);   // (SAND DERVISH, TEMPLE HORN)
    const dec = new TextDecoder();
    const sounds = pack.sounds.map((p) => parseSound(dec.decode(files.find((f) => f.path === p)!.data)));
    const back = packFromStandard(parseFm1PackJson(JSON.stringify(pack)), sounds, "ochre");
    expect(back.name).toBe("ochre");
    expect(back.slots).toEqual(ochre.slots);
    expect(back.channels).toEqual(ochre.channels);
    expect(back.sounds.map(bytes)).toEqual(ochre.sounds.map(bytes));
  });

  it("a .fm1pack zip and back, its other blocks kept", async () => {
    const z = packToZip(ochre, { license: "MPL-2.0" });
    const names = (await unzip(z)).map((e) => e.name);
    expect(names).toContain("pack.json");
    expect(names).toContain("LICENSE.txt");
    expect(names).toContain("sounds/sand-dervish.fm1sound.json");
    const p = await packFromZip(z);
    expect(p.sounds.map(bytes)).toEqual(ochre.sounds.map(bytes));
    p.std!.sounds[0].native!.otherfw = { keep: 1 };
    const again = await packFromZip(packToZip(p));
    expect(again.std!.sounds[0].native!.otherfw).toEqual({ keep: 1 });
  });
});

describe("the soundbank in the new layout", () => {
  const root = new URL("../../../soundbank/", import.meta.url);
  const serve: typeof fetch = async (u) => {
    try { return new Response(readFileSync(new URL(String(u).replace(/^\/sb\//, ""), root))); } catch { return new Response("", { status: 404 }); }
  };
  const migrated = (() => { try { return readdirSync(new URL("packs/fm1-ochre/sounds/", root)).length > 0; } catch { return false; } })();
  it.runIf(migrated)("reads every FM-1 pack, and each sound sends as the v1 pack's did", async () => {
    const got = await readSoundbank("/sb/", serve);
    expect(got.skipped).toEqual([]);
    for (const { n, raw } of V1) {
      const old = parsePackJson(raw), now = got.packs.find((p) => p.pack.name === n)!.pack;
      // (the same sounds; only TRIM, id 133, may have moved since: the levels are set in the soundbank)
      const noTrim = (j: PresetJson) => bytes({ ...j, params: Object.fromEntries(Object.entries(j.params).filter(([k]) => k !== "133")) });
      expect(now.sounds.map(noTrim), n).toEqual(old.sounds.map(noTrim));
      // (since soundbank 1.5.0 each pack has a block of ten user slots, in pack order: Ochre USER 1-10, Gunmetal
      // 11-20, Parallax 21-30, Rainlight 31-40, for fm1 1.0's 64; before, three packs shared 1-30 by type)
      const base = 10 * ["ochre", "gunmetal", "parallax", "rainlight"].indexOf(n);
      expect(now.slots, n).toEqual(Array.from({ length: 10 }, (_, k) => base + k));
      expect(now.channels, n).toEqual(old.channels);
      expect(now.firstSlot, n).toBe(base + 1);
    }
  });
});

describe("a file opened in the Library's sound packs", () => {
  const enc = new TextEncoder();
  const ochre = parsePackJson(V1[1].raw);
  it("a .fm1pack, a pack from before the standard, a sound, a DX7 voice and bank", async () => {
    const [z] = await packsFromFile("ochre.fm1pack", packToZip(ochre));
    expect(z.sounds.map(bytes)).toEqual(ochre.sounds.map(bytes));
    const [old] = await packsFromFile("ochre.json", enc.encode(V1[1].raw));
    expect(old.title).toBe("Ochre");
    const snd = presetToSound(ochre.sounds[2]);
    const [one] = await packsFromFile("sand-dervish.fm1sound.json", enc.encode(JSON.stringify(snd)));
    expect(one.sounds).toHaveLength(1);
    expect(bytes(one.sounds[0])).toEqual(bytes(ochre.sounds[2]));
    expect(one.slots).toBeNull();
    const voice = b64(snd.classic!.syx);
    const [v] = await packsFromFile("dervish.syx", voice);
    expect(v.sounds[0]).toMatchObject({ engine: "FM6", tags: ["dx7"] });
    const [bank] = await packsFromFile("ochre.syx", patchesToVmem([initVoice(), initVoice()]));
    expect(bank.sounds).toHaveLength(32);
    expect(bank.slots).toBeNull();
  });
  it("refuses a pack.json alone and a file that is none of these", async () => {
    await expect(packsFromFile("pack.json", enc.encode(JSON.stringify({ fm1pack: 1, title: "x", license: "own", sounds: ["a.fm1sound.json"] })))).rejects.toThrow(/pack.json alone/);
    await expect(packsFromFile("x.txt", enc.encode("hello"))).rejects.toThrow(/not a pack/);
  });
});
