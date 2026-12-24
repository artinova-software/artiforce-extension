import type { ImageKind } from "./magic-bytes";

/** 40 megapixels: far above any product photo, about 160 MB once decoded. */
export const IMAGE_MAX_PIXELS = 40_000_000;

/** Width and height of the first JPEG frame header (SOFn). */
function jpegSize(view: DataView): [number, number] | null {
  let offset = 2;
  while (offset + 9 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) {
      return null;
    }
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      offset += 1; // Fill byte.
      continue;
    }
    // C0 to CF are frame headers, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return [view.getUint16(offset + 7), view.getUint16(offset + 5)];
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
}

function webpSize(view: DataView): [number, number] | null {
  if (view.byteLength < 30) {
    return null;
  }
  const uint24 = (offset: number) =>
    view.getUint16(offset, true) + view.getUint8(offset + 2) * 0x10000;
  switch (view.getUint32(12)) {
    case 0x56503858: // « VP8X »
      return [uint24(24) + 1, uint24(27) + 1];
    case 0x5650384c: {
      // « VP8L »: 14 bits each, minus one.
      const bits = view.getUint32(21, true);
      return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
    }
    case 0x56503820: // « VP8  »
      return [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    default:
      return null;
  }
}

/**
 * The pixels an image decodes to, read from its header: a file of a few
 * kilobytes can declare a gigabyte of pixels. Null when the format does not
 * say it simply (AVIF, BMP) or the header is cut.
 */
export function pixelCount(kind: ImageKind, bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let size: [number, number] | null = null;
  if (kind === "png" && view.byteLength >= 24) {
    size = [view.getUint32(16), view.getUint32(20)];
  } else if (kind === "gif" && view.byteLength >= 10) {
    size = [view.getUint16(6, true), view.getUint16(8, true)];
  } else if (kind === "jpeg") {
    size = jpegSize(view);
  } else if (kind === "webp") {
    size = webpSize(view);
  }
  return size === null ? null : size[0] * size[1];
}
