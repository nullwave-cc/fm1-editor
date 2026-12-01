// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The page: top bar, channels on the left, the selected channel's work in the middle (Sound, Library, Pattern, Song,
// FM-1), the log line at the bottom. Without an FM-1 one welcome stands in for Sound, Pattern and Song; the Library
// still browses its sounds and the FM-1 tab keeps the editor's own settings.
import { h } from "./dom";
import { channels } from "./channels";
import { Editor, type Tab } from "./editor";
import { library } from "./library";
import { pattern } from "./pattern";
import { device } from "./device";
import { EMULATOR_URL, onboarding } from "./needs";
import { song } from "./song";
import { sound } from "./sound";
import { topbar } from "./topbar";
import { loadOffered } from "./update";

const TABS: Array<[Tab, string]> = [["sound", "Sound"], ["library", "Library"], ["pattern", "Pattern"], ["song", "Song"], ["device", "FM-1"]];
/** the tabs that need an FM-1: without one, the welcome */
const NEEDS_FM1 = new Set<Tab>(["sound", "pattern", "song"]);

function logline(ed: Editor): HTMLElement {
  const t = h("span", { class: "t" }), m = h("span", { class: "m", "data-testid": "log" }, "ready");
  const list = h("div", { class: "loglist", hidden: true, role: "log", "aria-label": "Log" });
  const bar = h("footer", { class: "log", role: "status", "aria-live": "polite", title: "The log: click for the last lines" }, t, m);
  bar.addEventListener("click", () => {
    list.hidden = !list.hidden;
    if (!list.hidden) list.replaceChildren(...ed.logs.slice(-60).map((l) => h("div", { class: l.err ? "err" : "" }, h("span", {}, l.at.toLocaleTimeString()), l.text)));
  });
  ed.on((k) => {
    if (k !== "log") return;
    const l = ed.logs[ed.logs.length - 1];
    t.textContent = l.at.toLocaleTimeString();
    m.textContent = l.text;
    bar.classList.toggle("err", l.err);
    if (!list.hidden) list.append(h("div", { class: l.err ? "err" : "" }, h("span", {}, l.at.toLocaleTimeString()), l.text));
  });
  document.body.append(list);
  return bar;
}

export function mount(root: HTMLElement): Editor {
  const ed = new Editor();
  const panels: Record<Tab, HTMLElement> = {
    sound: sound(ed), pattern: pattern(ed), song: song(ed), library: library(ed), device: device(ed),
  };
  const hello = h("div", { class: "panel hellopanel", hidden: true }, onboarding(ed, "Shape, play and keep the FM-1's sounds from here.",
    "Every knob of the selected channel live both ways, its patterns and its song, and a library of sounds to load, keep in user slots or gather into packs of your own. The Library and the FM-1 tab work without one too."));
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Views" }, ...TABS.map(([k, label]) =>
    h("button", { type: "button", role: "tab", id: `tab-${k}`, "aria-controls": `panel-${k}`, "aria-selected": String(k === ed.tab), onclick: () => ed.setTab(k) }, label)));
  // no FM-1 answered a Connect: said where every tab shows it, with the emulator a click away; the editor connects by
  // itself once one answers
  const emuOnly = new URLSearchParams(location.search).has("emulator");
  const wait = h("div", { class: "waitbar", role: "status", "data-testid": "wait-emulator", hidden: true },
    h("span", { class: "dotw", "aria-hidden": "true" }),
    h("span", { class: "t" }, emuOnly ? "No emulator answered. Open the emulator and switch it on (the button in its middle): the editor connects by itself as soon as it does."
      : "No FM-1 answered. Plug it in by USB, or open the emulator and switch it on: the editor connects by itself as soon as one answers."),
    h("a", { class: "btn small solid", href: EMULATOR_URL, target: "fm1-emulator", rel: "noopener", "data-act": "open-emulator" }, "Open the emulator"));
  ed.on((t) => { if (t === "conn") wait.hidden = !(ed.waiting && !ed.fm1); });
  const work = h("main", { class: "work" }, tabs, wait, hello, ...TABS.map(([k]) => {
    const p = h("div", { class: `panel p-${k}`, role: "tabpanel", id: `panel-${k}`, "aria-labelledby": `tab-${k}`, hidden: k !== ed.tab }, panels[k]);
    return p;
  }));
  root.replaceChildren(topbar(ed), h("div", { class: "main" }, channels(ed), work), logline(ed));
  const show = () => {
    const welcome = !ed.fm1 && NEEDS_FM1.has(ed.tab);
    hello.hidden = !welcome;
    for (const [k] of TABS) {
      document.getElementById(`tab-${k}`)!.setAttribute("aria-selected", String(k === ed.tab));
      document.getElementById(`panel-${k}`)!.hidden = k !== ed.tab || welcome;
    }
  };
  ed.on((t) => { if (t === "tab" || t === "conn") show(); });
  show();
  addEventListener("pagehide", () => ed.disconnect(false));
  void loadOffered().then((o) => ed.setOffered(o));
  return ed;
}
