// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The send filter: the update's frames, and anything not on the list, never reach a port.
import { describe, expect, it } from "vitest";
import { assertSendable, assertSendableMessage, CMD, decodeFrame, encodeFrame, Link, NotSendable, type Wire } from "../../src/protocol";

describe("send filter", () => {
  it("lets the editor's commands through", () => {
    for (const c of [CMD.CAPABILITY, CMD.FILES, CMD.PARAMS, CMD.STATE, CMD.STEPS, CMD.SONG, CMD.PRESETS, CMD.FOCUS]) expect(() => assertSendable(c)).not.toThrow();
  });
  it("never sends the update's frames (0x11, 0x30), backup's, restore's, the mirror's", () => {
    for (const c of [0x11, 0x30, 0x41, 0x42, 0x43, 0x44, 0x50, 0x54]) expect(() => assertSendable(c)).toThrow(NotSendable);
  });
  it("refuses commands not on the list, the FM-1's own pushes and nullwave's kept ones", () => {
    for (const c of [0x00, 0x63, 0x6f, 0x75, 0x76, 0x77, 0x78, 0x7f, 0xff]) expect(() => assertSendable(c)).toThrow(NotSendable);
  });
  it("checks whole messages: only our own frames", () => {
    expect(() => assertSendableMessage(encodeFrame(0x62, [5, 1]), decodeFrame)).not.toThrow();
    expect(() => assertSendableMessage(encodeFrame(0x11, []), decodeFrame)).toThrow(NotSendable);
    expect(() => assertSendableMessage([0x90, 60, 100], decodeFrame)).toThrow();
  });
  it("a Link refuses before anything is sent", async () => {
    const sent: Uint8Array[] = [];
    const wire: Wire = { send: (m) => sent.push(m), listen: () => () => undefined };
    const link = new Link(wire);
    expect(() => link.request(0x30, [1, 2, 3])).toThrow(NotSendable);
    expect(() => link.request(0x11)).toThrow(NotSendable);
    expect(sent).toHaveLength(0);
    link.close();
  });
});
