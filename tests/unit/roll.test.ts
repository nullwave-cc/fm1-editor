// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The piano roll's arithmetic: a pattern's bars as one run of notes, edits, and back to bars.
import { describe, expect, it } from "vitest";
import { addNote, barNotes, fromBars, lenOf, moveNote, noteAt, pitchRange, removeNote, setNote, startOf, totalSteps, unitsOf } from "../../src/lib/roll";
import { timeOfDiv, type Bar } from "../../src/protocol";

const t16 = timeOfDiv(0);                    // 1/16: 24 ticks a step, 16 steps a 4/4 bar
const bar = (b: number, notes: Bar["notes"], bars = 2): Bar => ({ channel: 0, bar: b, bars, div: 0, time: t16, notes });
const n = (step: number, note: number, length = 4, offset = 0) => ({ step, offset, note, velocity: 100, length, flags: 0 });

describe("the piano roll", () => {
  const r0 = fromBars([bar(0, [n(0, 60), n(15, 64)]), bar(1, [n(2, 67, 8, 6)])]);
  it("puts every bar's notes on one line, in steps", () => {
    expect(r0.steps).toBe(16);
    expect(totalSteps(r0)).toBe(32);
    expect(r0.notes.map((x) => [x.bar, startOf(r0, x)])).toEqual([[0, 0], [0, 15], [1, 18.25]]);
    expect(lenOf(r0, r0.notes[2])).toBe(2);                     // (8 units of 6 ticks: 48 ticks, two 1/16s)
    expect(unitsOf(r0, 1)).toBe(4);
  });
  it("draws, finds, moves across a bar line, sets and takes away notes; each bar written back as it is", () => {
    const a = addNote(r0, 5, 62, 2, 90);
    expect(barNotes(a.roll, 0)).toContainEqual({ step: 5, offset: 0, note: 62, velocity: 90, length: 8, flags: 0 });
    expect(noteAt(a.roll, 6.5, 62)?.id).toBe(a.note.id);
    expect(noteAt(a.roll, 7.5, 62)).toBeUndefined();
    const m = moveNote(a.roll, r0.notes[1].id, 3, -2);           // (step 15 of bar 1 -> step 2 of bar 2, E4 -> D4)
    expect(m.bars.sort()).toEqual([0, 1]);
    expect(barNotes(m.roll, 1)).toContainEqual({ step: 2, offset: 0, note: 62, velocity: 100, length: 4, flags: 0 });
    expect(barNotes(m.roll, 0).map((x) => x.step)).toEqual([0, 5]);
    expect(moveNote(m.roll, r0.notes[0].id, -5, 100).roll.notes[0]).toMatchObject({ bar: 0, step: 0, note: 127 });   // (kept inside)
    const s = setNote(m.roll, r0.notes[2].id, { velocity: 300, length: 0 });
    expect(s.roll.notes.find((x) => x.id === r0.notes[2].id)).toMatchObject({ velocity: 127, length: 1, offset: 6 });
    const d = removeNote(s.roll, a.note.id);
    expect(d.bars).toEqual([0]);
    expect(barNotes(d.roll, 0)).toHaveLength(1);
  });
  it("shows two octaves at least, around the notes, from a C", () => {
    expect(pitchRange(fromBars([bar(0, [])]))).toEqual({ lo: 48, hi: 83 });
    const r = pitchRange(r0);
    expect(r.lo % 12).toBe(0);
    expect(r.lo).toBeLessThanOrEqual(53);
    expect(r.hi).toBeGreaterThanOrEqual(74);
    expect(r.hi - r.lo).toBeGreaterThanOrEqual(35);
  });
});
