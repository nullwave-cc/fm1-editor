// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Parameter ids and names the editor knows by heart (docs/EDITOR-PROTOCOL.md). Everything else (names, ranges,
// labels, groups) comes from the FM-1 itself (0x62), so a new engine or target shows without a new editor.
// Ids are synth.h's SP_* numbers, kept from one release to the next.

export const SP = {
  ATK: 0, REL: 1, FTYPE: 2, E0: 3, E1: 4, E2: 5, E3: 6, E4: 7, E5: 8, E6: 9, E7: 10, DEC: 11, SUS: 12,
  FENV: 13, MONO: 14, FLT: 15, CUT: 16, RES: 17, DLY: 18, REV: 19, PAN: 20, DST: 21, CHO: 22,
  LFO_RATE: 32, LFO_WAVE: 33, LFO_PHASE: 34, LFO_FADE: 35, LFO_SYNC: 36, LFO_TRIG: 37, LFO_POL: 38,
  LFO_PIT: 39, LFO_FLT: 40, LFO_SHP: 41, LFO_AMP: 42, PENV: 43, SENV: 44, GLIDE: 45, TFILT: 60,
  E2_ATK: 77, E2_DEC: 78, E2_SUS: 79, E2_REL: 80,
  M1_SRC: 81,
} as const;

export const ID_ENGINE = 1000;           // the engine, 0..13, read and set
export const ID_WAVEFORM = 1001;         // read only: the oscillator type now (WAVEFORMS)
export const ID_SHAPE_NOW = 1002;        // read only: the shape now, 0..127 (64 the middle), with its modulation

export const MOD_SLOTS = 4;
/** slot n's (0..3) SRC, DEST and AMT ids */
export const modIds = (n: number): [number, number, number] => {
  const s = SP.M1_SRC + 3 * n;
  return [s, s + 1, s + 2];
};
export const isModId = (id: number): boolean => id >= SP.M1_SRC && id < SP.M1_SRC + 3 * MOD_SLOTS;

export const ENGINES = ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS",
  "NOISE", "SLICE", "DRUM", "SUPER"];
export const ENGINE_FM6 = 1;

export const MOD_SOURCES = ["OFF", "ENV", "ENV2", "LFO", "VEL", "PRS", "RND"];
export const MOD_TARGETS = ["OFF", "CUT", "PIT", "SHP", "AMP", "PAN", "LFO"];
export const MOD_AMT_MIN = -64, MOD_AMT_MAX = 63;

/** WAVEFORM (1001) is an index into this list */
export const WAVEFORMS = ["SAW", "SQR", "TRI", "SIN", "PWM", "SYNC", "SUB", "SUPERSAW", "SUPERSQR", "SUPERTRI", "PULSE",
  "MORPH", "FM", "PD", "CHIP", "SAMPLE", "FORMANT", "TRIO", "ORGAN", "GRAIN", "MODAL", "NOISE", "SLICE", "KIT"];

/** the groups, in the order the FM-1 gives them (0x62 op 2) */
export const GROUPS = ["osc", "filter", "env", "lfo", "fx", "mod"];
