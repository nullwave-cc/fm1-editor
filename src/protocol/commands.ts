// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The commands the editor may send, and the ones it must never send.
//
// The editor sends only what is listed in SENDABLE. Above all it never sends the update's frames (0x11 the handshake,
// 0x30 the image), backup's, restore's or the resources' (0x41..0x44), or the mirror's (0x50..0x54): flashing and
// restoring whole images is the installer's job, never the editor's. A frame of any other command is refused before
// it reaches a port (assertSendable), so a bug in a page cannot start an update.

export const CMD = {
  CAPABILITY: 0x60,
  FILES: 0x61,
  PARAMS: 0x62,
  // nullwave's own (docs/EDITOR-PROTOCOL.md in nullwave-cc/fm1)
  STATE: 0x70,                           // transport, tempo, pattern, bar, channels, battery (views.ts)
  STEPS: 0x71,                           // a pattern's steps, live
  SONG: 0x72,                            // the song chain and the scenes
  PRESETS: 0x73,                         // factory and user preset lists, and loading one
  FOCUS: 0x74,                           // editor=nullwave/2
  NAV: 0x75,                             // FM-1 -> editor
  HELLO_FOCUS: 0x76,                     // FM-1 -> editor
} as const;

/** commands that are never sent, whatever asks: the update's, backup's, restore's, the resources' and the mirror's */
export const NEVER = new Set([0x11, 0x30, 0x41, 0x42, 0x43, 0x44, 0x50, 0x51, 0x52, 0x53, 0x54]);

/** what the editor sends */
export const SENDABLE = new Set<number>([CMD.CAPABILITY, CMD.FILES, CMD.PARAMS, CMD.STATE, CMD.STEPS, CMD.SONG, CMD.PRESETS, CMD.FOCUS]);

/** the views an older firmware may not have (it does not answer them): what each brings */
export const VIEW_NAMES: Record<number, string> = {
  [CMD.STATE]: "0x70 state (transport, tempo, pattern, bar, channels, battery)",
  [CMD.STEPS]: "0x71 steps (pattern editing while playing)",
  [CMD.SONG]: "0x72 song (the song chain and scenes)",
  [CMD.PRESETS]: "0x73 presets (factory and user preset lists)",
};

export class NotSendable extends Error {
  constructor(readonly cmd: number) {
    super(`0x${cmd.toString(16).padStart(2, "0")} is not a command the editor sends`);
  }
}

export function assertSendable(cmd: number): void {
  if (NEVER.has(cmd) || !SENDABLE.has(cmd)) throw new NotSendable(cmd);
}

/** a whole MIDI message the editor is about to send: one of our frames of a sendable command, nothing else */
export function assertSendableMessage(msg: ArrayLike<number>, decode: (m: ArrayLike<number>) => { cmd: number } | null): void {
  const f = decode(msg);
  if (!f) throw new Error("the editor sends only its own frames");
  assertSendable(f.cmd);
}
