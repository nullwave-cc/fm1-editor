// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A pretend FM-1 for the unit tests: a Wire whose answers a test gives, frame by frame.
import { decodeFrame, encodeFrame, type Frame, type Wire } from "../../src/protocol";

export class FakeWire implements Wire {
  sent: Frame[] = [];
  private fns = new Set<(m: Uint8Array) => void>();
  /** answer(frame) -> the answers' bodies [cmd, body], or null for none */
  constructor(public answer: (f: Frame) => Array<[number, ArrayLike<number>]> | null = () => null) {}
  send(msg: Uint8Array): void {
    const f = decodeFrame(msg);
    if (!f) throw new Error("not a frame");
    this.sent.push(f);
    const a = this.answer(f);
    if (a) queueMicrotask(() => { for (const [cmd, body] of a) this.push(cmd, body); });
  }
  listen(fn: (m: Uint8Array) => void): () => void { this.fns.add(fn); return () => this.fns.delete(fn); }
  /** the FM-1 sends a frame */
  push(cmd: number, body: ArrayLike<number>): void { const m = encodeFrame(cmd, body); for (const fn of this.fns) fn(m); }
  raw(m: ArrayLike<number>): void { for (const fn of this.fns) fn(Uint8Array.from(m)); }
}
