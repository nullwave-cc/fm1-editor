// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Zip, backup and restore planning, the waveform drawing.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32, makeBackup, MANIFEST, planRestore, unzip, wave, WAVEFORMS, zip, type Capability, type FileInfo } from "../../src/protocol";

const cap = { identity: "FM-1_6000", name: "nullwave", appVersion: "0.1.0" } as Capability;
const fi = (index: number, name: string, flags: number, size: number, room = 4096): FileInfo =>
  ({ index, name, kind: "other", kindId: 0, flags, size, room });

describe("zip", () => {
  it("round-trips stored entries", async () => {
    const a = Uint8Array.from([1, 2, 3]), b = new TextEncoder().encode("ünïcode");
    const z = zip([{ name: "files/a", data: a }, { name: "files/b ö", data: b }], new Date(2026, 10, 26, 12, 0, 0));
    expect(Array.from(z.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    const e = await unzip(z);
    expect(e.map((x) => x.name)).toEqual(["files/a", "files/b ö"]);
    expect(Array.from(e[1].data)).toEqual(Array.from(b));
    expect(e[0].crc).toBe(crc32(a));
  });
  it("reads a deflated entry", async () => {
    const data = new TextEncoder().encode("nullwave ".repeat(50));
    const packed = deflateRawSync(data);
    const z = zip([{ name: "files/x", data }]);
    // make the stored entry a deflated one, as another zip tool would
    const v = new DataView(z.buffer);
    const out = new Uint8Array(z.length - data.length + packed.length);
    const lh = 30 + 7;                       // the local header, its name
    out.set(z.subarray(0, lh));
    out.set(packed, lh);
    const rest = z.subarray(lh + data.length);
    out.set(rest, lh + packed.length);
    const ov = new DataView(out.buffer);
    ov.setUint16(8, 8, true); ov.setUint32(18, packed.length, true);
    const cd = lh + packed.length;
    ov.setUint16(cd + 10, 8, true); ov.setUint32(cd + 20, packed.length, true);
    const end = out.length - 22;
    ov.setUint32(end + 16, cd, true);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    const e = await unzip(out);
    expect(new TextDecoder().decode(e[0].data)).toBe("nullwave ".repeat(50));
  });
  it("refuses what is not a zip", async () => {
    await expect(unzip(Uint8Array.from([1, 2, 3]))).rejects.toThrow("not a zip");
  });
});

describe("backup and restore", () => {
  it("backs up as files/NAME with a manifest", async () => {
    const z = makeBackup(cap, [{ info: fi(0, "settings", 3, 3), data: Uint8Array.from([1, 2, 3]) }]);
    const e = await unzip(z);
    expect(e.map((x) => x.name)).toEqual(["files/settings", MANIFEST]);
    const m = JSON.parse(new TextDecoder().decode(e[1].data));
    expect(m).toMatchObject({ format: "fm1-companion", identity: "FM-1_6000", files: [{ name: "settings", size: 3, crc: crc32([1, 2, 3]) }] });
  });
  it("sends only what changed, never the factory reset, never a read-only file", async () => {
    const same = Uint8Array.from([1, 2, 3]), changed = Uint8Array.from([9, 9]);
    const z = zip([{ name: "files/settings", data: same }, { name: "files/preset", data: changed },
      { name: "files/song-a", data: same }, { name: "files/factory-reset", data: new TextEncoder().encode("nullwave factory reset") },
      { name: "files/gone", data: same }, { name: MANIFEST, data: new TextEncoder().encode("{}") }]);
    const files = [fi(0, "settings", 3, 3), fi(1, "preset", 11, 2), fi(2, "song-a", 1, 3), fi(12, "factory-reset", 10, 0)];
    const sums = async (i: number) => (i === 0 ? { size: 3, crc: crc32(same) } : { size: 2, crc: 0 });
    const plan = await planRestore(z, files, true, sums);
    expect(plan.send.map((s) => s.name)).toEqual(["preset"]);
    expect(Object.fromEntries(plan.skip.map((s) => [s.name, s.why]))).toEqual({
      settings: "the same", "song-a": "read only", "factory-reset": "never written by the editor", gone: "this firmware has no such file" });
    const all = await planRestore(z, files, false, sums);
    expect(all.send.map((s) => s.name)).toEqual(["settings", "preset"]);
  });
});

describe("waveform", () => {
  const W = (n: string) => WAVEFORMS.indexOf(n);
  it("draws the plain waves", () => {
    const s = wave(W("SAW"), 64, 4);
    expect(s.points).toEqual([1, 0.5, 0, -0.5, -1]);
    expect(wave(W("SQR"), 64, 4).points).toEqual([1, 1, -1, -1, -1]);
    expect(wave(W("TRI"), 64, 4).points).toEqual([0, 1, 0, -1, 0]);
  });
  it("moves PWM and PULSE with SHAPE NOW", () => {
    const narrow = wave(W("PWM"), 0, 100).points!.filter((y) => y > 0).length;
    const wide = wave(W("PULSE"), 127, 100).points!.filter((y) => y > 0).length;
    expect(narrow).toBe(5);
    expect(wide).toBeGreaterThanOrEqual(95);
    expect(wide).toBeLessThanOrEqual(96);
  });
  it("morphs saw to square to triangle", () => {
    expect(wave(W("MORPH"), 0, 4).points).toEqual(wave(W("SAW"), 0, 4).points);
    expect(wave(W("MORPH"), 127, 4).points).toEqual(wave(W("TRI"), 0, 4).points);
  });
  it("stacks SUPER, has no cycle from FM on", () => {
    expect(wave(W("SUPERSAW"), 0).stack).toBe(6);
    expect(wave(W("FM"), 0).points).toBeNull();
    expect(wave(W("KIT"), 0).name).toBe("KIT");
  });
});
