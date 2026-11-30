// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// DX7 SysEx and FM6's own patch (fm1 app/eng_fm6.c fm6_patch_t, 96 bytes): a single voice (VCED, 163 bytes) and a
// 32-voice bank (VMEM, 4104 bytes), both ways. The FM-1 reads them as fm6_from_vced and fm6_from_vmem do; the fields
// FM6 has no use for (keyboard scaling, the pitch envelope, the LFO, the transpose) are written neutral: no scaling,
// the pitch envelope flat (rates 99, levels 50), the LFO off, the transpose at C3 (24).
//
// fm6_patch_t: name[10], alg (0..31), fb (0..7), then OP1..OP6, 14 bytes each: rates[4], levels[4] (0..99), level
// (0..99), coarse (0..31), fine (0..99), mode (0 ratio, 1 fixed), detune (0..14, 7 none), velocity (0..7).

export const FM6_PATCH_BYTES = 96;
export const VCED_BYTES = 163, VCED_DATA = 155;
export const VMEM_BYTES = 4104, VMEM_DATA = 4096, VMEM_VOICES = 32;
const OP_AT = 12, OP_BYTES = 14;

export class Dx7Error extends Error {}

export interface Fm6Op { r: number[]; l: number[]; level: number; coarse: number; fine: number; mode: number; detune: number; vel: number }
export interface Fm6Patch { name: string; alg: number; fb: number; op: Fm6Op[] }   // op[0] is OP1

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.round(v)));
const nameChars = (s: string): number[] =>
  Array.from({ length: 10 }, (_, k) => { const c = s.charCodeAt(k); return c >= 32 && c < 127 ? c : 32; });

/** the DX7's carriers for each algorithm (bit o: OP o+1), as eng_fm6.c's FM6_ALG has them */
export const ALG_CARRIERS = [0x05, 0x05, 0x09, 0x09, 0x15, 0x15, 0x05, 0x05, 0x05, 0x09, 0x09, 0x05, 0x05, 0x05, 0x05,
  0x01, 0x01, 0x01, 0x19, 0x0b, 0x1b, 0x1d, 0x1b, 0x1f, 0x1f, 0x0b, 0x0b, 0x25, 0x17, 0x27, 0x1f, 0x3f];

export function decodeFm6(b: Uint8Array): Fm6Patch {
  if (b.length !== FM6_PATCH_BYTES) throw new Dx7Error(`an FM6 patch is ${FM6_PATCH_BYTES} bytes`);
  const name = String.fromCharCode(...b.subarray(0, 10)).replace(/\0.*$/s, "");
  const op = Array.from({ length: 6 }, (_, o) => {
    const s = b.subarray(OP_AT + o * OP_BYTES);
    return { r: [...s.subarray(0, 4)], l: [...s.subarray(4, 8)], level: s[8], coarse: s[9], fine: s[10], mode: s[11], detune: s[12], vel: s[13] };
  });
  return { name, alg: b[10], fb: b[11], op };
}

export function encodeFm6(p: Fm6Patch): Uint8Array {
  const b = new Uint8Array(FM6_PATCH_BYTES);
  const n = Array.from(p.name.slice(0, 10), (c) => c.charCodeAt(0) & 0x7f);
  b.set(n, 0);
  b[10] = clamp(p.alg, 0, 31);
  b[11] = clamp(p.fb, 0, 7);
  p.op.forEach((op, o) => {
    const at = OP_AT + o * OP_BYTES;
    for (let k = 0; k < 4; k++) { b[at + k] = clamp(op.r[k], 0, 99); b[at + 4 + k] = clamp(op.l[k], 0, 99); }
    b.set([clamp(op.level, 0, 99), clamp(op.coarse, 0, 31), clamp(op.fine, 0, 99), op.mode & 1, clamp(op.detune, 0, 14), clamp(op.vel, 0, 7)], at + 8);
  });
  return b;
}

/** FM6's macros on top of the patch (EDIT 1's ALG, FB and MLVL), baked in as the engine plays them (eng_fm6.c): ALG
 *  0 the patch's, else 1..32; FB added to the patch's; MLVL added to every modulator's level. MRAT, MEG, VMOD and DTUN
 *  have no DX7 field and are left out */
export function bakeMacros(p: Fm6Patch, { alg = 0, fb = 0, mlvl = 0 }: { alg?: number; fb?: number; mlvl?: number }): Fm6Patch {
  const a = alg > 0 ? clamp(alg, 1, 32) - 1 : p.alg % 32, car = ALG_CARRIERS[a], m = clamp(mlvl, -50, 50);
  return { ...p, alg: a, fb: clamp(p.fb + fb, 0, 7), op: p.op.map((op, o) => (car >> o) & 1 ? { ...op } : { ...op, level: clamp(op.level + m, 0, 99) }) };
}

const checksum = (d: ArrayLike<number>): number => { let s = 0; for (let i = 0; i < d.length; i++) s += d[i]; return (128 - (s & 0x7f)) & 0x7f; };

/** a patch -> the 155 bytes of a DX7 single voice (OP6 first) */
export function patchToVcedData(p: Fm6Patch): Uint8Array {
  const d = new Uint8Array(VCED_DATA);
  for (let o = 0; o < 6; o++) {
    const op = p.op[o], at = (5 - o) * 21;
    for (let k = 0; k < 4; k++) { d[at + k] = clamp(op.r[k], 0, 99); d[at + 4 + k] = clamp(op.l[k], 0, 99); }
    d.set([39, 0, 0, 0, 0, 0, 0, clamp(op.vel, 0, 7), clamp(op.level, 0, 99), op.mode & 1, clamp(op.coarse, 0, 31), clamp(op.fine, 0, 99), clamp(op.detune, 0, 14)], at + 8);
  }
  d.set([99, 99, 99, 99, 50, 50, 50, 50, clamp(p.alg, 0, 31), clamp(p.fb, 0, 7), 1, 35, 0, 0, 0, 0, 0, 0, 24], 126);
  d.set(nameChars(p.name), 145);
  return d;
}

/** the 155 bytes of a DX7 single voice -> a patch, as fm6_from_vced reads it */
export function vcedDataToPatch(d: ArrayLike<number>): Fm6Patch {
  const c99 = (v: number) => (v > 99 ? 99 : v);
  const op = Array.from({ length: 6 }, (_, o) => {
    const at = (5 - o) * 21;
    return { r: [0, 1, 2, 3].map((k) => c99(d[at + k])), l: [0, 1, 2, 3].map((k) => c99(d[at + 4 + k])), vel: d[at + 15] & 7,
      level: c99(d[at + 16]), mode: d[at + 17] & 1, coarse: d[at + 18] & 31, fine: c99(d[at + 19]), detune: Math.min(14, d[at + 20]) };
  });
  const name = Array.from({ length: 10 }, (_, k) => { const c = d[145 + k]; return String.fromCharCode(c >= 32 && c < 127 ? c : 32); }).join("");
  return { name, alg: d[134] & 31, fb: d[135] & 7, op };
}

/** a patch -> a whole DX7 single voice dump, F0 43 0n 00 01 1B .. checksum F7 (n: the MIDI channel, 0..15) */
export function patchToVced(p: Fm6Patch, channel = 0): Uint8Array {
  const d = patchToVcedData(p);
  return Uint8Array.from([0xf0, 0x43, channel & 15, 0x00, 0x01, 0x1b, ...d, checksum(d), 0xf7]);
}

/** a patch -> its packed voice in a 32-voice bank (128 bytes) */
export function patchToVmemVoice(p: Fm6Patch): Uint8Array {
  const v = new Uint8Array(128);
  for (let o = 0; o < 6; o++) {
    const op = p.op[o], at = (5 - o) * 17;
    for (let k = 0; k < 4; k++) { v[at + k] = clamp(op.r[k], 0, 99); v[at + 4 + k] = clamp(op.l[k], 0, 99); }
    v.set([39, 0, 0, 0, clamp(op.detune, 0, 14) << 3, clamp(op.vel, 0, 7) << 2, clamp(op.level, 0, 99), (clamp(op.coarse, 0, 31) << 1) | (op.mode & 1), clamp(op.fine, 0, 99)], at + 8);
  }
  v.set([99, 99, 99, 99, 50, 50, 50, 50, clamp(p.alg, 0, 31), (1 << 3) | clamp(p.fb, 0, 7), 35, 0, 0, 0, 0, 24], 102);
  v.set(nameChars(p.name), 118);
  return v;
}

/** a packed voice -> a patch, as fm6_from_vmem reads it */
export function vmemVoiceToPatch(v: ArrayLike<number>): Fm6Patch {
  const c99 = (x: number) => (x > 99 ? 99 : x);
  const op = Array.from({ length: 6 }, (_, o) => {
    const at = (5 - o) * 17;
    return { r: [0, 1, 2, 3].map((k) => c99(v[at + k])), l: [0, 1, 2, 3].map((k) => c99(v[at + 4 + k])), vel: (v[at + 13] >> 2) & 7,
      level: c99(v[at + 14]), mode: v[at + 15] & 1, coarse: (v[at + 15] >> 1) & 31, fine: c99(v[at + 16]), detune: Math.min(14, (v[at + 12] >> 3) & 15) };
  });
  const name = Array.from({ length: 10 }, (_, k) => { const c = v[118 + k]; return String.fromCharCode(c >= 32 && c < 127 ? c : 32); }).join("");
  return { name, alg: v[110] & 31, fb: v[111] & 7, op };
}

/** the DX7's own INIT VOICE: OP1 alone at full level, algorithm 1 (a bank's empty places) */
export const initVoice = (): Fm6Patch => ({ name: "INIT VOICE", alg: 0, fb: 0,
  op: Array.from({ length: 6 }, (_, o) => ({ r: [99, 99, 99, 99], l: [99, 99, 99, 0], level: o === 0 ? 99 : 0, coarse: 1, fine: 0, mode: 0, detune: 7, vel: 0 })) });

/** up to 32 patches -> a DX7 32-voice bank dump, F0 43 0n 09 20 00 .. checksum F7; the places left: INIT VOICE */
export function patchesToVmem(ps: Fm6Patch[], channel = 0): Uint8Array {
  if (ps.length > VMEM_VOICES) throw new Dx7Error(`a bank holds ${VMEM_VOICES} voices`);
  const d = new Uint8Array(VMEM_DATA);
  for (let i = 0; i < VMEM_VOICES; i++) d.set(patchToVmemVoice(ps[i] ?? initVoice()), i * 128);
  return Uint8Array.from([0xf0, 0x43, channel & 15, 0x09, 0x20, 0x00, ...d, checksum(d), 0xf7]);
}

export type SyxKind = "dx7-voice" | "dx7-bank";
export interface SyxMessage { kind: SyxKind; patches: Fm6Patch[] }

/** a .syx file's bytes -> its DX7 voices and banks (other messages are skipped; a bad checksum is refused) */
export function parseSyx(b: Uint8Array): SyxMessage[] {
  const out: SyxMessage[] = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== 0xf0) continue;
    const end = b.indexOf(0xf7, i);
    if (end < 0) break;
    const m = b.subarray(i, end + 1);
    i = end;
    if (m[1] !== 0x43 || (m[2] & 0xf0) !== 0) continue;
    if (m.length === VCED_BYTES && m[3] === 0x00 && m[4] === 0x01 && m[5] === 0x1b) {
      const d = m.subarray(6, 6 + VCED_DATA);
      if (checksum(d) !== m[6 + VCED_DATA]) throw new Dx7Error("a DX7 voice whose checksum does not match");
      out.push({ kind: "dx7-voice", patches: [vcedDataToPatch(d)] });
    } else if (m.length === VMEM_BYTES && m[3] === 0x09 && m[4] === 0x20 && m[5] === 0x00) {
      const d = m.subarray(6, 6 + VMEM_DATA);
      if (checksum(d) !== m[6 + VMEM_DATA]) throw new Dx7Error("a DX7 bank whose checksum does not match");
      out.push({ kind: "dx7-bank", patches: Array.from({ length: VMEM_VOICES }, (_, k) => vmemVoiceToPatch(d.subarray(k * 128, k * 128 + 128))) });
    }
  }
  if (!out.length) throw new Dx7Error("no DX7 voice or bank in it");
  return out;
}

/** a voice or bank dump's checksum right (the check the FM-1 and every DX7 make) */
export function syxChecksumOk(m: Uint8Array): boolean {
  const n = m.length === VCED_BYTES ? VCED_DATA : m.length === VMEM_BYTES ? VMEM_DATA : -1;
  return n > 0 && m[0] === 0xf0 && m[m.length - 1] === 0xf7 && checksum(m.subarray(6, 6 + n)) === m[6 + n];
}
