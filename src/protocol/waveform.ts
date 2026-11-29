// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// One cycle of the oscillator, from WAVEFORM (1001) and SHAPE NOW (1002), as docs/EDITOR-PROTOCOL.md
// ("Waveform hints") describes it. No DOM: points a page, or another app, draws as it likes.
import { WAVEFORMS } from "./ids";

export interface Wave {
  name: string;
  /** y (-1..1) at n + 1 evenly spaced x in 0..1, or null for a type with no fixed cycle (FM on) */
  points: number[] | null;
  /** fainter copies (a SUPER stack), each offset in x */
  stack: number;
}

const saw = (x: number) => 1 - 2 * x;
const sqr = (x: number) => (x < 0.5 ? 1 : -1);
const tri = (x: number) => (x < 0.25 ? 4 * x : x < 0.75 ? 2 - 4 * x : 4 * x - 4);
const sin = (x: number) => Math.sin(2 * Math.PI * x);
const frac = (x: number) => x - Math.floor(x);

/** y at x for the waveform `w` (an index into WAVEFORMS) with shape s (0..1); null when it has no fixed cycle */
export function waveAt(w: number, s: number, x: number): number | null {
  switch (WAVEFORMS[w]) {
    case "SAW": case "SUPERSAW": return saw(x);
    case "SQR": case "SUPERSQR": return sqr(x);
    case "TRI": case "SUPERTRI": return tri(x);
    case "SIN": return sin(x);
    case "PWM": case "PULSE": return x < 0.05 + 0.9 * s ? 1 : -1;
    case "SYNC": return saw(frac(x * (1 + 3 * s)));
    case "SUB": return 0.65 * saw(x) + 0.35 * sqr(x);   // (a saw over its square sub, drawn on one cycle)
    case "MORPH":
      if (s <= 0.5) { const t = s / 0.5; return (1 - t) * saw(x) + t * sqr(x); }
      { const t = (s - 0.5) / 0.5; return (1 - t) * sqr(x) + t * tri(x); }
    default: return null;
  }
}

/** a whole cycle: `n` segments (n + 1 points). shapeNow is SHAPE NOW, 0..127 */
export function wave(w: number, shapeNow: number, n = 128): Wave {
  const name = WAVEFORMS[w] ?? `WAVE ${w}`;
  const s = Math.max(0, Math.min(127, shapeNow)) / 127;
  if (waveAt(w, s, 0) === null) return { name, points: null, stack: 0 };
  const points: number[] = [];
  for (let i = 0; i <= n; i++) points.push(waveAt(w, s, i / n) as number);
  return { name, points, stack: name.startsWith("SUPER") ? 6 : 0 };
}

// ------------------------------------------------------------------ CHIP (LOFI)
/** LOFI's CHIP (EDIT 1): how many levels its output has (4BIT, 4B/2, 8BIT, 1BIT, STEP) */
export const CHIP_LEVELS = [16, 8, 256, 2, 4];
/** a fixed 32-step table, standing in for WRAM's wave (a sine with a harmonic, as a chip's wave RAM holds) */
const WRAM = Array.from({ length: 32 }, (_, i) => 0.75 * Math.sin((2 * Math.PI * i) / 32) + 0.25 * Math.sin((6 * Math.PI * i) / 32));
/** one cycle of LOFI's oscillator: WAVE (EDIT 2: PLS, TRI, SAW, NOIS, WRAM) at CHIP's resolution, the pulse's width
 *  from DUTY (the shape, 0..1). `n` segments (n + 1 points), y in -1..1 */
export function chipWave(waveIx: number, chipIx: number, duty: number, n = 128): Wave {
  const levels = CHIP_LEVELS[chipIx] ?? 16;
  const q = (y: number) => {               // (the output held to the chip's levels)
    if (levels <= 2) return y >= 0 ? 1 : -1;
    const k = Math.round(((y + 1) / 2) * (levels - 1));
    return (k / (levels - 1)) * 2 - 1;
  };
  const at = (x: number): number => {
    switch (waveIx) {
      case 0: return x < 0.05 + 0.9 * duty ? 1 : -1;                       // PLS
      case 1: return q(-tri((x + 0.75) % 1));                              // TRI (a chip's stepped triangle)
      case 2: return q(2 * x - 1);                                         // SAW
      case 3: { const k = Math.floor(x * 24); const r = Math.sin(k * 12.9898 + 4.1) * 43758.5453; return q((r - Math.floor(r)) * 2 - 1); }   // NOIS
      case 4: return q(WRAM[Math.min(31, Math.floor(x * 32))]);            // WRAM
      default: return 0;
    }
  };
  const names = ["PULSE", "TRI", "SAW", "NOISE", "WAVE RAM"];
  const points: number[] = [];
  for (let i = 0; i <= n; i++) points.push(at(i / n));
  return { name: `CHIP ${names[waveIx] ?? ""}`.trim(), points, stack: 0 };
}
