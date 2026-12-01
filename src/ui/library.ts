// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library tab: the FM-1's files by kind (download, upload, delete), everything backed up into one zip and put
// back from one (only what changed), and the editor's preset library (JSON: import, export, send to the FM-1, keep
// in a user slot), and the sound packs (packs.ts). Everything that writes the FM-1's flash asks once first.
import {
  ENGINES, KIND, F_DELETE, F_READ, F_WRITE, KINDS, makeBackup, NEVER_WRITE, parsePresetJson, parseSound, parseSyx, planRestore, presetFromPatch,
  presetPath, presetToSound, readable, slotLabel, soundFileName, soundText, soundToPreset, titleOf,
  type FileInfo, type PresetJson, type SlotPack, type UserSlot,
} from "../protocol";
import { confirmWrite, download, h, pickFiles, size } from "./dom";
import type { Editor } from "./editor";
import { factory } from "./factory";
import { onboarding } from "./needs";
import { packs } from "./packs";

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");

export function library(ed: Editor): HTMLElement {
  const root = h("section", { class: "library", "aria-label": "Library" });
  const prog = h("progress", { max: 1, value: 0, hidden: true });
  let working = false;
  const only = h("input", { type: "checkbox", checked: true, id: "only-changed" });
  const store = h("input", { type: "checkbox", id: "store-slot" });
  const slot = h("select", { "aria-label": "User slot", id: "slot" });
  /** the user slots this FM-1 has (32, or 64 on fm1 1.0), the one picked kept when it still is one; with what each
   *  holds now and its pack, once read */
  let slotsShown: { user: UserSlot[]; packs: Map<number, SlotPack> } | null = null;
  const slotOptions = () => {
    const was = slot.value, n = ed.userSlots;
    const label = (i: number) => { const u = slotsShown?.user.find((x) => x.slot === i); return u ? slotLabel(u, slotsShown!.packs.get(i)) : `USER ${i + 1}`; };
    if (slot.options.length !== n) slot.replaceChildren(...Array.from({ length: n }, (_, i) => h("option", { value: i }, label(i))));
    else for (const o of slot.options) o.textContent = label(Number(o.value));
    slot.value = was !== "" && Number(was) < n ? was : "0";
  };
  slotOptions();

  const busy = async (what: string, fn: (p: (d: number, t: number) => void) => Promise<void>) => {
    if (working) return;
    working = true;
    prog.hidden = false; prog.value = 0;
    root.querySelectorAll("button:not(.packs button)").forEach((b) => ((b as HTMLButtonElement).disabled = true));
    try { await fn((d, t) => { prog.value = t ? d / t : 0; }); } catch (e) { ed.fail(what, e); }
    finally { working = false; prog.hidden = true; render(); }
  };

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
      h("td", { class: "name" }, f.name), h("td", { class: "m kindcol" }, f.kind), h("td", { class: "num size" }, f.size ? size(f.size) : "empty"),
      h("td", { class: "acts" }, acts));
  };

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

  const restore = async () => {
    const [file] = await pickFiles(".zip,application/zip");
    if (!file) return;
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

  // ------------------------------------------------------------ the presets
  const sendLib = (j: PresetJson) => busy("sending the preset", async () => {
    const keep = store.checked, at = Number(slot.value);
    if (keep && !(await confirmWrite(`Keep it in USER ${at + 1}?`, `${j.name || "The preset"} plays on channel ${ed.channel + 1} and is kept in user slot ${at + 1}, in the FM-1's flash, over what is there. Only while the FM-1 is stopped.`, "Keep it"))) return;
    await ed.sendPreset(j, { store: keep, slot: at });
  });
  const exportJson = (j: PresetJson) => {
    download(presetPath(j).split("/").pop()!, JSON.stringify(j, null, 2) + "\n", "application/json");
    ed.log(`exported ${presetPath(j)}`);
  };
  /** a sound as an .fm1sound.json (the FM-1 sounds standard: nullwave's block exact, a DX7 voice for FM6, the rest
   *  in real units as far as it maps) */
  const exportSound = (j: PresetJson) => {
    const name = soundFileName(titleOf(j.name) || "untitled");
    download(name, soundText(presetToSound(j)), "application/json");
    ed.log(`exported ${name}`);
  };
  const exportChannel = () => busy("reading the sound", async () => {
    const j = await ed.fm1!.readPresetJson();
    exportSound(j);
  });
  /** presets, .fm1sound.json files and DX7 .syx (a voice, or a bank's 32 voices) into the library */
  const importJson = async () => {
    const files = await pickFiles(".json,.syx,application/json", true);
    for (const f of files) {
      try {
        const data = new Uint8Array(await f.arrayBuffer());
        if (data[0] === 0xf0) {
          const voices = parseSyx(data).flatMap((m) => m.patches);
          for (const p of voices) ed.addToLibrary(presetFromPatch(p));
          ed.log(`imported ${voices.length} DX7 voice${voices.length > 1 ? "s" : ""} from ${f.name} (FM6)`);
          continue;
        }
        const text = new TextDecoder().decode(data);
        const o = JSON.parse(text) as Record<string, unknown>;
        if (typeof o.fm1sound === "number") {
          const { json, layer } = soundToPreset(parseSound(text));
          ed.addToLibrary(json);
          ed.log(`imported ${json.name || f.name} (${json.engine}, from its ${layer === "native" ? "nullwave" : layer} layer)`);
          continue;
        }
        const j = parsePresetJson(text); ed.addToLibrary(j); ed.log(`imported ${j.name || f.name} (${j.engine})`);
      } catch (e) { ed.log(`${f.name}: ${(e as Error).message}`, true); }
    }
  };

  // ------------------------------------------------- the FM-1's own presets (0x73)
  const fm1Presets = h("div", { class: "fm1presets" });
  const packList = packs(ed);
  const factoryList = factory(ed);
  let presEngine: number | null = null, userFirst = 0, presFor = "", userOf = "";
  const drawPresets = async (force = false) => {
    if (!ed.fm1 || !ed.views) return;
    const eng = presEngine ?? ed.fm?.channels[ed.channel].engine ?? 0;
    if (userFirst >= ed.userSlots) userFirst = 0;
    const key = `${eng}:${userFirst}:${ed.channel}:${ed.userSlots}:${userOf}`;
    if (!force && key === presFor) return;
    presFor = key;
    try {
      const [fac, info] = await Promise.all([ed.factory(eng), ed.slotInfo()]);
      slotsShown = info;
      slotOptions();
      // by pack: every slot holding that pack's sounds (or none of the packs'), on one page
      const titles = [...new Map([...info.packs.values()].map((p) => [p.pack, p.title])).entries()];
      if (userOf && userOf !== "none" && !titles.some(([n]) => n === userOf)) userOf = "";
      const user = userOf ? info.user.filter((u) => u.used && (userOf === "none" ? !info.packs.has(u.slot) : info.packs.get(u.slot)?.pack === userOf))
        : info.user.filter((u) => u.slot >= userFirst && u.slot < userFirst + 16);
      const ofSel = h("select", { "aria-label": "Pack", "data-testid": "user-filter" }, h("option", { value: "" }, "Every slot"),
        ...titles.map(([n, t]) => h("option", { value: n }, t)), h("option", { value: "none" }, "Not from a pack"));
      ofSel.value = userOf;
      ofSel.addEventListener("change", () => { userOf = ofSel.value; drawPresets(); });
      const engSel = h("select", { "aria-label": "Engine", "data-testid": "preset-engine" }, ...ENGINES.map((n, i) => h("option", { value: i }, n)));
      engSel.value = String(eng);
      engSel.addEventListener("change", () => { presEngine = Number(engSel.value); drawPresets(); });
      const load = (kind: number, e: number, i: number) => h("button", { class: "btn small", type: "button", "data-act": "load",
        onclick: () => ed.loadPreset(ed.channel, kind, e, i) }, `Load on CH ${ed.channel + 1}`);
      fm1Presets.replaceChildren(
        h("h3", {}, "On the FM-1: factory"),
        h("div", { class: "row" }, h("label", { class: "opt" }, "Engine", engSel), h("span", { class: "hint" }, "Loading is as PRESETS on the FM-1: it works while playing, and stores nothing.")),
        h("table", { class: "tbl", style: "margin-top:8px" }, h("tbody", {}, ...fac.map((p) => h("tr", { "data-factory": p.name },
          h("td", { class: "name" }, p.name), h("td", { class: "m kindcol" }, ENGINES[eng]), h("td", { class: "num size" }, `#${p.index + 1}`),
          h("td", { class: "acts" }, h("div", { class: "row" }, load(KIND.FACTORY, eng, p.index))))))),
        h("h3", {}, "On the FM-1: user slots"),
        h("div", { class: "row" }, h("label", { class: "opt" }, "Pack", ofSel),
          userOf ? h("span", { class: "hint" }, `${user.length} slot${user.length === 1 ? "" : "s"}`) : ""),
        userOf ? "" : h("div", { class: "groups" }, ...Array.from({ length: Math.ceil(ed.userSlots / 16) }, (_, k) => k * 16).map((f) => h("button", { type: "button", "aria-selected": String(f === userFirst), onclick: () => { userFirst = f; drawPresets(); } }, `USER ${f + 1}–${f + 16}`))),
        h("table", { class: "tbl" }, h("tbody", {}, ...user.map((u) => h("tr", { "data-user": u.slot, "data-pack": info.packs.get(u.slot)?.pack ?? "" },
          h("td", { class: "name" }, slotLabel(u), info.packs.has(u.slot) ? h("span", { class: "of" }, slotLabel(u, info.packs.get(u.slot)).slice(slotLabel(u).length)) : ""), h("td", { class: "m kindcol" }, u.used && u.engine !== null ? ENGINES[u.engine] ?? "" : ""),
          h("td", { class: "num size" }, u.used ? "" : "empty"),
          h("td", { class: "acts" }, u.used ? h("div", { class: "row" }, load(KIND.USER, u.engine ?? 0, u.slot)) : ""))))));
    } catch (e) { presFor = ""; ed.fail("reading the presets", e); }
  };

  const render = () => {
    slotOptions();
    if (ed.fm1 && ed.views) drawPresets();
    if (!ed.fm1 && !ed.library.length) {
      root.replaceChildren(onboarding(ed, "Sounds for your FM-1.", "Its own sounds, the nullwave sound packs and your presets, ready to play on a channel or keep in a user slot; its files backed up and put back."),
        h("h3", {}, "Presets in this browser"), h("p", {}, "None yet."), h("div", { class: "row" }, h("button", { class: "btn small", type: "button", "data-act": "import", onclick: importJson }, "Import")), factoryList, packList);
      return;
    }
    const parts: HTMLElement[] = [h("h2", {}, "Library")];
    if (ed.fm1) {
      const kinds = [...new Set(ed.files.map((f) => f.kindId))].sort((a, b) => a - b);
      parts.push(h("p", { class: "lead" }, `The files ${ed.cap?.name ?? "the FM-1"} gives, by kind. A write counts only once the FM-1 has checked it whole; a write cut short goes on where it stopped.`),
        h("div", { class: "row", style: "margin-top:16px" },
          h("button", { class: "btn small", type: "button", "data-act": "backup", onclick: backupAll, disabled: !ed.files.some(readable) }, "Back up all"),
          h("button", { class: "btn small", type: "button", "data-act": "restore", onclick: restore }, "Restore from a backup"),
          h("label", { class: "opt", for: "only-changed" }, only, "Send only what changed"),
          h("button", { class: "btn small", type: "button", onclick: () => ed.refreshFiles() }, "Read again")),
        prog);
      for (const k of kinds)
        parts.push(h("h3", {}, KINDS[k] ?? `kind ${k}`), h("table", { class: "tbl" },
          h("tbody", {}, ...ed.files.filter((f) => f.kindId === k).map(fileRow))));
      if (!ed.files.length) parts.push(h("p", { style: "margin-top:12px" }, "This FM-1 lists no files."));
    }
    if (ed.fm1 && ed.views) parts.push(fm1Presets);
    parts.push(h("h3", {}, "Presets in this browser"),
      h("p", {}, "Sounds kept here: import presets (JSON), .fm1sound.json files (the FM-1 sounds standard) and DX7 .syx voices or banks; export a sound as .fm1sound. Send one to play it on the selected channel; tick the box to keep it in a user slot too."),
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn small", type: "button", "data-act": "keep", disabled: !ed.fm1 || !ed.canSound, onclick: () => busy("reading the sound", async () => { await ed.keepSound(); }) }, `Keep channel ${ed.channel + 1}'s sound`),
        h("button", { class: "btn small", type: "button", "data-act": "export-channel", disabled: !ed.fm1 || !ed.canSound, onclick: exportChannel }, `Export channel ${ed.channel + 1} (.fm1sound)`),
        h("button", { class: "btn small", type: "button", "data-act": "import", onclick: importJson }, "Import"),
        h("label", { class: "opt", for: "store-slot" }, store, "Also keep it in"), slot));
    if (ed.library.length)
      parts.push(h("table", { class: "tbl", style: "margin-top:12px" }, h("thead", {}, h("tr", {}, h("th", {}, "Name"), h("th", { class: "kindcol" }, "Engine"), h("th", { class: "size" }, "Tags"), h("th", {}, ""))),
        h("tbody", {}, ...ed.library.map((p) => h("tr", { "data-preset": p.json.name },
          h("td", { class: "name" }, p.json.name || "untitled"), h("td", { class: "m kindcol" }, p.json.engine), h("td", { class: "m size" }, (p.json.tags ?? []).join(" ")),
          h("td", { class: "acts" }, h("div", { class: "row" },
            h("button", { class: "btn small", type: "button", "data-act": "send", disabled: !ed.fm1 || !ed.canSound, onclick: () => sendLib(p.json) }, "Send to FM-1"),
            h("button", { class: "btn small", type: "button", "data-act": "export-sound", onclick: () => exportSound(p.json) }, "Export .fm1sound"),
            h("button", { class: "btn small", type: "button", "data-act": "export-json", onclick: () => exportJson(p.json) }, "JSON"),
            h("button", { class: "btn small warn", type: "button", onclick: () => ed.removeFromLibrary(p.id) }, "Remove"))))))));
    else parts.push(h("p", { style: "margin-top:12px" }, "None yet."));
    parts.push(factoryList, packList);
    root.replaceChildren(...parts);
  };
  ed.on((t) => {
    if (!working && (t === "files" || t === "library" || t === "conn" || t === "channel")) render();
    if (t === "conn") { presFor = ""; presEngine = null; }
    if (t === "presets" && !working) drawPresets(true);
  });
  render();
  return root;
}
