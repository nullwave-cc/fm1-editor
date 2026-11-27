// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Sound tab, built entirely from the FM-1's own descriptions (0x62): one group open at a time (osc, filter, env,
// lfo, fx, mod), its parameters as knobs and lists, the oscillator's live drawing (WAVEFORM, SHAPE NOW), the
// envelopes' shapes, and the four mod slots as a small matrix. The open group's page of knobs is the FM-1's focus.
import { ID_ENGINE, ID_SHAPE_NOW, ID_WAVEFORM, MOD_SLOTS, modIds, SP, wave, type Param } from "../protocol";
import { h, s } from "./dom";
import { GROUP_TITLE, type Editor } from "./editor";
import { knob } from "./knob";
import { EMULATOR_URL } from "./needs";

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
    const box = h("div", { class: `ctl${p.readonly ? " ro" : ""}`, "data-id": p.id, "data-name": p.name });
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
      const wv = wave(w, sh, 200);
      svg.replaceChildren(s("line", { class: "axis", x1: 0, y1: 50, x2: 400, y2: 50 }));
      if (!wv.points) {
        svg.append(s("text", { class: "none", x: 200, y: 56, "text-anchor": "middle" }, `${wv.name}: no fixed cycle`));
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
      cap.replaceChildren(h("b", { "data-testid": "waveform" }, wv.name), `SHAPE ${sh}`);
    };
    drawings.push({ ids: [ID_WAVEFORM, ID_SHAPE_NOW, SP.E1], draw });
    draw();
    return h("div", { class: "drawing" }, svg, cap);
  };

  const envDrawing = (ids: number[], name: string): HTMLElement => {
    const svg = s("svg", { viewBox: "0 0 400 100", preserveAspectRatio: "none", role: "img", "aria-label": name });
    const cap = h("div", { class: "cap" }, h("b", {}, name), "A D S R");
    const draw = () => {
      const g = (id: number) => { const p = ed.byId.get(id); const v = ed.values.get(id) ?? 0; return p ? (v - p.min) / Math.max(1, p.max - p.min) : 0; };
      const [a, d, su, r] = ids.map(g);
      const total = a + d + 0.35 + r || 1, k = 400 / total;
      const x1 = a * k, x2 = x1 + d * k, x3 = x2 + 0.35 * k, x4 = x3 + r * k, top = 8, bot = 92, sy = bot - su * (bot - top);
      svg.replaceChildren(s("line", { class: "axis", x1: 0, y1: bot, x2: 400, y2: bot }),
        s("polyline", { class: "wv", points: `0,${bot} ${x1},${top} ${x2},${sy} ${x3},${sy} ${x4},${bot}` }));
    };
    drawings.push({ ids, draw });
    draw();
    return h("div", { class: "drawing" }, svg, cap);
  };

  const modMatrix = (focus: number[]): HTMLElement => {
    const rows: HTMLElement[] = [];
    for (let n = 0; n < MOD_SLOTS; n++) {
      const [si, di, ai] = modIds(n);
      const sp = ed.byId.get(si), dp = ed.byId.get(di), ap = ed.byId.get(ai);
      if (!sp || !dp || !ap) continue;
      const sel = (p: Param) => {
        const e = h("select", { "aria-label": `mod ${n + 1} ${p.name}`, "data-id": p.id }, ...p.labels.map((l, i) => h("option", { value: p.min + i }, l)));
        e.value = String(ed.values.get(p.id) ?? p.def);
        e.addEventListener("change", () => ed.set(p.id, Number(e.value)));
        updaters.set(p.id, (v) => { e.value = String(v); });
        return e;
      };
      const amt = h("input", { type: "range", min: ap.min, max: ap.max, step: 1, value: ed.values.get(ai) ?? 0, "aria-label": `mod ${n + 1} amount`, "data-id": ai });
      const amtOut = h("span", { class: "amt" }, String(ed.values.get(ai) ?? 0));
      amt.addEventListener("input", () => { amtOut.textContent = amt.value; ed.set(ai, Number(amt.value)); });
      updaters.set(ai, (v) => { amt.value = String(v); amtOut.textContent = String(v); });
      const k = [si, di, ai].map((id) => focus.indexOf(id)).filter((i) => i >= 0);
      rows.push(h("tr", { class: k.length ? "k" : "" }, h("td", { class: "n", title: k.length ? `KNOB ${k.map((i) => (i % 4) + 1).join(", ")}` : "" }, `MOD ${n + 1}`),
        h("td", {}, sel(sp)), h("td", {}, sel(dp)), h("td", {}, amt), h("td", { class: "amt" }, amtOut)));
    }
    return h("table", { class: "matrix" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "SOURCE"), h("th", {}, "TARGET"), h("th", { colspan: 2 }, "AMOUNT"))),
      h("tbody", {}, ...rows));
  };

  const empty = (): HTMLElement => h("div", { class: "hello" },
    h("div", { class: "kicker" }, "nullwave fm1 · ", h("b", {}, "editor")),
    h("h2", {}, "Shape the FM-1's sounds from here."),
    h("p", { class: "lead" }, "Connect an FM-1 running nullwave over USB, or the firmware's emulator in another tab of this browser. Every knob of the selected channel shows here, live both ways, and the FM-1's own knobs follow the panel you open."),
    h("ol", {}, h("li", {}, "Plug the FM-1 in by USB (Chrome, Edge or Opera: Web MIDI)."), h("li", {}, "Or open ", h("a", { href: EMULATOR_URL, target: "_blank", rel: "noopener" }, "the emulator"), ", switch it on, and come back."), h("li", {}, "Press Connect.")),
    h("button", { class: "btn solid", type: "button", onclick: () => ed.connect() }, "Connect"));

  const knobsBar = (): HTMLElement => {
    const pages = ed.pages(ed.group), focus = ed.focusIds();
    const status = !ed.canFollow ? (ed.level === "sound" ? "This firmware (editor=nullwave/1) has no follow: the FM-1's knobs keep their own pages." : "The follow is off (Settings).")
      : ed.following ? "" : "The FM-1 isn't on its EDITOR page.";
    return h("div", { class: "knobsbar", "data-testid": "knobsbar" },
      ed.canFollow ? h("span", {}, "FM-1 knobs: ", h("b", {}, ed.focusTitle()), focus.length > 4 ? " · K1–K4, SELECT for K5–K8" : "") : "",
      pages.length > 1 ? h("span", { class: "pg" },
        h("button", { class: "btn small", type: "button", "aria-label": "Previous page of knobs", disabled: ed.page === 0, onclick: () => ed.setPage(ed.page - 1) }, "‹"),
        h("button", { class: "btn small", type: "button", "aria-label": "Next page of knobs", disabled: ed.page >= pages.length - 1, onclick: () => ed.setPage(ed.page + 1) }, "›")) : "",
      status ? h("span", {}, status) : "",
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
        h("p", {}, ed.fm1.support?.why || "This firmware has no nullwave editor."), h("p", {}, "The Library tab still keeps its files.")));
      return;
    }
    if (!ed.params.length) { root.replaceChildren(h("p", { class: "lead" }, ed.busy ? `${ed.busy}…` : "Reading the channel…")); return; }
    const groups = ed.groupNames();
    const gbar = h("div", { class: "groups", role: "tablist", "aria-label": "Groups" }, ...groups.map((g) =>
      h("button", { type: "button", role: "tab", "aria-selected": String(g === ed.group), "data-group": g, onclick: () => ed.openGroup(g) }, GROUP_TITLE[g] ?? g)));
    const focus = ed.focusIds();
    const kbar = knobsBar();
    const parts: HTMLElement[] = [gbar, kbar];
    const ps = ed.inGroup(ed.group);
    if (ed.group === "osc") parts.push(oscDrawing());
    if (ed.group === "env") {
      if (ENV1.every((id) => ed.byId.has(id))) parts.push(envDrawing(ENV1, "ENV"));
      if (ENV2.every((id) => ed.byId.has(id))) parts.push(envDrawing(ENV2, "ENV 2"));
    }
    if (ed.group === "mod") parts.push(modMatrix(focus));
    else {
      const order = [...ps.filter((p) => p.id === ID_ENGINE), ...ps.filter((p) => p.id !== ID_ENGINE)];
      parts.push(h("div", { class: "ctls" }, ...order.map((p) => control(p, focus.indexOf(p.id)))));
    }
    root.replaceChildren(...parts);
    if (had && root.isConnected) {
      const again = [...root.querySelectorAll<HTMLElement | SVGElement>(`[data-id="${had}"] .knob, select[data-id="${had}"], input[data-id="${had}"], [data-id="${had}"] select`)]
        .find((e) => e.tagName === hadKind) ?? null;
      (again as HTMLElement | null)?.focus();
    }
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
    }
  });
  render();
  return root;
}
