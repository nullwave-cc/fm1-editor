// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The request queue (one in flight, timeouts, retries, late answers) and the push router.
import { describe, expect, it, vi } from "vitest";
import { Link, LinkError, isPush, type Frame } from "../../src/protocol";
import { FakeWire } from "./fake";

describe("Link", () => {
  it("keeps one request in flight, in order", async () => {
    const order: number[] = [];
    let inFlight = 0, most = 0;
    const w = new FakeWire((f) => {
      inFlight++; most = Math.max(most, inFlight); order.push(f.body[1]);
      setTimeout(() => { inFlight--; w.push(f.cmd, [f.body[0], 0, f.body[1]]); }, 2);
      return null;
    });
    const link = new Link(w);
    const got = await Promise.all([1, 2, 3, 4].map((k) => link.request(0x62, [3, k])));
    expect(most).toBe(1);
    expect(order).toEqual([1, 2, 3, 4]);
    expect(got.map((b) => b[2])).toEqual([1, 2, 3, 4]);
    link.close();
  });

  it("sends again after a timeout, then gives up as silent", async () => {
    const w = new FakeWire(() => null);
    const link = new Link(w, { timeout: 10, tries: 3 });
    await expect(link.request(0x60)).rejects.toBeInstanceOf(LinkError);
    expect(w.sent).toHaveLength(3);
    // the queue goes on after a failure
    w.answer = (f) => [[f.cmd, [3]]];
    await expect(link.request(0x60)).resolves.toEqual(Uint8Array.from([3]));
    link.close();
  });

  it("passes over a late answer that is not this request's", async () => {
    const w = new FakeWire((f) => [[0x61, [f.body[0] === 0 ? 2 : 0, 0, 0, 0]], [0x61, [f.body[0], 0, 0, 0, 9]]]);
    const link = new Link(w);
    const b = await link.request(0x61, [0, 0, 0], { match: (a) => a[0] === 0 });
    expect(Array.from(b)).toEqual([0, 0, 0, 0, 9]);
    link.close();
  });

  it("routes 0x62 op 6, NAV and HELLO-FOCUS as pushes, never as answers", async () => {
    const pushes: Frame[] = [];
    const w = new FakeWire((f) => [[0x62, [6, 0, 1, 16, 0, 64, 0, 0, 0]], [0x75, [1, 1]], [0x76, [1, 2, 0]], [0x62, [f.body[0], 0, 1]]]);
    const link = new Link(w);
    link.onPush((f) => pushes.push(f));
    const b = await link.request(0x62, [5, 1]);
    expect(Array.from(b)).toEqual([5, 0, 1]);
    expect(pushes.map((f) => f.cmd)).toEqual([0x62, 0x75, 0x76]);
    expect(isPush({ cmd: 0x62, body: Uint8Array.from([4]) })).toBe(false);
    link.close();
  });

  it("fails what waits when closed", async () => {
    vi.useFakeTimers();
    const w = new FakeWire(() => null);
    const link = new Link(w, { timeout: 1000 });
    const p = link.request(0x60);
    link.close();
    await vi.runAllTimersAsync();
    await expect(p).rejects.toMatchObject({ code: "closed" });
    vi.useRealTimers();
  });

  it("ignores other gear's SysEx and notes", async () => {
    const w = new FakeWire((f) => { w.raw([0xf0, 0x7e, 0x7f, 0x06, 0x02, 0xf7]); w.raw([0x90, 60, 1]); return [[f.cmd, [7]]]; });
    const link = new Link(w);
    expect(Array.from(await link.request(0x60))).toEqual([7]);
    link.close();
  });
});
