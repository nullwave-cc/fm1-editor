// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// What the editor keeps in this browser: its settings and the preset library (JSON presets, as the fm1 repo's
// presets/ folder keeps them). Nothing here is needed to work: a private window starts empty.
import { parsePresetJson, type PresetJson, type Prints } from "../protocol";

const KEY = { settings: "nullwave-editor-settings", presets: "nullwave-editor-presets", prints: "nullwave-editor-pack-prints" };

export interface Settings { follow: boolean; everyPort: boolean }
const DEFAULTS: Settings = { follow: true, everyPort: false };

const read = <T>(k: string, d: T): T => {
  try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
};
const write = (k: string, v: unknown): void => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window, full */ } };

export const loadSettings = (): Settings => read(KEY.settings, DEFAULTS);
export const saveSettings = (s: Settings): void => write(KEY.settings, s);

export interface LibPreset { id: string; json: PresetJson; added: string }

export function loadPresets(): LibPreset[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY.presets) || "[]") as Array<{ id: string; json: unknown; added: string }>;
    return v.flatMap((p) => { try { return [{ id: p.id, json: parsePresetJson(JSON.stringify(p.json)), added: p.added }]; } catch { return []; } });
  } catch { return []; }
}
export const savePresets = (list: LibPreset[]): void => write(KEY.presets, list);
export const newId = (): string => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** the records pack sounds left in user slots (slotpacks.ts), by firmware ("nullwave 1.0.0-rc3") */
const allPrints = (): Record<string, Prints> => {
  try { const v = JSON.parse(localStorage.getItem(KEY.prints) || "{}"); return v && typeof v === "object" ? v as Record<string, Prints> : {}; } catch { return {}; }
};
export const loadPrints = (firmware: string): Prints => allPrints()[firmware] ?? {};
export function savePrints(firmware: string, add: Prints): void {
  const all = allPrints();
  all[firmware] = { ...(all[firmware] ?? {}), ...add };
  write(KEY.prints, all);
}

/** the packs made here (the Library's pack builder): a name, a description, where they start, their sounds */
export interface MyPack { id: string; title: string; description: string; firstSlot: number; sounds: PresetJson[] }
const PACKS_KEY = "nullwave-editor-my-packs";
export function loadMyPacks(): MyPack[] {
  try {
    const v = JSON.parse(localStorage.getItem(PACKS_KEY) || "[]") as MyPack[];
    return Array.isArray(v) ? v.flatMap((p) => {
      try {
        return [{ id: String(p.id), title: String(p.title || "untitled"), description: String(p.description ?? ""), firstSlot: Number(p.firstSlot) || 41,
          sounds: (p.sounds ?? []).map((s) => parsePresetJson(JSON.stringify(s))) }];
      } catch { return []; }
    }) : [];
  } catch { return []; }
}
export const saveMyPacks = (list: MyPack[]): void => write(PACKS_KEY, list);
