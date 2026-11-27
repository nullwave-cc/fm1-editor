// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Web MIDI and the emulator, side by side: find the FM-1s, ask each the capability query, and make a Wire of one.
// Every message a Wire sends passes the send filter (protocol/commands.ts): only the editor's own frames.
import { assertSendableMessage, decodeFrame, Fm1, type Capability, type Wire } from "../protocol";
import { emuAccess } from "./emulator";
import { askAll, fm1Pairs, type AccessLike, type MidiInputLike, type MidiOutputLike, type PortPair } from "./ports";

export interface Found { pair: PortPair; cap: Capability }

export function wireOf(pair: PortPair): Wire {
  return {
    send(msg) {
      assertSendableMessage(msg, decodeFrame);
      pair.output.send(msg);
    },
    listen(fn) {
      const f = (e: { data: Uint8Array | null }) => { if (e.data) fn(e.data instanceof Uint8Array ? e.data : Uint8Array.from(e.data)); };
      pair.input.addEventListener("midimessage", f);
      return () => pair.input.removeEventListener("midimessage", f);
    },
  };
}

export interface Accesses {
  /** Web MIDI's and the emulator's ports together */
  access: AccessLike;
  midi: MIDIAccess | null;
  midiError: string;
  onchange(fn: () => void): void;
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

/** Web MIDI (with SysEx, asked of the person) and the emulator's ports */
export async function accesses({ webMidi = true } = {}): Promise<Accesses> {
  let midi: MIDIAccess | null = null, midiError = "";
  if (webMidi && typeof navigator !== "undefined" && navigator.requestMIDIAccess) {
    try {
      midi = await withTimeout(navigator.requestMIDIAccess({ sysex: true }), 8000);
      if (!midi) midiError = "the browser did not answer the MIDI request";
    } catch (e) {
      midiError = "MIDI with SysEx was not allowed: allow it in the browser's site settings";
    }
  } else if (webMidi) midiError = "this browser has no Web MIDI (Chrome, Edge and Opera have it)";
  const emu = emuAccess();
  emu?.who();
  await new Promise((r) => setTimeout(r, 350));     // (the emulators answer "who" within a moment)
  const merged = <T>(a?: { values(): IterableIterator<T> }, b?: { values(): IterableIterator<T> }) =>
    ({ values: () => [...(a?.values() ?? []), ...(b?.values() ?? [])][Symbol.iterator]() as IterableIterator<T> });
  const access: AccessLike = {
    get inputs() { return merged<MidiInputLike>(midi?.inputs as unknown as Map<string, MidiInputLike>, emu?.inputs); },
    get outputs() { return merged<MidiOutputLike>(midi?.outputs as unknown as Map<string, MidiOutputLike>, emu?.outputs); },
  } as AccessLike;
  const fns = new Set<() => void>();
  if (midi) midi.onstatechange = () => fns.forEach((f) => f());
  if (emu) emu.onstatechange = () => fns.forEach((f) => f());
  return { access, midi, midiError, onchange: (fn) => fns.add(fn) };
}

/** asks one pair the capability query: its answer, or null (no companion, not an FM-1) */
export async function probe(pair: PortPair, wait = 400): Promise<Capability | null> {
  try { await pair.input.open?.(); await pair.output.open?.(); } catch { return null; }
  const c = new Fm1(wireOf(pair), { timeout: wait, tries: 2 });
  try { return await c.hello(); } catch { return null; } finally { c.close(); }
}

/** the FM-1s there are: ports with an FM-1's names and the emulator's; with everyPort, the others that answer the
 *  screen reader's HELLO too */
export async function find(a: Accesses, { everyPort = false } = {}): Promise<Found[]> {
  const found: Found[] = [];
  const known = fm1Pairs(a.access);
  for (const p of known) { const cap = await probe(p); if (cap) found.push({ pair: p, cap }); }
  if (everyPort && !found.length) {
    const heard = await askAll(a.access, { skip: (p) => known.some((k) => k.input === p.input) });
    for (const p of heard) { const cap = await probe(p); if (cap) found.push({ pair: p, cap }); }
  }
  // a USB FM-1 first, then an emulator
  return found.sort((x, y) => (x.pair.kind === y.pair.kind ? 0 : x.pair.kind === "usb" ? -1 : 1));
}
