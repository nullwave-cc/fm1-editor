// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// 0x70 STATE, 0x71 STEPS, 0x72 SONG + SCENES, 0x73 PRESETS against the host simulator's own bytes
// (fixtures/views-vectors.json, captured from nullwave_host --serve on the editor-follow tree) and the four request
// frames docs/EDITOR-PROTOCOL.md lists.
import { describe, expect, it } from "vitest";
import {
  CHF, decodeBar, decodeFactory, decodeFrame, decodeLoaded, decodePlayhead, decodeSceneWritten, decodeScenes, decodeSongAnswer,
  decodeState, decodeUser, decodeView, encodeFactory, encodeFrame, encodeLoad, encodePlayhead, encodeSceneWrite, encodeScenes,
  encodeSong, encodeSongWrite, encodeStateGet, encodeStateSubscribe, encodeStepsRead, encodeStepsWrite, encodeUser, fromHex, hex,
  isPush, isViewPush, Link, NF, ratchet, TR, ViewError, Views, withRatchet, type Note,
} from "../../src/protocol";
import { FakeWire } from "./fake";
import V from "./fixtures/views-vectors.json";

type K = keyof typeof V;
const body = (k: K) => fromHex(V[k].body);
const reqBody = (k: K) => Array.from(decodeFrame(fromHex((V[k] as { req: string }).req))!.body);
const frameOf = (k: K) => decodeFrame(fromHex(V[k].ans))!;
const NOTES: Note[] = [
  { step: 0, offset: 0, note: 60, velocity: 100, length: 4, flags: 0 },
  { step: 4, offset: 0, note: 64, velocity: 90, length: 4, flags: 0 },
  { step: 8, offset: 2, note: 67, velocity: 80, length: 255, flags: NF.DRONE },
];

describe("the spec's request frames", () => {
  it("are encoded byte for byte", () => {
    expect(hex(encodeFrame(0x70, encodeStateGet())).toUpperCase()).toBe("F0 00 32 41 13 00 00 40 00 00 7C 03 F7");
    expect(hex(encodeFrame(0x71, encodeStepsRead(0, 0))).toUpperCase()).toBe("F0 00 32 45 23 00 00 40 00 00 00 00 70 0F F7");
    expect(hex(encodeFrame(0x72, encodeScenes())).toUpperCase()).toBe("F0 00 32 49 13 00 00 40 00 00 7C 03 F7");
    expect(hex(encodeFrame(0x73, encodeFactory(13))).toUpperCase()).toBe("F0 00 32 4D 1B 00 00 40 00 00 1A 44 07 F7");
  });
  it("match what the test sent the simulator", () => {
    expect(encodeStateSubscribe(true)).toEqual(reqBody("state_sub"));
    expect(encodeStateSubscribe(false)).toEqual(reqBody("state_unsub"));
    expect(encodeStepsWrite(0, 0, NOTES)).toEqual(reqBody("steps_write"));
    expect(encodePlayhead(0, true)).toEqual(reqBody("steps_play_on"));
    expect(encodeSceneWrite(2, { patterns: [1, 1, 1, 1, 1, 1], mute: 0b10, solo: 0, levels: [90, 90, 90, 90, 90, 90] })).toEqual(reqBody("scene_write"));
    expect(encodeSongWrite({ end: 1, steps: [{ scene: 0, bars: 2, repeats: 1 }, { scene: 1, bars: 2, repeats: 2 }, { scene: 0, bars: 1, repeats: 1 }] })).toEqual(reqBody("song_write"));
    expect(encodeSong()).toEqual(reqBody("song"));
    expect(encodeUser(0, 16)).toEqual(reqBody("presets_user"));
    expect(encodeLoad(0, 0, 1, 2)).toEqual(reqBody("presets_load"));
  });
  it("refuse what the FM-1 would refuse", () => {
    expect(() => encodeStepsWrite(0, 0, [{ ...NOTES[0], note: 200 }])).toThrow(RangeError);
    expect(() => encodeSongWrite({ end: 0, steps: [{ scene: 0, bars: 1, repeats: 17 }] })).toThrow(RangeError);
    expect(() => encodeSceneWrite(16, { patterns: [0, 0, 0, 0, 0, 0], mute: 0, solo: 0, levels: [0, 0, 0, 0, 0, 0] })).toThrow(RangeError);
    expect(() => encodeUser(0, 17)).toThrow(RangeError);
  });
});

describe("0x70 STATE", () => {
  it("decodes the simulator's state: stopped, 120 BPM, six channels", () => {
    const s = decodeState(body("state_get"));
    expect(body("state_get").length).toBe(162);
    expect(s).toMatchObject({ transport: 0, bpm: 120, channel: 0, bars: 1, bar: null, step: null, battery: 100, usbPower: false, scene: 0, queued: null, rec: 0 });
    expect(s.channels).toHaveLength(6);
    expect(s.channels[0]).toMatchObject({ engine: 0, level: 100, name: "ANALOG", bars: 1 });
    expect(s.channels[0].flags & CHF.HEARD).toBeTruthy();
    expect(s.channels[5]).toMatchObject({ engine: 12, name: "DRUMS" });
  });
  it("decodes a push: playing, a bar and a step", () => {
    const f = frameOf("state_push");
    expect(isPush(f)).toBe(true);
    expect(isViewPush(f)).toBe(true);
    const s = decodeState(f.body);
    expect(s.transport & TR.PLAYING).toBeTruthy();
    expect(s.bar).toBe(0);
    expect(s.step).toBe(3);
  });
  it("a preset loaded shows in the state", () => {
    expect(decodeState(body("state_after_load")).channels[0]).toMatchObject({ engine: 1, preset: 2, name: "FM6" });
  });
  it("a version the firmware doesn't read: status 1", () => {
    expect(() => decodeState(body("state_bad_version"))).toThrow(ViewError);
    expect(decodeView(body("state_bad_version")).status).toBe(1);
  });
});

describe("0x71 STEPS", () => {
  it("reads the bar written, the drone flagged", () => {
    const b = decodeBar(body("steps_read"));
    expect(b).toMatchObject({ channel: 0, bar: 0, bars: 1, div: 0 });
    expect(b.notes).toEqual(NOTES);
    expect(decodeBar(body("steps_write")).notes).toEqual(NOTES);
  });
  it("says out of range and busy", () => {
    const e = (() => { try { decodeBar(body("steps_range")); } catch (x) { return x as ViewError; } })()!;
    expect(e.status).toBe(3);
    const busy = (() => { try { decodeBar(body("steps_busy")); } catch (x) { return x as ViewError; } })()!;
    expect(busy.busy).toBe(true);
  });
  it("decodes the playhead push, and its stop", () => {
    expect(decodePlayhead(frameOf("steps_push"))).toEqual({ channel: 0, bar: 0, step: 2 });
    expect(decodePlayhead(frameOf("push_steps_play_off"))).toEqual({ channel: 0, bar: null, step: null });
    expect(decodePlayhead(frameOf("steps_read"))).toBeNull();
  });
  it("keeps ratchets in the flags' low bits", () => {
    expect(ratchet({ ...NOTES[0], flags: 3 | NF.FILL })).toBe(4);
    expect(withRatchet(NF.DRONE | 3, 2)).toBe(NF.DRONE | 1);
  });
});

describe("0x72 SONG + SCENES", () => {
  it("reads the sixteen scenes, the one written among them", () => {
    const sc = decodeScenes(body("scenes"));
    expect(sc).toHaveLength(16);
    expect(sc[2]).toMatchObject({ patterns: [1, 1, 1, 1, 1, 1], mute: 2, solo: 0, levels: [90, 90, 90, 90, 90, 90] });
    expect(decodeSceneWritten(body("scene_write")).scene).toBe(2);
  });
  it("reads the song: A1 A2 A1, END STOP", () => {
    const s = decodeSongAnswer(body("song"));
    expect(s).toEqual({ end: 1, mode: 0, steps: [{ scene: 0, bars: 2, repeats: 1 }, { scene: 1, bars: 2, repeats: 2 }, { scene: 0, bars: 1, repeats: 1 }] });
    expect(decodeSongAnswer(body("song_write"))).toEqual(s);
  });
});

describe("0x73 PRESETS", () => {
  it("lists SUPER's seven, SUPERSAW first", () => {
    const f = decodeFactory(body("presets_factory_super"));
    expect(f.engine).toBe(13);
    expect(f.presets).toHaveLength(7);
    expect(f.presets[0]).toEqual({ index: 0, name: "SUPERSAW" });
  });
  it("lists user slots 1-16, empty", () => {
    const u = decodeUser(body("presets_user"));
    expect(u).toHaveLength(16);
    expect(u[0]).toEqual({ slot: 0, used: false, engine: null, name: "" });
  });
  it("version 2 (fm1 1.0 rc4): asked as 2, each slot with its pack", () => {
    expect(encodeUser(16, 2, 2)).toEqual([2, 1, 16, 2]);
    const nm = (t: string) => [...Array.from(t, (c) => c.charCodeAt(0)), ...new Array(16 - t.length).fill(0)];
    const b = Uint8Array.from([2, 0, 1, 16, 2, 16, 1, 9, ...nm("CARAVAN"), ...nm("OCHRE"), 17, 1, 0, ...nm("MY BASS"), ...nm("")]);
    expect(decodeUser(b)).toEqual([{ slot: 16, used: true, engine: 9, name: "CARAVAN", pack: "OCHRE" }, { slot: 17, used: true, engine: 0, name: "MY BASS", pack: "" }]);
  });
  it("loads FM6's third, FM BASS; an empty slot is out of range", () => {
    expect(decodeLoaded(body("presets_load"))).toEqual({ channel: 0, engine: 1, preset: 2, name: "FM BASS" });
    expect(() => decodeLoaded(body("presets_load_empty"))).toThrow(ViewError);
  });
});

describe("Views client", () => {
  it("passes over pushes while it waits, and routes them", async () => {
    const st = Array.from(body("state_get")), push = Array.from(frameOf("state_push").body), head = Array.from(frameOf("steps_push").body);
    const w = new FakeWire((f) => (f.cmd === 0x70 ? [[0x70, push], [0x71, head], [0x70, st]] : null));
    const v = new Views(new Link(w));
    const pushes: string[] = [];
    v.onstate = (s) => pushes.push(`state ${s.step}`);
    v.onplayhead = (p) => pushes.push(`head ${p.step}`);
    const s = await v.state();
    expect(s.bar).toBeNull();
    expect(pushes).toEqual(["state 3", "head 2"]);
  });
});
