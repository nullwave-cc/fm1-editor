// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Little-endian numbers and NUL-terminated strings, as every companion and nullwave body carries them.

export const u8 = (v: number): number[] => [v & 0xff];
export const u16 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff];
export const u24 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff];
export const u32 = (v: number): number[] => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
export const i16 = (v: number): number[] => u16(v < 0 ? v + 0x10000 : v);
export const i32 = (v: number): number[] => u32(v >>> 0);

export const ascii = (s: string): number[] => Array.from(new TextEncoder().encode(s));
export const cstr = (s: string): number[] => [...ascii(s), 0];

export class ShortBody extends Error {
  constructor(what: string) { super(`${what}: the answer is too short`); }
}

/** reads a body front to back; every read past the end throws ShortBody */
export class Reader {
  at = 0;
  constructor(readonly b: Uint8Array, readonly what = "body") {}
  get left(): number { return this.b.length - this.at; }
  private need(n: number): void { if (this.at + n > this.b.length) throw new ShortBody(this.what); }
  u8(): number { this.need(1); return this.b[this.at++]; }
  i8(): number { const v = this.u8(); return v >= 0x80 ? v - 0x100 : v; }
  u16(): number { this.need(2); const v = this.b[this.at] | (this.b[this.at + 1] << 8); this.at += 2; return v; }
  i16(): number { const v = this.u16(); return v >= 0x8000 ? v - 0x10000 : v; }
  u32(): number {
    this.need(4);
    const b = this.b, o = this.at;
    this.at += 4;
    return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  }
  i32(): number { return this.u32() | 0; }
  bytes(n: number): Uint8Array { this.need(n); const v = this.b.slice(this.at, this.at + n); this.at += n; return v; }
  rest(): Uint8Array { const v = this.b.slice(this.at); this.at = this.b.length; return v; }
  /** a NUL-terminated string; one cut off at the body's end ends there */
  cstr(): string {
    let z = this.at;
    while (z < this.b.length && this.b[z]) z++;
    const s = new TextDecoder().decode(this.b.subarray(this.at, z));
    this.at = Math.min(z + 1, this.b.length);
    return s;
  }
}

export const hex = (b: ArrayLike<number>): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(" ");
export const fromHex = (s: string): Uint8Array =>
  Uint8Array.from(s.trim().split(/\s+/).filter(Boolean).map((x) => parseInt(x, 16)));
