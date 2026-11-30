// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Sound packs: a pack's JSON checked, the plan of slots and channels (all the sounds, or those picked), and the whole
// send against a pretend FM-1 (its "preset" file, its user slots and loads, 0x70 STATE for the transport).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  CATEGORIES, crc32, decodePreset, deviceName, ENGINES, Fm1, fromHex, overwritten, PackError, PackSendError, packToJson, parsePackJson,
  planPack, planPacks, channelChoices, fitPicks, matchSound, ownSlots, sendPack, slotOfSound, soundsByCategory, userSlotsOf, type Frame,
} from "../../src/protocol";
import { FakeWire } from "./fake";
import GUNMETAL from "./fixtures/pack-gunmetal.json";
import V from "./fixtures/views-vectors.json";
import { readSoundbank } from "../../src/ui/packs";

// the soundbank's Gunmetal as it is (each sound its own slot, by type across the packs), and the same pack without
// the slots: its sounds one after another from first_slot 11 (packs from elsewhere)
const typed = JSON.stringify(GUNMETAL);
const text = JSON.stringify({ ...GUNMETAL, first_slot: 11, sounds: GUNMETAL.sounds.map(({ slot: _, ...x }) => x) });
const mod = (f: (o: Record<string, unknown>) => void): string => { const o = JSON.parse(text); f(o); return JSON.stringify(o); };

describe("parsePackJson", () => {
  it("reads the soundbank's Gunmetal pack", () => {
    const p = parsePackJson(text);
    expect(p.title).toBe("Gunmetal");
    expect(p.firstSlot).toBe(11);
    expect(p.sounds).toHaveLength(10);
    expect(p.sounds[0]).toMatchObject({ format: "nullwave-preset", name: "SCREAM GROWL", engine: "FM6", category: "bass" });
    expect(p.sounds[0].fm6).toMatch(/^[A-Za-z0-9+/]+=*$/);                  // (its own FM6 patch, carried)
    expect(p.channels.map((c) => c.channel)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parsePackJson(packToJson(p))).toEqual(p);
  });
  it("refuses what is not a pack, or does not fit", () => {
    expect(() => parsePackJson("{")).toThrow(PackError);
    expect(() => parsePackJson(mod((o) => { o.format = "nullwave-preset"; }))).toThrow(/format/);
    expect(() => parsePackJson(mod((o) => { o.version = 2; }))).toThrow(/version 2/);
    expect(() => parsePackJson(mod((o) => { o.first_slot = 0; }))).toThrow(/first_slot/);
    expect(() => parsePackJson(mod((o) => { o.first_slot = 56; }))).toThrow(/past USER 64/);     // (a file may name 1..64)
    expect(() => parsePackJson(mod((o) => { o.sounds = []; }))).toThrow(/no sounds/);
    expect(() => parsePackJson(mod((o) => { (o.sounds as Array<Record<string, unknown>>)[3].engine = "BANJO"; }))).toThrow(/sound 4: unknown engine BANJO/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[1].channel = 7; }))).toThrow(/channel 7/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[1].channel = 1; }))).toThrow(/channel 1 twice/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[0].sound = 10; }))).toThrow(/no sound 10/);
    expect(() => parsePackJson(mod((o) => { o.device = "fm2"; }))).toThrow(/fm2/);
  });
});

describe("soundsByCategory", () => {
  it("shows a pack's sounds by what they are for, in the fixed order, each keeping its slot", () => {
    const p = parsePackJson(text);
    const g = soundsByCategory(p);
    expect(g.map((x) => x.category)).toEqual([...CATEGORIES.slice(0, 7), "bass", "hit", "fx"].filter((c, i, a) => a.indexOf(c) === i));
    expect(g[0]).toEqual({ category: "bass", sounds: [0, 7] });
    const mixed = parsePackJson(mod((o) => {
      const s = o.sounds as Array<Record<string, unknown>>;
      s[0].category = "fx"; s[9].category = "bass"; delete s[3].category; s[4].category = "banjo";
    }));
    const m = soundsByCategory(mixed);
    expect(m[0]).toEqual({ category: "bass", sounds: [7, 9] });
    expect(m[m.length - 1]).toEqual({ category: "other", sounds: [3, 4] });
    expect(m.flatMap((x) => x.sounds).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("each sound its own slot (the soundbank's packs)", () => {
  const g = parsePackJson(typed);
  it("reads the slots, by type across the packs: Gunmetal second in every three", () => {
    expect(g.slots!.map((x) => x + 1)).toEqual([2, 5, 8, 11, 14, 17, 20, 23, 26, 29]);
    expect(parsePackJson(packToJson(g))).toEqual(g);
  });
  it("plans each sound to its own slot, a channel to its sound's slot; the start does nothing", () => {
    const plan = planPack(g, { start: 20, only: [1, 7] });
    expect(plan.slots.map((x) => [x.slot + 1, x.json.name])).toEqual([[5, "RUSH STUTTER"], [23, "REESE TORQUE"]]);
    expect(plan.channels).toEqual([{ channel: 1, slot: 4, sound: 1, role: "MOTION" }]);
  });
  it("refuses a slot out of range, twice, or on only some sounds", () => {
    const set = (f: (s: Array<Record<string, unknown>>) => void) => () => parsePackJson(mod((o) => f(o.sounds as Array<Record<string, unknown>>)));
    expect(set((x) => { x.forEach((y, i) => { y.slot = i + 1; }); x[3].slot = 65; })).toThrow(/sound 4: slot 65/);
    expect(set((x) => { x.forEach((y, i) => { y.slot = i + 1; }); x[3].slot = 1; })).toThrow(/USER 1 twice/);
    expect(set((x) => { x[0].slot = 5; })).toThrow(/on every sound/);
  });
  it("sends them to their own slots on a pretend FM-1", async () => {
    const fm = new FakeFm1(startSound());
    await sendPack(new Fm1(fm.wire), planPack(g, { only: [0, 9] }));
    expect(fm.user.map((u, i) => (u.used ? `${i + 1} ${u.name}` : "")).filter(Boolean)).toEqual(["2 SCREAM GROWL", "29 TENSION RISER"]);
    expect(fm.loads).toEqual([[0, 1]]);
  });
});

describe("planPacks and matchSound: the type view", () => {
  const g = parsePackJson(text);
  const o = parsePackJson(mod((x) => { x.name = "ochre"; x.title = "Ochre"; x.first_slot = 1; }));
  it("sends sounds picked in several packs, each to its own slot, with only their packs' channels", () => {
    const plan = planPacks([{ pack: o, only: [2] }, { pack: g, only: [7, 1] }, { pack: o, only: [] }]);
    expect(plan.slots.map((x) => [x.slot + 1, x.json.name])).toEqual([[3, "VOLTAGE SCREAM"], [12, "RUSH STUTTER"], [18, "REESE TORQUE"]]);
    expect(plan.channels.map((c) => [c.channel + 1, c.slot + 1])).toEqual([[2, 12], [3, 3]]);
    expect(planPacks([{ pack: g, only: [0] }], { channels: false }).channels).toEqual([]);
  });
  it("refuses two sounds for one slot, and nothing picked", () => {
    // (a pack without slots of its own moves out of the way: its sound for USER 11 goes to the next free slot)
    expect(planPacks([{ pack: g, only: [0] }, { pack: o, start: 11, only: [0] }]).slots.map((x) => [x.slot + 1, x.json.name])).toEqual([[11, "SCREAM GROWL"], [12, "SCREAM GROWL"]]);
    const typed = parsePackJson(JSON.stringify(GUNMETAL)), twin = parsePackJson(JSON.stringify({ ...GUNMETAL, name: "twin", title: "Twin" }));
    expect(() => planPacks([{ pack: typed, only: [0] }, { pack: twin, only: [0] }])).toThrow(/USER 2 would hold both SCREAM GROWL \(Gunmetal\) and SCREAM GROWL \(Twin\)\. Untick one of them\./);
    expect(() => planPacks([{ pack: g, only: [] }])).toThrow(/no sounds picked/);
  });
  it("gives each channel one sound made for it: the first by slot, or the one chosen, or none", () => {
    // two whole packs, both with a sound for every channel: no error, Ochre's (USER 1-6) first
    const both = [{ pack: o }, { pack: g }];
    const ch = channelChoices(both);
    expect(ch.map((c) => [c.channel + 1, c.role, c.options.map((x) => x.slot + 1)])).toEqual(
      [[1, "BASS", [1, 11]], [2, "MOTION", [2, 12]], [3, "LEAD", [3, 13]], [4, "KEYS", [4, 14]], [5, "PAD", [5, 15]], [6, "DRUMS", [6, 16]]]);
    const plan = planPacks(both);
    expect(plan.slots).toHaveLength(20);
    expect(plan.channels.map((c) => c.slot + 1)).toEqual([1, 2, 3, 4, 5, 6]);
    // channel 1 from Gunmetal, channel 2 left as it is
    const chosen = planPacks(both, { choose: new Map([[0, "gunmetal:0"], [1, null]]) });
    expect(chosen.channels.map((c) => [c.channel + 1, c.slot + 1, c.sound])).toEqual([[1, 11, 0], [3, 3, 2], [4, 4, 3], [5, 5, 4], [6, 6, 5]]);
    // a sound not made for any channel never goes onto one; a channel with no picked sound stays
    expect(planPacks([{ pack: o, only: [7] }, { pack: g, only: [4] }]).channels.map((c) => [c.channel + 1, c.slot + 1])).toEqual([[5, 15]]);
    expect(planPacks(both, { channels: false }).channels).toEqual([]);
  });
  it("searches names, tags, types, engines and the pack, every word", () => {
    const hits = (q: string) => g.sounds.map((_, i) => i).filter((i) => matchSound(g, i, q)).map((i) => g.sounds[i].name);
    expect(hits("reese")).toEqual(["REESE TORQUE"]);
    expect(hits("FM6 hit")).toEqual(["WARHEAD"]);
    expect(hits("gunmetal pad")).toEqual(["STEEL HORIZON"]);
    expect(hits("synced bass")).toEqual(["SCREAM GROWL"]);
    expect(hits("")).toHaveLength(10);
    expect(hits("banjo")).toEqual([]);
  });
});

describe("planPack", () => {
  const p = parsePackJson(text);
  it("puts each sound in its slot from first_slot, the first six on channels 1-6", () => {
    const plan = planPack(p);
    expect(plan.slots.map((s) => s.slot)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(plan.slots[2].json.name).toBe("VOLTAGE SCREAM");
    expect(plan.channels).toEqual([0, 1, 2, 3, 4, 5].map((c) => ({ channel: c, slot: 10 + c, sound: c, role: p.channels[c].role })));
  });
  it("starts where asked, and without the channels", () => {
    const plan = planPack(p, { start: 23, channels: false });
    expect(plan.slots[0].slot).toBe(22);
    expect(plan.slots[9].slot).toBe(31);
    expect(plan.channels).toEqual([]);
    expect(() => planPack(p, { start: 24 })).toThrow(/USER 23 at most/);
  });
  it("sends only the sounds picked, each in its own slot; a channel whose sound is not picked stays", () => {
    const plan = planPack(p, { only: [1, 4, 8], start: 1 });
    expect(plan.slots.map((s) => [s.slot, s.json.name])).toEqual([[1, "RUSH STUTTER"], [4, "STEEL HORIZON"], [8, "WARHEAD"]]);
    expect(plan.channels.map((c) => [c.channel, c.slot])).toEqual([[1, 1], [4, 4]]);
    expect(() => planPack(p, { only: [] })).toThrow(/no sounds picked/);
  });
  it("names the slots a plan overwrites that hold something now", () => {
    const plan = planPack(p, { only: [0, 1] });
    const user = [{ slot: 10, used: true, engine: 0, name: "OLD" }, { slot: 11, used: false, engine: null, name: "" }, { slot: 12, used: true, engine: 1, name: "KEPT" }];
    expect(overwritten(plan, user).map((u) => u.name)).toEqual(["OLD"]);
  });
});

// ------------------------------------------------------------- a pretend FM-1
class FakeFm1 {
  playing = false;
  preset: Uint8Array;
  user = Array.from({ length: 32 }, () => ({ used: false, engine: 255, name: "" }));
  loads: Array<[number, number]> = [];
  writes: Array<{ flags: number; slot: number; name: string }> = [];
  failAt = -1;                            // a user slot whose write the FM-1 refuses (the flash)
  private incoming: number[] = [];
  wire: FakeWire;
  constructor(start: Uint8Array) {
    this.preset = start;
    this.wire = new FakeWire((f) => this.answer(f));
  }
  private answer(f: Frame): Array<[number, ArrayLike<number>]> | null {
    const b = f.body;
    const le = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, v >>> 24];
    const name16 = (s: string) => [...Array.from(s, (c) => c.charCodeAt(0)), ...new Array(16 - s.length).fill(0)];
    if (f.cmd === 0x70) {
      const s = fromHex(V.state_get.body);
      s[3] = this.playing ? 1 : 0;
      return [[0x70, s]];
    }
    if (f.cmd === 0x61) {
      const op = b[0], idx = [b[1], b[2]];
      if (op === 0) return [[0x61, [0, 0, ...idx, 1, 0, 2, 3, ...le(this.preset.length), ...le(640), ...Array.from("preset", (c) => c.charCodeAt(0)), 0]]];
      if (op === 2) return [[0x61, [2, 0, ...idx, ...le(this.preset.length), ...le(crc32(this.preset))]]];
      if (op === 1) {
        const off = b[3] | (b[4] << 8);
        return [[0x61, [1, 0, ...idx, ...le(off), ...this.preset.subarray(off, off + 256)]]];
      }
      if (op === 3) { this.incoming = []; return [[0x61, [3, 0, ...idx, ...le(0)]]]; }
      if (op === 4) { this.incoming.push(...b.subarray(7)); return [[0x61, [4, 0, ...idx, ...le(this.incoming.length)]]]; }
      if (op === 5) {
        const data = Uint8Array.from(this.incoming), p = decodePreset(data);
        if (p.flags & 2 && p.slot === this.failAt) return [[0x61, [5, 6, ...idx]]];
        this.writes.push({ flags: p.flags, slot: p.slot, name: p.name });
        this.preset = data;
        if (p.flags & 2 && !this.playing) this.user[p.slot] = { used: true, engine: p.engine, name: p.name };
        return [[0x61, [5, 0, ...idx, ...le(data.length), ...le(crc32(data))]]];
      }
    }
    if (f.cmd === 0x73) {
      if (b[1] === 1) {
        const first = b[2], n = b[3];
        return [[0x73, [1, 0, 1, first, n, ...Array.from({ length: n }, (_, k) => {
          const u = this.user[first + k];
          return [first + k, u.used ? 1 : 0, u.engine, ...name16(u.name)];
        }).flat()]]];
      }
      if (b[1] === 2) {
        const ch = b[2], slot = b[5], u = this.user[slot];
        if (!u.used) return [[0x73, [1, 3, 2]]];
        this.loads.push([ch, slot]);
        return [[0x73, [1, 0, 2, ch, u.engine, slot, ...name16(u.name)]]];
      }
    }
    return null;
  }
}

const startSound = (): Uint8Array => {
  const name = "MY SOUND";
  return Uint8Array.from([0x4e, 0x57, 0x50, 0x52, 1, 7, 1, 0, name.length, ...Array.from(name, (c) => c.charCodeAt(0)), ...new Array(16 - name.length).fill(0), 1, 16, 0, 90, 0, 0]);
};

describe("sendPack", () => {
  const p = parsePackJson(text);
  it("keeps each sound in its slot, puts the selected channel's sound back, then loads the channels", async () => {
    const fm = new FakeFm1(startSound());
    const log: string[] = [], prog: number[] = [];
    await sendPack(new Fm1(fm.wire), planPack(p), { log: (t) => log.push(t), progress: (d) => prog.push(d) });
    expect(fm.writes.slice(0, 10).map((w) => [w.flags, w.slot, w.name])).toEqual(p.sounds.map((s, i) => [3, 10 + i, deviceName(s.name)]));
    expect(fm.writes[10]).toMatchObject({ flags: 1, name: "MY SOUND" });
    expect(fm.writes).toHaveLength(11);
    expect(fm.user.slice(10, 20).map((u) => u.name)).toEqual(p.sounds.map((s) => s.name));
    expect(fm.user[10].engine).toBe(ENGINES.indexOf("FM6"));
    expect(fm.loads).toEqual([[0, 10], [1, 11], [2, 12], [3, 13], [4, 14], [5, 15]]);
    expect(prog[prog.length - 1]).toBe(17);
    expect(log[0]).toMatch(/remembered channel 1's sound \(MY SOUND\)/);
    expect(log).toContain("USER 13: VOLTAGE SCREAM");
  });
  it("sends only the sounds picked; channels whose sound is not picked are not loaded", async () => {
    const fm = new FakeFm1(startSound());
    await sendPack(new Fm1(fm.wire), planPack(p, { only: [0, 7, 3] }));
    expect(fm.writes.map((w) => w.slot)).toEqual([10, 13, 17, 0]);
    expect(fm.user.map((u, i) => (u.used ? i : -1)).filter((i) => i >= 0)).toEqual([10, 13, 17]);
    expect(fm.loads).toEqual([[0, 10], [3, 13]]);
  });
  it("without the channels: only the slots, the channel's sound back", async () => {
    const fm = new FakeFm1(startSound());
    await sendPack(new Fm1(fm.wire), planPack(p, { channels: false }));
    expect(fm.loads).toEqual([]);
    expect(decodePreset(fm.preset).name).toBe("MY SOUND");
  });
  it("refuses while the FM-1 plays, before anything is written", async () => {
    const fm = new FakeFm1(startSound());
    fm.playing = true;
    const e = await sendPack(new Fm1(fm.wire), planPack(p)).catch((x) => x);
    expect(e).toBeInstanceOf(PackSendError);
    expect(e.message).toMatch(/stop it first/);
    expect(fm.writes).toEqual([]);
  });
  it("stops at the slot that failed and says which", async () => {
    const fm = new FakeFm1(startSound());
    fm.failAt = 13;
    const e = await sendPack(new Fm1(fm.wire, { timeout: 50, tries: 1 }), planPack(p)).catch((x) => x);
    expect(e).toBeInstanceOf(PackSendError);
    expect(e.slot).toBe(13);
    expect(e.message).toMatch(/stopped at USER 14 \(HAMMER STABS\)/);
    expect(fm.writes.map((w) => w.slot)).toEqual([10, 11, 12]);
    expect(fm.loads).toEqual([]);
  });
});

describe("readSoundbank", () => {
  const index = { format: "nullwave-soundbank-index", version: 1, packs: [
    { name: "fm1-gunmetal", title: "Gunmetal (FM-1)", used_by: ["fm1"], path: "packs/fm1-gunmetal/", files: ["sounds.json"] },
    { name: "fm1-broken", title: "Broken (FM-1)", used_by: ["fm1"], path: "packs/fm1-broken/", files: ["sounds.json"] },
    { name: "gm", title: "A soundfont", used_by: ["learn"], path: "packs/gm/", files: ["gm.sf2"] },
  ] };
  const fake = (files: Record<string, unknown>) => (async (url: string) => {
    const f = files[url];
    if (f === undefined) return new Response("not found", { status: 404 });
    return new Response(typeof f === "string" ? f : JSON.stringify(f));
  }) as unknown as typeof fetch;
  it("reads the FM-1 packs the index lists, and names those it could not read", async () => {
    const got = await readSoundbank("/sb/", fake({ "/sb/index.json": index, "/sb/packs/fm1-gunmetal/sounds.json": text, "/sb/packs/fm1-broken/sounds.json": "{}" }));
    expect(got.packs.map((p) => p.pack.title)).toEqual(["Gunmetal"]);
    expect(got.packs[0].raw).toBe(text);
    expect(got.skipped).toEqual(["Broken (FM-1) (not a nullwave sound pack (format))"]);
  });
  it("throws when the index can't be read (the page then says so in one line)", async () => {
    await expect(readSoundbank("/sb/", fake({}))).rejects.toThrow(/404/);
  });
});

describe("freeStart: where a pack without slots goes", () => {
  it("is the first run of empty user slots long enough, else the pack's own start", async () => {
    const { freeStart } = await import("../../src/ui/packs");
    const used = (n: number[]) => Array.from({ length: 32 }, (_, i) => n.includes(i + 1));
    expect(freeStart(used([]), 10, 5)).toBe(1);
    expect(freeStart(used([1, 2, 3, 12]), 10, 5)).toBe(13);
    expect(freeStart(used(Array.from({ length: 30 }, (_, i) => i + 1)), 10, 5)).toBe(5);
  });
});

describe("the soundbank's four packs at once (three share USER 1-30 by type, Rainlight has no slots of its own)", () => {
  const v1 = (n: string) => parsePackJson(readFileSync(new URL(`./fixtures/v1/${n}.json`, import.meta.url), "utf8"));
  const [o, g, p, r] = ["ochre", "gunmetal", "parallax", "rainlight"].map(v1);
  it("all of them: too many for 32 slots, said in plain words", () => {
    expect(() => planPacks([{ pack: o }, { pack: g }, { pack: p }, { pack: r, start: 1 }])).toThrow(
      "Rainlight has no user slots of its own and needs 10 free ones, but only USER 31, USER 32 are left once Ochre, Gunmetal, Parallax are in. Tick fewer sounds, or send Rainlight on its own.");
  });
  it("Rainlight's sounds go to the slots the others leave free", () => {
    const two = planPacks([{ pack: o }, { pack: g }, { pack: p }, { pack: r, start: 1, only: [0, 1] }], { channels: false });
    expect(two.slots.filter((x) => x.json.name === "NIGHT SUB" || x.json.name === "GLASS ECHO").map((x) => x.slot + 1)).toEqual([31, 32]);
    const withOchre = planPacks([{ pack: o }, { pack: r, start: 1 }], { channels: false });
    expect(withOchre.slots.filter((x) => r.sounds.includes(x.json)).map((x) => x.slot + 1)).toEqual([2, 3, 5, 6, 8, 9, 11, 12, 14, 15]);
    expect(new Set(withOchre.slots.map((x) => x.slot)).size).toBe(20);
  });
  it("channels: each channel's choices name the slots the sounds really go to", () => {
    const ch = channelChoices([{ pack: o }, { pack: r, start: 1 }]);
    expect(ch[0].options.map((x) => [x.name, x.slot + 1])).toEqual([["BASALT SUB", 1], ["NIGHT SUB", 2]]);
  });
});

describe("fitPicks: more than 32 sounds picked", () => {
  const v1 = (n: string) => parsePackJson(readFileSync(new URL(`./fixtures/v1/${n}.json`, import.meta.url), "utf8"));
  const [o, g, p, r] = ["ochre", "gunmetal", "parallax", "rainlight"].map(v1);
  it("all 40: 32 fit, Rainlight's last 8 left out, and what fits plans without an error", () => {
    const fit = fitPicks([{ pack: o }, { pack: g }, { pack: p }, { pack: r, start: 1 }]);
    expect(fit.left.map((x) => x.pack.sounds[x.sound].name)).toEqual(r.sounds.slice(2).map((s) => s.name));
    const plan = planPacks(fit.picks, { channels: false });
    expect(plan.slots).toHaveLength(32);
  });
  it("what already fits is left as it is", () => {
    const fit = fitPicks([{ pack: o }, { pack: r, start: 1 }]);
    expect(fit.left).toEqual([]);
  });
});

describe("64 user slots (fm1 1.0, user_slots=64): Rainlight in USER 31-40, all 40 sounds at once", () => {
  const v1raw = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/v1/${n}.json`, import.meta.url), "utf8"));
  const [o, g, p] = ["ochre", "gunmetal", "parallax"].map((n) => parsePackJson(JSON.stringify(v1raw(n))));
  const rj = v1raw("rainlight");
  const r = parsePackJson(JSON.stringify({ ...rj, first_slot: 31, sounds: rj.sounds.map((s: object, k: number) => ({ ...s, slot: 31 + k })) }));
  const all = [{ pack: o }, { pack: g }, { pack: p }, { pack: r }];
  it("the slot count from the hello: user_slots, else 32", () => {
    const cap = (extras: Record<string, string>) => ({ extras }) as unknown as Parameters<typeof userSlotsOf>[0];
    expect(userSlotsOf(cap({ user_slots: "64" }))).toBe(64);
    expect(userSlotsOf(cap({}))).toBe(32);
    expect(userSlotsOf(cap({ user_slots: "999" }))).toBe(64);
  });
  it("on 64 slots every sound keeps its own slot: USER 1-40, nothing left out", () => {
    expect(fitPicks(all, 64).left).toEqual([]);
    const plan = planPacks(all, { channels: false, slots: 64 });
    expect(plan.slots.map((x) => x.slot + 1)).toEqual(Array.from({ length: 40 }, (_, k) => k + 1));
    expect(plan.slots.filter((x) => r.sounds.includes(x.json)).map((x) => x.slot + 1)).toEqual([31, 32, 33, 34, 35, 36, 37, 38, 39, 40]);
  });
  it("on 32 slots Rainlight's own slots are not there: it fills the free ones, 32 fit", () => {
    expect(ownSlots(r, 32)).toBeNull();
    expect(ownSlots(r, 64)).toEqual(Array.from({ length: 10 }, (_, k) => 30 + k));
    const fit = fitPicks(all, 32);
    expect(fit.left).toHaveLength(8);
    expect(planPacks(fit.picks, { channels: false, slots: 32 }).slots).toHaveLength(32);
    expect(slotOfSound(r, 0, 1, 32)).toBe(0);
    expect(slotOfSound(r, 0, 1, 64)).toBe(30);
  });
});
