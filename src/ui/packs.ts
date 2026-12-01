// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library's sound packs (the logic; library.ts draws them): the soundbank's FM-1 packs (its index.json, then each pack: pack.json and its .fm1sound files, or a sounds.json from before) and pack files
// opened from this computer, shown by pack or by type across the packs, with a search. A sound plays on the selected channel or goes into the editor's presets; a pack, or the
// sounds ticked in it, goes into the FM-1's user slots (each in its own slot) and, if asked, onto channels 1-6.
import {
  CHANNELS, channelChoices, fitPicks, ownSlots, placePicks, slotOfSound, overwritten, packFromStandard, packFromZip, packToZip, parseFm1PackJson,
  parsePackJson, parseSound, parseSyx, planPack, planPacks, presetFromPatch, readUserSlots, slotLabel as userSlotLabel, soundFileName, soundToPreset, TR,
  type ChannelChoice, type Pack, type PackPick, type PackPlan, type PresetJson, type SlotPack, type UserSlot,
} from "../protocol";
import { confirmWrite, download, h } from "./dom";
import type { Editor } from "./editor";
import { loadMyPacks, newId, saveMyPacks, type MyPack } from "./store";

/** the soundbank's root (vite.config.ts: SOUNDBANK_URL; in development the dev server's /soundbank/) */
export const SOUNDBANK_URL: string = __SOUNDBANK_URL__;

interface IndexEntry { name: string; title?: string; kind?: string; used_by?: string[]; path: string; files?: string[]; layout?: string }

/** a pack without slots of its own: where it goes by default, the first run of empty user slots long enough (else its
 *  own first_slot) */
export function freeStart(used: boolean[], n: number, fallback: number): number {
  for (let a = 0; a + n <= used.length; a++) if (used.slice(a, a + n).every((u) => !u)) return a + 1;
  return fallback;
}

/** the soundbank's FM-1 packs: index.json, then each pack: its pack.json and sounds/*.fm1sound.json (the FM-1 sounds
 *  standard), or a pack from before it, its sounds.json -> the packs, and what could not be read */
export async function readSoundbank(base = SOUNDBANK_URL, get: typeof fetch = fetch): Promise<{ packs: Array<{ pack: Pack; raw: string }>; skipped: string[] }> {
  const r = await get(`${base}index.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`index.json: ${r.status}`);
  const idx = (await r.json()) as { format?: string; packs?: IndexEntry[] };
  if (idx.format !== "nullwave-soundbank-index" || !Array.isArray(idx.packs)) throw new Error("index.json: not a soundbank index");
  const std = (e: IndexEntry) => e.layout === "fm1pack";   // (the FM-1 sounds standard: pack.json and its sounds)
  const wanted = idx.packs.filter((p) => p.used_by?.includes("fm1") && (!p.files || std(p) || p.files.includes("sounds.json")));
  const packs: Array<{ pack: Pack; raw: string }> = [], skipped: string[] = [];
  const text = async (path: string) => {
    const a = await get(`${base}${path}`, { cache: "no-cache" });
    if (!a.ok) throw new Error(`${path.split("/").pop()}: ${a.status}`);
    return a.text();
  };
  await Promise.all(wanted.map(async (e, i) => {
    try {
      if (std(e)) {
        const raw = await text(`${e.path}pack.json`), pj = parseFm1PackJson(raw);
        const sounds = await Promise.all(pj.sounds.map(async (rel) => parseSound(await text(`${e.path}${rel}`))));
        const lic = typeof pj.licence === "string" ? await text(`${e.path}${pj.licence}`).catch(() => undefined) : undefined;
        packs[i] = { pack: packFromStandard(pj, sounds, e.name.replace(/^fm1-/, ""), lic), raw };
      } else {
        const raw = await text(`${e.path}sounds.json`);
        packs[i] = { pack: parsePackJson(raw), raw };
      }
    } catch (err) { skipped.push(`${e.title ?? e.name} (${(err as Error).message})`); }
  }));
  return { packs: packs.filter(Boolean), skipped };
}

/** a file picked in the Library -> the packs in it: a .fm1pack (or a zip of a pack folder), a nullwave-pack JSON, an
 *  .fm1sound.json (a pack of one), a DX7 .syx (its voices, a bank's 32: a pack without slots) */
export async function packsFromFile(name: string, data: Uint8Array): Promise<Pack[]> {
  const base = name.replace(/\.(fm1pack|zip|json|syx)$/i, "").replace(/\.fm1sound$/i, "");
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "file";
  if (data[0] === 0x50 && data[1] === 0x4b) return [await packFromZip(data, slug)];
  if (data[0] === 0xf0) {
    const voices = parseSyx(data).flatMap((m) => m.patches);
    return [parsePackJson(JSON.stringify({ format: "nullwave-pack", version: 1, name: slug, title: base, description: `DX7 voices from ${name}.`,
      device: "fm1", first_slot: 1, sounds: voices.map((p) => ({ ...presetFromPatch(p), category: "other" })) }))];
  }
  const text = new TextDecoder().decode(data);
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("not a pack: no zip, JSON or DX7 SysEx"); }
  if (typeof o.fm1sound === "number") {
    const s = parseSound(text), { json } = soundToPreset(s);
    const p = parsePackJson(JSON.stringify({ format: "nullwave-pack", version: 1, name: slug, title: s.title, description: "", device: "fm1", first_slot: 1, sounds: [json] }));
    p.std = { pack: { fm1pack: 1, title: s.title, license: s.license ?? "own", sounds: [`sounds/${soundFileName(s.title)}`] }, sounds: [s] };
    return [p];
  }
  if (typeof o.fm1pack === "number") throw new Error("a pack.json alone: open the .fm1pack (or a zip of its folder) instead");
  return [parsePackJson(text)];
}

const slotList = (slots: number[]): string => {
  const s = [...slots].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i + 1 ? `USER ${s[i] + 1}–${s[j] + 1}` : j === i + 1 ? `USER ${s[i] + 1}, USER ${s[j] + 1}` : `USER ${s[i] + 1}`);
    i = j + 1;
  }
  return out.join(", ");
};


/** a pack the Library shows: the soundbank's, one opened from a file, or one made here (its id in "mine") */
export interface Shown { pack: Pack; raw: string; from: "soundbank" | "file" | "mine"; picked: Set<number>; start: number; channels: boolean; startSet?: boolean; mine?: string }

const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "pack";

/** a pack made here as a Pack (one with no sounds yet too: it shows, it does not send) */
export function packOfMine(m: MyPack): Pack {
  const base = { format: "nullwave-pack" as const, version: 1, name: `my-${slug(m.title)}`, title: m.title, description: m.description,
    firstSlot: m.firstSlot, slots: null, channels: [], sounds: m.sounds };
  return base;
}

/** the sound packs: the soundbank's, files opened, the packs made here; what is picked in each; sending (one pack,
 *  or every pack's picked sounds in one go, each to its own slots), exporting, and the pack builder's packs */
export class PackStore {
  shown: Shown[] = [];
  state: "idle" | "loading" | "done" = "idle";
  note = "";
  working = false;
  /** with several packs in one send: each channel 1-6 gets one of their sounds made for it (chosen in the dialog) */
  allChannels = true;
  progress: (d: number, t: number) => void = () => undefined;
  mine: MyPack[] = loadMyPacks();

  constructor(private ed: Editor, private changed: () => void) {
    for (const m of this.mine) this.addMine(m);
  }

  add(pack: Pack, raw: string, from: Shown["from"], mine?: string): Shown {
    const at = this.shown.findIndex((s) => (mine ? s.mine === mine : s.pack.name === pack.name && s.from === from));
    // (picked: the sounds ticked for "Send selected", across the packs; none to start with. One pack or every pack
    // goes whole, each to its own block of user slots)
    const s: Shown = { pack, raw, from, picked: new Set(), start: pack.firstSlot, channels: true, mine };
    if (at >= 0) this.shown[at] = s; else this.shown.push(s);
    return s;
  }
  private addMine(m: MyPack): Shown {
    return this.add(packOfMine(m), "", "mine", m.id);
  }

  async load(): Promise<void> {
    if (this.state === "loading") return;
    this.state = "loading"; this.note = "";
    this.changed();
    try {
      const got = await this.ed.soundbank();
      const mine = this.shown.filter((s) => s.from !== "soundbank");
      this.shown = [];
      for (const p of [...got.packs].sort((a, b) => a.pack.firstSlot - b.pack.firstSlot)) this.add(p.pack, p.raw, "soundbank");
      this.shown.push(...mine);
      if (got.skipped.length) this.note = `Left out: ${got.skipped.join(", ")}.`;
      if (!got.packs.length && !got.skipped.length) this.note = "The soundbank lists no FM-1 packs.";
    } catch {
      this.note = "The soundbank could not be reached just now. Open a pack file instead (Open file, top right), or try again later.";
    }
    this.state = "done";
    this.changed();
  }

  /** packs from a file (Open file): a .fm1pack, a zip of a pack folder, a pack JSON */
  async open(f: File): Promise<Shown[]> {
    const out: Shown[] = [];
    for (const p of await packsFromFile(f.name, new Uint8Array(await f.arrayBuffer()))) {
      out.push(this.add(p, "", "file"));
      this.ed.log(`opened ${p.title} (${p.sounds.length} sound${p.sounds.length > 1 ? "s" : ""})`);
    }
    this.changed();
    return out;
  }

  // ------------------------------------------------------------ the packs made here
  newPack(title: string, description: string, firstSlot: number, sounds: PresetJson[] = []): Shown {
    const m: MyPack = { id: newId(), title: title.trim() || "My pack", description: description.trim(), firstSlot, sounds };
    this.mine.push(m);
    saveMyPacks(this.mine);
    const s = this.addMine(m);
    this.ed.log(`made the pack ${m.title}${sounds.length ? ` with ${sounds[0].name}` : ""}`);
    this.changed();
    return s;
  }
  editPack(id: string, p: Partial<Pick<MyPack, "title" | "description" | "firstSlot">>): void {
    const m = this.mine.find((x) => x.id === id);
    if (!m) return;
    Object.assign(m, p);
    saveMyPacks(this.mine);
    const s = this.addMine(m);
    s.start = m.firstSlot;
    this.changed();
  }
  addToPack(id: string, j: PresetJson): void {
    const m = this.mine.find((x) => x.id === id);
    if (!m) return;
    if (m.firstSlot - 1 + m.sounds.length + 1 > this.ed.userSlots) { this.ed.log(`${m.title} is full: from USER ${m.firstSlot}, ${this.ed.userSlots - m.firstSlot + 1} sounds at most`, true); return; }
    m.sounds = [...m.sounds, j];
    saveMyPacks(this.mine);
    this.addMine(m);
    this.ed.log(`added ${j.name || "the sound"} to ${m.title} (${m.sounds.length} sound${m.sounds.length > 1 ? "s" : ""})`);
    this.changed();
  }
  removeFromPack(id: string, i: number): void {
    const m = this.mine.find((x) => x.id === id);
    if (!m) return;
    m.sounds = m.sounds.filter((_, k) => k !== i);
    saveMyPacks(this.mine);
    this.addMine(m);
    this.changed();
  }
  deletePack(id: string): void {
    this.mine = this.mine.filter((x) => x.id !== id);
    saveMyPacks(this.mine);
    this.shown = this.shown.filter((s) => s.mine !== id);
    this.changed();
  }

  /** a pack as a .fm1pack (the FM-1 sounds standard): the soundbank's keep their licence and slots */
  exportPack(s: Shown): void {
    const p = s.pack;
    if (!p.sounds.length) { this.ed.log(`${p.title} has no sounds yet`, true); return; }
    try {
      download(`${p.name || "pack"}.fm1pack`, packToZip(p, s.from === "soundbank" ? {} : { license: p.std?.pack.license ?? "own" }), "application/zip");
      this.ed.log(`exported ${p.title} as ${p.name || "pack"}.fm1pack`);
    } catch (e) { this.ed.fail("exporting the pack", e); }
  }

  // ------------------------------------------------------------ what goes where
  slotOf(s: Shown, i: number): number { return slotOfSound(s.pack, i, s.start, this.ed.userSlots); }
  /** where each picked sound really goes when they are sent together (a pack without slots of its own fills the free ones) */
  placed(): Map<Pack, Map<number, number>> | null {
    try {
      const fitted = fitPicks(this.shown.map((x) => ({ pack: x.pack, start: x.start, only: x.picked })), this.ed.userSlots);
      return new Map(placePicks(fitted.picks, this.ed.userSlots).map((x) => [x.pick.pack, x.slots]));
    } catch { return null; }
  }
  picked(): number { return this.shown.reduce((n, s) => n + s.picked.size, 0); }
  clearPicked(): void { for (const s of this.shown) s.picked.clear(); this.changed(); }
  private whole = (s: Shown) => new Set(s.pack.sounds.map((_, i) => i));
  total(): number { return this.shown.reduce((n, s) => n + s.pack.sounds.length, 0); }
  /** more picked than the user slots hold (32, or 64 on fm1 1.0): which would be left out */
  over(whole = false): Array<{ pack: Pack; sound: number }> {
    if (!whole && !this.picked()) return [];
    return fitPicks(this.shown.filter((x) => x.pack.sounds.length).map((x) => ({ pack: x.pack, start: x.start, only: whole ? this.whole(x) : x.picked })), this.ed.userSlots).left;
  }
  untickOver(): void {
    for (const x of this.over()) this.shown.find((s) => s.pack === x.pack)?.picked.delete(x.sound);
    this.changed();
  }
  /** sending every pack: the packs that fit whole, and those left out (an FM-1 with fewer user slots than the packs take) */
  fitting(): { send: Shown[]; left: Shown[] } {
    const all = this.shown.filter((s) => s.pack.sounds.length);
    const left = new Set(this.over(true).map((x) => x.pack));
    return { send: all.filter((s) => !left.has(s.pack)), left: all.filter((s) => left.has(s.pack)) };
  }
  why(): string { return !this.ed.fm1 ? "Connect an FM-1 to send." : !this.ed.views ? "This firmware has no preset lists (0x73): update it to send packs." : ""; }

  /** chosen: the channels are chosen below the text (this many left as they are), null: as the plan has them */
  private confirmText(what: string, plan: PackPlan, held: UserSlot[], of: Map<number, SlotPack>, chosen: number | null = null): string {
    const parts = [`${what} go into ${slotList(plan.slots.map((x) => x.slot))}, in the FM-1's flash.`];
    parts.push(held.length ? `Holding something now, and replaced: ${held.map((u) => userSlotLabel(u, of.get(u.slot))).join(", ")}.` : "Those slots are empty now.");
    if (chosen !== null)
      parts.push(`Then each channel below loads the sound shown${chosen ? "; the other channels stay as they are" : ""}.`);
    else if (plan.channels.length) {
      const chs = plan.channels.map((c) => `${c.channel + 1}${c.role ? ` ${c.role}` : ""}`);
      const left = CHANNELS - plan.channels.length;
      parts.push(`Then channel${chs.length > 1 ? "s" : ""} ${chs.join(", ")} load${chs.length > 1 ? "" : "s"} ${chs.length > 1 ? "their" : "its"} sound${left ? "; the other channels stay as they are" : ""}.`);
    } else parts.push(`Your channels keep their sounds; channel ${this.ed.channel + 1}'s is put back after the sends.`);
    return parts.join(" ");
  }

  /** one pack, whole; every pack in one go ("all"); or the sounds ticked across the packs ("selected"): each sound to
   *  its pack's own slot */
  async send(s: Shown | null, which: "all" | "selected" = "all"): Promise<void> {
    const ed = this.ed, fm1 = ed.fm1;
    if (this.working || !fm1 || !ed.views) return;
    let plan: PackPlan, title: string, what: string, done: string;
    let picks: PackPick[] = [], choices: ChannelChoice[] = [], leftOut = "";
    try {
      if (s) {
        plan = planPack(s.pack, { start: s.start, channels: s.channels, only: this.whole(s), slots: ed.userSlots });
        const n = plan.slots.length;
        title = n === s.pack.sounds.length ? `Send ${s.pack.title} to the FM-1?` : `Send ${n} sounds to the FM-1?`;
        what = n === s.pack.sounds.length ? `All ${n} sounds of ${s.pack.title}` : `${n} of ${s.pack.title}'s sounds`;
        done = s.pack.title;
      } else {
        let from: Shown[];
        if (which === "all") {
          const f = this.fitting();
          from = f.send;
          if (!from.length) throw new Error(`no pack fits this FM-1's ${ed.userSlots} user slots`);
          if (f.left.length) leftOut = ` Left out, no room in this FM-1's ${ed.userSlots} user slots: ${f.left.map((x) => x.pack.title).join(", ")}.`;
          picks = from.map((x) => ({ pack: x.pack, start: x.start, only: this.whole(x) }));
        } else {
          from = this.shown.filter((x) => x.picked.size);
          if (!from.length) throw new Error("no sounds picked");
          picks = from.map((x) => ({ pack: x.pack, start: x.start, only: x.picked }));
        }
        plan = planPacks(picks, { channels: false, slots: ed.userSlots });            // (the slots; the channels as chosen in the dialog)
        choices = this.allChannels ? channelChoices(picks, ed.userSlots) : [];
        title = which === "selected" ? `Send ${plan.slots.length} sound${plan.slots.length > 1 ? "s" : ""} to the FM-1?`
          : from.length > 1 ? `Send ${from.length} packs to the FM-1?` : `Send ${from[0].pack.title} to the FM-1?`;
        what = `${plan.slots.length} sound${plan.slots.length > 1 ? "s" : ""} from ${from.map((x) => x.pack.title).join(", ")}`;
        done = from.map((x) => x.pack.title).join(", ");
      }
    } catch (e) { ed.log((e as Error).message, true); return; }
    this.working = true;
    this.changed();
    try {
      const st = await fm1.views.state();
      if (st.transport & TR.PLAYING) { ed.log("the FM-1 is playing: stop it first, then send the pack", true); return; }
      const now = await ed.slotInfo(true), held = overwritten(plan, now.user);
      // several packs: one choice a channel, the first sound made for it by user slot unless changed here
      const sel = new Map<number, HTMLSelectElement>();
      const extra = choices.length ? h("div", { class: "chplan", "data-testid": "channel-plan" }, ...choices.map((c) => {
        const box = h("select", { "aria-label": `Channel ${c.channel + 1}`, "data-channel": c.channel + 1 },
          ...c.options.map((o) => h("option", { value: o.id }, `${o.name} · ${o.pack.title}`)), h("option", { value: "" }, "keep its sound"));
        sel.set(c.channel, box);
        return h("label", { class: "opt" }, h("span", { class: "chn" }, `CH ${c.channel + 1} ${c.role}`), box);
      })) : undefined;
      const text = this.confirmText(what, plan, held, now.packs, choices.length ? CHANNELS - choices.length : null) + leftOut;
      if (!(await confirmWrite(title, text, "Send to the FM-1", extra))) return;
      if (choices.length)
        plan = planPacks(picks, { channels: true, choose: new Map([...sel].map(([ch, box]) => [ch, box.value || null])), slots: ed.userSlots });
      await ed.sendPack(plan, (d, t) => this.progress(d, t));
      ed.log(`sent ${done}: ${slotList(plan.slots.map((x) => x.slot))}${plan.channels.length ? `, on channel${plan.channels.length > 1 ? "s" : ""} ${plan.channels.map((c) => c.channel + 1).join(", ")}` : ""}`);
    } catch (e) {
      ed.fail("sending the pack", e);
    } finally {
      this.working = false;
      this.progress(0, 0);
      this.changed();
    }
  }

  /** the packs without slots of their own start where the FM-1 has room (read once a connection, and after a send) */
  private roomFor = "";
  async findRoom(): Promise<void> {
    const ed = this.ed;
    const id = ed.cap ? `${ed.cap.identity}:${this.shown.length}` : "";
    if (!ed.fm1 || !ed.views || !id || id === this.roomFor || !this.shown.some((x) => !ownSlots(x.pack, ed.userSlots) && !x.startSet && x.from !== "mine")) return;
    this.roomFor = id;
    try {
      const used = (await readUserSlots(ed.fm1, ed.userSlots)).map((u) => u.used);
      for (const x of this.shown) if (!ownSlots(x.pack, ed.userSlots) && !x.startSet && x.from !== "mine") x.start = freeStart(used, x.pack.sounds.length, x.pack.firstSlot);
      if (!this.working) this.changed();
    } catch { this.roomFor = ""; }
  }
  resetRoom(): void { this.roomFor = ""; }
}
