import { describe, expect, it } from "vitest";

import { detectBasisInText, detectUnitAfterPrice, parseDecimal, parsePriceText } from "./price";

describe("parseDecimal", () => {
  it.each([
    ["24.90", 2490],
    ["24", 2400],
    ["24,9", 2490],
    ["0.995", 100],
    ["1234.564", 123456],
    [24.9, 2490],
    [0.1 + 0.2, 30],
  ])("reads %j as %i cents", (input, cents) => {
    expect(parseDecimal(input)).toBe(cents);
  });

  it.each([["-1"], ["abc"], [""], [null], [Number.NaN], ["1e5"], ["1 234"]])(
    "refuses %j",
    (input) => {
      expect(parseDecimal(input)).toBeNull();
    },
  );
});

describe("parsePriceText", () => {
  it.each([
    ["24,90 €", 2490],
    ["24,90 €", 2490],
    ["1 234,56 €", 123456],
    ["1 234,56 €", 123456],
    ["1.234,56 €", 123456],
    ["1,234.56 €", 123456],
    ["24€90", 2490],
    ["24 € 90", 2490],
    ["€24,90", 2490],
    ["Prix : 7 €", 700],
    ["Lot de 10 : 24,90 €", 2490],
    ["12,5 EUR", 1250],
    ["3 ,99 € / Lot", 399],
    ["0,345 € HT / m", 35],
    ["1,234 € HT", 123],
    ["0,1250 € HT", 13],
    ["12,3456 € HT", 1235],
    ["1.234 €", 123400],
    ["10 240 €", 1024000],
    ["12,50 HT", 1250],
  ])("reads %j as %i cents", (input, cents) => {
    expect(parsePriceText(input)?.cents).toBe(cents);
  });

  it("flags « À partir de » prices as lower bounds", () => {
    expect(parsePriceText("À partir de 9,90 €")).toMatchObject({ cents: 990, lowerBound: true });
    expect(parsePriceText("Dès 9,90 €")?.lowerBound).toBe(true);
    expect(parsePriceText("9,90 €")?.lowerBound).toBe(false);
  });

  it("reads the basis written next to the price", () => {
    expect(parsePriceText("24,90 € HT")?.basis).toBe("HT");
    expect(parsePriceText("24,90 € TTC")?.basis).toBe("TTC");
    expect(parsePriceText("24,90 €")?.basis).toBeNull();
  });

  it("refuses other currencies and empty text", () => {
    expect(parsePriceText("$24.90")).toBeNull();
    expect(parsePriceText("£24.90")).toBeNull();
    expect(parsePriceText("Prix sur demande")).toBeNull();
    expect(parsePriceText("Livraison sous 24h, prix sur demande")).toBeNull();
  });
});

describe("detectBasisInText", () => {
  it.each([
    ["Prix HT", "HT"],
    ["(TTC)", "TTC"],
    ["hors taxes", "HT"],
    ["Toutes taxes comprises", "TTC"],
    ["TVA incluse", "TTC"],
    ["120,00€TTC", "TTC"],
    ["100,00€HT", "HT"],
    ["100,00 € HT/m²", "HT"],
    ["2€45 TTC/Le M2", "TTC"],
    ["120 € T.T.C.", "TTC"],
    ["Prix HT / TTC", "UNKNOWN"],
    ["Voir https://exemple.fr", null],
    ["Prix", null],
    ["Chantier", null],
  ])("%j gives %j", (input, basis) => {
    expect(detectBasisInText(input)).toBe(basis);
  });

  it.each([
    ["120,00 € TTC 100,00 € HT", 12000, "TTC"],
    ["120,00 € TTC 100,00 € HT", 10000, "HT"],
    ["HT : 100,00 € TTC : 120,00 €", 10000, "HT"],
    ["HT : 100,00 € TTC : 120,00 €", 12000, "TTC"],
    ["Prix HT ou TTC : 120,00 €", 12000, "UNKNOWN"],
    ["120,00 € TTC 100,00 € HT", 9900, "UNKNOWN"],
  ])("%j read for %i cents gives %j", (input, cents, basis) => {
    expect(detectBasisInText(input, cents)).toBe(basis);
  });
});

describe("detectUnitAfterPrice", () => {
  it.each([
    ["12,50 € HT / m²", 1250, "m²"],
    ["12,50 €/ml", 1250, "ml"],
    ["2€45 TTC/Le M2", 245, "m²"],
    ["7€35 TTC/La pièce", 735, "u"],
    ["12,50 € TTC Soit 0,50 €/kg", 1250, null],
    ["12,50 € TTC Livraison par l'équipe", 1250, null],
    ["12,50 € HT", 1250, null],
  ])("%j read for %i cents gives %j", (input, cents, unit) => {
    expect(detectUnitAfterPrice(input, cents)).toBe(unit);
  });
});
