// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The FM-1 tab: what belongs to the FM-1 itself and to the editor, one part at a time from a list on the left.
// Settings (the FM-1's global parameters, 0xF000 on: key, MIDI and clock, built from their descriptions and live both
// ways), backup and restore (everything in one zip, put back from one: only what changed), the files by kind
// (download, upload, delete), the diagnostics (the read-only counters), the editor's own settings, and about (what
// this FM-1 is and has, and the editor). Everything that writes the FM-1's flash asks once first.
import { CMD, EDITOR_VERSION, F_DELETE, F_READ, F_WRITE, KINDS, makeBackup, NEVER_WRITE, planRestore, readable, type FileInfo, type Param } from "../protocol";
import { confirmWrite, download, h, pickFiles, size } from "./dom";
import type { Editor } from "./editor";
import { knob } from "./knob";
import { needsFirmware } from "./needs";
import { openers } from "./open";
import { updateNote } from "./update";

type Part = "settings" | "backup" | "files" | "diagnostics" | "editor" | "about";
const PARTS: Array<[Part, string]> = [["settings", "Settings"], ["backup", "Backup and restore"], ["files", "Files"], ["diagnostics", "Diagnostics"], ["editor", "Editor"], ["about", "About"]];
const PART_KEY = "nullwave-editor-device-part";
const GROUPS: Array<[string, string, string]> = [
  ["key", "Key", "The keys' scale and chord. A change lets go of the notes held."],
  ["midi", "MIDI", "Each channel's MIDI channel (in and out; two never share one), what comes in and what goes out."],
  ["clock", "Clock", "Where the tempo comes from, the clock out, and when a launched scene starts."],
];
const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");

export function device(ed: Editor): HTMLElement {
  const root = h("section", { class: "device", "aria-label": "FM-1" });
  let part: Part = (() => { try { const v = localStorage.getItem(PART_KEY) as Part | null; return v && PARTS.some(([k]) => k === v) ? v : "settings"; } catch { return "settings"; } })();
  let updaters = new Map<number, (v: number) => void>();
  let working = false;
  const prog = h("progress", { max: 1, value: 0, hidden: true });
  const only = h("input", { type: "checkbox", checked: true, id: "only-changed" });

  const busy = async (what: string, fn: (p: (d: number, t: number) => void) => Promise<void>) => {
    if (working) return;
    working = true;
    prog.hidden = false; prog.value = 0;
    root.querySelectorAll(".dmain button").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try { await fn((d, t) => { prog.value = t ? d / t : 0; }); } catch (e) { ed.fail(what, e); }
    finally { working = false; prog.hidden = true; render(); }
  };

  // ------------------------------------------------------------ settings: the FM-1's globals
  const control = (p: Param): HTMLElement => {
    const v = ed.values.get(p.id) ?? p.def;
    const box = h("div", { class: "ctl frow", "data-id": p.id, "data-name": p.name, "data-value": v });
    if (p.type === "enum") {
      const sel = h("select", { "aria-label": p.name, "data-id": p.id }, ...p.labels.map((l, i) => h("option", { value: p.min + i }, l)));
      sel.value = String(v);
      sel.disabled = p.readonly;
      sel.addEventListener("change", () => ed.set(p.id, Number(sel.value)));
      box.append(h("span", { class: "lbl" }, p.name), sel);
      updaters.set(p.id, (nv) => { sel.value = String(nv); box.dataset.value = String(nv); });
    } else {
      const out = h("span", { class: "val" }, `${v}${p.unit ? ` ${p.unit}` : ""}`);
      const kb = knob({ min: p.min, max: p.max, value: v, label: p.name, readonly: p.readonly,
        onchange: (x) => { out.textContent = `${x}${p.unit ? ` ${p.unit}` : ""}`; ed.set(p.id, x); } });
      box.append(h("span", { class: "lbl" }, p.name), h("span", { class: "kv" }, kb.el, out));
      updaters.set(p.id, (nv) => { kb.update(nv); out.textContent = `${nv}${p.unit ? ` ${p.unit}` : ""}`; box.dataset.value = String(nv); });
    }
    return box;
  };
  const settingsPart = (): HTMLElement[] => {
    const gs = ed.globals.filter((p) => !p.readonly);
    if (!ed.fm1) return [h("p", { class: "lead" }, "Connect an FM-1 to set its key, MIDI and clock.")];
    if (!ed.globals.length) return [needsFirmware(ed, "Setting the key, MIDI channels and clock", [CMD.STATE])];
    const cards = GROUPS.map(([g, title, text]) => {
      const ps = gs.filter((p) => p.group === g);
      if (!ps.length) return "";
      return h("section", { class: "card", "data-group": g }, h("h3", {}, title), h("p", { class: "hint" }, text),
        ...ps.map(control),
        g === "clock" && ed.fm ? h("div", { class: "ctl frow" }, h("span", { class: "lbl" }, "TEMPO"),
          h("span", { class: "note" }, `${ed.fm.bpm} BPM · ${ed.clockInt ? "set it in the top bar" : "from outside (CLOCK)"}`)) : "");
    });
    const other = gs.filter((p) => !GROUPS.some(([g]) => g === p.group));
    return [h("div", { class: "cards" }, ...cards, other.length ? h("section", { class: "card" }, h("h3", {}, "More"), ...other.map(control)) : "")];
  };

  // ------------------------------------------------------------ backup and restore
  const backupAll = () => busy("backing up", async (p) => {
    const files = ed.files.filter(readable);
    const got: Array<{ info: FileInfo; data: Uint8Array }> = [];
    const total = files.reduce((t, f) => t + f.size, 0);
    let done = 0;
    for (const f of files) {
      got.push({ info: f, data: await ed.fm1!.files.read(f.index, (d) => p(done + d, total)) });
      done += f.size;
    }
    const z = makeBackup(ed.cap!, got);
    download(`${ed.cap!.name}-${ed.cap!.identity}-${stamp()}.zip`, z, "application/zip");
    ed.log(`backed up ${got.length} files (${size(z.length)})`);
  });
  const restore = async (file: File) => {
    if (!ed.fm1) { ed.log("restore: connect the FM-1 first", true); return; }
    if (!ed.files.length) await ed.refreshFiles();
    busy("restoring", async (p) => {
      const plan = await planRestore(new Uint8Array(await file.arrayBuffer()), ed.files, only.checked, (i) => ed.fm1!.files.sum(i));
      for (const s of plan.skip) if (s.why !== "the same") ed.log(`restore: ${s.name} left out: ${s.why}`);
      if (!plan.send.length) { ed.log(`restore: nothing to send (${plan.skip.length} the same or left out)`); return; }
      const names = plan.send.map((s) => s.name).join(", ");
      const ok = await confirmWrite("Restore from the backup?", `${plan.send.length} file${plan.send.length > 1 ? "s" : ""} go back to the FM-1: ${names}. Each takes the place of the one there now.`);
      if (!ok) return;
      const total = plan.send.reduce((t, s) => t + s.data.length, 0);
      let done = 0;
      for (const s of plan.send) {
        await ed.fm1!.files.write(s.file!.index, s.data, (d) => p(done + d, total));
        done += s.data.length;
        ed.log(`restored ${s.name}`);
      }
      await ed.refreshFiles();
    });
  };
  openers.backup = async (f: File) => { part = "backup"; render(); await restore(f); };
  const backupPart = (): HTMLElement[] => {
    if (!ed.fm1) return [h("p", { class: "lead" }, "Connect an FM-1 to back it up or put a backup back.")];
    return [h("p", { class: "lead" }, `Everything ${ed.cap?.name ?? "the FM-1"} keeps, its songs, presets, user slots and settings, in one zip; put back from one, only what changed. A write counts only once the FM-1 has checked it whole; a write cut short goes on where it stopped.`),
      h("div", { class: "row", style: "margin-top:16px" },
        h("button", { class: "btn small solid", type: "button", "data-act": "backup", onclick: backupAll, disabled: !ed.files.some(readable) }, "Back up everything"),
        h("button", { class: "btn small", type: "button", "data-act": "restore", onclick: async () => { const [f] = await pickFiles(".zip,application/zip"); if (f) await restore(f); } }, "Restore from a backup"),
        h("label", { class: "opt", for: "only-changed" }, only, "Send only what changed")),
      h("p", { class: "hint" }, "A backup zip opened with Open file (top right) comes here too."),
      prog];
  };

  // ------------------------------------------------------------ files
  const fileRow = (f: FileInfo) => {
    const acts = h("div", { class: "row" });
    if (f.flags & F_READ && f.size)
      acts.append(h("button", { class: "btn small", type: "button", "data-act": "download", onclick: () => busy(`reading ${f.name}`, async (p) => {
        const data = await ed.fm1!.files.read(f.index, p);
        download(`${f.name}.bin`, data);
        ed.log(`downloaded ${f.name} (${size(data.length)})`);
      }) }, "Download"));
    if (f.flags & F_WRITE && !NEVER_WRITE.has(f.name))
      acts.append(h("button", { class: "btn small", type: "button", "data-act": "upload", onclick: async () => {
        const [file] = await pickFiles("*/*");
        if (!file) return;
        const data = new Uint8Array(await file.arrayBuffer());
        if (data.length > f.room) { ed.log(`${file.name} is ${size(data.length)}: ${f.name} has room for ${size(f.room)}`, true); return; }
        if (!(await confirmWrite(`Replace ${f.name}?`, `${file.name} (${size(data.length)}) takes the place of the FM-1's ${f.name}. The FM-1 keeps the old one until the new one has arrived whole and checked.`))) return;
        busy(`writing ${f.name}`, async (p) => {
          const r = await ed.fm1!.files.write(f.index, data, p);
          ed.log(`wrote ${f.name} (${size(data.length)})${r ? `, resumed at ${r}` : ""}`);
          await ed.refreshFiles();
        });
      } }, "Upload"));
    if (f.flags & F_DELETE)
      acts.append(h("button", { class: "btn small warn", type: "button", "data-act": "delete", onclick: async () => {
        if (!(await confirmWrite(`Empty ${f.name}?`, `The FM-1's ${f.name} is emptied, as at a first start. This can't be undone unless you have a backup.`, "Empty it"))) return;
        busy(`deleting ${f.name}`, async () => { await ed.fm1!.files.remove(f.index); ed.log(`emptied ${f.name}`); await ed.refreshFiles(); });
      } }, "Delete"));
    if (NEVER_WRITE.has(f.name)) acts.append(h("span", { class: "pill", title: "Writing it erases the FM-1: do it on the FM-1 (SETTINGS → SYSTEM)" }, "on the FM-1 only"));
    return h("tr", { "data-file": f.name },
      h("td", { class: "name" }, f.name), h("td", { class: "m kindcol" }, KINDS[f.kindId] ?? f.kind), h("td", { class: "num size" }, f.size ? size(f.size) : "empty"),
      h("td", { class: "acts" }, acts));
  };
  const filesPart = (): HTMLElement[] => {
    if (!ed.fm1) return [h("p", { class: "lead" }, "Connect an FM-1 to see its files.")];
    const kinds = [...new Set(ed.files.map((f) => f.kindId))].sort((a, b) => a - b);
    const files = kinds.flatMap((k) => ed.files.filter((f) => f.kindId === k));
    return [h("div", { class: "row" }, h("span", { class: "hint", style: "margin:0" }, `The files ${ed.cap?.name ?? "the FM-1"} gives, by kind.`), h("span", { class: "grow" }),
      h("button", { class: "btn small", type: "button", "data-act": "refresh", onclick: () => ed.refreshFiles() }, "Read again")),
      files.length ? h("table", { class: "tbl files" }, h("thead", {}, h("tr", {}, h("th", {}, "File"), h("th", { class: "kindcol" }, "Kind"), h("th", { class: "size" }, "Size"), h("th", {}, ""))),
        h("tbody", {}, ...files.map(fileRow))) : h("p", { style: "margin-top:12px" }, "This FM-1 lists no files."),
      prog];
  };

  // ------------------------------------------------------------ diagnostics, the editor, about
  const diagPart = (): HTMLElement[] => {
    if (!ed.fm1) return [h("p", { class: "lead" }, "Connect an FM-1 to see how it is doing.")];
    const ro = ed.globals.filter((p) => p.readonly);
    if (!ro.length) return [h("p", { class: "lead" }, "This firmware reports no counters.")];
    return [h("p", { class: "hint", style: "margin-top:0" }, "The FM-1's own counters, live: how its audio, flash and screen are keeping up."),
      h("dl", { class: "facts diag", "data-testid": "diagnostics" }, ...ro.flatMap((p) => {
        const v = ed.values.get(p.id) ?? p.def;
        const dd = h("dd", { "data-id": p.id, "data-name": p.name }, `${v}${p.unit ? ` ${p.unit}` : ""}`);
        updaters.set(p.id, (nv) => { dd.textContent = `${nv}${p.unit ? ` ${p.unit}` : ""}`; });
        return [h("dt", {}, p.name), dd];
      }))];
  };
  const editorPart = (): HTMLElement[] => {
    const follow = h("input", { type: "checkbox", id: "set-follow", checked: ed.settings.follow });
    follow.addEventListener("change", () => ed.setSettings({ follow: follow.checked }));
    const every = h("input", { type: "checkbox", id: "set-every", checked: ed.settings.everyPort });
    every.addEventListener("change", () => ed.setSettings({ everyPort: every.checked }));
    return [h("label", { class: "opt", for: "set-follow" }, follow, "The FM-1 follows the editor: its knobs set the panel open here, its keys play the channel shown (FOCUS)"),
      h("label", { class: "opt", for: "set-every", style: "margin-top:12px" }, every, "When no FM-1 is found by name, ask every MIDI port (other gear gets three short SysEx it ignores)"),
      h("p", { class: "hint" }, "Kept in this browser.")];
  };
  const aboutPart = (): Array<HTMLElement | string> => {
    const c = ed.cap;
    return [updateNote(ed),
      h("div", { class: "cards two" },
        h("section", { class: "card" }, h("h3", {}, "This FM-1"),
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
            : h("p", {}, "Not connected.")),
        h("section", { class: "card" }, h("h3", {}, "The editor"),
          h("dl", { class: "facts", "data-testid": "about" },
            h("dt", {}, "editor"), h("dd", {}, __EDITOR_VERSION__),
            h("dt", {}, "built for"), h("dd", {}, `nullwave ${__FW_VERSION__} (editor=nullwave/${EDITOR_VERSION})`),
            ...(ed.offered ? [h("dt", {}, "nullwave.cc has"), h("dd", {}, `nullwave ${ed.offered.fm1}`)] : [])),
          h("p", {}, "The ", h("b", { class: "nb" }, "nullwave"), " editor speaks fm1-base's companion services and nullwave's own commands, as ",
            h("a", { href: "https://github.com/nullwave-cc/fm1/blob/main/docs/EDITOR-PROTOCOL.md" }, "docs/EDITOR-PROTOCOL.md"),
            " describes them. It never sends a firmware update: the installer does that. MPL-2.0.")))];
  };

  const LEAD: Record<Part, string> = { settings: "Kept on the FM-1 as you change them.", backup: "", files: "", diagnostics: "", editor: "", about: "" };
  const render = () => {
    updaters = new Map();
    const body = part === "settings" ? settingsPart() : part === "backup" ? backupPart() : part === "files" ? filesPart()
      : part === "diagnostics" ? diagPart() : part === "editor" ? editorPart() : aboutPart();
    const side = h("nav", { class: "side", "aria-label": "FM-1 parts" }, ...PARTS.map(([k, label]) => {
      const b = h("button", { type: "button", class: "sideb", "aria-pressed": String(k === part), "data-part": k }, h("span", {}, label));
      b.addEventListener("click", () => { part = k; try { localStorage.setItem(PART_KEY, k); } catch { /* private window */ } if (k === "files" || k === "backup") void ed.refreshFiles(); render(); });
      return b;
    }));
    root.replaceChildren(side, h("div", { class: "dmain", "data-shown": part },
      h("div", { class: "dhead" }, h("h2", {}, PARTS.find(([k]) => k === part)![1]), LEAD[part] ? h("span", { class: "sum" }, LEAD[part]) : ""),
      ...body));
  };
  ed.on((t, ids) => {
    if (t === "conn" || t === "settings" || t === "params" || t === "versions" || t === "files") { if (!working) render(); }
    if (t === "state" && part === "settings" && !working) {
      const n = root.querySelector('.card[data-group="clock"] .note');
      if (n && ed.fm) n.textContent = `${ed.fm.bpm} BPM · ${ed.clockInt ? "set it in the top bar" : "from outside (CLOCK)"}`;
    }
    if (t === "values" && ids) for (const id of ids) { const v = ed.values.get(id); if (v !== undefined) updaters.get(id)?.(v); }
  });
  render();
  return root;
}
