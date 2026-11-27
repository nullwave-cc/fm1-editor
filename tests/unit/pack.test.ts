// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// Sound packs: a pack's JSON checked, the plan of slots and channels (all the sounds, or those picked), and the whole
// send against a pretend FM-1 (its "preset" file, its user slots and loads, 0x70 STATE for the transport).
import { describe, expect, it } from "vitest";
import {
  crc32, decodePreset, deviceName, ENGINES, Fm1, fromHex, overwritten, PackError, PackSendError, packToJson, parsePackJson,
  planPack, sendPack, type Frame,
} from "../../src/protocol";
import { FakeWire } from "./fake";
import GUNMETAL from "./fixtures/pack-gunmetal.json";
import V from "./fixtures/views-vectors.json";
import { readSoundbank } from "../../src/ui/packs";

const text = JSON.stringify(GUNMETAL);
const mod = (f: (o: Record<string, unknown>) => void): string => { const o = JSON.parse(text); f(o); return JSON.stringify(o); };

describe("parsePackJson", () => {
  it("reads the soundbank's Gunmetal pack", () => {
    const p = parsePackJson(text);
    expect(p.title).toBe("Gunmetal");
    expect(p.firstSlot).toBe(11);
    expect(p.sounds).toHaveLength(10);
    expect(p.sounds[0]).toMatchObject({ format: "nullwave-preset", name: "WOBBLE GROWL", engine: "ANALOG" });
    expect(p.channels.map((c) => c.channel)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(parsePackJson(packToJson(p))).toEqual(p);
  });
  it("refuses what is not a pack, or does not fit", () => {
    expect(() => parsePackJson("{")).toThrow(PackError);
    expect(() => parsePackJson(mod((o) => { o.format = "nullwave-preset"; }))).toThrow(/format/);
    expect(() => parsePackJson(mod((o) => { o.version = 2; }))).toThrow(/version 2/);
    expect(() => parsePackJson(mod((o) => { o.first_slot = 0; }))).toThrow(/first_slot/);
    expect(() => parsePackJson(mod((o) => { o.first_slot = 24; }))).toThrow(/past USER 32/);
    expect(() => parsePackJson(mod((o) => { o.sounds = []; }))).toThrow(/no sounds/);
    expect(() => parsePackJson(mod((o) => { (o.sounds as Array<Record<string, unknown>>)[3].engine = "BANJO"; }))).toThrow(/sound 4: unknown engine BANJO/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[1].channel = 7; }))).toThrow(/channel 7/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[1].channel = 1; }))).toThrow(/channel 1 twice/);
    expect(() => parsePackJson(mod((o) => { (o.channels as Array<Record<string, unknown>>)[0].sound = 10; }))).toThrow(/no sound 10/);
    expect(() => parsePackJson(mod((o) => { o.device = "fm2"; }))).toThrow(/fm2/);
  });
});

describe("planPack", () => {
  const p = parsePackJson(text);
  it("puts each sound in its slot from first_slot, the first six on channels 1-6", () => {
    const plan = planPack(p);
    expect(plan.slots.map((s) => s.slot)).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(plan.slots[2].json.name).toBe("FUZZ LEAD");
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
    expect(plan.slots.map((s) => [s.slot, s.json.name])).toEqual([[1, "GATE STAB"], [4, "NEON DREAD"], [8, "TENSION RISER"]]);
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
    expect(fm.user[10].engine).toBe(ENGINES.indexOf("ANALOG"));
    expect(fm.loads).toEqual([[0, 10], [1, 11], [2, 12], [3, 13], [4, 14], [5, 15]]);
    expect(prog[prog.length - 1]).toBe(17);
    expect(log[0]).toMatch(/remembered channel 1's sound \(MY SOUND\)/);
    expect(log).toContain("USER 13: FUZZ LEAD");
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
    expect(e.message).toMatch(/stopped at USER 14 \(CHUG GUITAR\)/);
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
