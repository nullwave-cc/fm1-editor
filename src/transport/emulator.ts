// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Henri David (fm1-base web/emu/parts/port_client.js, which this is in TypeScript)
// Copyright (C) 2026 nullwave contributors
// The firmware's browser emulator as a MIDI port, for the editor in another tab of the same site (the emulator's
// "port" part, emu/parts/port.js). emuAccess() is a Web MIDI access of its own whose port pair "NAME (emulator)" is
// there while an emulator runs in this browser. Both ways, SysEx included, through a BroadcastChannel ("fm1-emu"):
// same origin only, no permission asked, nothing leaves the browser.
//   emulator -> all  { t: "here", emu, name }  { t: "gone", emu }  { t: "from", emu, data }
//   page -> emulator { t: "to", emu, data }    { t: "who" }
import type { MidiInputLike, MidiOutputLike } from "./ports";

export const CHANNEL = "fm1-emu";
const LAPSE_MS = 15000;                  // an emulator not heard from this long is gone (its tab closed hard)

type Fn = (e: unknown) => void;
class Events {
  private ls = new Map<string, Set<Fn>>();
  addEventListener(t: string, f: Fn): void { if (!this.ls.has(t)) this.ls.set(t, new Set()); this.ls.get(t)!.add(f); }
  removeEventListener(t: string, f: Fn): void { this.ls.get(t)?.delete(f); }
  fire(t: string, e: unknown): void { for (const f of this.ls.get(t) ?? []) f(e); }
}

class EmuPort extends Events {
  state = "connected";
  constructor(readonly id: string, readonly name: string, readonly type: "input" | "output", private ch: BroadcastChannel, private emu: string) { super(); }
  open(): Promise<this> { return Promise.resolve(this); }
  send(data: number[] | Uint8Array): void {
    if (this.state !== "connected") throw new Error(`${this.name}: disconnected`);
    this.ch.postMessage({ t: "to", emu: this.emu, data: Uint8Array.from(data) });
  }
}

export interface EmuAccess {
  inputs: Map<string, MidiInputLike & EmuPort>;
  outputs: Map<string, MidiOutputLike & EmuPort>;
  onstatechange: (() => void) | null;
  /** asks the emulators to say they are there (they answer within a moment) */
  who(): void;
}

let shared: EmuAccess | null = null;

export function emuAccess(): EmuAccess | null {
  if (shared) return shared;
  if (typeof BroadcastChannel === "undefined") return null;
  const ch = new BroadcastChannel(CHANNEL);
  const access: EmuAccess = { inputs: new Map(), outputs: new Map(), onstatechange: null, who: () => ch.postMessage({ t: "who" }) };
  const emus = new Map<string, { input: EmuPort; output: EmuPort; seen: number }>();
  const changed = () => access.onstatechange?.();
  const gone = (emu: string) => {
    const e = emus.get(emu);
    if (!e) return;
    emus.delete(emu);
    e.input.state = e.output.state = "disconnected";
    access.inputs.delete(e.input.id);
    access.outputs.delete(e.output.id);
    changed();
  };
  ch.onmessage = (ev: MessageEvent) => {
    const m = (ev.data || {}) as { t?: string; emu?: string; name?: string; data?: Uint8Array };
    if (!m.emu && m.t !== "who") return;
    if (m.t === "here" && !emus.has(m.emu!)) {
      const name = m.name || "FM-1 (emulator)";
      const e = { input: new EmuPort(`fm1-emu-input-${m.emu}`, name, "input", ch, m.emu!),
        output: new EmuPort(`fm1-emu-output-${m.emu}`, name, "output", ch, m.emu!), seen: Date.now() };
      emus.set(m.emu!, e);
      access.inputs.set(e.input.id, e.input as MidiInputLike & EmuPort);
      access.outputs.set(e.output.id, e.output as MidiOutputLike & EmuPort);
      changed();
    } else if (m.t === "here") {
      emus.get(m.emu!)!.seen = Date.now();
    } else if (m.t === "gone") {
      gone(m.emu!);
    } else if (m.t === "from" && emus.has(m.emu!)) {
      const e = emus.get(m.emu!)!;
      e.seen = Date.now();
      e.input.fire("midimessage", { data: Uint8Array.from(m.data ?? []) });
    }
  };
  setInterval(() => { for (const [emu, e] of emus) if (Date.now() - e.seen > LAPSE_MS) gone(emu); }, 1000);
  access.who();
  shared = access;
  return access;
}
