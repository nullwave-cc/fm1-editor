// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// editor=nullwave/3: the commands' versions (editor_cmds), STATE version 2 and its transport ops (PLAY, REC, TEMPO,
// LAUNCH, MODE), STEPS version 2, a scene written, the kit's lanes and the global parameters (0xF000 on), against the
// host simulator's own bytes (fixtures/views3-vectors.json, captured from nullwave_host --serve on editor-follow) and
// the request frames docs/EDITOR-PROTOCOL.md lists.
import { describe, expect, it } from "vitest";
import {
  decodeBar, decodeCapability, decodeFrame, decodeInfo, decodeLanes, decodeSceneWritten, decodeSet, decodeState, decodeStateOp,
  decodeValues, editorCommands, editorSupport, encodeFrame, encodeLanes, encodeLaunch, encodeMode, encodePlay, encodeRec,
  encodeStateGet, encodeStepsRead, encodeStepsWrite, encodeTempo, fromHex, hex, Link, MODE, REC_OP, stepsInBar, timeOfDiv, TR,
  VST, ViewError, Views,
} from "../../src/protocol";
import { FakeWire } from "./fake";
import V from "./fixtures/views3-vectors.json";

type K = Exclude<keyof typeof V, "globals">;
const body = (k: K) => fromHex(V[k].body);
const reqBody = (k: K) => Array.from(decodeFrame(fromHex((V[k] as { req: string }).req))!.body);

describe("the capability's tags", () => {
  it("names nullwave/3 and each command's version", () => {
    const c = decodeCapability(body("capability"));
    expect(c.extras.editor).toBe("nullwave/3");
    expect(editorCommands(c)).toEqual({ 0x70: 2, 0x71: 2, 0x72: 1, 0x73: 1, 0x74: 1, 0x75: 1, 0x76: 1 });
    const s = editorSupport(c);
    expect(s.level).toBe("full");
    expect(s.cmds).toEqual({ 0x70: 2, 0x71: 2, 0x72: 1, 0x73: 1, 0x74: 1, 0x75: 1, 0x76: 1 });
  });
  it("speaks no more than the editor knows, and version 1 without editor_cmds", () => {
    const cap = (extras: Record<string, string>) => ({ extras }) as never;
    expect(editorSupport(cap({ editor: "nullwave/3", editor_cmds: "70:9,71:1,7f:3" })).cmds).toEqual({ 0x70: 2, 0x71: 1 });
    expect(editorSupport(cap({ editor: "nullwave/3" })).cmds[0x70]).toBe(1);
    expect(editorSupport(cap({ editor: "nullwave/2" })).cmds[0x70]).toBeUndefined();
  });
});

describe("the spec's new request frames", () => {
  it("are encoded byte for byte", () => {
    const f = (cmd: number, b: number[]) => hex(encodeFrame(cmd, b)).toUpperCase();
    expect(f(0x70, encodePlay(true, 1))).toBe("F0 00 32 41 1B 00 00 40 00 02 02 6C 07 F7");
    expect(f(0x70, encodeTempo(125.5, 1))).toBe("F0 00 32 41 23 00 00 40 00 04 4E 13 78 00 F7");
    expect(f(0x70, encodeLaunch(1, 1))).toBe("F0 00 32 41 1B 00 00 40 00 05 02 60 07 F7");
    expect(f(0x71, encodeStepsRead(0, 0, 2))).toBe("F0 00 32 45 23 00 00 00 01 00 00 00 68 0F F7");
    expect(f(0x73, encodeLanes(5))).toBe("F0 00 32 4D 1B 00 00 40 00 03 0A 58 07 F7");
  });
  it("match what the simulator was sent", () => {
    expect(encodeStateGet(2)).toEqual(reqBody("state2_get"));
    expect(encodePlay(true, 2)).toEqual(reqBody("play"));
    expect(encodePlay(false, 2)).toEqual(reqBody("stop"));
    expect(encodeRec(REC_OP.ARM, 2)).toEqual(reqBody("rec_arm"));
    expect(encodeRec(REC_OP.OFF, 2)).toEqual(reqBody("rec_off"));
    expect(encodeTempo(125.5, 2)).toEqual(reqBody("tempo"));
    expect(encodeLaunch(1, 2)).toEqual(reqBody("launch"));
    expect(encodeMode(MODE.SONG, 2)).toEqual(reqBody("mode_song"));
    expect(encodeStepsWrite(5, 0, [{ step: 0, offset: 0, note: 36, velocity: 100, length: 4, flags: 0 }, { step: 4, offset: 0, note: 38, velocity: 90, length: 4, flags: 0 }], 2))
      .toEqual(reqBody("steps2_write_ch6"));
    expect(() => encodeTempo(30)).toThrow(RangeError);
    expect(() => encodeTempo(241)).toThrow(RangeError);
  });
});

describe("0x70 STATE version 2", () => {
  it("is 186 bytes with each channel's time", () => {
    expect(body("state2_get").length).toBe(186);
    const s = decodeState(body("state2_get"));
    expect(s.version).toBe(2);
    expect(s.bpm).toBe(120);
    expect(s.channels[0]).toMatchObject({ engine: 0, name: "ANALOG", time: { div: 0, stepTicks: 24, beats: 4, unit: 4 } });
    expect(stepsInBar(s.channels[0].time!)).toBe(16);
    expect(s.channels[5].name).toBe("DRUMS");
  });
  it("answers each transport op with the state after it", () => {
    expect(decodeState(body("play")).transport & TR.PLAYING).toBeTruthy();
    expect(decodeState(body("state2_push")).step).toBe(2);
    expect(decodeState(body("stop")).transport & TR.PLAYING).toBe(0);
    expect(decodeState(body("rec_arm"))).toMatchObject({ rec: 1 });
    expect(decodeState(body("rec_arm")).transport & TR.REC_ARMED).toBeTruthy();
    expect(decodeState(body("rec_off")).rec).toBe(0);
    expect(decodeState(body("tempo")).bpm).toBe(125.5);
    expect(decodeState(body("launch")).scene).toBe(1);
    expect(decodeState(body("mode_song")).transport & TR.SONG).toBeTruthy();
    expect(decodeState(body("mode_loop")).transport & TR.SONG).toBe(0);
  });
  it("a refused op: its status, and the state as it was", () => {
    const r = decodeStateOp(body("tempo_range"));
    expect(r.status).toBe(VST.RANGE);
    expect(r.state!.bpm).toBe(125.5);
    const b = decodeStateOp(body("tempo_busy"));
    expect(b.status).toBe(VST.BUSY);
    expect(() => decodeState(body("tempo_busy"))).toThrow(ViewError);
  });
});

describe("0x71 STEPS version 2 and the kit's lanes", () => {
  it("reads the pattern's time", () => {
    const b = decodeBar(body("steps2_read"));
    expect(b.time).toEqual({ div: 0, stepTicks: 24, beats: 4, unit: 4 });
    expect(b.bars).toBe(1);
    expect(decodeBar(body("steps1_read")).time).toEqual(timeOfDiv(0));
    expect(decodeBar(body("steps2_write_ch6")).notes.map((n) => n.note)).toEqual([36, 38]);
  });
  it("lists DRUM's eight lanes, none on a synth", () => {
    const d = decodeLanes(body("lanes_drum"));
    expect(d.channel).toBe(5);
    expect(d.lanes.map((l) => `${l.name} ${l.note}`)).toEqual(["KICK 36", "SNARE 38", "CLAP 39", "HATCL 42", "HATOP 46", "TOM 45", "RIM 37", "BELL 56"]);
    expect(decodeLanes(body("lanes_synth")).lanes).toEqual([]);
  });
});

describe("0x72 a scene written", () => {
  it("answers the scene as it is now", () => {
    const w = decodeSceneWritten(body("scene_write"));
    expect(w.scene).toBe(3);
    expect(w.data).toMatchObject({ patterns: [2, 2, 2, 2, 2, 2], mute: 1, solo: 0, levels: [80, 80, 80, 80, 80, 80] });
  });
});

describe("global parameters (0xF000 on)", () => {
  it("are described in groups key, midi, clock", () => {
    expect(V.globals.map((g) => g[2])).toEqual([...Array(6).fill("key"), ...Array(8).fill("midi"), ...Array(3).fill("clock")]);
    const i = decodeInfo(body("info_root"));
    expect(i.param).toMatchObject({ id: 0xf000, name: "ROOT", groupIndex: 6, min: 0, max: 11, type: "enum" });
  });
  it("are set and read as any parameter", () => {
    expect(decodeSet(body("set_root"))).toEqual({ status: 0, id: 0xf000, value: 2 });
    expect([...decodeValues(body("get_globals")).values]).toEqual([[0xf000, 2], [0xf010, 1], [0xf022, 0]]);
  });
});

describe("Views client, version 2", () => {
  it("speaks the version it is given, and throws a refused op", async () => {
    const w = new FakeWire((f) => (f.body[1] === 4 ? [[0x70, Array.from(body("tempo_busy"))]] : [[0x70, Array.from(body("play"))]]));
    const v = new Views(new Link(w));
    v.ver[0x70] = 2;
    expect((await v.play(true)).transport & TR.PLAYING).toBeTruthy();
    expect(w.sent[0].body[0]).toBe(2);
    const e = await v.tempo(130).catch((x) => x);
    expect(e).toBeInstanceOf(ViewError);
    expect(e.busy).toBe(true);
  });
});
