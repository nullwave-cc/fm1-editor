// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// pack7, the frame and CRC-32 against fixed bytes: the host simulator's own frames (fixtures/host-vectors.json,
// captured from nullwave_host --serve on the editor-follow tree) and hand-made ones.
import { describe, expect, it } from "vitest";
import { crc32, decodeFrame, encodeFrame, fromHex, hex, pack7, sum8, unpack7 } from "../../src/protocol";
import V from "./fixtures/host-vectors.json";

describe("pack7", () => {
  it("packs eight bits into seven, low bits first", () => {
    expect(pack7([0xff])).toEqual([0x7f, 0x01]);
    expect(pack7([0x00, 0x59, 0x60])).toEqual([0x00, 0x32, 0x01, 0x03]);
    expect(pack7([])).toEqual([]);
  });
  it("unpacks what it packed", () => {
    const data = Uint8Array.from({ length: 300 }, (_, i) => (i * 37 + 11) & 0xff);
    expect(Array.from(unpack7(pack7(data)))).toEqual(Array.from(data));
  });
  it("every packed byte is MIDI data (below 0x80)", () => {
    expect(pack7([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]).every((b) => b < 0x80)).toBe(true);
  });
});

describe("sum8", () => {
  it("is the inverted sum", () => {
    expect(sum8([])).toBe(0xff);
    expect(sum8([1, 2, 3])).toBe(0xf9);
    expect(sum8([0xff, 0x01])).toBe(0xff);
  });
});

describe("frame", () => {
  it("encodes the capability query as the firmware's tools do", () => {
    expect(hex(encodeFrame(0x60))).toBe(V.capability.req);
  });
  it("encodes every request of the fixtures byte for byte", () => {
    for (const k of ["files_list0", "files_sum_preset", "params_group0", "params_info0", "params_get_cut",
      "params_set_cut", "params_watch_on", "focus_ok", "focus_bad"] as const) {
      const req = fromHex(V[k].req), f = decodeFrame(req)!;
      expect(f, k).not.toBeNull();
      expect(hex(encodeFrame(f.cmd, f.body)), k).toBe(V[k].req);
    }
  });
  it("decodes the simulator's answers", () => {
    const a = decodeFrame(fromHex(V.capability.ans))!;
    expect(a.cmd).toBe(0x60);
    expect(hex(a.body)).toBe(V.capability.body);
    const f = decodeFrame(fromHex(V.focus_ok.ans))!;
    expect(f.cmd).toBe(0x74);
    expect(Array.from(f.body)).toEqual([0]);
  });
  it("refuses a bad checksum, other SysEx and a cut frame", () => {
    const good = Array.from(fromHex(V.params_watch_on.ans));
    const bad = good.slice();
    bad[bad.length - 2] ^= 0x01;
    expect(decodeFrame(bad)).toBeNull();
    expect(decodeFrame([0xf0, 0x7d, 0x53, 0x52, 0x01, 0x01, 0xf7])).toBeNull();   // the screen reader's HELLO
    expect(decodeFrame(good.slice(0, 6).concat([0xf7]))).toBeNull();
    expect(decodeFrame([0x90, 60, 100])).toBeNull();
  });
  it("round-trips a long body", () => {
    const body = Uint8Array.from({ length: 520 }, (_, i) => (i * 7) & 0xff);
    const f = decodeFrame(encodeFrame(0x61, body))!;
    expect(f.cmd).toBe(0x61);
    expect(Array.from(f.body)).toEqual(Array.from(body));
  });
});

describe("crc32", () => {
  it("is zlib's", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32([])).toBe(0);
    expect(crc32(fromHex("4e 57 50 52 01 0d 01 00 04 54 45 53 54 00 00 00 00 00 00 00 00 00 00 00 00 06 04 00 64 00 4d 00 1e 00 54 00 03 00 55 00 03 00 56 00 28 00 0f 27 05 00 00"))).toBe(0xa097dcaa);
  });
});
