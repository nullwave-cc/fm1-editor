// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1 sounds standard (github.com/nullwave-cc/fm1-sounds-standard, version 1): a sound as a .fm1sound.json, to
// and from the editor's nullwave-preset.
//
// A sound written here carries:
//   native.nullwave  the preset itself, exact: its engine, its values by group and name as the FM-1 lists them (with
//                    each value's id, so it converts back to the same bytes), its mods, its FM6 patch, its user slot;
//   classic          for an FM6 sound, its patch as a DX7 single voice (the macros ALG, FB and MLVL baked in);
//   portable         what maps clearly from the values, in real units, through the firmware's own curves (synth.c).
// A sound read here plays from the best layer it has: native.nullwave (exact), else classic dx7-voice (FM6, the patch
// as its own), else portable (ANALOG, the units back to values). What the portable layer cannot say is left out.
import { bakeMacros, decodeFm6, encodeFm6, patchToVced, parseSyx, type Fm6Patch } from "./dx7";
import { COMMON, ENGINE_VALUES, EXTRA, PARAM_TABLE_FIRMWARE, type ParamRow } from "./fm1params";
import { ENGINES, isModId, lfoHz, lfoTimeMs, SP } from "./ids";
import { NAME_MAX, parsePresetJson, type PresetJson, type PresetMod } from "./preset";

export const FM1SOUND_VERSION = 1;
export const NATIVE_ID = "nullwave";       // fm1's firmware.json id
export const NATIVE_VERSION = PARAM_TABLE_FIRMWARE;

/** the standard's categories (section 6) */
export const STD_CATEGORIES = ["bass", "lead", "pad", "keys", "pluck", "arp", "bell", "organ", "strings", "brass", "voice",
  "drums", "percussion", "texture", "drone", "fx", "hit", "other"];
/** a nullwave pack's category -> the standard's (motion has no category of its own there: arp is the nearest) */
const TO_STD: Record<string, string> = { motion: "arp" };
/** the standard's -> the editor's (CATEGORIES in pack.ts), for a sound with no native block */
const FROM_STD: Record<string, string> = { arp: "motion", pluck: "keys", bell: "keys", organ: "keys", strings: "pad",
  brass: "lead", voice: "pad", percussion: "drums" };

export interface Fm1Classic { kind: string; syx: string }
export interface Fm1Env { attack_s?: number; decay_s?: number; sustain?: number; release_s?: number }
export interface Fm1Osc { wave?: string; width?: number; level_db?: number; tune_semi?: number; fine_cents?: number; sync?: boolean; fm?: number; sfz?: string }
export interface Fm1Lfo { wave?: string; rate_hz?: number; sync?: string; to?: string; depth?: number; unit?: string; delay_s?: number }
export interface Fm1Portable {
  voice?: { mode?: string; glide_s?: number; unison?: number; unison_detune_cents?: number; bend_semi?: number };
  osc?: Fm1Osc[];
  noise?: { level_db?: number; color?: number };
  filter?: { type?: string; slope_db?: number; cutoff_hz?: number; resonance?: number; env_semi?: number; keytrack?: number; drive?: number };
  amp_env?: Fm1Env;
  filter_env?: Fm1Env;
  lfo?: Fm1Lfo[];
  velocity?: { to_amp?: number; to_cutoff?: number };
  fx?: { drive?: number; chorus?: number; delay?: number; reverb?: number };
  level_db?: number;
  pan?: number;
}
/** nullwave's own block (native.nullwave) */
export interface NativeNullwave {
  version: string;                         // the firmware whose list named the values
  preset: number;                          // the nullwave-preset version (1)
  name: string;                            // the FM-1's name for it, as it shows it
  engine: string;
  category?: string;                       // the pack's own category (bass, motion, lead, ...)
  slot?: number;                           // its user slot in a soundbank pack, 1..64 (1..32 before fm1 1.0)
  params: Record<string, Record<string, number>>;   // group -> name -> value
  ids: Record<string, number>;             // "group/name" -> the value's id
  mods?: PresetMod[];
  fm6?: string;                            // FM6's 96-byte patch, base64
}
export interface Fm1Sound {
  fm1sound: number;
  title: string;
  author?: string;
  license?: string;
  category?: string;
  tags?: string[];
  comment?: string;
  classic?: Fm1Classic | null;
  portable?: Fm1Portable | null;
  native?: Record<string, Record<string, unknown>>;
  preview?: string;
  [key: string]: unknown;
}

export class Fm1SoundError extends Error {}

const b64 = {
  enc(b: Uint8Array): string { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); },
  dec(s: string): Uint8Array { return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); },
};
export const base64 = b64;
const r3 = (v: number): number => Number(v.toPrecision(3));
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

// ------------------------------------------------------------------ values by group and name
/** an engine's values in the FM-1's order, each with its group and the name the native block uses: the FM-1's own,
 *  ENV 2's with "E2 " before it, a name a group already has with " 2" after it */
const keyCache = new Map<string, { byId: Map<number, [string, string]>; byKey: Map<string, number> }>();
export function paramKeys(engine: string): { byId: Map<number, [string, string]>; byKey: Map<string, number> } {
  let k = keyCache.get(engine);
  if (k) return k;
  const rows: ParamRow[] = [...(ENGINE_VALUES[engine] ?? []), ...COMMON, ...EXTRA];
  const byId = new Map<number, [string, string]>(), byKey = new Map<string, number>();
  for (const [id, group, name0] of rows) {
    let name = id >= SP.E2_ATK && id <= SP.E2_REL ? `E2 ${name0}` : name0;
    for (let n = 2; byKey.has(`${group}/${name}`); n++) name = `${id >= SP.E2_ATK && id <= SP.E2_REL ? "E2 " : ""}${name0} ${n}`;
    byId.set(id, [group, name]);
    byKey.set(`${group}/${name}`, id);
  }
  k = { byId, byKey };
  keyCache.set(engine, k);
  return k;
}

// ------------------------------------------------------------------ the firmware's curves (synth.c)
/** CUT (the channel's and an engine's own cutoff), 0..127 -> Hz: 30 x 2^(v / 127 x 9.0589), 30 Hz .. 16 kHz */
export const cutHz = (v: number): number => 30 * 2 ** ((v / 127) * 9.0589);
export const hzCut = (hz: number): number => clamp(Math.round((127 * Math.log2(hz / 30)) / 9.0589), 0, 127);
/** ATK, DEC, REL (and ENV 2's), 0..127 -> seconds: (1 + 4000 (v/127)^3) ms */
export const envS = (v: number): number => (1 + 4000 * (v / 127) ** 3) / 1000;
export const sEnv = (s: number): number => clamp(Math.round(127 * Math.cbrt(Math.max(0, s * 1000 - 1) / 4000)), 0, 127);
/** FLT (ENV -> the cutoff), -64..63: 63 moves the cutoff 63 of its 127 steps, a step 9.0589/127 octaves */
const STEP_SEMI = (9.0589 * 12) / 127;
/** an LFO's RATE back from Hz: NORM if it fits (0.05..27 Hz), else WIDE */
export function hzLfo(hz: number): { rate: number; wide: boolean } {
  const n = Math.round(14 * Math.log2(hz / 0.05));
  if (n >= 0 && n <= 127) return { rate: n, wide: false };
  return { rate: clamp(Math.round(8.92 * Math.log2(hz / 0.01)), 0, 127), wide: true };
}

const LFO_WAVES = ["sine", "triangle", "saw", "square", "random", "random", null, "random"];   // SINE TRI SAW SQUARE S&H S&G SAW DN DRIFT
const LFO_SYNCS = ["OFF", "4/1", "2/1", "1/1", "1/2", "1/4", "1/8", "1/8T", "1/16", "1/16T", "1/32", "1/2.", "1/4.", "1/8.",
  "1/16.", "1/2T", "1/4T", "1/32T", "4/1.", "4/1T", "2/1.", "2/1T", "1/1.", "1/1T", "1/32.", "1/64", "1/64.", "1/64T"];
/** the FM-1's SYNC label -> the standard's note length, or null where it has none (4/1, 1/32, 1/64) */
function stdSync(label: string): string | null {
  const m = /^(\d)\/(\d+)([.T]?)$/.exec(label);
  if (!m) return null;
  const len = m[1] === "1" && m[2] !== "1" ? `1/${m[2]}` : m[2] === "1" ? m[1] : null;
  if (!len || !["1/16", "1/8", "1/4", "1/2", "1", "2"].includes(len)) return null;
  return len + (m[3] === "T" ? "t" : m[3] === "." ? "d" : "");
}
const fmSync = (s: string): number => {
  const m = /^(1\/\d+|1|2)([td]?)$/.exec(s);
  if (!m) return 0;
  const len = m[1].includes("/") ? m[1] : `${m[1]}/1`;
  return Math.max(0, LFO_SYNCS.indexOf(len + (m[2] === "t" ? "T" : m[2] === "d" ? "." : "")));
};
const ANALOG_WAVES = ["saw", "square", "triangle", "sine", "pulse", "saw", null];     // SAW SQR TRI SIN PWM SYNC SUB
const SUPER_WAVES = ["saw", "square", "triangle", "pulse", "saw", null];               // SAW SQR TRI PULSE SYNC MORPH

/** the portable layer, from the values that map clearly (null when nothing does) */
export function portableOf(j: PresetJson): Fm1Portable | null {
  const p = new Map(Object.entries(j.params).map(([k, v]) => [Number(k), v]));
  const has = (id: number) => p.has(id);
  const v = (id: number, d = 0) => p.get(id) ?? d;
  const out: Fm1Portable = {};
  const analog = j.engine === "ANALOG", superE = j.engine === "SUPER";
  // the voice
  if (has(SP.MONO)) out.voice = { mode: ["poly", "mono", "legato", "poly"][v(SP.MONO)] ?? "poly" };
  // the oscillator: ANALOG's and SUPER's wave, every engine's own pitch on it
  const waves = analog ? ANALOG_WAVES : superE ? SUPER_WAVES : null;
  const tune = v(130) * 12 + v(131), fine = v(132);
  if (waves && has(SP.E0) && waves[v(SP.E0)]) {
    const o: Fm1Osc = { wave: waves[v(SP.E0)]! };
    if (analog && v(SP.E0) === 5) o.sync = true;
    if (tune) o.tune_semi = tune;
    if (fine) o.fine_cents = fine;
    out.osc = [o];
  }
  if (analog && v(SP.E3) > 0) out.noise = { level_db: r3(20 * Math.log10(v(SP.E3) / 127)) };
  // the filter: ANALOG's and SUPER's own (TYPE, CUT, RES), else the channel's
  const ftypes = ["lowpass", "bandpass", "highpass"], chtypes = ["off", "lowpass", "highpass", "bandpass"];
  if ((analog || superE) && has(SP.E4)) {
    out.filter = { type: ftypes[v(SP.FTYPE)] ?? "lowpass", cutoff_hz: r3(cutHz(v(SP.E4))), resonance: r3(v(SP.E5) / 127) };
    if (analog && has(SP.E6)) out.filter.drive = r3(v(SP.E6) / 127);
    if (analog && has(SP.E7)) out.filter.keytrack = r3(v(SP.E7) / 127);
  } else if (has(SP.FLT) && v(SP.FLT) > 0)
    out.filter = { type: chtypes[v(SP.FLT)], cutoff_hz: r3(cutHz(v(SP.CUT, 127))), resonance: r3(v(SP.RES) / 127) };
  const env = (a: number, d: number, s: number, r: number): Fm1Env | undefined =>
    has(a) || has(d) || has(s) || has(r) ? { attack_s: r3(envS(v(a))), decay_s: r3(envS(v(d, 40))), sustain: r3(v(s, 127) / 127), release_s: r3(envS(v(r, 20))) } : undefined;
  out.amp_env = env(SP.ATK, SP.DEC, SP.SUS, SP.REL);
  if (!out.amp_env) delete out.amp_env;
  if (out.filter && v(SP.FENV)) {       // (FLT: the volume's envelope moves the cutoff)
    out.filter.env_semi = r3(v(SP.FENV) * STEP_SEMI);
    if (out.amp_env) out.filter_env = { ...out.amp_env };
  }
  // LFO 1: the two biggest of its depths, each its own entry (the standard's LFO has one target)
  const targets = ([[SP.LFO_PIT, "pitch"], [SP.LFO_FLT, "cutoff"], [SP.LFO_AMP, "amp"]] as const)
    .filter(([id]) => v(id)).sort((a, b) => Math.abs(v(b[0])) - Math.abs(v(a[0]))).slice(0, 2);
  if (targets.length) {
    const sync = LFO_SYNCS[v(SP.LFO_SYNC)] ?? "OFF", ss = sync === "OFF" ? null : stdSync(sync);
    const base: Fm1Lfo = {};
    const w = LFO_WAVES[v(SP.LFO_WAVE)];
    if (w) base.wave = w;
    if (sync === "OFF") base.rate_hz = r3(lfoHz(v(SP.LFO_RATE, 40), v(SP.LFO_RANGE) === 1));
    else if (ss) base.sync = ss;
    if (v(SP.LFO_DELAY)) base.delay_s = r3(lfoTimeMs(v(SP.LFO_DELAY)) / 1000);
    if (base.rate_hz !== undefined || base.sync)
      out.lfo = targets.map(([id, to]) => ({ ...base, to, depth: r3(Math.abs(v(id)) / 63), unit: "amount" }));
  }
  // velocity, from the mod slots
  const vel = (dst: string) => (j.mods ?? []).filter((m) => m.src === "VEL" && m.dst === dst && !m.via).reduce((a, m) => a + m.amt, 0);
  const va = vel("AMP"), vc = vel("CUT");
  if (va > 0 || vc > 0) {
    out.velocity = {};
    if (va > 0) out.velocity.to_amp = r3(clamp(va / 63, 0, 1));
    if (vc > 0) out.velocity.to_cutoff = r3(clamp(vc / 63, 0, 1));
  }
  const fx: Record<string, number> = {};
  for (const [id, k] of [[SP.DST, "drive"], [SP.CHO, "chorus"], [SP.DLY, "delay"], [SP.REV, "reverb"]] as const) if (v(id)) fx[k] = r3(v(id) / 127);
  if (Object.keys(fx).length) out.fx = fx;
  // (TRIM is left out: it matches a sound to the FM-1's own loudness, not a level another engine could use)
  if (v(SP.PAN)) out.pan = r3(clamp(v(SP.PAN) / 64, -1, 1));
  return Object.keys(out).length ? out : null;
}

/** a portable layer -> an ANALOG preset (its wave, filter, envelope, LFO, sends, pitch, level and pan) */
export function presetFromPortable(title: string, pt: Fm1Portable): PresetJson {
  const params: Record<string, number> = {};
  const set = (id: number, x: number) => { params[String(id)] = Math.round(x); };
  const o = pt.osc?.[0];
  const wave = o?.wave === "noise" ? 3 : o?.sync ? 5 : Math.max(0, ["saw", "square", "triangle", "sine", "pulse"].indexOf(o?.wave ?? "saw"));
  set(SP.E0, wave);
  set(SP.E3, o?.wave === "noise" ? 127 : pt.noise?.level_db !== undefined ? clamp(127 * 10 ** (pt.noise.level_db / 20), 0, 127) : 0);
  const f = pt.filter;
  const off = !f || f.type === "off";
  set(SP.FTYPE, f?.type === "bandpass" || f?.type === "notch" ? 1 : f?.type === "highpass" ? 2 : 0);
  set(SP.E4, off ? 127 : hzCut(f!.cutoff_hz ?? 16000));
  set(SP.E5, off ? 0 : clamp((f!.resonance ?? 0) * 127, 0, 127));
  set(SP.E6, clamp((f?.drive ?? 0) * 127, 0, 127));
  set(SP.E7, clamp((f?.keytrack ?? 0) * 127, 0, 127));
  set(SP.FENV, off ? 0 : clamp((f!.env_semi ?? 0) / STEP_SEMI, -64, 63));
  const e = pt.amp_env ?? {};
  set(SP.ATK, sEnv(e.attack_s ?? 0)); set(SP.DEC, sEnv(e.decay_s ?? 0.4)); set(SP.SUS, clamp((e.sustain ?? 1) * 127, 0, 127)); set(SP.REL, sEnv(e.release_s ?? 0.3));
  set(SP.MONO, ({ poly: 0, mono: 1, legato: 2 } as Record<string, number>)[pt.voice?.mode ?? "poly"] ?? 0);
  const tune = Math.round(o?.tune_semi ?? 0), oct = clamp(Math.trunc(tune / 12), -3, 3);
  set(130, oct); set(131, clamp(tune - oct * 12, -12, 12)); set(132, clamp(o?.fine_cents ?? 0, -50, 50));
  const lfo = pt.lfo ?? [];
  if (lfo.length) {
    const l = lfo[0];
    if (l.sync) set(SP.LFO_SYNC, fmSync(l.sync));
    else if (l.rate_hz) { const r = hzLfo(l.rate_hz); set(SP.LFO_RATE, r.rate); set(SP.LFO_RANGE, r.wide ? 1 : 0); }
    set(SP.LFO_WAVE, Math.max(0, ["sine", "triangle", "saw", "square", "random"].indexOf(l.wave ?? "sine")));
    if (l.delay_s) set(SP.LFO_DELAY, clamp(127 * Math.cbrt(Math.max(0, l.delay_s * 1000 - 1) / 4000), 0, 127));
    for (const x of lfo) {
      const id = ({ pitch: SP.LFO_PIT, cutoff: SP.LFO_FLT, amp: SP.LFO_AMP } as Record<string, number>)[x.to ?? ""];
      if (id !== undefined && x.depth !== undefined) set(id, clamp((x.unit === "amount" || !x.unit ? x.depth : x.depth / 24) * 63, -64, 63));
    }
  }
  const fx = pt.fx ?? {};
  set(SP.DST, clamp((fx.drive ?? 0) * 127, 0, 127)); set(SP.CHO, clamp((fx.chorus ?? 0) * 127, 0, 127));
  set(SP.DLY, clamp((fx.delay ?? 0) * 127, 0, 127)); set(SP.REV, clamp((fx.reverb ?? 0) * 127, 0, 127));
  set(SP.PAN, clamp((pt.pan ?? 0) * 64, -64, 63));
  if (pt.level_db !== undefined) set(133, clamp(pt.level_db * 2, -36, 120));
  const mods: PresetMod[] = [];
  if (pt.velocity?.to_amp) mods.push({ src: "VEL", dst: "AMP", amt: Math.round(clamp(pt.velocity.to_amp, 0, 1) * 63) });
  if (pt.velocity?.to_cutoff) mods.push({ src: "VEL", dst: "CUT", amt: Math.round(clamp(pt.velocity.to_cutoff, 0, 1) * 63) });
  return { format: "nullwave-preset", version: 1, name: title.slice(0, NAME_MAX), engine: "ANALOG", tags: [], params, mods };
}

// ------------------------------------------------------------------ preset -> sound
/** "SAND DERVISH" -> "Sand Dervish" (a name in capitals only; any other kept as it is) */
export const titleOf = (name: string): string =>
  /[a-z]/.test(name) || !/[A-Z]/.test(name) ? name.trim() : name.trim().toLowerCase().replace(/(^|[\s\-/+&.#])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
/** a tag as the standard has them: lower case, letters, digits, spaces and - */
const stdTag = (t: string): string => t.toLowerCase().replace(/[^a-z0-9 -]+/g, "-").replace(/^[^a-z0-9]+/, "").trim();

export interface ToSoundOpts { author?: string; license?: string; slot?: number; comment?: string }

/** a nullwave-preset -> an .fm1sound: native.nullwave (exact), classic for FM6, portable as far as it maps */
export function presetToSound(j: PresetJson, { author, license, slot, comment }: ToSoundOpts = {}): Fm1Sound {
  const keys = paramKeys(j.engine);
  const params: Record<string, Record<string, number>> = {}, ids: Record<string, number> = {};
  for (const [k, v] of Object.entries(j.params)) {
    const id = Number(k);
    if (isModId(id)) continue;
    const [g, n] = keys.byId.get(id) ?? ["other", k];
    (params[g] ??= {})[n] = v;
    ids[`${g}/${n}`] = id;
  }
  const native = { version: NATIVE_VERSION, preset: j.version || 1, name: j.name, engine: j.engine } as NativeNullwave;
  if (j.category) native.category = j.category;
  if (slot !== undefined) native.slot = slot;
  native.params = params;
  native.ids = ids;
  if (j.mods?.length) native.mods = j.mods.map((m) => ({ ...m }));
  if (j.fm6) native.fm6 = j.fm6;
  const out: Fm1Sound = { fm1sound: FM1SOUND_VERSION, title: titleOf(j.name) || "Untitled" };
  if (author) out.author = author;
  if (license) out.license = license;
  if (j.category) out.category = STD_CATEGORIES.includes(TO_STD[j.category] ?? j.category) ? TO_STD[j.category] ?? j.category : "other";
  const tags = [...new Set((j.tags ?? []).map(stdTag).filter(Boolean))];
  if (tags.length) out.tags = tags;
  if (comment) out.comment = comment;
  if (j.engine === "FM6" && j.fm6) {
    const v = (id: number) => j.params[String(id)] ?? 0;
    const pt = bakeMacros(decodeFm6(b64.dec(j.fm6)), { alg: v(SP.E0), fb: v(SP.E1), mlvl: v(SP.E2) });
    out.classic = { kind: "dx7-voice", syx: b64.enc(patchToVced({ ...pt, name: pt.name.trim() ? pt.name : j.name })) };
  }
  const portable = portableOf(j);
  if (portable) out.portable = portable;
  out.native = { [NATIVE_ID]: native as unknown as Record<string, unknown> };
  return out;
}

// ------------------------------------------------------------------ sound -> preset
/** an FM6 preset playing this patch as its own (SLOT OWN, ALG the patch's, the macros at rest) */
export function presetFromPatch(p: Fm6Patch, name = p.name): PresetJson {
  const params: Record<string, number> = {};
  [0, 0, 0, 0, 0, 0, 0, 8].forEach((x, k) => { params[String(SP.E0 + k)] = x; });   // ALG PAT, FB MLVL MRAT MEG VMOD DTUN 0, SLOT OWN
  return { format: "nullwave-preset", version: 1, name: name.trim().toUpperCase().slice(0, NAME_MAX) || "DX7 VOICE", engine: "FM6",
    tags: ["dx7"], params, mods: [], fm6: b64.enc(encodeFm6(p)) };
}

export type SoundLayer = "native" | "classic" | "portable";

/** a sound -> the preset the editor sends, and the layer it came from (slot: native.nullwave's user slot, 1..64) */
export function soundToPreset(s: Fm1Sound): { json: PresetJson; layer: SoundLayer; slot?: number } {
  const nw = s.native?.[NATIVE_ID] as Partial<NativeNullwave> | undefined;
  const tags = (s.tags ?? []).filter((t) => typeof t === "string");
  const category = (c?: string) => (c ? (FROM_STD[c] ?? c) : undefined);
  if (nw && typeof nw.engine === "string" && ENGINES.includes(nw.engine) && nw.params && typeof nw.params === "object") {
    const keys = paramKeys(nw.engine), ids = (nw.ids ?? {}) as Record<string, number>;
    const params: Record<string, number> = {};
    for (const [g, vals] of Object.entries(nw.params))
      for (const [n, v] of Object.entries(vals ?? {})) {
        const id = ids[`${g}/${n}`] ?? keys.byKey.get(`${g}/${n}`) ?? (g === "other" && /^\d+$/.test(n) ? Number(n) : undefined);
        if (id !== undefined && typeof v === "number" && Number.isFinite(v)) params[String(id)] = v;
      }
    const j: Record<string, unknown> = { format: "nullwave-preset", version: nw.preset ?? 1, name: nw.name ?? s.title, engine: nw.engine,
      tags, params, mods: nw.mods ?? [] };
    if (nw.fm6) j.fm6 = nw.fm6;
    const cat = nw.category ?? category(s.category);
    if (cat) j.category = cat;
    const json = parsePresetJson(JSON.stringify(j));
    return { json, layer: "native", slot: typeof nw.slot === "number" ? nw.slot : undefined };
  }
  if (s.classic && s.classic.kind === "dx7-voice" && typeof s.classic.syx === "string") {
    const [m] = parseSyx(b64.dec(s.classic.syx));
    const json = presetFromPatch(m.patches[0], s.title);
    const cat = category(s.category);
    if (cat) json.category = cat;
    if (tags.length) json.tags = tags;
    return { json, layer: "classic" };
  }
  if (s.portable && typeof s.portable === "object") {
    const json = presetFromPortable(s.title.toUpperCase(), s.portable);
    const cat = category(s.category);
    if (cat) json.category = cat;
    json.tags = tags;
    return { json, layer: "portable" };
  }
  throw new Fm1SoundError("a sound with no layer this editor plays (native nullwave, classic dx7-voice or portable)");
}

/** a .fm1sound.json's text -> a checked sound (the keys it does not know are kept, as the standard asks) */
export function parseSound(text: string): Fm1Sound {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new Fm1SoundError("not JSON"); }
  const s = o as Fm1Sound;
  if (!s || typeof s !== "object" || typeof s.fm1sound !== "number") throw new Fm1SoundError("not an FM-1 sound (no fm1sound)");
  if (s.fm1sound < 1) throw new Fm1SoundError(`fm1sound ${s.fm1sound}`);
  if (typeof s.title !== "string" || !s.title) throw new Fm1SoundError("a sound with no title");
  if (!s.classic && !s.portable && !(s.native && Object.keys(s.native).length)) throw new Fm1SoundError("a sound with no layer");
  return s;
}

/** a sound as its file: two spaces, the keys in the standard's order */
export const soundText = (s: Fm1Sound): string => JSON.stringify(s, null, 2) + "\n";

/** a file name for a sound: <slug>.fm1sound.json */
export const soundFileName = (title: string): string =>
  `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "untitled"}.fm1sound.json`;

