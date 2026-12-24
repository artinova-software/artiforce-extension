import type { PriceBasis } from "@artiforce-software/extension-suppliers/registry";

import { t } from "../../platform/i18n/t";
import { formatPrice } from "../format";

export type PriceProps = { cents: number | null; basis: PriceBasis; quantity: number };

export function Price({ cents, basis, quantity }: PriceProps) {
  const unknown = cents !== null && basis === "UNKNOWN";
  return (
    <span
      className={`text-sm font-semibold ${cents === null ? "text-ink-muted" : unknown ? "text-warning" : "text-ink"}`}
    >
      {formatPrice(cents, basis)}
      {cents !== null && quantity > 1 ? ` ${t("popupPriceQuantity", String(quantity))}` : null}
    </span>
  );
}
