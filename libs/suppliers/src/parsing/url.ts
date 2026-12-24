const TRACKING_PARAMS =
  /^(utm_[a-z]+|gclid|gbraid|wbraid|fbclid|msclkid|dclid|_ga|mc_[a-z]+|cmp|xtor)$/i;

/**
 * Resolves `raw` against `base` and returns an https URL string, or null.
 * `http:` is upgraded (supplier CDNs serve both); other schemes are refused.
 */
export function toHttpsUrl(raw: unknown, base?: string): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    return null;
  }
  if (url.protocol === "http:") {
    url.protocol = "https:";
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") {
    return null;
  }
  return url.href.length <= 2048 ? url.href : null;
}

/** The product URL to store: https, no fragment, no tracking parameters. */
export function canonicalProductUrl(raw: unknown, base?: string): string | null {
  const href = toHttpsUrl(raw, base);
  if (href === null) {
    return null;
  }
  const url = new URL(href);
  url.hash = "";
  // forEach, not keys(): Firefox content scripts cannot iterate URLSearchParams.
  const tracking: string[] = [];
  url.searchParams.forEach((_value, key) => {
    if (TRACKING_PARAMS.test(key)) {
      tracking.push(key);
    }
  });
  tracking.forEach((key) => url.searchParams.delete(key));
  return url.href;
}

/**
 * How precisely `candidate` designates the page: -1 when it is another page,
 * otherwise the number of its query parameters, all present on the page with the
 * same value. « ?variant=2 » is « ?_pos=1&variant=2 »; it is not « ?variant=3 ».
 */
export function matchPageUrl(candidate: unknown, pageUrl: string): number {
  const href = canonicalProductUrl(candidate, pageUrl);
  if (href === null || typeof candidate !== "string" || !/[/?]/.test(candidate)) {
    return -1;
  }
  const url = new URL(href);
  const page = new URL(pageUrl);
  const path = (value: URL) => value.pathname.replace(/\/+$/, "");
  if (url.hostname !== page.hostname || path(url) !== path(page)) {
    return -1;
  }
  let count = 0;
  let same = true;
  url.searchParams.forEach((value, key) => {
    count += 1;
    same = same && page.searchParams.get(key) === value;
  });
  return same ? count : -1;
}

export function hostOf(href: string): string | null {
  try {
    return new URL(href).hostname.toLowerCase();
  } catch {
    return null;
  }
}
