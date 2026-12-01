// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Sound tab, built entirely from the FM-1's own descriptions (0x62): the groups in a list on the left (osc,
// filter, env, lfo, lfo 2, fx, mod), one open at a time; its drawing (the oscillator's live wave, the envelopes, the
// LFOs and the filter as drawings you drag, modviz.ts), then the one page of eight knobs the FM-1's knobs have (K1-K8),
// paged as SELECT pages them on the FM-1. MOD is the routes in use, with the matrix of sources by targets a click
// away (modmatrix.ts). The open group's page of knobs is the FM-1's focus.
import { chipWave, ID_ENGINE, ID_SHAPE_NOW, ID_WAVEFORM, isModId, modIds, SP, wave, WAVEFORMS, type Param } from "../protocol";
import { h, s } from "./dom";
import { GROUP_TITLE, type Editor } from "./editor";
import { knob } from "./knob";
import { modMatrix, route, slotCount, used } from "./modmatrix";
import { envViz, filterViz, lfoViz, type Viz } from "./modviz";
import { onboarding } from "./needs";

/** a group's name as a heading */
const GROUP_NAME: Record<string, string> = { osc: "Oscillator", filter: "Filter", env: "Envelopes", lfo: "LFO", lfo2: "LFO 2", fx: "Effects", mod: "Modulation" };
const ENV1 = [SP.ATK, SP.DEC, SP.SUS, SP.REL], ENV2 = [SP.E2_ATK, SP.E2_DEC, SP.E2_SUS, SP.E2_REL];
const text = (p: Param, v: number) => (p.type === "enum" ? p.labels[v - p.min] ?? String(v) : `${v}${p.unit ? ` ${p.unit}` : ""}`);

export function sound(ed: Editor): HTMLElement {
  const root = h("section", { class: "sound", "aria-label": "Sound" });
  let updaters = new Map<number, (v: number) => void>();
  let drawings: Array<{ ids: number[]; draw: () => void }> = [];

  const control = (p: Param, k: number): HTMLElement => {
    const v = ed.values.get(p.id) ?? p.def;
    const lbl = h("span", { class: "lbl", title: p.name }, p.name);
    const out = h("span", { class: "val", "aria-hidden": "true" }, text(p, v));
    const kn = k >= 0 ? h("span", { class: "k", title: k < 4 ? `KNOB ${k + 1} on the FM-1` : `KNOB ${k - 3} after SELECT` }, `K${k + 1}`) : null;
    // (its tooltip: what it is, where it sits, how to turn it)
    const tip = `${p.name}${p.readonly ? " (read only)" : ""}: ${text(p, v)}, ${p.type === "enum" ? p.labels.join(" / ") : `${p.min} to ${p.max}`}`
      + (p.readonly ? "" : p.type === "enum" ? "." : ". Drag up or down, or the arrow keys (Shift: bigger steps, Home and End: the ends).")
      + (k >= 0 ? ` On the FM-1: ${k < 4 ? `KNOB ${k + 1}` : `KNOB ${k - 3} after SELECT`}.` : "");
    const box = h("div", { class: `ctl${p.readonly ? " ro" : ""}`, "data-id": p.id, "data-name": p.name, title: tip });
    if (p.type === "enum" && !p.readonly) {
      const sel = h("select", { "aria-label": p.name, "data-id": p.id },
        ...p.labels.map((l, i) => h("option", { value: p.min + i }, l)));
      sel.value = String(v);
      sel.addEventListener("change", () => ed.set(p.id, Number(sel.value)));
      box.append(kn ?? "", sel, lbl);
      updaters.set(p.id, (nv) => { sel.value = String(nv); box.dataset.value = String(nv); });
      box.dataset.value = String(v);
    } else {
      const kb = knob({ min: p.min, max: p.max, value: v, label: p.name, readonly: p.readonly, text: (x) => text(p, x),
        onchange: (x) => { out.textContent = text(p, x); ed.set(p.id, x); } });
      box.append(kn ?? "", kb.el, lbl, out);
      updaters.set(p.id, (nv) => { kb.update(nv); out.textContent = text(p, nv); box.dataset.value = String(nv); });
      box.dataset.value = String(v);
    }
    return box;
  };

  const oscDrawing = (): HTMLElement => {
    const svg = s("svg", { viewBox: "0 0 400 100", preserveAspectRatio: "none", role: "img" });
    const cap = h("div", { class: "cap" });
    const draw = () => {
      const w = ed.values.get(ID_WAVEFORM) ?? 0, sh = ed.values.get(ID_SHAPE_NOW) ?? 64;
      // (CHIP, LOFI's: drawn from its own EDIT values, CHIP, WAVE and DUTY)
      const wv = WAVEFORMS[w] === "CHIP" && ed.byId.has(SP.E0) && ed.byId.has(SP.E1)
        ? chipWave(ed.values.get(SP.E1) ?? 0, ed.values.get(SP.E0) ?? 0, (ed.values.get(SP.E2) ?? 64) / 127, 200) : wave(w, sh, 200);
      svg.replaceChildren(s("line", { class: "axis", x1: 0, y1: 50, x2: 400, y2: 50 }));
      if (!wv.points) {
        // (no single cycle: a flat line and a short word, the caption names the type)
        svg.append(s("line", { class: "wv off", x1: 0, y1: 50, x2: 400, y2: 50 }));
        cap.title = `${wv.name}: its wave changes as it plays, so there is no one cycle to draw`;
      } else {
        const line = () => wv.points!.map((y, i) => `${((i / 200) * 400).toFixed(1)},${(50 - y * 42).toFixed(1)}`).join(" ");
        const dtn = ed.values.get(SP.E1) ?? 0;
        for (let k = 1; k <= wv.stack; k++) {
          const off = ((k * (4 + dtn / 16)) % 40) - 20;
          svg.append(s("polyline", { class: "wv ghost", points: line(), transform: `translate(${off.toFixed(1)} 0)` }));
        }
        svg.append(s("polyline", { class: "wv", points: line() }));
      }
      svg.setAttribute("aria-label", `oscillator: ${wv.name}, shape ${sh}`);
      cap.replaceChildren(h("b", { "data-testid": "waveform" }, wv.name), wv.points ? `SHAPE ${sh}` : "changes as it plays");
      if (wv.points) cap.removeAttribute("title");
    };
    drawings.push({ ids: [ID_WAVEFORM, ID_SHAPE_NOW, SP.E0, SP.E1, SP.E2], draw });
    draw();
    return h("div", { class: "drawing" }, svg, cap);
  };

  /** a value the engine does not use: named "–" by the FM-1 */
  const unused = (p: Param) => /^[-\u2013\u2014]+$/.test(p.name.trim());
  /** an empty knob position: the FM-1's knob there does nothing on this page */
  const blank = (k: number, current: boolean, what: string): HTMLElement =>
    h("div", { class: "ctl blank", title: `${what}${current ? ` (K${k + 1})` : ""}` }, current ? h("span", { class: "k" }, `K${k + 1}`) : "",
      h("span", { class: "ring", "aria-hidden": "true" }), h("span", { class: "lbl" }, what === "not used" ? "—" : what));
  /** the group's values as the FM-1's knob pages: a row of eight (K1..K8, four on a phone: K1..K4, then SELECT and
   *  K5..K8) a page, the page on the FM-1's knobs marked; then what no page holds; then the read-only values as text */
  const bank = (ps: Param[]): HTMLElement[] => {
    const pages = ed.pages(ed.group).filter((pg) => pg.length), out: HTMLElement[] = [];
    const pi = Math.min(ed.page, Math.max(0, pages.length - 1)), ids = pages[pi] ?? [];
    const cells = ids.map((id, k) => {
      const p = ed.byId.get(id);
      if (!p) return blank(k, true, "not used");
      if (p.id === ID_ENGINE) return blank(k, true, "ENGINE");
      if (unused(p)) return blank(k, true, "not used");
      return control(p, k);
    });
    out.push(h("div", { class: "bank current", "data-page": pi + 1 }, h("div", { class: "ctls k8" }, ...cells)));
    const onPages = new Set(pages.flat());
    const more = ps.filter((p) => !onPages.has(p.id) && !p.readonly && p.id !== ID_ENGINE && !unused(p));
    if (more.length) out.push(h("div", { class: "bank" }, h("div", { class: "bankhead" }, h("span", { class: "t" }, "MORE")), h("div", { class: "ctls k8" }, ...more.map((p) => control(p, -1)))));
    const ro = ps.filter((p) => p.readonly);
    if (ro.length) out.push(h("dl", { class: "readouts" }, ...ro.flatMap((p) => {
      const v = ed.values.get(p.id) ?? p.def, dd = h("dd", { "data-id": p.id }, text(p, v));
      updaters.set(p.id, (nv) => { dd.textContent = text(p, nv); });
      return [h("dt", {}, p.name), dd];
    })));
    return out;
  };

  const empty = (): HTMLElement => onboarding(ed, "Shape the FM-1's sounds from here.",
    "Every knob of the selected channel shows here, live both ways, with envelopes, the LFO, the filter and the modulation as drawings you drag; the FM-1's own knobs follow the panel you open.");

  const knobsBar = (): HTMLElement => {
    const pages = ed.pages(ed.group).filter((pg) => pg.length), n = Math.max(1, pages.length), focus = ed.focusIds();
    const status = !ed.canFollow ? (ed.level === "sound" ? "This firmware (editor=nullwave/1) has no follow: the FM-1's knobs keep their own pages." : "The follow is off (FM-1 tab, Editor).")
      : ed.following ? `On the FM-1's knobs${focus.length > 4 ? " · K1–K4, SELECT for K5–K8" : ""}` : "The FM-1 isn't on its EDITOR page.";
    return h("div", { class: "knobsbar", "data-testid": "knobsbar" },
      h("span", { class: "pg" },
        h("button", { class: "btn small", type: "button", "aria-label": "Previous page of knobs", disabled: ed.page === 0, onclick: () => ed.setPage(ed.page - 1) }, "‹"),
        h("span", { class: "pn" }, `Page ${Math.min(ed.page, n - 1) + 1} of ${n}`),
        h("button", { class: "btn small", type: "button", "aria-label": "Next page of knobs", disabled: ed.page >= n - 1, onclick: () => ed.setPage(ed.page + 1) }, "›")),
      ed.canFollow ? h("span", { class: "ft" }, "FM-1 knobs: ", h("b", {}, ed.focusTitle())) : "",
      h("span", { class: "grow" }),
      h("span", {}, status),
      ed.canFollow && !ed.following ? h("button", { class: "btn small", type: "button", onclick: () => ed.sendFocus() }, "Follow again") : "");
  };
  // what the panel shows: a focus that changes nothing of it redraws only the knobs' bar (a full redraw would take
  // the keyboard's focus from the knob being turned)
  let shown = "";
  const key = () => `${ed.fm1 ? 1 : 0}|${ed.canSound}|${ed.params.length}|${ed.group}|${ed.page}|${ed.channel}`;

  const render = () => {
    shown = key();
    const had = (document.activeElement as HTMLElement | null)?.closest?.("[data-id]")?.getAttribute("data-id");
    const hadKind = document.activeElement?.tagName;
    updaters = new Map();
    drawings = [];
    if (!ed.fm1) { root.replaceChildren(empty()); return; }
    if (!ed.canSound) {
      root.replaceChildren(h("div", { class: "needs" }, h("div", { class: "kicker" }, "Needs ", h("b", {}, "nullwave firmware")),
        h("p", {}, ed.fm1.support?.why || "This firmware has no nullwave editor."), h("p", {}, "The FM-1 tab still keeps its files.")));
      return;
    }
    if (!ed.params.length) { root.replaceChildren(h("p", { class: "lead" }, ed.busy ? `${ed.busy}…` : "Reading the channel…")); return; }
    const groups = ed.groupNames();
    const routes = slotCount(ed) ? Array.from({ length: slotCount(ed) }, (_, n) => route(ed, n)).filter(used).length : 0;
    const gbar = h("div", { class: "groups gside", role: "tablist", "aria-label": "Groups", "aria-orientation": "vertical" }, ...groups.map((g) =>
      h("button", { type: "button", role: "tab", "aria-selected": String(g === ed.group), "data-group": g, onclick: () => ed.openGroup(g) },
        GROUP_TITLE[g] ?? g, g === "mod" && routes ? h("span", { class: "c", "data-testid": "mod-count" }, ` · ${routes}`) : "")));
    const focus = ed.focusIds();
    const kbar = knobsBar();
    const ch = ed.channel, sname = (ed.names[ch] ?? "").trim(), eng = ed.engineName(ch);
    const ghead = h("div", { class: "ghead" }, h("h2", {}, GROUP_NAME[ed.group] ?? GROUP_TITLE[ed.group] ?? ed.group),
      h("span", { class: "sum" }, [`CH ${ch + 1}`, sname, eng].filter(Boolean).join(" · ")));
    const parts: HTMLElement[] = [ghead];
    const ps = ed.inGroup(ed.group);
    if (ed.group === "osc") {
      const eng = ed.byId.get(ID_ENGINE);
      if (eng) parts.push(h("div", { class: "source" }, h("span", { class: "lbl" }, "ENGINE"), control(eng, -1),
        h("span", { class: "hint" }, "the sound's engine: its values, ranges and names follow it")));
      parts.push(oscDrawing());
    }
    // the drawings you can drag (modviz.ts), beside the knobs
    const viz = (v: Viz) => { drawings.push({ ids: v.ids, draw: v.draw }); parts.push(v.el); };
    if (ed.group === "env") {
      const pair: HTMLElement[] = [];
      if (ENV1.every((id) => ed.byId.has(id))) { const v = envViz(ed, ENV1, "ENV", { curve: SP.ENV_CURVE }); drawings.push({ ids: v.ids, draw: v.draw }); pair.push(v.el); }
      if (ENV2.every((id) => ed.byId.has(id))) { const v = envViz(ed, ENV2, "ENV 2", { curve: SP.E2_CURVE, whole: true, loop: SP.E2_LOOP }); drawings.push({ ids: v.ids, draw: v.draw }); pair.push(v.el); }
      if (pair.length) parts.push(h("div", { class: "vizrow" }, ...pair));
    }
    if (ed.group === "lfo" && ed.byId.has(SP.LFO_RATE) && ed.byId.has(SP.LFO_WAVE)) {
      viz(lfoViz(ed, 1));
      if (!ed.byId.has(SP.L2_RATE)) parts.push(h("p", { class: "needs-mod", "data-testid": "lfo-older" }, "This FM-1 has one LFO. LFO 2, each LFO's VOICE, DELAY and SLEW, and the WIDE range need nullwave 0.1.4 or newer (editor_mod 2)."));
    }
    if (ed.group === "lfo2" && ed.byId.has(SP.L2_RATE) && ed.byId.has(SP.L2_WAVE)) viz(lfoViz(ed, 2));
    if (ed.group === "filter" && ed.byId.has(SP.FLT) && ed.byId.has(SP.CUT)) viz(filterViz(ed));
    if (ed.group !== "mod") parts.push(kbar);
    if (ed.group === "mod") {
      parts.push(kbar);
      if (modIds(0).every((id) => ed.byId.has(id))) viz(modMatrix(ed, focus));
      // (anything else the FM-1 puts in its mod group, as knobs)
      const rest = ps.filter((p) => !isModId(p.id));
      if (rest.length) parts.push(h("div", { class: "ctls" }, ...rest.map((p) => control(p, focus.indexOf(p.id)))));
    } else {
      parts.push(...bank(ps));
    }
    root.replaceChildren(gbar, h("div", { class: "smain", "data-group": ed.group }, ...parts));
    if (had && root.isConnected) {
      const again = [...root.querySelectorAll<HTMLElement | SVGElement>(`[data-id="${had}"] .knob, select[data-id="${had}"], input[data-id="${had}"], [data-id="${had}"] select`)]
        .find((e) => e.tagName === hadKind) ?? null;
      (again as HTMLElement | null)?.focus();
    }
  };

  /** the MOD group's count of routes in use, in the list on the left */
  const modCount = () => {
    const b = root.querySelector<HTMLElement>('.gside [data-group="mod"]');
    if (!b || !slotCount(ed)) return;
    const n = Array.from({ length: slotCount(ed) }, (_, k) => route(ed, k)).filter(used).length;
    b.querySelector(".c")?.remove();
    if (n) b.append(h("span", { class: "c", "data-testid": "mod-count" }, ` · ${n}`));
  };
  const flash = (id: number) => {
    const el = root.querySelector(`.ctl[data-id="${id}"]`);
    if (!el) return;
    el.classList.add("flash");
    setTimeout(() => el.classList.remove("flash"), 400);
  };

  ed.on((t, ids) => {
    if (t === "params") { render(); return; }
    if (t === "conn" || t === "focus") {
      if (key() !== shown) render();
      else root.querySelector(".knobsbar")?.replaceWith(knobsBar());
      return;
    }
    if (t === "values" && ids) {
      for (const id of ids) { const v = ed.values.get(id); if (v !== undefined) updaters.get(id)?.(v); }
      for (const d of drawings) if (ids.some((id) => d.ids.includes(id))) d.draw();
      ids.filter((id) => id !== ID_SHAPE_NOW && id !== ID_WAVEFORM).slice(0, 3).forEach(flash);
      if (ids.some(isModId)) modCount();
    }
  });
  render();
  return root;
}
