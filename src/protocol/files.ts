// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Henri David (the files client's way of reading and writing, from fm1-base web/companion)
// Copyright (C) 2026 nullwave contributors
// 0x61 files (fm1-base docs/COMPANION.md). Every request is op, u16 index, ...; every answer op, status, u16 index, ...
// Reads go by offset (any chunk again); a write is begin (size, CRC-32), the data in order, commit. A begin with the
// same index, size and CRC-32 while that write is under way answers where it stands, so a write cut short resumes.
import { Reader, u16, u32 } from "./bytes";
import { CMD } from "./commands";
import { crc32 } from "./frame";
import { WRITE_TIMEOUT, type Link } from "./link";

export const OP = { list: 0, read: 1, sum: 2, begin: 3, data: 4, commit: 5, delete: 6 } as const;
export const STATUS = ["ok", "busy (the FM-1 plays: stop it first)", "no such file", "not allowed", "out of range",
  "CRC-32 mismatch", "the flash refused", "out of order", "a malformed request", "an unknown operation"];
export const KINDS = ["other", "project", "preset", "sample", "bank", "pattern", "settings", "text", "log"];
export const F_READ = 1, F_WRITE = 2, F_DELETE = 4, F_PLAYING = 8;
export const READ_CHUNK = 256, WRITE_CHUNK = 512;

export interface FileInfo { index: number; name: string; kind: string; kindId: number; flags: number; size: number; room: number }

export class FileError extends Error {
  constructor(readonly status: number, what: string) { super(`${what}: ${STATUS[status] ?? `status ${status}`}`); }
  get busy(): boolean { return this.status === 1; }
}

// ------------------------------------------------------------------ requests
export const encodeList = (i: number): number[] => [OP.list, ...u16(i)];
export const encodeRead = (i: number, offset: number, n = READ_CHUNK): number[] => [OP.read, ...u16(i), ...u32(offset), ...u16(n)];
export const encodeSum = (i: number): number[] => [OP.sum, ...u16(i)];
export const encodeBegin = (i: number, size: number, crc: number): number[] => [OP.begin, ...u16(i), ...u32(size), ...u32(crc)];
export const encodeData = (i: number, offset: number, data: ArrayLike<number>): number[] =>
  [OP.data, ...u16(i), ...u32(offset), ...Array.from(data)];
export const encodeCommit = (i: number): number[] => [OP.commit, ...u16(i)];
export const encodeDelete = (i: number): number[] => [OP.delete, ...u16(i)];

// ------------------------------------------------------------------- answers
export interface Answer { op: number; status: number; index: number; r: Reader }
export function decodeAnswer(body: Uint8Array): Answer {
  const r = new Reader(body, "files");
  return { op: r.u8(), status: r.u8(), index: r.u16(), r };
}
/** list: count, and the file when it is there */
export function decodeList(body: Uint8Array): { count: number; status: number; file: FileInfo | null } {
  const a = decodeAnswer(body);
  const count = a.r.u16();
  if (a.status) return { count, status: a.status, file: null };
  const kindId = a.r.u8(), flags = a.r.u8(), size = a.r.u32(), room = a.r.u32(), name = a.r.cstr();
  return { count, status: 0, file: { index: a.index, name, kind: KINDS[kindId] ?? String(kindId), kindId, flags, size, room } };
}
export function decodeRead(body: Uint8Array): { status: number; offset: number; data: Uint8Array } {
  const a = decodeAnswer(body);
  if (a.status) return { status: a.status, offset: 0, data: new Uint8Array() };
  return { status: 0, offset: a.r.u32(), data: a.r.rest() };
}
export function decodeSum(body: Uint8Array): { status: number; size: number; crc: number } {
  const a = decodeAnswer(body);
  if (a.status) return { status: a.status, size: 0, crc: 0 };
  return { status: 0, size: a.r.u32(), crc: a.r.u32() };
}
/** begin, data: where to send from */
export function decodeNext(body: Uint8Array): { status: number; next: number } {
  const a = decodeAnswer(body);
  return { status: a.status, next: a.r.left >= 4 ? a.r.u32() : -1 };
}
export const decodeCommit = decodeSum;

// -------------------------------------------------------------------- client
export type Progress = (done: number, total: number) => void;

export class Files {
  constructor(private link: Link) {}

  private async op(op: number, index: number, body: number[], write = false): Promise<Uint8Array> {
    return this.link.request(CMD.FILES, body, {
      match: (a) => a[0] === op && (a[2] | (a[3] << 8)) === index,
      // a commit or a delete writes the flash: a longer wait, and never sent twice
      ...(op === OP.commit || op === OP.delete ? { timeout: WRITE_TIMEOUT, tries: 1 } : write ? { timeout: WRITE_TIMEOUT } : {}),
    });
  }

  async list(): Promise<FileInfo[]> {
    const out: FileInfo[] = [];
    for (let i = 0, count = 1; i < count; i++) {
      const l = decodeList(await this.op(OP.list, i, encodeList(i)));
      count = l.count;
      if (l.status || !l.file) break;
      out.push(l.file);
    }
    return out;
  }

  async sum(i: number): Promise<{ size: number; crc: number }> {
    const s = decodeSum(await this.op(OP.sum, i, encodeSum(i)));
    if (s.status) throw new FileError(s.status, "sum");
    return { size: s.size, crc: s.crc };
  }

  /** the whole file, checked against the FM-1's CRC-32 of it. `from`: bytes already read (a read resumed) */
  async read(i: number, onProgress?: Progress, from?: Uint8Array): Promise<Uint8Array> {
    const { size, crc } = await this.sum(i);
    const data = new Uint8Array(size);
    let at = 0;
    if (from && from.length <= size) { data.set(from); at = from.length; }
    while (at < size) {
      const r = decodeRead(await this.op(OP.read, i, encodeRead(i, at)));
      if (r.status) throw new FileError(r.status, `read at ${at}`);
      if (!r.data.length) throw new Error(`read at ${at}: nothing came`);
      if (r.offset === at) { data.set(r.data.subarray(0, size - at), at); at += Math.min(r.data.length, size - at); }
      onProgress?.(at, size);
    }
    if (crc32(data) !== crc) throw new Error("read: the CRC-32 differs from the FM-1's");
    return data;
  }

  /** the whole file: begin (resumes a write cut short), the data in order, commit. -> where it resumed (0: start) */
  async write(i: number, data: Uint8Array, onProgress?: Progress, chunk = WRITE_CHUNK): Promise<number> {
    const crc = crc32(data);
    let n = decodeNext(await this.op(OP.begin, i, encodeBegin(i, data.length, crc), true));
    if (n.status) throw new FileError(n.status, "begin");
    let next = n.next;
    const resumed = next;
    while (next < data.length) {
      n = decodeNext(await this.op(OP.data, i, encodeData(i, next, data.subarray(next, next + chunk)), true));
      if ((n.status && n.status !== 7) || n.next < 0) throw new FileError(n.status, `data at ${next}`);
      next = n.next;                     // (7, out of order: the FM-1 says where to go on from)
      onProgress?.(next, data.length);
    }
    const c = decodeCommit(await this.op(OP.commit, i, encodeCommit(i)));
    if (c.status) throw new FileError(c.status, "commit");
    return resumed;
  }

  async remove(i: number): Promise<void> {
    const a = decodeAnswer(await this.op(OP.delete, i, encodeDelete(i)));
    if (a.status) throw new FileError(a.status, "delete");
  }
}
