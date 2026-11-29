// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A song as a file ("nullwave-song", version 1), and the whole of it sent to the FM-1 over the editor's own commands:
// the tempo, each channel's sound, its patterns' notes, the scenes and the song's sections. The FM-1 then has it as
// its current song (and keeps it in its song slot, as it keeps any change).
//
//   { "format": "nullwave-song", "version": 1, "name", "title", "description", "tempo": 40..240,
//     "channels": [{ "channel": 1..6, "sound": SOUND, "patterns": [{ "pattern": 1..16,
//                    "notes": [{ "step", "note", "velocity", "length", "offset"?, "flags"?, "bar"? }] }] }],
//     "scenes": [{ "scene": 1..16, "name"?, "patterns": [6 x 1..16], "mute"?: [channels], "solo"?: [channels],
//                  "levels"?: [6 x 0..127] }],
//     "song": { "end": "loop" | "stop", "sections": [{ "scene": 1..16, "bars"?: 0..64, "repeats"?: 1..16 }] } }
//
// SOUND: a nullwave-preset (its values in the file), or one by name: { "factory": { "engine": "ANALOG", "name":
// "SAW LEAD" } } (the FM-1's own sound, loaded as PRESETS does) or { "pack": "gunmetal", "name": "SCREAM GROWL" } (a
// soundbank pack's sound, as the pack has it).
// Patterns, scenes and channels count from 1, as the FM-1 shows them. A note's step and length are in the channel's
// pattern grid (a 1/16 by default: length in units of 6 ticks, so a 1/16 is 4); "bar" (from 0) places it in a pattern
// longer than a bar.
import type { Fm1 } from "./client";
import { CHANNELS } from "./follow";
import { ENGINES, ID_ENGINE } from "./ids";
import { parsePresetJson, type PresetJson } from "./preset";
import { END, KIND, MODE, SCENES, SONG_MAX, TR, type Note } from "./views";

export const SONG_FORMAT = "nullwave-song";
export const PATTERNS = 16;

export interface SongNote extends Note { bar: number }
export type SoundRef = { factory: { engine: string; name: string } } | { pack: string; name: string };
export interface SongChannel { channel: number; sound: PresetJson | null; ref: SoundRef | null; patterns: Array<{ pattern: number; notes: SongNote[] }> }
export interface SongScene { scene: number; name: string; patterns: number[]; mute: number; solo: number; levels: number[] }
export interface SongFile {
  name: string; title: string; description: string; tempo: number | null;
  channels: SongChannel[]; scenes: SongScene[]; end: number; sections: Array<{ scene: number; bars: number; repeats: number }>;
}

export class SongFileError extends Error {}

const int = (v: unknown, lo: number, hi: number, what: string, d?: number): number => {
  if (v === undefined && d !== undefined) return d;
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new SongFileError(`${what}: ${String(v)} (${lo}..${hi})`);
  return v;
};
const bits = (v: unknown, what: string): number => {
  if (v === undefined) return 0;
  if (!Array.isArray(v)) throw new SongFileError(`${what}: a list of channels`);
  return v.reduce((m: number, c) => m | (1 << (int(c, 1, CHANNELS, what) - 1)), 0);
};

/** a song file's text -> a checked SongFile (everything 0-based inside, as the commands take it) */
export function parseSongJson(text: string): SongFile {
  let j: unknown;
  try { j = JSON.parse(text); } catch { throw new SongFileError("not JSON"); }
  const o = j as Record<string, unknown>;
  if (!o || typeof o !== "object" || o.format !== SONG_FORMAT) throw new SongFileError("not a nullwave song (format)");
  if (typeof o.version !== "number" || o.version < 1) throw new SongFileError("no version");
  if (o.version > 1) throw new SongFileError(`song version ${o.version}: this editor reads version 1`);
  if (o.device !== undefined && o.device !== "fm1") throw new SongFileError(`a song for ${String(o.device)}, not the FM-1`);
  const tempo = o.tempo === undefined ? null : Number(o.tempo);
  if (tempo !== null && !(tempo >= 40 && tempo <= 240)) throw new SongFileError(`tempo ${String(o.tempo)}: 40..240`);
  const seen = new Set<number>();
  const channels = ((o.channels ?? []) as Array<Record<string, unknown>>).map((c, k) => {
    const ch = int(c?.channel, 1, CHANNELS, `channel ${k + 1}`) - 1;
    if (seen.has(ch)) throw new SongFileError(`channel ${ch + 1} twice`);
    seen.add(ch);
    let sound: PresetJson | null = null, ref: SoundRef | null = null;
    const so = c.sound as Record<string, unknown> | undefined;
    if (so && typeof so === "object" && so.factory !== undefined) {
      const f = so.factory as Record<string, unknown>;
      if (!f || typeof f.engine !== "string" || !ENGINES.includes(f.engine.toUpperCase()) || typeof f.name !== "string" || !f.name)
        throw new SongFileError(`channel ${ch + 1}'s sound: a factory sound needs an engine (${ENGINES.join(", ")}) and a name`);
      ref = { factory: { engine: f.engine.toUpperCase(), name: f.name.toUpperCase() } };
    } else if (so && typeof so === "object" && so.pack !== undefined) {
      if (typeof so.pack !== "string" || typeof so.name !== "string" || !so.name) throw new SongFileError(`channel ${ch + 1}'s sound: a pack sound needs the pack's name and the sound's`);
      ref = { pack: so.pack, name: so.name.toUpperCase() };
    } else if (so !== undefined) {
      try { sound = parsePresetJson(JSON.stringify(so)); } catch (e) { throw new SongFileError(`channel ${ch + 1}'s sound: ${(e as Error).message}`); }
    }
    const pats = new Set<number>();
    const patterns = ((c.patterns ?? []) as Array<Record<string, unknown>>).map((p) => {
      const pattern = int(p?.pattern, 1, PATTERNS, `channel ${ch + 1} pattern`) - 1;
      if (pats.has(pattern)) throw new SongFileError(`channel ${ch + 1}: pattern ${pattern + 1} twice`);
      pats.add(pattern);
      const notes = ((p.notes ?? []) as Array<Record<string, unknown>>).map((n, i) => {
        const w = `channel ${ch + 1} P${pattern + 1} note ${i + 1}`;
        return { bar: int(n.bar, 0, 7, `${w} bar`, 0), step: int(n.step, 0, 255, `${w} step`), offset: int(n.offset, -128, 127, `${w} offset`, 0),
          note: int(n.note, 0, 127, `${w} note`), velocity: int(n.velocity, 1, 127, `${w} velocity`, 100), length: int(n.length, 1, 255, `${w} length`, 4),
          flags: int(n.flags, 0, 255, `${w} flags`, 0) };
      });
      return { pattern, notes };
    });
    return { channel: ch, sound, ref, patterns };
  }).sort((a, b) => a.channel - b.channel);
  const scs = new Set<number>();
  const scenes = ((o.scenes ?? []) as Array<Record<string, unknown>>).map((s, k) => {
    const scene = int(s?.scene, 1, SCENES, `scene ${k + 1}`) - 1;
    if (scs.has(scene)) throw new SongFileError(`scene ${scene + 1} twice`);
    scs.add(scene);
    const pats = s.patterns as unknown[];
    if (!Array.isArray(pats) || pats.length !== CHANNELS) throw new SongFileError(`scene ${scene + 1}: a pattern for each of the six channels`);
    const levels = s.levels === undefined ? new Array(CHANNELS).fill(100) : (s.levels as unknown[]).map((l) => int(l, 0, 127, `scene ${scene + 1} level`));
    if (levels.length !== CHANNELS) throw new SongFileError(`scene ${scene + 1}: six levels`);
    return { scene, name: typeof s.name === "string" ? s.name : "", patterns: pats.map((p) => int(p, 1, PATTERNS, `scene ${scene + 1} pattern`) - 1),
      mute: bits(s.mute, `scene ${scene + 1} mute`), solo: bits(s.solo, `scene ${scene + 1} solo`), levels };
  });
  const sg = (o.song ?? {}) as Record<string, unknown>;
  const sections = ((sg.sections ?? []) as Array<Record<string, unknown>>).map((x, k) => ({
    scene: int(x?.scene, 1, SCENES, `section ${k + 1} scene`) - 1, bars: int(x.bars, 0, 64, `section ${k + 1} bars`, 0),
    repeats: int(x.repeats, 1, 16, `section ${k + 1} repeats`, 1) }));
  if (sections.length > SONG_MAX) throw new SongFileError(`${sections.length} sections: ${SONG_MAX} at most`);
  const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
  return { name: str(o.name), title: str(o.title, str(o.name, "untitled")), description: str(o.description), tempo, channels, scenes,
    end: sg.end === "stop" ? END.STOP : END.LOOP, sections };
}

/** what a song file sends, counted: for the confirm and the progress */
export function songSteps(s: SongFile): number {
  const pats = new Set(s.channels.flatMap((c) => c.patterns.map((p) => p.pattern)));
  return 1 + s.channels.filter((c) => c.sound || c.ref).length + pats.size + s.channels.reduce((n, c) => n + c.patterns.length, 0) + s.scenes.length + 2;
}

/** the whole song sent (the FM-1 stopped): the tempo; each sound on its channel (the channel selected with FOCUS,
 *  the preset played there); for each pattern number, the scene playing now pointed at it and launched (stopped: at
 *  once), then each channel's notes written bar by bar; the scenes; the sections, SONG mode, the first section's
 *  scene launched; the focus cleared. Any failure stops there and says where. */
export interface SendSongOpts {
  log?: (text: string) => void;
  progress?: (done: number, total: number) => void;
  /** a soundbank pack's sound by the pack's name and the sound's (for { "pack": ... } sounds) */
  packSound?: (pack: string, name: string) => PresetJson | undefined;
}
export async function sendSong(fm1: Fm1, s: SongFile, { log = () => undefined, progress = () => undefined, packSound }: SendSongOpts = {}): Promise<void> {
  const total = songSteps(s);
  let done = 0;
  const step = (what: string) => { log(what); progress(++done, total); };
  const st = await fm1.views.state();
  if (st.transport & TR.PLAYING) throw new SongFileError("the FM-1 is playing: stop it first");
  const at = async <T>(what: string, fn: () => Promise<T>): Promise<T> => {
    try { return await fn(); } catch (e) { throw new SongFileError(`stopped at ${what}: ${(e as Error).message}`); }
  };
  if (s.tempo !== null) await at("the tempo", () => fm1.views.tempo(s.tempo!));
  step(`tempo ${s.tempo ?? "as it is"}`);
  for (const c of s.channels) {
    if (c.ref && "factory" in c.ref) {           // (the FM-1's own: loaded as PRESETS does)
      const f = c.ref.factory, e = ENGINES.indexOf(f.engine);
      await at(`channel ${c.channel + 1}'s sound`, async () => {
        const i = (await fm1.views.factory(e)).findIndex((p) => p.name.toUpperCase() === f.name);
        if (i < 0) throw new Error(`this FM-1 has no ${f.engine} sound ${f.name}`);
        await fm1.views.load(c.channel, KIND.FACTORY, e, i);
      });
      step(`channel ${c.channel + 1}: ${f.engine} ${f.name}`);
      continue;
    }
    let sound = c.sound;
    if (c.ref && "pack" in c.ref) {
      const r = c.ref;
      sound = packSound?.(r.pack, r.name) ?? null;
      if (!sound) throw new SongFileError(`stopped at channel ${c.channel + 1}'s sound: no ${r.name} in the pack ${r.pack} (is the soundbank reachable?)`);
    }
    if (!sound) continue;
    const snd = sound;
    await at(`channel ${c.channel + 1}'s sound`, async () => {
      if (!(await fm1.follow.focus({ channel: c.channel, title: "SONG", ids: [ID_ENGINE] }))) throw new Error("the FM-1 refused to select the channel");
      await fm1.sendPreset(snd, { store: false });
    });
    step(`channel ${c.channel + 1}: ${snd.name}`);
  }
  const scenes = await at("reading the scenes", () => fm1.views.scenes());
  const here = st.scene, keep = scenes[here];
  const pats = [...new Set(s.channels.flatMap((c) => c.patterns.map((p) => p.pattern)))].sort((a, b) => a - b);
  for (const p of pats) {
    const patterns = keep.patterns.map((q, ch) => (s.channels.find((c) => c.channel === ch)?.patterns.some((x) => x.pattern === p) ? p : q));
    await at(`pattern ${p + 1}`, async () => {
      await fm1.views.writeScene(here, { patterns, mute: keep.mute, solo: keep.solo, levels: keep.levels });
      await fm1.views.launch(here);
    });
    step(`pattern ${p + 1}`);
    for (const c of s.channels) {
      const pat = c.patterns.find((x) => x.pattern === p);
      if (!pat) continue;
      await at(`channel ${c.channel + 1} P${p + 1}`, async () => {
        const first = await fm1.views.readBar(c.channel, 0);
        const bars = Math.max(1, ...pat.notes.map((n) => n.bar + 1));
        if (bars > first.bars) throw new Error(`its notes need ${bars} bars, the pattern has ${first.bars} (set its length on the FM-1)`);
        for (let b = 0; b < first.bars; b++)
          await fm1.views.writeBar(c.channel, b, pat.notes.filter((n) => n.bar === b).map(({ bar: _, ...n }) => n));
      });
      step(`channel ${c.channel + 1} P${p + 1}: ${pat.notes.length} notes`);
    }
  }
  if (!s.scenes.some((x) => x.scene === here))       // (the scene used to reach the patterns, as it was)
    await at("putting the scene back", () => fm1.views.writeScene(here, keep));
  for (const sc of s.scenes) {
    await at(`scene ${sc.scene + 1}`, () => fm1.views.writeScene(sc.scene, sc));
    step(`scene ${sc.scene + 1}${sc.name ? ` (${sc.name})` : ""}`);
  }
  await at("the song", () => fm1.views.writeSong({ end: s.end, steps: s.sections }));
  if (s.sections.length) {
    await at("SONG mode", () => fm1.views.mode(MODE.SONG));
    await at("the first scene", () => fm1.views.launch(s.sections[0].scene));
  }
  step(`the song: ${s.sections.length} sections`);
  await fm1.follow.focus({ channel: st.channel, title: "", ids: [] }).catch(() => false);
  step("done");
}
