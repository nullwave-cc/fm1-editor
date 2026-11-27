// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Henri David (the parameters client's shape, from fm1-base web/companion)
// Copyright (C) 2026 nullwave contributors
// 0x62 parameters (fm1-base docs/COMPANION.md). Every request is op, ...; every answer op, status, ...
// The parameters are the FM-1's selected channel's: names, ranges and labels follow its engine, so the list is read
// again after the engine (1000) or the channel changes. While watched, the FM-1 sends op 6 (changed) by itself; a
// watch ends after 10 s without a request, so Params keeps it with watch 1 every few seconds.
import { i32, Reader, u16, u8 } from "./bytes";
import { CMD } from "./commands";
import type { Frame } from "./frame";
import type { Link } from "./link";

export const PQ = { info: 0, labels: 1, group: 2, get: 3, set: 4, watch: 5, changed: 6 } as const;
export const PF_READONLY = 1;
export const GET_MAX = 32;
export const WATCH_KEEP_MS = 4000;

export interface Param {
  index: number;
  id: number;
  type: "number" | "enum";
  group: string;
  groupIndex: number;
  flags: number;
  min: number;
  max: number;
  def: number;
  name: string;
  unit: string;
  labels: string[];
  readonly: boolean;
}

export class ParamError extends Error {
  constructor(readonly status: number, what: string) { super(`${what}: status ${status}`); }
}

// ------------------------------------------------------------------ requests
export const encodeInfo = (i: number): number[] => [PQ.info, ...u16(i)];
export const encodeLabels = (i: number, from: number): number[] => [PQ.labels, ...u16(i), ...u16(from)];
export const encodeGroup = (g: number): number[] => [PQ.group, ...u8(g)];
export const encodeGet = (ids: number[]): number[] => {
  if (ids.length > GET_MAX) throw new RangeError(`get: ${GET_MAX} ids at most`);
  return [PQ.get, ...ids.flatMap(u16)];
};
export const encodeSet = (id: number, value: number): number[] => [PQ.set, ...u16(id), ...i32(value)];
export const encodeWatch = (on: boolean): number[] => [PQ.watch, on ? 1 : 0];

// ------------------------------------------------------------------- answers
const head = (body: Uint8Array) => { const r = new Reader(body, "parameters"); return { op: r.u8(), status: r.u8(), r }; };

export function decodeInfo(body: Uint8Array): { status: number; index: number; count: number; param: Omit<Param, "group" | "labels"> & { nlabels: number } | null } {
  const { status, r } = head(body);
  const index = r.u16(), count = r.u16();
  if (status) return { status, index, count, param: null };
  const id = r.u16(), type = r.u8(), groupIndex = r.u8(), flags = r.u8(), min = r.i32(), max = r.i32(), def = r.i32();
  const nlabels = r.u16(), name = r.cstr(), unit = r.cstr();
  return { status, index, count, param: { index, id, type: type === 1 ? "enum" : "number", groupIndex, flags, min, max, def,
    name, unit, nlabels, readonly: (flags & PF_READONLY) !== 0 } };
}
export function decodeLabels(body: Uint8Array): { status: number; index: number; from: number; labels: string[] } {
  const { status, r } = head(body);
  const index = r.u16(), from = r.u16(), n = r.u8();
  const labels: string[] = [];
  for (let k = 0; k < n; k++) labels.push(r.cstr());
  return { status, index, from, labels };
}
export function decodeGroup(body: Uint8Array): { status: number; group: number; count: number; name: string } {
  const { status, r } = head(body);
  const group = r.u8(), count = r.u8();
  return { status, group, count, name: status ? "" : r.cstr() };
}
/** get, and op 6 changed: n x (u16 id, i32 value) */
export function decodeValues(body: Uint8Array): { status: number; values: Map<number, number> } {
  const { status, r } = head(body);
  const values = new Map<number, number>();
  if (r.left < 1) return { status, values };
  const n = r.u8();
  for (let k = 0; k < n && r.left >= 6; k++) { const id = r.u16(); values.set(id, r.i32()); }
  return { status, values };
}
export function decodeSet(body: Uint8Array): { status: number; id: number; value: number } {
  const { status, r } = head(body);
  if (r.left < 6) return { status, id: 0, value: 0 };
  return { status, id: r.u16(), value: r.i32() };
}
export function decodeWatch(body: Uint8Array): { status: number; on: boolean } {
  const { status, r } = head(body);
  return { status, on: r.left ? r.u8() === 1 : false };
}
/** a pushed frame -> the values it says changed, or null when it is not a 0x62 op 6 */
export function decodeChanged(f: Frame): Map<number, number> | null {
  if (f.cmd !== CMD.PARAMS || f.body[0] !== PQ.changed) return null;
  return decodeValues(f.body).values;
}

// -------------------------------------------------------------------- client
export class Params {
  private keep: ReturnType<typeof setInterval> | null = null;
  private stopPush: (() => void) | null = null;
  /** fn(values) when watched parameters change on the FM-1 */
  onchange: ((values: Map<number, number>) => void) | null = null;

  constructor(private link: Link) {
    this.stopPush = link.onPush((f) => { const v = decodeChanged(f); if (v && v.size && this.onchange) this.onchange(v); });
  }

  private op(op: number, body: number[]): Promise<Uint8Array> {
    return this.link.request(CMD.PARAMS, body, { match: (a) => a[0] === op });
  }

  async groups(): Promise<string[]> {
    const out: string[] = [];
    for (let g = 0, count = 1; g < count && g < 256; g++) {
      const a = decodeGroup(await this.op(PQ.group, encodeGroup(g)));
      count = a.count;
      if (a.status) break;
      out.push(a.name);
    }
    return out;
  }

  async labels(i: number, total: number): Promise<string[]> {
    const out: string[] = [];
    while (out.length < total) {
      const a = decodeLabels(await this.op(PQ.labels, encodeLabels(i, out.length)));
      if (a.status || !a.labels.length) throw new ParamError(a.status, `labels of parameter ${i}`);
      out.push(...a.labels);
    }
    return out;
  }

  /** every parameter, described */
  async describe(onProgress?: (done: number, total: number) => void): Promise<Param[]> {
    const groups = await this.groups(), out: Param[] = [];
    for (let i = 0, count = 1; i < count; i++) {
      const a = decodeInfo(await this.op(PQ.info, encodeInfo(i)));
      count = a.count;
      if (a.status || !a.param) break;
      const { nlabels, ...p } = a.param;
      out.push({ ...p, group: groups[p.groupIndex] ?? String(p.groupIndex), labels: nlabels ? await this.labels(i, nlabels) : [] });
      onProgress?.(i + 1, count);
    }
    return out;
  }

  /** -> id -> value, for the ids the FM-1 has */
  async get(ids: number[]): Promise<Map<number, number>> {
    const out = new Map<number, number>();
    for (let k = 0; k < ids.length; k += GET_MAX) {
      const a = decodeValues(await this.op(PQ.get, encodeGet(ids.slice(k, k + GET_MAX))));
      for (const [id, v] of a.values) out.set(id, v);
    }
    return out;
  }

  /** -> the value now (clamped, or as the FM-1 took it) */
  async set(id: number, value: number): Promise<number> {
    const a = decodeSet(await this.op(PQ.set, encodeSet(id, value)));
    if (a.status) throw new ParamError(a.status, `set ${id}`);
    return a.value;
  }

  /** watch on, kept alive every few seconds while on; off stops it */
  async watch(on: boolean): Promise<boolean> {
    if (this.keep) { clearInterval(this.keep); this.keep = null; }
    const a = decodeWatch(await this.op(PQ.watch, encodeWatch(on)));
    if (on) this.keep = setInterval(() => { this.op(PQ.watch, encodeWatch(true)).catch(() => undefined); }, WATCH_KEEP_MS);
    return a.on;
  }

  close(): void {
    if (this.keep) clearInterval(this.keep);
    this.keep = null;
    this.stopPush?.();
  }
}
