// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// A small way to make elements, and a few drawings the editor shares.

type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;
type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") e.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") e.className = String(v);
    else if (v === true) e.setAttribute(k, "");
    else e.setAttribute(k, String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(typeof c === "object" ? c : String(c));
  return e;
}

const NS = "http://www.w3.org/2000/svg";
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...kids: Array<SVGElement | string>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  for (const c of kids) e.append(c);
  return e;
}

export const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T => root.querySelector(sel) as T;

/** a line-drawn icon by name */
export function icon(name: "play" | "stop" | "usb" | "bolt"): SVGSVGElement {
  const v = s("svg", { viewBox: "0 0 12 12", fill: "none", stroke: "currentColor", "stroke-width": 1.2, "aria-hidden": "true" });
  if (name === "play") v.append(s("path", { d: "M3 2 L10 6 L3 10 Z", "stroke-linejoin": "round" }));
  if (name === "stop") v.append(s("rect", { x: 2.5, y: 2.5, width: 7, height: 7 }));
  if (name === "usb") v.append(s("path", { d: "M6 1 V11 M6 11 L4.5 9.5 M3 4 V6 L6 8 M9 3 V5 L6 7", "stroke-linecap": "round" }));
  if (name === "bolt") v.append(s("path", { d: "M7 1 L3 7 H6 L5 11 L9 5 H6 Z", "stroke-linejoin": "round" }));
  return v;
}

export function download(name: string, data: Uint8Array | string, type = "application/octet-stream"): void {
  const blob = new Blob([typeof data === "string" ? data : (data as BlobPart)], { type });
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** files the person picks */
export function pickFiles(accept: string, multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const i = h("input", { type: "file", accept, multiple, class: "sr" });
    i.addEventListener("change", () => { resolve([...(i.files ?? [])]); i.remove(); });
    i.addEventListener("cancel", () => { resolve([]); i.remove(); });
    document.body.append(i);
    i.click();
  });
}

/** asks once before anything is written to the FM-1's flash: -> true to go on */
export function confirmWrite(title: string, text: string, go = "Write to the FM-1", extra?: HTMLElement): Promise<boolean> {
  return new Promise((resolve) => {
    const d = h("dialog", { "aria-labelledby": "dlg-t" },
      h("h2", { id: "dlg-t" }, title), h("p", {}, text), extra ?? null,
      h("div", { class: "row" },
        h("button", { class: "btn", type: "button", value: "no" }, "Cancel"),
        h("button", { class: "btn solid", type: "button", value: "yes" }, go)));
    d.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("button");
      if (b) { d.close(b.value); }
    });
    d.addEventListener("close", () => { resolve(d.returnValue === "yes"); d.remove(); });
    document.body.append(d);
    d.showModal();
  });
}

export const size = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(2)} MB`);
