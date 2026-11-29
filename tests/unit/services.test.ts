// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// 0x60 capability, 0x61 files, 0x62 parameters: encoders and decoders against the host simulator's own bytes
// (fixtures/host-vectors.json), and the clients against a pretend FM-1.
import { describe, expect, it } from "vitest";
import {
  crc32, decodeCapability, decodeChanged, decodeFrame, decodeGroup, decodeInfo, decodeList, decodeSet, decodeSum,
  decodeValues, decodeWatch, editorSupport, encodeBegin, encodeCommit, encodeData, encodeDelete, encodeGet, encodeGroup,
  encodeInfo, encodeLabels, encodeList, encodeRead, encodeSet, encodeSum, encodeWatch, F_PLAYING, F_READ, F_WRITE,
  FileError, Files, fromHex, hex, Link, parseExtras, Params, type Capability,
} from "../../src/protocol";
import { FakeWire } from "./fake";
import V from "./fixtures/host-vectors.json";

const body = (k: keyof typeof V) => fromHex((V[k] as { body: string }).body);
const reqBody = (k: keyof typeof V) => Array.from(decodeFrame(fromHex((V[k] as { req: string }).req))!.body);

describe("0x60 capability", () => {
  it("decodes nullwave's answer", () => {
    const c = decodeCapability(body("capability"));
    expect(c.version).toBe(3);
    expect(c.identity).toBe("FM-1_6000");
    expect(c.name).toBe("nullwave");
    expect(c.appVersion).toBe("DEV");
    expect(c.extras).toEqual({ editor: "nullwave/2" });
    expect(c.services).toContain("files");
    expect(c.services).toContain("parameters");
    expect(c.readMax).toBe(256);
    expect(c.writeMax).toBe(512);
    expect(c.files).toBe(13);
    expect(c.params).toBe(57);
    expect(c.commands).toEqual({ 0x61: 1, 0x62: 1 });
    expect(c.backup).toBeNull();
  });
  it("reads a version 1 answer (no backup, no command versions)", () => {
    const b = [1, 7, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 0, ...Array.from(new TextEncoder().encode(["FM-1_0001", "x", "1.0", ""].join("\u0000")))];
    const c = decodeCapability(Uint8Array.from(b));
    expect(c.version).toBe(1);
    expect(c.name).toBe("x");
    expect(c.extras).toEqual({});
    expect(c.commands).toEqual({});
  });
  it("tells what the editor can do by editor=nullwave/N", () => {
    const cap = (editor?: string) => ({ extras: editor === undefined ? {} : { editor } }) as unknown as Capability;
    expect(editorSupport(cap("nullwave/2")).level).toBe("full");
    expect(editorSupport(cap("nullwave/1")).level).toBe("sound");
    expect(editorSupport(cap("nullwave/3")).level).toBe("full");
    // (a newer protocol: what this editor knows works, never files only)
    expect(editorSupport(cap("nullwave/4")).level).toBe("full");
    expect(editorSupport(cap("nullwave/4")).why).toMatch(/newer than this editor/);
    expect(editorSupport(cap("other/7")).level).toBe("files");
    expect(editorSupport(cap()).level).toBe("files");
  });
  it("parses extras", () => {
    expect(parseExtras("editor=other/7;site=https://a.b/c?d=e;flag")).toEqual({ editor: "other/7", site: "https://a.b/c?d=e", flag: "" });
  });
});

describe("0x61 files", () => {
  it("encodes requests as the firmware's tool does", () => {
    expect(encodeList(0)).toEqual(reqBody("files_list0"));
    expect(encodeSum(1)).toEqual(reqBody("files_sum_preset"));
    expect(encodeRead(1, 0x1234, 256)).toEqual([1, 1, 0, 0x34, 0x12, 0, 0, 0, 1]);
    expect(encodeBegin(2, 300, 0xa097dcaa)).toEqual([3, 2, 0, 0x2c, 0x01, 0, 0, 0xaa, 0xdc, 0x97, 0xa0]);
    expect(encodeData(1, 512, [9, 8])).toEqual([4, 1, 0, 0, 2, 0, 0, 9, 8]);
    expect(encodeCommit(1)).toEqual([5, 1, 0]);
    expect(encodeDelete(3)).toEqual([6, 3, 0]);
  });
  it("decodes the list and the sum", () => {
    const l = decodeList(body("files_list0"));
    expect(l.count).toBe(13);
    expect(l.file).toMatchObject({ index: 0, name: "settings", kind: "settings", flags: F_READ | F_WRITE, size: 0, room: 3840 });
    const s = decodeSum(body("files_sum_preset"));
    expect(s).toEqual({ status: 0, size: 243, crc: 0xcf2db2db });
  });
  it("reads a file in chunks and checks its CRC-32", async () => {
    const file = Uint8Array.from({ length: 600 }, (_, i) => i & 0xff), crc = crc32(file);
    const w = new FakeWire((f) => {
      const op = f.body[0];
      if (op === 2) return [[0x61, [2, 0, 4, 0, 88, 2, 0, 0, crc & 0xff, (crc >>> 8) & 0xff, (crc >>> 16) & 0xff, crc >>> 24]]];
      if (op === 1) {
        const off = f.body[3] | (f.body[4] << 8);
        return [[0x61, [1, 0, 4, 0, f.body[3], f.body[4], 0, 0, ...file.subarray(off, off + 256)]]];
      }
      return null;
    });
    const files = new Files(new Link(w));
    const seen: number[] = [];
    expect(Array.from(await files.read(4, (d) => seen.push(d)))).toEqual(Array.from(file));
    expect(seen).toEqual([256, 512, 600]);
  });
  it("writes: begin, data in 512-byte chunks, commit; resumes where the FM-1 stands", async () => {
    const data = Uint8Array.from({ length: 1100 }, (_, i) => (i * 3) & 0xff);
    let next = 512;                       // a write cut short at 512: begin answers there
    const ops: number[] = [];
    const w = new FakeWire((f) => {
      const op = f.body[0];
      ops.push(op);
      const le = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
      if (op === 3) return [[0x61, [3, 0, 1, 0, ...le(next)]]];
      if (op === 4) { next += f.body.length - 7; return [[0x61, [4, 0, 1, 0, ...le(next)]]]; }
      if (op === 5) return [[0x61, [5, 0, 1, 0, ...le(data.length), ...le(crc32(data))]]];
      return null;
    });
    const files = new Files(new Link(w));
    expect(await files.write(1, data)).toBe(512);
    expect(ops).toEqual([3, 4, 4, 5]);
    expect(Array.from(w.sent[1].body.subarray(3, 7))).toEqual([0, 2, 0, 0]);
    expect(w.sent[2].body.length).toBe(7 + 76);
  });
  it("says busy when the FM-1 plays", async () => {
    const w = new FakeWire(() => [[0x61, [3, 1, 1, 0]]]);
    const err = await new Files(new Link(w)).write(1, Uint8Array.from([1])).catch((e) => e);
    expect(err).toBeInstanceOf(FileError);
    expect(err.busy).toBe(true);
    expect(F_PLAYING).toBe(8);
  });
});

describe("0x62 parameters", () => {
  it("encodes requests as the firmware's tool does", () => {
    expect(encodeGroup(0)).toEqual(reqBody("params_group0"));
    expect(encodeInfo(0)).toEqual(reqBody("params_info0"));
    expect(encodeGet([16, 1000])).toEqual(reqBody("params_get_cut"));
    expect(encodeSet(16, 70)).toEqual(reqBody("params_set_cut"));
    expect(encodeWatch(true)).toEqual(reqBody("params_watch_on"));
    expect(encodeSet(81, -64)).toEqual([4, 81, 0, 0xc0, 0xff, 0xff, 0xff]);
    expect(encodeLabels(3, 10)).toEqual([1, 3, 0, 10, 0]);
    expect(() => encodeGet(Array.from({ length: 33 }, (_, i) => i))).toThrow(RangeError);
  });
  it("decodes group, info, get, set, watch", () => {
    expect(decodeGroup(body("params_group0"))).toEqual({ status: 0, group: 0, count: 6, name: "osc" });
    const i = decodeInfo(body("params_info0"));
    expect(i.count).toBe(57);
    expect(i.param).toMatchObject({ id: 3, type: "enum", groupIndex: 0, min: 0, max: 6, def: 0, name: "WAVE", nlabels: 7, readonly: false });
    expect([...decodeValues(body("params_get_cut")).values]).toEqual([[16, 127], [1000, 0]]);
    expect(decodeSet(body("params_set_cut"))).toEqual({ status: 0, id: 16, value: 70 });
    expect(decodeWatch(body("params_watch_on"))).toEqual({ status: 0, on: true });
  });
  it("decodes a watched change the FM-1 pushed", () => {
    const f = decodeFrame(fromHex(V.changed.ans))!;
    const v = decodeChanged(f)!;
    expect(v.size).toBe(16);
    expect(v.get(16)).toBe(127);
    expect(v.get(1000)).toBe(1);
    expect(decodeChanged({ cmd: 0x62, body: Uint8Array.from([3, 0, 0]) })).toBeNull();
  });
  it("describes every parameter with its group and labels", async () => {
    const P = [{ id: 3, type: 1, g: 0, name: "WAVE", labels: ["SAW", "SQR"] }, { id: 16, type: 0, g: 1, name: "CUT", labels: [] }];
    const w = new FakeWire((f) => {
      const b = f.body, s = (x: string) => [...new TextEncoder().encode(x), 0];
      if (b[0] === 2) return [[0x62, b[1] < 2 ? [2, 0, b[1], 2, ...s(["osc", "filter"][b[1]])] : [2, 2, b[1], 2]]];
      if (b[0] === 0) {
        const p = P[b[1]];
        if (!p) return [[0x62, [0, 2, b[1], 0, 2, 0]]];
        return [[0x62, [0, 0, b[1], 0, 2, 0, p.id, 0, p.type, p.g, 0, 0, 0, 0, 0, 127, 0, 0, 0, 64, 0, 0, 0, p.labels.length, 0, ...s(p.name), ...s("")]]];
      }
      if (b[0] === 1) return [[0x62, [1, 0, b[1], 0, 0, 0, 2, ...s("SAW"), ...s("SQR")]]];
      return null;
    });
    const ps = await new Params(new Link(w)).describe();
    expect(ps.map((p) => [p.id, p.group, p.type, p.name, p.labels])).toEqual([[3, "osc", "enum", "WAVE", ["SAW", "SQR"]], [16, "filter", "number", "CUT", []]]);
    expect(hex(encodeInfo(1))).toBe("00 01 00");
  });
  it("hands pushed changes to onchange", async () => {
    const w = new FakeWire();
    const p = new Params(new Link(w));
    const got: Array<[number, number]> = [];
    p.onchange = (v) => got.push(...v);
    w.push(0x62, [6, 0, 2, 16, 0, 10, 0, 0, 0, 0xea, 0x03, 0x40, 0, 0, 0]);
    expect(got).toEqual([[16, 10], [1002, 64]]);
    p.close();
  });
});
