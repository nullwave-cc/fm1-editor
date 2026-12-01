// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// One "Open file" for the whole editor (the top bar): what a file is, told from its bytes and its name, and where it
// goes. A song file to the Song tab, a pack (.fm1pack, a zip of a pack folder, a pack JSON) to the Library's sound
// packs, a sound (.fm1sound.json, a preset JSON, a DX7 .syx) to the Library's presets, a backup zip to the FM-1 tab's
// restore. Each view says what it takes (openers), so this file only tells and routes.
import { MANIFEST, unzip } from "../protocol";
import { pickFiles } from "./dom";
import type { Editor, Tab } from "./editor";

export type FileKind = "song" | "pack" | "sound" | "backup";
type Opener = (f: File) => Promise<void>;
/** what each view takes: set by the view that handles it */
export const openers: Partial<Record<FileKind, Opener>> = {};
const TAB: Record<FileKind, Tab> = { song: "song", pack: "library", sound: "library", backup: "device" };

/** a file's kind, from its bytes (a zip, SysEx, JSON) and, for a zip, what is in it; null: not one the editor opens */
export async function kindOf(name: string, data: Uint8Array): Promise<FileKind | null> {
  if (data[0] === 0x50 && data[1] === 0x4b) {
    if (/\.fm1pack$/i.test(name)) return "pack";
    try {
      const names = (await unzip(data)).map((e) => e.name);
      if (names.includes(MANIFEST)) return "backup";
      return "pack";
    } catch { return null; }
  }
  if (data[0] === 0xf0) return "sound";
  let o: Record<string, unknown>;
  try { o = JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>; } catch { return null; }
  if (!o || typeof o !== "object") return null;
  if (o.format === "nullwave-song") return "song";
  if (o.format === "nullwave-pack" || typeof o.fm1pack === "number") return "pack";
  if (typeof o.fm1sound === "number" || typeof o.engine === "string" || typeof o.engine === "number") return "sound";
  return null;
}

/** files picked (or given): each told and sent where it goes, that view shown */
export async function openFiles(ed: Editor, given?: File[]): Promise<void> {
  const files = given ?? await pickFiles(".json,.fm1pack,.zip,.syx,application/json,application/zip", true);
  for (const f of files) {
    try {
      const kind = await kindOf(f.name, new Uint8Array(await f.arrayBuffer()));
      if (!kind) { ed.log(`${f.name}: not a song, a pack, a sound or a backup the editor knows`, true); continue; }
      const go = openers[kind];
      if (!go) { ed.log(`${f.name}: nothing here opens a ${kind} just now`, true); continue; }
      ed.setTab(TAB[kind]);
      await go(f);
    } catch (e) { ed.log(`${f.name}: ${(e as Error).message}`, true); }
  }
}
