// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library: one browser for every sound the editor knows. On the left where they come from (the FM-1's factory
// sounds, the sound packs, my presets kept in this browser, the FM-1's user slots) and what they are for; in the
// middle a search and one compact table, a page at a time so it fits the screen; on the right the selected sound and
// what can be done with it (load it on the selected channel, keep it in a user slot, put it in a pack of mine or in
// my presets, export it). The sound packs add their cards above the table: send one, send them all at once (each to
// its own block of user slots), export one, or make a pack of my own (packs.ts PackStore). Shown without an FM-1 too:
// the factory list the editor carries, the soundbank, my presets.
import {
  CATEGORIES, CHANNELS, ENGINES, KIND, ownSlots, parsePresetJson, parseSound, parseSyx, presetFromPatch, presetPath, presetToSound, slotLabel,
  soundFileName, soundText, soundToPreset, titleOf, type PresetJson, type SlotPack, type UserSlot,
} from "../protocol";
import { DEFAULT_CHANNELS, FACTORY, FACTORY_FIRMWARE, factorySounds, type FactorySound } from "../lib/factory";
import { confirmWrite, download, h } from "./dom";
import type { Editor } from "./editor";
import { openers } from "./open";
import { PackStore, type Shown } from "./packs";
import type { LibPreset } from "./store";
import { INSTALLER_URL } from "./update";

type Src = "all" | "factory" | "packs" | "mine" | "user";
const SOURCES: Array<[Src, string]> = [["all", "All sounds"], ["factory", "Factory"], ["packs", "Sound packs"], ["mine", "My presets"], ["user", "On the FM-1"]];
const TYPES = [...CATEGORIES, "other"];
const catTitle = (c: string): string => (c === "fx" ? "FX" : c[0].toUpperCase() + c.slice(1));
const rank = (c: string): number => { const i = TYPES.indexOf(c); return i < 0 ? TYPES.length : i; };
const SRC_KEY = "nullwave-editor-library-source";

/** one row of the browser: a sound from somewhere, with what it is */
interface Item {
  key: string; src: Exclude<Src, "all">; name: string; cat: string; engine: string; slot: string; tags: string; slotNo: number;
  fac?: FactorySound; pack?: Shown; i?: number; lib?: LibPreset; user?: UserSlot; json?: PresetJson;
}

/** a pack's own key in the Library: the one made here by its id, the others by where they came from and their name */
const packKey = (s: Shown): string => s.mine ?? `${s.from}:${s.pack.name}`;

export function library(ed: Editor): HTMLElement {
  const root = h("section", { class: "library browse", "aria-label": "Library" });
  const store = new PackStore(ed, () => render());
  let src: Src = (() => { try { const v = localStorage.getItem(SRC_KEY) as Src | null; return v && SOURCES.some(([k]) => k === v) ? v : "all"; } catch { return "all"; } })();
  let type = "", query = "", page = 0, perPage = 12, selKey = "", packSel = "", userOf = "", working = false;
  let lists: string[][] = FACTORY, from = `firmware ${FACTORY_FIRMWARE}`, readFor = "";
  let slots: { user: UserSlot[]; packs: Map<number, SlotPack> } | null = null, slotsFor = "";
  const ticked: string[] = [];                      // (factory sounds ticked, engine:index, in the order ticked: onto channels 1..n)
  const prog = h("progress", { max: 1, value: 0, hidden: true });
  store.progress = (d, t) => { prog.hidden = !t; prog.value = t ? d / t : 0; };

  // ------------------------------------------------------------ what the FM-1 has
  const readLists = async () => {
    const id = ed.cap ? `${ed.cap.identity}:${ed.cap.appVersion}` : "";
    if (!ed.fm1 || !ed.views || id === readFor) return;
    readFor = id;
    try {
      const got: string[][] = [];
      for (let e = 0; e < ENGINES.length; e++) got.push((await ed.factory(e)).map((p) => p.name));
      lists = got; from = `this FM-1 (${ed.cap?.appVersion ?? "?"})`;
    } catch { readFor = ""; }
    render();
  };
  const readSlots = async (force = false) => {
    if (!ed.fm1 || !ed.views) { slots = null; return; }
    const id = `${ed.cap?.identity}:${ed.userSlots}`;
    if (!force && id === slotsFor && slots) return;
    slotsFor = id;
    try { slots = await ed.slotInfo(force); } catch (e) { slotsFor = ""; ed.fail("reading the presets", e); }
    render();
  };

  // ------------------------------------------------------------ the items
  const factoryItems = (): Item[] => factorySounds(lists).map((s) => ({ key: `f:${s.engine}:${s.index}`, src: "factory", name: s.name, cat: s.category,
    engine: ENGINES[s.engine], slot: `#${s.index + 1}`, tags: "factory", slotNo: s.engine * 100 + s.index, fac: s }));
  const packItems = (): Item[] => {
    const placed = store.placed();
    return store.shown.flatMap((s) => s.pack.sounds.map((j, i) => {
      const at = (s.picked.has(i) ? placed?.get(s.pack)?.get(i) : undefined) ?? store.slotOf(s, i);
      const c = s.pack.channels.find((x) => x.sound === i);
      return { key: `p:${s.mine ?? s.pack.name}:${s.from}:${i}`, src: "packs" as const, name: j.name, cat: j.category && CATEGORIES.includes(j.category) ? j.category : "other",
        engine: j.engine, slot: `USER ${at + 1}${c ? ` · CH ${c.channel} ${c.role}` : ""}`, tags: `${(j.tags ?? []).join(" ")} ${s.pack.title} ${s.pack.name}`,
        slotNo: (ownSlots(s.pack, ed.userSlots) ? 0 : 1000) + at, pack: s, i, json: j };
    }));
  };
  const mineItems = (): Item[] => ed.library.map((p, k) => ({ key: `m:${p.id}`, src: "mine", name: p.json.name || "untitled",
    cat: p.json.category && CATEGORIES.includes(p.json.category) ? p.json.category : "other", engine: p.json.engine, slot: "", tags: (p.json.tags ?? []).join(" "), slotNo: k, lib: p, json: p.json }));
  const userItems = (all = false): Item[] => {
    if (!slots) return [];
    const of = slots.packs;
    // (a slot's type: its pack sound's, when it is one)
    const catOf = (u: UserSlot) => {
      const sp = of.get(u.slot);
      const s = sp ? store.shown.find((x) => x.pack.name === sp.pack) : null;
      const j = s?.pack.sounds.find((x) => x.name.toUpperCase() === u.name.toUpperCase());
      return j?.category && CATEGORIES.includes(j.category) ? j.category : "other";
    };
    return slots.user.filter((u) => (all ? true : u.used))
      .filter((u) => !userOf || (userOf === "none" ? u.used && !of.has(u.slot) : of.get(u.slot)?.pack === userOf))
      .map((u) => ({ key: `u:${u.slot}`, src: "user" as const, name: u.used ? u.name : "empty", cat: u.used ? catOf(u) : "other",
        engine: u.used && u.engine !== null ? ENGINES[u.engine] ?? "" : "", slot: slotLabel(u, of.get(u.slot)).replace(/^USER \d+ · [^·]+(· )?/, "") || "",
        tags: of.get(u.slot)?.title ?? "", slotNo: u.slot, user: u }));
  };
  const itemsOf = (s: Src): Item[] => s === "factory" ? factoryItems() : s === "packs" ? packItems() : s === "mine" ? mineItems() : s === "user" ? userItems(true)
    : [...factoryItems(), ...packItems(), ...mineItems(), ...userItems()];
  const match = (it: Item) => query.toLowerCase().split(/\s+/).filter(Boolean)
    .every((w) => `${it.name} ${it.engine} ${it.cat} ${it.tags} ${it.slot}`.toLowerCase().includes(w));
  const shownItems = (): Item[] => {
    let all = itemsOf(src);
    if (src === "packs" && packSel) all = all.filter((it) => it.pack && packKey(it.pack) === packSel);
    if (type) all = all.filter((it) => it.cat === type);
    all = all.filter(match);
    // (the packs by type, then by slot, as the FM-1 lists them; the user slots by slot)
    if (src === "packs" && !packSel) all.sort((a, b) => rank(a.cat) - rank(b.cat) || a.slotNo - b.slotNo);
    if (src === "packs" && packSel) all.sort((a, b) => rank(a.cat) - rank(b.cat) || a.slotNo - b.slotNo);
    return all;
  };

  // ------------------------------------------------------------ doing things with a sound
  const busy = async (what: string, fn: () => Promise<void>) => {
    if (working) return;
    working = true; render();
    try { await fn(); } catch (e) { ed.fail(what, e); } finally { working = false; render(); }
  };
  const canLoad = () => !!ed.fm1 && ed.canSound && !working && !store.working;
  /** a sound as a preset: its own, or (factory, user slot) loaded on the selected channel and read back */
  const jsonOf = async (it: Item): Promise<PresetJson> => {
    if (it.json) return it.json;
    if (!ed.fm1) throw new Error("connect an FM-1 first: a factory sound or a user slot is read from it");
    if (it.fac) await ed.loadPreset(ed.channel, KIND.FACTORY, it.fac.engine, it.fac.index);
    else if (it.user) await ed.loadPreset(ed.channel, KIND.USER, it.user.engine ?? 0, it.user.slot);
    return ed.fm1.readPresetJson();
  };
  const play = (it: Item) => busy("playing the sound", async () => {
    if (it.fac) await ed.loadPreset(ed.channel, KIND.FACTORY, it.fac.engine, it.fac.index);
    else if (it.user) { if (it.user.used) await ed.loadPreset(ed.channel, KIND.USER, it.user.engine ?? 0, it.user.slot); }
    else if (it.json) await ed.sendPreset(it.json);
  });
  const slotSelect = () => {
    const sel = h("select", { "aria-label": "User slot", id: "slot" }, ...Array.from({ length: ed.userSlots }, (_, i) => {
      const u = slots?.user.find((x) => x.slot === i);
      return h("option", { value: i }, u ? slotLabel(u, slots!.packs.get(i)) : `USER ${i + 1}`);
    }));
    sel.value = "0";
    return sel;
  };
  const keepInSlot = async (it: Item) => {
    if (!ed.fm1) return;
    await readSlots();
    const sel = slotSelect();
    const pickD = h("div", { class: "chplan" }, h("label", { class: "opt" }, h("span", { class: "chn" }, "Keep it in"), sel));
    const go = await confirmWrite(`Keep ${it.name} in a user slot?`, `It plays on channel ${ed.channel + 1} and is kept in the slot you pick, in the FM-1's flash, over what is there. Only while the FM-1 is stopped.`, "Keep it", pickD);
    if (!go) return;
    const at = Number(sel.value);
    busy("keeping the sound", async () => { await ed.sendPreset(await jsonOf(it), { store: true, slot: at }); await readSlots(true); });
  };
  const addToPack = async (it: Item) => {
    const sel = h("select", { "aria-label": "Pack", "data-testid": "pack-choice" }, ...store.mine.map((m) => h("option", { value: m.id }, `${m.title} (${m.sounds.length})`)),
      h("option", { value: "" }, "A new pack…"));
    const name = h("input", { type: "text", class: "text", "aria-label": "New pack's name", placeholder: "New pack's name", value: "" });
    const showName = () => { name.hidden = sel.value !== ""; };
    sel.addEventListener("change", showName);
    showName();
    const box = h("div", { class: "chplan" }, h("label", { class: "opt" }, h("span", { class: "chn" }, "Pack"), sel), name);
    if (!(await confirmWrite(`Add ${it.name} to a pack?`, "Packs of your own are kept in this browser, shown with the sound packs, and sent or exported like them.", "Add it", box))) return;
    const id = sel.value, title = name.value;
    busy("adding the sound", async () => {
      const j = await jsonOf(it);
      if (id) store.addToPack(id, j);
      else { const s = store.newPack(title || "My pack", "", ed.userSlots >= 64 ? 41 : 1, [j]); packSel = packKey(s); }
    });
  };
  const addMine = (it: Item) => busy("adding the sound", async () => {
    const j = await jsonOf(it);
    ed.addToLibrary(j);
    ed.log(`added ${j.name} (${j.engine}) to your presets`);
  });
  const exportSound = (it: Item) => busy("exporting the sound", async () => {
    const j = await jsonOf(it);
    const name = soundFileName(titleOf(j.name) || "untitled");
    download(name, soundText(presetToSound(j)), "application/json");
    ed.log(`exported ${name}`);
  });
  const exportJson = (j: PresetJson) => {
    download(presetPath(j).split("/").pop()!, JSON.stringify(j, null, 2) + "\n", "application/json");
    ed.log(`exported ${presetPath(j)}`);
  };
  const exportChannel = () => busy("reading the sound", async () => {
    const j = await ed.fm1!.readPresetJson();
    const name = soundFileName(titleOf(j.name) || "untitled");
    download(name, soundText(presetToSound(j)), "application/json");
    ed.log(`exported ${name}`);
  });

  // ------------------------------------------------------------ the factory: ticked onto channels, defaults back
  const loadFactory = async (pairs: Array<[number, { engine: number; index: number }]>) => {
    if (!canLoad() || !ed.views) return;
    busy("loading the presets", async () => { for (const [ch, s] of pairs) await ed.loadPreset(ch, KIND.FACTORY, s.engine, s.index); });
  };

  // ------------------------------------------------------------ a file opened (Open file): sounds into my presets, packs into the packs
  openers.sound = async (f: File) => {
    const data = new Uint8Array(await f.arrayBuffer());
    if (data[0] === 0xf0) {
      const voices = parseSyx(data).flatMap((m) => m.patches);
      for (const p of voices) ed.addToLibrary(presetFromPatch(p));
      ed.log(`imported ${voices.length} DX7 voice${voices.length > 1 ? "s" : ""} from ${f.name} (FM6)`);
    } else {
      const text = new TextDecoder().decode(data);
      const o = JSON.parse(text) as Record<string, unknown>;
      if (typeof o.fm1sound === "number") {
        const { json, layer } = soundToPreset(parseSound(text));
        ed.addToLibrary(json);
        ed.log(`imported ${json.name || f.name} (${json.engine}, from its ${layer === "native" ? "nullwave" : layer} layer)`);
      } else { const j = parsePresetJson(text); ed.addToLibrary(j); ed.log(`imported ${j.name || f.name} (${j.engine})`); }
    }
    src = "mine"; type = ""; query = ""; page = 0;
    const last = ed.library[ed.library.length - 1];
    if (last) selKey = `m:${last.id}`;
    render();
  };
  openers.pack = async (f: File) => {
    const got = await store.open(f);
    src = "packs"; type = ""; query = ""; page = 0;
    if (got.length === 1) packSel = packKey(got[0]);
    render();
  };

  // ------------------------------------------------------------ drawing
  const side = () => {
    const counts: Record<Src, number> = { all: 0, factory: factoryItems().length, packs: store.total(), mine: ed.library.length, user: userItems().length };
    counts.all = counts.factory + counts.packs + counts.mine + counts.user;
    const here = itemsOf(src);
    const btn = (on: boolean, attrs: Record<string, string>, label: string, n?: number) =>
      h("button", { type: "button", class: "sideb", "aria-pressed": String(on), ...attrs, onclick: attrs.onclick as unknown as EventListener }, h("span", {}, label), n !== undefined ? h("span", { class: "c" }, String(n)) : "");
    return h("nav", { class: "side", "aria-label": "Where sounds come from" },
      h("div", { class: "sh" }, "Source"),
      ...SOURCES.map(([k, label]) => {
        const b = btn(k === src, { "data-source": k }, label, k === "user" && !slots ? undefined : counts[k]);
        b.addEventListener("click", () => { src = k; page = 0; selKey = ""; query = ""; search.value = ""; type = ""; try { localStorage.setItem(SRC_KEY, k); } catch { /* private window */ } render(); });
        return b;
      }),
      h("div", { class: "sh" }, "Type"),
      (() => { const b = btn(type === "", { "data-type": "" }, "Every type"); b.addEventListener("click", () => { type = ""; page = 0; render(); }); return b; })(),
      ...TYPES.map((c) => {
        const n = here.filter((it) => it.cat === c).length;
        if (!n) return "";
        const b = btn(type === c, { "data-type": c }, catTitle(c), n);
        b.addEventListener("click", () => { type = type === c ? "" : c; page = 0; render(); });
        return b;
      }));
  };

  const packCards = () => {
    const card = (s: Shown) => {
      const id = packKey(s);
      const own = ownSlots(s.pack, ed.userSlots);
      const where = !s.pack.sounds.length ? "no sounds yet" : own ? `USER ${Math.min(...own) + 1}–${Math.max(...own) + 1}` : `from USER ${s.start}`;
      const b = h("button", { type: "button", class: "packcard", "data-pack": s.pack.name, "data-from": s.from, "aria-pressed": String(packSel === id) },
        h("span", { class: "t" }, s.pack.title, s.from === "file" ? h("span", { class: "pill" }, "file") : s.from === "mine" ? h("span", { class: "pill" }, "mine") : ""),
        h("span", { class: "d" }, `${s.pack.sounds.length} sound${s.pack.sounds.length === 1 ? "" : "s"} · ${where}`));
      b.addEventListener("click", () => { packSel = packSel === id ? "" : id; page = 0; render(); });
      return b;
    };
    const add = h("button", { type: "button", class: "packcard new", "data-act": "new-pack" }, h("span", { class: "t" }, "+ New pack"), h("span", { class: "d" }, "name it, add sounds, pick slots"));
    add.addEventListener("click", () => editPackDialog(null));
    return h("div", { class: "packcards" }, ...store.shown.map(card), add);
  };

  const editPackDialog = async (s: Shown | null) => {
    const m = s?.mine ? store.mine.find((x) => x.id === s.mine) : null;
    const title = h("input", { type: "text", class: "text", "aria-label": "Name", value: m?.title ?? "" , placeholder: "Name" });
    const desc = h("input", { type: "text", class: "text", "aria-label": "Description", value: m?.description ?? "", placeholder: "What it is for (optional)" });
    const start = h("select", { "aria-label": "Start slot" }, ...Array.from({ length: ed.userSlots }, (_, k) => h("option", { value: k + 1 }, `USER ${k + 1}`)));
    start.value = String(m?.firstSlot ?? (ed.userSlots >= 64 ? 41 : 1));
    const box = h("div", { class: "chplan" }, title, desc, h("label", { class: "opt" }, h("span", { class: "chn" }, "From"), start));
    const ok = await confirmWrite(m ? `Edit ${m.title}` : "A new pack", "Kept in this browser. Add sounds from any source with Add to a pack… on a sound; send it or export it as .fm1pack like the others.", m ? "Save" : "Make the pack", box);
    if (!ok) return;
    if (m) store.editPack(m.id, { title: title.value.trim() || m.title, description: desc.value.trim(), firstSlot: Number(start.value) });
    else { const n = store.newPack(title.value, desc.value, Number(start.value)); packSel = packKey(n); src = "packs"; render(); }
  };

  const packBar = () => {
    const s = store.shown.find((x) => packKey(x) === packSel);
    const can = !!ed.fm1 && ed.canSound && !store.working;
    if (!s) {
      const { left } = store.fitting();
      const chBox = h("input", { type: "checkbox", checked: store.allChannels, "data-testid": "types-channels" });
      chBox.addEventListener("change", () => { store.allChannels = chBox.checked; });
      return h("div", { class: "packbar", "data-testid": "all-packs" },
        h("span", { class: "hint" }, "Every pack, by type. Pick a card for one pack."),
        h("span", { class: "grow" }),
        h("label", { class: "opt" }, chBox, `Several packs: each channel 1–${CHANNELS} gets a sound made for it`),
        left.length ? h("div", { class: "hint over", "data-testid": "too-many", role: "status" },
          update(), ` Send all leaves out ${left.map((x) => x.pack.title).join(", ")}.`) : "");
    }
    const p = s.pack, n = p.sounds.length;
    const own = ownSlots(p, ed.userSlots);
    const start = h("select", { "aria-label": "Start slot", "data-testid": "pack-start" },
      ...Array.from({ length: Math.max(1, ed.userSlots - n + 1) }, (_, k) => h("option", { value: k + 1 }, `USER ${k + 1}`)));
    start.value = String(s.start);
    start.addEventListener("change", () => { s.start = Number(start.value); s.startSet = true; if (s.mine) store.editPack(s.mine, { firstSlot: s.start }); else render(); });
    const chBox = h("input", { type: "checkbox", checked: s.channels, "data-testid": "pack-channels" });
    chBox.addEventListener("change", () => { s.channels = chBox.checked; });
    return h("div", { class: "packbar", "data-pack": p.name },
      own || !n ? "" : h("label", { class: "opt" }, "Start at", start),
      p.channels.length ? h("label", { class: "opt" }, chBox, `First six on channels 1–${CHANNELS}`) : "",
      h("span", { class: "grow" }),
      s.mine ? h("button", { class: "btn small", type: "button", "data-act": "edit-pack", onclick: () => editPackDialog(s) }, "Edit") : "",
      s.mine ? h("button", { class: "btn small warn", type: "button", "data-act": "delete-pack", onclick: async () => {
        if (await confirmWrite(`Delete ${p.title}?`, "The pack is removed from this browser. Its sounds stay wherever else you kept them; the FM-1 is not touched.", "Delete it")) { store.deletePack(s.mine!); packSel = ""; }
      } }, "Delete") : "",
      h("button", { class: "btn small", type: "button", "data-act": "export-pack", disabled: !n, onclick: () => store.exportPack(s) }, "Export .fm1pack"),
      h("button", { class: "btn small solid", type: "button", "data-act": "send-pack", disabled: !can || !ed.views || !n, onclick: () => { s.picked = new Set(p.sounds.map((_, i) => i)); void store.send(s); } },
        `Send ${p.title} to the FM-1`));
  };

  const head = () => {
    const n = itemsOf(src).length;
    const parts: Array<HTMLElement | string> = [h("h2", {}, SOURCES.find(([k]) => k === src)![1])];
    if (src === "factory") {
      parts.push(h("span", { class: "sum" }, `${n} sounds from ${from}`), h("span", { class: "grow" }),
        h("button", { class: "btn small", type: "button", disabled: !ticked.length, onclick: () => { ticked.length = 0; render(); } }, "None"),
        h("button", { class: "btn small", type: "button", "data-act": "factory-ticked", disabled: !canLoad() || !ed.views || !ticked.length,
          onclick: () => loadFactory(ticked.map((k, ch) => { const [e, i] = k.split(":").map(Number); return [ch, { engine: e, index: i }]; })) },
          ticked.length ? `Load the ticked on CH 1–${ticked.length}` : "Tick up to six for CH 1–6"),
        h("button", { class: "btn small", type: "button", "data-act": "factory-defaults", disabled: !canLoad() || !ed.views,
          title: "What a new song has: ANALOG, FM6, SAMPLE, WHEEL, PHASE and DRUM's first sounds on channels 1-6", onclick: () => loadFactory(DEFAULT_CHANNELS.map((d, ch) => [ch, d])) }, "Default channels"));
    } else if (src === "packs") {
      const total = store.total();
      parts.push(h("span", { class: "sum" }, `${store.shown.length} pack${store.shown.length === 1 ? "" : "s"} · ${total} sounds${store.state === "loading" ? " · reading the soundbank…" : ""}`),
        h("span", { class: "grow" }),
        h("button", { class: "btn small solid", type: "button", "data-act": "send-all", disabled: !ed.fm1 || !ed.views || store.working || !total,
          title: "Every pack, whole, each to its own block of user slots", onclick: () => { void store.send(null, "all"); } }, "Send all packs to the FM-1"));
    } else if (src === "mine") {
      parts.push(h("span", { class: "sum" }, `${n} kept in this browser`), h("span", { class: "grow" }),
        h("button", { class: "btn small", type: "button", "data-act": "keep", disabled: !ed.fm1 || !ed.canSound || working, onclick: () => busy("reading the sound", async () => { await ed.keepSound(); }) }, `Keep CH ${ed.channel + 1}'s sound`),
        h("button", { class: "btn small", type: "button", "data-act": "export-channel", disabled: !ed.fm1 || !ed.canSound || working, onclick: exportChannel }, `Export CH ${ed.channel + 1} (.fm1sound)`));
    } else if (src === "user") {
      const titles = slots ? [...new Map([...slots.packs.values()].map((p) => [p.pack, p.title])).entries()] : [];
      const ofSel = h("select", { "aria-label": "Pack", "data-testid": "user-filter" }, h("option", { value: "" }, "Every slot"),
        ...titles.map(([k, t]) => h("option", { value: k }, t)), h("option", { value: "none" }, "Not from a pack"));
      ofSel.value = userOf;
      ofSel.addEventListener("change", () => { userOf = ofSel.value; page = 0; render(); });
      parts.push(h("span", { class: "sum" }, slots ? `${slots.user.filter((u) => u.used).length} of ${ed.userSlots} in use` : ed.fm1 ? "reading…" : "connect an FM-1"),
        h("span", { class: "grow" }), slots ? h("label", { class: "opt" }, "Pack", ofSel) : "");
    } else parts.push(h("span", { class: "sum" }, `${n} sounds`));
    return h("div", { class: "bhead" }, ...parts);
  };

  /** an FM-1 with fewer user slots than fm1 1.0's 64: said, with the installer a click away */
  const update = () => h("span", { class: "upd" }, `This FM-1 has ${ed.userSlots} slots. `,
    h("a", { href: INSTALLER_URL, target: "_blank", rel: "noopener" }, "Update to nullwave 1.0 for 64"), ".");
  /** every sound the table shows now (all its pages, as filtered), ticked or not in one go */
  const tickAll = () => {
    const rows = rowsShown.filter((it) => it.pack && it.i !== undefined);
    const all = rows.length > 0 && rows.every((it) => it.pack!.picked.has(it.i!));
    const box = h("input", { type: "checkbox", checked: all, "aria-label": "Pick every sound shown", "data-act": "pick-shown" });
    box.addEventListener("change", () => { for (const it of rows) { if (box.checked) it.pack!.picked.add(it.i!); else it.pack!.picked.delete(it.i!); } render(); });
    return box;
  };
  /** the sounds ticked across the packs: sent together, each to its pack's own slot */
  const selBar = () => {
    const n = store.picked();
    if (!n) return "";
    const over = store.over(), can = !!ed.fm1 && ed.canSound && !store.working;
    return h("div", { class: "selbar", "data-testid": "selection", role: "region", "aria-label": "Sounds ticked" },
      h("span", { class: "n" }, `${n} selected`),
      over.length ? h("span", { class: "hint over", "data-testid": "too-many", role: "status" },
        `${n} picked, ${n - over.length} fit. `, update(),
        h("button", { class: "linkb", type: "button", "data-act": "untick-over", title: `Left out: ${over.map((x) => `${x.pack.sounds[x.sound].name} (${x.pack.title})`).join(", ")}`, onclick: () => store.untickOver() },
          `or untick the ${over.length} that don't fit`)) : h("span", { class: "grow" }),
      h("button", { class: "btn small", type: "button", "data-act": "clear-picked", onclick: () => store.clearPicked() }, "Clear"),
      h("button", { class: "btn small solid", type: "button", "data-act": "send-types", disabled: !can || !ed.views || over.length > 0, onclick: () => store.send(null, "selected") },
        "Send selected to the FM-1"));
  };
  const ticks = () => src === "factory" || src === "packs";
  const row = (it: Item) => {
    const sel = it.key === selKey;
    const playB = h("button", { type: "button", class: "playb", "data-act": "play", "aria-label": `Play ${it.name} on CH ${ed.channel + 1}`, title: `Play on CH ${ed.channel + 1}`,
      disabled: !canLoad() || (it.user && !it.user.used) }, "▶");
    playB.addEventListener("click", (e) => { e.stopPropagation(); selKey = it.key; play(it); });
    let tick: HTMLElement | string = "";
    if (it.fac) {
      const k = `${it.fac.engine}:${it.fac.index}`;
      const box = h("input", { type: "checkbox", checked: ticked.includes(k), "aria-label": `Pick ${it.name}`, "data-pick": k });
      box.addEventListener("click", (e) => e.stopPropagation());
      box.addEventListener("change", () => {
        const at = ticked.indexOf(k);
        if (box.checked && at < 0) { if (ticked.length >= CHANNELS) { box.checked = false; return; } ticked.push(k); }
        if (!box.checked && at >= 0) ticked.splice(at, 1);
        render();
      });
      tick = box;
    } else if (it.pack && it.i !== undefined) {
      // (ticked across the packs: Send selected, each sound to its pack's own slot)
      const s = it.pack, i = it.i;
      const box = h("input", { type: "checkbox", checked: s.picked.has(i), "aria-label": `Pick ${it.name}`, "data-pick": i });
      box.addEventListener("click", (e) => e.stopPropagation());
      box.addEventListener("change", () => { if (box.checked) s.picked.add(i); else s.picked.delete(i); render(); });
      tick = box;
    }
    const order = it.fac ? ticked.indexOf(`${it.fac.engine}:${it.fac.index}`) : -1;
    const where = it.pack && !packSel ? `${it.pack.pack.title} · ${it.slot}` : it.user ? `USER ${it.user.slot + 1}${it.slot ? ` · ${it.slot}` : ""}` : it.slot;
    const tr = h("tr", { class: sel ? "sel" : "", "aria-selected": String(sel), "data-sound": it.name, "data-src": it.src, "data-engine": it.engine,
      "data-of": it.pack?.pack.name ?? null, "data-user": it.user ? it.user.slot : null, "data-preset": it.lib ? it.lib.json.name : null, "data-key": it.key },
      ticks() ? h("td", { class: "tk" }, tick) : null,
      h("td", { class: "pl" }, playB),
      h("td", { class: "name" }, it.name, order >= 0 ? h("span", { class: "to" }, ` → CH ${order + 1}`) : ""),
      h("td", { class: "m cat" }, it.user && !it.user.used ? "" : catTitle(it.cat)),
      h("td", { class: "m kindcol" }, it.engine),
      h("td", { class: "m size" }, where));
    tr.addEventListener("click", () => { selKey = selKey === it.key ? "" : it.key; render(); });
    return tr;
  };

  const detail = (it: Item | undefined) => {
    if (!it) return h("aside", { class: "detail", "data-testid": "detail" },
      h("div", { class: "sh" }, "Selected"), h("p", { class: "hint" }, `Pick a sound to see what you can do with it. ▶ plays it on the selected channel (CH ${ed.channel + 1}); nothing is kept on the FM-1 until you ask.`));
    const offline = !ed.fm1;
    const needsFm1 = !it.json;                                   // (factory, user slot: read from the FM-1)
    const empty = !!it.user && !it.user.used;
    const what = [it.pack ? it.pack.pack.title : it.src === "factory" ? "Factory" : it.src === "mine" ? "My presets" : "On the FM-1", it.user && !empty ? `USER ${it.user.slot + 1}` : "",
      empty ? "" : catTitle(it.cat), it.engine].filter(Boolean).join(" · ");
    const b = (act: string, label: string, fn: () => void, opts: { solid?: boolean; off?: boolean; warn?: boolean } = {}) =>
      h("button", { class: `btn small${opts.solid ? " solid" : ""}${opts.warn ? " warn" : ""}`, type: "button", "data-act": act, disabled: !!opts.off || working, onclick: fn }, label);
    return h("aside", { class: "detail", "data-testid": "detail", "data-sound": it.name },
      h("div", { class: "sh" }, "Selected"),
      h("h3", {}, empty ? `USER ${it.user!.slot + 1}` : it.name),
      h("p", { class: "what" }, empty ? "An empty user slot" : what),
      it.json?.tags?.length ? h("p", { class: "tags" }, it.json.tags.join(" ")) : "",
      it.pack?.pack.description && packSel ? h("p", { class: "desc" }, it.pack.pack.description) : "",
      empty ? "" : h("div", { class: "acts" },
        b("load", `Load on CH ${ed.channel + 1}`, () => play(it), { solid: true, off: !canLoad() }),
        b("keep-slot", "Keep in a user slot…", () => keepInSlot(it), { off: offline || !ed.canSound }),
        b("add-to-pack", "Add to a pack…", () => addToPack(it), { off: needsFm1 && offline }),
        it.src !== "mine" ? b("add-mine", "Add to my presets", () => addMine(it), { off: needsFm1 && offline }) : "",
        b("export-sound", "Export .fm1sound", () => exportSound(it), { off: needsFm1 && offline }),
        it.lib ? b("export-json", "Export JSON", () => exportJson(it.lib!.json)) : "",
        it.lib ? b("remove", "Remove from my presets", () => { ed.removeFromLibrary(it.lib!.id); selKey = ""; }, { warn: true }) : "",
        it.pack?.mine && it.i !== undefined ? b("remove-from-pack", `Remove from ${it.pack.pack.title}`, () => { store.removeFromPack(it.pack!.mine!, it.i!); selKey = ""; }, { warn: true }) : ""),
      needsFm1 && offline && !empty ? h("p", { class: "hint" }, "Connect an FM-1 to load it, keep it, or put it in a pack: a factory sound or a user slot is read from the FM-1.") : "");
  };

  const search = h("input", { type: "search", class: "search", placeholder: "Search: name, type, engine, pack, tag", "aria-label": "Search the sounds", "data-testid": "library-search" });
  search.addEventListener("input", () => { query = search.value; page = 0; drawTable(); });
  const tableBox = h("div", { class: "tblbox" });
  const pager = h("div", { class: "pager", "data-testid": "pager" });
  let rowsShown: Item[] = [];
  const drawTable = () => {
    rowsShown = shownItems();
    const pages = Math.max(1, Math.ceil(rowsShown.length / perPage));
    if (page >= pages) page = pages - 1;
    const slice = rowsShown.slice(page * perPage, page * perPage + perPage);
    tableBox.replaceChildren(rowsShown.length ? h("table", { class: "tbl btable", "data-total": rowsShown.length },
      h("thead", {}, h("tr", {}, ticks() ? h("th", { class: "tk" }, src === "packs" ? tickAll() : "") : null, h("th", { class: "pl" }, ""), h("th", {}, "Name"), h("th", { class: "cat" }, "Type"), h("th", { class: "kindcol" }, "Engine"),
        h("th", { class: "size" }, src === "factory" ? "Preset" : "Slot"))),
      h("tbody", {}, ...slice.map(row)))
      : h("p", { class: "hint" }, src === "user" && !ed.fm1 ? "Connect an FM-1 to see its user slots." : src === "mine" ? "None yet: open a sound file (Open file, top right), or keep a channel's sound." : "No sound matches."));
    const prev = h("button", { class: "btn small", type: "button", "aria-label": "Previous page", disabled: page === 0, onclick: () => { page--; drawTable(); } }, "‹");
    const next = h("button", { class: "btn small", type: "button", "aria-label": "Next page", disabled: page >= pages - 1, onclick: () => { page++; drawTable(); } }, "›");
    const a = rowsShown.length ? page * perPage + 1 : 0, z = Math.min(rowsShown.length, (page + 1) * perPage);
    pager.replaceChildren(prev, h("span", { class: "n" }, `${a}–${z} of ${rowsShown.length}`), next);
    detailBox.replaceChildren(detail(itemsOf(src).find((x) => x.key === selKey)));
  };
  const detailBox = h("div", { class: "detailbox" });

  // the rows a page holds: as many as the table's room has (a phone: a fixed page, the panel scrolls)
  const fit = () => {
    const narrow = matchMedia("(max-width: 860px)").matches;
    const room = tableBox.clientHeight;
    const n = narrow || room < 120 ? 12 : Math.max(6, Math.floor((room - 34) / 37));
    if (n !== perPage) { perPage = n; drawTable(); }
  };
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => fit()) : null;
  ro?.observe(tableBox);

  const render = () => {
    if (store.working) { prog.hidden = false; }
    const main = h("div", { class: "bmain" }, head(),
      src === "packs" ? packCards() : "",
      src === "packs" ? packBar() : "",
      src === "packs" && store.note ? h("p", { class: "hint", "data-testid": "packs-note" }, store.note) : "",
      prog,
      h("div", { class: "brow" }, search, pager),
      tableBox,
      src === "packs" ? selBar() : "");
    root.replaceChildren(side(), main, detailBox);
    drawTable();
    requestAnimationFrame(fit);
  };

  // the soundbank, the FM-1's lists and slots: read when the Library is opened
  const visit = () => {
    if (ed.tab !== "library") return;
    if (store.state === "idle") void store.load().then(() => store.findRoom());
    else void store.findRoom();
    void readLists();
    void readSlots();
  };
  ed.on((t) => {
    if (t === "tab") visit();
    if (t === "presets") { store.resetRoom(); void store.findRoom(); void readSlots(true); }
    if (t === "conn") {
      if (!ed.fm1) { lists = FACTORY; from = `firmware ${FACTORY_FIRMWARE}`; readFor = ""; slots = null; slotsFor = ""; }
      visit();
      render();
    }
    if (t === "library" || t === "channel") render();
  });
  render();
  visit();
  return root;
}
