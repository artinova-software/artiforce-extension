import { getAdapter } from "../adapters";
import {
  type CapturedProduct,
  capturedProductSchema,
  type PartialProduct,
} from "../model/captured-product";
import { detectUnitAfterPrice } from "../parsing/price";
import { cleanText } from "../parsing/text";
import { canonicalProductUrl } from "../parsing/url";
import { detectPackagingQuantity } from "../parsing/unit";
import { type Anchor, findGenericAnchor } from "./anchor";
import { extractFromJsonLd, type StructuredResult } from "./json-ld";
import { extractFromMeta } from "./meta";
import { extractFromMicrodata } from "./microdata";
import { resolvePriceBasis } from "./price-basis";
import { isGenericProductPage, type ProductPage } from "./product-page";

export type ExtractionResult =
  | { ok: true; product: CapturedProduct; adapterVersion: number | null }
  | { ok: false; reason: "INVALID_PRODUCT"; issues: string[] };

export function isProductPage(page: ProductPage): boolean {
  const adapter = getAdapter(page.supplier.id);
  return adapter?.isProductPage?.(page) ?? isGenericProductPage(page);
}

export function findAnchor(page: ProductPage): Anchor | null {
  const adapter = getAdapter(page.supplier.id);
  if (adapter?.findAnchor !== undefined) {
    return adapter.findAnchor(page) ?? findGenericAnchor(page.document);
  }
  return findGenericAnchor(page.document);
}

/** The first defined, non-null value. */
function pick<T>(...values: (T | null | undefined)[]): T | null {
  for (const value of values) {
    if (value !== undefined && value !== null) {
      return value;
    }
  }
  return null;
}

/** 0 is a placeholder (« 0.00 » for a visitor who is not logged in), never a price. */
function realPrice(cents: number | null | undefined): number | null {
  return cents === undefined || cents === 0 ? null : cents;
}

/** Text around the microdata price, for « HT » / « TTC » labels next to it. */
function genericPriceText(document: Document): string | null {
  const price = document.querySelector('[itemprop="price"]');
  return cleanText(price?.parentElement?.textContent ?? null, 300);
}

/**
 * Reads the product on `page`: JSON-LD, then microdata, then meta tags fill the
 * fields in that order, the adapter's `refine` has the last word, and the result
 * is validated as a CapturedProduct. Runs on click, never on page load.
 */
export function extractProduct(page: ProductPage): ExtractionResult {
  const pageUrl = page.url.href;
  const adapter = getAdapter(page.supplier.id);
  const jsonLd = extractFromJsonLd(page.document, pageUrl);
  const microdata = extractFromMicrodata(page.document, pageUrl);
  const sources: StructuredResult[] = [
    jsonLd,
    microdata,
    extractFromMeta(page.document, pageUrl),
  ].filter((source): source is StructuredResult => source !== null);
  const meta = sources[sources.length - 1];
  // The price in the page's own markup is the displayed one: it wins over a
  // JSON-LD price that differs (another variant, or HT against TTC) and is the
  // only one trusted when the variants disagree. A price of 0 is a placeholder.
  const displayedCents = microdata?.isMainProduct ? realPrice(microdata.priceCents) : null;
  const displayed =
    displayedCents !== null && displayedCents !== realPrice(jsonLd?.priceCents) ? microdata : null;
  const priceSources =
    displayed !== null ? [displayed] : jsonLd?.priceIsAmbiguous === true ? [] : sources;
  const genericCents = pick(...priceSources.map((source) => realPrice(source.priceCents)));
  const priceText = microdata === null ? genericPriceText(page.document) : microdata.priceText;

  const generic: PartialProduct = {
    designation: pick(...sources.map((source) => source.designation)) ?? undefined,
    productUrl:
      pick(meta?.productUrl, canonicalProductUrl(pageUrl), ...sources.map((s) => s.productUrl)) ??
      undefined,
    supplierCode: pick(...sources.map((source) => source.supplierCode)),
    manufacturerCode: pick(...sources.map((source) => source.manufacturerCode)),
    gtin: pick(...sources.map((source) => source.gtin)),
    brand: pick(...sources.map((source) => source.brand)),
    imageUrl: pick(...sources.map((source) => source.imageUrl)),
    priceCents: genericCents,
    currency: pick(...priceSources.map((source) => source.currency)),
    unit:
      genericCents === null || priceText === null
        ? null
        : detectUnitAfterPrice(priceText, genericCents),
    packagingQuantity: null,
    ecoContributionCents: null,
    priceIsLowerBound: priceSources.some((source) => source.priceIsLowerBound === true),
  };
  const refined = adapter?.refine?.(page, generic) ?? {};
  const merged: PartialProduct = { ...generic };
  for (const [key, value] of Object.entries(refined)) {
    if (value !== undefined) {
      (merged as Record<string, unknown>)[key] = value;
    }
  }

  const currency = (merged.currency ?? "EUR").toUpperCase();
  const priceCents = currency === "EUR" ? realPrice(merged.priceCents) : null;
  const basis = resolvePriceBasis({
    adapter: adapter?.detectPriceBasis?.(page) ?? null,
    priceText,
    priceCents,
    structured: pick(...priceSources.map((source) => source.structuredBasis)),
    supplier: page.supplier,
    lowerBound: merged.priceIsLowerBound === true,
  });

  const candidate = {
    designation: merged.designation,
    productUrl: merged.productUrl,
    supplierCode: merged.supplierCode ?? null,
    manufacturerCode: merged.manufacturerCode ?? null,
    gtin: merged.gtin ?? null,
    brand: merged.brand ?? null,
    unit: merged.unit ?? null,
    packagingQuantity:
      merged.packagingQuantity ?? detectPackagingQuantity(merged.designation ?? "") ?? null,
    priceCents,
    priceQuantity: priceCents === null ? 1 : (merged.priceQuantity ?? 1),
    currency: "EUR" as const,
    priceBasis: basis.basis,
    priceBasisSource: basis.source,
    ecoContributionCents: merged.ecoContributionCents ?? null,
    imageUrl: merged.imageUrl ?? null,
  };
  const parsed = capturedProductSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      reason: "INVALID_PRODUCT",
      issues: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    };
  }
  return { ok: true, product: parsed.data, adapterVersion: adapter?.version ?? null };
}
