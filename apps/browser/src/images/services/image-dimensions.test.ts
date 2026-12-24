import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { pixelCount } from "./image-dimensions";

const bytes = (...values: (number | string)[]) =>
  new Uint8Array(
    values.flatMap((value) =>
      typeof value === "string" ? [...value].map((c) => c.charCodeAt(0)) : [value],
    ),
  );
const PNG_HEAD = [0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, "IHDR"] as const;

describe("pixelCount", () => {
  it("reads real files", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    const icon = new Uint8Array(readFileSync(join(root, "src", "images", "icon-48.png")));
    expect(pixelCount("png", icon)).toBe(48 * 48);
    const photo = new Uint8Array(readFileSync(join(root, "test", "e2e", "assets", "perceuse.jpg")));
    expect(pixelCount("jpeg", photo)).toBeGreaterThan(10_000);
  });

  it("reads PNG, GIF and WebP headers", () => {
    expect(pixelCount("png", bytes(...PNG_HEAD, 0, 0, 0x3e, 0x80, 0, 0, 0x3e, 0x80))).toBe(
      16_000 * 16_000,
    );
    expect(pixelCount("gif", bytes("GIF89a", 0x20, 0x03, 0x58, 0x02))).toBe(800 * 600);
    const vp8x = bytes("RIFF", 0, 0, 0, 0, "WEBPVP8X", 10, 0, 0, 0, 0, 0, 0, 0);
    expect(pixelCount("webp", bytes(...vp8x, 0x1f, 0x03, 0, 0x57, 0x02, 0))).toBe(800 * 600);
  });

  it("gives null for a cut header or a format it does not read", () => {
    expect(pixelCount("png", bytes(...PNG_HEAD))).toBeNull();
    expect(pixelCount("jpeg", bytes(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3))).toBeNull();
    expect(pixelCount("avif", bytes("anything"))).toBeNull();
  });
});
