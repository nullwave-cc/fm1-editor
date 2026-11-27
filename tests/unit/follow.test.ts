// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// 0x74 FOCUS, 0x75 NAV, 0x76 HELLO-FOCUS (docs/EDITOR-PROTOCOL.md), against the host simulator's bytes.
import { describe, expect, it } from "vitest";
import { decodeFocusAnswer, decodeFrame, decodeHelloFocus, decodeNav, encodeFocus, focusTitle, Follow, fromHex, Link, NAV } from "../../src/protocol";
import { FakeWire } from "./fake";
import V from "./fixtures/host-vectors.json";

describe("0x74 FOCUS", () => {
  it("encodes as the firmware's test sends it", () => {
    const req = Array.from(decodeFrame(fromHex(V.focus_ok.req))!.body);
    expect(encodeFocus({ channel: 1, title: "Lead", ids: [16, 17] })).toEqual(req);
  });
  it("clears with no ids", () => {
    expect(encodeFocus({ channel: 0, title: "", ids: [] })).toEqual([1, 0, 0, 0]);
  });
  it("refuses what the FM-1 would refuse", () => {
    expect(() => encodeFocus({ channel: 6, title: "", ids: [] })).toThrow(RangeError);
    expect(() => encodeFocus({ channel: 0, title: "x".repeat(17), ids: [] })).toThrow(RangeError);
    expect(() => encodeFocus({ channel: 0, title: "", ids: [1, 2, 3, 4, 5, 6, 7, 8, 9] })).toThrow(RangeError);
    expect(() => encodeFocus({ channel: 0, title: "ü", ids: [] })).toThrow(RangeError);
  });
  it("decodes the answer: 0 taken, 1 refused", () => {
    expect(decodeFocusAnswer(decodeFrame(fromHex(V.focus_ok.ans))!.body)).toBe(true);
    expect(decodeFocusAnswer(decodeFrame(fromHex(V.focus_bad.ans))!.body)).toBe(false);
  });
  it("makes titles the FM-1 takes", () => {
    expect(focusTitle("OSC · 1/2 extra long title")).toBe("OSC   1/2 extra ");
  });
});

describe("0x75 NAV and 0x76 HELLO-FOCUS", () => {
  it("decodes NAV as the simulator sends it", () => {
    expect(decodeNav(decodeFrame(fromHex(V.nav_preset_plus.ans))!)).toEqual({ event: NAV.PRESET, name: "PRESET", arg: 1 });
    expect(decodeNav(decodeFrame(fromHex(V.nav_ch_minus.ans))!)).toEqual({ event: NAV.CH, name: "CH", arg: -1 });
    expect(decodeNav({ cmd: 0x75, body: Uint8Array.from([5, 12]) })).toEqual({ event: NAV.SCENE, name: "SCENE", arg: 12 });
    expect(decodeNav({ cmd: 0x74, body: Uint8Array.from([5, 12]) })).toBeNull();
  });
  it("decodes HELLO-FOCUS", () => {
    expect(decodeHelloFocus({ cmd: 0x76, body: Uint8Array.from([1, 3, 1]) })).toEqual({ version: 1, channel: 3, reason: 1 });
    expect(decodeHelloFocus({ cmd: 0x76, body: Uint8Array.from([1, 3]) })).toBeNull();
  });
  it("routes them to Follow and sends FOCUS", async () => {
    const w = new FakeWire((f) => (f.cmd === 0x74 ? [[0x74, [0]]] : null));
    const fo = new Follow(new Link(w));
    const navs: string[] = [], hellos: number[] = [];
    fo.onnav = (n) => navs.push(`${n.name}${n.arg}`);
    fo.onhello = (h) => hellos.push(h.channel);
    w.push(0x75, [2, 0xff]);
    w.push(0x76, [1, 4, 0]);
    expect(navs).toEqual(["PAGE-1"]);
    expect(hellos).toEqual([4]);
    expect(await fo.focus({ channel: 4, title: "OSC", ids: [3, 4] })).toBe(true);
    expect(Array.from(w.sent[0].body)).toEqual([1, 4, 3, 79, 83, 67, 2, 3, 0, 4, 0]);
  });
});
