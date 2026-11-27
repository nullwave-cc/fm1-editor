// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The firmware nullwave.cc offers (/fm1/versions.json, beside the editor's folder), read once at start, and the hint
// to update an FM-1 that runs an older one, with the installer one click away.
import { readOffered, updateHint, type Offered } from "../lib/versions";
import { h } from "./dom";
import type { Editor } from "./editor";

export const INSTALLER_URL: string = import.meta.env.VITE_INSTALLER_URL || "/fm1/installer/";
const VERSIONS_URL = `${import.meta.env.BASE_URL}../versions.json`;

export async function loadOffered(): Promise<Offered | null> {
  try {
    const r = await fetch(VERSIONS_URL, { cache: "no-cache" });
    return r.ok ? readOffered(await r.json()) : null;
  } catch {
    return null;
  }
}

export function updateText(ed: Editor): string {
  const u = updateHint(ed.cap?.appVersion, ed.offered);
  return u ? `Your FM-1 runs ${u.runs}, nullwave.cc has ${u.has}. Update with the installer: ${INSTALLER_URL}` : "";
}

export function updateNote(ed: Editor): HTMLElement | "" {
  const u = updateHint(ed.cap?.appVersion, ed.offered);
  if (!u) return "";
  return h("p", { class: "update", "data-testid": "update" }, `Your FM-1 runs ${u.runs}, nullwave.cc has ${u.has}. `,
    h("a", { href: INSTALLER_URL, target: "_blank", rel: "noopener" }, "Update with the installer"), ".");
}
