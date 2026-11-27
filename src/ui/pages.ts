// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Settings tab: the editor's own settings, the FM-1's own (its global parameters, 0xF000 on: key, MIDI and
// clock, built from their descriptions and live both ways), and what this FM-1 is and has.
import { CMD, EDITOR_VERSION, type Param } from "../protocol";
import { knob } from "./knob";
import { h } from "./dom";
import { needsFirmware } from "./needs";
import type { Editor } from "./editor";
import { updateNote } from "./update";

export function settings(ed: Editor): HTMLElement {
  const root = h("section", { "aria-label": "Settings" });
  let updaters = new Map<number, (v: number) => void>();
  const GROUPS: Array<[string, string, string]> = [
    ["key", "Key", "The keys' scale and chord. A change lets go of the notes held."],
    ["midi", "MIDI", "Each channel's MIDI channel (in and out; two never share one), what comes in and what goes out."],
    ["clock", "Clock", "Where the tempo comes from, the clock out, and when a launched scene starts."],
  ];
  const control = (p: Param): HTMLElement => {
    const v = ed.values.get(p.id) ?? p.def;
    const box = h("div", { class: "ctl", "data-id": p.id, "data-name": p.name, "data-value": v });
    if (p.type === "enum") {
      const sel = h("select", { "aria-label": p.name, "data-id": p.id }, ...p.labels.map((l, i) => h("option", { value: p.min + i }, l)));
      sel.value = String(v);
      sel.disabled = p.readonly;
      sel.addEventListener("change", () => ed.set(p.id, Number(sel.value)));
      box.append(sel, h("span", { class: "lbl" }, p.name));
      updaters.set(p.id, (nv) => { sel.value = String(nv); box.dataset.value = String(nv); });
    } else {
      const out = h("span", { class: "val" }, `${v}${p.unit ? ` ${p.unit}` : ""}`);
      const kb = knob({ min: p.min, max: p.max, value: v, label: p.name, readonly: p.readonly,
        onchange: (x) => { out.textContent = `${x}${p.unit ? ` ${p.unit}` : ""}`; ed.set(p.id, x); } });
      box.append(kb.el, h("span", { class: "lbl" }, p.name), out);
      updaters.set(p.id, (nv) => { kb.update(nv); out.textContent = `${nv}${p.unit ? ` ${p.unit}` : ""}`; box.dataset.value = String(nv); });
    }
    return box;
  };
  const globalsPanel = (): HTMLElement[] => {
    const gs = ed.globals;
    if (!ed.fm1) return [h("h3", {}, "The FM-1's settings"), h("p", {}, "Not connected.")];
    if (!gs.length) return [h("h3", {}, "The FM-1's settings"),
      needsFirmware(ed, "Setting the key, MIDI channels and clock", [CMD.STATE])];
    const out: HTMLElement[] = [];
    for (const [g, title, text] of GROUPS) {
      const ps = gs.filter((p) => p.group === g);
      if (!ps.length) continue;
      out.push(h("h3", {}, `The FM-1's settings · ${title}`), h("p", { class: "hint", style: "margin:0 0 8px" }, text),
        h("div", { class: "ctls", "data-group": g }, ...ps.map(control)));
    }
    const other = gs.filter((p) => !GROUPS.some(([g]) => g === p.group));
    if (other.length) out.push(h("h3", {}, "The FM-1's settings · more"), h("div", { class: "ctls" }, ...other.map(control)));
    if (ed.fm) out.push(h("p", { class: "hint" }, `Tempo ${ed.fm.bpm} BPM: set it in the top bar${ed.clockInt ? "" : " once CLOCK is INT (now the clock comes from outside)"}.`));
    return out;
  };
  const render = () => {
    updaters = new Map();
    const follow = h("input", { type: "checkbox", id: "set-follow", checked: ed.settings.follow });
    follow.addEventListener("change", () => ed.setSettings({ follow: follow.checked }));
    const every = h("input", { type: "checkbox", id: "set-every", checked: ed.settings.everyPort });
    every.addEventListener("change", () => ed.setSettings({ everyPort: every.checked }));
    const c = ed.cap;
    root.replaceChildren(
      h("h2", {}, "Settings"),
      h("h3", {}, "The editor"),
      h("label", { class: "opt", for: "set-follow" }, follow, "The FM-1 follows the editor: its knobs set the panel open here, its keys play the channel shown (FOCUS)"),
      h("label", { class: "opt", for: "set-every", style: "margin-top:10px" }, every, "When no FM-1 is found by name, ask every MIDI port (other gear gets three short SysEx it ignores)"),
      ...globalsPanel(),
      h("h3", {}, "This FM-1"),
      updateNote(ed),
      c ? h("dl", { class: "facts", "data-testid": "facts" },
        h("dt", {}, "firmware"), h("dd", {}, `${c.name} ${c.appVersion}`),
        h("dt", {}, "unit"), h("dd", {}, c.identity),
        h("dt", {}, "editor"), h("dd", {}, c.extras.editor || "none", ed.fm1?.support?.why ? ` · ${ed.fm1.support.why}` : ""),
        h("dt", {}, "connection"), h("dd", {}, ed.pair?.kind === "emulator" ? "the emulator, in another tab" : `USB, ${ed.pair?.name ?? ""}`),
        h("dt", {}, "services"), h("dd", {}, c.services.join(", ") || "none"),
        h("dt", {}, "commands"), h("dd", {}, Object.entries(c.commands).map(([k, v]) => `0x${Number(k).toString(16)} v${v}`).join(", ") || "—"),
        h("dt", {}, "files"), h("dd", {}, String(c.files)),
        h("dt", {}, "parameters"), h("dd", {}, String(c.params)),
        h("dt", {}, "chunks"), h("dd", {}, `read ${c.readMax} B, write ${c.writeMax} B`))
        : h("p", {}, "Not connected."),
      h("h3", {}, "About"),
      h("dl", { class: "facts", "data-testid": "about" },
        h("dt", {}, "editor"), h("dd", {}, __EDITOR_VERSION__),
        h("dt", {}, "built for"), h("dd", {}, `nullwave ${__FW_VERSION__} (editor=nullwave/${EDITOR_VERSION})`),
        ...(ed.offered ? [h("dt", {}, "nullwave.cc has"), h("dd", {}, `nullwave ${ed.offered.fm1}`)] : [])),
      h("p", {}, "The ", h("b", { class: "nb" }, "nullwave"), " editor speaks fm1-base's companion services and nullwave's own commands, as ",
        h("a", { href: "https://github.com/nullwave-cc/fm1/blob/main/docs/EDITOR-PROTOCOL.md" }, "docs/EDITOR-PROTOCOL.md"),
        " describes them. It never sends a firmware update: the installer does that. MPL-2.0."));
  };
  ed.on((t, ids) => {
    if (t === "conn" || t === "settings" || t === "params" || t === "versions") render();
    if (t === "values" && ids) for (const id of ids) { const v = ed.values.get(id); if (v !== undefined) updaters.get(id)?.(v); }
  });
  render();
  return root;
}
