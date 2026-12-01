// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
// End-to-end: the editor against the firmware's browser emulator (FM1_EMU, by default ../fm1/app/build/emu, made by
// ./build.sh --web in an fm1 tree), both served by the dev server on one origin. The editor is opened with
// ?emulator, so Web MIDI is never asked: a real FM-1 plugged into this computer is never touched.
import { defineConfig, devices } from "@playwright/test";

// NW_PORT: the dev server's port for this run (default 5178), so a run can go beside a dev server already there
const PORT = Number(process.env.NW_PORT) || 5178;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },          // (the editor's own size: every view one screen)
    launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] },
  },
  webServer: { command: "npm run dev", url: `http://localhost:${PORT}${process.env.BASE || "/fm1/editor/"}`, reuseExistingServer: !process.env.NW_RELEASE, timeout: 60_000 },
});
