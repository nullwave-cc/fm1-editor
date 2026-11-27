// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Which ports the editor asks (FM-1 names and the emulator's, never other gear, never Bluetooth), and the Wire's
// send filter at the port.
import { describe, expect, it } from "vitest";
import { encodeFrame, NotSendable } from "../../src/protocol";
import { wireOf } from "../../src/transport/connect";
import { fm1Pairs, outputFor, pairs, srHello, usualName, type MidiInputLike, type MidiOutputLike } from "../../src/transport/ports";

const inp = (id: string, name: string): MidiInputLike => ({ id, name, state: "connected", addEventListener() {}, removeEventListener() {} });
const out = (id: string, name: string, sent: Array<number[] | Uint8Array> = []): MidiOutputLike => ({ id, name, state: "connected", send: (d) => sent.push(d) });

describe("ports", () => {
  const access = {
    inputs: new Map([["a", inp("a", "FM-1")], ["b", inp("b", "Launchpad X")], ["c", inp("c", "FM-1 Bluetooth")],
      ["d", inp("fm1-emu-input-x1", "nullwave (emulator)")], ["e", inp("e", "IAC Driver Bus 1")]]),
    outputs: new Map([["a", out("a", "FM-1")], ["b", out("b", "Launchpad X")], ["c", out("c", "FM-1 Bluetooth")],
      ["d", out("fm1-emu-output-x1", "nullwave (emulator)")], ["e", out("e", "IAC Driver Bus 1")]]),
  };
  it("knows an FM-1's usual names", () => {
    for (const n of ["FM-1", "fm1 community", "nullwave", "USB-MIDI", "USB Composite Device"]) expect(usualName(n)).toBe(true);
    for (const n of ["Launchpad X", "IAC Driver Bus 1", "", null]) expect(usualName(n)).toBe(false);
  });
  it("pairs inputs with outputs, never Bluetooth, the emulator's by its id", () => {
    const ps = pairs(access);
    expect(ps.map((p) => p.name)).toEqual(["FM-1", "Launchpad X", "nullwave (emulator)", "IAC Driver Bus 1"]);
    expect(ps.find((p) => p.kind === "emulator")!.output.id).toBe("fm1-emu-output-x1");
  });
  it("asks only FM-1s and the emulator unasked", () => {
    expect(fm1Pairs(access).map((p) => p.name)).toEqual(["FM-1", "nullwave (emulator)"]);
  });
  it("finds an input's output on Windows (numbered)", () => {
    expect(outputFor([out("1", "FM-1 1"), out("2", "Other")], inp("x", "FM-1"))!.id).toBe("1");
  });
  it("reads a HELLO answer, not a loopback", () => {
    expect(srHello(Uint8Array.from([0xf0, 0x7d, 0x53, 0x52, 1, 1, 0x6e, 0x77, 0, 0xf7]))).toBe("nw");
    expect(srHello(Uint8Array.from([0xf0, 0x7d, 0x53, 0x52, 1, 1, 0xf7]))).toBeNull();
  });
});

describe("the Wire at the port", () => {
  it("sends the editor's frames and nothing else", () => {
    const sent: Array<number[] | Uint8Array> = [];
    const w = wireOf({ name: "FM-1", kind: "usb", input: inp("a", "FM-1"), output: out("a", "FM-1", sent) });
    w.send(encodeFrame(0x60));
    expect(sent).toHaveLength(1);
    expect(() => w.send(encodeFrame(0x11, [1]))).toThrow(NotSendable);
    expect(() => w.send(encodeFrame(0x30, [1]))).toThrow(NotSendable);
    expect(() => w.send(Uint8Array.from([0x90, 60, 100]))).toThrow();
    expect(() => w.send(Uint8Array.from([0xf0, 0x00, 0x20, 0x29, 0xf7]))).toThrow();
    expect(sent).toHaveLength(1);
  });
});
