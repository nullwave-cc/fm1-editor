// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The piano roll: the selected channel's whole pattern (every bar, read with 0x71) on a keyboard, or on its kit's
// lanes for a drum channel. Click to draw a note (drag to make it longer), drag a note to move it, drag its right edge
// to change its length; right-click or Alt-click takes it away. The velocity lane underneath is drawn by dragging.
// Each change writes the bars it touched at once, as the FM-1 has them after. The pattern picker switches the
// channel to another of its 16 patterns (the current scene, written and launched again: at once while stopped).
import {
  NF, ratchet, ViewError, withRatchet, type Lane, type Note,
} from "../protocol";
import {
  addNote, barNotes, fromBars, lenOf, moveNote, noteAt, pitchRange, removeNote, setNote, startOf, totalSteps, unitsOf,
  type Roll,
} from "../lib/roll";
import { h } from "./dom";
import type { Editor } from "./editor";

const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const noteName = (n: number): string => `${NOTE[n % 12]}${Math.floor(n / 12) - 1}`;
const BLACK = new Set([1, 3, 6, 8, 10]);
const ROW = 16, KEYS = 64, VEL = 64;
/** lengths a new note can take, in steps of the grid: shown as fractions of a whole */
const LENGTHS: Array<[string, number]> = [["1/32", 0.5], ["1/16", 1], ["1/8", 2], ["1/4", 4], ["1/2", 8], ["1 bar", 16]];

export interface RollView { el: HTMLElement; load(force?: boolean): Promise<void>; head(bar: number | null, step: number | null): void }

export function pianoRoll(ed: Editor): RollView {
  const el = h("div", { class: "rollview", "data-testid": "piano-roll" });
  let roll: Roll | null = null, lanes: Lane[] = [], loadedFor = "", sel: number | null = null;
  let zoom = 24, newLen = 1, newVel = 100, status = "", statusErr = false, busy = false;
  let writing: Promise<void> = Promise.resolve();
  const pending = new Set<number>();
  const playhead = h("div", { class: "rhead", hidden: true });

  const say = (t: string, err = false) => { status = t; statusErr = err; const s = el.querySelector(".rstatus"); if (s) { s.textContent = t; s.classList.toggle("err", err); } };

  // ---------------------------------------------------------------- reading and writing
  const load = async (force = false) => {
    if (!ed.fm1 || !ed.views) return;
    const c = ed.fm?.channels[ed.channel];
    const key = `${ed.channel}:${c?.pattern ?? ""}:${c?.bars ?? ""}`;
    if (!force && key === loadedFor && roll) return;
    try {
      const first = await ed.fm1.views.readBar(ed.channel, 0);
      const bars = [first];
      for (let b = 1; b < first.bars; b++) bars.push(await ed.fm1.views.readBar(ed.channel, b));
      lanes = ed.fm1.support?.cmds[0x73] ? await ed.fm1.views.lanes(ed.channel).catch(() => []) : [];
      roll = fromBars(bars);
      if (key.split(":")[0] !== loadedFor.split(":")[0] || !loadedFor) fitted = false;
      loadedFor = key;
      sel = null;
      say("");
    } catch (e) { ed.fail("reading the pattern", e); }
    render();
    scrollToNotes();
  };

  const write = (bars: number[]) => {
    for (const b of bars) pending.add(b);
    writing = writing.then(async () => {
      while (pending.size && ed.fm1 && roll) {
        const b = pending.values().next().value as number;
        pending.delete(b);
        try {
          const back = await ed.fm1.views.writeBar(ed.channel, b, barNotes(roll, b));
          say(`written: bar ${b + 1}, ${back.notes.length} note${back.notes.length === 1 ? "" : "s"}`);
        } catch (e) {
          if (e instanceof ViewError && e.busy) say("busy: the FM-1 is recording this channel; the change is kept here, written when you change something again.", true);
          else if (e instanceof ViewError) say(`not written: ${e.message}`, true);
          else ed.fail("writing the pattern", e);
        }
      }
    });
    return writing;
  };

  const change = (r: { roll: Roll; bars: number[] }) => { roll = r.roll; draw(); if (r.bars.length) void write(r.bars); };

  // ---------------------------------------------------------------- the pattern picker
  const switchPattern = async (p: number) => {
    const fm1 = ed.fm1, st = ed.fm;
    if (!fm1 || !st || busy) return;
    busy = true;
    try {
      const scenes = await fm1.views.scenes();
      const sc = scenes[st.scene];
      const patterns = sc.patterns.slice();
      patterns[ed.channel] = p;
      await fm1.views.writeScene(st.scene, { patterns, mute: sc.mute, solo: sc.solo, levels: sc.levels });
      await ed.transport(`pattern ${p + 1} on channel ${ed.channel + 1}`, (v) => v.launch(st.scene));
      if (st.transport & 1) say(`pattern ${p + 1} comes in at the scene's next launch point (the FM-1 is playing)`);
    } catch (e) { ed.fail("switching the pattern", e); }
    finally { busy = false; }
  };

  // ---------------------------------------------------------------- drawing
  const rows = (): number[] => {
    if (lanes.length) return lanes.map((l) => l.note);
    const { lo, hi } = roll ? pitchRange(roll) : { lo: 48, hi: 83 };
    return Array.from({ length: hi - lo + 1 }, (_, k) => hi - k);
  };
  const rowOf = (note: number) => rows().indexOf(note);

  const grid = h("div", { class: "rgrid" });
  const vel = h("div", { class: "rvel", "aria-label": "Velocity" });
  const keys = h("div", { class: "rkeys" });
  const scroller = h("div", { class: "rscroll", tabindex: 0 });
  const velScroller = h("div", { class: "rvscroll" });
  const info = h("span", { class: "pill", "data-testid": "roll-info" });
  let fitted = false;
  scroller.addEventListener("scroll", () => { velScroller.scrollLeft = scroller.scrollLeft; });

  const draw = () => {
    if (!roll) return;
    const total = totalSteps(roll);
    if (!fitted && scroller.clientWidth > 0) {       // (the whole pattern across the frame, when it fits at a usable size)
      fitted = true;
      zoom = Math.max(14, Math.min(64, Math.floor((scroller.clientWidth - KEYS - 2) / total)));
    }
    const rs = rows(), w = total * zoom, hgt = rs.length * ROW;
    info.textContent = `${roll.bars} bar${roll.bars > 1 ? "s" : ""} · ${roll.time.beats}/${roll.time.unit} · ${roll.steps} steps a bar · ${roll.notes.length} note${roll.notes.length === 1 ? "" : "s"}`;
    const beat = Math.max(1, Math.round(roll.steps / roll.time.beats));
    grid.style.width = `${w}px`; grid.style.height = `${hgt}px`;
    vel.style.width = `${w}px`;
    grid.style.setProperty("--col", `${zoom}px`); grid.style.setProperty("--row", `${ROW}px`);
    vel.style.setProperty("--col", `${zoom}px`);
    keys.replaceChildren(...rs.map((n, k) => {
      const lane = lanes.find((l) => l.note === n);
      return h("div", { class: `rkey${!lane && BLACK.has(n % 12) ? " black" : ""}${!lane && n % 12 === 0 ? " c" : ""}`, style: `top:${k * ROW}px`, "data-note": n,
        title: lane ? `${lane.name}: note ${n}` : noteName(n) }, lane ? lane.name : n % 12 === 0 ? noteName(n) : "");
    }));
    const lines: HTMLElement[] = [];
    rs.forEach((n, k) => { if (!lanes.length && BLACK.has(n % 12)) lines.push(h("div", { class: "rrow black", style: `top:${k * ROW}px` })); });
    for (let s = 0; s <= total; s++)
      if (s % beat === 0) lines.push(h("div", { class: `rline${s % roll.steps === 0 ? " bar" : ""}`, style: `left:${s * zoom}px` },
        s % roll.steps === 0 && s < total ? h("span", {}, `${s / roll.steps + 1}`) : ""));
    const notes = roll.notes.filter((n) => rowOf(n.note) >= 0).map((n) => {
      const x = startOf(roll!, n) * zoom, nw = Math.max(4, lenOf(roll!, n) * zoom - 1);
      const flags = (n.flags & NF.DRONE ? "D" : "") + (ratchet(n) > 1 ? `×${ratchet(n)}` : "");
      return h("div", { class: `rnote${n.id === sel ? " sel" : ""}`, "data-id": n.id, "data-note": n.note, "data-bar": n.bar, "data-step": n.step,
        style: `left:${x}px; top:${rowOf(n.note) * ROW + 1}px; width:${nw}px; --v:${(0.35 + 0.65 * n.velocity / 127).toFixed(2)}`,
        title: `${lanes.length ? lanes.find((l) => l.note === n.note)?.name : noteName(n.note)} · bar ${n.bar + 1} step ${n.step + 1} · velocity ${n.velocity}` },
        flags ? h("i", {}, flags) : "");
    });
    grid.replaceChildren(...lines, ...notes, playhead);
    vel.replaceChildren(...roll.notes.filter((n) => rowOf(n.note) >= 0).map((n) =>
      h("div", { class: `rv${n.id === sel ? " sel" : ""}`, "data-id": n.id, style: `left:${startOf(roll!, n) * zoom}px; height:${Math.round(n.velocity / 127 * (VEL - 6))}px` })));
    drawInspector();
  };

  // ---------------------------------------------------------------- the pointer
  const pt = (e: PointerEvent, box: HTMLElement) => {
    const r = box.getBoundingClientRect();
    return { s: (e.clientX - r.left) / zoom, y: e.clientY - r.top };
  };
  grid.addEventListener("contextmenu", (e) => e.preventDefault());
  grid.addEventListener("pointerdown", (e) => {
    if (!roll || !ed.fm1) return;
    const { s, y } = pt(e, grid);
    const note = rows()[Math.floor(y / ROW)];
    if (note === undefined) return;
    const hit = (e.target as HTMLElement).closest(".rnote") ? roll.notes.find((n) => n.id === Number((e.target as HTMLElement).closest<HTMLElement>(".rnote")!.dataset.id)) : noteAt(roll, s, note);
    if (hit && (e.button === 2 || e.altKey)) { sel = null; change(removeNote(roll, hit.id)); return; }
    if (e.button !== 0) return;
    grid.setPointerCapture(e.pointerId);
    let mode: "move" | "len", id: number, s0 = s, n0 = note, moved = false;
    if (hit) {
      id = hit.id;
      const end = (startOf(roll, hit) + lenOf(roll, hit)) * zoom;
      mode = end - s * zoom < 6 && !lanes.length ? "len" : "move";
    } else {
      const a = addNote(roll, Math.floor(s), note, newLen, newVel);
      roll = a.roll; id = a.note.id; mode = "len"; s0 = Math.floor(s); moved = true;
    }
    sel = id;
    draw();
    const base = roll.notes.find((n) => n.id === id)!;
    let cur = { ...base };
    const onMove = (ev: PointerEvent) => {
      if (!roll) return;
      const p = pt(ev, grid);
      if (mode === "move") {
        const rs = rows(), to = rs[Math.max(0, Math.min(rs.length - 1, Math.floor(p.y / ROW)))] ?? n0;
        const ds = Math.round(p.s - s0), dn = to - n0;            // (on a kit: from lane to lane)
        const back = roll.notes.map((n) => (n.id === id ? base : n));
        const r = moveNote({ ...roll, notes: back }, id, ds, dn);
        if (ds || dn) moved = true;
        roll = r.roll;
      } else {
        const st = startOf(roll, base);
        const len = Math.max(0.5, Math.round((p.s - st) * 2) / 2);
        roll = setNote(roll, id, { length: unitsOf(roll, len) }).roll;
        moved = true;
      }
      cur = roll.notes.find((n) => n.id === id)!;
      draw();
    };
    const onUp = () => {
      grid.removeEventListener("pointermove", onMove);
      grid.removeEventListener("pointerup", onUp);
      if (moved && roll) { if (mode === "len") newLen = lenOf(roll, cur); void write([...new Set([base.bar, cur.bar])]); }
    };
    grid.addEventListener("pointermove", onMove);
    grid.addEventListener("pointerup", onUp);
  });
  // the velocity lane: drag up and down over the notes (the selected one first, else the one under the pointer)
  vel.addEventListener("pointerdown", (e) => {
    if (!roll) return;
    vel.setPointerCapture(e.pointerId);
    const touched = new Set<number>();
    const set = (ev: PointerEvent) => {
      if (!roll) return;
      const r = vel.getBoundingClientRect(), s = (ev.clientX - r.left) / zoom, v = Math.round((1 - (ev.clientY - r.top) / VEL) * 127);
      const near = roll.notes.filter((n) => Math.abs(startOf(roll!, n) - s) < 0.5 + 4 / zoom);
      const target = near.find((n) => n.id === sel) ?? near[0];
      if (!target) return;
      const x = setNote(roll, target.id, { velocity: v });
      roll = x.roll; x.bars.forEach((b) => touched.add(b)); newVel = Math.max(1, Math.min(127, v));
      draw();
    };
    set(e);
    const up = () => { vel.removeEventListener("pointermove", set); vel.removeEventListener("pointerup", up); if (touched.size) void write([...touched]); };
    vel.addEventListener("pointermove", set);
    vel.addEventListener("pointerup", up);
  });
  scroller.addEventListener("keydown", (e) => {
    if (!roll || sel === null) return;
    const k = e.key;
    if (k === "Delete" || k === "Backspace") { e.preventDefault(); const id = sel; sel = null; change(removeNote(roll, id)); }
    else if (k === "ArrowUp" || k === "ArrowDown") { e.preventDefault(); change(moveNote(roll, sel, 0, (k === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1))); }
    else if (k === "ArrowLeft" || k === "ArrowRight") { e.preventDefault(); change(moveNote(roll, sel, k === "ArrowRight" ? 1 : -1, 0)); }
  });

  // ---------------------------------------------------------------- the selected note
  const inspector = h("div", { class: "rinspect", "data-testid": "note-inspector" });
  const drawInspector = () => {
    const n = roll?.notes.find((x) => x.id === sel);
    if (!roll || !n) { inspector.replaceChildren(h("p", { class: "hint" }, lanes.length
      ? "Click a lane to put a drum there, drag it along to move it; right-click or Alt-click takes it away. Drag in the velocity lane to set how hard each hits."
      : "Click to draw a note (drag to make it longer), drag a note to move it, drag its right edge to change its length; right-click or Alt-click takes it away. Arrow keys move the selected note (Shift: an octave). Drag in the velocity lane to set how hard each plays.")); return; }
    const upd = (p: Partial<Note>) => change(setNote(roll!, n.id, p));
    const num = (label: string, v: number, min: number, max: number, set: (x: number) => void) => {
      const i = h("input", { type: "number", min, max, value: v, "aria-label": label, class: "num" });
      i.addEventListener("change", () => set(Math.max(min, Math.min(max, Math.round(Number(i.value) || 0)))));
      return h("label", { class: "fld" }, h("span", {}, label), i);
    };
    const rat = h("select", { "aria-label": "Ratchet" }, ...[1, 2, 3, 4].map((r) => h("option", { value: r }, `×${r}`)));
    rat.value = String(ratchet(n));
    rat.addEventListener("change", () => upd({ flags: withRatchet(n.flags, Number(rat.value)) }));
    const flag = (bit: number, label: string) => {
      const c = h("input", { type: "checkbox", checked: (n.flags & bit) !== 0 });
      c.addEventListener("change", () => upd({ flags: c.checked ? n.flags | bit : n.flags & ~bit }));
      return h("label", { class: "opt" }, c, label);
    };
    inspector.replaceChildren(h("div", { class: "noterow" },
      h("span", { class: "pill" }, `${lanes.find((l) => l.note === n.note)?.name ?? noteName(n.note)} · bar ${n.bar + 1} · step ${n.step + 1}`),
      num("velocity", n.velocity, 1, 127, (v) => upd({ velocity: v })),
      num("length", n.length, 1, 255, (v) => upd({ length: v })),
      num("offset", n.offset, -128, 127, (v) => upd({ offset: v })),
      h("label", { class: "fld" }, h("span", {}, "ratchet"), rat),
      flag(NF.FILL, "FILL"), flag(NF.NOFILL, "NO FILL"), flag(NF.DRONE, "DRONE"),
      h("button", { class: "btn small warn", type: "button", onclick: () => { const id = n.id; sel = null; change(removeNote(roll!, id)); } }, "Remove")));
  };

  const scrollToNotes = () => {
    if (!roll) return;
    const mid = roll.notes.length ? rowOf(Math.round(roll.notes.reduce((a, n) => a + n.note, 0) / roll.notes.length)) : rowOf(60);
    if (mid >= 0) scroller.scrollTop = Math.max(0, mid * ROW - scroller.clientHeight / 2);
  };

  // ---------------------------------------------------------------- the frame
  const render = () => {
    if (!roll) { el.replaceChildren(h("p", { class: "hint" }, "Reading the pattern…")); return; }
    const c = ed.fm?.channels[ed.channel];
    const pat = h("select", { "aria-label": "Pattern", "data-testid": "pattern-pick" }, ...Array.from({ length: 16 }, (_, p) => h("option", { value: p }, `P${p + 1}`)));
    pat.value = String(c?.pattern ?? 0);
    pat.addEventListener("change", () => switchPattern(Number(pat.value)));
    const len = h("select", { "aria-label": "New note length", "data-testid": "note-length" }, ...LENGTHS.map(([n, s]) => h("option", { value: s }, n)));
    len.value = String(LENGTHS.find(([, s]) => s === newLen)?.[1] ?? 1);
    len.addEventListener("change", () => { newLen = Number(len.value); });
    const zb = (d: number, t: string) => h("button", { class: "btn small", type: "button", "aria-label": d > 0 ? "Zoom in" : "Zoom out",
      onclick: () => { zoom = Math.max(8, Math.min(64, zoom + d)); draw(); } }, t);
    el.replaceChildren(
      h("div", { class: "row rtools" },
        h("label", { class: "opt" }, "Pattern", pat),
        h("label", { class: "opt" }, "New notes", len),
        h("span", { class: "rzoom" }, zb(-4, "−"), zb(4, "+")),
        info),
      h("div", { class: "rframe" }, scroller, velScroller),
      h("p", { class: `rstatus pstatus${statusErr ? " err" : ""}`, role: "status", "data-testid": "roll-status" }, status),
      inspector);
    scroller.replaceChildren(h("div", { class: "rrowwrap" }, keys, grid));
    velScroller.replaceChildren(h("div", { class: "rrowwrap rvelrow" }, h("div", { class: "rvlabel" }, "VEL"), vel));
    keys.style.width = `${KEYS}px`;
    draw();
  };

  const headAt = (bar: number | null, step: number | null) => {
    if (!roll || bar === null || step === null) { playhead.hidden = true; return; }
    playhead.hidden = false;
    playhead.style.left = `${(bar * roll.steps + step) * zoom}px`;
  };

  render();
  return { el, load, head: headAt };
}

