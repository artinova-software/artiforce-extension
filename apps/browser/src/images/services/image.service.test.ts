import { getSupplier } from "@artiforce-software/extension-suppliers/registry";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { product } from "../../../test/fixtures";
import { CART_KEY } from "../../cart/cart.state";
import { CartService } from "../../cart/services/cart.service";
import type { LogService } from "../../platform/logging/log.service";
import { GlobalStateProvider } from "../../platform/state/global-state";
import { fitWithin, type ImageCodec } from "./image-codec";
import type { FetchLike } from "./image-fetcher";
import { ImageService } from "./image.service";

const log: LogService = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

const fakeCodec: ImageCodec = {
  encode: vi.fn(async () => ({
    full: { dataUrl: "data:image/jpeg;base64,RlVMTA==", width: 800, height: 600, bytes: 4 },
    thumbnail: { dataUrl: "data:image/jpeg;base64,VEhVTUI=", width: 128, height: 96, bytes: 5 },
  })),
};

function respond(body: BodyInit, init: ResponseInit & { type?: string } = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": init.type ?? "image/jpeg" },
  });
}

describe("ImageService", () => {
  let cart: CartService;
  let provider: GlobalStateProvider;
  let fetchMock: Mock<FetchLike>;
  let images: ImageService;
  const supplier = getSupplier("leroy-merlin");

  beforeEach(() => {
    provider = new GlobalStateProvider({ log, canWrite: true });
    cart = new CartService({ state: provider.get(CART_KEY) });
    fetchMock = vi.fn<FetchLike>(async () => respond(JPEG));
    images = new ImageService({
      cart,
      stateProvider: provider,
      codec: fakeCodec,
      log,
      supplierFor: getSupplier,
      fetch: fetchMock,
    });
  });

  async function addAndProcess(imageUrl: string | null) {
    if (supplier === undefined) {
      throw new Error("missing supplier");
    }
    const { item } = await cart.add(product({ imageUrl }), supplier, 1);
    images.enqueue(item);
    await images.idle();
    return (await cart.get()).items.find((entry) => entry.id === item.id);
  }

  it("downloads without cookies, stores the JPEG and the thumbnail", async () => {
    const item = await addAndProcess("https://media.adeo.com/media/1/media.jpg");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://media.adeo.com/media/1/media.jpg",
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(item?.image).toMatchObject({
      status: "ready",
      width: 800,
      thumbnailDataUrl: "data:image/jpeg;base64,VEhVTUI=",
    });
    expect(await chrome.storage.local.get(`global_image_${item?.id}`)).toMatchObject({
      [`global_image_${item?.id}`]: { dataUrl: "data:image/jpeg;base64,RlVMTA==" },
    });
  });

  it("refuses hosts the supplier does not declare", async () => {
    const item = await addAndProcess("https://evil.example/a.jpg");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(item?.image).toEqual({ status: "failed", reason: "HOST_NOT_ALLOWED" });
  });

  it.each([
    ["an SVG", () => respond("<svg/>", { type: "image/svg+xml" }), "SVG"],
    ["HTML", () => respond("<html>", { type: "text/html" }), "NOT_AN_IMAGE"],
    ["fake bytes", () => respond("<html>", { type: "image/jpeg" }), "NOT_AN_IMAGE"],
    ["a 404", () => respond("", { status: 404 }), "HTTP_ERROR"],
  ])("fails on %s", async (_name, response, reason) => {
    fetchMock.mockImplementation(async () => response());
    const item = await addAndProcess("https://media.adeo.com/media/2/media.jpg");
    expect(item?.image).toEqual({ status: "failed", reason });
  });

  it("retries network errors up to three times", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    let item = await addAndProcess("https://media.adeo.com/media/3/media.jpg");
    expect(item?.image).toEqual({ status: "pending", attempts: 1 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await images.resumePending();
      await images.idle();
    }
    item = (await cart.get()).items[0];
    expect(item?.image).toEqual({ status: "failed", reason: "NETWORK" });
  });

  it("stops reading a body that passes the maximum, whatever it declares", async () => {
    let read = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        read += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
    });
    fetchMock.mockResolvedValue(respond(body));
    const item = await addAndProcess("https://media.adeo.com/media/4/media.jpg");
    expect(item?.image).toEqual({ status: "failed", reason: "TOO_LARGE" });
    expect(read).toBeLessThan(20);
  });

  it("refuses a few bytes that declare hundreds of megapixels", async () => {
    const png = new Uint8Array(33);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    png.set([0, 0, 0x3e, 0x80, 0, 0, 0x3e, 0x80], 16);
    fetchMock.mockResolvedValue(respond(png, { type: "image/png" }));
    const item = await addAndProcess("https://media.adeo.com/media/5/media.png");
    expect(item?.image).toEqual({ status: "failed", reason: "TOO_LARGE" });
  });

  it("refuses a redirect that leaves the declared hosts", async () => {
    const response = respond(JPEG);
    Object.defineProperty(response, "url", { value: "https://evil.example/a.jpg" });
    fetchMock.mockResolvedValue(response);
    const item = await addAndProcess("https://media.adeo.com/media/6/media.jpg");
    expect(item?.image).toEqual({ status: "failed", reason: "HOST_NOT_ALLOWED" });
  });

  it("gives up on an image that stopped the service worker three times", async () => {
    const item = await addAndProcess(null);
    if (item === undefined || supplier === undefined) {
      throw new Error("missing item");
    }
    await cart.add(product({ imageUrl: "https://media.adeo.com/media/7/media.jpg" }), supplier, 1);
    await cart.setImage(item.id, { status: "pending", attempts: 3 });
    await images.resumePending();
    await images.idle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await cart.get()).items[0]?.image).toEqual({ status: "failed", reason: "DECODE" });
  });

  it("downloads the new image of a product captured again meanwhile", async () => {
    if (supplier === undefined) {
      throw new Error("missing supplier");
    }
    const next = "https://media.adeo.com/media/9/media.jpg";
    fetchMock.mockImplementationOnce(async () => {
      images.enqueue((await cart.add(product({ imageUrl: next }), supplier, 1)).item);
      return respond(JPEG);
    });
    const item = await addAndProcess("https://media.adeo.com/media/8/media.jpg");
    expect(fetchMock).toHaveBeenLastCalledWith(next, expect.anything());
    expect(item?.image).toMatchObject({ status: "ready" });
  });

  it("skips items without an image and removes orphans", async () => {
    const item = await addAndProcess(null);
    expect(item?.image).toEqual({ status: "none" });
    await chrome.storage.local.set({
      "global_image_00000000-0000-4000-8000-000000000000": { dataUrl: "x" },
    });
    await images.removeOrphans();
    expect(await chrome.storage.local.get(null)).not.toHaveProperty(
      "global_image_00000000-0000-4000-8000-000000000000",
    );
  });
});

describe("fitWithin", () => {
  it("scales down to the longest side, never up", () => {
    expect(fitWithin(4000, 3000, 1024)).toEqual({ width: 1024, height: 768 });
    expect(fitWithin(300, 200, 1024)).toEqual({ width: 300, height: 200 });
  });
});
