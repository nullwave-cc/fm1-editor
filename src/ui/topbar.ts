// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The top bar: the ring and "nullwave editor" (the red "wave" here only), connect, the firmware, and from 0x70 STATE
// the transport and REC (buttons: PLAY, REC as on the FM-1), the tempo (set here while the clock is the FM-1's own), the selected channel's pattern, bar and step, the scene (queued, the song's section),
// battery and power; the connection's dot; then Open file, the one way a file comes in (open.ts).
import markSvg from "./mark.svg?raw";
import { CMD, REC_NAMES, REC_OP, TEMPO_MAX, TEMPO_MIN, TR, VIEW_NAMES } from "../protocol";
import { h, icon } from "./dom";
import { ID_CLOCK, type Editor } from "./editor";
import { openFiles } from "./open";

const NEEDS_STATE = `needs firmware with ${VIEW_NAMES[CMD.STATE]}`;

export function mark(): HTMLElement {
  const span = h("span", { "aria-hidden": "true" });
  // the ring in the text colour (its faint ring at 35 %), its red arc as it is
  span.innerHTML = markSvg.replace(/fill="#FFFFFF"/gi, 'fill="currentColor"').replace(/ width="240" height="240"/, "");
  return span;
}

/** text set only when it changes: no layout work, no flicker, on every STATE push */
const put = (e: HTMLElement, t: string): void => { if (e.textContent !== t) e.textContent = t; };
const attr = (e: HTMLElement, k: string, v: string): void => { if (e.getAttribute(k) !== v) e.setAttribute(k, v); };

export function topbar(ed: Editor): HTMLElement {
  const dot = h("span", { class: "dot", role: "img", "aria-label": "not connected", "data-state": "off" });
  const fw = h("span", { class: "fw", "data-testid": "firmware" }, "not connected");
  const fwBusy = h("span", { class: "fwbusy", "aria-live": "polite" });   // (what the editor is reading: beside, not inside)
  const btn = h("button", { class: "btn solid small connect", type: "button", "data-testid": "connect" }, h("span", { class: "lbl" }, "Connect"));
  btn.addEventListener("click", () => (ed.fm1 ? ed.disconnect() : ed.waiting ? ed.stopWaiting() : ed.connect()));

  // the transport as the FM-1 has it (0x70 STATE): the editor shows it; PLAY and REC stay the FM-1's own buttons
  const play = h("button", { type: "button", class: "icon ind", "data-testid": "playing", "aria-label": "Play", title: "Play", disabled: true }, icon("play"));
  const rec = h("button", { type: "button", class: "icon ind rec", "data-testid": "rec", "aria-label": "REC", title: "REC", disabled: true }, h("i"));
  play.addEventListener("click", () => {
    const on = !!ed.fm && (ed.fm.transport & TR.PLAYING) !== 0;
    ed.transport(on ? "STOP" : "PLAY", (v) => v.play(!on));
  });
  rec.addEventListener("click", () => ed.transport("REC", (v) => v.rec(REC_OP.BUTTON)));
  const tempo = h("input", { type: "number", class: "tempo", min: TEMPO_MIN, max: TEMPO_MAX, step: 0.1, "aria-label": "Tempo, BPM", "data-testid": "tempo", disabled: true });
  tempo.addEventListener("change", () => {
    const bpm = Math.max(TEMPO_MIN, Math.min(TEMPO_MAX, Number(tempo.value) || 120));
    ed.transport(`tempo ${bpm} BPM`, (v) => v.tempo(bpm)).then(() => drawState());
  });
  tempo.addEventListener("keydown", (e) => { if (e.key === "Enter") tempo.blur(); });
  const val = (id: string, label: string, cls = "wide") => {
    const b = h("b", { "data-testid": id }, "—");
    return [h("span", { class: cls, title: NEEDS_STATE }, label, b), b] as const;
  };
  const bpm = h("b", { "data-testid": "bpm" }, "—");
  const bpmBox = h("label", { class: "wide bpmbox" }, "BPM ", bpm, tempo);
  const [patBox, pat] = val("pattern", "PAT "), [barBox, barV] = val("bar", "BAR ");
  const [scBox, sc] = val("scene", "SCENE ");
  const cells = h("span", { class: "cells", "aria-hidden": "true" }, h("i"), h("i"), h("i"));
  const usb = icon("usb"), bolt = icon("bolt");
  const pct = h("span", { class: "pct", "data-testid": "battery" }, "");
  const batt = h("span", { class: "batt mid", title: `Battery: ${NEEDS_STATE}`, "aria-label": "Battery: not known" }, cells, pct, usb, bolt);
  const beat = h("i", { class: "beat", "aria-hidden": "true" });
  const stat = h("div", { class: "stat" }, h("span", { class: "tp mid" }, play, rec, beat), bpmBox, patBox, barBox, scBox, batt, dot);

  const brand = h("a", { class: "brand", href: "https://nullwave.cc/fm1/", "aria-label": "nullwave editor", style: "border:0" },
    mark(), h("span", {}, "null", h("span", { class: "w" }, "wave"), h("span", { class: "sfx" }, "editor")));
  // one way in for every file: a song, a pack, a sound or a backup, told from what it is (open.ts)
  const open = h("button", { class: "btn small openf", type: "button", "data-act": "open-file", "data-testid": "topbar-open", title: "Open a song, a sound pack, a sound or a backup: each goes where it belongs", onclick: () => openFiles(ed) }, "Open file");
  const bar = h("header", { class: "top" }, brand, btn, fw, fwBusy, h("span", { class: "spacer" }), stat, open);

  const draw = () => {
    const on = !!ed.fm1 && ed.state === "on";
    btn.querySelector(".lbl")!.textContent = ed.state === "looking" ? "Looking…" : on ? "Disconnect" : ed.waiting ? "Stop waiting" : "Connect";
    btn.classList.toggle("solid", !on);
    (btn as HTMLButtonElement).disabled = ed.state === "looking";
    const kind = on ? ed.pair?.kind ?? "usb" : ed.state === "lost" ? "lost" : ed.state === "looking" ? "busy" : "off";
    dot.dataset.state = ed.busy && on ? kind : kind;
    dot.setAttribute("aria-label", on ? `connected over ${kind === "emulator" ? "the emulator" : "USB"}` : ed.state === "lost" ? "connection lost" : "not connected");
    dot.title = dot.getAttribute("aria-label")!;
    const id = on && ed.cap ? `${ed.cap.name} ${ed.cap.appVersion}|${ed.cap.identity}${ed.cap.extras.editor ? ` · ${ed.cap.extras.editor}` : ""}` : ed.state === "lost" ? "connection lost" : "not connected";
    if (fw.dataset.id !== id) {                    // (redrawn only when the FM-1 or the connection changes)
      fw.dataset.id = id;
      const [name, rest] = id.split("|");
      fw.replaceChildren(...(rest !== undefined ? [h("b", {}, name), ` · ${rest}`] : [name]));
    }
    put(fwBusy, on && ed.busy ? `${ed.busy}…` : "");
  };
  const drawState = () => {
    const st = ed.fm;
    for (const e of [bpmBox, patBox, barBox, scBox, batt]) { const t = st ? "" : ed.fm1 ? NEEDS_STATE : ""; if (e.title !== t) e.title = t; }
    const live = !!st && ed.views;
    (play as HTMLButtonElement).disabled = (rec as HTMLButtonElement).disabled = !live;
    (tempo as HTMLInputElement).disabled = !live || !ed.clockInt;
    tempo.title = live && !ed.clockInt ? "The clock comes from outside (FM-1 tab, Settings, CLOCK): it sets the tempo" : "";
    tempo.hidden = !live;
    bpm.hidden = live;
    if (!st) {
      for (const b of [bpm, pat, barV, sc]) put(b, "—");
      if (play.dataset.on) play.replaceChildren(icon("play"));
      play.dataset.on = rec.dataset.on = beat.dataset.on = "";
      cells.querySelectorAll("i").forEach((i) => i.classList.remove("on"));
      pct.textContent = "";
      usb.dataset.on = bolt.dataset.on = "";
      batt.setAttribute("aria-label", "Battery: not known");
      return;
    }
    // (PLAY while playing stops, as the FM-1's PLAY does: a stop square then, a play triangle when stopped)
    const playing = (st.transport & TR.PLAYING) !== 0;
    if (play.dataset.on !== (playing ? "1" : "")) play.replaceChildren(icon(playing ? "stop" : "play"));
    play.dataset.on = playing ? "1" : "";
    play.title = playing ? "Playing: stop" : "Stopped: play";
    attr(play, "aria-label", playing ? "Stop" : "Play");
    attr(play, "aria-pressed", String(playing));
    // the beat: a dot that lights on each step while it plays (the state's own step, a push at most ten a second)
    const stepKey = playing && st.bar !== null ? `${st.bar}:${st.step}` : "";
    if (stepKey !== beat.dataset.step) {
      beat.dataset.step = stepKey;
      beat.classList.remove("tick");
      if (stepKey) { void beat.offsetWidth; beat.classList.add("tick"); }
    }
    beat.dataset.on = playing ? "1" : "";
    rec.dataset.on = st.rec >= 3 ? "rec" : st.rec ? "armed" : "";
    rec.title = `REC ${REC_NAMES[st.rec] ?? st.rec}${st.transport & TR.SONG_REC ? ", SONG REC" : ""}`;
    attr(rec, "aria-label", rec.title);
    put(bpm, st.bpm % 1 ? st.bpm.toFixed(1) : String(st.bpm));
    if (document.activeElement !== tempo && tempo.value !== String(st.bpm)) tempo.value = String(st.bpm);
    tempo.dataset.value = String(st.bpm);
    const ch = st.channels[st.channel];
    put(pat, `${ch.pattern + 1}`);
    // (the time signature: the step count of a bar changes with it; the box keeps its width, the digits theirs)
    const time = ch.time ? ` ${ch.time.beats}/${ch.time.unit}` : "";
    put(barV, st.bar === null ? `–/${st.bars}` : `${st.bar + 1}/${st.bars}·${(st.step ?? 0) + 1}`);
    attr(barBox, "title", st.bar === null ? `stopped${time}` : `bar ${st.bar + 1} of ${st.bars}, step ${(st.step ?? 0) + 1}${time}`);
    const song = st.transport & TR.SONG ? ` · §${st.section === null ? "–" : st.section + 1}/${st.sections}` : "";
    put(sc, `${st.scene + 1}${st.queued !== null ? `→${st.queued + 1}` : ""}${song}`);
    const bars = st.battery === null ? 3 : st.battery > 66 ? 3 : st.battery > 33 ? 2 : st.battery > 5 ? 1 : 0;
    cells.querySelectorAll("i").forEach((i, k) => i.classList.toggle("on", k < bars));
    cells.dataset.low = st.battery !== null && st.battery <= 5 ? "1" : "";
    put(pct, st.battery === null ? "" : `${st.battery}%`);
    usb.dataset.on = st.usbPower ? "1" : "";
    bolt.dataset.on = st.charging ? "1" : "";
    attr(batt, "aria-label", `Battery: ${st.battery === null ? "on USB power" : `${st.battery} %`}${st.charging ? ", charging" : ""}`);
  };
  ed.on((t, ids) => {
    if (t === "conn") draw();
    if (t === "state" || t === "conn" || (t === "values" && ids?.includes(ID_CLOCK)) || t === "params") drawState();
  });
  draw();
  drawState();
  return bar;
}
