// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A sound's parameters by group and name, as nullwave fm1 0.1.5 lists them (0x62 info, for each engine): the table the
// FM-1 sounds standard's native block is written with, so a file names its values as the FM-1 shows them. Made from the
// host simulator's list; the ids are synth.h's SP_* numbers, kept from one release to the next. EXTRA: values a sound
// keeps that the list leaves out (the insert, the slicer, the arpeggiator, the voice's more), named as synth.c does.
// The mod slots (81..112) are not here: a preset carries them as its mods.

export const PARAM_TABLE_FIRMWARE = "0.1.5";
export type ParamRow = [id: number, group: string, name: string];

export const COMMON: ParamRow[] = [[14, "osc", "VCE"], [45, "osc", "GLIDE"], [15, "filter", "FILTER"], [16, "filter", "CUT"], [17, "filter", "RES"], [60, "filter", "FILT"], [2, "filter", "TYPE"], [0, "env", "ATK"], [11, "env", "DEC"], [12, "env", "SUS"], [1, "env", "REL"], [13, "env", "FLT"], [43, "env", "PIT"], [44, "env", "SHP"], [77, "env", "ATK"], [78, "env", "DEC"], [79, "env", "SUS"], [80, "env", "REL"], [32, "lfo", "RATE"], [33, "lfo", "WAVE"], [34, "lfo", "PHASE"], [35, "lfo", "FADE"], [36, "lfo", "SYNC"], [37, "lfo", "RETRIG"], [38, "lfo", "POL"], [39, "lfo", "PIT"], [40, "lfo", "CUT"], [41, "lfo", "SHP"], [42, "lfo", "AMP"], [21, "fx", "DST"], [22, "fx", "CHO"], [18, "fx", "DLY"], [19, "fx", "REV"], [20, "fx", "PAN"], [133, "fx", "TRIM"], [123, "lfo", "VOICE"], [124, "lfo", "DELAY"], [125, "lfo", "SLEW"], [126, "lfo", "RANGE"], [113, "lfo2", "L2 RATE"], [114, "lfo2", "L2 WAVE"], [115, "lfo2", "L2 PHS"], [116, "lfo2", "L2 FADE"], [117, "lfo2", "L2 SYNC"], [118, "lfo2", "L2 TRIG"], [119, "lfo2", "L2 POL"], [120, "lfo2", "L2 VOICE"], [121, "lfo2", "L2 DELAY"], [122, "lfo2", "L2 SMOOTH"], [127, "env", "CURVE"], [128, "env", "E2 CURVE"], [129, "env", "E2 LOOP"], [130, "osc", "OCT"], [131, "osc", "SEMI"], [132, "osc", "FINE"], [49, "osc", "DETUNE"], [50, "osc", "SPRD"]];
export const EXTRA: ParamRow[] = [[23, "insert", "INSRT"], [24, "insert", "A"], [25, "insert", "B"], [26, "insert", "C"], [27, "insert", "MIX"], [28, "slicer", "SLCR"], [29, "slicer", "PAT"], [30, "slicer", "RATE"], [31, "slicer", "DEPTH"], [46, "osc", "GLMOD"], [47, "osc", "PRIO"], [48, "osc", "ALLOC"], [51, "osc", "MUTE"], [52, "arp", "MODE"], [53, "arp", "RATE"], [54, "arp", "OCT"], [55, "arp", "GATE"], [56, "arp", "SWG"], [57, "arp", "PROB"], [58, "arp", "HOLD"], [59, "arp", "ORD"]];
export const ENGINE_VALUES: Record<string, ParamRow[]> = {
  ANALOG: [[3, "osc", "WAVE"], [4, "osc", "DTN"], [5, "osc", "MIX"], [6, "osc", "NOIS"], [7, "filter", "CUT"], [8, "filter", "RES"], [9, "filter", "DRV"], [10, "filter", "KTR"]],
  FM6: [[3, "osc", "ALG"], [4, "osc", "FB"], [5, "osc", "MLVL"], [6, "osc", "MRAT"], [7, "osc", "MEG"], [8, "osc", "VMOD"], [9, "osc", "DTUN"], [10, "osc", "SLOT"]],
  PHASE: [[3, "osc", "WAVE"], [4, "osc", "WAVE2"], [5, "osc", "DCW"], [6, "osc", "ENV"], [7, "osc", "DTN"], [8, "osc", "LINE"], [9, "osc", "SUB"], [10, "osc", "FOLD"]],
  LOFI: [[3, "osc", "CHIP"], [4, "osc", "WAVE"], [5, "osc", "DUTY"], [6, "osc", "CRSH"], [7, "osc", "SWP"], [8, "osc", "VIB"], [9, "osc", "ARP"], [10, "osc", "TONE"]],
  SAMPLE: [[3, "osc", "SET"], [4, "osc", "TUNE"], [5, "osc", "BITS"], [6, "osc", "LOOP"], [7, "osc", "CUT"], [8, "osc", "-"], [9, "osc", "DRV"], [10, "osc", "-"]],
  VOICE: [[3, "osc", "VOWL"], [4, "osc", "VOWL2"], [5, "osc", "TALK"], [6, "osc", "SHIFT"], [7, "osc", "BUZZ"], [8, "osc", "BRTH"], [9, "osc", "Q"], [10, "osc", "RAND"]],
  TRIO: [[3, "osc", "WAVE"], [4, "osc", "INT2"], [5, "osc", "INT3"], [6, "osc", "DTN"], [7, "osc", "MODE"], [8, "osc", "CUT"], [9, "osc", "RES"], [10, "osc", "PW"]],
  WHEEL: [[3, "osc", "REG"], [4, "osc", "SUB"], [5, "osc", "BODY"], [6, "osc", "TOP"], [7, "osc", "PERC"], [8, "osc", "CLICK"], [9, "osc", "DRV"], [10, "osc", "ROTR"]],
  GRAIN: [[3, "osc", "SRC"], [4, "osc", "POS"], [5, "osc", "SIZE"], [6, "osc", "DENS"], [7, "osc", "PTCH"], [8, "osc", "SPRD"], [9, "osc", "RAND"], [10, "osc", "TONE"]],
  PHYS: [[3, "osc", "MODEL"], [4, "osc", "STRC"], [5, "osc", "BRIT"], [6, "osc", "DAMP"], [7, "osc", "POS"], [8, "osc", "ACC"], [9, "osc", "BOW"], [10, "osc", "EXC"]],
  NOISE: [[3, "osc", "MODE"], [4, "osc", "COLR"], [5, "osc", "FREQ"], [6, "osc", "RES"], [7, "osc", "TRK"], [8, "osc", "DENS"], [9, "osc", "DRFT"], [10, "osc", "CRSH"]],
  SLICE: [[3, "osc", "SRC"], [4, "osc", "SLCS"], [5, "osc", "TUNE"], [6, "osc", "LEN"], [7, "osc", "RVRS"], [8, "osc", "TONE"], [9, "osc", "DRV"], [10, "osc", "CRSH"]],
  DRUM: [[3, "osc", "KIT"], [4, "osc", "TUNE"], [5, "osc", "DECAY"], [6, "osc", "TONE"], [7, "osc", "DRIVE"], [8, "osc", "CRUSH"], [9, "osc", "ACCENT"], [10, "osc", "LEVEL"]],
  SUPER: [[3, "osc", "WAVE"], [4, "osc", "DTN"], [5, "osc", "MIX"], [6, "osc", "SHAPE"], [7, "filter", "CUT"], [8, "filter", "RES"], [9, "filter", "DRIFT"], [10, "filter", "SUB"]],
};
