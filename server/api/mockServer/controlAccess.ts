import { isIP } from 'node:net';

/**
 * Who may use the Mock Server's control endpoints (`/__bhramastra__/...`). They read request history and replace
 * the configuration, so a website open in the same browser must not reach them. The mocked API itself
 * (`/mock`, `/sim`) stays open to every origin: it is what the application under test calls.
 */

/** The Admin Console as `pnpm --filter web dev` and `preview` serve it. Other addresses are added with --allow-origin. */
export const LOCAL_CONSOLE_ORIGINS = ['http://localhost:5174', 'http://127.0.0.1:5174'];

/** An http(s) origin as a browser sends it. Throws with a message for the person starting the server. */
export function normalizeControlOrigin(value: string): string {
  const text = value.trim();
  let url: URL | undefined;
  try {
    url = new URL(text);
  } catch {
    url = undefined;
  }
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:') || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(`"${text}" is not an allowed origin. Give an address such as https://console.example.com, with no path.`);
  }
  return url.origin;
}

/**
 * A browser that was lied to by DNS (rebinding) reaches this server under the attacker's own domain name, and
 * then needs no Origin header. So control is answered only under localhost, an IP address or the listening name.
 */
export function trustedHost(hostHeader: string | undefined, listenHost: string): boolean {
  if (hostHeader === undefined) return true; // Not a browser: browsers always send Host.
  let name: string;
  try {
    name = new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  return name === 'localhost' || name.endsWith('.localhost') || isIP(name.replace(/^\[|\]$/g, '')) !== 0 || name === listenHost.toLowerCase();
}

/**
 * A request with no Origin comes from the command line or another program; a browser adds one to every
 * cross-origin fetch and every POST. With an Origin, it must be in the allowlist.
 */
export function controlAllowed(
  headers: { origin?: string; host?: string },
  allowed: ReadonlySet<string>,
  listenHost: string
): boolean {
  if (!trustedHost(headers.host, listenHost)) return false;
  return headers.origin === undefined || allowed.has(headers.origin);
}
