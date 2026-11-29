// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Sound tab's drawings you can drag: the envelopes (ENV, ENV 2: attack, decay and sustain, release as handles;
// their curves and ENV 2's loop drawn), the LFOs (each its wave at its rate, moving, with its delay, fade and slew;
// handles for the rate, the fade, the delay, the phase and LFO 1's filter depth) and the channel's filter (its curve,
// a handle for cutoff and resonance). The modulation's grid is modmatrix.ts. Every drag sets the values as a knob does
// (ed.set: the latest value of each, about 30 a second). The knobs stay beside them.
import { hzText, lfoHz, lfoTimeMs, msText, slewMs, SP } from "../protocol";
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
/** a curve value (-64..63) as an exponent: 0 straight, up a slow start (t^e, e > 1), down a fast one */
export const curveExp = (c: number): number => 2 ** (c / 21);
export interface EnvExtras { curve?: number; whole?: boolean; loop?: number }
/** an envelope in four zones (A, D, S held, R), each stage as long as its value within its zone. With editor_mod 2:
 *  ENV's CURVE bends its attack, ENV 2's its whole output, and ENV 2's LOOP runs attack and decay round */
export function envViz(ed: Editor, ids: number[], name: string, ex: EnvExtras = {}): Viz {
  const [ia, id, is, ir] = ids;
  const curve = ex.curve !== undefined && ed.byId.has(ex.curve) ? ex.curve : undefined;
  const loop = ex.loop !== undefined && ed.byId.has(ex.loop) ? ex.loop : undefined;
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "group", "aria-label": `${name}: drag the handles`, class: "viz" });
  const cap = h("div", { class: "cap" });
  const ZA = 130, ZD = 130, ZS = 100, ZR = 160;
  const geo = () => {
    const a = norm(ed, ia) * ZA, d = norm(ed, id) * ZD, su = norm(ed, is), r = norm(ed, ir) * ZR;
    const x1 = a, x2 = ZA + d, x3 = ZA + ZD + ZS, x4 = x3 + r;
    return { x1, x2, x3, x4, su };
  };
  const draw = () => {
    const g = geo(), p = (id2: number) => `${ed.byId.get(id2)?.name ?? ""} ${val(ed, id2)}`;
    const e = curve !== undefined ? curveExp(val(ed, curve)) : 1;
    // the level 0..1 at each point: the attack t^e; ENV 2's curve bends every level
    const lv = (l: number) => (ex.whole ? l ** e : l), yOf = (l: number) => BOT - lv(l) * (BOT - TOP);
    const pts: string[] = [];
    const seg = (xa: number, xb: number, la: number, lb: number, shape: (t: number) => number) => {
      const n = Math.max(2, Math.round((xb - xa) / 4));
      for (let i = 0; i <= n; i++) { const t = i / n; pts.push(`${(xa + (xb - xa) * t).toFixed(1)},${yOf(la + (lb - la) * shape(t)).toFixed(1)}`); }
    };
    seg(0, g.x1, 0, 1, (t) => (ex.whole ? t : t ** e));
    seg(g.x1, g.x2, 1, g.su, (t) => 1 - (1 - t) ** 2);
    seg(g.x3, g.x4, g.su, 0, (t) => 1 - (1 - t) ** 2);
    const sy = yOf(g.su), looping = loop !== undefined && val(ed, loop) > 0;
    const line = pts.join(" ");
    svg.replaceChildren(
      ...[ZA, ZA + ZD, ZA + ZD + ZS].map((x) => s("line", { class: "zone", x1: x, y1: TOP, x2: x, y2: BOT })),
      s("line", { class: "axis", x1: 0, y1: BOT, x2: W, y2: BOT }),
      s("polygon", { class: "fill", points: `0,${BOT} ${line} ${W},${BOT}` }),
      s("polyline", { class: "wv", points: line }),
      looping ? s("path", { class: "loop", d: `M ${g.x2.toFixed(1)} ${sy.toFixed(1)} C ${g.x2.toFixed(1)} 0, 0 0, 0 ${BOT}`, "data-loop": "on" }) : s("g"),
      handle("a", g.x1, TOP, `attack: ${p(ia)}`), handle("d", g.x2, sy, `decay ${val(ed, id)}, sustain ${val(ed, is)}`), handle("r", g.x4, BOT, `release: ${p(ir)}`));
    const bits = [curve !== undefined ? `CURVE ${val(ed, curve)}` : "", looping ? "LOOP" : ""].filter(Boolean);
    cap.replaceChildren(h("b", {}, name), bits.length ? h("span", { class: "ro" }, bits.join(" · ")) : "", h("span", {}, "drag: attack, decay and sustain, release"));
  };
  dragger(svg, (x, y, k) => {
    if (k === "a") setNorm(ed, ia, x / ZA);
    if (k === "d") {
      setNorm(ed, id, (x - ZA) / ZD);
      // (the sustain through the curve's bend: the level the handle shows)
      const e = ex.whole && curve !== undefined ? curveExp(val(ed, curve)) : 1, l = Math.max(0, Math.min(1, (BOT - y) / (BOT - TOP)));
      setNorm(ed, is, l ** (1 / e));
    }
    if (k === "r") setNorm(ed, ir, (x - (ZA + ZD + ZS)) / ZR);
  });
  draw();
  const all = [...ids, ...(curve !== undefined ? [curve] : []), ...(loop !== undefined ? [loop] : [])];
  return { el: h("div", { class: "drawing", "data-viz": name }, svg, cap), ids: all, draw };
}

// ------------------------------------------------------------------ the LFOs
/** a random value -1..1 for step k */
const rnd = (k: number, seed: number): number => { const x = Math.sin(k * 12.9898 + seed * 78.233) * 43758.5453; return (x - Math.floor(x)) * 2 - 1; };
/** the wave at t cycles: 0 SINE, 1 TRI, 2 SAW (rising), 3 SQUARE, 4 S&H, 5 S&G (a smooth random), 6 SAW DN, 7 DRIFT */
export const lfoAt = (w: number, t: number, seed = 7): number => {
  const f = t - Math.floor(t), k = Math.floor(t);
  switch (w) {
    case 0: return Math.sin(2 * Math.PI * f);
    case 1: return f < 0.25 ? 4 * f : f < 0.75 ? 2 - 4 * f : 4 * f - 4;
    case 2: return 2 * f - 1;
    case 3: return f < 0.5 ? 1 : -1;
    case 4: return rnd(k, seed);
    case 5: { const a = rnd(k, seed), b = rnd(k + 1, seed); return a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * f)); }
    case 6: return 1 - 2 * f;
    case 7: {                                      // (a slow walk: smooth randoms a few cycles apart, summed)
      const q = t / 3, j = Math.floor(q), g = q - j, a = rnd(j, seed + 1), b = rnd(j + 1, seed + 1);
      return 0.75 * (a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * g))) + 0.25 * Math.sin(2 * Math.PI * t * 0.7 + seed);
    }
    default: return 0;
  }
};
export interface LfoIds { rate: number; wave: number; phase: number; fade: number; sync: number; pol: number; delay: number; slew: number; range?: number; depth?: number }
export const LFO1: LfoIds = { rate: SP.LFO_RATE, wave: SP.LFO_WAVE, phase: SP.LFO_PHASE, fade: SP.LFO_FADE, sync: SP.LFO_SYNC, pol: SP.LFO_POL,
  delay: SP.LFO_DELAY, slew: SP.LFO_SLEW, range: SP.LFO_RANGE, depth: SP.LFO_FLT };
export const LFO2: LfoIds = { rate: SP.L2_RATE, wave: SP.L2_WAVE, phase: SP.L2_PHASE, fade: SP.L2_FADE, sync: SP.L2_SYNC, pol: SP.L2_POL,
  delay: SP.L2_DELAY, slew: SP.L2_SLEW };
/** an LFO: its wave (WAVE, PHASE, POLARITY), still for DELAY then brought in over FADE, glided by SLEW; as many cycles
 *  as its rate shows, a dot running at about its speed; handles for the rate, the fade, the delay, the phase (and LFO
 *  1's filter depth); the rate in Hz (or SYNC's note), the times in ms */
export function lfoViz(ed: Editor, which: 1 | 2 = 1): Viz {
  const L = which === 1 ? LFO1 : LFO2, has = (id?: number) => id !== undefined && ed.byId.has(id);
  const name = which === 1 ? "LFO" : "LFO 2", title = which === 1 && ed.byId.has(SP.L2_RATE) ? "LFO 1" : name;
  const ids = [L.rate, L.wave, L.phase, L.fade, L.sync, L.pol, L.delay, L.slew, L.range, L.depth].filter((i): i is number => has(i));
  if (which === 1) ids.push(SP.LFO_PIT, SP.LFO_AMP, SP.LFO_SHP);
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", role: "group", "aria-label": `${title}: drag the handles`, class: "viz" });
  const cap = h("div", { class: "cap" });
  const dot = s("circle", { r: 4, class: "dot" });
  const uni = () => has(L.pol) && val(ed, L.pol) === 1;
  const base = () => (uni() ? BOT - 2 : (TOP + BOT) / 2), amp = () => (uni() ? BOT - TOP - 6 : (BOT - TOP) / 2 - 4);
  const wide = () => which === 2 || (has(L.range) && val(ed, L.range!) === 1);
  const hz = () => lfoHz(val(ed, L.rate), wide());
  const cycles = () => 0.5 + norm(ed, L.rate) * 7.5;
  const depth = () => { if (!has(L.depth)) return 1; const p = ed.byId.get(L.depth!)!; return 0.25 + 0.75 * Math.abs(val(ed, L.depth!)) / Math.max(1, p.max); };
  const zones = () => { const d = has(L.delay) ? norm(ed, L.delay) * W * 0.3 : 0; return { d, f: d + norm(ed, L.fade) * W * 0.35 }; };
  // the wave sampled across the drawing, then SLEW's glide on it (its time against a cycle's)
  const N = 260;
  const samples = (): number[] => {
    const c = cycles(), z = zones(), w = val(ed, L.wave), ph = norm(ed, L.phase), out: number[] = [];
    const tau = has(L.slew) ? slewMs(val(ed, L.slew)) / 1000 * hz() : 0;
    const dt = c / N, a = tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
    let y = 0;
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * W, ramp = x < z.d ? 0 : z.f > z.d ? Math.min(1, (x - z.d) / (z.f - z.d)) : 1;
      let v = lfoAt(w, (i / N) * c + ph);
      if (uni()) v = (v + 1) / 2;
      v *= ramp;
      y = i === 0 ? v * a : y + (v - y) * a;
      out.push(y);
    }
    return out;
  };
  let pts: number[] = [];
  const yAt = (x: number) => { const i = Math.max(0, Math.min(N, Math.round((x / W) * N))); return base() - (pts[i] ?? 0) * amp() * depth(); };
  const draw = () => {
    pts = samples();
    const line = pts.map((_, i) => `${((i / N) * W).toFixed(1)},${yAt((i / N) * W).toFixed(1)}`).join(" ");
    const c = cycles(), z = zones(), rx = Math.min(W - 6, W / c);
    const synced = val(ed, L.sync) > 0, sync = ed.byId.get(L.sync);
    const rate = synced ? `${sync?.labels[val(ed, L.sync) - (sync?.min ?? 0)] ?? ""} in time` : hzText(hz());
    const wl = ed.byId.get(L.wave)?.labels[val(ed, L.wave)] ?? "";
    svg.replaceChildren(
      s("line", { class: "axis", x1: 0, y1: base(), x2: W, y2: base() }),
      z.d > 0 ? s("line", { class: "zone", x1: z.d, y1: TOP, x2: z.d, y2: BOT }) : s("g"),
      z.f > z.d ? s("line", { class: "zone", x1: z.f, y1: TOP, x2: z.f, y2: BOT }) : s("g"),
      s("polyline", { class: "wv", points: line }),
      dot,
      handle("rate", rx, (TOP + BOT) / 2, synced ? `rate: in time, ${rate} (SYNC)` : `rate ${val(ed, L.rate)}: ${rate}`),
      has(L.delay) ? handle("delay", Math.max(6, z.d), (TOP + BOT) / 2 + 22, `delay ${val(ed, L.delay)}: ${msText(lfoTimeMs(val(ed, L.delay)))}`) : s("g"),
      handle("fade", Math.max(6, z.f), TOP + 4, `fade ${val(ed, L.fade)}: ${msText(lfoTimeMs(val(ed, L.fade)))}`),
      handle("phase", Math.max(6, norm(ed, L.phase) * (W / c)), BOT - 4, `phase ${val(ed, L.phase)}`),
      has(L.depth) ? handle("depth", W - 14, base() - amp() * depth(), `filter depth ${val(ed, L.depth!)}`) : s("g"));
    const times = [`fade ${msText(lfoTimeMs(val(ed, L.fade)))}`, has(L.delay) ? `delay ${msText(lfoTimeMs(val(ed, L.delay)))}` : "",
      has(L.slew) ? `slew ${msText(slewMs(val(ed, L.slew)))}` : ""].filter(Boolean).join(" · ");
    cap.replaceChildren(h("b", {}, title), h("span", { class: "ro", "data-testid": `${which === 1 ? "lfo1" : "lfo2"}-readout` }, `${wl} · ${rate}${uni() ? " · UNI" : ""}`),
      h("span", { class: "ro" }, times), h("span", {}, `drag: rate, fade${has(L.delay) ? ", delay" : ""}, phase${has(L.depth) ? ", filter depth" : ""}`));
  };
  dragger(svg, (x, yy, k) => {
    const z = zones();
    if (k === "rate") setNorm(ed, L.rate, (W / Math.max(8, x) - 0.5) / 7.5);
    if (k === "fade") setNorm(ed, L.fade, (x - z.d) / (W * 0.35));
    if (k === "delay" && has(L.delay)) setNorm(ed, L.delay!, x / (W * 0.3));
    if (k === "phase") setNorm(ed, L.phase, x / (W / cycles()));
    if (k === "depth" && has(L.depth)) { const p = ed.byId.get(L.depth!)!; ed.set(L.depth!, Math.round(Math.max(0, Math.min(1, ((base() - yy) / amp() - 0.25) / 0.75)) * p.max * (val(ed, L.depth!) < 0 ? -1 : 1))); }
  });
  // the dot runs along the wave at about its speed (capped so it stays visible), only while it is shown
  let raf = 0;
  const t0 = performance.now();
  const tick = (now: number) => {
    if (!svg.isConnected) { raf = 0; return; }
    const x = (((now - t0) / 1000) * Math.min(12, hz()) / cycles() % 1) * W;
    dot.setAttribute("cx", x.toFixed(1)); dot.setAttribute("cy", yAt(x).toFixed(1));
    raf = requestAnimationFrame(tick);
  };
  draw();
  raf = requestAnimationFrame(tick);
  return { el: h("div", { class: "drawing", "data-viz": name }, svg, cap), ids, draw, stop: () => { if (raf) cancelAnimationFrame(raf); } };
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
