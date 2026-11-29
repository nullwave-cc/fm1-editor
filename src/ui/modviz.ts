// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Sound tab's drawings you can drag: the envelopes (ENV, ENV 2: attack, decay and sustain, release as handles),
// the LFO (its wave at its rate, moving; handles for the rate, the fade, the phase and the filter depth), the
// channel's filter (its curve, a handle for cutoff and resonance) and the modulation as a grid of sources by targets
// (drag a cell up or down for its amount; the FM-1's four slots hold them). Every drag sets the values as a knob does
// (ed.set: the latest value of each, about 30 a second). The knobs stay beside them.
import { MOD_SLOTS, MOD_SOURCES, MOD_TARGETS, modIds, SP, type Param } from "../protocol";
import { h, s } from "./dom";
import type { Editor } from "./editor";

export interface Viz { el: HTMLElement; ids: number[]; draw: () => void; stop?: () => void }

const W = 520, H = 120, TOP = 10, BOT = 110;     // (the drawing's own units: shown at this aspect, handles round)
const norm = (ed: Editor, id: number): number => { const p = ed.byId.get(id); const v = ed.values.get(id) ?? p?.def ?? 0; return p ? (v - p.min) / Math.max(1, p.max - p.min) : 0; };
const setNorm = (ed: Editor, id: number, f: number): void => { const p = ed.byId.get(id); if (p) ed.set(id, Math.round(p.min + Math.max(0, Math.min(1, f)) * (p.max - p.min))); };
const val = (ed: Editor, id: number): number => ed.values.get(id) ?? ed.byId.get(id)?.def ?? 0;

/** a handle the pointer drags in the drawing's own units (0..W, 0..H) */
function dragger(svg: SVGSVGElement, onMove: (x: number, y: number, k: string) => void): void {
  let key: string | null = null;
  const at = (e: PointerEvent) => { const r = svg.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H]; };
  svg.addEventListener("pointerdown", (e) => {
    const t = (e.target as Element).closest("[data-h]");
    if (!t) return;
    key = t.getAttribute("data-h");
    svg.setPointerCapture(e.pointerId);
    svg.classList.add("dragging");
    e.preventDefault();
  });
  svg.addEventListener("pointermove", (e) => { if (key) { const [x, y] = at(e); onMove(x, y, key); } });
  const end = () => { key = null; svg.classList.remove("dragging"); };
  svg.addEventListener("pointerup", end);
  svg.addEventListener("pointercancel", end);
}
const handle = (k: string, x: number, y: number, title: string) =>
  s("g", { "data-h": k, class: "hnd", tabindex: 0, role: "slider", "aria-label": title }, s("circle", { cx: x, cy: y, r: 11, class: "hit" }), s("circle", { cx: x, cy: y, r: 5 }),
    s("title", {}, title));

// ------------------------------------------------------------------ envelopes
/** an envelope in four zones (A, D, S held, R), each stage as long as its value within its zone */
export function envViz(ed: Editor, ids: number[], name: string): Viz {
  const [ia, id, is, ir] = ids;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "group", "aria-label": `${name}: drag the handles`, class: "viz" });
  const cap = h("div", { class: "cap" }, h("b", {}, name), "drag: attack, decay and sustain, release");
  const ZA = 130, ZD = 130, ZS = 100, ZR = 160;
  const geo = () => {
    const a = norm(ed, ia) * ZA, d = norm(ed, id) * ZD, su = norm(ed, is), r = norm(ed, ir) * ZR;
    const x1 = a, x2 = ZA + d, x3 = ZA + ZD + ZS, x4 = x3 + r, sy = BOT - su * (BOT - TOP);
    return { x1, x2, x3, x4, sy };
  };
  const draw = () => {
    const g = geo(), p = (id2: number) => `${ed.byId.get(id2)?.name ?? ""} ${val(ed, id2)}`;
    svg.replaceChildren(
      ...[ZA, ZA + ZD, ZA + ZD + ZS].map((x) => s("line", { class: "zone", x1: x, y1: TOP, x2: x, y2: BOT })),
      s("line", { class: "axis", x1: 0, y1: BOT, x2: W, y2: BOT }),
      s("polygon", { class: "fill", points: `0,${BOT} ${g.x1},${TOP} ${g.x2},${g.sy} ${g.x3},${g.sy} ${g.x4},${BOT}` }),
      s("polyline", { class: "wv", points: `0,${BOT} ${g.x1},${TOP} ${g.x2},${g.sy} ${g.x3},${g.sy} ${g.x4},${BOT}` }),
      handle("a", g.x1, TOP, `attack: ${p(ia)}`), handle("d", g.x2, g.sy, `decay ${val(ed, id)}, sustain ${val(ed, is)}`), handle("r", g.x4, BOT, `release: ${p(ir)}`));
  };
  dragger(svg, (x, y, k) => {
    if (k === "a") setNorm(ed, ia, x / ZA);
    if (k === "d") { setNorm(ed, id, (x - ZA) / ZD); setNorm(ed, is, (BOT - y) / (BOT - TOP)); }
    if (k === "r") setNorm(ed, ir, (x - (ZA + ZD + ZS)) / ZR);
  });
  draw();
  return { el: h("div", { class: "drawing", "data-viz": name }, svg, cap), ids, draw };
}

// ------------------------------------------------------------------ the LFO
const LWAVES = ["SIN", "TRI", "SAW", "SQR", "S&H", "RND"];
const lfoAt = (w: number, t: number, seed: number): number => {
  const f = t - Math.floor(t);
  switch (w) {
    case 0: return Math.sin(2 * Math.PI * f);
    case 1: return f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4;
    case 2: return 1 - 2 * f;
    case 3: return f < 0.5 ? 1 : -1;
    case 4: { const k = Math.floor(t * 2); return Math.sin(k * 12.9898 + seed) * 43758.5453 % 1 * 2 - 1 || 0; }
    default: { const k = Math.floor(t), a = (Math.sin(k * 12.9898 + seed) * 43758.5453) % 1, b = (Math.sin((k + 1) * 12.9898 + seed) * 43758.5453) % 1; return (a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * f))) * 2 - 1; }
  }
};
/** the LFO: its wave, as many cycles as its rate shows; a handle each for the rate, the fade, the phase, the depth */
export function lfoViz(ed: Editor): Viz {
  const ids = [SP.LFO_RATE, SP.LFO_WAVE, SP.LFO_PHASE, SP.LFO_FADE, SP.LFO_SYNC, SP.LFO_FLT, SP.LFO_PIT, SP.LFO_AMP, SP.LFO_SHP];
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "group", "aria-label": "LFO: drag the handles", class: "viz" });
  const cap = h("div", { class: "cap" }, h("b", {}, "LFO"), "drag: rate, fade, phase, filter depth");
  const dot = s("circle", { r: 4, class: "dot" });
  const mid = (TOP + BOT) / 2, amp = (BOT - TOP) / 2 - 4;
  const cycles = () => 0.5 + norm(ed, SP.LFO_RATE) * 7.5;
  const depth = () => { const p = ed.byId.get(SP.LFO_FLT); return p ? Math.abs(val(ed, SP.LFO_FLT)) / Math.max(1, p.max) : 0; };
  const y = (x: number) => {
    const fade = norm(ed, SP.LFO_FADE) * W * 0.5, ramp = fade ? Math.min(1, x / fade) : 1;
    const d = 0.25 + 0.75 * depth();
    return mid - lfoAt(val(ed, SP.LFO_WAVE), (x / W) * cycles() + norm(ed, SP.LFO_PHASE), 7) * amp * d * ramp;
  };
  const draw = () => {
    const pts = Array.from({ length: 201 }, (_, i) => { const x = (i / 200) * W; return `${x.toFixed(1)},${y(x).toFixed(1)}`; }).join(" ");
    const c = cycles(), fade = norm(ed, SP.LFO_FADE) * W * 0.5, rx = Math.min(W - 6, W / c);
    const synced = val(ed, SP.LFO_SYNC) > 0, sync = ed.byId.get(SP.LFO_SYNC);
    svg.replaceChildren(
      s("line", { class: "axis", x1: 0, y1: mid, x2: W, y2: mid }),
      s("polyline", { class: "wv", points: pts }),
      fade ? s("line", { class: "zone", x1: fade, y1: TOP, x2: fade, y2: BOT }) : s("g"),
      dot,
      handle("rate", rx, mid, synced ? `rate: in time, ${sync?.labels[val(ed, SP.LFO_SYNC)] ?? ""} (SYNC)` : `rate ${val(ed, SP.LFO_RATE)}`),
      handle("fade", Math.max(6, fade), TOP + 4, `fade ${val(ed, SP.LFO_FADE)}`),
      handle("phase", Math.max(6, norm(ed, SP.LFO_PHASE) * (W / c)), BOT - 4, `phase ${val(ed, SP.LFO_PHASE)}`),
      handle("depth", W - 14, mid - amp * (0.25 + 0.75 * depth()), `filter depth ${val(ed, SP.LFO_FLT)}`));
    cap.replaceChildren(h("b", {}, "LFO"), `${LWAVES[val(ed, SP.LFO_WAVE)] ?? ""} · ${synced ? `${sync?.labels[val(ed, SP.LFO_SYNC)]} in time` : `rate ${val(ed, SP.LFO_RATE)}`} · drag: rate, fade, phase, filter depth`);
  };
  dragger(svg, (x, yy, k) => {
    if (k === "rate") setNorm(ed, SP.LFO_RATE, (W / Math.max(8, x) - 0.5) / 7.5);
    if (k === "fade") setNorm(ed, SP.LFO_FADE, x / (W * 0.5));
    if (k === "phase") setNorm(ed, SP.LFO_PHASE, x / (W / cycles()));
    if (k === "depth") { const p = ed.byId.get(SP.LFO_FLT); if (p) ed.set(SP.LFO_FLT, Math.round(Math.max(0, Math.min(1, ((mid - yy) / amp - 0.25) / 0.75)) * p.max * (val(ed, SP.LFO_FLT) < 0 ? -1 : 1))); }
  });
  // the dot runs along the wave at about its speed (rate 0..127: about 0.05 to 20 Hz), only while it is shown
  let raf = 0, t0 = performance.now();
  const tick = (now: number) => {
    if (!svg.isConnected) { raf = 0; return; }
    const hz = 0.05 * Math.pow(400, norm(ed, SP.LFO_RATE));
    const x = (((now - t0) / 1000) * hz / cycles() % 1) * W;
    dot.setAttribute("cx", x.toFixed(1)); dot.setAttribute("cy", y(x).toFixed(1));
    raf = requestAnimationFrame(tick);
  };
  draw();
  raf = requestAnimationFrame(tick);
  return { el: h("div", { class: "drawing", "data-viz": "LFO" }, svg, cap), ids, draw, stop: () => { if (raf) cancelAnimationFrame(raf); } };
}

// ------------------------------------------------------------------ the filter
/** the channel's filter (FILTER OFF/LP/HP/BP, CUT, RES): its curve, one handle for cutoff (across) and resonance (up) */
export function filterViz(ed: Editor): Viz {
  const ids = [SP.FLT, SP.CUT, SP.RES];
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "group", "aria-label": "Filter: drag the handle", class: "viz" });
  const cap = h("div", { class: "cap" }, h("b", {}, "FILTER"), "drag: cutoff across, resonance up");
  const base = 70;
  const resp = (type: number, f: number, fc: number, q: number): number => {   // (a 2-pole shape, in the drawing's units)
    const r = f / fc, peak = 1 + q * 3;
    const lp = 1 / Math.sqrt((1 - r * r) ** 2 + (r / peak) ** 2), hp = (r * r) * lp, bp = (r / peak) * lp;
    return type === 1 ? lp : type === 2 ? hp : type === 3 ? bp * peak : 1;
  };
  const geo = () => {
    const type = val(ed, SP.FLT), fc = 0.02 + norm(ed, SP.CUT) * 0.96, q = norm(ed, SP.RES);
    return { type, fc, q };
  };
  const draw = () => {
    const g = geo();
    const pts = Array.from({ length: 201 }, (_, i) => {
      const f = 0.005 + (i / 200) * 1.2, a = Math.min(2.6, resp(g.type, f, g.fc, g.q));
      return `${((i / 200) * W).toFixed(1)},${Math.max(TOP, base - (Math.log2(a + 1e-3) * 18)).toFixed(1)}`;
    }).join(" ");
    const hx = ((g.fc - 0.005) / 1.2) * W, hy = Math.max(TOP + 4, base - g.q * 50);
    const t = ed.byId.get(SP.FLT)?.labels[g.type - (ed.byId.get(SP.FLT)?.min ?? 0)] ?? "";
    svg.replaceChildren(s("line", { class: "axis", x1: 0, y1: base, x2: W, y2: base }),
      s("polyline", { class: `wv${g.type ? "" : " off"}`, points: g.type ? `${pts} ${W},${BOT} 0,${BOT}` : `0,${base} ${W},${base}` }),
      handle("cut", hx, hy, `cutoff ${val(ed, SP.CUT)}, resonance ${val(ed, SP.RES)}`));
    cap.replaceChildren(h("b", {}, "FILTER"), `${t || "OFF"} · CUT ${val(ed, SP.CUT)} · RES ${val(ed, SP.RES)}${g.type ? "" : " · pick LP, HP or BP to hear it"} · drag: cutoff across, resonance up`);
  };
  dragger(svg, (x, y) => { setNorm(ed, SP.CUT, ((x / W) * 1.2 + 0.005 - 0.02) / 0.96); setNorm(ed, SP.RES, (base - y) / 50); });
  draw();
  return { el: h("div", { class: "drawing", "data-viz": "FILTER" }, svg, cap), ids, draw };
}

// ------------------------------------------------------------------ the mod grid
/** sources by targets; each cell the amount the four slots give it; drag a cell up or down to set it (a new pairing
 *  takes the first free slot; set back to 0 on release, the slot is freed) */
export function modGrid(ed: Editor): Viz {
  const slots = Array.from({ length: MOD_SLOTS }, (_, n) => modIds(n));
  const ids = slots.flat();
  const srcs = MOD_SOURCES.slice(1), dsts = MOD_TARGETS.slice(1);
  const slotOf = (si: number, di: number) => slots.findIndex(([a, b]) => val(ed, a) === si && val(ed, b) === di);
  const freeSlot = () => slots.findIndex(([a, b]) => val(ed, a) === 0 || val(ed, b) === 0);
  const amtP = (): Param | undefined => ed.byId.get(slots[0][2]);
  const amtOf = (si: number, di: number) => { const k = slotOf(si, di); return k >= 0 ? val(ed, slots[k][2]) : 0; };
  const setAmt = (si: number, di: number, v: number) => {
    const p = amtP();
    let n = slotOf(si, di);
    if (n < 0) { n = freeSlot(); if (n < 0) return; ed.set(slots[n][0], si); ed.set(slots[n][1], di); }
    ed.set(slots[n][2], Math.max(p?.min ?? -64, Math.min(p?.max ?? 63, Math.round(v))));
  };
  // (built once: a drag keeps its cell while the values it sets come back)
  const cells: Array<{ el: HTMLElement; si: number; di: number; bar: HTMLElement; n: HTMLElement; sname: string; dname: string }> = [];
  const rows = srcs.map((sname, si0) => h("tr", {}, h("th", { scope: "row" }, sname), ...dsts.map((dname, di0) => {
    const si = si0 + 1, di = di0 + 1, bar = h("span", { class: "bar" }), n = h("span", { class: "n" });
    const el = h("td", { class: "mc", "data-src": sname, "data-dst": dname, tabindex: 0, role: "gridcell" }, bar, n);
    cells.push({ el, si, di, bar, n, sname, dname });
    el.addEventListener("pointerdown", (e) => {
      if (slotOf(si, di) < 0 && freeSlot() < 0) return;
      el.setPointerCapture(e.pointerId);
      el.classList.add("drag");
      const y0 = e.clientY, a0 = amtOf(si, di);
      const move = (ev: PointerEvent) => setAmt(si, di, a0 + (y0 - ev.clientY) * 0.6);
      const up = () => {
        el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.classList.remove("drag");
        const k = slotOf(si, di);
        if (k >= 0 && val(ed, slots[k][2]) === 0) { ed.set(slots[k][0], 0); ed.set(slots[k][1], 0); }
      };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up);
    });
    el.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      setAmt(si, di, amtOf(si, di) + d * (e.shiftKey ? 8 : 1));
    });
    return el;
  })));
  const hint = h("p", { class: "hint" });
  const el = h("div", { class: "modgrid", "data-viz": "MOD" },
    h("table", { class: "grid2", role: "grid", "aria-label": "Modulation: sources by targets" },
      h("thead", {}, h("tr", {}, h("th", {}, ""), ...dsts.map((d) => h("th", { scope: "col" }, d)))), h("tbody", {}, ...rows)),
    hint);
  const draw = () => {
    const max = amtP()?.max ?? 63, full = freeSlot() < 0;
    for (const c of cells) {
      const k = slotOf(c.si, c.di), amt = k >= 0 ? val(ed, slots[k][2]) : 0;
      c.el.className = `mc${k >= 0 ? " on" : ""}${k < 0 && full ? " full" : ""}${c.el.classList.contains("drag") ? " drag" : ""}`;
      c.el.style.setProperty("--a", (Math.abs(amt) / max).toFixed(2));
      c.bar.className = `bar${amt < 0 ? " neg" : ""}`;
      c.n.textContent = k >= 0 ? String(amt) : "";
      c.el.title = k >= 0 ? `${c.sname} → ${c.dname}: ${amt} (MOD ${k + 1}). Drag up or down, or the arrow keys.`
        : full ? "The four slots are taken: set one to 0 first." : `${c.sname} → ${c.dname}: drag up or down to add it.`;
    }
    const used = slots.filter(([a, b]) => val(ed, a) && val(ed, b)).length;
    hint.textContent = `${used} of ${MOD_SLOTS} slots in use. Drag a cell up or down (or the arrow keys) for how much a source moves a target; back to 0 frees its slot.`;
  };
  draw();
  return { el, ids, draw };
}
