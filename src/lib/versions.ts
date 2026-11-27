// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The versions nullwave.cc offers (/fm1/versions.json, written by each release: the firmware, the editor and the
// editor protocol they speak), and whether the FM-1 connected runs an older firmware than the site's. No DOM here.

export interface Offered { fm1: string; editor: string; protocol: string }

/** "0.1.0", "v0.1.0", "nullwave 0.1.0" → [0, 1, 0]; null for anything else (a test build's "0.2-dev" included) */
export function parseVersion(v: string): number[] | null {
  const m = /^(?:nullwave\s+)?v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** a older than b; false when either is not a plain version */
export function older(a: string, b: string): boolean {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}

/** the offer as read from versions.json, or null when it is not one */
export function readOffered(j: unknown): Offered | null {
  if (!j || typeof j !== "object") return null;
  const o = j as Record<string, unknown>;
  if (typeof o.fm1 !== "string" || !parseVersion(o.fm1)) return null;
  return { fm1: o.fm1, editor: typeof o.editor === "string" ? o.editor : "", protocol: typeof o.protocol === "string" ? o.protocol : "" };
}

/** what to tell the user, or null: the FM-1 runs `runs`, the site has offered.fm1 */
export function updateHint(runs: string | undefined, offered: Offered | null): { runs: string; has: string } | null {
  if (!runs || !offered || !older(runs, offered.fm1)) return null;
  return { runs, has: offered.fm1 };
}
