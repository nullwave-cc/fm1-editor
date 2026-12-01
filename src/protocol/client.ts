// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// One FM-1, everything the editor speaks to it, over one Wire. No DOM: the same client serves the editor and, later,
// nullwave create.
//   const fm1 = new Fm1(wire);
//   const cap = await fm1.hello();             // 0x60
//   const params = await fm1.params.describe(); await fm1.params.watch(true);
//   await fm1.follow.focus({ channel: 0, title: "OSC", ids: [...] });
//   await fm1.sendPreset(json, { store: false });
import { decodeCapability, editorSupport, encodeCapability, type Capability, type EditorSupport } from "./capability";
import { CMD } from "./commands";
import { Files, type FileInfo } from "./files";
import { Follow } from "./follow";
import { Link, type Wire } from "./link";
import { Params } from "./params";
import { Views } from "./views";
import { decodePreset, deviceToJson, encodePreset, FLAG_PACK, FLAG_PLAY, FLAG_STORE, jsonToDevice, packName, type DevicePreset, type PresetJson } from "./preset";

export const PRESET_FILE = "preset";

export class Fm1 {
  readonly link: Link;
  readonly files: Files;
  readonly params: Params;
  readonly follow: Follow;
  readonly views: Views;
  cap: Capability | null = null;
  support: EditorSupport | null = null;
  private fileList: FileInfo[] | null = null;

  constructor(wire: Wire, opts: { timeout?: number; tries?: number } = {}) {
    this.link = new Link(wire, opts);
    this.files = new Files(this.link);
    this.params = new Params(this.link);
    this.follow = new Follow(this.link);
    this.views = new Views(this.link);
  }

  async hello(opts: { timeout?: number; tries?: number } = {}): Promise<Capability> {
    this.cap = decodeCapability(await this.link.request(CMD.CAPABILITY, encodeCapability(), opts));
    this.support = editorSupport(this.cap);
    return this.cap;
  }

  async listFiles(): Promise<FileInfo[]> {
    this.fileList = await this.files.list();
    return this.fileList;
  }

  async fileByName(name: string): Promise<FileInfo> {
    const f = (this.fileList ?? await this.listFiles()).find((x) => x.name === name)
      ?? (await this.listFiles()).find((x) => x.name === name);
    if (!f) throw new Error(`the FM-1 has no file "${name}"`);
    return f;
  }

  /** the selected channel's sound now, as a preset */
  async readPreset(): Promise<DevicePreset> {
    const f = await this.fileByName(PRESET_FILE);
    return decodePreset(await this.files.read(f.index));
  }
  async readPresetJson(tags: string[] = []): Promise<PresetJson> { return deviceToJson(await this.readPreset(), tags); }

  /** plays the preset on the selected channel; store: also keep it in user slot `slot` (FM-1 stopped; writes the flash) */
  /** the FM-1 keeps the pack a user slot's sound comes from (user slot list version 2: fm1 1.0 rc4 on) */
  get keepsPacks(): boolean { return (this.views.ver[CMD.PRESETS] ?? 1) >= 2; }
  /** pack: the pack the sound comes from, sent when this FM-1 keeps it (else left out: an older one reads nothing
   *  after the patch) */
  async sendPreset(j: PresetJson | DevicePreset, { store = false, slot = 0, pack = "" } = {}): Promise<void> {
    const pk = this.keepsPacks ? packName(pack) : "";
    const flags = FLAG_PLAY | (store ? FLAG_STORE : 0) | (pk ? FLAG_PACK : 0);
    const p = "format" in j ? { ...jsonToDevice(j, { flags, slot }), pack: pk } : { ...j, flags, slot, pack: pk };
    const f = await this.fileByName(PRESET_FILE);
    await this.files.write(f.index, encodePreset(p));
  }

  close(): void {
    this.params.close();
    this.follow.close();
    this.views.close();
    this.link.close();
  }
}
