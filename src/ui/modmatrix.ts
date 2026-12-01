// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Sound tab's MOD page: the channel's mod slots as a matrix of sources (down) by targets (across, in families),
// and below it the slot list, which is the truth the matrix shows. A used cell draws each slot on that pairing as a
// small bar of its amount (red up, the text colour down) with its VIA; two slots on one pairing stack. Click an empty
// cell to add the route to the first free slot, click a used one to pick its slot below, drag a cell up or down (or
// the arrow keys) for the amount. Every change is a 0x62 set (ed.set), and the FM-1's own changes come back through
// the watch. With editor_mod 2 the FM-1 has eight slots with VIA, LFO 2 and the new sources and targets; an older one
// has four slots and the first seven of each: the rest is shown greyed, with what it needs. The list shows the routes
// in use (and the free slot "Add a route" opens); the matrix is a click away (Show the grid), never on a phone.
import { MOD_SLOTS, MOD_SLOTS_OLD, MOD_SOURCES, MOD_TARGETS, MT_E1, engineValueId, modIds, viaId, type Param } from "../protocol";
import { h } from "./dom";
import type { Editor } from "./editor";
import type { Viz } from "./modviz";

/** the sources down the matrix, by value: ENV, ENV2, LFO, LFO2, VEL, PRS, MW, KEY, RND */
export const ROW_SOURCES = [1, 2, 3, 7, 4, 5, 8, 9, 6];
/** the targets across, in families, by value */
export const TARGET_FAMILIES: Array<[string, number[]]> = [
  ["Tone", [1, 11, 3]],                    // CUT, RES, SHP
  ["Pitch", [2, 10, 15]],                  // PIT, FINE, GLD
  ["Level", [4, 5]],                       // AMP, PAN
  ["Mod", [6, 7, 8, 9]],                   // LFO, LFO2, L1RT, L2RT
  ["FX", [12, 13, 14]],                    // DRIVE, DLY, REV
  ["Engine", [16, 17, 18, 19, 20, 21, 22, 23]],   // E1..E8: the engine's own values
];
/** the amount a click on an empty cell starts a route at */
export const ADD_AMT = 32;
const GRID_KEY = "nullwave-editor-mod-grid";

export interface Route { slot: number; src: number; dst: number; amt: number; via: number }

/** the slots this FM-1 has (their SRC, DEST and AMT in its list): 8, or 4 without editor_mod 2 */
export function slotCount(ed: Editor): number {
  let n = 0;
  while (n < MOD_SLOTS && modIds(n).every((id) => ed.byId.has(id))) n++;
  return n;
}
const val = (ed: Editor, id: number): number => ed.values.get(id) ?? ed.byId.get(id)?.def ?? 0;
/** slot n as it is now */
export function route(ed: Editor, n: number): Route {
  const [s, d, a] = modIds(n);
  return { slot: n, src: val(ed, s), dst: val(ed, d), amt: val(ed, a), via: ed.byId.has(viaId(n)) ? val(ed, viaId(n)) : 0 };
}
export const used = (r: Route): boolean => r.src > 0 && r.dst > 0;
/** the routes on one pairing, in slot order (more than one: stacked) */
export function routesOn(ed: Editor, src: number, dst: number): Route[] {
  const out: Route[] = [];
  for (let n = 0; n < slotCount(ed); n++) { const r = route(ed, n); if (used(r) && r.src === src && r.dst === dst) out.push(r); }
  return out;
}
/** the first slot with no route (SRC or DEST OFF), -1 when all are used */
export function freeSlot(ed: Editor): number {
  for (let n = 0; n < slotCount(ed); n++) if (!used(route(ed, n))) return n;
  return -1;
}
/** a route added to the first free slot: its slot, or -1 when they are all in use */
export function addRoute(ed: Editor, src: number, dst: number, amt = ADD_AMT): number {
  const n = freeSlot(ed);
  if (n < 0) return -1;
  const [s, d, a] = modIds(n);
  ed.set(s, src);
  ed.set(d, dst);
  ed.set(a, amt);
  if (ed.byId.has(viaId(n))) ed.set(viaId(n), 0);
  return n;
}
/** a slot emptied: OFF to OFF, no amount, no VIA */
export function clearSlot(ed: Editor, n: number): void {
  const [s, d, a] = modIds(n);
  ed.set(s, 0);
  ed.set(d, 0);
  ed.set(a, 0);
  if (ed.byId.has(viaId(n))) ed.set(viaId(n), 0);
}

const clampAmt = (ed: Editor, n: number, v: number): number => {
  const p = ed.byId.get(modIds(n)[2]);
  return Math.max(p?.min ?? -64, Math.min(p?.max ?? 63, Math.round(v)));
};
const labelOf = (p: Param | undefined, v: number, fallback: string): string => p?.labels[v - p.min] ?? fallback;
const signed = (v: number): string => (v > 0 ? `+${v}` : String(v));

/** which slot each editor has picked (a click on a used cell, a row's controls): kept across redraws */
const picked = new WeakMap<Editor, number>();

export function modMatrix(ed: Editor, focus: number[]): Viz {
  const count = slotCount(ed);
  const srcP = ed.byId.get(modIds(0)[0]), dstP = ed.byId.get(modIds(0)[1]), viaP = ed.byId.get(viaId(0));
  const hasVia = !!viaP && count > MOD_SLOTS_OLD;
  // what this FM-1 has: a source or target past its SRC's or DEST's max is greyed
  const srcOk = (v: number) => !!srcP && v <= srcP.max;
  const dstOk = (v: number) => {
    if (!dstP || v > dstP.max) return false;
    const e = engineValueId(v);
    if (e === null) return true;
    const p = ed.byId.get(e);
    return !!p && p.max > p.min;                   // (a value the engine does not use does not move)
  };
  const srcName = (v: number) => labelOf(srcP, v, MOD_SOURCES[v] ?? String(v));
  const dstName = (v: number) => {
    const e = engineValueId(v);
    if (e !== null) { const p = ed.byId.get(e); return p ? `E${v - MT_E1 + 1} ${p.name}` : `E${v - MT_E1 + 1}`; }
    return labelOf(dstP, v, MOD_TARGETS[v] ?? String(v));
  };
  const viaName = (v: number) => labelOf(viaP, v, ["OFF", "VEL", "PRS", "MW"][v] ?? String(v));
  const say = h("p", { class: "hint", role: "status", "data-testid": "mod-status" });
  let note = "";

  // ---------------------------------------------------------------- the matrix
  type Cell = { el: HTMLElement; src: number; dst: number; ok: boolean; stack: HTMLElement };
  const cells: Cell[] = [];
  const pick = (n: number) => { picked.set(ed, n); draw(); rows[n]?.amt.focus({ preventScroll: true }); rows[n]?.el.scrollIntoView?.({ block: "nearest" }); };
  /** the slot a cell's drag or keys move: the picked one when it is on this pairing, else the first */
  const slotFor = (src: number, dst: number): number => {
    const on = routesOn(ed, src, dst), p = picked.get(ed);
    return on.find((r) => r.slot === p)?.slot ?? on[0]?.slot ?? -1;
  };
  const full = () => freeSlot(ed) < 0;
  const fullText = () => `All ${count} slots are in use: clear one in the list below first.`;

  const cellFor = (src: number, dst: number): HTMLElement => {
    const ok = srcOk(src) && dstOk(dst);
    const stack = h("span", { class: "stack" });
    const el = h("td", { class: `mc${ok ? "" : " na"}`, "data-src": MOD_SOURCES[src], "data-dst": MOD_TARGETS[dst], tabindex: ok ? 0 : -1, role: "gridcell",
      "aria-disabled": ok ? undefined : "true" }, stack);
    cells.push({ el, src, dst, ok, stack });
    if (!ok) return el;
    el.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
      const y0 = e.clientY;
      let n = slotFor(src, dst), moved = false;
      const a0 = n >= 0 ? route(ed, n).amt : 0;
      const move = (ev: PointerEvent) => {
        const dy = y0 - ev.clientY;
        if (!moved && Math.abs(dy) < 4) return;
        if (!moved) {
          moved = true;
          el.classList.add("drag");
          if (n < 0) { n = addRoute(ed, src, dst, 0); if (n < 0) { note = fullText(); draw(); return; } picked.set(ed, n); }
        }
        if (n >= 0) ed.set(modIds(n)[2], clampAmt(ed, n, a0 + dy * 0.6));
      };
      const up = () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        el.classList.remove("drag");
        if (moved) {
          // (dragged back to 0: the slot is freed)
          if (n >= 0 && route(ed, n).amt === 0) clearSlot(ed, n);
          draw();
          return;
        }
        click(src, dst);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
    el.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
      if (d) {
        e.preventDefault();
        let n = slotFor(src, dst);
        if (n < 0) { n = addRoute(ed, src, dst, 0); if (n < 0) { note = fullText(); draw(); return; } picked.set(ed, n); }
        ed.set(modIds(n)[2], clampAmt(ed, n, route(ed, n).amt + d * (e.shiftKey ? 8 : 1)));
        return;
      }
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); click(src, dst); return; }
      if (e.key === "Delete" || e.key === "Backspace") { const n = slotFor(src, dst); if (n >= 0) { e.preventDefault(); clearSlot(ed, n); } }
    });
    return el;
  };
  /** a click: an empty cell adds its route, a used one picks its slot (again: the next slot on it) */
  const click = (src: number, dst: number) => {
    const on = routesOn(ed, src, dst);
    if (!on.length) {
      const n = addRoute(ed, src, dst);
      if (n < 0) { note = fullText(); draw(); return; }
      note = "";
      pick(n);
      return;
    }
    const p = picked.get(ed), i = on.findIndex((r) => r.slot === p);
    note = "";
    pick(on[(i + 1) % on.length].slot);
  };

  const fams = TARGET_FAMILIES.map(([f, ds]) => [f, ds] as const);
  const grid = h("div", { class: "mxwrap" }, h("table", { class: "mx", role: "grid", "aria-label": "Modulation: sources by targets" },
    h("thead", {},
      h("tr", { class: "fam" }, h("th", {}, ""), ...fams.map(([f, ds]) => h("th", { colspan: ds.length, scope: "colgroup" }, f))),
      h("tr", {}, h("th", {}, ""), ...fams.flatMap(([, ds], fi) => ds.map((d, k) => {
        const name = dstName(d), [a, b] = engineValueId(d) !== null ? [name.split(" ")[0], name.split(" ").slice(1).join(" ")] : [name, ""];
        return h("th", { scope: "col", class: `${k === 0 && fi ? "f0 " : ""}${dstOk(d) ? "" : "na"}`, title: dstOk(d) ? name : `${name}: ${dstP && d > dstP.max ? "needs newer firmware" : "this engine does not use it"}` },
          h("span", {}, a), b ? h("small", {}, b) : "");
      })))),
    h("tbody", {}, ...ROW_SOURCES.map((sv) => h("tr", {},
      h("th", { scope: "row", class: srcOk(sv) ? "" : "na", title: srcOk(sv) ? srcName(sv) : `${srcName(sv)}: needs newer firmware` }, srcName(sv)),
      ...fams.flatMap(([, ds], fi) => ds.map((d, k) => { const c = cellFor(sv, d); if (k === 0 && fi) c.classList.add("f0"); return c; })))))));

  // ---------------------------------------------------------------- the slot list (the truth)
  type Row = { el: HTMLElement; src: HTMLSelectElement; dst: HTMLSelectElement; amt: HTMLInputElement; out: HTMLElement; via: HTMLSelectElement | null; clear: HTMLButtonElement };
  const rows: Row[] = [];
  const select = (p: Param, aria: string, id: number, name: (v: number) => string, ok: (v: number) => boolean): HTMLSelectElement => {
    const e = h("select", { "aria-label": aria, "data-id": id }, ...p.labels.map((_, i) => h("option", { value: p.min + i, disabled: ok(p.min + i) ? undefined : "" }, name(p.min + i)))) as HTMLSelectElement;
    e.addEventListener("change", () => ed.set(id, Number(e.value)));
    return e;
  };
  for (let n = 0; n < count; n++) {
    const [si, di, ai] = modIds(n), sp = ed.byId.get(si)!, dp = ed.byId.get(di)!, ap = ed.byId.get(ai)!, vp = ed.byId.get(viaId(n));
    const src = select(sp, `mod ${n + 1} source`, si, srcName, () => true), dst = select(dp, `mod ${n + 1} target`, di, dstName, (v) => v === 0 || dstOk(v));
    const amt = h("input", { type: "range", min: ap.min, max: ap.max, step: 1, value: val(ed, ai), "aria-label": `mod ${n + 1} amount`, "data-id": ai }) as HTMLInputElement;
    const out = h("span", { class: "amt" });
    amt.addEventListener("input", () => { out.textContent = signed(Number(amt.value)); ed.set(ai, Number(amt.value)); });
    const via = hasVia && vp ? select(vp, `mod ${n + 1} via`, viaId(n), viaName, () => true) : null;
    const clear = h("button", { class: "btn small", type: "button", "aria-label": `Clear mod ${n + 1}`, "data-act": "clear", onclick: () => { clearSlot(ed, n); note = ""; } }, "Clear") as HTMLButtonElement;
    const el = h("div", { class: "slot", role: "row", "data-slot": n + 1 },
      h("span", { class: "n", role: "rowheader" }, `MOD ${n + 1}`),
      h("label", { class: "f" }, h("span", {}, "SRC"), src), h("label", { class: "f" }, h("span", {}, "DEST"), dst),
      h("label", { class: "f a" }, h("span", {}, "AMT"), amt, out),
      via ? h("label", { class: "f" }, h("span", {}, "VIA"), via) : "",
      clear);
    for (const c of [src, dst, amt, via].filter(Boolean) as HTMLElement[]) c.addEventListener("focus", () => { if (picked.get(ed) !== n) { picked.set(ed, n); draw(); } });
    rows.push({ el, src, dst, amt, out, via, clear });
  }
  const add = h("button", { class: "btn small solid", type: "button", "data-act": "add-route", onclick: () => {
    const n = freeSlot(ed);
    if (n < 0) { note = fullText(); draw(); return; }
    adding = n;
    draw();
    rows[n].src.focus();
  } }, "Add a route");
  // the matrix, shown or not (kept in this browser)
  let adding = -1;
  const gridOn = () => { try { return localStorage.getItem(GRID_KEY) === "1"; } catch { return false; } };
  const toggle = h("button", { class: "btn small", type: "button", "data-act": "show-grid", "aria-pressed": String(gridOn()), onclick: () => {
    const on = !gridOn();
    try { localStorage.setItem(GRID_KEY, on ? "1" : "0"); } catch { /* private window */ }
    grid.hidden = !on;
    toggle.setAttribute("aria-pressed", String(on));
    toggle.textContent = on ? "Hide the grid" : "Show the grid";
    draw();
  } }, gridOn() ? "Hide the grid" : "Show the grid");
  grid.hidden = !gridOn();
  const none = h("p", { class: "hint", "data-testid": "no-routes" }, "No routes yet: Add a route, or Show the grid and click a cell.");
  const list = h("div", { class: `slots${hasVia ? " via" : ""}`, role: "table", "aria-label": "Mod slots" }, ...rows.map((r) => r.el));

  const older = count <= MOD_SLOTS_OLD
    ? h("p", { class: "needs-mod", "data-testid": "mod-older" }, `This FM-1 has ${count} mod slots and one LFO. Eight slots with VIA, LFO 2, the mod wheel and the key as sources, and the targets past LFO need nullwave 0.1.4 or newer (editor_mod 2): the greyed cells.`)
    : "";

  // ---------------------------------------------------------------- drawn from the values
  function draw(): void {
    const max = ed.byId.get(modIds(0)[2])?.max ?? 63, isFull = full(), p = picked.get(ed);
    for (const c of cells) {
      const on = c.ok ? routesOn(ed, c.src, c.dst) : [];
      c.el.classList.toggle("on", on.length > 0);
      c.el.classList.toggle("full", c.ok && !on.length && isFull);
      c.el.classList.toggle("picked", on.some((r) => r.slot === p));
      c.stack.replaceChildren(...on.map((r) => h("span", { class: `rt${r.amt < 0 ? " neg" : ""}${r.slot === p ? " sel" : ""}`, "data-slot": r.slot + 1, style: `--a:${(Math.abs(r.amt) / max).toFixed(2)}` },
        h("i", { class: "bar" }), h("span", { class: "n" }, String(r.amt)), r.via ? h("span", { class: "via" }, viaName(r.via)) : "")));
      c.el.title = !c.ok ? `${srcName(c.src)} → ${dstName(c.dst)}: not on this FM-1`
        : on.length ? `${srcName(c.src)} → ${dstName(c.dst)}: ${on.map((r) => `MOD ${r.slot + 1} ${signed(r.amt)}${r.via ? ` via ${viaName(r.via)}` : ""}`).join(", ")}. Drag up or down or the arrow keys for the amount; click to pick the slot; Delete clears it.`
          : isFull ? fullText() : `${srcName(c.src)} → ${dstName(c.dst)}: click to add (${signed(ADD_AMT)}), or drag up or down.`;
    }
    rows.forEach((r, n) => {
      const x = route(ed, n), on = used(x);
      if (document.activeElement !== r.src) r.src.value = String(x.src);
      if (document.activeElement !== r.dst) r.dst.value = String(x.dst);
      if (document.activeElement !== r.amt) r.amt.value = String(x.amt);
      r.out.textContent = signed(x.amt);
      if (r.via && document.activeElement !== r.via) r.via.value = String(x.via);
      r.el.classList.toggle("free", !on);
      r.el.classList.toggle("sel", n === p);
      r.el.classList.toggle("k", modIdsWithVia(n).some((id) => focus.includes(id)));
      // (the list is the routes: the slots in use, and the free one Add a route opened)
      if (on && adding === n) adding = -1;
      r.el.classList.toggle("spare", !on && n !== adding);
      r.clear.disabled = !on && x.amt === 0 && x.via === 0 && x.src === 0 && x.dst === 0;
    });
    const n = rows.filter((_, k) => used(route(ed, k))).length;
    add.disabled = isFull;
    none.hidden = n > 0 || adding >= 0;
    say.textContent = note || `${n} of ${count} slots in use.${grid.hidden ? "" : " Click a cell to add a route (or pick its slot), drag it up or down for the amount."}`;
  }
  const modIdsWithVia = (n: number) => [...modIds(n), viaId(n)];

  const el = h("div", { class: "modmatrix", "data-viz": "MOD", "data-slots": count },
    older, h("div", { class: "slotshead" }, h("h3", {}, "Routes"), say, h("span", { class: "grow" }), toggle, add), grid, none, list);
  draw();
  const ids = Array.from({ length: count }, (_, n) => modIdsWithVia(n)).flat();
  return { el, ids, draw };
}
