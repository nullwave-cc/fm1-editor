// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 nullwave contributors
import { describe, expect, it } from "vitest";
import { older, parseVersion, readOffered, updateHint } from "../../src/lib/versions";

describe("versions", () => {
  it("parses plain versions only", () => {
    expect(parseVersion("0.1.0")).toEqual([0, 1, 0]);
    expect(parseVersion("v1.2")).toEqual([1, 2, 0]);
    expect(parseVersion("nullwave 0.1.10")).toEqual([0, 1, 10]);
    expect(parseVersion("0.2-dev")).toBeNull();
  });
  it("compares by number, not by text", () => {
    expect(older("0.1.9", "0.1.10")).toBe(true);
    expect(older("0.2.0", "0.1.10")).toBe(false);
    expect(older("0.1.0", "0.1.0")).toBe(false);
    expect(older("0.2-dev", "0.1.0")).toBe(false);
  });
  it("reads versions.json and says when the FM-1 is behind", () => {
    const o = readOffered({ fm1: "0.1.1", editor: "0.1.1", protocol: "nullwave/3" });
    expect(o).toEqual({ fm1: "0.1.1", editor: "0.1.1", protocol: "nullwave/3" });
    expect(updateHint("0.1.0", o)).toEqual({ runs: "0.1.0", has: "0.1.1" });
    expect(updateHint("0.1.1", o)).toBeNull();
    expect(updateHint(undefined, o)).toBeNull();
    expect(readOffered({ fm1: 3 })).toBeNull();
    expect(readOffered(null)).toBeNull();
  });
});
