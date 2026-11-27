// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The page: top bar, channels on the left, the selected channel's work in the middle (Sound, Pattern, Song, Library,
// Settings), the log line at the bottom.
import { h } from "./dom";
import { channels } from "./channels";
import { Editor, type Tab } from "./editor";
import { library } from "./library";
import { pattern } from "./pattern";
import { settings } from "./pages";
import { song } from "./song";
import { sound } from "./sound";
import { topbar } from "./topbar";
import { loadOffered } from "./update";

const TABS: Array<[Tab, string]> = [["sound", "Sound"], ["pattern", "Pattern"], ["song", "Song"], ["library", "Library"], ["settings", "Settings"]];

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
    sound: sound(ed), pattern: pattern(ed), song: song(ed), library: library(ed), settings: settings(ed),
  };
  const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": "Views" }, ...TABS.map(([k, label]) =>
    h("button", { type: "button", role: "tab", id: `tab-${k}`, "aria-controls": `panel-${k}`, "aria-selected": String(k === ed.tab), onclick: () => ed.setTab(k) }, label)));
  const work = h("main", { class: "work" }, tabs, ...TABS.map(([k]) => {
    const p = h("div", { class: "panel", role: "tabpanel", id: `panel-${k}`, "aria-labelledby": `tab-${k}`, hidden: k !== ed.tab }, panels[k]);
    return p;
  }));
  root.replaceChildren(topbar(ed), h("div", { class: "main" }, channels(ed), work), logline(ed));
  ed.on((t) => {
    if (t !== "tab") return;
    for (const [k] of TABS) {
      document.getElementById(`tab-${k}`)!.setAttribute("aria-selected", String(k === ed.tab));
      document.getElementById(`panel-${k}`)!.hidden = k !== ed.tab;
    }
  });
  addEventListener("pagehide", () => ed.disconnect(false));
  void loadOffered().then((o) => ed.setOffered(o));
  return ed;
}
