// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// One FM-1 over a pair of MIDI ports: the serial request queue and the push router.
//
// The FM-1 keeps one frame at a time, so one request is in flight: the next is sent after the answer, or after its
// timeout (sent again, `tries` times in all). Every request is answered with the same cmd. Three kinds of frame come
// unasked and are routed to onPush instead of to the request waiting:
//   0x62 op 6  changed      a watched parameter changed on the FM-1
//   0x70..0x73 op >= 0x80   the views' pushes (0x70 0x80 the state, 0x71 0x82 the playhead)
//   0x75       NAV          a button on the FM-1's EDITOR page
//   0x76       HELLO-FOCUS  the FM-1 asks for the editor's focus
// No DOM here: a Wire is anything that sends and hears whole MIDI messages (Web MIDI, the emulator, a test double).
import { decodeFrame, encodeFrame, type Frame } from "./frame";
import { assertSendable, CMD } from "./commands";

export interface Wire {
  send(msg: Uint8Array): void;
  /** fn for each whole message heard; returns a function that stops listening */
  listen(fn: (msg: Uint8Array) => void): () => void;
}

export interface RequestOptions {
  /** an answer of the same cmd that is not this request's (a late one) is passed over */
  match?: (body: Uint8Array) => boolean;
  timeout?: number;
  tries?: number;
}

export class LinkError extends Error {
  constructor(readonly code: "silent" | "closed", message: string) { super(message); }
}

export const DEFAULT_TIMEOUT = 300;      // ms: a request; the FM-1 answers within a few ms over USB
export const WRITE_TIMEOUT = 2500;       // ms: a request that writes the flash (a file's commit, a delete)

export function isPush(f: Frame): boolean {
  return (f.cmd === CMD.PARAMS && f.body[0] === 6) || f.cmd === CMD.NAV || f.cmd === CMD.HELLO_FOCUS
    || (f.cmd >= CMD.STATE && f.cmd <= CMD.PRESETS && f.body.length > 2 && f.body[2] >= 0x80);   // (views: op 0x80 on)
}

interface Waiting { cmd: number; match?: (b: Uint8Array) => boolean; resolve: (b: Uint8Array | null) => void }

export class Link {
  private waiting: Waiting | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private stop: () => void;
  private pushes = new Set<(f: Frame) => void>();
  private sentHooks = new Set<(f: Frame) => void>();
  private closed = false;
  timeout: number;
  tries: number;

  constructor(private wire: Wire, { timeout = DEFAULT_TIMEOUT, tries = 3 } = {}) {
    this.timeout = timeout;
    this.tries = tries;
    this.stop = wire.listen((m) => this.heard(m));
  }

  close(): void {
    this.closed = true;
    this.stop();
    const w = this.waiting;
    this.waiting = null;
    if (w) w.resolve(null);
  }

  /** fn(frame) for each frame the FM-1 sends unasked (0x62 op 6, 0x75, 0x76); returns a function that stops it */
  onPush(fn: (f: Frame) => void): () => void {
    this.pushes.add(fn);
    return () => this.pushes.delete(fn);
  }
  /** fn(frame) for each frame sent (a log, a test) */
  onSent(fn: (f: Frame) => void): () => void {
    this.sentHooks.add(fn);
    return () => this.sentHooks.delete(fn);
  }

  heard(msg: Uint8Array): void {
    const f = decodeFrame(msg);
    if (!f) return;
    if (isPush(f)) {
      for (const fn of this.pushes) fn(f);
      return;
    }
    const w = this.waiting;
    if (w && f.cmd === w.cmd && (!w.match || w.match(f.body))) {
      this.waiting = null;
      w.resolve(f.body);
    }
  }

  /** one request -> its answer's body, queued behind the others */
  request(cmd: number, body: ArrayLike<number> = [], opts: RequestOptions = {}): Promise<Uint8Array> {
    assertSendable(cmd);
    const frame = encodeFrame(cmd, body);
    const tries = opts.tries ?? this.tries, timeout = opts.timeout ?? this.timeout;
    const run = async (): Promise<Uint8Array> => {
      for (let t = 0; t < tries; t++) {
        if (this.closed) throw new LinkError("closed", "the FM-1 is not connected");
        const got = await new Promise<Uint8Array | null>((resolve) => {
          const w: Waiting = { cmd, match: opts.match, resolve };
          this.waiting = w;
          const timer = setTimeout(() => { if (this.waiting === w) { this.waiting = null; resolve(null); } }, timeout);
          const done = w.resolve;
          w.resolve = (b) => { clearTimeout(timer); done(b); };
          try {
            this.wire.send(frame);
            for (const fn of this.sentHooks) fn({ cmd, body: Uint8Array.from(body) });
          } catch (_) {
            if (this.waiting === w) this.waiting = null;
            w.resolve(null);
          }
        });
        if (got) return got;
      }
      if (this.closed) throw new LinkError("closed", "the FM-1 is not connected");
      throw new LinkError("silent", `no answer to 0x${cmd.toString(16)}`);
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => undefined);
    return p;
  }
}
