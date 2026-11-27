// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The editor's follow (docs/EDITOR-PROTOCOL.md, editor=nullwave/2): the editor tells the FM-1 which parameters its
// page shows (0x74 FOCUS), the FM-1's knobs set them, and its buttons on the EDITOR page come back (0x75 NAV).
// 0x76 HELLO-FOCUS asks the editor to send its focus again.
import { ascii, Reader, u16 } from "./bytes";
import { CMD } from "./commands";
import type { Frame } from "./frame";
import type { Link } from "./link";

export const FOCUS_VERSION = 1;
export const FOCUS_MAX_IDS = 8;
export const FOCUS_MAX_TITLE = 16;
export const CHANNELS = 6;

export interface Focus { channel: number; title: string; ids: number[] }

/** throws RangeError for what the FM-1 would refuse (a channel past 5, a title past 16, more than 8 ids) */
export function encodeFocus({ channel, title, ids }: Focus): number[] {
  const t = ascii(title);
  if (!Number.isInteger(channel) || channel < 0 || channel >= CHANNELS) throw new RangeError("FOCUS: channel 0..5");
  if (t.length > FOCUS_MAX_TITLE || t.some((c) => c > 0x7e || c < 0x20)) throw new RangeError("FOCUS: a title of 16 ASCII characters at most");
  if (ids.length > FOCUS_MAX_IDS) throw new RangeError("FOCUS: 8 parameters at most");
  return [FOCUS_VERSION, channel, t.length, ...t, ids.length, ...ids.flatMap(u16)];
}
/** the FM-1's answer: true taken, false refused */
export const decodeFocusAnswer = (body: Uint8Array): boolean => body.length >= 1 && body[0] === 0;

/** a title the FM-1 takes: ASCII, 16 at most (it shows it in capitals) */
export const focusTitle = (s: string): string =>
  s.replace(/[^\x20-\x7e]/g, " ").slice(0, FOCUS_MAX_TITLE);

export const NAV = { CH: 1, PAGE: 2, PRESET: 3, SAVE: 4, SCENE: 5, EXIT: 6 } as const;
export const NAV_NAMES: Record<number, string> = { 1: "CH", 2: "PAGE", 3: "PRESET", 4: "SAVE", 5: "SCENE", 6: "EXIT" };
export interface Nav { event: number; name: string; arg: number }
export function decodeNav(f: Frame): Nav | null {
  if (f.cmd !== CMD.NAV || f.body.length < 2) return null;
  const r = new Reader(f.body, "NAV");
  const event = r.u8(), arg = r.i8();
  return { event, name: NAV_NAMES[event] ?? `event ${event}`, arg };
}

export const HELLO_REASON: Record<number, string> = { 0: "a computer connected", 1: "EDITOR opened on the FM-1" };
export interface HelloFocus { version: number; channel: number; reason: number }
export function decodeHelloFocus(f: Frame): HelloFocus | null {
  if (f.cmd !== CMD.HELLO_FOCUS || f.body.length < 3) return null;
  const r = new Reader(f.body, "HELLO-FOCUS");
  return { version: r.u8(), channel: r.u8(), reason: r.u8() };
}

export class Follow {
  onnav: ((n: Nav) => void) | null = null;
  onhello: ((h: HelloFocus) => void) | null = null;
  private stop: () => void;
  constructor(private link: Link) {
    this.stop = link.onPush((f) => {
      const n = decodeNav(f);
      if (n) { this.onnav?.(n); return; }
      const h = decodeHelloFocus(f);
      if (h) this.onhello?.(h);
    });
  }
  /** -> true when the FM-1 took it. ids [] clears the focus (the EDITOR page closes) */
  async focus(f: Focus): Promise<boolean> {
    return decodeFocusAnswer(await this.link.request(CMD.FOCUS, encodeFocus(f)));
  }
  close(): void { this.stop(); }
}
