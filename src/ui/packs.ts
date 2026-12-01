// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library's sound packs: the soundbank's FM-1 packs (its index.json, then each pack: pack.json and its .fm1sound files, or a sounds.json from before) and pack files
// opened from this computer, shown by pack or by type across the packs, with a search. A sound plays on the selected channel or goes into the editor's presets; a pack, or the
// sounds ticked in it, goes into the FM-1's user slots (each in its own slot) and, if asked, onto channels 1-6.
import {
  CATEGORIES, CHANNELS, channelChoices, fitPicks, ownSlots, placePicks, matchSound, slotOfSound, overwritten, packFromStandard, packFromZip, packToZip, parseFm1PackJson,
  parsePackJson, parseSound, parseSyx, planPack, planPacks, presetFromPatch, readUserSlots, slotLabel as userSlotLabel, soundFileName, soundsByCategory, soundToPreset, TR,
  type ChannelChoice, type Pack, type PackPick, type PackPlan, type SlotPack, type UserSlot,
} from "../protocol";
import { confirmWrite, download, h, pickFiles } from "./dom";
import type { Editor } from "./editor";

/** the soundbank's root (vite.config.ts: SOUNDBANK_URL; in development the dev server's /soundbank/) */
export const SOUNDBANK_URL: string = __SOUNDBANK_URL__;

interface IndexEntry { name: string; title?: string; kind?: string; used_by?: string[]; path: string; files?: string[]; layout?: string }
interface Shown { pack: Pack; raw: string; from: string; picked: Set<number>; start: number; channels: boolean; startSet?: boolean }

/** a pack without slots of its own: where it goes by default, the first run of empty user slots long enough (else its
 *  own first_slot) */
export function freeStart(used: boolean[], n: number, fallback: number): number {
  for (let a = 0; a + n <= used.length; a++) if (used.slice(a, a + n).every((u) => !u)) return a + 1;
  return fallback;
}
type View = "pack" | "type";
const VIEW_KEY = "nullwave-editor-packs-view";
const loadView = (): View => { try { return localStorage.getItem(VIEW_KEY) === "type" ? "type" : "pack"; } catch { return "pack"; } };
const saveView = (v: View): void => { try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window */ } };
const CAT_TITLE: Record<string, string> = { fx: "FX" };
const catTitle = (c: string): string => CAT_TITLE[c] ?? c[0].toUpperCase() + c.slice(1);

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

export function packs(ed: Editor): HTMLElement {
  const root = h("div", { class: "packs", "data-testid": "packs" });
  const shown: Shown[] = [];
  let state: "idle" | "loading" | "done" = "idle", note = "", working = false;
  let view: View = loadView(), query = "", allChannels = true;
  const prog = h("progress", { max: 1, value: 0, hidden: true });

  const add = (pack: Pack, raw: string, from: string) => {
    const at = shown.findIndex((s) => s.pack.name === pack.name && s.from === from);
    // (a pack with slots of its own starts all ticked; one without starts with none: it would land on another's slots)
    const s: Shown = { pack, raw, from, picked: new Set(pack.slots ? pack.sounds.map((_, i) => i) : []), start: pack.firstSlot, channels: true };
    if (at >= 0) shown[at] = s; else shown.push(s);
  };

  const load = async () => {
    if (state === "loading") return;
    state = "loading"; note = "";
    render();
    try {
      const got = await ed.soundbank();
      for (const p of [...got.packs].sort((a, b) => a.pack.firstSlot - b.pack.firstSlot)) add(p.pack, p.raw, "soundbank");
      if (got.skipped.length) note = `Left out: ${got.skipped.join(", ")}.`;
      if (!got.packs.length && !got.skipped.length) note = "The soundbank lists no FM-1 packs.";
    } catch {
      note = "The soundbank could not be reached just now. Open a pack file instead, or try again later.";
    }
    state = "done";
    render();
  };

  const openFile = async () => {
    const files = await pickFiles(".fm1pack,.zip,.json,.syx,application/zip,application/json", true);
    for (const f of files) {
      try {
        for (const p of await packsFromFile(f.name, new Uint8Array(await f.arrayBuffer()))) {
          add(p, "", "file");
          ed.log(`opened ${p.title} (${p.sounds.length} sound${p.sounds.length > 1 ? "s" : ""})`);
        }
      } catch (e) { ed.log(`${f.name}: ${(e as Error).message}`, true); }
    }
    render();
  };

  /** a pack as a .fm1pack (the FM-1 sounds standard): the soundbank's keep their licence and slots */
  const exportPack = (s: Shown) => {
    const p = s.pack;
    try {
      download(`${p.name || "pack"}.fm1pack`, packToZip(p, s.from === "soundbank" ? {} : { license: p.std?.pack.license ?? "own" }), "application/zip");
      ed.log(`exported ${p.title} as ${p.name || "pack"}.fm1pack`);
    } catch (e) { ed.fail("exporting the pack", e); }
  };

  const audition = async (s: Shown, i: number) => {
    if (working) return;
    try { await ed.sendPreset(s.pack.sounds[i]); } catch (e) { ed.fail("playing the sound", e); }
  };

  /** chosen: the channels are chosen below the text (this many left as they are), null: as the plan has them */
  const confirmText = (what: string, plan: PackPlan, held: UserSlot[], of: Map<number, SlotPack>, chosen: number | null = null): string => {
    const parts = [`${what} go into ${slotList(plan.slots.map((x) => x.slot))}, in the FM-1's flash.`];
    parts.push(held.length ? `Holding something now, and replaced: ${held.map((u) => userSlotLabel(u, of.get(u.slot))).join(", ")}.` : "Those slots are empty now.");
    if (chosen !== null)
      parts.push(`Then each channel below loads the sound shown${chosen ? "; the other channels stay as they are" : ""}.`);
    else if (plan.channels.length) {
      const chs = plan.channels.map((c) => `${c.channel + 1}${c.role ? ` ${c.role}` : ""}`);
      const left = CHANNELS - plan.channels.length;
      parts.push(`Then channel${chs.length > 1 ? "s" : ""} ${chs.join(", ")} load${chs.length > 1 ? "" : "s"} ${chs.length > 1 ? "their" : "its"} sound${left ? "; the other channels stay as they are" : ""}.`);
    } else parts.push(`Your channels keep their sounds; channel ${ed.channel + 1}'s is put back after the sends.`);
    return parts.join(" ");
  };

  /** one pack (by pack), or every pack's ticked sounds (by type) */
  const send = async (s: Shown | null) => {
    const fm1 = ed.fm1;
    if (working || !fm1 || !ed.views) return;
    let plan: PackPlan, title: string, what: string, done: string;
    let picks: PackPick[] = [], choices: ChannelChoice[] = [];
    try {
      if (s) {
        plan = planPack(s.pack, { start: s.start, channels: s.channels, only: s.picked, slots: ed.userSlots });
        const n = plan.slots.length;
        title = n === s.pack.sounds.length ? `Send ${s.pack.title} to the FM-1?` : `Send ${n} sounds to the FM-1?`;
        what = n === s.pack.sounds.length ? `All ${n} sounds of ${s.pack.title}` : `${n} of ${s.pack.title}'s sounds`;
        done = s.pack.title;
      } else {
        const from = shown.filter((x) => x.picked.size);
        picks = from.map((x) => ({ pack: x.pack, start: x.start, only: x.picked }));
        plan = planPacks(picks, { channels: false, slots: ed.userSlots });            // (the slots; the channels as chosen in the dialog)
        choices = allChannels ? channelChoices(picks, ed.userSlots) : [];
        title = `Send ${plan.slots.length} sound${plan.slots.length > 1 ? "s" : ""} to the FM-1?`;
        what = `${plan.slots.length} sound${plan.slots.length > 1 ? "s" : ""} from ${from.map((x) => x.pack.title).join(", ")}`;
        done = from.map((x) => x.pack.title).join(", ");
      }
    } catch (e) { ed.log((e as Error).message, true); return; }
    working = true;
    render();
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
      const text = confirmText(what, plan, held, now.packs, choices.length ? CHANNELS - choices.length : null);
      if (!(await confirmWrite(title, text, "Send to the FM-1", extra))) return;
      if (choices.length)
        plan = planPacks(picks, { channels: true, choose: new Map([...sel].map(([ch, box]) => [ch, box.value || null])), slots: ed.userSlots });
      prog.hidden = false; prog.value = 0;
      await ed.sendPack(plan, (d, t) => { prog.value = t ? d / t : 0; });
      ed.log(`sent ${done}: ${slotList(plan.slots.map((x) => x.slot))}${plan.channels.length ? `, on channel${plan.channels.length > 1 ? "s" : ""} ${plan.channels.map((c) => c.channel + 1).join(", ")}` : ""}`);
    } catch (e) {
      ed.fail("sending the pack", e);
    } finally {
      working = false;
      prog.hidden = true;
      render();
    }
  };

  /** one sound's row: its tick box, name and tags, engine, slot (with its pack in the type view), and actions */
  /** the type view: where each picked sound really goes when they are sent together (null: no room) */
  let placed: Map<Pack, Map<number, number>> | null = null;
  const slotLabel = (s: Shown, i: number): string => {
    if (placed && s.picked.has(i)) { const x = placed.get(s.pack)?.get(i); return x === undefined ? "no slot left" : `USER ${x + 1}`; }
    return `USER ${slotOfSound(s.pack, i, s.start, ed.userSlots) + 1}`;
  };
  const soundRow = (s: Shown, i: number, withPack: boolean) => {
    const p = s.pack, j = p.sounds[i], c = p.channels.find((x) => x.sound === i);
    const can = !!ed.fm1 && ed.canSound && !working;
    const box = h("input", { type: "checkbox", checked: s.picked.has(i), "aria-label": `Pick ${j.name}`, "data-pick": i });
    box.addEventListener("change", () => { if (box.checked) s.picked.add(i); else s.picked.delete(i); render(); });
    return h("tr", { "data-sound": j.name, "data-of": p.name },
      h("td", { class: "name" }, h("label", { class: "pick" }, box, h("span", {}, j.name, h("span", { class: "tags" }, (j.tags ?? []).join(" "))))),
      h("td", { class: "m kindcol" }, j.engine),
      h("td", { class: "m size" }, withPack ? h("span", { class: "of" }, `${p.title} · `) : "", withPack ? slotLabel(s, i) : `USER ${slotOfSound(p, i, s.start, ed.userSlots) + 1}`,
        c ? h("span", { class: "role" }, ` · CH ${c.channel} ${c.role}`) : ""),
      h("td", { class: "acts" }, h("div", { class: "row" },
        h("button", { class: "btn small", type: "button", "data-act": "audition", disabled: !can, onclick: () => audition(s, i) }, `Play on CH ${ed.channel + 1}`),
        h("button", { class: "btn small", type: "button", "data-act": "add", onclick: () => { ed.addToLibrary(j); ed.log(`added ${j.name} (${j.engine}) to your presets`); } }, "Add to my presets"))));
  };
  const head = (c: string) => h("tr", { class: "cathead", "data-category": c }, h("td", { colspan: 4 }, catTitle(c)));
  const table = (rows: HTMLElement[]) => h("table", { class: "tbl" },
    h("colgroup", {}, ...["34%", "14%", "18%", "34%"].map((w) => h("col", { style: `width:${w}` }))), h("tbody", {}, ...rows));
  const why = () => !ed.fm1 ? "Connect an FM-1 to send." : !ed.views ? "This firmware has no preset lists (0x73): update it to send packs." : "";

  const packView = (s: Shown) => {
    const p = s.pack, n = p.sounds.length, picked = s.picked.size, all = picked === n;
    const can = !!ed.fm1 && ed.canSound && !working;
    const rows = soundsByCategory(p).flatMap((g) => {
      const hits = g.sounds.filter((i) => matchSound(p, i, query));
      return hits.length ? [head(g.category), ...hits.map((i) => soundRow(s, i, false))] : [];
    });
    const start = h("select", { "aria-label": "Start slot", "data-testid": "pack-start" },
      ...Array.from({ length: Math.max(1, ed.userSlots - n + 1) }, (_, k) => h("option", { value: k + 1 }, `USER ${k + 1}`)));
    start.value = String(s.start);
    start.addEventListener("change", () => { s.start = Number(start.value); s.startSet = true; render(); });
    const chBox = h("input", { type: "checkbox", checked: s.channels, "data-testid": "pack-channels" });
    chBox.addEventListener("change", () => { s.channels = chBox.checked; });
    if (query && !rows.length) return "";
    const w = why();
    return h("div", { class: "pack", "data-pack": p.name },
      h("h4", {}, p.title, s.from === "file" ? h("span", { class: "pill" }, "file") : ""),
      p.description ? h("p", { class: "desc" }, p.description) : "",
      ownSlots(p, ed.userSlots) ? "" : h("p", { class: "hint", "data-testid": "pack-noslots" }, `No user slots of its own: it goes from USER ${s.start} (${ed.fm1 ? "the first room on your FM-1" : "pick the start below"}), and the confirm names any slot it would replace. Tick its sounds, or All.`),
      table(rows),
      h("div", { class: "row packctl" },
        h("button", { class: "btn small", type: "button", disabled: all, onclick: () => { s.picked = new Set(p.sounds.map((_, i) => i)); render(); } }, "All"),
        h("button", { class: "btn small", type: "button", disabled: !picked, onclick: () => { s.picked.clear(); render(); } }, "None"),
        ownSlots(p, ed.userSlots) ? "" : h("label", { class: "opt" }, "Start at", start),
        h("label", { class: "opt" }, chBox, `Also put the first six on channels 1–${CHANNELS}`)),
      h("div", { class: "row packctl" },
        h("button", { class: "btn small solid", type: "button", "data-act": "send-pack", disabled: !can || !ed.views || !picked, onclick: () => send(s) },
          all ? "Send pack to the FM-1" : `Send selected (${picked})`),
        h("button", { class: "btn small", type: "button", "data-act": "export-pack", onclick: () => exportPack(s) }, "Export .fm1pack"),
        w ? h("span", { class: "hint" }, w) : ""));
  };

  /** every pack's sounds, by what they are for: one list, one send */
  const typeView = () => {
    // (the slots the picked sounds really get together: a pack without slots of its own fills the free ones)
    placed = null;
    try {
      const fitted = fitPicks(shown.map((x) => ({ pack: x.pack, start: x.start, only: x.picked })), ed.userSlots);
      placed = new Map(placePicks(fitted.picks, ed.userSlots).map((x) => [x.pick.pack, x.slots]));
    } catch { placed = null; }
    const can = !!ed.fm1 && ed.canSound && !working;
    const rows: HTMLElement[] = [];
    for (const c of [...CATEGORIES, "other"]) {
      const hits = shown.flatMap((s) => soundsByCategory(s.pack).filter((g) => g.category === c)
        .flatMap((g) => g.sounds.filter((i) => matchSound(s.pack, i, query)).map((i) => ({ own: ownSlots(s.pack, ed.userSlots) ? 0 : 1, slot: placed?.get(s.pack)?.get(i) ?? slotOfSound(s.pack, i, s.start, ed.userSlots), row: soundRow(s, i, true) }))))
        .sort((a, b) => a.own - b.own || a.slot - b.slot).map((x) => x.row);   // (by slot, as the FM-1 lists them; packs without slots after)
      if (hits.length) rows.push(head(c), ...hits);
    }
    const picked = shown.reduce((n, s) => n + s.picked.size, 0), total = shown.reduce((n, s) => n + s.pack.sounds.length, 0);
    const chBox = h("input", { type: "checkbox", checked: allChannels, "data-testid": "types-channels" });
    chBox.addEventListener("change", () => { allChannels = chBox.checked; });
    const w = why();
    // more picked than the user slots hold (32, or 64 on fm1 1.0): say how many fit and which would be left out, and offer to untick them
    const fit = picked ? fitPicks(shown.map((x) => ({ pack: x.pack, start: x.start, only: x.picked })), ed.userSlots) : { picks: [], left: [] };
    const over = fit.left.length ? h("div", { class: "hint", "data-testid": "too-many", role: "status" },
      `${picked} sounds picked; the FM-1 has ${ed.userSlots} user slots, so ${picked - fit.left.length} fit. Left out: ${fit.left.map((x) => `${x.pack.sounds[x.sound].name} (${x.pack.title})`).join(", ")}. `,
      h("button", { class: "btn small", type: "button", "data-act": "untick-over", onclick: () => {
        for (const x of fit.left) shown.find((s) => s.pack === x.pack)?.picked.delete(x.sound);
        render();
      } }, `Untick the ${fit.left.length} that don't fit`)) : "";
    return h("div", { class: "pack bytype", "data-testid": "by-type" },
      rows.length ? table(rows) : h("p", { class: "hint" }, "No sound matches."),
      h("div", { class: "row packctl" },
        h("button", { class: "btn small", type: "button", disabled: picked === total, onclick: () => { for (const s of shown) s.picked = new Set(s.pack.sounds.map((_, i) => i)); render(); } }, "All"),
        h("button", { class: "btn small", type: "button", disabled: !picked, onclick: () => { for (const s of shown) s.picked.clear(); render(); } }, "None"),
        h("label", { class: "opt" }, chBox, `Also put each pack's first six on channels 1–${CHANNELS}`)),
      over,
      h("div", { class: "row packctl" },
        h("button", { class: "btn small solid", type: "button", "data-act": "send-types", disabled: !can || !ed.views || !picked || !!fit.left.length, onclick: () => send(null) },
          `Send selected (${picked})`),
        w ? h("span", { class: "hint" }, w) : ""));
  };

  const search = h("input", { type: "search", class: "search", placeholder: "Search: name, tag, type, engine, pack", "aria-label": "Search the sounds", "data-testid": "packs-search" });
  search.addEventListener("input", () => { query = search.value; renderList(); });
  const list = h("div", { class: "packlist" });
  const renderList = () => { list.replaceChildren(...(view === "type" ? [typeView()] : shown.map(packView))); };

  const render = () => {
    const kids: Array<HTMLElement | string> = [
      h("h3", {}, "Sound packs"),
      h("p", {}, "Sounds from the nullwave soundbank, ten to a pack. Play one on the selected channel or add it to your presets; send a whole pack, or the sounds you tick, to the FM-1's user slots. The FM-1 has to be stopped for that."),
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn small", type: "button", "data-act": "open-pack", onclick: openFile }, "Open a pack or sound file"),
        state === "done" && note ? h("button", { class: "btn small", type: "button", onclick: load }, "Read the soundbank again") : ""),
    ];
    if (state === "loading") kids.push(h("p", { class: "hint" }, "Reading the soundbank…"));
    if (note) kids.push(h("p", { class: "hint", "data-testid": "packs-note" }, note));
    if (shown.length) {
      const tab = (v: View, label: string) => h("button", { type: "button", "aria-selected": String(view === v), "data-view": v,
        onclick: () => { view = v; saveView(v); render(); } }, label);
      kids.push(h("div", { class: "row packbar" }, h("div", { class: "groups", role: "tablist", "aria-label": "Show the sounds" }, tab("pack", "By pack"), tab("type", "By type")), search));
    }
    kids.push(prog, list);
    renderList();
    root.replaceChildren(...kids);
  };

  // the packs without slots of their own start where the FM-1 has room (read once a connection, and after a send)
  let roomFor = "";
  const findRoom = async () => {
    const id = ed.cap ? `${ed.cap.identity}:${shown.length}` : "";
    if (!ed.fm1 || !ed.views || !id || id === roomFor || !shown.some((x) => !ownSlots(x.pack, ed.userSlots) && !x.startSet)) return;
    roomFor = id;
    try {
      const used = (await readUserSlots(ed.fm1, ed.userSlots)).map((u) => u.used);
      for (const x of shown) if (!ownSlots(x.pack, ed.userSlots) && !x.startSet) x.start = freeStart(used, x.pack.sounds.length, x.pack.firstSlot);
      if (!working) render();
    } catch { roomFor = ""; }
  };
  const maybeLoad = () => { if (ed.tab === "library" && state === "idle") void load().then(findRoom); else if (ed.tab === "library") void findRoom(); };
  ed.on((t) => {
    if (t === "tab") maybeLoad();
    if (t === "presets") { roomFor = ""; void findRoom(); }
    if (t === "conn" && ed.fm1 && ed.tab === "library") void findRoom();
    if (!working && (t === "conn" || t === "channel")) render();
  });
  render();
  maybeLoad();
  return root;
}
