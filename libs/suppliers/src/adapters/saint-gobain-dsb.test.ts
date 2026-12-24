import { JSDOM } from "jsdom";
import { expect, it } from "vitest";

import { createProductPage, extractProduct, getSupplier } from "../index";
import { findDsbAnchor } from "./saint-gobain-dsb";

it("anchors on the buy box, not on the sticky bar that repeats its button", () => {
  const supplier = getSupplier("point-p");
  if (supplier === undefined) {
    throw new Error("point-p missing");
  }
  const cta = `<button data-testid="pdp/article-buy-box/shopping-button">Voir</button>`;
  const { document } = new JSDOM(
    `<div><form id="sticky">${cta}</form></div>
     <div><span data-testid="article-buy-box/article-price">135,00 €</span>
       <form id="box">${cta}</form></div>`,
  ).window;
  const anchor = findDsbAnchor({
    document,
    url: new URL("https://www.pointp.fr/p/a-A1"),
    supplier,
  });
  expect(anchor?.element.id).toBe("box");
});

it("reports no price when the displayed one is missing", () => {
  const supplier = getSupplier("cedeo");
  if (supplier === undefined) {
    throw new Error("cedeo missing");
  }
  const { document } = new JSDOM(
    `<h1 data-testid="article-header/article-name">Filtre</h1>
     <script type="application/ld+json">{"@type":"Product","name":"Filtre","offers":{"price":"234.52"}}</script>`,
    { url: "https://www.cedeo.fr/p/a-A1" },
  ).window;
  const result = extractProduct(createProductPage(document, supplier));
  expect(result).toMatchObject({ ok: true, product: { priceCents: null, priceBasis: "UNKNOWN" } });
});
