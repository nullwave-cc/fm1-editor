// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A pack in the FM-1 sounds standard: a folder (the soundbank's packs/fm1-*/) or the same in a zip named .fm1pack:
//
//   pack.json                 { "fm1pack": 1, "title", "version", "author", "license", "rights", "description",
//                               "sounds": [paths in order], "banks": [{ "kind": "dx7-bank", "path" }],
//                               "native": { "nullwave": { "name", "first_slot", "channels" } } }
//   LICENSE.txt
//   sounds/*.fm1sound.json    each with its user slot in native.nullwave.slot (the soundbank's packs)
//   banks/*.syx               a DX7 32-voice bank of the pack's FM6 sounds, when it has some
//
// To and from the editor's Pack (pack.ts): the slots, the channels and the pack's own name live in the native blocks,
// so a pack read here and written again keeps them. A sound read from a pack is written back as it was read (its
// other firmwares' blocks untouched, as the standard asks).
import { parseSyx, patchesToVmem, type Fm6Patch } from "./dx7";
import { base64, Fm1SoundError, NATIVE_ID, parseSound, presetToSound, soundFileName, soundText, soundToPreset, type Fm1Sound } from "./fm1sound";
import { PackError, parsePackJson, PACK_FORMAT, type Pack, type PackChannel } from "./pack";
import { unzip, zip, type ZipEntry } from "./zip";

export const FM1PACK_VERSION = 1;

export interface Fm1PackJson {
  fm1pack: number;
  title: string;
  version?: string;
  author?: string;
  license: string;
  rights?: string;
  description?: string;
  sounds: string[];
  banks?: Array<{ kind: string; path: string }>;
  native?: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
}
/** pack.json's native.nullwave */
export interface PackNative { name?: string; first_slot?: number; channels?: PackChannel[] }

/** a pack.json's text -> checked */
export function parseFm1PackJson(text: string): Fm1PackJson {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new PackError("pack.json: not JSON"); }
  const p = o as Fm1PackJson;
  if (!p || typeof p !== "object" || typeof p.fm1pack !== "number") throw new PackError("pack.json: not an FM-1 pack (no fm1pack)");
  if (p.fm1pack < 1) throw new PackError(`pack.json: fm1pack ${p.fm1pack}`);
  if (typeof p.title !== "string" || !p.title) throw new PackError("pack.json: no title");
  if (!Array.isArray(p.sounds) || !p.sounds.length || p.sounds.some((x) => typeof x !== "string")) throw new PackError("pack.json: no sounds");
  return p;
}

/** a pack.json and its sounds (in its order) -> the editor's Pack; name: when native.nullwave names none */
export function packFromStandard(pj: Fm1PackJson, sounds: Fm1Sound[], name = "", licence?: string): Pack {
  const nw = (pj.native?.[NATIVE_ID] ?? {}) as PackNative;
  const got = sounds.map((s, i) => {
    try { return soundToPreset(s); } catch (e) { throw new PackError(`${pj.sounds[i]}: ${(e as Error).message}`); }
  });
  const slotted = got.every((g) => g.slot !== undefined);
  const raw = { format: PACK_FORMAT, version: 1, name: nw.name ?? name, title: pj.title, description: pj.description ?? "", device: "fm1",
    first_slot: nw.first_slot ?? 1, channels: nw.channels ?? [], sounds: got.map((g) => (slotted ? { ...g.json, slot: g.slot } : g.json)) };
  const pack = parsePackJson(JSON.stringify(raw));
  pack.std = { pack: pj, sounds, licence };
  return pack;
}

export interface StandardOpts { author?: string; license?: string; rights?: string; version?: string; description?: string }
export interface StandardFiles { pack: Fm1PackJson; files: Array<{ path: string; data: Uint8Array }> }

const enc = new TextEncoder();
const dec = new TextDecoder();

/** a Pack -> pack.json and its files (the sounds, the DX7 bank of its FM6 sounds); a pack read from the standard
 *  keeps its own pack.json keys and its sounds as they were */
export function packToStandard(p: Pack, o: StandardOpts = {}): StandardFiles {
  const prev = p.std?.pack;
  const license = o.license ?? prev?.license ?? "own";
  const author = o.author ?? prev?.author;
  const sounds = p.sounds.map((j, i) => p.std?.sounds[i] ?? presetToSound(j, { author, license, slot: p.slots ? p.slots[i] + 1 : undefined }));
  const used = new Set<string>(), paths: string[] = [];
  const files: StandardFiles["files"] = [];
  sounds.forEach((s, i) => {
    let path = prev?.sounds[i] ?? `sounds/${soundFileName(s.title)}`;
    for (let n = 2; used.has(path); n++) path = path.replace(/(-\d+)?\.fm1sound\.json$/, `-${n}.fm1sound.json`);
    used.add(path);
    paths.push(path);
    files.push({ path, data: enc.encode(soundText(s)) });
  });
  const fm6: Fm6Patch[] = sounds.flatMap((s) => (s.classic?.kind === "dx7-voice" ? parseSyx(base64.dec(s.classic.syx))[0].patches : []));
  const banks = fm6.length && fm6.length <= 32 ? [{ kind: "dx7-bank", path: `banks/${p.name || "pack"}.syx` }] : [];
  for (const b of banks) files.push({ path: b.path, data: patchesToVmem(fm6) });
  const native = { ...(prev?.native ?? {}), [NATIVE_ID]: { name: p.name, first_slot: p.firstSlot, channels: p.channels } };
  const pack = { fm1pack: FM1PACK_VERSION, title: p.title } as Fm1PackJson;
  const version = o.version ?? prev?.version;
  if (version) pack.version = version;
  if (author) pack.author = author;
  pack.license = license;
  const rights = o.rights ?? prev?.rights;
  if (rights) pack.rights = rights;
  const description = o.description ?? (p.description || prev?.description);
  if (description) pack.description = description;
  pack.sounds = paths;
  if (banks.length) pack.banks = banks;
  for (const [k, v] of Object.entries(prev ?? {}))   // (keys this editor does not know: kept)
    if (!(k in pack) && k !== "native") pack[k] = v;
  pack.native = native;
  return { pack, files };
}

export const packText = (pj: Fm1PackJson): string => JSON.stringify(pj, null, 2) + "\n";

/** the licence written with a pack that came without one */
export const OWN_LICENCE = "These sounds belong to their author. Ask before sharing them further.\n";

/** a Pack -> a .fm1pack (a zip: pack.json, LICENSE.txt, the sounds, the bank) */
export function packToZip(p: Pack, o: StandardOpts = {}, when?: Date): Uint8Array {
  const { pack, files } = packToStandard(p, o);
  const entries: ZipEntry[] = [{ name: "pack.json", data: enc.encode(packText(pack)) },
    { name: "LICENSE.txt", data: enc.encode(p.std?.licence ?? OWN_LICENCE) }, ...files.map((f) => ({ name: f.path, data: f.data }))];
  return zip(entries, when);
}

/** a .fm1pack (or a zip of a pack folder) -> the Pack (its pack.json may sit in one folder inside) */
export async function packFromZip(bytes: Uint8Array, name = ""): Promise<Pack> {
  let entries: ZipEntry[];
  try { entries = await unzip(bytes); } catch (e) { throw new PackError(`not a zip: ${(e as Error).message}`); }
  const pj = entries.filter((e) => /(^|\/)pack\.json$/.test(e.name)).sort((a, b) => a.name.length - b.name.length)[0];
  if (!pj) throw new PackError("no pack.json in it");
  const base = pj.name.slice(0, pj.name.length - "pack.json".length);
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  const pack = parseFm1PackJson(dec.decode(pj.data));
  const sounds = pack.sounds.map((rel) => {
    const d = byName.get(base + rel);
    if (!d) throw new PackError(`${rel}: not in the pack`);
    try { return parseSound(dec.decode(d)); } catch (e) { throw new PackError(`${rel}: ${(e as Fm1SoundError).message}`); }
  });
  const lic = byName.get(`${base}LICENSE.txt`);
  return packFromStandard(pack, sounds, name, lic ? dec.decode(lic) : undefined);
}
