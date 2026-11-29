// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Mute and solo from the editor: 0x70 STATE op 7 MUTE and op 8 SOLO, each a mask of the six channels, answered with
// the state as the other transport ops are; offered only by firmware with editor_cmds 70:3.
import { describe, expect, it } from "vitest";
import { editorSupport, encodeMute, encodeSolo, fromHex, Link, STATE_MUTE_SOLO, toggleBit, ViewError, Views } from "../../src/protocol";
import { FakeWire } from "./fake";
import V from "./fixtures/views3-vectors.json";

/** a STATE answer (the simulator's, after PLAY) as the answer to op `op` with status `st` */
const answer = (op: number, st = 0): number[] => { const b = Array.from(fromHex(V.play.body)); b[1] = st; b[2] = op; return b; };

describe("MUTE and SOLO", () => {
  it("are ops 7 and 8, a bit a channel", () => {
    expect(encodeMute(0b000101, 2)).toEqual([2, 7, 5]);
    expect(encodeSolo(0b100000, 2)).toEqual([2, 8, 32]);
    expect(encodeMute(0xff, 2)).toEqual([2, 7, 0x3f]);       // (six channels)
  });
  it("turn one channel over, the others kept", () => {
    expect(toggleBit(0b000101, 1)).toBe(0b000111);
    expect(toggleBit(0b000101, 2)).toBe(0b000001);
    expect(toggleBit(0, 5)).toBe(32);
  });
  it("are sent as STATE version 3, and give the state back (version 2's layout)", async () => {
    const w = new FakeWire((f) => [[0x70, answer(f.body[1])]]);
    const v = new Views(new Link(w));
    v.ver[0x70] = 3;
    const st = await v.mute(0b10);
    expect(st.channels).toHaveLength(6);
    expect(Array.from(w.sent[0].body)).toEqual([3, 7, 2]);
    await v.solo(0b1);
    expect(Array.from(w.sent[1].body)).toEqual([3, 8, 1]);
  });
  it("throw a refusal", async () => {
    const w = new FakeWire((f) => [[0x70, answer(f.body[1], 2)]]);
    const e = await new Views(new Link(w)).mute(1).catch((x) => x);
    expect(e).toBeInstanceOf(ViewError);
  });
  it("are offered from editor_cmds 70:3, spoken as STATE version 3 (2 for older firmware)", () => {
    const cap = (cmds: string) => ({ extras: { editor: "nullwave/3", editor_cmds: cmds } }) as never;
    expect(editorSupport(cap("70:2,71:2")).cmds[0x70]).toBe(2);
    expect(editorSupport(cap("70:2,71:2")).cmds[0x70] >= STATE_MUTE_SOLO).toBe(false);
    expect(editorSupport(cap("70:3,71:2")).cmds[0x70]).toBe(3);
    expect(editorSupport(cap("70:4,71:2")).cmds[0x70]).toBe(3);           // (no more than the editor knows)
  });
});
