// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The Song tab (0x72 SONG + SCENES): the sixteen scenes (a pattern, mute, solo and level a channel) read and written,
// and the song's chain of sections (a scene, its bars, its repeats) with what happens at its END; scenes launched
// and LOOP / SONG mode switched (0x70 LAUNCH, MODE). Writing the song waits during SONG REC.
import { CMD, END, MODE, parseSongJson, SCENES, sendSong, SONG_MAX, songSteps, TR, ViewError, type Scene, type Song, type SongFile, type SongStep } from "../protocol";
import { confirmWrite, h, pickFiles } from "./dom";
import { readSoundbank } from "./packs";
import { needsFirmware, onboarding } from "./needs";
import type { Editor } from "./editor";

const sceneLabel = (n: number) => `S${n + 1}`;

export function song(ed: Editor): HTMLElement {
  const root = h("section", { class: "song", "aria-label": "Song" });
  let scenes: Scene[] | null = null, sng: Song | null = null, sel = 0, draft: Scene | null = null, chain: SongStep[] = [], end = 0;
  let loaded = false, chainDirty = false, msg = "", msgErr = false;

  const say = (t: string, err = false) => { msg = t; msgErr = err; };
  const load = async () => {
    if (!ed.fm1 || !ed.views) return;
    try {
      scenes = await ed.fm1.views.scenes();
      sng = await ed.fm1.views.song();
      if (!chainDirty) { chain = sng.steps.map((s) => ({ ...s })); end = sng.end; }
      draft = scenes[sel] ? structuredClone(scenes[sel]) : null;
      loaded = true;
    } catch (e) { ed.fail("reading the song", e); }
    render();
  };

  const writeScene = async () => {
    if (!ed.fm1 || !draft) return;
    try {
      const w = await ed.fm1.views.writeSceneFull(sel, draft);
      ed.log(`song: wrote scene ${sel + 1}`);
      say(`scene ${sel + 1} written`);
      if (w.data && scenes) scenes[w.scene] = w.data;     // (the FM-1 answers the scene as it is now)
      else scenes = await ed.fm1.views.scenes();
      draft = structuredClone(scenes![sel]);
    } catch (e) { if (e instanceof ViewError) say(`scene not written: ${e.message}`, true); else ed.fail("writing the scene", e); }
    render();
  };
  const writeSong = async () => {
    if (!ed.fm1) return;
    try {
      sng = await ed.fm1.views.writeSong({ end, steps: chain });
      chain = sng.steps.map((s) => ({ ...s }));
      end = sng.end;
      chainDirty = false;
      ed.log(`song: wrote ${chain.length} section${chain.length === 1 ? "" : "s"}, END ${end === END.STOP ? "STOP" : "LOOP"}`);
      say(`song written: ${chain.length} sections`);
    } catch (e) {
      if (e instanceof ViewError && e.busy) say("busy: SONG REC is on. The chain is kept here: write it when it stops.", true);
      else if (e instanceof ViewError) say(`song not written: ${e.message}`, true);
      else ed.fail("writing the song", e);
    }
    render();
  };

  // ------------------------------------------------------------ a song file
  const prog = h("progress", { max: 1, value: 0, hidden: true });
  let sending = false;
  const openSong = async () => {
    const fm1 = ed.fm1;
    if (!fm1 || sending) return;
    const [file] = await pickFiles(".json,application/json");
    if (!file) return;
    let sf: SongFile;
    try { sf = parseSongJson(await file.text()); } catch (e) { say(`${file.name}: ${(e as Error).message}`, true); render(); return; }
    if (ed.fm && ed.fm.transport & TR.PLAYING) { say("the FM-1 is playing: stop it first, then open the song", true); render(); return; }
    const pats = [...new Set(sf.channels.flatMap((c) => c.patterns.map((p) => p.pattern + 1)))].sort((a, b) => a - b);
    const sounded = sf.channels.filter((c) => c.sound || c.ref);
    const text = [`${sf.title}${sf.description ? `: ${sf.description}` : ""}`,
      `It replaces the FM-1's song as it is now: ${sf.tempo ? `the tempo (${sf.tempo} BPM), ` : ""}${sounded.length ? `the sounds on channel${sounded.length > 1 ? "s" : ""} ${sounded.map((c) => c.channel + 1).join(", ")}, ` : ""}`
        + `patterns ${pats.map((p) => `P${p}`).join(", ")} on the channels that have them, scene${sf.scenes.length === 1 ? "" : "s"} ${sf.scenes.map((x) => `S${x.scene + 1}`).join(", ")}`
        + ` and the song's ${sf.sections.length} sections. Your user slots are not touched. The FM-1 keeps it in its current song slot, as it keeps any change.`].join(" ");
    if (!(await confirmWrite(`Load ${sf.title}?`, text, "Load the song"))) return;
    sending = true; prog.hidden = false; prog.value = 0; chainDirty = false;
    render();
    try {
      // (sounds named from a pack: the soundbank's packs, read for it)
      const named = sf.channels.some((c) => c.ref && "pack" in c.ref);
      const bank = named ? (await readSoundbank()).packs : [];
      const packSound = (pack: string, name: string) => bank.find((b) => b.pack.name === pack || b.pack.title.toLowerCase() === pack.toLowerCase())
        ?.pack.sounds.find((x) => x.name.toUpperCase() === name);
      await sendSong(fm1, sf, { packSound, log: (t) => ed.log(`song: ${t}`), progress: (d, t) => { prog.value = t ? d / t : 0; } });
      say(`${sf.title} loaded: ${sf.sections.length} sections, ${songSteps(sf)} steps. Press PLAY.`);
      ed.log(`loaded the song ${sf.title}`);
    } catch (e) { say((e as Error).message, true); ed.fail("loading the song", e); }
    finally {
      sending = false; prog.hidden = true;
      await load();
      await ed.loadChannel(ed.channel, { focus: true });
    }
  };

  const sceneGrid = () => {
    const st = ed.fm;
    return h("div", { class: "scenes", role: "listbox", "aria-label": "Scenes" }, ...Array.from({ length: SCENES }, (_, k) => {
      const s = scenes?.[k];
      const playing = st?.scene === k, queued = st?.queued === k;
      const pick = h("button", { type: "button", role: "option", class: "pick", "aria-selected": String(k === sel), "aria-label": `Scene ${k + 1}` },
        h("span", { class: "n" }, sceneLabel(k)),
        h("span", { class: "pats" }, ...(s ? s.patterns : [0, 0, 0, 0, 0, 0]).map((p, c) =>
          h("i", { style: `--c: var(--ch${c})`, class: s && (s.mute >> c) & 1 ? "mute" : "" }, s?.used ? String(p + 1) : "·"))));
      pick.addEventListener("click", () => { sel = k; draft = scenes?.[k] ? structuredClone(scenes[k]) : null; say(""); render(); });
      const go = h("button", { type: "button", class: "go", "aria-label": `Launch scene ${k + 1}`, title: playing ? "playing" : queued ? "queued" : "launch", "data-act": "launch" }, "▶");
      go.addEventListener("click", () => ed.transport(`launch scene ${k + 1}`, (v) => v.launch(k)));
      const b = h("div", { class: `scene${s?.used ? " used" : ""}${playing ? " now" : ""}${queued ? " queued" : ""}`, "aria-selected": String(k === sel), "data-scene": k }, pick, go);
      return b;
    }));
  };

  const sceneEditor = () => {
    if (!draft) return h("p", {}, "");
    const d = draft;
    const rows = Array.from({ length: 6 }, (_, c) => {
      const pat = h("select", { "aria-label": `Channel ${c + 1} pattern`, "data-ch": c }, ...Array.from({ length: 16 }, (_, p) => h("option", { value: p }, `P${p + 1}`)));
      pat.value = String(d.patterns[c]);
      pat.addEventListener("change", () => { d.patterns[c] = Number(pat.value); });
      const bit = (field: "mute" | "solo") => {
        const i = h("input", { type: "checkbox", checked: ((d[field] >> c) & 1) === 1, "aria-label": `Channel ${c + 1} ${field}` });
        i.addEventListener("change", () => { d[field] = i.checked ? d[field] | (1 << c) : d[field] & ~(1 << c); });
        return i;
      };
      const lvl = h("input", { type: "range", min: 0, max: 127, value: d.levels[c], "aria-label": `Channel ${c + 1} level` });
      const out = h("span", { class: "amt" }, String(d.levels[c]));
      lvl.addEventListener("input", () => { d.levels[c] = Number(lvl.value); out.textContent = lvl.value; });
      return h("tr", {}, h("td", { class: "n", style: `color: var(--ch${c})` }, `CH ${c + 1}`), h("td", {}, pat),
        h("td", {}, h("label", { class: "opt" }, bit("mute"), "M")), h("td", {}, h("label", { class: "opt" }, bit("solo"), "S")),
        h("td", {}, lvl), h("td", { class: "amt" }, out));
    });
    return h("div", { class: "sceneedit", "data-testid": "scene-editor" },
      h("h3", {}, `Scene ${sel + 1}${draft.ownSounds ? " · its own sounds" : ""}${draft.used ? "" : " · empty"}`),
      h("table", { class: "matrix" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "PATTERN"), h("th", {}, "MUTE"), h("th", {}, "SOLO"), h("th", { colspan: 2 }, "LEVEL"))),
        h("tbody", {}, ...rows)),
      h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn small", type: "button", "data-act": "write-scene", onclick: writeScene }, `Write scene ${sel + 1}`)));
  };

  const chainEditor = () => {
    const songRec = !!ed.fm && (ed.fm.transport & TR.SONG_REC) !== 0;
    const set = (k: number, p: Partial<SongStep>) => { chain[k] = { ...chain[k], ...p }; chainDirty = true; render(); };
    const num = (label: string, v: number, min: number, max: number, f: (x: number) => void) => {
      const i = h("input", { type: "number", min, max, value: v, class: "num", "aria-label": label });
      i.addEventListener("change", () => f(Math.max(min, Math.min(max, Math.round(Number(i.value) || 0)))));
      return i;
    };
    const rows = chain.map((s, k) => {
      const sc = h("select", { "aria-label": `Section ${k + 1} scene` }, ...Array.from({ length: SCENES }, (_, n) => h("option", { value: n }, sceneLabel(n))));
      sc.value = String(s.scene);
      sc.addEventListener("change", () => set(k, { scene: Number(sc.value) }));
      const now = ed.fm?.section === k && (ed.fm.transport & TR.SONG) !== 0;
      return h("tr", { class: `${now ? "k" : ""}${k === picked ? " picked" : ""}`, "data-section": k }, h("td", { class: "n" }, String(k + 1)), h("td", {}, sc),
        h("td", {}, num(`Section ${k + 1} bars`, s.bars, 0, 64, (x) => set(k, { bars: x }))),
        h("td", {}, num(`Section ${k + 1} repeats`, s.repeats, 1, 16, (x) => set(k, { repeats: x }))),
        h("td", { class: "acts" }, h("div", { class: "row" },
          h("button", { class: "btn small", type: "button", "aria-label": "Move up", disabled: k === 0, onclick: () => { [chain[k - 1], chain[k]] = [chain[k], chain[k - 1]]; chainDirty = true; render(); } }, "↑"),
          h("button", { class: "btn small", type: "button", "aria-label": "Move down", disabled: k === chain.length - 1, onclick: () => { [chain[k + 1], chain[k]] = [chain[k], chain[k + 1]]; chainDirty = true; render(); } }, "↓"),
          h("button", { class: "btn small warn", type: "button", onclick: () => { chain.splice(k, 1); chainDirty = true; render(); } }, "Remove"))));
    });
    const endSel = h("select", { "aria-label": "At the end", "data-testid": "song-end" }, h("option", { value: END.LOOP }, "LOOP"), h("option", { value: END.STOP }, "STOP"));
    endSel.value = String(end);
    endSel.addEventListener("change", () => { end = Number(endSel.value); chainDirty = true; render(); });
    return h("div", { class: "chain" },
      h("h3", {}, `The song · ${sng?.mode === 1 ? "SONG mode" : "LOOP mode"}${songRec ? " · SONG REC" : ""}`),
      h("table", { class: "matrix" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "SCENE"), h("th", {}, "BARS"), h("th", {}, "REPEATS"), h("th", {}, ""))),
        h("tbody", {}, ...rows)),
      chain.length ? "" : h("p", { style: "margin-top:8px" }, "No sections: the scenes play as they are launched."),
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn small", type: "button", "data-act": "add-section", disabled: chain.length >= SONG_MAX,
          onclick: () => { chain.push({ scene: sel, bars: 0, repeats: 1 }); chainDirty = true; render(); } }, `Add ${sceneLabel(sel)}`),
        h("label", { class: "opt" }, "At the end", endSel),
        h("button", { class: `btn small${chainDirty ? " solid" : ""}`, type: "button", "data-act": "write-song", disabled: songRec, title: songRec ? "busy: SONG REC" : "", onclick: writeSong }, "Write the song"),
        chainDirty ? h("button", { class: "btn small", type: "button", onclick: () => { chainDirty = false; load(); } }, "Undo changes") : ""),
      h("p", { class: "hint" }, "Bars 0: the scene's own length. ▶ launches a scene: at once when stopped, else at SCENE LAUNCH's point (Settings), as SAVE + a scene key on the FM-1."));
  };

  // ------------------------------------------------------------ the arrangement
  // the song's sections as blocks along a line, each as long as its bars times its repeats (bars 0: the scene's own
  // length, shown as one bar), coloured stripes under it for the pattern each channel plays in that scene. Drag a block
  // to move it, drag a scene from the palette (or click it) to add one, click a block to pick it for the table below.
  let picked: number | null = null, dragFrom: number | null = null, dragScene: number | null = null;
  const timeline = () => {
    const unit = 72;                                       // (pixels a bar)
    const nowSec = ed.fm && (ed.fm.transport & TR.SONG) ? ed.fm.section : null;
    const drop = (at: number) => {
      if (dragFrom !== null) {
        const [m] = chain.splice(dragFrom, 1);
        chain.splice(at > dragFrom ? at - 1 : at, 0, m);
        picked = at > dragFrom ? at - 1 : at;
      } else if (dragScene !== null && chain.length < SONG_MAX) {
        chain.splice(at, 0, { scene: dragScene, bars: 0, repeats: 1 });
        picked = at;
      } else return;
      dragFrom = dragScene = null;
      chainDirty = true;
      render();
    };
    const gap = (at: number) => {
      const g = h("div", { class: "tgap", "data-at": at });
      g.addEventListener("dragover", (e) => { e.preventDefault(); g.classList.add("over"); });
      g.addEventListener("dragleave", () => g.classList.remove("over"));
      g.addEventListener("drop", (e) => { e.preventDefault(); drop(at); });
      return g;
    };
    const blocks: HTMLElement[] = [gap(0)];
    chain.forEach((st, k) => {
      const sc = scenes?.[st.scene], bars = Math.max(1, st.bars) * st.repeats;
      const b = h("div", { class: `tblock${k === picked ? " sel" : ""}${k === nowSec ? " now" : ""}`, draggable: "true", "data-section": k,
        style: `width:${bars * unit}px`, title: `${sceneLabel(st.scene)} · ${st.bars ? `${st.bars} bar${st.bars > 1 ? "s" : ""}` : "its own length"} × ${st.repeats}`,
        role: "button", tabindex: 0, "aria-label": `Section ${k + 1}: ${sceneLabel(st.scene)}` },
        h("span", { class: "tl" }, sceneLabel(st.scene), st.repeats > 1 ? h("small", {}, ` ×${st.repeats}`) : ""),
        h("span", { class: "tb" }, st.bars ? `${st.bars} bar${st.bars > 1 ? "s" : ""}` : "own"),
        h("span", { class: "ts" }, ...Array.from({ length: 6 }, (_, c) => h("i", { class: sc && (sc.mute >> c) & 1 ? "mute" : "", style: `--c: var(--ch${c})` },
          `${c + 1}·P${(sc?.patterns[c] ?? 0) + 1}`))));
      b.addEventListener("click", () => { picked = picked === k ? null : k; render(); });
      b.addEventListener("dragstart", (e) => { dragFrom = k; dragScene = null; e.dataTransfer?.setData("text/plain", String(k)); });
      b.addEventListener("dragend", () => { dragFrom = null; });
      blocks.push(b, gap(k + 1));
    });
    const palette = h("div", { class: "tpal", "aria-label": "Scenes to add" }, h("span", { class: "hint" }, "Add:"),
      ...Array.from({ length: SCENES }, (_, n) => {
        const c = h("button", { type: "button", class: `tchip${scenes?.[n]?.used ? " used" : ""}`, draggable: "true", "data-add": n,
          disabled: chain.length >= SONG_MAX, title: `Add ${sceneLabel(n)} at the end, or drag it into the song` }, sceneLabel(n));
        c.addEventListener("click", () => { chain.push({ scene: n, bars: 0, repeats: 1 }); picked = chain.length - 1; chainDirty = true; render(); });
        c.addEventListener("dragstart", (e) => { dragScene = n; dragFrom = null; e.dataTransfer?.setData("text/plain", `s${n}`); });
        return c;
      }));
    const total = chain.reduce((a, st) => a + Math.max(1, st.bars) * st.repeats, 0);
    return h("div", { class: "timeline", "data-testid": "timeline" },
      h("div", { class: "row thead" }, h("h3", {}, "Arrangement"),
        h("span", { class: "pill" }, `${chain.length} section${chain.length === 1 ? "" : "s"} · ${total} bar${total === 1 ? "" : "s"}${chainDirty ? " · not written" : ""}`)),
      h("div", { class: "ttrack" }, chain.length ? h("div", { class: "trow" }, ...blocks)
        : h("div", { class: "trow empty" }, gap(0), h("span", { class: "hint" }, "Drag a scene here, or click one below, to start the song."))),
      palette);
  };

  const modeSwitch = (st: NonNullable<typeof ed.fm>) => {
    const song = (st.transport & TR.SONG) !== 0;
    return h("div", { class: "groups mode", role: "radiogroup", "aria-label": "Mode", "data-testid": "mode" }, ...[[MODE.LOOP, "LOOP"], [MODE.SONG, "SONG"]].map(([m, label]) =>
      h("button", { type: "button", role: "radio", "aria-checked": String(song === (m === MODE.SONG)), "aria-selected": String(song === (m === MODE.SONG)), "data-mode": label,
        onclick: () => ed.transport(`${label} mode`, (v) => v.mode(m as number)) }, label as string)));
  };

  const render = () => {
    if (!ed.fm1) { root.replaceChildren(onboarding(ed, "Arrange your song.", "The scenes and the song's sections on a timeline you drag, and whole songs loaded from a file in one go.")); return; }
    if (!ed.views) {
      root.replaceChildren(h("h2", {}, "Song"), needsFirmware(ed, "Editing scenes and the song", [CMD.STATE, CMD.SONG]));
      return;
    }
    if (!loaded) { root.replaceChildren(h("h2", {}, "Song"), h("p", { class: "lead" }, "Reading the scenes…")); return; }
    const st = ed.fm;
    root.replaceChildren(
      h("div", { class: "row phead" }, h("h2", {}, "Song"),
        h("button", { class: "btn small", type: "button", "data-act": "open-song", disabled: sending, onclick: openSong, title: "Load a song file (.json): its tempo, sounds, patterns, scenes and sections" }, "Open a song file"),
        st ? h("span", { class: "pill", "data-testid": "scene-now" }, `playing ${sceneLabel(st.scene)}${st.queued !== null ? ` · next ${sceneLabel(st.queued)}` : ""}`) : "",
        st ? modeSwitch(st) : ""),
      prog, sceneGrid(), timeline(), h("p", { class: `pstatus${msgErr ? " err" : ""}`, role: "status", "data-testid": "song-status" }, msg),
      h("div", { class: "songcols" }, sceneEditor(), chainEditor()));
  };

  let lastScene = "";
  ed.on((t) => {
    if (t === "conn") { if (!ed.fm1) { loaded = false; scenes = null; } render(); }
    if (t === "tab" && ed.tab === "song") load();
    if (t === "state" && ed.tab === "song" && ed.fm) {
      const k = `${ed.fm.scene}:${ed.fm.queued}:${ed.fm.section}:${ed.fm.transport & (TR.SONG | TR.SONG_REC)}`;
      if (k !== lastScene) { lastScene = k; render(); }
    }
  });
  render();
  return root;
}
