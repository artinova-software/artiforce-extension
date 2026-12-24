import { PriceBasis } from "../model/price-basis";
import type { Unit } from "../model/captured-product";
import { foldForSearch, normalizeSpaces } from "./text";
import { detectUnit } from "./unit";

export type ParsedPrice = {
  cents: number;
  /** A « À partir de » price: a lower bound, not the price of this product. */
  lowerBound: boolean;
  /** HT/TTC when the label says so, UNKNOWN when it says both, null when it says nothing. */
  basis: PriceBasis | null;
};

const MAX_CENTS = 100_000_000;

/** Integer cents from an integer part and a decimal part, rounding half up on the third digit. */
function toCents(integerPart: string, fraction: string): number | null {
  const integer = integerPart.replace(/\D/g, "");
  if (integer.length === 0 || integer.length > 9) {
    return null;
  }
  const padded = `${fraction}000`;
  let cents = Number(integer) * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) {
    cents += 1;
  }
  return cents <= MAX_CENTS ? cents : null;
}

/**
 * A machine price (`"24.90"`, `"24"`, `24.9`, `"24,90"` from careless JSON-LD) to
 * integer cents. The value is read as a string: no float arithmetic.
 */
export function parseDecimal(value: unknown): number | null {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) {
      return null;
    }
    return parseDecimal(value.toFixed(3));
  }
  if (typeof value !== "string") {
    return null;
  }
  const match = /^\s*(\d+)(?:[.,](\d+))?\s*$/.exec(value);
  if (match === null) {
    return null;
  }
  return toCents(match[1] ?? "", match[2] ?? "");
}

/**
 * An amount: « 1 234,56 », « 1.234,56 », « 1,234.56 », « 24€90 », « 0,345 ». A comma
 * groups thousands only before a decimal point: « 1,234 € » is 1,234 €, a price
 * per metre or per piece written with three decimals.
 */
const AMOUNT =
  /(?<![\d.,])([1-9]\d{0,2}(?:,\d{3})+(?=\.\d{1,2}(?!\d))|[1-9]\d{0,2}(?:[ .]\d{3})+|\d+)(?:[.,](\d{1,4}))?(?!\d)(?:\s?€\s?(\d{2})(?!\d))?/g;

function centsOf(match: RegExpMatchArray): number | null {
  const [, integerPart = "", decimals, splitDecimals] = match;
  return toCents(integerPart, decimals ?? splitDecimals ?? "");
}

/** The amount closest to a euro sign: « Lot de 10 : 24,90 € » is 24,90, not 10. */
function pickAmount(text: string): RegExpExecArray | null {
  const matches = [...text.matchAll(AMOUNT)];
  const nearEuro = matches.find((match) => {
    const before = text.slice(Math.max(0, match.index - 2), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 4);
    return match[0].includes("€") || /€\s?$/.test(before) || /^\s?(?:€|eur\b)/i.test(after);
  });
  if (nearEuro !== undefined) {
    return nearEuro as RegExpExecArray;
  }
  // Without a euro sign, a number is a price only alone or next to HT or TTC:
  // « Livraison sous 24h, prix sur demande » holds none.
  const isPrice = /^[\d\s.,]+$/.test(text) || /€|\beur|\b(?:ht|ttc)\b/i.test(text);
  return ((isPrice ? matches[0] : undefined) ?? null) as RegExpExecArray | null;
}

const TTC =
  /(?:^|[^a-z])(?:ttc|t\.t\.c)(?![a-z0-9])|toutes taxes comprises|tva incluse|tva comprise/;
const HT = /(?:^|[^a-z])(?:ht|h\.t)(?![a-z0-9])|hors taxes?|hors tva/;

/** The basis `text` names: null for none, UNKNOWN when it names both. */
function readBasis(text: string): PriceBasis | null {
  const folded = foldForSearch(normalizeSpaces(text));
  const ttc = TTC.test(folded);
  const ht = HT.test(folded);
  if (ttc && ht) {
    return PriceBasis.UNKNOWN;
  }
  return ttc ? PriceBasis.TTC : ht ? PriceBasis.HT : null;
}

/**
 * HT or TTC when the text says so. « 120,00 € TTC 100,00 € HT » says both: the
 * label of the amount `cents` decides, and without one the answer is UNKNOWN, so
 * the member confirms. Null when the text says nothing.
 */
export function detectBasisInText(raw: string, cents?: number | null): PriceBasis | null {
  const text = normalizeSpaces(raw);
  const basis = readBasis(text);
  if (basis !== PriceBasis.UNKNOWN || cents === undefined || cents === null) {
    return basis;
  }
  const amounts = [...text.matchAll(AMOUNT)];
  // « HT : 100 € TTC : 120 € » labels come first, « 100 € HT 120 € TTC » come after.
  const labelFirst = readBasis(text.slice(0, amounts[0]?.index ?? 0)) !== null;
  const labels = new Set<PriceBasis | null>();
  amounts.forEach((match, index) => {
    if (centsOf(match) !== cents) {
      return;
    }
    const previous = amounts[index - 1];
    const start = labelFirst
      ? previous === undefined
        ? 0
        : previous.index + previous[0].length
      : match.index + match[0].length;
    const end = labelFirst ? match.index : (amounts[index + 1]?.index ?? text.length);
    labels.add(readBasis(text.slice(start, end)));
  });
  const [label] = labels;
  return labels.size === 1 && label !== undefined && label !== null ? label : PriceBasis.UNKNOWN;
}

/**
 * The selling unit written right after the amount `cents` (« 12,50 € HT / m² »).
 * Only there: « 12,50 € TTC Soit 0,50 €/kg » is not a price per kilo.
 */
export function detectUnitAfterPrice(raw: string, cents: number): Unit | null {
  const text = normalizeSpaces(raw).replace(/(\d) ([.,]\d)/g, "$1$2");
  const match = [...text.matchAll(AMOUNT)].find((amount) => centsOf(amount) === cents);
  if (match === undefined) {
    return null;
  }
  const after = foldForSearch(text.slice(match.index + match[0].length));
  const label =
    /^[\s€(]*(?:eur\b)?[\s(]*(?:ht|ttc)?[\s).*]*((?:\/|le |la |l'|par |au ).{0,16})/.exec(
      after,
    )?.[1];
  return label === undefined ? null : detectUnit(label);
}

/**
 * A displayed price (« 1 234,56 € », « 1.234,56 € », « 24€90 », « À partir de 9,90 € HT »)
 * to integer cents. Non-euro currencies are refused.
 */
export function parsePriceText(raw: string): ParsedPrice | null {
  // « 3 ,99 € » (integer and decimals in separate elements) reads as « 3,99 € ».
  const text = normalizeSpaces(raw).replace(/(\d) ([.,]\d)/g, "$1$2");
  if (/[$£¥]|\b(?:usd|gbp|chf)\b/i.test(text)) {
    return null;
  }
  const match = pickAmount(text);
  if (match === null) {
    return null;
  }
  const cents = centsOf(match);
  if (cents === null) {
    return null;
  }
  const before = foldForSearch(text.slice(0, match.index));
  return {
    cents,
    lowerBound: /\ba partir d|^\s*des\b|\bdes\s*$/.test(before),
    basis: detectBasisInText(text, cents),
  };
}
