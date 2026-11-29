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
  // editor_mod 2: slots 5..8 (93..104), each slot's VIA (105..112), LFO 2, LFO 1's more, the envelopes' curves
  M5_SRC: 93, M1_VIA: 105,
  L2_RATE: 113, L2_WAVE: 114, L2_PHASE: 115, L2_FADE: 116, L2_SYNC: 117, L2_TRIG: 118, L2_POL: 119, L2_VOICE: 120,
  L2_DELAY: 121, L2_SLEW: 122,
  LFO_VOICE: 123, LFO_DELAY: 124, LFO_SLEW: 125, LFO_RANGE: 126,
  ENV_CURVE: 127, E2_CURVE: 128, E2_LOOP: 129,
} as const;

export const ID_ENGINE = 1000;           // the engine, 0..13, read and set
export const ID_WAVEFORM = 1001;         // read only: the oscillator type now (WAVEFORMS)
export const ID_SHAPE_NOW = 1002;        // read only: the shape now, 0..127 (64 the middle), with its modulation

/** the slots in all (editor_mod 2); a firmware without editor_mod has the first four */
export const MOD_SLOTS = 8;
export const MOD_SLOTS_OLD = 4;
/** slot n's (0..7) SRC, DEST and AMT ids: 1..4 at 81.., 5..8 at 93.. (VIA came after all of them: viaId) */
export const modIds = (n: number): [number, number, number] => {
  const s = n < MOD_SLOTS_OLD ? SP.M1_SRC + 3 * n : SP.M5_SRC + 3 * (n - MOD_SLOTS_OLD);
  return [s, s + 1, s + 2];
};
/** slot n's (0..7) VIA id */
export const viaId = (n: number): number => SP.M1_VIA + n;
/** slot n's four ids: SRC, DEST, AMT, VIA */
export const slotIds = (n: number): [number, number, number, number] => [...modIds(n), viaId(n)];
/** an id of a mod slot (SRC, DEST, AMT or VIA), not a sound's value */
export const isModId = (id: number): boolean => id >= SP.M1_SRC && id < SP.M1_VIA + MOD_SLOTS;
/** the slot (0..7) and field (0 SRC, 1 DEST, 2 AMT, 3 VIA) an id is, or null */
export function slotOf(id: number): { slot: number; field: number } | null {
  if (id >= SP.M1_VIA && id < SP.M1_VIA + MOD_SLOTS) return { slot: id - SP.M1_VIA, field: 3 };
  if (id >= SP.M1_SRC && id < SP.M5_SRC) return { slot: Math.floor((id - SP.M1_SRC) / 3), field: (id - SP.M1_SRC) % 3 };
  if (id >= SP.M5_SRC && id < SP.M1_VIA) return { slot: 4 + Math.floor((id - SP.M5_SRC) / 3), field: (id - SP.M5_SRC) % 3 };
  return null;
}

export const ENGINES = ["ANALOG", "FM6", "PHASE", "LOFI", "SAMPLE", "VOICE", "TRIO", "WHEEL", "GRAIN", "PHYS",
  "NOISE", "SLICE", "DRUM", "SUPER"];
export const ENGINE_FM6 = 1;

/** the sources and targets by value, as the preset JSON names them (the FM-1's own labels come from 0x62) */
export const MOD_SOURCES = ["OFF", "ENV", "ENV2", "LFO", "VEL", "PRS", "RND", "LFO2", "MW", "KEY"];
export const MOD_TARGETS = ["OFF", "CUT", "PIT", "SHP", "AMP", "PAN", "LFO", "LFO2", "L1RT", "L2RT", "FINE", "RES",
  "DRIVE", "DLY", "REV", "GLD", "E1", "E2", "E3", "E4", "E5", "E6", "E7", "E8"];
export const MOD_VIAS = ["OFF", "VEL", "PRS", "MW"];
/** other names a preset may use for a target (the FM-1's labels since 0.1.4) */
export const MOD_TARGET_ALIASES: Record<string, string> = { GLIDE: "GLD" };
/** what a firmware without editor_mod has: the first seven of each */
export const MOD_SOURCES_OLD = 7, MOD_TARGETS_OLD = 7;
export const MOD_AMT_MIN = -64, MOD_AMT_MAX = 63;
/** E1..E8 (16..23) move the engine's own values, EDIT 1 then EDIT 2: ids 3..10 */
export const MT_E1 = 16;
export const engineValueId = (dst: number): number | null => (dst >= MT_E1 && dst < MT_E1 + 8 ? SP.E0 + dst - MT_E1 : null);

/** a source's value by name (the JSON's), -1 when unknown */
export const sourceIndex = (name: string): number => MOD_SOURCES.indexOf(name.toUpperCase());
export const targetIndex = (name: string): number => {
  const n = name.toUpperCase();
  return MOD_TARGETS.indexOf(MOD_TARGET_ALIASES[n] ?? n);
};
export const viaIndex = (name: string): number => MOD_VIAS.indexOf(name.toUpperCase());

/** WAVEFORM (1001) is an index into this list */
export const WAVEFORMS = ["SAW", "SQR", "TRI", "SIN", "PWM", "SYNC", "SUB", "SUPERSAW", "SUPERSQR", "SUPERTRI", "PULSE",
  "MORPH", "FM", "PD", "CHIP", "SAMPLE", "FORMANT", "TRIO", "ORGAN", "GRAIN", "MODAL", "NOISE", "SLICE", "KIT"];

/** the groups, in the order the editor shows them (the FM-1 gives lfo2, index 10, after its own settings) */
export const GROUPS = ["osc", "filter", "env", "lfo", "lfo2", "fx", "mod"];

// ------------------------------------------------------------------ rates and times (docs/EDITOR-PROTOCOL.md)
/** an LFO's RATE in Hz: NORM 0.05 x 2^(v/14), WIDE 0.01 x 2^(v/8.92) */
export const lfoHz = (v: number, wide: boolean): number => (wide ? 0.01 * 2 ** (v / 8.92) : 0.05 * 2 ** (v / 14));
/** DELAY and FADE in ms: 0 none, else 1 + 4000 (v/127)^3 */
export const lfoTimeMs = (v: number): number => (v <= 0 ? 0 : 1 + 4000 * (v / 127) ** 3);
/** SLEW's time constant in ms: 0 none, else 0.73 (1 + 0.03 v^2) */
export const slewMs = (v: number): number => (v <= 0 ? 0 : 0.73 * (1 + 0.03 * v * v));
export const hzText = (hz: number): string => (hz >= 100 ? `${hz.toFixed(0)} Hz` : hz >= 10 ? `${hz.toFixed(1)} Hz` : hz >= 1 ? `${hz.toFixed(2)} Hz` : `${hz.toFixed(3)} Hz`);
export const msText = (ms: number): string => (ms <= 0 ? "OFF" : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : ms >= 100 ? `${ms.toFixed(0)} ms` : `${ms.toFixed(1)} ms`);
