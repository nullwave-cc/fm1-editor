// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The six channel strips (a row of six tabs on a narrow screen). A strip selects its channel on the FM-1 through
// FOCUS, so the FM-1's keys play what the editor shows. From 0x70 STATE: the engine, the sound's name, the level,
// muted and soloed (set here too with firmware that takes them: STATE ops 7, 8), the pattern and the voices sounding. The selected strip has a preset picker (0x73): the engine's
// factory sounds and the user slots in use, loaded as PRESETS on the FM-1 does, also while it plays.
import { CHANNELS, CHF, ENGINES, KIND, slotLabel } from "../protocol";
import { FACTORY } from "../lib/factory";
import { h } from "./dom";
import { runs } from "./needs";
import type { Editor } from "./editor";

/** the first nullwave firmware that takes mute and solo from the editor (0x70 STATE ops 7, 8) */
export const MUTE_SOLO_FIRMWARE = "0.1.5";

export function channels(ed: Editor): HTMLElement {
  let pickFor = "";                       // what the picker was filled for (channel, engine)
  const strips = Array.from({ length: CHANNELS }, (_, ch) => {
    // (the sound's name, big; then the engine, and the channel's own name when it has one)
    const nm = h("span", { class: "nm" }, "—");
    const eng = h("span", { class: "eng" }, "");
    const role = h("span", { class: "role" }, "");
    const pre = h("span", { class: "pre" }, eng, role);
    // (buttons when the FM-1 takes mute and solo from the editor, editor_cmds 70:3; else they only show them)
    const m = h("button", { type: "button", class: "msb", "data-act": "mute", "aria-label": `Mute channel ${ch + 1}`, "aria-pressed": "false" }, "M") as HTMLButtonElement;
    const s = h("button", { type: "button", class: "msb", "data-act": "solo", "aria-label": `Solo channel ${ch + 1}`, "aria-pressed": "false" }, "S") as HTMLButtonElement;
    m.addEventListener("click", (e) => { e.stopPropagation(); if (ed.canMuteSolo) ed.toggleMute(ch); else needsNewer(); });
    s.addEventListener("click", (e) => { e.stopPropagation(); if (ed.canMuteSolo) ed.toggleSolo(ch); else needsNewer(); });
    const info = h("span", { class: "info" }, "");
    const lvl = h("i");
    const sel = h("button", { class: "sel", type: "button", role: "tab", "aria-selected": "false", "aria-label": `Channel ${ch + 1}` },
      h("span", { class: "n" }, `CH ${ch + 1}`), nm);
    sel.addEventListener("click", () => ed.pickChannel(ch));
    const box = h("div", { class: "strip", style: `--c: var(--ch${ch})`, "data-ch": ch, "aria-selected": "false" },
      sel, h("span", { class: "ms" }, m, s), pre, info, h("span", { class: "meter", "aria-hidden": "true" }, lvl));
    return { box, sel, nm, eng, role, pre, m, s, info, lvl };
  });
  const pick = h("select", { class: "pick", "aria-label": "Preset", "data-testid": "preset-picker" });
  pick.addEventListener("change", () => {
    const [kind, engine, index] = pick.value.split(":").map(Number);
    if (Number.isFinite(index)) ed.loadPreset(ed.channel, kind, engine, index);
  });
  const note = h("p", { class: "note" });
  // (a click on M or S the FM-1 cannot take from here: said where the eye is, for a few seconds)
  let told = "", toldTimer: ReturnType<typeof setTimeout> | null = null;
  const needsNewer = () => {
    told = `Mute and solo from the editor need nullwave firmware ${MUTE_SOLO_FIRMWARE} or newer. M and S here show what the FM-1 has.`;
    if (toldTimer) clearTimeout(toldTimer);
    toldTimer = setTimeout(() => { told = ""; draw(); }, 6000);
    draw();
  };
  const box = h("nav", { class: "chans", role: "tablist", "aria-label": "Channels" }, ...strips.map((s) => s.box), note);

  const fillPicker = async () => {
    const st = ed.fm;
    if (!ed.views || !st || !ed.fm1) { pick.remove(); pickFor = ""; return; }
    const c = st.channels[ed.channel];
    const strip = strips[ed.channel].box;
    if (pick.parentElement !== strip) strip.append(pick);
    const key = `${ed.channel}:${c.engine}`;
    if (key !== pickFor) {
      pickFor = key;
      try {
        const [fac, { user, packs }] = await Promise.all([ed.factory(c.engine), ed.slotInfo()]);
        if (pickFor !== key) return;
        const used = user.filter((u) => u.used);
        pick.replaceChildren(h("option", { value: "", disabled: true }, "Preset…"),
          h("optgroup", { label: "Factory" }, ...fac.map((p) => h("option", { value: `${KIND.FACTORY}:${c.engine}:${p.index}` }, p.name))),
          ...(used.length ? [h("optgroup", { label: "User" }, ...used.map((u) => h("option", { value: `${KIND.USER}:${u.engine ?? 0}:${u.slot}` }, slotLabel(u, packs.get(u.slot), true))))] : []));
      } catch (e) { pickFor = ""; ed.fail("reading the presets", e); return; }
    }
    pick.value = `${KIND.FACTORY}:${c.engine}:${c.preset}`;
    if (pick.selectedIndex < 0) pick.value = "";
  };

  const draw = () => {
    const on = !!ed.fm1 && ed.canSound;
    const st = ed.fm;
    strips.forEach(({ box: b, sel, nm, eng, role: roleEl, pre, m, s, info, lvl }, ch) => {
      const selected = on && ch === ed.channel;
      b.setAttribute("aria-selected", String(selected));
      sel.setAttribute("aria-selected", String(selected));
      (sel as HTMLButtonElement).disabled = !on || (!ed.canFollow && ch !== ed.channel);
      const c = st?.channels[ch];
      // (each once: the channel's own name if it has one, the sound's name, the engine)
      const engine = on ? ed.engineName(ch) : "", name = on ? (ed.channelName(ch) ?? "").trim() : "";
      const e = engine ? ENGINES.indexOf(engine) : -1;
      const sound = on ? ((ch === ed.channel ? ed.names[ch] : null) ?? (c && e >= 0 ? FACTORY[e]?.[c.preset] : null) ?? "") : "";
      const role = name && !name.toUpperCase().startsWith(engine.toUpperCase()) && name.toUpperCase() !== sound.toUpperCase() ? name : "";
      nm.textContent = on ? sound || engine || "—" : "—";
      eng.textContent = on ? engine : "";
      roleEl.textContent = role ? ` · ${role}` : "";
      pre.hidden = !on;
      const muted = !!(c && c.flags & CHF.MUTED), soloed = !!(c && c.flags & CHF.SOLOED), can = ed.canMuteSolo;
      // (silent: muted, or another channel soloed and not this one: the strip dims, as the FM-1 plays it)
      const anySolo = !!st?.channels.some((x) => x.flags & CHF.SOLOED);
      b.dataset.silent = c && (muted || (anySolo && !soloed)) ? "1" : "";
      b.dataset.soloed = soloed ? "1" : "";
      m.dataset.on = muted ? "1" : "";
      s.dataset.on = soloed ? "1" : "";
      m.setAttribute("aria-pressed", String(muted));
      s.setAttribute("aria-pressed", String(soloed));
      m.classList.toggle("ind", !can);
      s.classList.toggle("ind", !can);
      m.setAttribute("aria-disabled", String(!can));
      s.setAttribute("aria-disabled", String(!can));
      const key = ch === ed.channel ? " (key M)" : "", skey = ch === ed.channel ? " (key S)" : "";
      m.title = can ? (muted ? `Muted: click to unmute${key}` : `Mute channel ${ch + 1}${key}`) : muted ? "Muted on the FM-1" : `Not muted. Muting from the editor needs nullwave firmware ${MUTE_SOLO_FIRMWARE} or newer`;
      s.title = can ? (soloed ? `Soloed: click to unsolo${skey}` : `Solo channel ${ch + 1}${skey}`) : soloed ? "Soloed on the FM-1" : `Not soloed. Soloing from the editor needs nullwave firmware ${MUTE_SOLO_FIRMWARE} or newer`;
      b.dataset.muted = c && c.flags & CHF.MUTED ? "1" : "";
      info.textContent = c ? `P${c.pattern + 1} · ${c.bars} bar${c.bars > 1 ? "s" : ""}${c.voices ? ` · ${c.voices} v` : ""}${c.flags & CHF.HOLD ? " · HOLD" : ""}` : "";
      lvl.style.width = c ? `${Math.round((c.level / 127) * 100)}%` : "0";
      lvl.dataset.heard = c && c.flags & CHF.HEARD && c.voices ? "1" : "";
      b.title = c ? `level ${c.level}` : "";
    });
    note.textContent = told && ed.fm1 ? told
      : !ed.fm1 ? "Connect to see the channels."
      : ed.others ? "Another editor tab is connected to an FM-1 in this browser: the two pick channels over each other. Close the other one."
      : !ed.canSound ? "This firmware has no nullwave sound editing."
      : !ed.views ? `This FM-1 runs ${runs(ed)}: level, mute, solo and presets here need the newer firmware (editor=nullwave/3).`
      : !ed.canFollow ? "The follow is off (Settings): the editor shows the FM-1's selected channel."
      : "";
    note.hidden = !note.textContent;
    note.classList.toggle("warn", !!ed.fm1 && (ed.others > 0 || !!told));
    fillPicker();
  };
  ed.on((t) => { if (t === "presets") pickFor = ""; if (t === "channel" || t === "presets" || t === "conn" || t === "settings" || t === "params" || t === "state") draw(); });
  // M and S: the selected channel's mute and solo, from anywhere but a field being typed in
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || !ed.canMuteSolo) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.closest("input, select, textarea, [contenteditable], [role=slider], [role=gridcell], .knob") || t.isContentEditable)) return;
    const k = e.key.toLowerCase();
    if (k === "m") { e.preventDefault(); ed.toggleMute(ed.channel); }
    else if (k === "s") { e.preventDefault(); ed.toggleSolo(ed.channel); }
  });
  draw();
  return box;
}
