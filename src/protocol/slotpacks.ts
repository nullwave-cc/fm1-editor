// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Which sound pack each user slot's sound came from: a slot whose name is one of the soundbank's sounds, told apart
// from an edit by its bytes in the "user-presets" file (docs/EDITOR-PROTOCOL.md: 256 bytes a slot, slots 1..32
// sixteen to a 4 KiB sector, 33..64 fifteen). What a slot holds is the firmware's own record of the sound, not the
// preset file sent, so a pack sound's record is learned when this editor sends it (the same sound gives the same
// record on one firmware, whichever slot and whatever the channel held: checked on the emulator) and kept per
// firmware. A slot named like a pack sound whose record was never seen here is taken by its name.
// From fm1 1.0 rc4 the FM-1 keeps each slot's pack itself (the user slot list's version 2: UserSlot.pack), sent with
// the pack's sounds: then that is the slot's pack, and a slot it keeps none for (a sound of the player's own, or one
// renamed in a save on the FM-1) has none, whatever its name. The bytes still tell an edit kept under the same name.
import { encodePreset, jsonToDevice, deviceName, packName, type PresetJson } from "./preset";
import type { Pack } from "./pack";
import type { UserSlot } from "./views";

export const SLOT_RECORD = 256;

/** where slot i (0..63) sits in the user-presets file */
export const slotOffset = (i: number): number => (i < 32 ? (i >> 4) * 4096 + (i % 16) * SLOT_RECORD : 8192 + Math.floor((i - 32) / 15) * 4096 + ((i - 32) % 15) * SLOT_RECORD);

/** slot i's record in the user-presets file, or null when the file has no room for it (32 slots: 8 KiB) */
export function slotRecord(file: Uint8Array, i: number): Uint8Array | null {
  const o = slotOffset(i);
  return o + SLOT_RECORD <= file.length ? file.subarray(o, o + SLOT_RECORD) : null;
}

/** FNV-1a, 32 bits, as hex: a fingerprint to tell two records apart, nothing more */
export function fingerprint(b: Uint8Array): string {
  let x = 0x811c9dc5;
  for (const c of b) { x ^= c; x = Math.imul(x, 0x01000193) >>> 0; }
  return x.toString(16).padStart(8, "0");
}

/** a sound as sent (its preset file, the slot aside): the key its learned record is kept under */
export const soundKey = (j: PresetJson): string => fingerprint(encodePreset(jsonToDevice(j, { flags: 3, slot: 0 })));

/** sound key -> the fingerprint of the record it left in a slot, on one firmware */
export type Prints = Record<string, string>;

export interface SlotPack {
  pack: string;         // the pack's name ("ochre")
  title: string;        // its title ("Ochre")
  sound: number;        // the sound's index in the pack (-1: a pack the soundbank doesn't have, named by the FM-1)
  edited: boolean;      // named as the pack's sound, but its record is not the one the pack's sound leaves
}

/** each used slot whose sound is one of these packs' -> its pack (slots holding something else: not in the map).
 *  file: the user-presets file, when read; without it a slot is matched by its name alone */
export function slotPacks(user: UserSlot[], packs: Pack[], prints: Prints, file: Uint8Array | null = null): Map<number, SlotPack> {
  const byName = new Map<string, Array<{ p: Pack; i: number; key: string }>>();
  for (const p of packs)
    p.sounds.forEach((j, i) => {
      const n = deviceName(j.name).trim();
      if (!n) return;
      const at = byName.get(n) ?? [];
      at.push({ p, i, key: soundKey(j) });
      byName.set(n, at);
    });
  const out = new Map<number, SlotPack>();
  for (const u of user) {
    if (!u.used) continue;
    if (u.pack !== undefined) {                       // (the FM-1 says)
      if (!u.pack) continue;
      const p = packs.find((x) => packName(x.title) === u.pack);
      const i = p ? p.sounds.findIndex((j) => deviceName(j.name).trim() === u.name.trim()) : -1;
      const known = p && i >= 0 ? prints[soundKey(p.sounds[i])] : undefined;
      const rec = file && known ? slotRecord(file, u.slot) : null;
      out.set(u.slot, { pack: p?.name ?? u.pack.toLowerCase(), title: p?.title ?? u.pack, sound: i, edited: !!rec && fingerprint(rec) !== known });
      continue;
    }
    const cands = byName.get(u.name.trim());
    if (!cands) continue;
    const rec = file ? slotRecord(file, u.slot) : null;
    const fp = rec ? fingerprint(rec) : null;
    const known = cands.filter((c) => prints[c.key] !== undefined);
    // (the pack's own slot first, when two packs name a sound alike)
    const own = (cs: typeof cands) => cs.find((c) => c.p.slots?.[c.i] === u.slot) ?? cs[0];
    const same = fp ? known.filter((c) => prints[c.key] === fp) : [];
    const c = same.length ? own(same) : fp && known.length ? own(known) : own(cands);
    out.set(u.slot, { pack: c.p.name, title: c.p.title, sound: c.i, edited: !same.length && !!fp && known.length > 0 });
  }
  return out;
}

/** "USER 4 · CARAVAN · Ochre", "USER 4 · CARAVAN · Ochre, edited", "USER 9 · MY BASS", "USER 12" */
export function slotLabel(u: Pick<UserSlot, "slot" | "used" | "name">, sp?: SlotPack, short = false): string {
  const of = sp ? ` · ${sp.title}${sp.edited ? ", edited" : ""}` : "";
  if (short) return `U${u.slot + 1} ${u.name}${of}`;
  return `USER ${u.slot + 1}${u.used ? ` · ${u.name}` : ""}${u.used ? of : ""}`;
}
