// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The editor's state and what it does with the FM-1: connecting, the selected channel's parameters (live both ways),
// the follow (FOCUS, NAV, HELLO-FOCUS), and the preset library. The views (topbar.ts, channels.ts, sound.ts, ...)
// draw from it and call it; it never touches the DOM.
import {
  CHANNELS, CHF, ENGINES, MOD_LEVEL_MATRIX, USER_SLOTS, USER_SLOTS_MAX, STATE_MUTE_SOLO, toggleBit, MOD_SLOTS, slotIds, FileError, sendPack, type PackPlan, Fm1, focusTitle, GROUPS, HELLO_REASON, ID_ENGINE, ID_SHAPE_NOW, ID_WAVEFORM, LinkError, NAV,
  readUserSlots, slotPacks, slotRecord, fingerprint, soundKey, USER_PRESETS, type Pack, type PlanSlot, type SlotPack, type UserSlot,
  type Capability, type FactoryPreset, type FileInfo, type HelloFocus, type Nav, type Param, type PresetJson, type State, ViewError, ParamError, type Views,
} from "../protocol";
import { accesses, find, wireOf, type Accesses } from "../transport/connect";
import type { PortPair } from "../transport/ports";
import type { Offered } from "../lib/versions";
import { updateText } from "./update";
import { readSoundbank } from "./packs";
import { loadPresets, loadPrints, loadSettings, newId, savePresets, savePrints, saveSettings, type LibPreset, type Settings } from "./store";

export type Topic = "state" | "conn" | "params" | "values" | "channel" | "focus" | "files" | "library" | "log" | "tab" | "settings" | "versions" | "presets";
export type Tab = "sound" | "library" | "pattern" | "song" | "device";
export interface LogLine { at: Date; text: string; err: boolean }
/** the user slots as the FM-1 lists them, and which of them hold a soundbank pack's sound */
export interface SlotInfo { user: UserSlot[]; packs: Map<number, SlotPack> }

export const SET_EVERY_MS = 33;
export const GLOBAL_ID = 0xf000, ID_CLOCK = 0xf020;
export const GROUP_TITLE: Record<string, string> = { osc: "OSC", filter: "FILTER", env: "ENV", lfo: "LFO", lfo2: "LFO 2", fx: "FX", mod: "MOD" };

export class Editor {
  fm1: Fm1 | null = null;
  pair: PortPair | null = null;
  cap: Capability | null = null;
  /** what nullwave.cc offers (/fm1/versions.json), once read; null in development or offline */
  offered: Offered | null = null;
  state: "off" | "looking" | "on" | "lost" = "off";
  acc: Accesses | null = null;

  params: Param[] = [];
  byId = new Map<number, Param>();
  values = new Map<number, number>();
  private described = new Map<number, Param[]>();   // by engine: names, ranges and labels follow the engine

  channel = 0;
  engines: Array<number | null> = new Array(CHANNELS).fill(null);
  names: Array<string | null> = new Array(CHANNELS).fill(null);
  group = "osc";
  page = 0;
  tab: Tab = "sound";
  /** the FM-1 shows its EDITOR page for us (false after NAV EXIT, until the editor sends FOCUS again) */
  following = false;
  busy = "";
  /** the firmware answers 0x70..0x73 (the views): state, steps, song and scenes, preset lists */
  views = false;
  /** the FM-1's state (0x70), kept current by its pushes */
  fm: State | null = null;
  private factoryLists = new Map<number, FactoryPreset[]>();
  private sb: ReturnType<typeof readSoundbank> | null = null;
  private slotsRead: Promise<SlotInfo> | null = null;

  files: FileInfo[] = [];
  library: LibPreset[] = loadPresets();
  settings: Settings = loadSettings();
  logs: LogLine[] = [];

  private subs = new Set<(t: Topic, ids?: number[]) => void>();
  private pending = new Map<number, number>();
  private pumping = false;
  private lastSet = 0;
  private loading: Promise<void> = Promise.resolve();
  private libCursor = -1;
  /** until then, changes the FM-1 reports are the editor's own doing (a preset it sent): shown, not logged */
  private quietUntil = 0;

  on(fn: (t: Topic, ids?: number[]) => void): () => void { this.subs.add(fn); return () => this.subs.delete(fn); }
  emit(t: Topic, ids?: number[]): void { for (const f of this.subs) f(t, ids); }

  setOffered(o: Offered | null): void {
    this.offered = o;
    this.emit("versions");
    this.sayUpdate();
  }

  /** the FM-1 connected runs an older firmware than nullwave.cc's: said once in the log */
  private sayUpdate(): void {
    const t = updateText(this);
    if (t) this.log(t);
  }

  log(text: string, err = false): void {
    this.logs.push({ at: new Date(), text, err });
    if (this.logs.length > 200) this.logs.shift();
    this.emit("log");
  }

  get level(): "full" | "sound" | "files" | null { return this.fm1?.support?.level ?? null; }
  get canFollow(): boolean { return this.level === "full" && this.settings.follow; }
  get canSound(): boolean { return this.level === "full" || this.level === "sound"; }
  /** editor_mod: the modulation's level (1: four slots and one LFO; 2 on: LFO 2, eight slots with VIA, the curves) */
  get modLevel(): number { return this.fm1?.support?.mod ?? 1; }
  /** the user preset slots: 64 (fm1 1.0, its user_slots tag, and what the editor shows without an FM-1), 32 for an
   *  FM-1 on older firmware (no tag) */
  get userSlots(): number { return this.fm1 ? this.fm1.support?.userSlots ?? USER_SLOTS : USER_SLOTS_MAX; }
  /** this FM-1 has the eight slots, VIA, LFO 2 and the curves (editor_mod 2 on, and the ids are in its list) */
  get modMatrix(): boolean { return this.modLevel >= MOD_LEVEL_MATRIX && this.byId.has(slotIds(MOD_SLOTS - 1)[3]); }

  setSettings(s: Partial<Settings>): void {
    this.settings = { ...this.settings, ...s };
    saveSettings(this.settings);
    this.emit("settings");
    if ("follow" in s && this.fm1) {
      if (this.canFollow) this.sendFocus().catch(() => undefined);
      else if (this.level === "full") this.fm1.follow.focus({ channel: this.channel, title: "", ids: [] }).catch(() => undefined);
    }
  }

  setTab(t: Tab): void { this.tab = t; this.emit("tab"); if (t === "device" && this.fm1 && !this.files.length) this.refreshFiles(); }

  // ------------------------------------------------------------- connecting
  async connect(): Promise<void> {
    if (this.state === "looking") return;
    this.disconnect(false);
    this.state = "looking";
    this.emit("conn");
    this.log("looking for an FM-1 (USB, or the emulator in another tab)");
    try {
      // ?emulator: the emulator only, Web MIDI never asked (a demo, the end-to-end tests: never a real FM-1)
      const emulatorOnly = typeof location !== "undefined" && new URLSearchParams(location.search).has("emulator");
      this.acc ??= await accesses({ webMidi: !emulatorOnly });
      if (this.acc.midiError) this.log(this.acc.midiError);
      const found = await find(this.acc, { everyPort: this.settings.everyPort });
      if (!found.length) {
        this.state = "off";
        this.waiting = true;
        this.watchPorts();
        this.emit("conn");
        this.log("no FM-1 found: plug it in by USB (nullwave firmware), or open the emulator in another tab and switch it on: the editor connects as soon as one answers", true);
        return;
      }
      this.waiting = false;
      await this.open(found[0].pair);
    } catch (e) {
      this.state = "off";
      this.emit("conn");
      this.log(`could not connect: ${(e as Error).message}`, true);
    }
  }

  /** a Connect found no FM-1: the editor waits for one (the emulator switched on, a USB FM-1 plugged in) and connects
   *  by itself as soon as its port appears; Disconnect or a connection ends the wait */
  waiting = false;
  private watching = false;
  private watchPorts(): void {
    if (this.watching || !this.acc) return;
    this.watching = true;
    let t: ReturnType<typeof setTimeout> | null = null;
    this.acc.onchange(() => {
      if (!this.waiting || this.state !== "off") return;
      if (t) clearTimeout(t);
      t = setTimeout(() => { if (this.waiting && this.state === "off") this.connect(); }, 400);   // (its port up, its companion a moment later)
    });
  }
  /** stops waiting for an FM-1 to appear */
  stopWaiting(): void { if (this.waiting) { this.waiting = false; this.emit("conn"); } }

  // ------------------------------------------------------------- other editors
  /** other editor tabs of this browser connected to an FM-1 too (the same emulator or USB port: they would fight over
   *  its channel and its focus), told over a BroadcastChannel while connected */
  others = 0;
  private presence: BroadcastChannel | null = null;
  private presenceTimer: ReturnType<typeof setInterval> | null = null;
  private seen = new Map<string, number>();
  private readonly me = Math.random().toString(36).slice(2);
  private startPresence(): void {
    if (this.presence || typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel("nullwave-editor");
    this.presence = bc;
    const tally = () => {
      const now = Date.now();
      for (const [k, t] of this.seen) if (now - t > 5000) this.seen.delete(k);
      const n = this.seen.size;
      if (n !== this.others) {
        this.others = n;
        if (n) this.log(`another editor tab is connected to an FM-1 in this browser: the two would fight over its channel. Close the other one (or Disconnect it).`, true);
        this.emit("conn");
      }
    };
    bc.onmessage = (e: MessageEvent) => {
      const m = e.data as { t?: string; id?: string };
      if (!m || m.id === this.me) return;
      if (m.t === "on") this.seen.set(m.id!, Date.now());
      if (m.t === "off") this.seen.delete(m.id!);
      tally();
    };
    const beat = () => { bc.postMessage({ t: "on", id: this.me }); tally(); };
    beat();
    this.presenceTimer = setInterval(beat, 2000);
  }
  private stopPresence(): void {
    if (this.presenceTimer) clearInterval(this.presenceTimer);
    this.presenceTimer = null;
    try { this.presence?.postMessage({ t: "off", id: this.me }); this.presence?.close(); } catch { /* closed */ }
    this.presence = null;
    this.seen.clear();
    if (this.others) { this.others = 0; this.emit("conn"); }
  }

  private async open(pair: PortPair): Promise<void> {
    const fm1 = new Fm1(wireOf(pair));
    this.fm1 = fm1;
    this.pair = pair;
    const cap = await fm1.hello();
    this.cap = cap;
    this.state = "on";
    this.startPresence();
    this.emit("conn");
    this.log(`connected: ${cap.name} ${cap.appVersion} (${cap.identity}) over ${pair.kind === "emulator" ? "the emulator" : `USB, ${pair.name}`}`);
    if (fm1.support!.why) this.log(fm1.support!.why, fm1.support!.level === "files");
    this.sayUpdate();
    this.acc?.onchange(() => this.checkPort());

    let hello: HelloFocus | null = null;
    fm1.follow.onhello = (h) => { hello = h; this.onHello(h); };
    fm1.follow.onnav = (n) => this.onNav(n);
    fm1.params.onchange = (v) => this.onChanged(v);

    // the views (0x70..0x73), in the versions the firmware names (editor_cmds); an older firmware has none
    const cmds = fm1.support?.cmds ?? {};
    this.views = this.canSound && !!cmds[0x70] && !!cmds[0x71] && !!cmds[0x72] && !!cmds[0x73];
    if (this.views) {
      for (const c of [0x70, 0x71, 0x72, 0x73]) fm1.views.ver[c] = cmds[c];
      try {
        this.fm = await fm1.views.subscribe(true);
        fm1.views.onstate = (s) => this.onState(s);
        this.emit("state");
      } catch (e) { this.views = false; this.fail("reading the state", e); }
    } else if (this.canSound) this.log("this firmware has no views (0x70..0x73): no transport, patterns, song or preset lists");
    if (this.canSound) {
      await fm1.params.watch(true);
      await new Promise((r) => setTimeout(r, 250));      // (a new USB session sends HELLO-FOCUS with the FM-1's channel)
      const h = hello as HelloFocus | null;
      // (the FM-1's channel to start with, unless the user has picked one here meanwhile)
      await this.loadChannel(this.asked >= 0 ? this.asked : h ? h.channel : this.fm ? this.fm.channel : this.channel, { focus: true });
    }
    await this.refreshFiles();
  }

  disconnect(say = true): void {
    if (this.fm1) {
      const fm1 = this.fm1;
      if (this.level === "full" && this.following) fm1.follow.focus({ channel: this.channel, title: "", ids: [] }).catch(() => undefined)
        .finally(() => fm1.close());
      else fm1.close();
    }
    this.stopPresence();
    this.asked = -1;
    this.fm1 = null;
    this.pair = null;
    this.cap = null;
    this.following = false;
    this.params = [];
    this.byId.clear();
    this.values.clear();
    this.files = [];
    this.views = false;
    this.fm = null;
    this.factoryLists.clear();
    this.slotsRead = null;
    this.emit("state");
    if (this.state !== "lost") this.state = "off";
    this.emit("conn");
    this.emit("params");
    this.emit("files");
    if (say) this.log("disconnected");
  }

  private checkPort(): void {
    if (!this.pair || this.state !== "on") return;
    if (this.pair.input.state === "disconnected" || this.pair.output.state === "disconnected") {
      this.state = "lost";
      this.disconnect(false);
      this.log("the FM-1 went away (unplugged, or the emulator's tab closed): connect again", true);
    }
  }

  /** a failure: told in the log; a lost link ends the connection */
  fail(what: string, e: unknown): void {
    if (e instanceof LinkError && e.code === "silent" && this.fm1) {
      this.log(`${what}: the FM-1 stopped answering`, true);
      this.state = "lost";
      this.disconnect(false);
      return;
    }
    this.log(`${what}: ${(e as Error).message}`, true);
  }

  // ------------------------------------------------------------ parameters
  /** the FM-1's selected channel becomes ch (with the follow, FOCUS selects it on the FM-1), then its parameters */
  /** the channel the user picked here, and until when the FM-1's echoes of an earlier channel are not followed */
  private asked = -1;
  private pickedUntil = 0;
  /** the user picks a channel in the editor: it stays picked (the FM-1 follows through FOCUS) */
  pickChannel(ch: number): void {
    this.asked = ch;
    this.pickedUntil = performance.now() + 2000;
    if (this.channel !== ch || !this.following) this.loadChannel(ch, { focus: true });
  }
  loadChannel(ch: number, { focus = false } = {}): Promise<void> {
    this.loading = this.loading.then(() => this.doLoad(ch, focus)).catch((e) => this.fail("reading the channel", e));
    return this.loading;
  }

  private async doLoad(ch: number, focus: boolean): Promise<void> {
    const fm1 = this.fm1;
    if (!fm1 || !this.canSound) return;
    // (the watch reports the new channel's values as changes while it is read: the editor's own doing, not logged)
    if (ch !== this.channel) this.quietUntil = Date.now() + 1500;
    this.channel = ch;
    this.emit("channel");
    if (this.canFollow && (focus || this.following)) await this.sendFocus();   // (selects the channel on the FM-1)
    await this.reloadParams();
    if (this.canFollow) await this.sendFocus();          // (the ids for this engine's groups)
    this.readName().catch(() => undefined);
  }

  /** the parameter list again: after the engine or the channel changed */
  private async reloadParams(): Promise<void> {
    const fm1 = this.fm1;
    if (!fm1) return;
    this.busy = "reading the parameters";
    this.emit("conn");
    try {
      // (the engine may change while the list is read, a preset loading: then the list is read again)
      let engine = -1, ps: Param[] | undefined;
      for (let t = 0; t < 3; t++) {
        engine = (await fm1.params.get([ID_ENGINE])).get(ID_ENGINE) ?? 0;
        ps = this.described.get(engine);
        if (ps) break;
        try {
          ps = await fm1.params.describe();
        } catch (e) {
          if (!(e instanceof ParamError) || t === 2) throw e;
          continue;
        }
        const now = (await fm1.params.get([ID_ENGINE])).get(ID_ENGINE) ?? 0;
        if (now === engine) { this.described.set(engine, ps); break; }
        ps = undefined;
      }
      if (!ps) throw new Error("the engine kept changing while its parameters were read");
      this.params = ps;
      this.byId = new Map(ps.map((p) => [p.id, p]));
      const vals = await fm1.params.get(ps.map((p) => p.id));
      this.values = vals;
      this.engines[this.channel] = engine;
      if (!this.groupNames().includes(this.group)) this.group = this.groupNames()[0] ?? "osc";
      this.page = Math.min(this.page, this.pages(this.group).length - 1);
      if (this.page < 0) this.page = 0;
    } finally {
      this.busy = "";
      this.emit("conn");
    }
    this.emit("params");
    this.emit("channel");
  }

  private async readName(): Promise<void> {
    if (!this.fm1) return;
    const ch = this.channel;
    const p = await this.fm1.readPreset();
    this.names[ch] = p.name;
    this.engines[ch] = p.engine;
    this.emit("channel");
  }

  /** the selected channel's sound (groups 0..5); the FM-1's own settings (0xF000 on) are the Settings tab's */
  get soundParams(): Param[] { return this.params.filter((p) => p.id < GLOBAL_ID); }
  get globals(): Param[] { return this.params.filter((p) => p.id >= GLOBAL_ID); }
  /** the clock is the FM-1's own (CLOCK INT): only then is the tempo set here */
  get clockInt(): boolean { return (this.values.get(ID_CLOCK) ?? 0) === 0; }

  groupNames(): string[] {
    const have = new Set(this.soundParams.map((p) => p.group));
    return [...GROUPS.filter((g) => have.has(g)), ...[...have].filter((g) => !GROUPS.includes(g))];
  }
  inGroup(g: string): Param[] { return this.soundParams.filter((p) => p.group === g); }
  /** the group's pages of knobs: its parameters that can be set, eight at most a page (FOCUS) */
  pages(g: string): number[][] {
    if (g === "mod") return this.modPages();
    const ids = this.inGroup(g).filter((p) => !p.readonly).map((p) => p.id);
    const n = 8, out: number[][] = [];
    for (let i = 0; i < ids.length; i += n) out.push(ids.slice(i, i + n));
    return out.length ? out : [[]];
  }
  /** MOD's pages go by slot, as the FM-1's MOD 1..8 pages do: two slots a page, each its SRC, DEST, AMT (and VIA) */
  private modPages(): number[][] {
    const slots: number[][] = [];
    for (let n = 0; n < MOD_SLOTS; n++) {
      const ids = slotIds(n).filter((id) => { const p = this.byId.get(id); return p && !p.readonly && p.group === "mod"; });
      if (ids.length >= 3) slots.push(ids);
    }
    const out: number[][] = [];
    for (let i = 0; i < slots.length; i += 2) out.push([...slots[i], ...(slots[i + 1] ?? [])]);
    return out.length ? out : [[]];
  }
  focusIds(): number[] { return this.pages(this.group)[this.page] ?? []; }
  focusTitle(): string {
    const n = this.pages(this.group).length;
    return focusTitle(`${GROUP_TITLE[this.group] ?? this.group.toUpperCase()}${n > 1 ? ` ${this.page + 1}/${n}` : ""}`);
  }

  async sendFocus(): Promise<void> {
    if (!this.fm1 || !this.canFollow) return;
    const ids = this.focusIds();
    try {
      const ok = await this.fm1.follow.focus({ channel: this.channel, title: this.focusTitle(), ids });
      this.following = ok && ids.length > 0;
      if (!ok) this.log("the FM-1 refused the focus", true);
    } catch (e) { this.fail("FOCUS", e); }
    this.emit("focus");
  }

  openGroup(g: string, page = 0): void {
    this.group = g;
    this.page = Math.max(0, Math.min(page, this.pages(g).length - 1));
    this.emit("focus");
    this.emit("params");
    this.sendFocus();
  }
  setPage(p: number): void { this.openGroup(this.group, p); }

  /** a value set from the page: shown at once, sent coalesced (the latest value of each id, one request at a time) */
  set(id: number, v: number): void {
    const p = this.byId.get(id);
    if (!p || p.readonly || !this.fm1) return;
    v = Math.max(p.min, Math.min(p.max, Math.round(v)));
    if (this.values.get(id) === v && !this.pending.has(id)) return;
    this.values.set(id, v);
    this.pending.set(id, v);
    this.emit("values", [id]);
    this.pump();
  }

  private async pump(): Promise<void> {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.pending.size && this.fm1) {
        // about 30 sets a second while a knob is dragged: the newest value of each, the last one always sent
        const wait = SET_EVERY_MS - (performance.now() - this.lastSet);
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        if (!this.fm1 || !this.pending.size) break;
        const [id, v] = this.pending.entries().next().value as [number, number];
        this.pending.delete(id);
        this.lastSet = performance.now();
        const now = await this.fm1.params.set(id, v);
        if (!this.pending.has(id) && now !== this.values.get(id)) { this.values.set(id, now); this.emit("values", [id]); }
        if (id === ID_ENGINE) { await this.reloadParams(); if (this.canFollow) await this.sendFocus(); this.readName().catch(() => undefined); }
      }
    } catch (e) { this.fail("setting a value", e); } finally { this.pumping = false; }
  }

  private onChanged(v: Map<number, number>): void {
    const ids: number[] = [];
    for (const [id, val] of v) {
      if (this.pending.has(id)) continue;          // (the page's own value, on its way)
      if (this.values.get(id) !== val) { this.values.set(id, val); ids.push(id); }
    }
    if (!ids.length) return;
    this.emit("values", ids);
    // (read-only values, the FM-1's diagnostics such as FLASH WRITES, update but are not logged)
    // (by name, in words: a value the editor has no description of, the FM-1's diagnostics among them, is not told)
    const named = ids.filter((id) => { const p = this.byId.get(id); return p && !p.readonly && id !== ID_SHAPE_NOW && id !== ID_WAVEFORM && !/^[-\u2013\u2014]+$/.test(p.name.trim()); }).map((id) => {
      const p = this.byId.get(id)!;
      const val = this.values.get(id)!;
      return `${p.name} ${p.type === "enum" ? p.labels[val - p.min] ?? val : val}${p.unit ? ` ${p.unit}` : ""}`;
    });
    if (Date.now() < this.quietUntil) return;
    const globals = named.length && ids.every((id) => id >= GLOBAL_ID);
    if (named.length) this.log(`on the FM-1: ${globals ? "" : `CH ${this.channel + 1} `}${named.join(", ")}`);
    if (v.has(ID_ENGINE)) this.loadChannel(this.channel);
  }

  // ---------------------------------------------------------------- follow
  private onHello(h: HelloFocus): void {
    this.log(`the FM-1 asks for the focus: ${HELLO_REASON[h.reason] ?? `reason ${h.reason}`}, channel ${h.channel + 1}`);
    if (!this.canSound || !this.params.length) return;    // (connecting: the load that follows sends it)
    // EDITOR opened on the FM-1 (reason 1): the user chose there, the editor takes the FM-1's channel. A new USB
    // session (reason 0) once connected: the editor keeps the channel the user picked here, and FOCUS gives it back
    const theirs = h.reason === 1 && performance.now() > this.pickedUntil;
    if (theirs && h.channel !== this.channel && h.channel < CHANNELS) this.loadChannel(h.channel, { focus: true });
    else this.sendFocus();
  }

  private onNav(n: Nav): void {
    switch (n.event) {
      case NAV.CH: {
        const ch = (this.channel + n.arg + CHANNELS) % CHANNELS;
        this.log(`FM-1: channel ${ch + 1}`);
        this.loadChannel(ch, { focus: true });
        break;
      }
      case NAV.PAGE: {
        const groups = this.groupNames();
        let g = groups.indexOf(this.group), p = this.page + n.arg;
        if (p >= this.pages(this.group).length) { g = (g + 1) % groups.length; p = 0; }
        else if (p < 0) { g = (g - 1 + groups.length) % groups.length; p = this.pages(groups[g]).length - 1; }
        if (this.tab !== "sound") this.setTab("sound");
        this.openGroup(groups[g], p);
        this.log(`FM-1: ${this.focusTitle()}`);
        break;
      }
      case NAV.PRESET: this.stepLibrary(n.arg); break;
      case NAV.SAVE: this.keepSound().catch((e) => this.fail("SAVE", e)); break;
      case NAV.SCENE: this.log(`FM-1: SCENE ${n.arg + 1} launched (the editor's Song tab needs firmware with 0x72)`); break;
      case NAV.EXIT: this.following = false; this.emit("focus"); this.log("the FM-1 left its EDITOR page: its knobs work as usual"); break;
      default: this.log(`FM-1: ${n.name} ${n.arg}`);
    }
  }

  /** PRESETS on the FM-1: the library's next or previous preset, auditioned on the channel (never stored) */
  private stepLibrary(d: number): void {
    if (!this.library.length) { this.log("FM-1: PRESET: the editor's library is empty (Library tab: import or keep sounds)"); return; }
    this.libCursor = (this.libCursor + d + this.library.length) % this.library.length;
    const p = this.library[this.libCursor];
    this.log(`FM-1: PRESET ${this.libCursor + 1}/${this.library.length} ${p.json.name}`);
    this.sendPreset(p.json).catch((e) => this.fail("sending the preset", e));
  }

  // ----------------------------------------------------------------- files
  async refreshFiles(): Promise<void> {
    if (!this.fm1) return;
    try { this.files = await this.fm1.listFiles(); } catch (e) { this.fail("listing the files", e); }
    this.emit("files");
  }

  // --------------------------------------------------------------- presets
  /** plays a preset on the selected channel; store: also keeps it in user slot `slot` (the FM-1 stopped) */
  async sendPreset(j: PresetJson, { store = false, slot = 0 } = {}): Promise<void> {
    if (!this.fm1) throw new Error("not connected");
    this.quietUntil = Infinity;
    try {
      await this.fm1.sendPreset(j, { store, slot });
    } catch (e) {
      if (e instanceof FileError && e.busy) throw new Error("the FM-1 is playing: stop it first");
      throw e;
    } finally {
      this.quietUntil = Date.now() + 600;
    }
    if (store) { this.slotsRead = null; this.emit("presets"); }
    this.log(store ? `sent ${j.name || "the preset"} to channel ${this.channel + 1}, and asked to keep it in USER ${slot + 1} (the FM-1's screen says whether it could: only while stopped)`
      : `playing ${j.name || "the preset"} on channel ${this.channel + 1}`);
    await this.reloadParams();
    if (this.canFollow) await this.sendFocus();
    await this.readName().catch(() => undefined);
  }

  /** a sound pack into the user slots (and with plan.channels, onto those channels): pack.ts sendPack, then the
   *  editor's view of the channel read again */
  async sendPack(plan: PackPlan, progress?: (done: number, total: number) => void): Promise<void> {
    if (!this.fm1) throw new Error("not connected");
    if (!this.views) throw new Error("this firmware has no preset lists (0x73): update it to send a pack");
    this.quietUntil = Infinity;
    try {
      await sendPack(this.fm1, plan, { log: (t) => this.log(`pack: ${t}`), progress });
      await this.learnPrints(plan.slots).catch(() => undefined);
    } finally {
      this.quietUntil = Date.now() + 600;
      this.slotsRead = null;
      this.emit("presets");
    }
    await this.reloadParams();
    if (this.canFollow) await this.sendFocus();
    await this.readName().catch(() => undefined);
  }

  // ------------------------------------------------------ the packs in the user slots
  /** the soundbank's FM-1 packs (packs.ts readSoundbank), read once; fresh: read again */
  soundbank(fresh = false): ReturnType<typeof readSoundbank> {
    if (fresh || !this.sb) this.sb = readSoundbank();
    const got = this.sb;
    got.catch(() => { if (this.sb === got) this.sb = null; });
    return got;
  }
  /** the firmware the learned records are kept under */
  private get firmwareKey(): string { return this.cap ? `${this.cap.name} ${this.cap.appVersion}` : ""; }
  /** the "user-presets" file, whole (20 KiB on fm1 1.0) */
  private async userPresets(): Promise<Uint8Array | null> {
    if (!this.fm1) return null;
    const f = this.files.find((x) => x.name === USER_PRESETS) ?? (await this.fm1.listFiles()).find((x) => x.name === USER_PRESETS);
    return f ? this.fm1.files.read(f.index) : null;
  }
  /** after a pack's sounds went into their slots: the record each left there, kept for this firmware */
  private async learnPrints(slots: PlanSlot[]): Promise<void> {
    const file = await this.userPresets();
    if (!file || !this.firmwareKey) return;
    const add: Record<string, string> = {};
    for (const s of slots) { const r = slotRecord(file, s.slot); if (r) add[soundKey(s.json)] = fingerprint(r); }
    savePrints(this.firmwareKey, add);
  }
  /** the user slots and the soundbank pack each one's sound is from (read once, again after a send; fresh: now) */
  slotInfo(fresh = false): Promise<SlotInfo> {
    if (!this.fm1 || !this.views) return Promise.resolve({ user: [], packs: new Map() });
    if (fresh || !this.slotsRead) {
      const got = this.readSlotInfo();
      got.catch(() => { if (this.slotsRead === got) this.slotsRead = null; });
      this.slotsRead = got;
    }
    return this.slotsRead;
  }
  private async readSlotInfo(): Promise<SlotInfo> {
    const user = await readUserSlots(this.fm1!, this.userSlots);
    let packs: Pack[] = [];
    try { packs = (await this.soundbank()).packs.map((p) => p.pack); } catch { /* offline: no pack names */ }
    let map = slotPacks(user, packs, {});
    const prints = loadPrints(this.firmwareKey);
    // (the FM-1 names each slot's pack itself from rc4: its bytes read only to tell an edit, when a record is known)
    if (map.size && (user.every((u) => u.pack === undefined) || Object.keys(prints).length)) {
      // (a slot named as a pack's sound: its bytes tell the pack's sound from an edit)
      const file = await this.userPresets().catch(() => null);
      map = slotPacks(user, packs, prints, file);
    }
    return { user, packs: map };
  }

  /** the selected channel's sound, read as a preset, kept in the library */
  async keepSound(): Promise<LibPreset> {
    if (!this.fm1) throw new Error("not connected");
    const j = await this.fm1.readPresetJson();
    const p = this.addToLibrary(j);
    this.log(`kept ${j.name || "the sound"} (${j.engine}) in the editor's library`);
    return p;
  }

  addToLibrary(j: PresetJson): LibPreset {
    const p = { id: newId(), json: j, added: new Date().toISOString() };
    this.library = [...this.library, p];
    savePresets(this.library);
    this.emit("library");
    return p;
  }
  removeFromLibrary(id: string): void {
    this.library = this.library.filter((p) => p.id !== id);
    savePresets(this.library);
    this.emit("library");
  }

  engineName(ch: number): string {
    const e = this.fm ? this.fm.channels[ch].engine : this.engines[ch];
    return e === null ? "" : ENGINES[e] ?? String(e);
  }
  channelName(ch: number): string | null { return this.fm ? this.fm.channels[ch].name : this.names[ch]; }

  // ----------------------------------------------------------------- views
  private onState(s: State): void {
    const was = this.fm;
    this.fm = s;
    this.emit("state");
    if (!was) return;
    // the FM-1's channel changed ON the FM-1 (its own channel keys, off its EDITOR page): the editor shows it. Only a
    // change in the FM-1's own channel counts, never a state that merely differs from the editor's (a push from before
    // the editor's FOCUS arrived, a mute's answer): the editor's channel is the one the user picked
    const moved = s.channel !== was.channel && s.channel !== this.channel && s.channel !== this.asked;
    if (moved && !this.following && this.canSound && performance.now() > this.pickedUntil) this.loadChannel(s.channel);
    // the selected channel's engine changed on the FM-1 (PRESETS, a preset loaded): its parameters again
    else if (was.channels[this.channel].engine !== s.channels[this.channel].engine && Date.now() >= this.quietUntil) this.loadChannel(this.channel);
  }

  /** a transport op on the FM-1 (PLAY, REC, TEMPO, LAUNCH, MODE): the state it answers, or why it was refused */
  /** the FM-1 takes mute and solo from the editor: 0x70 STATE ops 7, 8, spoken as STATE version 3 (editor_cmds 70:3) */
  get canMuteSolo(): boolean { return this.views && (this.fm1?.views.ver[0x70] ?? 0) >= STATE_MUTE_SOLO; }
  /** the channels muted or soloed now, a bit each, from the state */
  maskOf(flag: number): number { return (this.fm?.channels ?? []).reduce((m, c, ch) => (c.flags & flag ? m | (1 << ch) : m), 0); }
  /** a channel's mute (or solo) turned over, the others kept */
  toggleMute(ch: number): Promise<boolean> {
    if (!this.canMuteSolo) return Promise.resolve(false);
    const m = toggleBit(this.maskOf(CHF.MUTED), ch);
    return this.transport(`channel ${ch + 1} ${m & (1 << ch) ? "muted" : "unmuted"}`, (v) => v.mute(m));
  }
  toggleSolo(ch: number): Promise<boolean> {
    if (!this.canMuteSolo) return Promise.resolve(false);
    const m = toggleBit(this.maskOf(CHF.SOLOED), ch);
    return this.transport(`channel ${ch + 1} ${m & (1 << ch) ? "soloed" : "unsoloed"}`, (v) => v.solo(m));
  }

  async transport(what: string, fn: (v: Views) => Promise<State>): Promise<boolean> {
    if (!this.fm1 || !this.views) return false;
    try {
      this.onState(await fn(this.fm1.views));
      this.log(`FM-1: ${what}`);
      return true;
    } catch (e) {
      if (e instanceof ViewError) this.log(`${what}: ${e.busy && what.startsWith("tempo") ? "the clock comes from outside (CLOCK is not INT)" : e.message}`, true);
      else this.fail(what, e);
      return false;
    }
  }

  async factory(engine: number): Promise<FactoryPreset[]> {
    let l = this.factoryLists.get(engine);
    if (!l && this.fm1) { l = await this.fm1.views.factory(engine); this.factoryLists.set(engine, l); }
    return l ?? [];
  }

  /** a factory preset or a user slot on channel ch, as PRESETS on the FM-1 does (also while playing) */
  async loadPreset(ch: number, kind: number, engine: number, index: number): Promise<void> {
    if (!this.fm1) return;
    this.quietUntil = Infinity;
    try {
      const l = await this.fm1.views.load(ch, kind, engine, index);
      this.log(`loaded ${l.name} (${ENGINES[l.engine] ?? l.engine}) on channel ${l.channel + 1}`);
    } catch (e) {
      this.fail("loading the preset", e);
      return;
    } finally {
      this.quietUntil = Date.now() + 600;
    }
    if (ch === this.channel) this.loadChannel(ch);
  }
}
