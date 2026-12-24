import type { PartialProduct } from "../model/captured-product";
import { PriceBasis } from "../model/price-basis";
import { normalizeGtin } from "../parsing/gtin";
import { parseDecimal } from "../parsing/price";
import { cleanText, decodeEntities, foldForSearch } from "../parsing/text";
import { canonicalProductUrl, matchPageUrl, toHttpsUrl } from "../parsing/url";

type JsonObject = Record<string, unknown>;

export type StructuredResult = PartialProduct & {
  /** `valueAddedTaxIncluded` or an explicit HT/TTC in the offer, if any. */
  structuredBasis?: PriceBasis | null;
  /** Several variants with different prices, none of them known to be the displayed one. */
  priceIsAmbiguous?: boolean;
};

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typesOf(node: JsonObject): string[] {
  const raw = node["@type"];
  const list = Array.isArray(raw) ? raw : [raw];
  return list
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.replace(/^(?:https?:\/\/)?schema\.org\//i, "").replace(/^schema:/i, ""));
}

/** Every object node in the JSON-LD blocks, @graph and nested arrays flattened. */
export function readJsonLdNodes(document: Document): JsonObject[] {
  const nodes: JsonObject[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((entry) => visit(entry, depth + 1));
    } else if (isObject(value)) {
      nodes.push(value);
      if (Array.isArray(value["@graph"])) {
        visit(value["@graph"], depth + 1);
      }
    }
  };
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      visit(JSON.parse(script.textContent ?? ""), 0);
    } catch {
      // Malformed JSON-LD is common; skip the block.
    }
  }
  return nodes;
}

function first(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function text(value: unknown): string | null {
  const raw = first(value);
  if (isObject(raw)) {
    return text(raw["name"] ?? raw["@value"]);
  }
  return typeof raw === "string" ? cleanText(decodeEntities(raw)) : cleanText(raw);
}

function imageOf(value: unknown, base: string): string | null {
  const raw = first(value);
  if (isObject(raw)) {
    return imageOf(raw["url"] ?? raw["contentUrl"] ?? raw["@id"], base);
  }
  return toHttpsUrl(typeof raw === "string" ? decodeEntities(raw) : raw, base);
}

/** `productID: "ean:3660965018136"` carries a GTIN, not a supplier reference. */
function prefixedId(value: unknown): { kind: "gtin" | "other"; id: string } | null {
  const raw = text(value);
  if (raw === null) {
    return null;
  }
  const match = /^(ean|gtin(?:8|12|13|14)?|upc|isbn)\s*:\s*(.+)$/i.exec(raw);
  return match?.[2] === undefined ? { kind: "other", id: raw } : { kind: "gtin", id: match[2] };
}

function gtinOf(node: JsonObject): string | null {
  for (const key of ["gtin13", "gtin", "gtin14", "gtin12", "gtin8", "ean"]) {
    const gtin = normalizeGtin(first(node[key]));
    if (gtin !== null) {
      return gtin;
    }
  }
  const productId = prefixedId(node["productID"]);
  return productId?.kind === "gtin" ? normalizeGtin(productId.id) : null;
}

type OfferRead = {
  priceCents: number | null;
  currency: string | null;
  basis: PriceBasis | null;
  url: unknown;
  /** Only a « from » price is known (AggregateOffer lowPrice with a different highPrice). */
  lowerBound: boolean;
  /** Offers with different prices, none of them for this page. */
  ambiguous: boolean;
};

const isStrikethrough = (node: JsonObject) =>
  /Strikethrough|ListPrice|MSRP/i.test(String(node["priceType"] ?? ""));

/** The entries whose url is this page's, the most specific first; empty when none is. */
function forThisPage<T>(
  entries: readonly T[],
  urlsOf: (entry: T) => unknown[],
  pageUrl: string,
): T[] {
  const scored = entries.map((entry) => ({
    entry,
    score: Math.max(-1, ...urlsOf(entry).map((url) => matchPageUrl(url, pageUrl))),
  }));
  const best = Math.max(-1, ...scored.map(({ score }) => score));
  return best < 0 ? [] : scored.filter(({ score }) => score === best).map(({ entry }) => entry);
}

/** The offers a node carries, as a list of objects. */
function offersOf(node: JsonObject): JsonObject[] {
  return (Array.isArray(node["offers"]) ? node["offers"] : [node["offers"]]).filter(isObject);
}

/** Every url a variant or a product declares, its offers' included. */
function urlsOfNode(node: JsonObject): unknown[] {
  return [node["url"], node["@id"], ...offersOf(node).map((offer) => offer["url"])];
}

/** The read of the first priced candidate, ambiguous when the others cost something else. */
function sameOrAmbiguous(reads: (OfferRead | null)[]): OfferRead | null {
  const known = reads.filter((read): read is OfferRead => read !== null);
  const chosen = known.find((read) => read.priceCents !== null) ?? known[0];
  if (chosen === undefined) {
    return null;
  }
  const prices = new Set(known.map((read) => read.priceCents).filter((cents) => cents !== null));
  return prices.size > 1 ? { ...chosen, ambiguous: true } : chosen;
}

function readOffer(offers: unknown, pageUrl: string): OfferRead | null {
  const list = (Array.isArray(offers) ? offers : [offers]).filter(isObject);
  if (list.length > 1) {
    // One offer per variant: the one for this page. Without it, a price only
    // when they all agree.
    const matching = forThisPage(list, (entry) => [entry["url"], entry["@id"]], pageUrl);
    return sameOrAmbiguous(
      (matching.length > 0 ? matching : list).map((entry) => readOffer(entry, pageUrl)),
    );
  }
  const offer = list[0];
  if (offer === undefined) {
    return null;
  }
  if (typesOf(offer).includes("AggregateOffer") && Array.isArray(offer["offers"])) {
    return readOffer(offer["offers"], pageUrl);
  }
  // A struck-through « old price » specification is not the price.
  const specification = (
    Array.isArray(offer["priceSpecification"])
      ? offer["priceSpecification"]
      : [offer["priceSpecification"]]
  )
    .filter(isObject)
    .find((entry) => !isStrikethrough(entry));
  const fromLowPrice = offer["price"] === undefined && specification?.["price"] === undefined;
  const price = offer["price"] ?? specification?.["price"] ?? offer["lowPrice"];
  const lowerBound =
    fromLowPrice &&
    offer["lowPrice"] !== undefined &&
    offer["highPrice"] !== undefined &&
    parseDecimal(offer["lowPrice"]) !== parseDecimal(offer["highPrice"]);
  const vat = specification?.["valueAddedTaxIncluded"] ?? offer["valueAddedTaxIncluded"];
  const basis =
    vat === true || vat === "true"
      ? PriceBasis.TTC
      : vat === false || vat === "false"
        ? PriceBasis.HT
        : null;
  return {
    priceCents: parseDecimal(price),
    currency: text(offer["priceCurrency"] ?? specification?.["priceCurrency"]),
    basis,
    url: offer["url"],
    lowerBound,
    ambiguous: false,
  };
}

/** « Unbranded », « Sans marque »… are not brands. */
export function realBrand(brand: string | null): string | null {
  return brand === null ||
    /^(unbranded|no brand|generic|g[ée]n[ée]rique|sans marque|non renseign[ée]e?)$/i.test(brand)
    ? null
    : brand;
}

/**
 * A single-page application can leave the previous product's JSON-LD behind. It
 * is stale when it names another page and another product than the title shown;
 * a url written differently (another slug, the home page) is not enough. Two
 * names are the same product when they share at least half of their words.
 */
function isStale(node: JsonObject, document: Document, pageUrl: string): boolean {
  const url = canonicalProductUrl(node["url"], pageUrl);
  const name = text(node["name"]);
  const title = cleanText(document.querySelector("h1")?.textContent);
  if (url === null || name === null || title === null) {
    return false;
  }
  const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href");
  const path = new URL(url).pathname;
  const here = [pageUrl, canonicalProductUrl(canonical, pageUrl) ?? pageUrl];
  if (here.some((href) => new URL(href).pathname === path)) {
    return false;
  }
  const words = (value: string) =>
    new Set(
      foldForSearch(value)
        .match(/[a-z0-9]{2,}/g)
        ?.filter((word) => word.length > 2) ?? [],
    );
  const nameWords = words(name);
  const titleWords = words(title);
  const shared = [...nameWords].filter((word) => titleWords.has(word)).length;
  return shared * 2 < Math.min(nameWords.size, titleWords.size);
}

/** The product described by JSON-LD (`Product`, `ProductGroup`, `@graph`), or null. */
export function extractFromJsonLd(document: Document, pageUrl: string): StructuredResult | null {
  const nodes = readJsonLdNodes(document);
  const products = nodes.filter(
    (node) =>
      typesOf(node).some((type) => type === "Product" || type === "ProductGroup") &&
      !isStale(node, document, pageUrl),
  );
  if (products.length === 0) {
    return null;
  }
  // Prefer the product whose url/offer url is this page, then a plain Product.
  const matching = forThisPage(products, urlsOfNode, pageUrl);
  const product =
    matching[0] ?? products.find((node) => typesOf(node).includes("Product")) ?? products[0];
  if (product === undefined) {
    return null;
  }
  let offer: OfferRead | null;
  if (product["offers"] === undefined && Array.isArray(product["hasVariant"])) {
    const variants = product["hasVariant"].filter(isObject);
    const displayed = forThisPage(variants, urlsOfNode, pageUrl);
    offer = sameOrAmbiguous(
      (displayed.length > 0 ? displayed : variants).map((entry) =>
        readOffer(entry["offers"], pageUrl),
      ),
    );
  } else {
    offer = readOffer(product["offers"], pageUrl);
  }
  return {
    designation: text(product["name"]) ?? undefined,
    supplierCode:
      text(product["sku"]) ??
      ((id) => (id?.kind === "other" ? id.id : null))(prefixedId(product["productID"])),
    manufacturerCode: text(product["mpn"]),
    gtin: gtinOf(product),
    brand: realBrand(text(product["brand"] ?? product["manufacturer"])),
    imageUrl: imageOf(product["image"], pageUrl),
    productUrl: canonicalProductUrl(product["url"] ?? offer?.url, pageUrl) ?? undefined,
    priceCents: offer === null || offer.ambiguous ? null : offer.priceCents,
    currency: offer?.currency ?? null,
    structuredBasis: offer?.basis ?? null,
    priceIsLowerBound: offer?.lowerBound ?? false,
    priceIsAmbiguous: offer?.ambiguous ?? false,
  };
}
