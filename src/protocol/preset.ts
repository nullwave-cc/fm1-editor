// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Presets (docs/EDITOR-PROTOCOL.md): the FM-1's "preset" file (0x61), version 1, and the library's JSON.
//
// Device format, little-endian:
//   0 magic "NWPR" | 4 version 1 | 5 engine | 6 flags (bit 0 play on the selected channel, bit 1 keep in user slot)
//   7 slot 0..63 (0..31 before fm1 1.0) | 8 name length 0..16 | 9 the name, 16 bytes padded with 0 | 25 N | 26 N x (u16 id, i16 value)
//   26+4N has FM6 patch (1/0) | 27+4N the patch, 96 bytes
//   then, with flags bit 2 (fm1 1.0 rc4 on: user slot list version 2): the pack the sound comes from, its length 1..16
//   and its name (upper case, digits, space, - . '); a firmware before it reads nothing after the patch
// A value goes by its id, never by its place: an id a firmware does not know is skipped, one left out keeps the
// engine preset's value, and a later version only adds fields after these.
import { ascii, i16, Reader, u16 } from "./bytes";
import { USER_SLOTS_MAX } from "./capability";
import { ENGINES, isModId, MOD_AMT_MAX, MOD_AMT_MIN, MOD_SLOTS, MOD_SOURCES, MOD_TARGETS, MOD_VIAS, modIds, sourceIndex, targetIndex, viaId, viaIndex } from "./ids";

export const PRESET_MAGIC = "NWPR";
export const PRESET_VERSION = 1;
export const PRESET_MAX = 640;           // the FM-1's buffer for a preset write (app.c PRESET_MAX)
export const NAME_MAX = 16;
export const FM6_BYTES = 96;
export const USER_SLOTS = 32;           // (a firmware that says nothing: 0.1.x; fm1 1.0 says user_slots=64: USER_SLOTS_MAX)
export const FLAG_PLAY = 1, FLAG_STORE = 2, FLAG_PACK = 4;
/** a pack's name as the FM-1 keeps it with a user slot: upper case; letters, digits, space and - . ' (the rest
 *  dropped), 16 at most; "" none */
export const packName = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9 \-.']/g, "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).trim();

export interface DevicePreset {
  version: number;
  engine: number;
  flags: number;
  slot: number;
  name: string;
  values: Array<[id: number, value: number]>;
  fm6: Uint8Array | null;
  /** the pack it comes from (flags bit 2): written after the patch */
  pack?: string;
}

export class PresetError extends Error {}

/** a name as the FM-1 keeps it: capitals; letters, digits and - . / + # & , anything else a space; 16 at most */
export const deviceName = (s: string): string =>
  s.toUpperCase().replace(/[^A-Z0-9\-./+#& ]/g, " ").slice(0, NAME_MAX);

const clampI16 = (v: number): number => Math.max(-32768, Math.min(32767, Math.round(v)));

export function encodePreset(p: DevicePreset): Uint8Array {
  if (p.engine < 0 || p.engine > 255) throw new PresetError("engine out of range");
  if (p.slot < 0 || p.slot >= USER_SLOTS_MAX) throw new PresetError("slot 0..63");
  const name = ascii(p.name).slice(0, NAME_MAX);
  const out = [...ascii(PRESET_MAGIC), p.version || PRESET_VERSION, p.engine, p.flags & 0xff, p.slot, name.length,
    ...name, ...new Array(NAME_MAX - name.length).fill(0), p.values.length];
  if (p.values.length > 255) throw new PresetError("255 values at most");
  for (const [id, v] of p.values) out.push(...u16(id), ...i16(clampI16(v)));
  if (p.fm6) {
    if (p.fm6.length !== FM6_BYTES) throw new PresetError(`an FM6 patch is ${FM6_BYTES} bytes`);
    out.push(1, ...p.fm6);
  } else out.push(0);
  if (p.flags & FLAG_PACK) {
    const pk = ascii(packName(p.pack ?? ""));
    if (!pk.length) throw new PresetError("flags say a pack follows, but it has no name");
    out.push(pk.length, ...pk);
  }
  if (out.length > PRESET_MAX) throw new PresetError(`a preset is ${PRESET_MAX} bytes at most`);
  return Uint8Array.from(out);
}

export function decodePreset(b: Uint8Array): DevicePreset {
  if (b.length < 27) throw new PresetError("too short for a preset");
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) !== PRESET_MAGIC) throw new PresetError("not a preset (no NWPR)");
  const r = new Reader(b, "preset");
  r.bytes(4);
  const version = r.u8();
  if (version < 1) throw new PresetError("preset version 0");
  const engine = r.u8(), flags = r.u8(), slot = r.u8(), nl = Math.min(r.u8(), NAME_MAX);
  const nameBytes = r.bytes(NAME_MAX).subarray(0, nl);
  const name = String.fromCharCode(...nameBytes);
  const n = r.u8();
  const values: Array<[number, number]> = [];
  for (let k = 0; k < n; k++) { const id = r.u16(); values.push([id, r.i16()]); }
  const has = r.left ? r.u8() : 0;
  const fm6 = has === 1 && r.left >= FM6_BYTES ? r.bytes(FM6_BYTES) : null;
  const out: DevicePreset = { version, engine, flags, slot, name, values, fm6 };
  if (flags & FLAG_PACK && r.left >= 1) { const l = Math.min(r.u8(), NAME_MAX, r.left); if (l) out.pack = String.fromCharCode(...r.bytes(l)); }
  return out;
}

// ---------------------------------------------------------------- the JSON library
export interface PresetMod { src: string; dst: string; amt: number; via?: string }
export interface PresetJson {
  format: "nullwave-preset";
  version: 1;
  name: string;
  engine: string;
  tags?: string[];
  /** what the sound is for, in a sound pack: bass, motion, lead, keys, pad, drums, texture, drone, hit, fx */
  category?: string;
  params: Record<string, number>;
  /** the slots in order, up to eight (a slot left out: off); via only when not OFF */
  mods?: PresetMod[];
  fm6?: string;
}

const b64 = {
  enc(b: Uint8Array): string { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); },
  dec(s: string): Uint8Array { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
};

/** a JSON file's text -> a checked PresetJson (keys it doesn't know are kept out) */
export function parsePresetJson(text: string): PresetJson {
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new PresetError("not JSON"); }
  const o = j as Record<string, unknown>;
  if (!o || typeof o !== "object" || o.format !== "nullwave-preset") throw new PresetError("not a nullwave preset (format)");
  if (typeof o.version !== "number" || o.version < 1) throw new PresetError("no version");
  if (typeof o.engine !== "string" || !ENGINES.includes(o.engine)) throw new PresetError(`unknown engine ${String(o.engine)}`);
  const params: Record<string, number> = {};
  if (o.params && typeof o.params === "object")
    for (const [k, v] of Object.entries(o.params as Record<string, unknown>))
      if (/^\d+$/.test(k) && typeof v === "number" && Number.isFinite(v)) params[k] = v;
  const mods: PresetJson["mods"] = [];
  if (Array.isArray(o.mods))
    for (const m of o.mods.slice(0, MOD_SLOTS) as Array<Record<string, unknown>>) {
      if (!m || typeof m !== "object") continue;
      const mod: PresetMod = { src: String(m.src ?? "OFF"), dst: String(m.dst ?? "OFF"), amt: Number(m.amt ?? 0) || 0 };
      if (typeof m.via === "string" && m.via && m.via.toUpperCase() !== "OFF") mod.via = m.via;
      mods.push(mod);
    }
  const out: PresetJson = { format: "nullwave-preset", version: 1, name: String(o.name ?? "").slice(0, NAME_MAX),
    engine: o.engine, tags: Array.isArray(o.tags) ? o.tags.filter((t) => typeof t === "string") : [], params, mods };
  if (typeof o.fm6 === "string" && o.fm6) out.fm6 = o.fm6;
  if (typeof o.category === "string" && o.category) out.category = o.category.toLowerCase();
  return out;
}

/** JSON -> the device format: the engine by its index, each param an id/value pair, then each mod slot as the ids
 *  of its SRC, DEST, AMT and VIA (all eight; a slot left out: off; an older FM-1 skips the ids it does not know) */
export function jsonToDevice(j: PresetJson, { flags = FLAG_PLAY, slot = 0 } = {}): DevicePreset {
  const engine = ENGINES.indexOf(j.engine);
  if (engine < 0) throw new PresetError(`unknown engine ${j.engine}`);
  const values = new Map<number, number>();
  for (const [k, v] of Object.entries(j.params)) if (!isModId(Number(k))) values.set(Number(k), v);
  const mods = j.mods ?? [];
  for (let n = 0; n < MOD_SLOTS; n++) {
    const m = mods[n], [s, d, a] = modIds(n);
    const src = m ? sourceIndex(m.src) : 0, dst = m ? targetIndex(m.dst) : 0, via = m?.via ? viaIndex(m.via) : 0;
    if (src < 0) throw new PresetError(`mod ${n + 1}: unknown source ${m!.src}`);
    if (dst < 0) throw new PresetError(`mod ${n + 1}: unknown target ${m!.dst}`);
    if (via < 0) throw new PresetError(`mod ${n + 1}: unknown via ${m!.via}`);
    values.set(s, src);
    values.set(d, dst);
    values.set(a, m ? Math.max(MOD_AMT_MIN, Math.min(MOD_AMT_MAX, Math.round(m.amt))) : 0);
    values.set(viaId(n), via);
  }
  let fm6: Uint8Array | null = null;
  if (j.fm6) {
    fm6 = b64.dec(j.fm6);
    if (fm6.length !== FM6_BYTES) throw new PresetError(`fm6: ${FM6_BYTES} bytes in base64`);
  }
  return { version: PRESET_VERSION, engine, flags, slot, name: deviceName(j.name), values: [...values], fm6 };
}

/** the device format -> JSON (the slots the preset carries, in order; the OFF ones at the end left out) */
export function deviceToJson(p: DevicePreset, tags: string[] = []): PresetJson {
  const params: Record<string, number> = {};
  const v = new Map(p.values);
  for (const [id, value] of p.values) if (!isModId(id)) params[String(id)] = value;
  const mods: PresetMod[] = [];
  for (let n = 0; n < MOD_SLOTS; n++) {
    const [s, d, a] = modIds(n);
    if (!v.has(s) && !v.has(d)) continue;
    const src = v.get(s) ?? 0, dst = v.get(d) ?? 0, via = v.get(viaId(n)) ?? 0;
    const mod: PresetMod = { src: MOD_SOURCES[src] ?? "OFF", dst: MOD_TARGETS[dst] ?? "OFF", amt: v.get(a) ?? 0 };
    if (via > 0 && MOD_VIAS[via]) mod.via = MOD_VIAS[via];
    mods.push(mod);
  }
  while (mods.length && mods[mods.length - 1].src === "OFF" && mods[mods.length - 1].dst === "OFF") mods.pop();
  const out: PresetJson = { format: "nullwave-preset", version: 1, name: p.name, engine: ENGINES[p.engine] ?? String(p.engine),
    tags, params, mods };
  if (p.fm6) out.fm6 = b64.enc(p.fm6);
  return out;
}

/** a file name for a preset in the library: presets/<ENGINE>/<name>.json */
export const presetPath = (j: PresetJson): string =>
  `presets/${j.engine}/${(j.name || "untitled").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "untitled"}.json`;
