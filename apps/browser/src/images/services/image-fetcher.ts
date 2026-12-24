import { IMAGE_MAX_PIXELS, pixelCount } from "./image-dimensions";
import { sniffImageKind } from "./magic-bytes";

export const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
export const IMAGE_TIMEOUT_MS = 10_000;

export const ImageFailure = {
  BAD_URL: "BAD_URL",
  HOST_NOT_ALLOWED: "HOST_NOT_ALLOWED",
  HTTP_ERROR: "HTTP_ERROR",
  NOT_AN_IMAGE: "NOT_AN_IMAGE",
  SVG: "SVG",
  TOO_LARGE: "TOO_LARGE",
  TIMEOUT: "TIMEOUT",
  NETWORK: "NETWORK",
  DECODE: "DECODE",
} as const;
export type ImageFailure = (typeof ImageFailure)[keyof typeof ImageFailure];

export class ImageError extends Error {
  constructor(readonly reason: ImageFailure) {
    super(reason);
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type FetchImageOptions = {
  /** Also checked on the address a redirect ends at. */
  isAllowedHost(host: string): boolean;
  fetch?: FetchLike | undefined;
};

/** The body, given up as soon as it passes the maximum: Content-Length may be absent or false. */
async function readBody(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader !== undefined) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > IMAGE_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new ImageError(ImageFailure.TOO_LARGE);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * Downloads a product image: no cookies, 10 s at most, a declared host at the
 * end of the redirects, an image/* type that is not SVG, 15 MB and 40 megapixels
 * at most, and magic bytes that match a raster format.
 */
export async function fetchImage(
  url: string,
  { isAllowedHost, fetch: fetchImpl = fetch }: FetchImageOptions,
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      credentials: "omit",
      redirect: "follow",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    throw new ImageError(
      name === "TimeoutError" || name === "AbortError"
        ? ImageFailure.TIMEOUT
        : ImageFailure.NETWORK,
    );
  }
  if (response.url !== "" && !isAllowedHost(new URL(response.url).hostname)) {
    await response.body?.cancel().catch(() => undefined);
    throw new ImageError(ImageFailure.HOST_NOT_ALLOWED);
  }
  if (!response.ok) {
    throw new ImageError(ImageFailure.HTTP_ERROR);
  }
  const type = (response.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("svg")) {
    throw new ImageError(ImageFailure.SVG);
  }
  if (!type.startsWith("image/") && !type.startsWith("application/octet-stream")) {
    throw new ImageError(ImageFailure.NOT_AN_IMAGE);
  }
  const declared = Number(response.headers.get("content-length") ?? "0");
  if (declared > IMAGE_MAX_BYTES) {
    throw new ImageError(ImageFailure.TOO_LARGE);
  }
  const bytes = await readBody(response);
  const kind = sniffImageKind(bytes.subarray(0, 32));
  if (kind === null) {
    throw new ImageError(ImageFailure.NOT_AN_IMAGE);
  }
  if ((pixelCount(kind, bytes) ?? 0) > IMAGE_MAX_PIXELS) {
    throw new ImageError(ImageFailure.TOO_LARGE);
  }
  return new Blob([bytes], { type: `image/${kind}` });
}
