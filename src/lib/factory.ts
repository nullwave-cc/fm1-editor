// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1's own sounds: every engine's factory presets, as firmware 0.1.4 lists them (0x73 op 0, read from its
// emulator), so the Library shows them without an FM-1; a connected FM-1's own lists take their place. Each gets a
// category from its name (a small table), for the view by type. No DOM.
import { ENGINES } from "../protocol";

export const FACTORY_FIRMWARE = "0.1.4";
/** by engine (ENGINES' order): the factory presets' names, in their order */
export const FACTORY: string[][] = [
  ["SAW LEAD", "SOFT PAD", "SQR BASS", "PWM STR", "ACID", "SINE KEY", "RAVE", "SUB BASS", "PLUCK", "BRASS", "WIND", "STRINGS"],
  ["TINE EP", "BELL", "FM BASS", "BRASS", "PAD", "MARIMBA", "ORGAN", "PLUCK"],
  ["BRASS", "ORGAN", "STRING", "RESO", "BELL", "WIRE"],
  ["PULSE LD", "WAVE BASS", "ARP 8BIT", "WAVE LEAD", "STEP LEAD"],
  ["PIANO", "FLUTE", "SAX"],
  ["CHOIR AAH", "VOX LEAD", "WOW BASS", "WHISPER"],
  ["FAT BASS", "ARP LEAD", "SYNC LEAD", "RING BELL", "CHIP CHOIR"],
  ["FULL ORGAN", "JAZZ PERC", "GOSPEL", "SOFT FLUTE", "ROCK DRIVE"],
  ["CLOUD PAD", "GLITCH", "FROZEN", "SHIMMER"],
  ["BELL TREE", "MARIMBA", "PLUCK", "BOWED METAL", "KALIMBA", "HAND DRUM", "TOMS", "DRONE STRING", "HARP"],
  ["WIND", "RAIN", "ARCADE", "METAL"],
  ["CHOP", "STUTTER"],
  ["DRUM KIT", "DEEP KIT", "TIGHT KIT", "PERC KIT"],
  ["SUPERSAW", "HOOVER", "SQR PAD", "PWM PAD", "SYNC LEAD", "MORPH KEYS", "TRI BASS", "WOBBLE", "REESE", "DRIFT PAD"],
];
/** what a new song puts on channels 1-6 (synth.c DEF_ENG): each engine's first preset */
export const DEFAULT_CHANNELS: Array<{ engine: number; index: number }> = [0, 1, 4, 7, 2, 12].map((engine) => ({ engine, index: 0 }));

export interface FactorySound { engine: number; index: number; name: string; category: string }

// (first match wins: a name's words, then its engine)
const BY_NAME: Array<[RegExp, string]> = [
  [/BASS|WOBBLE|REESE/, "bass"], [/KIT|DRUM|TOMS|PERC KIT/, "drums"], [/ARP|STEP|CHOP|STUTTER/, "motion"],
  [/LEAD|\bLD\b|HOOVER|RAVE|SAX|FLUTE|VOX|BRASS|ACID|WOW/, "lead"],
  [/PAD|STR|CHOIR|CLOUD|FROZEN|SHIMMER|SWELL/, "pad"],
  [/EP|PIANO|ORGAN|KEY|MARIMBA|KALIMBA|HARP|PLUCK|BELL|GOSPEL|JAZZ|PERC|DRIVE/, "keys"],
  [/DRONE|BOWED|RESO|WIRE|WHISPER/, "texture"], [/WIND|RAIN|ARCADE|METAL|GLITCH/, "fx"],
];
export function factoryCategory(engine: number, name: string): string {
  for (const [re, c] of BY_NAME) if (re.test(name)) return c;
  return ENGINES[engine] === "DRUM" ? "drums" : ENGINES[engine] === "NOISE" ? "fx" : "keys";
}

/** every factory sound, by engine then index (lists: a connected FM-1's own, else FACTORY) */
export const factorySounds = (lists: string[][] = FACTORY): FactorySound[] =>
  lists.flatMap((l, engine) => l.map((name, index) => ({ engine, index, name, category: factoryCategory(engine, name) })));

/** a factory sound by engine name and preset name -> its place, or null */
export function findFactory(engine: string, name: string, lists: string[][] = FACTORY): { engine: number; index: number } | null {
  const e = ENGINES.indexOf(engine.toUpperCase());
  if (e < 0) return null;
  const i = (lists[e] ?? []).findIndex((n) => n.toUpperCase() === name.toUpperCase());
  return i < 0 ? null : { engine: e, index: i };
}
