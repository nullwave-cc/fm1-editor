// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Pattern tab (0x71 STEPS): the selected channel's pattern as a piano roll (roll.ts), or a bar at a time. A step grid at the pattern's DIV:
// click an empty step to put a note there, click a step to edit its notes (note, velocity, length, offset, ratchet,
// FILL / NO FILL / DRONE). Each change writes the bar at once, as the FM-1 has it after (EDIT + OCT− undoes it there);
// while the channel records the FM-1 says busy and the bar waits. The playhead comes as the FM-1 plays (0x82).
import { CMD, LEN_UNIT, NF, ratchet, stepsInBar, TICKS_QUARTER, ViewError, withRatchet, type Bar, type Lane, type Note } from "../protocol";
import { h } from "./dom";
import { needsFirmware, onboarding } from "./needs";
import { pianoRoll } from "./roll";
import type { Editor } from "./editor";

/** each DIV's name (seq.h DIV_*) */
export const DIV_NAMES = ["1/16", "1/8", "1/32", "1/16T", "1/4", "1/8T", "1/2", "1 BAR", "2 BARS"];
const NOTE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const noteName = (n: number): string => `${NOTE[n % 12]}${Math.floor(n / 12) - 1}`;

export function pattern(ed: Editor): HTMLElement {
  const root = h("section", { class: "pattern", "aria-label": "Pattern" });
  let data: Bar | null = null, bar = 0, sel: number | null = null, head: number | null = null, headBar: number | null = null;
  let loadedFor = "", status = "", statusErr = false, lastNote = 60, subscribed: number | null = null;
  let writing: Promise<void> = Promise.resolve(), dirty = false;

  let lanes: Lane[] = [], lanesFor = -1;
  // the view: the piano roll (the whole pattern) or the steps (a bar at a time), remembered
  const VIEW_KEY = "nullwave-editor-pattern-view";
  let view: "roll" | "steps" = (() => { try { return localStorage.getItem(VIEW_KEY) === "steps" ? "steps" : "roll"; } catch { return "roll"; } })();
  const roll = pianoRoll(ed);
  const viewTabs = () => h("div", { class: "groups", role: "tablist", "aria-label": "Pattern view" }, ...([["roll", "Piano roll"], ["steps", "Steps"]] as const).map(([v, label]) =>
    h("button", { type: "button", role: "tab", "aria-selected": String(view === v), "data-view": v, onclick: () => {
      view = v; try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window */ }
      if (v === "roll") void roll.load(true); else void load(true);
      render();
    } }, label)));
  // the bar's steps from the pattern's time (STEPS version 2: its step in ticks and its time signature)
  const steps = () => (data ? stepsInBar(data.time) : 16);
  const unit = () => Math.max(1, Math.round((data?.time.stepTicks ?? TICKS_QUARTER / 4) / LEN_UNIT));
  const at = (s: number) => (data?.notes ?? []).filter((n) => n.step === s);

  const say = (t: string, err = false) => { status = t; statusErr = err; const el = root.querySelector(".pstatus"); if (el) { el.textContent = t; el.classList.toggle("err", err); } };

  const load = async (force = false) => {
    if (!ed.fm1 || !ed.views) return;
    const key = `${ed.channel}:${bar}`;
    if (!force && key === loadedFor && data) return;
    try {
      data = await ed.fm1.views.readBar(ed.channel, bar);
      if (lanesFor !== ed.channel) {
        lanes = ed.fm1.support?.cmds[0x73] ? await ed.fm1.views.lanes(ed.channel).catch(() => []) : [];
        lanesFor = ed.channel;
      }
      loadedFor = key;
      if (bar >= data.bars) { bar = 0; return load(true); }
      say("");
    } catch (e) {
      if (e instanceof ViewError && e.status === 3 && bar) { bar = 0; return load(true); }
      ed.fail("reading the bar", e);
    }
    render();
  };

  const write = () => {
    dirty = true;
    writing = writing.then(async () => {
      if (!dirty || !ed.fm1 || !data) return;
      dirty = false;
      const ch = data.channel, b = data.bar, notes = data.notes.slice();
      try {
        const back = await ed.fm1.views.writeBar(ch, b, notes);
        if (data && data.channel === ch && data.bar === b && !dirty) data = back;
        say(`written: channel ${ch + 1}, bar ${b + 1}, ${back.notes.length} note${back.notes.length === 1 ? "" : "s"}`);
        ed.log(`pattern: wrote channel ${ch + 1} bar ${b + 1} (${back.notes.length} notes)`);
      } catch (e) {
        if (e instanceof ViewError && e.busy) { say("busy: the FM-1 is recording this channel. The bar is kept here: write it again when it stops.", true); dirty = true; }
        else if (e instanceof ViewError) say(`not written: ${e.message}`, true);
        else ed.fail("writing the bar", e);
      }
      render();
    });
  };

  const edit = (fn: (notes: Note[]) => Note[]) => { if (!data) return; data = { ...data, notes: fn(data.notes.slice()) }; render(); write(); };

  const subscribe = async () => {
    if (!ed.fm1 || !ed.views) return;
    const want = ed.tab === "pattern" ? ed.channel : null;
    if (want === subscribed) return;
    try {
      if (subscribed !== null) await ed.fm1.views.playhead(subscribed, false);
      if (want !== null) await ed.fm1.views.playhead(want, true);
      subscribed = want;
    } catch (e) { ed.fail("the playhead", e); }
  };

  const noteRow = (n: Note) => {
    const idx = data!.notes.indexOf(n);
    const upd = (p: Partial<Note>) => edit((ns) => { ns[idx] = { ...ns[idx], ...p }; return ns; });
    const num = (label: string, v: number, min: number, max: number, set: (x: number) => void) => {
      const i = h("input", { type: "number", min, max, value: v, "aria-label": label, class: "num" });
      i.addEventListener("change", () => set(Math.max(min, Math.min(max, Math.round(Number(i.value) || 0)))));
      return h("label", { class: "fld" }, h("span", {}, label), i);
    };
    const noteSel = h("select", { "aria-label": "Note", "data-testid": "note-pitch" }, ...Array.from({ length: 128 }, (_, k) => h("option", { value: k }, `${noteName(k)} · ${k}`)));
    noteSel.value = String(n.note);
    noteSel.addEventListener("change", () => { lastNote = Number(noteSel.value); upd({ note: lastNote }); });
    const rat = h("select", { "aria-label": "Ratchet" }, ...[1, 2, 3, 4].map((r) => h("option", { value: r }, `×${r}`)));
    rat.value = String(ratchet(n));
    rat.addEventListener("change", () => upd({ flags: withRatchet(n.flags, Number(rat.value)) }));
    const flag = (bit: number, label: string) => {
      const c = h("input", { type: "checkbox", checked: (n.flags & bit) !== 0 });
      c.addEventListener("change", () => upd({ flags: c.checked ? n.flags | bit : n.flags & ~bit }));
      return h("label", { class: "opt" }, c, label);
    };
    return h("div", { class: "noterow" },
      h("label", { class: "fld" }, h("span", {}, "note"), noteSel),
      num("velocity", n.velocity, 1, 127, (v) => upd({ velocity: v })),
      num("length", n.length, 1, 255, (v) => upd({ length: v })),
      num("offset", n.offset, -128, 127, (v) => upd({ offset: v })),
      h("label", { class: "fld" }, h("span", {}, "ratchet"), rat),
      flag(NF.FILL, "FILL"), flag(NF.NOFILL, "NO FILL"), flag(NF.DRONE, "DRONE"),
      h("button", { class: "btn small warn", type: "button", onclick: () => edit((ns) => ns.filter((_, k) => k !== idx)) }, "Remove"));
  };

  const render = () => {
    if (!ed.fm1) { root.replaceChildren(onboarding(ed, "Draw your patterns.", "A piano roll of the selected channel's pattern, live on the FM-1: draw notes, drag them, set how hard they play, while it plays.")); return; }
    if (!ed.views) {
      root.replaceChildren(h("h2", {}, "Pattern"), needsFirmware(ed, "Editing patterns", [CMD.STATE, CMD.STEPS]));
      return;
    }
    const st = ed.fm, c = st?.channels[ed.channel];
    const n = steps(), bars = data?.bars ?? c?.bars ?? 1;
    const recording = !!st && ed.fm!.channel === ed.channel && st.rec >= 3;
    const head2 = h("div", { class: "row phead" },
      h("h2", {}, `Pattern ${c ? c.pattern + 1 : ""}`),
      h("span", { class: "pill", style: `border-color: var(--ch${ed.channel}); color: var(--fg)` }, `CH ${ed.channel + 1} ${ed.engineName(ed.channel)}`),
      data ? h("span", { class: "pill" }, `${bars} bar${bars > 1 ? "s" : ""} · ${data.time.beats}/${data.time.unit} · ${DIV_NAMES[data.div] ?? data.div}`) : "",
      lanes.length ? h("span", { class: "pill" }, `kit · ${lanes.length} lanes`) : "",
      recording ? h("span", { class: "pill rec" }, "recording") : "");
    if (view === "roll") { root.replaceChildren(head2, viewTabs(), roll.el); return; }
    const barSel = h("div", { class: "groups", role: "tablist", "aria-label": "Bars" }, ...Array.from({ length: 8 }, (_, b) =>
      h("button", { type: "button", role: "tab", "aria-selected": String(b === bar), disabled: b >= bars, "data-bar": b,
        onclick: () => { bar = b; sel = null; load(true); } }, `BAR ${b + 1}`)));
    const grid = h("div", { class: "grid", style: `grid-template-columns: repeat(${n}, minmax(0, 1fr))`, role: "grid", "aria-label": `Steps of bar ${bar + 1}` },
      ...Array.from({ length: n }, (_, s) => {
        const ns = at(s);
        const beat = n >= 4 && s % Math.max(1, Math.round(n / 4)) === 0;
        const cell = h("button", { type: "button", class: `cell${ns.length ? " on" : ""}${beat ? " beat" : ""}${s === sel ? " sel" : ""}${headBar === bar && head === s ? " head" : ""}`,
          "data-step": s, "aria-label": `step ${s + 1}${ns.length ? `: ${ns.map((x) => noteName(x.note)).join(", ")}` : ", empty"}`,
          style: `--c: var(--ch${ed.channel})` },
          h("span", { class: "nn" }, ns.slice(0, 2).map((x) => noteName(x.note)).join(" ") + (ns.length > 2 ? ` +${ns.length - 2}` : "")),
          ...ns.slice(0, 1).map((x) => h("span", { class: "vel", style: `height: ${Math.round((x.velocity / 127) * 60)}%` })),
          ns.some((x) => x.flags & NF.DRONE) ? h("span", { class: "fl" }, "D") : ns.some((x) => (x.flags & 3) > 0) ? h("span", { class: "fl" }, `×${ratchet(ns[0])}`) : "");
        cell.addEventListener("click", (e) => {
          if (!ns.length && !e.altKey) { sel = s; edit((all) => [...all, { step: s, offset: 0, note: lastNote, velocity: 100, length: unit(), flags: 0 }]); return; }
          if (e.altKey) { edit((all) => all.filter((x) => x.step !== s)); return; }
          sel = s; render();
        });
        cell.addEventListener("keydown", (e) => {
          if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); edit((all) => all.filter((x) => x.step !== s)); }
        });
        return cell;
      }));
    const laneGrid = lanes.length ? h("div", { class: "lanes", role: "grid", "aria-label": `Kit lanes, bar ${bar + 1}`, "data-testid": "lanes",
      style: `grid-template-columns: 6.5em repeat(${n}, minmax(0, 1fr))` },
      ...lanes.flatMap((ln) => [
        h("span", { class: "lane", title: `${ln.name}: note ${ln.note}` }, ln.name),
        ...Array.from({ length: n }, (_, st) => {
          const hit = (data?.notes ?? []).find((x) => x.step === st && x.note === ln.note);
          const beat = n >= 4 && st % Math.max(1, Math.round(n / 4)) === 0;
          const c = h("button", { type: "button", class: `lc${hit ? " on" : ""}${beat ? " beat" : ""}${headBar === bar && head === st ? " head" : ""}`,
            "data-step": st, "data-lane": ln.lane, "aria-pressed": String(!!hit), "aria-label": `${ln.name}, step ${st + 1}`, style: `--c: var(--ch${ed.channel})` },
            hit ? h("span", { class: "vel", style: `opacity: ${(0.35 + 0.65 * (hit.velocity / 127)).toFixed(2)}` }) : "");
          c.addEventListener("click", () => {
            sel = st;
            if (hit) edit((all) => all.filter((x) => x !== hit));
            else edit((all) => [...all, { step: st, offset: 0, note: ln.note, velocity: 100, length: unit(), flags: 0 }]);
          });
          return c;
        })])) : null;
    const parts: HTMLElement[] = [head2, viewTabs(), barSel, laneGrid ?? grid, h("p", { class: `pstatus${statusErr ? " err" : ""}`, role: "status", "data-testid": "pattern-status" }, status)];
    if (sel !== null && sel < n) {
      const ns = at(sel);
      parts.push(h("div", { class: "stepedit", "data-testid": "step-editor" },
        h("h3", {}, `Step ${sel + 1}`),
        ...ns.map(noteRow),
        h("div", { class: "row" },
          h("button", { class: "btn small", type: "button", onclick: () => edit((all) => [...all, { step: sel!, offset: 0, note: lastNote, velocity: 100, length: unit(), flags: 0 }]) }, "Add a note"),
          ns.length ? h("button", { class: "btn small warn", type: "button", onclick: () => edit((all) => all.filter((x) => x.step !== sel)) }, "Clear the step") : "")));
    }
    if (lanes.length) parts.push(h("p", { class: "hint" }, "A row a drum of the kit: click a step to put the drum there or take it away. Patterns are 4/4; a step's notes are edited below."));
    else parts.push(h("p", { class: "hint" }, "Click an empty step for a note, a step with notes to edit them; Alt-click or Delete clears it. Lengths are in units of 6 ticks (a 1/16 is 4); 96 ticks a quarter. Parameter locks stay as they are."));
    if (dirty) parts.push(h("div", { class: "row" }, h("button", { class: "btn small", type: "button", onclick: () => write() }, "Write the bar again")));
    const had = (document.activeElement as HTMLElement | null)?.dataset?.step;
    root.replaceChildren(...parts);
    if (had !== undefined) (root.querySelector(`.cell[data-step="${had}"]`) as HTMLElement | null)?.focus();
  };

  const setHead = (s: number | null, b: number | null) => {
    if (s === head && b === headBar) return;
    root.querySelectorAll(".cell.head, .lc.head").forEach((e) => e.classList.remove("head"));
    head = s; headBar = b;
    roll.head(b, s);
    if (b === bar && s !== null) root.querySelectorAll(`.cell[data-step="${s}"], .lc[data-step="${s}"]`).forEach((e) => e.classList.add("head"));
  };

  let lastPat = "";
  ed.on((t) => {
    if (t === "conn") {
      if (!ed.fm1) { data = null; loadedFor = ""; subscribed = null; }
      else if (ed.fm1) ed.fm1.views.onplayhead = (p) => { if (p.channel === ed.channel) setHead(p.step, p.bar); };
      render();
    }
    if (t === "channel" || t === "tab") {
      if (ed.tab === "pattern") {
        if (view === "roll") { void roll.load(); render(); }
        else { if (`${ed.channel}:${bar}` !== loadedFor) { sel = null; bar = 0; lanesFor = -1; } load(); }
      }
      subscribe();
    }
    if (t === "state" && ed.fm && ed.tab === "pattern") {
      const c = ed.fm.channels[ed.channel];
      const k = `${ed.channel}:${c.pattern}:${c.bars}:${c.engine}:${c.time ? `${c.time.div}:${c.time.stepTicks}` : ""}`;
      if (k !== lastPat) { const first = !lastPat; lastPat = k; lanesFor = -1; if (!first) { if (view === "roll") { void roll.load(true); render(); } else load(true); } }
      if (ed.fm.bar === null) setHead(null, null);
    }
  });
  render();
  return root;
}
