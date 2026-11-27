// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
declare module "*.svg?raw" {
  const s: string;
  export default s;
}

/** the editor's version and the firmware it was released with (vite.config.ts: EDITOR_VERSION, FM1_VERSION) */
declare const __EDITOR_VERSION__: string;
declare const __FW_VERSION__: string;
/** where the sound packs are read: the soundbank's root, ending in / (vite.config.ts: SOUNDBANK_URL) */
declare const __SOUNDBANK_URL__: string;
