// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The piano roll's arithmetic, no DOM: a pattern's bars (0x71 STEPS, a bar at a time) as one run of notes on a time
// line in steps, and back. A note's place: its bar, its step in the bar, its offset in ticks (-128..127); its length
// in units of 6 ticks (LEN_UNIT). Moving a note keeps its offset; crossing a bar line moves it into that bar.
import { LEN_UNIT, stepsInBar, type Bar, type Note, type Time } from "../protocol";

/** a note of the pattern: which bar holds it, and its id (stable while the roll is open) */
export interface RollNote extends Note { bar: number; id: number }

export interface Roll {
  time: Time;
  bars: number;
  steps: number;                         // steps in a bar
  notes: RollNote[];
}

let nextId = 1;

/** the pattern's bars, read one by one -> one roll */
export function fromBars(bars: Bar[]): Roll {
  const first = bars[0];
  const notes = bars.flatMap((b) => b.notes.map((n) => ({ ...n, bar: b.bar, id: nextId++ })));
  return { time: first.time, bars: first.bars, steps: stepsInBar(first.time), notes };
}

/** a bar's notes, for writing it (0x71 write) */
export const barNotes = (r: Roll, bar: number): Note[] =>
  r.notes.filter((n) => n.bar === bar).map(({ step, offset, note, velocity, length, flags }) => ({ step, offset, note, velocity, length, flags }));

/** where a note starts, in steps from the pattern's start (its offset a fraction of a step) */
export const startOf = (r: Roll, n: Note & { bar: number }): number => n.bar * r.steps + n.step + n.offset / r.time.stepTicks;
/** its length in steps */
export const lenOf = (r: Roll, n: Note): number => (n.length * LEN_UNIT) / r.time.stepTicks;
/** a length in steps -> in units of 6 ticks (1..255) */
export const unitsOf = (r: Roll, steps: number): number => Math.max(1, Math.min(255, Math.round((steps * r.time.stepTicks) / LEN_UNIT)));
export const totalSteps = (r: Roll): number => r.bars * r.steps;

/** a step of the pattern (0..total-1) -> its bar and its step in that bar */
export const place = (r: Roll, s: number): { bar: number; step: number } => {
  const t = Math.max(0, Math.min(totalSteps(r) - 1, s));
  return { bar: Math.floor(t / r.steps), step: t % r.steps };
};

/** a new note at step s (of the pattern) and pitch, len steps long -> the roll with it, and the note */
export function addNote(r: Roll, s: number, note: number, len: number, velocity = 100): { roll: Roll; note: RollNote } {
  const n: RollNote = { ...place(r, s), offset: 0, note: clampNote(note), velocity: clampVel(velocity), length: unitsOf(r, len), flags: 0, id: nextId++ };
  return { roll: { ...r, notes: [...r.notes, n] }, note: n };
}

/** a note moved by ds steps and dn semitones (kept inside the pattern and 0..127) -> the roll, and the bars it touched */
export function moveNote(r: Roll, id: number, ds: number, dn: number): { roll: Roll; bars: number[] } {
  const n = r.notes.find((x) => x.id === id);
  if (!n) return { roll: r, bars: [] };
  const at = place(r, n.bar * r.steps + n.step + ds);
  const m = { ...n, ...at, note: clampNote(n.note + dn) };
  return { roll: { ...r, notes: r.notes.map((x) => (x.id === id ? m : x)) }, bars: [...new Set([n.bar, m.bar])] };
}

export function setNote(r: Roll, id: number, p: Partial<Note>): { roll: Roll; bars: number[] } {
  const n = r.notes.find((x) => x.id === id);
  if (!n) return { roll: r, bars: [] };
  const m: RollNote = { ...n, ...p };
  m.note = clampNote(m.note); m.velocity = clampVel(m.velocity);
  m.length = Math.max(1, Math.min(255, Math.round(m.length)));
  m.offset = Math.max(-128, Math.min(127, Math.round(m.offset)));
  return { roll: { ...r, notes: r.notes.map((x) => (x.id === id ? m : x)) }, bars: [n.bar] };
}

export function removeNote(r: Roll, id: number): { roll: Roll; bars: number[] } {
  const n = r.notes.find((x) => x.id === id);
  return n ? { roll: { ...r, notes: r.notes.filter((x) => x.id !== id) }, bars: [n.bar] } : { roll: r, bars: [] };
}

/** the note under a point (steps from the start, a pitch), the last drawn first */
export function noteAt(r: Roll, s: number, note: number): RollNote | undefined {
  for (let k = r.notes.length - 1; k >= 0; k--) {
    const n = r.notes[k], a = startOf(r, n);
    if (n.note === note && s >= a && s < a + Math.max(lenOf(r, n), 0.25)) return n;
  }
  return undefined;
}

/** the rows to show: around the notes there are, two octaves at least (C3..B4 when there are none) */
export function pitchRange(r: Roll): { lo: number; hi: number } {
  if (!r.notes.length) return { lo: 48, hi: 83 };
  let lo = Math.min(...r.notes.map((n) => n.note)), hi = Math.max(...r.notes.map((n) => n.note));
  lo = Math.max(0, lo - 7); hi = Math.min(127, hi + 7);
  while (hi - lo < 35) { if (lo > 0) lo--; if (hi < 127 && hi - lo < 35) hi++; }
  return { lo: lo - (lo % 12), hi: Math.min(127, hi + (11 - (hi % 12))) };
}

const clampNote = (n: number) => Math.max(0, Math.min(127, Math.round(n)));
const clampVel = (v: number) => Math.max(1, Math.min(127, Math.round(v)));
