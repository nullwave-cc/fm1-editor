// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Sound packs (the soundbank's packs/fm1-*/sounds.json): a pack's JSON checked, the plan of which user slot gets
// which sound (and which channel loads which slot), and the whole pack sent to the FM-1.
//
//   { "format": "nullwave-pack", "version": 1, "name", "title", "description", "first_slot": 1..32,
//     "channels": [{ "channel": 1..6, "role": "BASS", "sound": 0 }], "sounds": [nullwave-preset, ...] }
//
// first_slot and the channels count from 1, as the FM-1 shows them; a channel's sound is an index into sounds. A
// sound may name its own user slot ("slot": 1..32, every sound then, no two the same): the soundbank's packs do, so
// the FM-1's user slots go by type across the packs (USER 1-3 the basses, 4-6 the motion sounds, ...). Without
// them, the sounds follow one another from first_slot (or the start asked for).
import type { Fm1 } from "./client";
import type { Fm1PackJson } from "./fm1pack";
import type { Fm1Sound } from "./fm1sound";
import { CHANNELS } from "./follow";
import { deviceName, parsePresetJson, USER_SLOTS, type DevicePreset, type PresetJson } from "./preset";
import { KIND, TR, type UserSlot } from "./views";

export const PACK_FORMAT = "nullwave-pack";
export const PACK_VERSION = 1;

/** the order a pack's sounds are shown in, by what they are for (every nullwave pack: its first six a band for
 *  channels 1-6, then a texture, a second bass or a drone, a hit and an effect) */
export const CATEGORIES = ["bass", "motion", "lead", "keys", "pad", "drums", "texture", "drone", "hit", "fx"];

/** a pack's sounds by category, in CATEGORIES' order (a category no one knows, or none: "other", last); each
 *  sound keeps its index (its slot) */
export function soundsByCategory(p: Pack): Array<{ category: string; sounds: number[] }> {
  const rank = (c: string) => { const i = CATEGORIES.indexOf(c); return i < 0 ? CATEGORIES.length : i; };
  const groups = new Map<string, number[]>();
  p.sounds.forEach((s, i) => {
    const c = s.category && CATEGORIES.includes(s.category) ? s.category : "other";
    groups.set(c, [...(groups.get(c) ?? []), i]);
  });
  return [...groups].sort((a, b) => rank(a[0]) - rank(b[0])).map(([category, sounds]) => ({ category, sounds }));
}

export interface PackChannel { channel: number; role: string; sound: number }
export interface Pack {
  format: typeof PACK_FORMAT;
  version: number;
  name: string;
  title: string;
  description: string;
  firstSlot: number;                     // 1..32
  slots: number[] | null;                // each sound's own user slot, 0..31 (null: one after another from firstSlot)
  channels: PackChannel[];               // channel 1..6
  sounds: PresetJson[];
  /** read from the FM-1 sounds standard (fm1pack.ts): its pack.json, its sounds as they were and its licence, so it
   *  is written back as it came */
  std?: { pack: Fm1PackJson; sounds: Fm1Sound[]; licence?: string };
}

export class PackError extends Error {}

/** a pack file's text -> a checked Pack: every sound through parsePresetJson, the slots and channels in range */
export function parsePackJson(text: string): Pack {
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new PackError("not JSON"); }
  const o = j as Record<string, unknown>;
  if (!o || typeof o !== "object" || o.format !== PACK_FORMAT) throw new PackError("not a nullwave sound pack (format)");
  if (typeof o.version !== "number" || o.version < 1) throw new PackError("no version");
  if (o.version > PACK_VERSION) throw new PackError(`pack version ${o.version}: this editor reads version ${PACK_VERSION}`);
  if (o.device !== undefined && o.device !== "fm1") throw new PackError(`a pack for ${String(o.device)}, not the FM-1`);
  if (!Array.isArray(o.sounds) || !o.sounds.length) throw new PackError("no sounds");
  const sounds = o.sounds.map((s, i) => {
    try { return parsePresetJson(JSON.stringify(s)); } catch (e) { throw new PackError(`sound ${i + 1}: ${(e as Error).message}`); }
  });
  const first = o.first_slot ?? 1;
  if (typeof first !== "number" || !Number.isInteger(first) || first < 1 || first > USER_SLOTS)
    throw new PackError(`first_slot ${String(first)}: 1..${USER_SLOTS}`);
  const own = (o.sounds as Array<Record<string, unknown>>).map((x) => x?.slot);
  let slots: number[] | null = null;
  if (own.some((x) => x !== undefined)) {
    slots = own.map((x, i) => {
      if (typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > USER_SLOTS) throw new PackError(`sound ${i + 1}: slot ${String(x)}: 1..${USER_SLOTS}, on every sound`);
      return x - 1;
    });
    const dup = slots.find((x, i) => slots!.indexOf(x) !== i);
    if (dup !== undefined) throw new PackError(`USER ${dup + 1} twice`);
  } else if (first - 1 + sounds.length > USER_SLOTS)
    throw new PackError(`${sounds.length} sounds from USER ${first} go past USER ${USER_SLOTS}`);
  const channels: PackChannel[] = [];
  if (o.channels !== undefined && !Array.isArray(o.channels)) throw new PackError("channels: a list");
  for (const c of (o.channels ?? []) as Array<Record<string, unknown>>) {
    const ch = c?.channel, snd = c?.sound;
    if (typeof ch !== "number" || !Number.isInteger(ch) || ch < 1 || ch > CHANNELS) throw new PackError(`channel ${String(ch)}: 1..${CHANNELS}`);
    if (channels.some((x) => x.channel === ch)) throw new PackError(`channel ${ch} twice`);
    if (typeof snd !== "number" || !Number.isInteger(snd) || snd < 0 || snd >= sounds.length) throw new PackError(`channel ${ch}: no sound ${String(snd)}`);
    channels.push({ channel: ch, role: typeof c.role === "string" ? c.role : "", sound: snd });
  }
  channels.sort((a, b) => a.channel - b.channel);
  const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
  return { format: PACK_FORMAT, version: PACK_VERSION, name: str(o.name), title: str(o.title, str(o.name, "untitled")),
    description: str(o.description), firstSlot: first, slots, channels, sounds };
}

/** a Pack -> its JSON again (as the soundbank keeps it) */
export function packToJson(p: Pack): string {
  return JSON.stringify({ format: PACK_FORMAT, version: PACK_VERSION, name: p.name, title: p.title, description: p.description,
    device: "fm1", first_slot: p.firstSlot, channels: p.channels,
    sounds: p.slots ? p.sounds.map((s, i) => ({ ...s, slot: p.slots![i] + 1 })) : p.sounds }, null, 2) + "\n";
}

export interface PlanSlot { slot: number; sound: number; json: PresetJson }          // slot 0..31
export interface PlanChannel { channel: number; slot: number; sound: number; role: string }   // channel 0..5
export interface PackPlan { slots: PlanSlot[]; channels: PlanChannel[] }

/** which user slot gets which sound (each its own, when the pack names them; else from start, 1-based, by default
 *  the pack's first_slot), and with channels: which channel loads which slot. only: the sounds picked (their indexes);
 *  each keeps its own slot, and a channel whose sound is not picked is left as it is */
export function planPack(p: Pack, { start = p.firstSlot, channels = true, only }: { start?: number; channels?: boolean; only?: Iterable<number> } = {}): PackPlan {
  if (!p.slots && (!Number.isInteger(start) || start < 1 || start - 1 + p.sounds.length > USER_SLOTS))
    throw new PackError(`${p.sounds.length} sounds don't fit from USER ${start}: USER ${USER_SLOTS - p.sounds.length + 1} at most`);
  const pick = only === undefined ? null : new Set(only);
  const slotOf = (i: number) => slotOfSound(p, i, start);
  const slots = p.sounds.map((json, sound) => ({ slot: slotOf(sound), sound, json })).filter((s) => !pick || pick.has(s.sound));
  if (!slots.length) throw new PackError("no sounds picked");
  return {
    slots,
    channels: channels ? p.channels.filter((c) => !pick || pick.has(c.sound))
      .map((c) => ({ channel: c.channel - 1, slot: slotOf(c.sound), sound: c.sound, role: c.role })) : [],
  };
}

/** a sound's user slot, 0..31: its own, or start (1-based) + its index */
export const slotOfSound = (p: Pack, i: number, start = p.firstSlot): number => p.slots ? p.slots[i] : start - 1 + i;

/** sounds picked in several packs, one plan: each sound to its own slot (its pack's start + its index, or its own
 *  slot). Two sounds for one slot are refused (PackError names them). With channels, each channel 1-6 gets one of the
 *  picked sounds made for it (its role in their packs): the one `choose` names for it (null: the channel stays as it
 *  is), else the first by user slot. Channels no picked sound is made for stay as they are */
export interface PackPick { pack: Pack; start?: number; only?: Iterable<number> }
/** a sound that can go onto a channel: id `pack name:sound index` */
export interface ChannelOption { id: string; pack: Pack; sound: number; slot: number; name: string }
export interface ChannelChoice { channel: number; role: string; options: ChannelOption[] }

const normPicks = (picks: PackPick[]) => picks
  .map((p) => ({ ...p, only: p.only === undefined ? undefined : [...p.only] }))
  .filter((p) => p.only === undefined || p.only.length);

/** for each channel, the picked sounds made for it, by user slot (the first is the one used unless chosen otherwise) */
export function channelChoices(picks: PackPick[]): ChannelChoice[] {
  const out = new Map<number, ChannelChoice>();
  for (const p of normPicks(picks)) {
    const plan = planPack(p.pack, { start: p.start, channels: true, only: p.only });
    for (const c of plan.channels) {
      const ch = out.get(c.channel) ?? { channel: c.channel, role: c.role, options: [] };
      ch.options.push({ id: `${p.pack.name}:${c.sound}`, pack: p.pack, sound: c.sound, slot: c.slot, name: p.pack.sounds[c.sound].name });
      out.set(c.channel, ch);
    }
  }
  for (const ch of out.values()) ch.options.sort((a, b) => a.slot - b.slot);
  return [...out.values()].sort((a, b) => a.channel - b.channel);
}

export function planPacks(picks: PackPick[], { channels = true, choose }: { channels?: boolean; choose?: Map<number, string | null> } = {}): PackPlan {
  const plans = normPicks(picks).map((p) => ({ pack: p.pack, plan: planPack(p.pack, { start: p.start, channels: false, only: p.only }) }));
  if (!plans.length) throw new PackError("no sounds picked");
  const slots = new Map<number, string>();
  const out: PackPlan = { slots: [], channels: [] };
  for (const { pack, plan } of plans)
    for (const x of plan.slots) {
      const who = `${x.json.name} (${pack.title})`;
      if (slots.has(x.slot)) throw new PackError(`USER ${x.slot + 1}: both ${slots.get(x.slot)} and ${who}: pick one, or start a pack elsewhere`);
      slots.set(x.slot, who);
      out.slots.push(x);
    }
  if (channels)
    for (const ch of channelChoices(picks)) {
      const want = choose?.has(ch.channel) ? choose.get(ch.channel) : ch.options[0].id;
      const o = want === null ? undefined : ch.options.find((x) => x.id === want) ?? ch.options[0];
      if (o) out.channels.push({ channel: ch.channel, slot: o.slot, sound: o.sound, role: ch.role });
    }
  out.slots.sort((a, b) => a.slot - b.slot);
  return out;
}

/** a search over the packs: every word of q in the sound's name, tags, category or engine, or the pack's title */
export function matchSound(pack: Pack, i: number, q: string): boolean {
  const s = pack.sounds[i];
  const hay = [s.name, ...(s.tags ?? []), s.category ?? "", s.engine, pack.title, pack.name].join(" ").toLowerCase();
  return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

/** the slots a plan writes that hold something now -> "USER 3 NAME" each */
export const overwritten = (plan: PackPlan, user: UserSlot[]): UserSlot[] =>
  plan.slots.flatMap((s) => user.filter((u) => u.slot === s.slot && u.used));

/** the 32 user slots, as the FM-1 lists them (0x73, sixteen at a time) */
export async function readUserSlots(fm1: Fm1): Promise<UserSlot[]> {
  return [...await fm1.views.user(0, 16), ...await fm1.views.user(16, 16)];
}

export class PackSendError extends Error {
  constructor(readonly slot: number | null, what: string) { super(what); }
}

export interface SendPackOpts {
  log?: (text: string) => void;
  progress?: (done: number, total: number) => void;
}

/** the plan sent: the FM-1 stopped, the selected channel's sound remembered, each sound kept in its slot (each plays
 *  on the selected channel on its way), the remembered sound back on the selected channel (played, not kept), then
 *  the channels' slots loaded. Any failure stops there: PackSendError names the slot. */
export async function sendPack(fm1: Fm1, plan: PackPlan, { log = () => undefined, progress = () => undefined }: SendPackOpts = {}): Promise<void> {
  const total = plan.slots.length + 1 + plan.channels.length;
  let done = 0;
  const step = () => progress(++done, total);
  const st = await fm1.views.state();
  if (st.transport & TR.PLAYING) throw new PackSendError(null, "the FM-1 is playing: stop it first");
  let kept: DevicePreset;
  try { kept = await fm1.readPreset(); } catch (e) { throw new PackSendError(null, `reading channel ${st.channel + 1}'s sound: ${(e as Error).message}`); }
  log(`remembered channel ${st.channel + 1}'s sound (${kept.name || "unnamed"})`);
  progress(0, total);
  for (const s of plan.slots) {
    try { await fm1.sendPreset(s.json, { store: true, slot: s.slot }); }
    catch (e) { throw new PackSendError(s.slot, `stopped at USER ${s.slot + 1} (${s.json.name}): ${(e as Error).message}`); }
    log(`USER ${s.slot + 1}: ${s.json.name}`);
    step();
  }
  // the FM-1 keeps a sound in a slot only while stopped (else it says STOP FIRST): the names checked
  const now = await readUserSlots(fm1);
  for (const s of plan.slots) {
    const u = now.find((x) => x.slot === s.slot);
    if (!u?.used || (s.json.name.trim() && u.name.trim() !== deviceName(s.json.name).trim()))
      throw new PackSendError(s.slot, `stopped at USER ${s.slot + 1}: the FM-1 did not keep ${s.json.name} (was it started meanwhile?)`);
  }
  try { await fm1.sendPreset(kept, { store: false }); }
  catch (e) { throw new PackSendError(null, `putting channel ${st.channel + 1}'s sound back: ${(e as Error).message}`); }
  log(`channel ${st.channel + 1}'s sound back`);
  step();
  for (const c of plan.channels) {
    try { await fm1.views.load(c.channel, KIND.USER, 0, c.slot); }
    catch (e) { throw new PackSendError(c.slot, `stopped loading USER ${c.slot + 1} on channel ${c.channel + 1}: ${(e as Error).message}`); }
    log(`channel ${c.channel + 1}${c.role ? ` (${c.role})` : ""}: USER ${c.slot + 1} ${plan.slots.find((s) => s.slot === c.slot)?.json.name ?? ""}`);
    step();
  }
}
