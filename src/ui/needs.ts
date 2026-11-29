// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// "Needs firmware": said plainly, naming what the connected FM-1 runs (0x60) and what the part needs, with the
// emulator one click away to try it now.
import { EDITOR_VERSION, VIEW_NAMES } from "../protocol";
import { h } from "./dom";
import type { Editor } from "./editor";
import { updateNote } from "./update";

// Absolute: the emulator is a sibling site path (/fm1/emulator/), not under the editor's base. The dev server serves
// it at the same path. VITE_EMULATOR_URL overrides it at build time.
export const EMULATOR_URL: string = import.meta.env.VITE_EMULATOR_URL || "/fm1/emulator/";

export function runs(ed: Editor): string {
  const c = ed.cap;
  if (!c) return "";
  return `${c.name} ${c.appVersion}${c.extras.editor ? ` (editor=${c.extras.editor})` : " (no editor tag)"}`;
}

/** what: the part, as a sentence's subject ("Editing patterns"); cmds: the nullwave commands it needs */
export function needsFirmware(ed: Editor, what: string, cmds: number[]): HTMLElement {
  const fw = runs(ed);
  const list = cmds.map((c) => VIEW_NAMES[c] ?? `0x${c.toString(16)}`).join(", ");
  return h("div", { class: "needs", "data-testid": "needs-firmware" },
    h("div", { class: "kicker" }, "Needs ", h("b", {}, `newer firmware (editor=nullwave/${EDITOR_VERSION})`)),
    updateNote(ed),
    h("p", {}, fw ? `This FM-1 runs ${fw}. ` : "", `${what} needs the newer nullwave firmware, editor=nullwave/${EDITOR_VERSION}: ${list}.`),
    h("p", {}, "Install the newer build on the FM-1 with the installer, or try it now in the browser: ",
      h("a", { href: EMULATOR_URL, target: "_blank", rel: "noopener" }, "open the emulator"),
      ", switch it on, then Disconnect here and Connect again (with both there, the editor picks the FM-1 over USB first: add ?emulator to this page's address to use the emulator only)."),
    ed.canSound ? h("p", {}, "Sounds still edit live with this firmware: the Sound tab.") : "");
}

/** the first thing a tab shows without an FM-1: what it does, and the two ways in */
export function onboarding(ed: Editor, title: string, what: string): HTMLElement {
  return h("div", { class: "hello", "data-testid": "onboarding" },
    h("div", { class: "kicker" }, "nullwave fm1 · ", h("b", {}, "editor")),
    h("h2", {}, title),
    h("p", { class: "lead" }, what),
    h("div", { class: "row ways" },
      h("button", { class: "btn solid", type: "button", "data-act": "hello-connect", onclick: () => ed.connect() }, "Connect your FM-1"),
      h("a", { class: "btn", href: EMULATOR_URL, target: "_blank", rel: "noopener", "data-act": "hello-emulator" }, "Try the emulator")),
    h("ol", { class: "steps" },
      h("li", {}, "Plug the FM-1 in by USB, running nullwave. Chrome, Edge, Brave or Opera (they have Web MIDI); allow MIDI when the browser asks."),
      h("li", {}, "No FM-1 at hand? Open the emulator, switch it on, come back here and press Connect."),
      h("li", {}, "Nothing is written to the FM-1 without asking you first.")));
}
