// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// The editor is served at /fm1/editor/ on nullwave.cc; BASE overrides it. The emulator lives at /fm1/emulator/ on the same origin, so the two pages talk over its
// BroadcastChannel. In development (npm run dev, npm run e2e) the dev server serves the emulator at that same path. FM1_EMU names the emulator's folder (an fm1 tree's
// app/build/emu, made by ./build.sh --web); by default ../fm1/app/build/emu. The sound packs come from the soundbank:
// SOUNDBANK_URL at build (by default its release on GitHub); in development the dev server serves SOUNDBANK_DIR (by
// default ../soundbank) at /soundbank/ and the editor reads them there.
import { defineConfig, type Plugin } from "vite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";

// the versions the build carries: EDITOR_VERSION (else package.json's) and FM1_VERSION, the firmware it goes with
const PKG = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const VERSION = process.env.EDITOR_VERSION || PKG.version;
const FW_VERSION = process.env.FM1_VERSION || "dev";

const EMU = resolve(process.env.FM1_EMU || "../fm1/app/build/emu");
const MOUNT = "/fm1/emulator/";
const BANK = resolve(process.env.SOUNDBANK_DIR || "../soundbank");
const BANK_MOUNT = "/soundbank/";
const BANK_RELEASE = "https://raw.githubusercontent.com/nullwave-cc/soundbank/1.1.0/";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".svg": "image/svg+xml", ".png": "image/png",
  ".webp": "image/webp", ".woff2": "font/woff2", ".bin": "application/octet-stream",
};

/** a folder served at mount by the dev and preview servers: the emulator, the soundbank */
function folder(name: string, mount: string, root: string): Plugin {
  const serve = (url: string | undefined, res: import("node:http").ServerResponse, next: () => void) => {
    if (!url || !url.startsWith(mount)) return next();
    const path = decodeURIComponent(url.slice(mount.length).split("?")[0]) || "index.html";
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) return next();
    const f = existsSync(file) && statSync(file).isDirectory() ? join(file, "index.html") : file;
    if (!existsSync(f)) { res.statusCode = 404; res.end("not found"); return; }
    res.setHeader("Content-Type", TYPES[extname(f)] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    res.end(readFileSync(f));
  };
  return {
    name,
    configureServer(server) { server.middlewares.use((req, res, next) => serve(req.url, res, next)); },
    configurePreviewServer(server) { server.middlewares.use((req, res, next) => serve(req.url, res, next)); },
  };
}

export default defineConfig(({ command }) => ({
  base: process.env.BASE || "/fm1/editor/",
  plugins: [folder("fm1-emulator", MOUNT, EMU), folder("soundbank", BANK_MOUNT, BANK)],
  define: {
    __EDITOR_VERSION__: JSON.stringify(VERSION), __FW_VERSION__: JSON.stringify(FW_VERSION),
    __SOUNDBANK_URL__: JSON.stringify(process.env.SOUNDBANK_URL || (command === "serve" ? BANK_MOUNT : BANK_RELEASE)),
  },
  server: { port: Number(process.env.NW_PORT) || 5178, strictPort: true },
  preview: { port: 5179, strictPort: true },
  build: { target: "es2022", sourcemap: false },
  test: { include: ["tests/unit/**/*.test.ts"], environment: "node" },
}) as import("vite").UserConfig);
