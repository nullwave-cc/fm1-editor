// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Henri David (pack7, the frame and CRC-32, from fm1-base web/companion/companion.js)
// Copyright (C) 2026 nullwave contributors
// The update's SysEx framing, which the companion services and nullwave's own commands share
// (fm1-base docs/COMPANION.md, "On the wire"):
//   F0 pack7(00 59 cmd len24 body ~sum8(body)) F7
// pack7 carries 8-bit bytes in 7-bit MIDI data, low bits first. Numbers are little-endian.

export const MAX_SYSEX = 640;            // the most a computer may send between F0 and F7 (the FM-1's USB MIDI driver)

export function pack7(data: ArrayLike<number>): number[] {
  const out: number[] = [];
  let acc = 0, nb = 0;
  for (let i = 0; i < data.length; i++) {
    acc |= (data[i] & 0xff) << nb;
    nb += 8;
    while (nb >= 7) { out.push(acc & 0x7f); acc >>= 7; nb -= 7; }
  }
  if (nb) out.push(acc & 0x7f);
  return out;
}

export function unpack7(s: ArrayLike<number>): Uint8Array {
  const out: number[] = [];
  let acc = 0, nb = 0;
  for (let i = 0; i < s.length; i++) {
    acc |= (s[i] & 0x7f) << nb;
    nb += 7;
    while (nb >= 8) { out.push(acc & 0xff); acc >>= 8; nb -= 8; }
  }
  return Uint8Array.from(out);
}

/** ~(the body's bytes summed), 8 bits */
export function sum8(body: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < body.length; i++) s += body[i];
  return ~s & 0xff;
}

export function encodeFrame(cmd: number, body: ArrayLike<number> = []): Uint8Array {
  const n = body.length;
  const raw = [0x00, 0x59, cmd & 0xff, n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, ...Array.from(body), sum8(body)];
  return Uint8Array.from([0xf0, ...pack7(raw), 0xf7]);
}

export interface Frame { cmd: number; body: Uint8Array }

/** a whole SysEx message -> its frame, or null when it is not one of ours (other SysEx, a bad checksum, cut short) */
export function decodeFrame(msg: ArrayLike<number>): Frame | null {
  if (msg.length < 3 || msg[0] !== 0xf0 || msg[msg.length - 1] !== 0xf7) return null;
  const u = unpack7(Array.prototype.slice.call(msg, 1, msg.length - 1));
  if (u.length < 7 || u[0] !== 0 || u[1] !== 0x59) return null;
  const n = u[3] | (u[4] << 8) | (u[5] << 16);
  if (u.length < n + 7) return null;
  const body = u.slice(6, 6 + n);
  if (sum8(body) !== u[6 + n]) return null;
  return { cmd: u[2], body };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** zlib's CRC-32 */
export function crc32(bytes: ArrayLike<number>, c = 0): number {
  c = ~c >>> 0;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}
