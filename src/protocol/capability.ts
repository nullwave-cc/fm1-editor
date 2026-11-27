// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// 0x60 capability query (fm1-base docs/COMPANION.md): what this FM-1 runs and has. The editor checks the extras tag
// editor=nullwave/N first (docs/EDITOR-PROTOCOL.md): 2 has the editor's follow (0x74..0x76).
import { Reader } from "./bytes";

export const SERVICES = ["capability query", "files", "parameters", "backup", "mirror", "screen reader",
  "Bluetooth MIDI", "WiFi", "USB audio in", "USB audio out", "the app's own SysEx", "the app's own commands",
  "the second core", "USB MIDI host", "Bluetooth audio", "crash history", "debug stats", "Bluetooth MIDI devices",
  "the SD card", "USB disk mode", "a resource region", "velocity and pressure", "USB audio channels beyond two"];
export const SVC = { CAPABILITY: 0, FILES: 1, PARAMS: 2, BACKUP: 3, APP_CMD: 11 } as const;

export interface Capability {
  version: number;
  bits: number;
  services: string[];
  readMax: number;
  writeMax: number;
  files: number;
  params: number;
  identity: string;
  name: string;
  appVersion: string;
  extras: Record<string, string>;
  backup: { magic: string; version: number; ext: string } | null;
  /** protocol 3: each command's version (0x61, 0x62, ...); 0: not in this build */
  commands: Record<number, number>;
}

export function encodeCapability(): number[] { return []; }

export function parseExtras(s: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of s.split(";")) {
    if (!kv) continue;
    const eq = kv.indexOf("=");
    if (eq < 0) out[kv] = "";
    else out[kv.slice(0, eq)] = kv.slice(eq + 1);
  }
  return out;
}

export function decodeCapability(body: Uint8Array): Capability {
  const r = new Reader(body, "capability");
  const version = r.u8(), bits = r.u32(), readMax = r.u16(), writeMax = r.u16(), files = r.u16(), params = r.u16();
  const identity = r.cstr(), name = r.cstr(), appVersion = r.cstr(), extras = r.cstr();
  let backup: Capability["backup"] = null;
  const commands: Record<number, number> = {};
  if (version >= 2 && r.left >= 7) {
    const m = r.bytes(4), bv = r.u16(), ext = r.cstr();
    if (m[0] | m[1] | m[2] | m[3]) backup = { magic: String.fromCharCode(...m), version: bv, ext };
    if (version >= 3 && r.left >= 1) {
      const n = r.u8();
      for (let k = 0; k < n && r.left >= 2; k++) { const c = r.u8(); commands[c] = r.u8(); }
    }
  }
  return {
    version, bits, services: SERVICES.filter((_, i) => (bits >>> i) & 1), readMax, writeMax, files, params,
    identity, name, appVersion, extras: parseExtras(extras), backup, commands,
  };
}

export const EDITOR_TAG = "nullwave";
export const EDITOR_VERSION = 3;          // 3: the views 0x70..0x73 (docs/EDITOR-PROTOCOL.md), with the follow (2)

/** editor_cmds=70:2,71:2,...: each nullwave command the firmware has, with the highest version it speaks */
export function editorCommands(cap: Capability): Record<number, number> {
  const out: Record<number, number> = {};
  for (const kv of (cap.extras.editor_cmds || "").split(",")) {
    const m = /^([0-9a-f]{2}):(\d+)$/i.exec(kv.trim());
    if (m) out[parseInt(m[1], 16)] = Number(m[2]);
  }
  return out;
}

export interface EditorSupport {
  /** "full": nullwave/2 or 3, the follow (and with 3, the views); "sound": nullwave/1, no follow; "files": not nullwave or newer */
  level: "full" | "sound" | "files";
  version: number;
  why: string;
  /** nullwave's commands and the version the editor speaks to each (the lower of the firmware's and its own) */
  cmds: Record<number, number>;
}
/** the highest version of each nullwave command this editor speaks */
export const EDITOR_SPEAKS: Record<number, number> = { 0x70: 2, 0x71: 2, 0x72: 1, 0x73: 1, 0x74: 1, 0x75: 1, 0x76: 1 };

/** what this editor can do with this firmware, by its extras tag editor=nullwave/N */
export function editorSupport(cap: Capability): EditorSupport {
  const tag = cap.extras.editor || "";
  const m = /^([a-z0-9_-]+)\/(\d+)$/i.exec(tag);
  if (!m || m[1].toLowerCase() !== EDITOR_TAG)
    return { level: "files", version: 0, why: tag ? `the firmware's editor is ${tag}, not nullwave` : "the firmware names no editor", cmds: {} };
  const v = Number(m[2]);
  const fw = editorCommands(cap), cmds: Record<number, number> = {};
  for (const [c, n] of Object.entries(fw)) if (EDITOR_SPEAKS[Number(c)]) cmds[Number(c)] = Math.min(n, EDITOR_SPEAKS[Number(c)]);
  if (v === EDITOR_VERSION) {
    // (no editor_cmds: every command at version 1)
    if (!Object.keys(cmds).length) for (const c of Object.keys(EDITOR_SPEAKS)) cmds[Number(c)] = 1;
    return { level: "full", version: v, why: "", cmds };
  }
  if (v === 2) return { level: "full", version: v, why: "firmware with editor=nullwave/2: no views (transport, patterns, song, preset lists); update the firmware", cmds: { 0x74: 1, 0x75: 1, 0x76: 1 } };
  if (v < 2) return { level: "sound", version: v, why: `firmware with editor=nullwave/${v}: no follow and no views; update the firmware`, cmds: {} };
  return { level: "files", version: v, why: `firmware with editor=nullwave/${v} is newer than this editor (nullwave/${EDITOR_VERSION}): reload the page for the new editor`, cmds: {} };
}

export const hasService = (cap: Capability, bit: number): boolean => ((cap.bits >>> bit) & 1) === 1;
