import { z } from 'zod';

const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6_BRACKET_RE = /^\[[0-9a-f:]+\]$/i;

function validPort(text: string): boolean {
  if (!/^\d{1,5}$/.test(text)) return false;
  const n = Number(text);
  return n >= 1 && n <= 65535;
}

function splitHostAndPort(input: string): { host: string; port?: string } | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253 || /[\s/?#@\\]/.test(trimmed)) return null;
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    if (close < 0) return null;
    const host = trimmed.slice(0, close + 1);
    if (!IPV6_BRACKET_RE.test(host)) return null;
    const rest = trimmed.slice(close + 1);
    if (!rest) return { host };
    if (!rest.startsWith(':')) return null;
    const port = rest.slice(1);
    return validPort(port) ? { host, port } : null;
  }
  const colon = trimmed.indexOf(':');
  if (colon >= 0) {
    if (trimmed.indexOf(':', colon + 1) >= 0) return null;
    const host = trimmed.slice(0, colon);
    const port = trimmed.slice(colon + 1);
    return validPort(port) ? { host, port } : null;
  }
  return { host: trimmed };
}

/** Validates an admin-configured allowed host pattern: exact host or `*.domain` (optional `:port`). No bare `*`. */
export function isValidAllowedHostPattern(value: string): boolean {
  const parts = splitHostAndPort(value);
  if (!parts) return false;
  const { host } = parts;
  if (host === '*') return false;
  if (host.startsWith('*.')) {
    const domain = host.slice(2);
    if (domain.includes('*') || !domain.includes('.')) return false;
    const labels = domain.split('.');
    return labels.every((label) => DNS_LABEL_RE.test(label));
  }
  if (host.includes('*')) return false;
  if (host === 'localhost' || IPV6_BRACKET_RE.test(host)) return true;
  if (IPV4_RE.test(host)) {
    return host.split('.').every((octet) => {
      const n = Number(octet);
      return n >= 0 && n <= 255;
    });
  }
  const labels = host.split('.');
  return labels.length >= 1 && labels.every((label) => DNS_LABEL_RE.test(label));
}

export const allowedHostPatternSchema = z.string().trim().min(1).max(253).refine(
  isValidAllowedHostPattern,
  'Use an exact host (api.example.com or localhost:3000) or a subdomain wildcard (*.example.com). Bare * is not allowed.',
);

/** Checks whether an HTTP(S) URL matches one allowed host pattern. */
export function hostMatchesPattern(url: URL, rawPattern: string): boolean {
  const parts = splitHostAndPort(rawPattern);
  if (!parts) return false;
  const urlHost = url.hostname.toLowerCase().replace(/\.+$/, '');
  const urlPort = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (parts.port !== undefined && parts.port !== urlPort) return false;
  const patternHost = parts.host.replace(/\.+$/, '');
  if (patternHost.startsWith('*.')) {
    const suffix = patternHost.slice(1); // `.domain`
    return urlHost.length > suffix.length && urlHost.endsWith(suffix);
  }
  return urlHost === patternHost;
}

/**
 * Checks whether an HTTP(S) URL is permitted by an environment's `allowedHosts` list.
 * An empty list imposes no admin restriction; destination approval is still checked separately.
 */
export function isUrlAllowedByHosts(rawUrl: string, allowedHosts: readonly string[]): boolean {
  if (allowedHosts.length === 0) return true;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  return allowedHosts.some((pattern) => hostMatchesPattern(url, pattern));
}
