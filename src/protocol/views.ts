// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The editor's views of the FM-1 (docs/EDITOR-PROTOCOL.md, "The editor's views (0x70..0x73)"): 0x70 STATE, 0x71
// STEPS, 0x72 SONG + SCENES, 0x73 PRESETS. Every request is [version 1, op, data]; every answer [version, status,
// op, data]. Bytes past what version 1 reads are ignored. An op of 0x80 or more is a push (Link routes it to onPush).
import { Reader, u8 } from "./bytes";
import { CMD } from "./commands";
import type { Frame } from "./frame";
import type { Link } from "./link";

export const VIEWS_VERSION = 1;
export const VST = { OK: 0, BAD: 1, BUSY: 2, RANGE: 3 } as const;
export const VSTATUS = ["ok", "a bad request", "busy: not now (recording)", "out of range"];
export const PUSH_STATE = 0x80, PUSH_PLAYHEAD = 0x82;
export const NAME_LEN = 16;
export const SCENES = 16, SONG_MAX = 64;

export class ViewError extends Error {
  constructor(readonly status: number, what: string) { super(`${what}: ${VSTATUS[status] ?? `status ${status}`}`); }
  get busy(): boolean { return this.status === VST.BUSY; }
}

const name16 = (r: Reader): string => {
  const b = r.bytes(NAME_LEN);
  let n = b.indexOf(0);
  if (n < 0) n = NAME_LEN;
  return String.fromCharCode(...b.subarray(0, n));
};

export interface ViewAnswer { version: number; status: number; op: number; r: Reader }
export function decodeView(body: Uint8Array, what = "view"): ViewAnswer {
  const r = new Reader(body, what);
  return { version: r.u8(), status: r.u8(), op: r.u8(), r };
}
export const isViewPush = (f: Frame): boolean =>
  f.cmd >= CMD.STATE && f.cmd <= CMD.PRESETS && f.body.length > 2 && f.body[2] >= 0x80;

// ---------------------------------------------------------------- 0x70 STATE
export const TR = { PLAYING: 1, RECORDING: 2, REC_ARMED: 4, COUNT_IN: 8, SONG: 16, SONG_REC: 32, REPLACE: 64 } as const;
export const CHF = { MUTED: 1, SOLOED: 2, HEARD: 4, HOLD: 8, DRONES: 16 } as const;
export const REC_NAMES = ["off", "armed", "counting in", "a free take", "recording"];

/** a pattern's time (version 2): its DIV, its step in ticks (96 a quarter), its time signature */
export interface Time { div: number; stepTicks: number; beats: number; unit: number }
export const TICKS_BAR = 384;
/** steps in a bar of this time (a step longer than the bar: one) */
export const stepsInBar = (t: Time): number => Math.max(1, Math.round((TICKS_QUARTER * 4 * t.beats) / t.unit / Math.max(1, t.stepTicks)));
/** DIV -> its step's ticks, as the firmware has them (version 1 gives only the DIV) */
export const DIV_TICKS = [24, 48, 12, 16, 96, 32, 192, 384, 768];
export const timeOfDiv = (div: number): Time => ({ div, stepTicks: DIV_TICKS[div] ?? 24, beats: 4, unit: 4 });
const readTime = (r: Reader): Time => ({ div: r.u8(), stepTicks: r.u16(), beats: r.u8(), unit: r.u8() });

export interface ChannelState { engine: number; preset: number; level: number; flags: number; pattern: number; bars: number; voices: number; name: string; time: Time | null }
export interface State {
  version: number;
  transport: number;
  bpm: number;                           // BPM (tempo / 10)
  channel: number;
  bars: number;
  bar: number | null;                    // null: stopped
  step: number | null;
  battery: number | null;                // %, null: on USB power or not read yet
  usbPower: boolean;
  charging: boolean;
  scene: number;
  queued: number | null;
  sections: number;
  section: number | null;
  sectionScene: number | null;
  rec: number;
  channels: ChannelState[];
}

export const encodeStateGet = (v = VIEWS_VERSION): number[] => [v, 0];
export const encodeStateSubscribe = (on: boolean, v = VIEWS_VERSION): number[] => [v, 1, on ? 1 : 0];
export const REC_OP = { BUTTON: 0, ARM: 1, OFF: 2 } as const;
export const MODE = { LOOP: 0, SONG: 1 } as const;
export const TEMPO_MIN = 40, TEMPO_MAX = 240;
export const encodePlay = (on: boolean, v = VIEWS_VERSION): number[] => [v, 2, on ? 1 : 0];
export const encodeRec = (what: number, v = VIEWS_VERSION): number[] => [v, 3, what];
export function encodeTempo(bpm: number, v = VIEWS_VERSION): number[] {
  const t = Math.round(bpm * 10);
  if (t < TEMPO_MIN * 10 || t > TEMPO_MAX * 10) throw new RangeError("tempo 40..240 BPM");
  return [v, 4, t & 0xff, t >> 8];
}
export function encodeLaunch(scene: number, v = VIEWS_VERSION): number[] {
  if (scene < 0 || scene > 15) throw new RangeError("scene 0..15");
  return [v, 5, scene];
}
export const encodeMode = (mode: number, v = VIEWS_VERSION): number[] => [v, 6, mode ? 1 : 0];
/** STATE op 7 MUTE, op 8 SOLO: the channels muted or soloed, a bit each (bit 0 channel 1). Spoken as STATE version 3
 *  (editor_cmds 70:3: version 2's state, and these two ops); an older firmware gets version 2 or 1 and no buttons */
export const STATE_MUTE_SOLO = 3;
export const encodeMute = (mask: number, v = VIEWS_VERSION): number[] => [v, 7, mask & 0x3f];
export const encodeSolo = (mask: number, v = VIEWS_VERSION): number[] => [v, 8, mask & 0x3f];
/** a channel's bit toggled in a mask */
export const toggleBit = (mask: number, ch: number): number => (mask ^ (1 << ch)) & 0x3f;

const ff = (v: number): number | null => (v === 0xff ? null : v);
/** the state, from an answer (get, subscribe) or a push (op 0x80) */
export function decodeState(body: Uint8Array): State {
  const a = decodeView(body, "STATE");
  if (a.status) throw new ViewError(a.status, "STATE");
  return readState(a);
}
/** a transport op's answer: its status, and the state (as it is after the op; when refused, as it was) */
export function decodeStateOp(body: Uint8Array): { status: number; state: State | null } {
  const a = decodeView(body, "STATE");
  if (a.status === VST.BAD || a.r.left < 15) return { status: a.status, state: null };
  return { status: a.status, state: readState(a) };
}
function readState(a: ViewAnswer): State {
  const r = a.r;
  const transport = r.u8(), tempo = r.u16(), channel = r.u8(), bars = r.u8(), bar = ff(r.u8()), step = ff(r.u8());
  const battery = ff(r.u8()), power = r.u8(), scene = r.u8(), queued = ff(r.u8()), sections = r.u8();
  const section = ff(r.u8()), sectionScene = ff(r.u8()), rec = r.u8();
  const channels: ChannelState[] = [];
  for (let c = 0; c < 6; c++) {
    const engine = r.u8(), preset = r.u8(), level = r.u8(), flags = r.u8(), pattern = r.u8(), cbars = r.u8(), voices = r.u8();
    const time = a.version >= 2 ? readTime(r) : null;
    const name = name16(r);
    if (a.version < 2) r.u8();
    channels.push({ engine, preset, level, flags, pattern, bars: cbars, voices, name, time });
  }
  return { version: a.version, transport, bpm: tempo / 10, channel, bars, bar, step, battery, usbPower: (power & 1) !== 0, charging: (power & 2) !== 0,
    scene, queued, sections, section, sectionScene, rec, channels };
}

// ---------------------------------------------------------------- 0x71 STEPS
export const NF = { FILL: 8, NOFILL: 16, DRONE: 32 } as const;
export const TICKS_QUARTER = 96, LEN_UNIT = 6;
export interface Note { step: number; offset: number; note: number; velocity: number; length: number; flags: number }
export interface Bar { channel: number; bar: number; bars: number; div: number; time: Time; notes: Note[] }
export const ratchet = (n: Note): number => (n.flags & 3) + 1;
export const withRatchet = (flags: number, r: number): number => (flags & ~3) | (Math.max(1, Math.min(4, r)) - 1);

const noteBytes = (n: Note): number[] => [n.step & 0xff, (n.offset < 0 ? n.offset + 256 : n.offset) & 0xff, n.note & 0x7f,
  n.velocity & 0x7f, n.length & 0xff, n.flags & 0xff];
export const encodeStepsRead = (channel: number, bar: number, v = VIEWS_VERSION): number[] => [v, 0, channel, bar];
export function encodeStepsWrite(channel: number, bar: number, notes: Note[], v = VIEWS_VERSION): number[] {
  if (notes.length > 255) throw new RangeError("255 notes a bar at most");
  for (const n of notes) {
    if (n.note < 0 || n.note > 127) throw new RangeError("a note is 0..127");
    if (n.velocity < 1 || n.velocity > 127) throw new RangeError("velocity 1..127");
    if (n.length < 1 || n.length > 255) throw new RangeError("length 1..255");
    if (n.offset < -128 || n.offset > 127) throw new RangeError("offset -128..127");
  }
  return [v, 1, channel, bar, notes.length, ...notes.flatMap(noteBytes)];
}
export const encodePlayhead = (channel: number, on: boolean, v = VIEWS_VERSION): number[] => [v, 2, channel, on ? 1 : 0];

export function decodeBar(body: Uint8Array): Bar {
  const a = decodeView(body, "STEPS");
  if (a.status) throw new ViewError(a.status, "STEPS");
  const r = a.r;
  const channel = r.u8(), bar = r.u8(), bars = r.u8();
  const time = a.version >= 2 ? readTime(r) : timeOfDiv(r.u8()), div = time.div, n = r.u8();
  const notes: Note[] = [];
  for (let k = 0; k < n; k++) notes.push({ step: r.u8(), offset: r.i8(), note: r.u8(), velocity: r.u8(), length: r.u8(), flags: r.u8() });
  return { channel, bar, bars, div, time, notes };
}
export interface Playhead { channel: number; bar: number | null; step: number | null }
export function decodePlayhead(f: Frame): Playhead | null {
  if (f.cmd !== CMD.STEPS || f.body.length < 6 || f.body[2] !== PUSH_PLAYHEAD) return null;
  return { channel: f.body[3], bar: ff(f.body[4]), step: ff(f.body[5]) };
}

// ------------------------------------------------------- 0x72 SONG + SCENES
export interface Scene { patterns: number[]; mute: number; solo: number; levels: number[]; ownSounds: boolean; used: boolean }
export interface SongStep { scene: number; bars: number; repeats: number }
export const END = { LOOP: 0, STOP: 1 } as const;
export interface Song { end: number; mode: number; steps: SongStep[] }

export const encodeScenes = (): number[] => [VIEWS_VERSION, 0];
export function encodeSceneWrite(scene: number, s: Pick<Scene, "patterns" | "mute" | "solo" | "levels">): number[] {
  if (scene < 0 || scene >= SCENES) throw new RangeError("scene 0..15");
  if (s.patterns.length !== 6 || s.levels.length !== 6) throw new RangeError("six channels");
  return [VIEWS_VERSION, 1, scene, ...s.patterns.map((p) => p & 0x0f), s.mute & 0x3f, s.solo & 0x3f, ...s.levels.map((l) => Math.max(0, Math.min(127, l)))];
}
export const encodeSong = (): number[] => [VIEWS_VERSION, 2];
export function encodeSongWrite(song: Pick<Song, "end" | "steps">): number[] {
  if (song.steps.length > SONG_MAX) throw new RangeError("64 sections at most");
  for (const st of song.steps) {
    if (st.scene < 0 || st.scene >= SCENES) throw new RangeError("scene 0..15");
    if (st.bars < 0 || st.bars > 64) throw new RangeError("bars 0..64");
    if (st.repeats < 1 || st.repeats > 16) throw new RangeError("repeats 1..16");
  }
  return [VIEWS_VERSION, 3, song.steps.length, song.end & 1, ...song.steps.flatMap((s) => [s.scene, s.bars, s.repeats])];
}

const readScene = (r: Reader): Scene => {
  const patterns = [...r.bytes(6)], mute = r.u8(), solo = r.u8(), levels = [...r.bytes(6)];
  return { patterns, mute, solo, levels, ownSounds: r.u8() === 1, used: r.u8() === 1 };
};
export function decodeScenes(body: Uint8Array): Scene[] {
  const a = decodeView(body, "SCENES");
  if (a.status) throw new ViewError(a.status, "SCENES");
  const n = a.r.u8(), out: Scene[] = [];
  for (let k = 0; k < n; k++) out.push(readScene(a.r));
  return out;
}
/** a scene written: the firmware answers its number, and the scene when it sends it */
export function decodeSceneWritten(body: Uint8Array): { scene: number; data: Scene | null } {
  const a = decodeView(body, "SCENE");
  if (a.status) throw new ViewError(a.status, "SCENE");
  const scene = a.r.u8();
  return { scene, data: a.r.left >= 16 ? readScene(a.r) : null };
}
export function decodeSongAnswer(body: Uint8Array): Song {
  const a = decodeView(body, "SONG");
  if (a.status) throw new ViewError(a.status, "SONG");
  const n = a.r.u8(), end = a.r.u8(), mode = a.r.u8(), steps: SongStep[] = [];
  for (let k = 0; k < n; k++) steps.push({ scene: a.r.u8(), bars: a.r.u8(), repeats: a.r.u8() });
  return { end, mode, steps };
}

// ------------------------------------------------------------- 0x73 PRESETS
export interface FactoryPreset { index: number; name: string }
/** pack: the pack the slot's sound comes from, as the FM-1 keeps it ("" none; undefined: a firmware that keeps none,
 *  before the user list's version 2) */
export interface UserSlot { slot: number; used: boolean; engine: number | null; name: string; pack?: string }
export interface Loaded { channel: number; engine: number; preset: number; name: string }
export const USER_PAGE = 16;
export const KIND = { FACTORY: 0, USER: 1 } as const;

export const encodeFactory = (engine: number): number[] => [VIEWS_VERSION, 0, ...u8(engine)];
export function encodeUser(first: number, count = USER_PAGE, version = VIEWS_VERSION): number[] {
  if (first < 0 || first > 63 || count < 1 || count > USER_PAGE) throw new RangeError("user slots: first 0..63, 16 at most");   // (0..31 before fm1 1.0: the FM-1 says out of range)
  return [version, 1, first, count];
}
export const encodeLoad = (channel: number, kind: number, engine: number, index: number): number[] =>
  [VIEWS_VERSION, 2, channel, kind, engine, index];

export const encodeLanes = (channel: number): number[] => [VIEWS_VERSION, 3, channel];
export interface Lane { lane: number; note: number; name: string }
export function decodeLanes(body: Uint8Array): { channel: number; lanes: Lane[] } {
  const a = decodeView(body, "PRESETS");
  if (a.status) throw new ViewError(a.status, "lanes");
  const channel = a.r.u8(), n = a.r.u8(), lanes: Lane[] = [];
  for (let k = 0; k < n; k++) lanes.push({ lane: a.r.u8(), note: a.r.u8(), name: name16(a.r) });
  return { channel, lanes };
}

export function decodeFactory(body: Uint8Array): { engine: number; presets: FactoryPreset[] } {
  const a = decodeView(body, "PRESETS");
  if (a.status) throw new ViewError(a.status, "factory presets");
  const engine = a.r.u8(), n = a.r.u8(), presets: FactoryPreset[] = [];
  for (let k = 0; k < n; k++) presets.push({ index: a.r.u8(), name: name16(a.r) });
  return { engine, presets };
}
export function decodeUser(body: Uint8Array): UserSlot[] {
  const a = decodeView(body, "PRESETS");
  if (a.status) throw new ViewError(a.status, "user slots");
  a.r.u8();
  const n = a.r.u8(), out: UserSlot[] = [];
  for (let k = 0; k < n; k++) {
    const slot = a.r.u8(), used = a.r.u8() === 1, e = a.r.u8(), u: UserSlot = { slot, used, engine: ff(e), name: name16(a.r) };
    if (a.version >= 2) u.pack = name16(a.r);      // (version 2: the slot's pack, 16)
    out.push(u);
  }
  return out;
}
export function decodeLoaded(body: Uint8Array): Loaded {
  const a = decodeView(body, "PRESETS");
  if (a.status) throw new ViewError(a.status, "load");
  return { channel: a.r.u8(), engine: a.r.u8(), preset: a.r.u8(), name: name16(a.r) };
}

// --------------------------------------------------------------------- client
export class Views {
  /** the version spoken to each command (the firmware's editor_cmds, at most the editor's own) */
  ver: Record<number, number> = { [CMD.STATE]: 1, [CMD.STEPS]: 1, [CMD.SONG]: 1, [CMD.PRESETS]: 1 };
  onstate: ((s: State) => void) | null = null;
  onplayhead: ((p: Playhead) => void) | null = null;
  private stop: () => void;
  constructor(private link: Link) {
    this.stop = link.onPush((f) => {
      if (f.cmd === CMD.STATE && f.body[2] === PUSH_STATE) { try { this.onstate?.(decodeState(f.body)); } catch { /* a short push */ } }
      const p = decodePlayhead(f);
      if (p) this.onplayhead?.(p);
    });
  }
  private req(cmd: number, body: number[], opts: { timeout?: number; tries?: number } = {}): Promise<Uint8Array> {
    const op = body[1];
    return this.link.request(cmd, body, { match: (a) => a.length > 2 && a[2] === op, ...opts });
  }
  private get sv(): number { return this.ver[CMD.STATE] ?? 1; }
  private get tv(): number { return this.ver[CMD.STEPS] ?? 1; }
  async state(): Promise<State> { return decodeState(await this.req(CMD.STATE, encodeStateGet(this.sv))); }
  async subscribe(on: boolean): Promise<State> { return decodeState(await this.req(CMD.STATE, encodeStateSubscribe(on, this.sv))); }
  /** a transport op -> the state after it; refused: ViewError (busy, out of range) */
  private async op(body: number[], what: string): Promise<State> {
    const a = decodeStateOp(await this.req(CMD.STATE, body));
    if (a.status || !a.state) throw new ViewError(a.status, what);
    return a.state;
  }
  play(on: boolean): Promise<State> { return this.op(encodePlay(on, this.sv), on ? "PLAY" : "STOP"); }
  rec(what: number): Promise<State> { return this.op(encodeRec(what, this.sv), "REC"); }
  tempo(bpm: number): Promise<State> { return this.op(encodeTempo(bpm, this.sv), "TEMPO"); }
  launch(scene: number): Promise<State> { return this.op(encodeLaunch(scene, this.sv), "LAUNCH"); }
  mode(m: number): Promise<State> { return this.op(encodeMode(m, this.sv), "MODE"); }
  /** the channels muted (a bit each), as MUTE on the FM-1 sets them; firmware with editor_cmds 70:3 */
  mute(mask: number): Promise<State> { return this.op(encodeMute(mask, this.sv), "MUTE"); }
  /** the channels soloed (a bit each); firmware with editor_cmds 70:3 */
  solo(mask: number): Promise<State> { return this.op(encodeSolo(mask, this.sv), "SOLO"); }
  async readBar(channel: number, bar: number): Promise<Bar> { return decodeBar(await this.req(CMD.STEPS, encodeStepsRead(channel, bar, this.tv))); }
  async writeBar(channel: number, bar: number, notes: Note[]): Promise<Bar> { return decodeBar(await this.req(CMD.STEPS, encodeStepsWrite(channel, bar, notes, this.tv))); }
  async lanes(channel: number): Promise<Lane[]> { return decodeLanes(await this.req(CMD.PRESETS, encodeLanes(channel))).lanes; }
  async playhead(channel: number, on: boolean): Promise<void> {
    const a = decodeView(await this.req(CMD.STEPS, encodePlayhead(channel, on, this.tv)));
    if (a.status) throw new ViewError(a.status, "playhead");
  }
  async scenes(): Promise<Scene[]> { return decodeScenes(await this.req(CMD.SONG, encodeScenes())); }
  async writeScene(scene: number, s: Pick<Scene, "patterns" | "mute" | "solo" | "levels">): Promise<number> {
    return decodeSceneWritten(await this.req(CMD.SONG, encodeSceneWrite(scene, s))).scene;
  }
  /** a scene written -> its number and the scene as it is now (version 1 firmware before nullwave/3: the number only) */
  async writeSceneFull(scene: number, s: Pick<Scene, "patterns" | "mute" | "solo" | "levels">): Promise<{ scene: number; data: Scene | null }> {
    return decodeSceneWritten(await this.req(CMD.SONG, encodeSceneWrite(scene, s)));
  }
  async song(): Promise<Song> { return decodeSongAnswer(await this.req(CMD.SONG, encodeSong())); }
  async writeSong(song: Pick<Song, "end" | "steps">): Promise<Song> { return decodeSongAnswer(await this.req(CMD.SONG, encodeSongWrite(song))); }
  async factory(engine: number): Promise<FactoryPreset[]> { return decodeFactory(await this.req(CMD.PRESETS, encodeFactory(engine))).presets; }
  async user(first: number, count = USER_PAGE): Promise<UserSlot[]> { return decodeUser(await this.req(CMD.PRESETS, encodeUser(first, count, this.ver[CMD.PRESETS] ?? 1))); }
  async load(channel: number, kind: number, engine: number, index: number): Promise<Loaded> {
    return decodeLoaded(await this.req(CMD.PRESETS, encodeLoad(channel, kind, engine, index)));
  }
  close(): void { this.stop(); }
}
