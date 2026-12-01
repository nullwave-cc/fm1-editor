// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodePreset, encodePreset, FLAG_PACK, fingerprint, jsonToDevice, packName, parsePackJson, slotLabel, slotOffset, slotPacks, slotRecord, soundKey, type Pack, type UserSlot } from "../../src/protocol";

const v1 = (n: string) => parsePackJson(readFileSync(new URL(`./fixtures/v1/${n}.json`, import.meta.url), "utf8"));
const ochre: Pack = { ...v1("ochre"), slots: Array.from({ length: 10 }, (_, k) => k) };          // (USER 1-10, as the soundbank has it)
const gunmetal: Pack = { ...v1("gunmetal"), slots: Array.from({ length: 10 }, (_, k) => 10 + k) };
const slot = (s: number, name: string): UserSlot => ({ slot: s, used: !!name, engine: name ? 0 : null, name });
/** a user-presets file of 64 slots, each record filled with its own byte */
const file = (fill: (i: number) => number = (i) => i) => {
  const f = new Uint8Array(20480).fill(0xff);
  for (let i = 0; i < 64; i++) f.fill(fill(i), slotOffset(i), slotOffset(i) + 256);
  return f;
};

describe("the user-presets file's slots", () => {
  it("1..32 sixteen a sector, 33..64 fifteen (the last 256 bytes of those erased)", () => {
    expect([0, 1, 15, 16, 31].map(slotOffset)).toEqual([0, 256, 3840, 4096, 4096 + 3840]);
    expect([32, 46, 47, 61, 62, 63].map(slotOffset)).toEqual([8192, 8192 + 3584, 12288, 12288 + 3584, 16384, 16640]);
    const f = file();
    const at = new Set<number>();
    for (let i = 0; i < 64; i++) { const r = slotRecord(f, i)!; expect(r.length).toBe(256); expect(r.every((b) => b === i)).toBe(true); at.add(slotOffset(i)); }
    expect(at.size).toBe(64);
    // (each sector of the window's last 256 bytes: no slot)
    for (const end of [12288, 16384, 20480]) expect(f.subarray(end - 256, end).every((b) => b === 0xff)).toBe(true);
  });
  it("an 8 KiB file (fm1 0.1.x, 32 slots) has no slot 33", () => {
    expect(slotRecord(new Uint8Array(8192), 31)).not.toBeNull();
    expect(slotRecord(new Uint8Array(8192), 32)).toBeNull();
  });
});

describe("which pack a user slot's sound is from", () => {
  const user = [slot(0, "BASALT SUB"), slot(1, "CARAVAN"), slot(2, "MY OWN BASS"), slot(3, ""), slot(10, "SCREAM GROWL"), slot(40, "CARAVAN")];
  it("by its name, before any record is known; not a pack's: nothing", () => {
    const m = slotPacks(user, [ochre, gunmetal], {});
    expect(m.get(0)).toEqual({ pack: "ochre", title: "Ochre", sound: 0, edited: false });
    expect(m.get(1)?.title).toBe("Ochre");
    expect(m.get(10)).toEqual({ pack: "gunmetal", title: "Gunmetal", sound: 0, edited: false });
    expect(m.has(2)).toBe(false);
    expect(m.has(3)).toBe(false);
    expect(m.get(40)?.title).toBe("Ochre");                  // (a pack's sound in another slot is still its sound)
  });
  it("with the records the pack's sounds left: the same is the pack's sound, another is an edit", () => {
    const f = file();
    const prints = { [soundKey(ochre.sounds[0])]: fingerprint(slotRecord(f, 0)!), [soundKey(ochre.sounds[1])]: fingerprint(slotRecord(f, 1)!) };
    const m = slotPacks(user, [ochre, gunmetal], prints, f);
    expect(m.get(0)?.edited).toBe(false);
    expect(m.get(1)?.edited).toBe(false);
    expect(m.get(40)).toEqual({ pack: "ochre", title: "Ochre", sound: 1, edited: true });   // (CARAVAN, other bytes)
    expect(m.get(10)?.edited).toBe(false);                   // (no record known for it: by its name)
    // the same record in another slot is the same sound
    const same = slotPacks(user, [ochre], prints, file((i) => (i === 40 ? 1 : i)));
    expect(same.get(40)?.edited).toBe(false);
  });
  it("two packs naming a sound alike: the one whose record it is, else the one whose own slot it is in", () => {
    const twin: Pack = { ...gunmetal, name: "twin", title: "Twin", sounds: gunmetal.sounds.map((s, i) => (i ? s : { ...ochre.sounds[1], params: { ...ochre.sounds[1].params, 1: 3 } })) };
    expect(slotPacks([slot(1, "CARAVAN")], [twin, ochre], {}).get(1)?.title).toBe("Ochre");
    expect(slotPacks([slot(10, "CARAVAN")], [ochre, twin], {}).get(10)?.title).toBe("Twin");
    const f = file();
    const prints = { [soundKey(twin.sounds[0])]: fingerprint(slotRecord(f, 1)!) };
    expect(slotPacks([slot(1, "CARAVAN")], [ochre, twin], prints, f).get(1)).toMatchObject({ title: "Twin", edited: false });
  });
  it("labels", () => {
    const sp = { pack: "ochre", title: "Ochre", sound: 1, edited: false };
    expect(slotLabel(slot(3, "CARAVAN"), sp)).toBe("USER 4 · CARAVAN · Ochre");
    expect(slotLabel(slot(3, "CARAVAN"), { ...sp, edited: true })).toBe("USER 4 · CARAVAN · Ochre, edited");
    expect(slotLabel(slot(8, "MY BASS"))).toBe("USER 9 · MY BASS");
    expect(slotLabel(slot(11, ""))).toBe("USER 12");
    expect(slotLabel(slot(3, "CARAVAN"), sp, true)).toBe("U4 CARAVAN · Ochre");
  });
  it("from rc4 the FM-1 says each slot's pack: that one, or none, whatever the name", () => {
    const u = [{ ...slot(1, "CARAVAN"), pack: "OCHRE" }, { ...slot(2, "SAND DERVISH"), pack: "" }, { ...slot(5, "MY BASS"), pack: "SOMEONE'S" }];
    const m = slotPacks(u, [ochre, gunmetal], {});
    expect(m.get(1)).toEqual({ pack: "ochre", title: "Ochre", sound: 1, edited: false });
    expect(m.has(2)).toBe(false);                            // (a pack sound's name, kept without its pack: a save on the FM-1)
    expect(m.get(5)).toEqual({ pack: "someone's", title: "SOMEONE'S", sound: -1, edited: false });
    const f = file();
    const prints = { [soundKey(ochre.sounds[1])]: fingerprint(slotRecord(f, 9)!) };
    expect(slotPacks(u, [ochre], prints, f).get(1)?.edited).toBe(true);
  });
});

describe("the pack sent with a sound (flags bit 2)", () => {
  it("its name after the patch, as the FM-1 keeps it; read back", () => {
    expect(packName("Ochre")).toBe("OCHRE");
    expect(packName("Rain & Light: v.2")).toBe("RAIN LIGHT V.2");
    expect(packName("a very long pack name indeed")).toBe("A VERY LONG PACK");
    const p = jsonToDevice(ochre.sounds[1], { flags: 3 | FLAG_PACK, slot: 1 });
    const plain = encodePreset({ ...p, flags: 3 }), b = encodePreset({ ...p, pack: "Ochre" });
    expect(b.length).toBe(plain.length + 6);
    expect([...b.subarray(plain.length)]).toEqual([5, ..."OCHRE"].map((c) => (typeof c === "number" ? c : c.charCodeAt(0))));
    expect(decodePreset(b).pack).toBe("OCHRE");
    expect(decodePreset(plain).pack).toBeUndefined();
    expect(() => encodePreset({ ...p, pack: "" })).toThrow();
  });
});
