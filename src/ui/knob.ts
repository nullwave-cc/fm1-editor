// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A knob drawn in lines: a 270° track, the value's arc (from the middle for a value that goes below zero) and a
// pointer. Drag up and down (Shift: fine), the wheel, or the arrow keys, Page Up / Page Down, Home / End.
import { s } from "./dom";

export interface KnobOpts { min: number; max: number; value: number; label: string; readonly?: boolean; text?: (v: number) => string; onchange?: (v: number) => void }

const A0 = 135, SWEEP = 270, R = 22, C = 28;
const pt = (deg: number, r: number) => { const a = (deg * Math.PI) / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)]; };
function arc(d0: number, d1: number, r: number): string {
  if (Math.abs(d1 - d0) < 0.01) return "";
  const [x0, y0] = pt(Math.min(d0, d1), r), [x1, y1] = pt(Math.max(d0, d1), r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${Math.abs(d1 - d0) > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function knob(o: KnobOpts): { el: SVGSVGElement; update(v: number): void } {
  let value = o.value, shown = o.value, anim = 0, dragging = false;
  const span = Math.max(1, o.max - o.min);
  const track = s("path", { class: "track", d: arc(A0, A0 + SWEEP, R), fill: "none", "stroke-width": 1.5, "stroke-linecap": "round" });
  const val = s("path", { class: "arc", fill: "none", "stroke-width": 1.5, "stroke-linecap": "round" });
  const ptr = s("line", { class: "ptr", "stroke-width": 1.5, "stroke-linecap": "round" });
  const el = s("svg", { class: "knob", viewBox: "0 0 56 56", role: "slider", tabindex: o.readonly ? -1 : 0, "aria-label": o.label,
    "aria-valuemin": o.min, "aria-valuemax": o.max }, track, val, ptr);
  if (o.readonly) el.setAttribute("aria-readonly", "true");

  const draw = () => {
    const f = (shown - o.min) / span, deg = A0 + f * SWEEP;
    const from = o.min < 0 && o.max > 0 ? A0 + ((0 - o.min) / span) * SWEEP : A0;
    val.setAttribute("d", arc(from, deg, R));
    const [x0, y0] = pt(deg, 8), [x1, y1] = pt(deg, R - 4);
    ptr.setAttribute("x1", x0.toFixed(2)); ptr.setAttribute("y1", y0.toFixed(2));
    ptr.setAttribute("x2", x1.toFixed(2)); ptr.setAttribute("y2", y1.toFixed(2));
    el.setAttribute("aria-valuenow", String(value));
    el.setAttribute("aria-valuetext", o.text ? o.text(value) : String(value));
    el.dataset.value = String(value);
  };
  const to = (v: number) => {
    v = Math.max(o.min, Math.min(o.max, Math.round(v)));
    if (v === value) return;
    value = shown = v;
    cancelAnimationFrame(anim);
    draw();
    o.onchange?.(v);
  };

  if (!o.readonly) {
    let drag: { y: number; v: number } | null = null;
    el.addEventListener("pointerdown", (e) => { dragging = true; drag = { y: e.clientY, v: value }; el.setPointerCapture(e.pointerId); e.preventDefault(); el.focus(); });
    el.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const per = (e.shiftKey ? 600 : 160) / span;          // pixels a step
      to(drag.v + (drag.y - e.clientY) / per);
    });
    const end = () => { drag = null; dragging = false; };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("wheel", (e) => { e.preventDefault(); to(value + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 1 : Math.max(1, Math.round(span / 64)))); }, { passive: false });
    el.addEventListener("keydown", (e) => {
      const big = Math.max(1, Math.round(span / 10));
      const d = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: big, PageDown: -big } as Record<string, number>)[e.key];
      if (d) to(value + d);
      else if (e.key === "Home") to(o.min);
      else if (e.key === "End") to(o.max);
      else return;
      e.preventDefault();
    });
  }
  draw();
  // a value from the FM-1 (a watched change): the knob glides there in about 120 ms (at once while dragged here,
  // or with reduced motion); its value (aria, data-value) is the new one at once
  const reduce = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const glide = (v: number) => {
    cancelAnimationFrame(anim);
    if (reduce || dragging || typeof requestAnimationFrame !== "function") { shown = v; draw(); return; }
    const from = shown, t0 = performance.now(), T = 120;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / T), e = 1 - (1 - k) * (1 - k);
      shown = from + (v - from) * e;
      draw();
      if (k < 1) anim = requestAnimationFrame(step);
    };
    anim = requestAnimationFrame(step);
  };
  return { el, update(v: number) { if (v === value && v === shown) return; value = v; el.setAttribute("aria-valuenow", String(v)); el.dataset.value = String(v); glide(v); } };
}
