/** What a Deep scan is given to get further into an app: the API it reads from and pages to start on. */
export const MAX_API_ORIGINS = 5;
export const MAX_EXTRA_PATHS = 14;

/** Addresses typed one per line or comma separated, reduced to origins. */
export function parseApiOrigins(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(/[\s,]+/).filter(Boolean)) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error(`"${raw}" is not a web address. Start it with https://`);
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error(`"${raw}" is not a web address. Start it with https://`);
    out.add(url.origin);
  }
  if (out.size > MAX_API_ORIGINS) throw new Error(`Add at most ${MAX_API_ORIGINS} API addresses.`);
  return [...out];
}

/** Pages typed one per line, as paths or full addresses of the scanned site. */
export function parseExtraPaths(text: string, targetUrl: string): string[] {
  const out = new Set<string>();
  for (const raw of text.split(/\n/).map((line) => line.trim()).filter(Boolean)) {
    const origin = new URL(targetUrl).origin;
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `/${raw.replace(/^\/+/, '')}`, origin);
    if (url.origin !== origin) throw new Error(`"${raw}" is on another site. List pages of ${origin} only.`);
    out.add(url.pathname + url.search);
  }
  if (out.size > MAX_EXTRA_PATHS) throw new Error(`List at most ${MAX_EXTRA_PATHS} pages.`);
  return [...out];
}
