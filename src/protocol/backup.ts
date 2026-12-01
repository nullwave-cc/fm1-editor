// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Back up all, and restore: which files to read, which to send back. A backup is the companion page's zip
// (fm1-base docs/COMPANION.md): files/NAME for each readable file, and fm1-companion.json with what it came from.
// A restore goes by name (an index may name another file after the firmware's list changed), sends only writable
// files, and, with onlyChanged, skips the ones whose CRC-32 the FM-1 already has.
import type { Capability } from "./capability";
import { crc32 } from "./frame";
import { F_READ, F_WRITE, type FileInfo } from "./files";
import { unzip, zip, type ZipEntry } from "./zip";

export const MANIFEST = "fm1-companion.json";

/** files the editor never writes, whatever a backup holds: a write erases the FM-1 (docs/EDITOR-PROTOCOL.md) */
export const NEVER_WRITE = new Set(["factory-reset"]);

/** the user presets file: 32 slots (8 KiB) on fm1 0.1.x, read only; 64 (20 KiB: five sectors, the last three holding
 *  15 slots each, their last 256 bytes erased) on fm1 1.0 rc3, read and written whole while stopped; from rc4 a sixth
 *  sector after them, each slot's pack (16 bytes a slot, a name or erased): 24 KiB */
export const USER_PRESETS = "user-presets", USER_PRESETS_OLD = 8192, USER_PRESETS_64 = 20480, USER_PRESETS_PACKS = 24576;
const SLOTS_IN: Record<number, string> = { [USER_PRESETS_OLD]: "32 slots", [USER_PRESETS_64]: "64 slots", [USER_PRESETS_PACKS]: "64 slots and their packs" };
const padded = (d: Uint8Array, n: number): Uint8Array => { const b = new Uint8Array(n).fill(0xff); b.set(d); return b; };

export interface Manifest {
  format: "fm1-companion";
  identity: string;
  name: string;
  version: string;
  made: string;
  files: Array<{ name: string; kind: string; size: number; crc: number }>;
}

export const readable = (f: FileInfo): boolean => (f.flags & F_READ) !== 0 && f.size > 0;
export const writable = (f: FileInfo): boolean => (f.flags & F_WRITE) !== 0 && !NEVER_WRITE.has(f.name);

export function makeBackup(cap: Capability, files: Array<{ info: FileInfo; data: Uint8Array }>, when = new Date()): Uint8Array {
  const manifest: Manifest = {
    format: "fm1-companion", identity: cap.identity, name: cap.name, version: cap.appVersion, made: when.toISOString(),
    files: files.map(({ info, data }) => ({ name: info.name, kind: info.kind, size: data.length, crc: crc32(data) })),
  };
  const entries: ZipEntry[] = files.map(({ info, data }) => ({ name: `files/${info.name}`, data }));
  entries.push({ name: MANIFEST, data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)) });
  return zip(entries, when);
}

export interface RestoreItem { name: string; data: Uint8Array; crc: number; file: FileInfo | null }
export interface RestorePlan {
  send: RestoreItem[];
  /** in the backup, not sent, and why */
  skip: Array<{ name: string; why: string }>;
  manifest: Manifest | null;
}

/** a backup zip -> what to send. sums(index) asks the FM-1 for a file's CRC-32 (onlyChanged) */
export async function planRestore(bytes: Uint8Array, files: FileInfo[], onlyChanged: boolean,
  sums: (index: number) => Promise<{ size: number; crc: number }>): Promise<RestorePlan> {
  const entries = await unzip(bytes);
  let manifest: Manifest | null = null;
  const m = entries.find((e) => e.name === MANIFEST);
  if (m) { try { manifest = JSON.parse(new TextDecoder().decode(m.data)); } catch { manifest = null; } }
  const plan: RestorePlan = { send: [], skip: [], manifest };
  for (const e of entries) {
    if (!e.name.startsWith("files/")) continue;
    const name = e.name.slice(6);
    const file = files.find((f) => f.name === name) ?? null;
    const crc = e.crc ?? crc32(e.data);
    if (!file) { plan.skip.push({ name, why: "this firmware has no such file" }); continue; }
    if (NEVER_WRITE.has(name)) { plan.skip.push({ name, why: "never written by the editor" }); continue; }
    if (!writable(file)) { plan.skip.push({ name, why: "read only" }); continue; }
    let data = e.data;
    if (name === USER_PRESETS) {
      // the user presets, read and written whole, the same layout in each: a smaller file goes in as the start of a
      // bigger one (0.1.x's 32 slots as the first two sectors; slots 33..64 empty, no packs), the rest erased. A bigger
      // one than this FM-1 keeps: refused by it, so skipped
      const known = (n: number) => n in SLOTS_IN;
      if (known(data.length) && known(file.room) && data.length < file.room) data = padded(data, file.room);
      else if (data.length !== file.room) { plan.skip.push({ name, why: `user presets with ${SLOTS_IN[data.length] ?? `${data.length} bytes`}: this FM-1 keeps ${SLOTS_IN[file.room] ?? `${file.room} bytes`} (copy the sounds over with the sound packs instead)` }); continue; }
    }
    if (data.length > file.room) { plan.skip.push({ name, why: "bigger than the room the FM-1 has for it" }); continue; }
    const sent = data === e.data ? crc : crc32(data);
    if (onlyChanged && file.size === data.length) {
      const s = await sums(file.index);
      if (s.crc === sent) { plan.skip.push({ name, why: "the same" }); continue; }
    }
    plan.send.push({ name, data, crc: sent, file });
  }
  return plan;
}
