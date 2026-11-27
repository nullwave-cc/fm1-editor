// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Charles Vestal (fm1-base web/fm1ports.js, which this follows)
// Copyright (C) 2026 Chris Farrell (the FM-1's usual port names: from fm-static, github.com/seajaysec/fm-static, by
//   his permission under MPL-2.0: seajaysec/fm-static#1)
// Copyright (C) 2026 nullwave contributors
// Finding FM-1s among MIDI ports, as fm1-base's pages do (web/fm1ports.js): ports with an FM-1's usual names, and
// the emulator's. Never other gear: nothing is sent to a port without an FM-1's name unless the person asks for a
// search of every port (the screen reader's HELLO, which other gear ignores). Never a Bluetooth port: the companion
// answers over USB only.

export interface MidiInputLike {
  id: string;
  name?: string | null;
  state?: string;
  open?: () => Promise<unknown>;
  addEventListener(t: "midimessage", f: (e: { data: Uint8Array | null }) => void): void;
  removeEventListener(t: "midimessage", f: (e: { data: Uint8Array | null }) => void): void;
}
export interface MidiOutputLike {
  id: string;
  name?: string | null;
  state?: string;
  open?: () => Promise<unknown>;
  send(data: number[] | Uint8Array): void;
}
export interface AccessLike {
  inputs: Map<string, MidiInputLike> | { values(): IterableIterator<MidiInputLike> };
  outputs: Map<string, MidiOutputLike> | { values(): IterableIterator<MidiOutputLike> };
}

export interface PortPair { name: string; kind: "usb" | "emulator"; input: MidiInputLike; output: MidiOutputLike }

/** port names asked without being picked (any case, part of the name): nullwave's own, and the FM-1's generic USB
 *  names (its stock firmware, its update mode, the chip's composite device). Anything else only with Settings' "ask
 *  every MIDI port", where the companion's HELLO tells an FM-1 apart */
export const PORT_NAMES = ["nullwave", "fm-1", "fm1", "ota", "composite", "sinco", "usb-midi"];
export const usualName = (name: string | null | undefined, names = PORT_NAMES): boolean => {
  const n = (name || "").toLowerCase();
  return names.some((p) => n.includes(p));
};
export const isBluetooth = (name: string | null | undefined): boolean => /bluetooth/i.test(name || "");
export const isEmulator = (p: { id: string }): boolean => String(p.id || "").startsWith("fm1-emu-");

function live<T extends { name?: string | null; state?: string }>(m: { values(): IterableIterator<T> }): T[] {
  return [...m.values()].filter((p) => p.state !== "disconnected" && !isBluetooth(p.name));
}

/** an input's output: the one with its name; else the only one with its name but for a number at the end (Windows
 *  numbers each port); else the only output there is */
export function outputFor(outs: MidiOutputLike[], input: MidiInputLike): MidiOutputLike | null {
  const bare = (s: string | null | undefined) => (s || "").replace(/\s+\d+$/, "");
  const same = outs.filter((o) => bare(o.name) === bare(input.name));
  return outs.find((o) => o.name === input.name) || (same.length === 1 ? same[0] : null) || (outs.length === 1 ? outs[0] : null);
}

/** every plugged-in input that has an output, the emulator's included */
export function pairs(access: AccessLike): PortPair[] {
  const outs = live(access.outputs);
  return live(access.inputs).flatMap((input) => {
    const output = isEmulator(input) ? outs.find((o) => o.id === input.id.replace("-input-", "-output-")) ?? null : outputFor(outs, input);
    return output ? [{ name: input.name || "", kind: isEmulator(input) ? "emulator" as const : "usb" as const, input, output }] : [];
  });
}

/** the pairs the editor may ask without being told to: an FM-1's usual names, and the emulator's */
export const fm1Pairs = (access: AccessLike): PortPair[] => pairs(access).filter((p) => p.kind === "emulator" || usualName(p.name));

// ------------------------------------------------- the screen reader's HELLO (fm1-reader PROTOCOL.md), asked only
// when the person asks for a search of every port
export const SR = [0x7d, 0x53, 0x52];
export const SR_HELLO = 1, SR_VER = 1;
export const srFrame = (cmd: number, ...args: number[]): number[] => [0xf0, ...SR, cmd, ...args, 0xf7];
export function srHello(d: Uint8Array | null): string | null {
  if (!d || d[0] !== 0xf0 || d[1] !== SR[0] || d[2] !== SR[1] || d[3] !== SR[2] || d[4] !== SR_HELLO || d[d.length - 1] !== 0xf7) return null;
  const name = String.fromCharCode(...Array.from(d.slice(6, d.length - 1)).filter((b) => b < 128)).split("\0")[0];
  return name || null;               // (a loopback sends the HELLO back with no name)
}

/** the other pairs that answer a HELLO (asked up to `tries` times, `ms` apart) */
export async function askAll(access: AccessLike, { ms = 500, tries = 3, skip = (_p: PortPair): boolean => false } = {}): Promise<PortPair[]> {
  const ps = pairs(access).filter((p) => p.kind === "usb" && !skip(p));
  const got = new Set<PortPair>();
  const ears = ps.map((p) => [p, (e: { data: Uint8Array | null }) => { if (srHello(e.data)) got.add(p); }] as const);
  for (const [p, f] of ears) {
    try { await p.input.open?.(); } catch { /* taken: it answers nothing */ }
    p.input.addEventListener("midimessage", f);
  }
  try {
    for (let t = 0; t < tries && got.size < ps.length; t++) {
      const sent = new Set<MidiOutputLike>();
      for (const p of ps) {
        if (got.has(p) || sent.has(p.output)) continue;
        sent.add(p.output);
        try { p.output.send(srFrame(SR_HELLO, SR_VER)); } catch { /* unplugged */ }
      }
      await new Promise((r) => setTimeout(r, ms));
    }
  } finally {
    for (const [p, f] of ears) p.input.removeEventListener("midimessage", f);
  }
  return [...got];
}
