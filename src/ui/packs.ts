// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Library's sound packs: the soundbank's FM-1 packs (its index.json, then each pack's sounds.json) and pack files
// opened from this computer. A sound plays on the selected channel or goes into the editor's presets; a pack, or the
// sounds ticked in it, goes into the FM-1's user slots (each in its own slot) and, if asked, onto channels 1-6.
import {
  CHANNELS, overwritten, parsePackJson, planPack, readUserSlots, TR, USER_SLOTS, type Pack, type PackPlan,
} from "../protocol";
import { confirmWrite, download, h, pickFiles } from "./dom";
import type { Editor } from "./editor";

/** the soundbank's root (vite.config.ts: SOUNDBANK_URL; in development the dev server's /soundbank/) */
export const SOUNDBANK_URL: string = __SOUNDBANK_URL__;

interface IndexEntry { name: string; title?: string; kind?: string; used_by?: string[]; path: string; files?: string[] }
interface Shown { pack: Pack; raw: string; from: string; picked: Set<number>; start: number; channels: boolean }

/** the soundbank's FM-1 packs: index.json, then each pack's sounds.json -> the packs, and what could not be read */
export async function readSoundbank(base = SOUNDBANK_URL, get: typeof fetch = fetch): Promise<{ packs: Array<{ pack: Pack; raw: string }>; skipped: string[] }> {
  const r = await get(`${base}index.json`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`index.json: ${r.status}`);
  const idx = (await r.json()) as { format?: string; packs?: IndexEntry[] };
  if (idx.format !== "nullwave-soundbank-index" || !Array.isArray(idx.packs)) throw new Error("index.json: not a soundbank index");
  const wanted = idx.packs.filter((p) => p.used_by?.includes("fm1") && (!p.files || p.files.includes("sounds.json")));
  const packs: Array<{ pack: Pack; raw: string }> = [], skipped: string[] = [];
  await Promise.all(wanted.map(async (e, i) => {
    try {
      const a = await get(`${base}${e.path}sounds.json`, { cache: "no-cache" });
      if (!a.ok) throw new Error(String(a.status));
      const raw = await a.text();
      packs[i] = { pack: parsePackJson(raw), raw };
    } catch (err) { skipped.push(`${e.title ?? e.name} (${(err as Error).message})`); }
  }));
  return { packs: packs.filter(Boolean), skipped };
}

const slotList = (slots: number[]): string => {
  const s = [...slots].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i + 1 ? `USER ${s[i] + 1}–${s[j] + 1}` : j === i + 1 ? `USER ${s[i] + 1}, USER ${s[j] + 1}` : `USER ${s[i] + 1}`);
    i = j + 1;
  }
  return out.join(", ");
};

export function packs(ed: Editor): HTMLElement {
  const root = h("div", { class: "packs", "data-testid": "packs" });
  const shown: Shown[] = [];
  let state: "idle" | "loading" | "done" = "idle", note = "", working = false;
  const prog = h("progress", { max: 1, value: 0, hidden: true });

  const add = (pack: Pack, raw: string, from: string) => {
    const at = shown.findIndex((s) => s.pack.name === pack.name && s.from === from);
    const s: Shown = { pack, raw, from, picked: new Set(pack.sounds.map((_, i) => i)), start: pack.firstSlot, channels: true };
    if (at >= 0) shown[at] = s; else shown.push(s);
  };

  const load = async () => {
    if (state === "loading") return;
    state = "loading"; note = "";
    render();
    try {
      const got = await readSoundbank();
      for (const p of [...got.packs].sort((a, b) => a.pack.firstSlot - b.pack.firstSlot)) add(p.pack, p.raw, "soundbank");
      if (got.skipped.length) note = `Left out: ${got.skipped.join(", ")}.`;
      if (!got.packs.length && !got.skipped.length) note = "The soundbank lists no FM-1 packs.";
    } catch {
      note = "The soundbank could not be reached just now. Open a pack file instead, or try again later.";
    }
    state = "done";
    render();
  };

  const openFile = async () => {
    const files = await pickFiles(".json,application/json", true);
    for (const f of files) {
      try { const raw = await f.text(); const p = parsePackJson(raw); add(p, raw, "file"); ed.log(`opened the pack ${p.title} (${p.sounds.length} sounds)`); }
      catch (e) { ed.log(`${f.name}: ${(e as Error).message}`, true); }
    }
    render();
  };

  const audition = async (s: Shown, i: number) => {
    if (working) return;
    try { await ed.sendPreset(s.pack.sounds[i]); } catch (e) { ed.fail("playing the sound", e); }
  };

  const confirmText = (s: Shown, plan: PackPlan, held: Array<{ slot: number; name: string }>): string => {
    const n = plan.slots.length;
    const parts = [`${n === s.pack.sounds.length ? `All ${n} sounds of ${s.pack.title}` : `${n} of ${s.pack.title}'s sounds`} go into ${slotList(plan.slots.map((x) => x.slot))}, in the FM-1's flash.`];
    parts.push(held.length ? `Holding something now, and replaced: ${held.map((u) => `USER ${u.slot + 1} ${u.name}`).join(", ")}.` : "Those slots are empty now.");
    if (plan.channels.length) {
      const chs = plan.channels.map((c) => `${c.channel + 1}${c.role ? ` ${c.role}` : ""}`);
      const left = CHANNELS - plan.channels.length;
      parts.push(`Then channel${chs.length > 1 ? "s" : ""} ${chs.join(", ")} load${chs.length > 1 ? "" : "s"} ${chs.length > 1 ? "their" : "its"} sound${left ? "; the other channels stay as they are" : ""}.`);
    } else parts.push(`Your channels keep their sounds; channel ${ed.channel + 1}'s is put back after the sends.`);
    return parts.join(" ");
  };

  const send = async (s: Shown) => {
    const fm1 = ed.fm1;
    if (working || !fm1 || !ed.views) return;
    let plan: PackPlan;
    try { plan = planPack(s.pack, { start: s.start, channels: s.channels, only: s.picked }); }
    catch (e) { ed.log((e as Error).message, true); return; }
    working = true;
    render();
    try {
      const st = await fm1.views.state();
      if (st.transport & TR.PLAYING) { ed.log("the FM-1 is playing: stop it first, then send the pack", true); return; }
      const held = overwritten(plan, await readUserSlots(fm1));
      if (!(await confirmWrite(plan.slots.length === s.pack.sounds.length ? `Send ${s.pack.title} to the FM-1?` : `Send ${plan.slots.length} sounds to the FM-1?`,
        confirmText(s, plan, held), "Send to the FM-1"))) return;
      prog.hidden = false; prog.value = 0;
      await ed.sendPack(plan, (d, t) => { prog.value = t ? d / t : 0; });
      ed.log(`sent ${s.pack.title}: ${slotList(plan.slots.map((x) => x.slot))}${plan.channels.length ? `, on channel${plan.channels.length > 1 ? "s" : ""} ${plan.channels.map((c) => c.channel + 1).join(", ")}` : ""}`);
    } catch (e) {
      ed.fail("sending the pack", e);
    } finally {
      working = false;
      prog.hidden = true;
      render();
    }
  };

  const packView = (s: Shown) => {
    const p = s.pack, n = p.sounds.length, picked = s.picked.size, all = picked === n;
    const can = !!ed.fm1 && ed.canSound && !working;
    const roleOf = (i: number) => p.channels.find((c) => c.sound === i);
    const rows = p.sounds.map((j, i) => {
      const box = h("input", { type: "checkbox", checked: s.picked.has(i), "aria-label": `Pick ${j.name}`, "data-pick": i });
      box.addEventListener("change", () => { if (box.checked) s.picked.add(i); else s.picked.delete(i); render(); });
      const c = roleOf(i);
      return h("tr", { "data-sound": j.name },
        h("td", { class: "name" }, h("label", { class: "pick" }, box, h("span", {}, j.name, h("span", { class: "tags" }, (j.tags ?? []).join(" "))))),
        h("td", { class: "m kindcol" }, j.engine),
        h("td", { class: "m size" }, `USER ${s.start + i}`, c ? h("span", { class: "role" }, ` · CH ${c.channel} ${c.role}`) : ""),
        h("td", { class: "acts" }, h("div", { class: "row" },
          h("button", { class: "btn small", type: "button", "data-act": "audition", disabled: !can, onclick: () => audition(s, i) }, `Play on CH ${ed.channel + 1}`),
          h("button", { class: "btn small", type: "button", "data-act": "add", onclick: () => { ed.addToLibrary(j); ed.log(`added ${j.name} (${j.engine}) to your presets`); } }, "Add to my presets"))));
    });
    const start = h("select", { "aria-label": "Start slot", "data-testid": "pack-start" },
      ...Array.from({ length: USER_SLOTS - n + 1 }, (_, k) => h("option", { value: k + 1 }, `USER ${k + 1}`)));
    start.value = String(s.start);
    start.addEventListener("change", () => { s.start = Number(start.value); render(); });
    const chBox = h("input", { type: "checkbox", checked: s.channels, "data-testid": "pack-channels" });
    chBox.addEventListener("change", () => { s.channels = chBox.checked; });
    const why = !ed.fm1 ? "Connect an FM-1 to send it." : !ed.views ? "This firmware has no preset lists (0x73): update it to send packs." : "";
    return h("div", { class: "pack", "data-pack": p.name },
      h("h4", {}, p.title, s.from === "file" ? h("span", { class: "pill" }, "file") : ""),
      p.description ? h("p", { class: "desc" }, p.description) : "",
      h("table", { class: "tbl" }, h("tbody", {}, ...rows)),
      h("div", { class: "row packctl" },
        h("button", { class: "btn small", type: "button", disabled: all, onclick: () => { s.picked = new Set(p.sounds.map((_, i) => i)); render(); } }, "All"),
        h("button", { class: "btn small", type: "button", disabled: !picked, onclick: () => { s.picked.clear(); render(); } }, "None"),
        h("label", { class: "opt" }, "Start at", start),
        h("label", { class: "opt" }, chBox, `Also put the first six on channels 1–${CHANNELS}`)),
      h("div", { class: "row packctl" },
        h("button", { class: "btn small solid", type: "button", "data-act": "send-pack", disabled: !can || !ed.views || !picked, onclick: () => send(s) },
          all ? "Send pack to the FM-1" : `Send selected (${picked})`),
        h("button", { class: "btn small", type: "button", "data-act": "export-pack", onclick: () => { download(`${p.name || "pack"}-sounds.json`, s.raw, "application/json"); ed.log(`exported ${p.title}`); } }, "Export pack"),
        why ? h("span", { class: "hint" }, why) : ""));
  };

  const render = () => {
    const kids: Array<HTMLElement | string> = [
      h("h3", {}, "Sound packs"),
      h("p", {}, "Sounds from the nullwave soundbank, ten to a pack. Play one on the selected channel or add it to your presets; send a whole pack, or the sounds you tick, to the FM-1's user slots. The FM-1 has to be stopped for that."),
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn small", type: "button", "data-act": "open-pack", onclick: openFile }, "Open a pack file"),
        state === "done" && note ? h("button", { class: "btn small", type: "button", onclick: load }, "Read the soundbank again") : ""),
    ];
    if (state === "loading") kids.push(h("p", { class: "hint" }, "Reading the soundbank…"));
    if (note) kids.push(h("p", { class: "hint", "data-testid": "packs-note" }, note));
    kids.push(prog);
    for (const s of shown) kids.push(packView(s));
    root.replaceChildren(...kids);
  };

  const maybeLoad = () => { if (ed.tab === "library" && state === "idle") void load(); };
  ed.on((t) => {
    if (t === "tab") maybeLoad();
    if (!working && (t === "conn" || t === "channel")) render();
  });
  render();
  maybeLoad();
  return root;
}
