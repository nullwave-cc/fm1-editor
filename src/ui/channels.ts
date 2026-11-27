// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The six channel strips (a row of six tabs on a narrow screen). A strip selects its channel on the FM-1 through
// FOCUS, so the FM-1's keys play what the editor shows. From 0x70 STATE: the engine, the sound's name, the level,
// muted and soloed, the pattern and the voices sounding. The selected strip has a preset picker (0x73): the engine's
// factory sounds and the user slots in use, loaded as PRESETS on the FM-1 does, also while it plays.
import { CHANNELS, CHF, KIND } from "../protocol";
import { h } from "./dom";
import { runs } from "./needs";
import type { Editor } from "./editor";

export function channels(ed: Editor): HTMLElement {
  let pickFor = "";                       // what the picker was filled for (channel, engine)
  const strips = Array.from({ length: CHANNELS }, (_, ch) => {
    const eng = h("span", { class: "eng" }, "—");
    const pre = h("span", { class: "pre" }, " ");
    const m = h("span", { title: "Muted" }, "M"), s = h("span", { title: "Soloed" }, "S");
    const info = h("span", { class: "info" }, "");
    const lvl = h("i");
    const sel = h("button", { class: "sel", type: "button", role: "tab", "aria-selected": "false", "aria-label": `Channel ${ch + 1}` },
      h("span", { class: "n" }, `CH ${ch + 1}`), eng);
    sel.addEventListener("click", () => { if (ed.channel !== ch || !ed.following) ed.loadChannel(ch, { focus: true }); });
    const box = h("div", { class: "strip", style: `--c: var(--ch${ch})`, "data-ch": ch, "aria-selected": "false" },
      sel, h("span", { class: "ms" }, m, s), pre, info, h("span", { class: "meter", "aria-hidden": "true" }, lvl));
    return { box, sel, eng, pre, m, s, info, lvl };
  });
  const pick = h("select", { class: "pick", "aria-label": "Preset", "data-testid": "preset-picker" });
  pick.addEventListener("change", () => {
    const [kind, engine, index] = pick.value.split(":").map(Number);
    if (Number.isFinite(index)) ed.loadPreset(ed.channel, kind, engine, index);
  });
  const note = h("p", { class: "note" });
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
        const [fac, user] = await Promise.all([ed.factory(c.engine), ed.fm1.views.user(0, 16).then(async (a) => [...a, ...(await ed.fm1!.views.user(16, 16))])]);
        if (pickFor !== key) return;
        const used = user.filter((u) => u.used);
        pick.replaceChildren(h("option", { value: "", disabled: true }, "Preset…"),
          h("optgroup", { label: "Factory" }, ...fac.map((p) => h("option", { value: `${KIND.FACTORY}:${c.engine}:${p.index}` }, p.name))),
          ...(used.length ? [h("optgroup", { label: "User" }, ...used.map((u) => h("option", { value: `${KIND.USER}:${u.engine ?? 0}:${u.slot}` }, `U${u.slot + 1} ${u.name}`)))] : []));
      } catch (e) { pickFor = ""; ed.fail("reading the presets", e); return; }
    }
    pick.value = `${KIND.FACTORY}:${c.engine}:${c.preset}`;
    if (pick.selectedIndex < 0) pick.value = "";
  };

  const draw = () => {
    const on = !!ed.fm1 && ed.canSound;
    const st = ed.fm;
    strips.forEach(({ box: b, sel, eng, pre, m, s, info, lvl }, ch) => {
      const selected = on && ch === ed.channel;
      b.setAttribute("aria-selected", String(selected));
      sel.setAttribute("aria-selected", String(selected));
      (sel as HTMLButtonElement).disabled = !on || (!ed.canFollow && ch !== ed.channel);
      eng.textContent = on ? ed.engineName(ch) || "—" : "—";
      pre.textContent = on ? ed.channelName(ch) ?? " " : " ";
      const c = st?.channels[ch];
      m.dataset.on = c && c.flags & CHF.MUTED ? "1" : "";
      s.dataset.on = c && c.flags & CHF.SOLOED ? "1" : "";
      b.dataset.muted = c && c.flags & CHF.MUTED ? "1" : "";
      info.textContent = c ? `P${c.pattern + 1} · ${c.bars} bar${c.bars > 1 ? "s" : ""}${c.voices ? ` · ${c.voices} v` : ""}${c.flags & CHF.HOLD ? " · HOLD" : ""}` : "";
      lvl.style.width = c ? `${Math.round((c.level / 127) * 100)}%` : "0";
      lvl.dataset.heard = c && c.flags & CHF.HEARD && c.voices ? "1" : "";
      b.title = c ? `level ${c.level}` : "";
    });
    note.textContent = !ed.fm1 ? "Connect to see the channels."
      : !ed.canSound ? "This firmware has no nullwave sound editing."
      : !ed.views ? `This FM-1 runs ${runs(ed)}: level, mute, solo and presets here need the newer firmware (editor=nullwave/3).`
      : !ed.canFollow ? "The follow is off (Settings): the editor shows the FM-1's selected channel."
      : "";
    note.hidden = !note.textContent;
    fillPicker();
  };
  ed.on((t) => { if (t === "channel" || t === "conn" || t === "settings" || t === "params" || t === "state") draw(); });
  draw();
  return box;
}
