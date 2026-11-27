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
