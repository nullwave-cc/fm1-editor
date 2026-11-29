// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library's "FM-1 sounds": the firmware's own factory presets, every engine's, by engine or by type, with a
// search. A sound loads on a channel as PRESETS does on the FM-1 (0x73 load: at once, also while playing, nothing
// stored); ticked ones load on channels 1, 2, ... in the order ticked; "Default channels" puts back what a new song
// has on channels 1-6. Shown without an FM-1 from the list the editor carries; a connected FM-1's own lists replace it.
import { CATEGORIES, CHANNELS, ENGINES, KIND } from "../protocol";
import { DEFAULT_CHANNELS, FACTORY, FACTORY_FIRMWARE, factorySounds, type FactorySound } from "../lib/factory";
import { h } from "./dom";
import type { Editor } from "./editor";

type View = "engine" | "type";
const VIEW_KEY = "nullwave-editor-factory-view";
const catTitle = (c: string): string => (c === "fx" ? "FX" : c[0].toUpperCase() + c.slice(1));

export function factory(ed: Editor): HTMLElement {
  const root = h("div", { class: "factory packs", "data-testid": "factory" });
  let view: View = (() => { try { return localStorage.getItem(VIEW_KEY) === "type" ? "type" : "engine"; } catch { return "engine"; } })();
  let lists: string[][] = FACTORY, from = `firmware ${FACTORY_FIRMWARE}`, query = "", target = -1, busy = false, readFor = "";
  const ticked: string[] = [];                     // (engine:index, in the order ticked)
  const key = (s: FactorySound) => `${s.engine}:${s.index}`;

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

  const can = () => !!ed.fm1 && ed.views && !busy;
  const chan = () => (target >= 0 ? target : ed.channel);
  const load = async (pairs: Array<[number, FactorySound]>) => {
    if (!can()) return;
    busy = true; render();
    try { for (const [ch, s] of pairs) await ed.loadPreset(ch, KIND.FACTORY, s.engine, s.index); }
    finally { busy = false; render(); }
  };
  const defaults = () => load(DEFAULT_CHANNELS.map((d, ch) => [ch, { ...d, name: lists[d.engine]?.[d.index] ?? "", category: "" }]));

  const match = (s: FactorySound) => query.toLowerCase().split(/\s+/).filter(Boolean)
    .every((w) => `${s.name} ${ENGINES[s.engine]} ${s.category} factory`.toLowerCase().includes(w));

  const row = (s: FactorySound) => {
    const box = h("input", { type: "checkbox", checked: ticked.includes(key(s)), "aria-label": `Pick ${s.name}`, "data-pick": key(s) });
    box.addEventListener("change", () => {
      const k = key(s), at = ticked.indexOf(k);
      if (box.checked && at < 0) { if (ticked.length >= CHANNELS) { box.checked = false; return; } ticked.push(k); }
      if (!box.checked && at >= 0) ticked.splice(at, 1);
      render();
    });
    const order = ticked.indexOf(key(s));
    return h("tr", { "data-sound": s.name, "data-engine": ENGINES[s.engine] },
      h("td", { class: "name" }, h("label", { class: "pick" }, box, h("span", {}, s.name, h("span", { class: "tags" }, `${s.category}${order >= 0 ? ` · → CH ${order + 1}` : ""}`)))),
      h("td", { class: "m kindcol" }, ENGINES[s.engine]),
      h("td", { class: "m size" }, `#${s.index + 1}`),
      h("td", { class: "acts" }, h("div", { class: "row" },
        h("button", { class: "btn small", type: "button", "data-act": "factory-load", disabled: !can(), onclick: () => load([[chan(), s]]) }, `Play on CH ${chan() + 1}`))));
  };
  const head = (t: string) => h("tr", { class: "cathead" }, h("td", { colspan: 4 }, t));
  const table = (rows: HTMLElement[]) => h("table", { class: "tbl" },
    h("colgroup", {}, ...["34%", "14%", "18%", "34%"].map((w) => h("col", { style: `width:${w}` }))), h("tbody", {}, ...rows));

  const search = h("input", { type: "search", class: "search", placeholder: "Search: name, engine, type", "aria-label": "Search the FM-1's sounds", "data-testid": "factory-search" });
  search.addEventListener("input", () => { query = search.value; drawList(); });
  const list = h("div", { class: "packlist pack" });      // (styled as a pack's list)
  const drawList = () => {
    const all = factorySounds(lists).filter(match), rows: HTMLElement[] = [];
    if (view === "engine")
      ENGINES.forEach((e, k) => { const hits = all.filter((s) => s.engine === k); if (hits.length) rows.push(head(e), ...hits.map(row)); });
    else
      for (const c of [...CATEGORIES, "other"]) { const hits = all.filter((s) => s.category === c); if (hits.length) rows.push(head(catTitle(c)), ...hits.map(row)); }
    list.replaceChildren(rows.length ? table(rows) : h("p", { class: "hint" }, "No sound matches."));
  };

  const render = () => {
    const tab = (v: View, label: string) => h("button", { type: "button", "aria-selected": String(view === v), "data-fview": v,
      onclick: () => { view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window */ } render(); } }, label);
    const tgt = h("select", { "aria-label": "Play on channel", "data-testid": "factory-channel" },
      h("option", { value: -1 }, `the selected (CH ${ed.channel + 1})`), ...Array.from({ length: CHANNELS }, (_, c) => h("option", { value: c }, `CH ${c + 1}`)));
    tgt.value = String(target);
    tgt.addEventListener("change", () => { target = Number(tgt.value); render(); });
    const picked = ticked.map((k) => { const [e, i] = k.split(":").map(Number); return { engine: e, index: i, name: lists[e]?.[i] ?? "", category: "" }; });
    const why = !ed.fm1 ? "Connect an FM-1 to play them." : !ed.views ? "This firmware has no preset lists (0x73): update it." : "";
    root.replaceChildren(
      h("h3", {}, "FM-1 sounds"),
      h("p", {}, `The FM-1's own sounds, built into its firmware: ${factorySounds(lists).length} of them across its ${ENGINES.length} engines (from ${from}). `
        + "Each plays on a channel at once, as the PRESETS knob does, also while the FM-1 plays; nothing goes into the user slots."),
      h("div", { class: "row packbar" },
        h("div", { class: "groups", role: "tablist", "aria-label": "Show the FM-1's sounds" }, tab("engine", "By engine"), tab("type", "By type")), search),
      h("div", { class: "row packctl" },
        h("label", { class: "opt" }, "Play on", tgt),
        h("button", { class: "btn small solid", type: "button", "data-act": "factory-ticked", disabled: !can() || !picked.length,
          onclick: () => load(picked.map((s, ch) => [ch, s])) }, picked.length ? `Load the ticked on CH 1–${picked.length}` : "Tick up to six for channels 1–6"),
        h("button", { class: "btn small", type: "button", disabled: !ticked.length, onclick: () => { ticked.length = 0; render(); } }, "None"),
        h("button", { class: "btn small", type: "button", "data-act": "factory-defaults", disabled: !can(),
          title: "What a new song has: ANALOG, FM6, SAMPLE, WHEEL, PHASE and DRUM's first sounds on channels 1-6", onclick: defaults }, "Default channels"),
        why ? h("span", { class: "hint" }, why) : ""),
      list);
    drawList();
  };

  ed.on((t) => {
    if (t === "conn") {
      if (!ed.fm1) { lists = FACTORY; from = `firmware ${FACTORY_FIRMWARE}`; readFor = ""; }
      else if (ed.tab === "library") void readLists();
      render();
    }
    if (t === "tab" && ed.tab === "library") void readLists();
    if (t === "channel" && !busy) render();
  });
  render();
  return root;
}
