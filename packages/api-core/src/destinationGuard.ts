/**
 * Destination guard for the cloud runner (plan 09, HLD section 6). Pure: no Node imports and no network. The caller
 * injects the DNS resolver and connects to the address this module returns, never to the name again, so a name that
 * answers differently the second time (DNS rebinding) cannot change where the request goes.
 *
 * Everything fails closed: anything this module cannot parse or classify is refused.
 */

export type Resolver = (host: string, signal?: AbortSignal) => Promise<readonly string[]>;

export type BlockedRange =
  | 'unspecified' | 'this_network' | 'loopback' | 'private' | 'cgnat' | 'link_local' | 'metadata' | 'documentation'
  | 'benchmarking' | 'multicast' | 'reserved' | 'invalid';

export type GuardReason =
  | `blocked:${Exclude<BlockedRange, 'invalid'>}`
  | 'invalid_url' | 'invalid_host' | 'invalid_address' | 'scheme' | 'userinfo' | 'blocked_name' | 'dns_failure' | 'port'
  | 'too_many_redirects' | 'rate_limited' | 'authorization_revoked';

export interface GuardOptions {
  /** When set, only these ports may be used. */
  allowedPorts?: readonly number[];
  signal?: AbortSignal;
}

export interface GuardAllowed {
  ok: true;
  /** The normalized URL to send (no fragment). Keep the name for the Host header and TLS server name. */
  url: string;
  hostname: string;
  port: number;
  /** Connect to this address and no other. */
  address: string;
  family: 4 | 6;
  /** Every address the name resolved to; all of them passed the check. */
  addresses: readonly string[];
}

export interface GuardRefused {
  ok: false;
  /** A code only. Never the URL, which can carry secrets. */
  reason: GuardReason;
}

export type GuardResult = GuardAllowed | GuardRefused;

export const DEFAULT_MAX_REDIRECTS = 10;
const MAX_URL_LENGTH = 8192;
const MAX_ANSWERS = 32;

type Classified =
  | { blocked: false; address: string; family: 4 | 6 }
  | { blocked: true; range: BlockedRange };

const refuse = (reason: GuardReason): GuardRefused => ({ ok: false, reason });
const invalid: Classified = { blocked: true, range: 'invalid' };

/* ---------------------------------------------------------------- IPv4 */

function parseIpv4Number(part: string): number | undefined {
  if (part === '') return undefined;
  let radix = 10;
  let digits = part;
  if (/^0[xX]/.test(part)) {
    radix = 16;
    digits = part.slice(2);
  } else if (part.length > 1 && part.startsWith('0')) {
    radix = 8;
    digits = part.slice(1);
  }
  if (digits === '') return 0;
  const pattern = radix === 16 ? /^[0-9a-fA-F]+$/ : radix === 8 ? /^[0-7]+$/ : /^[0-9]+$/;
  if (!pattern.test(digits) || digits.length > 16) return undefined;
  return Number.parseInt(digits, radix);
}

/** The inet_aton and WHATWG spellings: decimal, octal, hex and short forms such as `127.1`. */
export function parseIpv4(text: string): [number, number, number, number] | undefined {
  const parts = text.split('.');
  if (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  if (parts.length === 0 || parts.length > 4) return undefined;
  const numbers: number[] = [];
  for (const part of parts) {
    const value = parseIpv4Number(part);
    if (value === undefined) return undefined;
    numbers.push(value);
  }
  const last = numbers.pop() as number;
  if (numbers.some((value) => value > 255)) return undefined;
  if (last >= 256 ** (5 - parts.length)) return undefined;
  let total = last;
  numbers.forEach((value, index) => { total += value * 256 ** (3 - index); });
  return [Math.floor(total / 2 ** 24) % 256, Math.floor(total / 2 ** 16) % 256, Math.floor(total / 256) % 256, total % 256];
}

function classifyIpv4([a, b, c, d]: readonly number[] & { 0: number; 1: number; 2: number; 3: number }): BlockedRange | undefined {
  if (a === 169 && b === 254 && c === 169 && d === 254) return 'metadata';
  if (a === 0) return b === 0 && c === 0 && d === 0 ? 'unspecified' : 'this_network';
  if (a === 10) return 'private';
  if (a === 127) return 'loopback';
  if (a === 100 && b >= 64 && b <= 127) return 'cgnat';
  if (a === 169 && b === 254) return 'link_local';
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 192 && b === 0 && c === 0) return 'reserved';
  if (a === 192 && b === 0 && c === 2) return 'documentation';
  if (a === 192 && b === 88 && c === 99) return 'reserved';
  if (a === 198 && (b === 18 || b === 19)) return 'benchmarking';
  if (a === 198 && b === 51 && c === 100) return 'documentation';
  if (a === 203 && b === 0 && c === 113) return 'documentation';
  if (a >= 224 && a <= 239) return 'multicast';
  if (a >= 240) return 'reserved';
  return undefined;
}

/* ---------------------------------------------------------------- IPv6 */

function parseIpv6(text: string): number[] | undefined {
  if (!/^[0-9a-fA-F:.]+$/.test(text) || !text.includes(':')) return undefined;
  let source = text;
  let tail: number[] = [];
  const dot = source.lastIndexOf('.');
  if (dot !== -1) {
    const colon = source.lastIndexOf(':');
    const v4 = source.slice(colon + 1).split('.');
    if (v4.length !== 4 || v4.some((part) => !/^(0|[1-9][0-9]{0,2})$/.test(part) || Number(part) > 255)) return undefined;
    const [a, b, c, d] = v4.map(Number) as [number, number, number, number];
    tail = [a * 256 + b, c * 256 + d];
    source = `${source.slice(0, colon + 1)}0:0`;
  }
  const halves = source.split('::');
  if (halves.length > 2) return undefined;
  const group = (part: string) => (part === '' ? [] : part.split(':'));
  const head = group(halves[0] ?? '');
  const rest = halves.length === 2 ? group(halves[1] ?? '') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return undefined;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (all.length !== 8 || all.some((part) => !/^[0-9a-fA-F]{1,4}$/.test(part))) return undefined;
  const words = all.map((part) => Number.parseInt(part, 16));
  if (tail.length) { words[6] = tail[0] as number; words[7] = tail[1] as number; }
  return words;
}

function formatIpv6(words: readonly number[]): string {
  let bestStart = -1;
  let bestLength = 0;
  for (let start = 0; start < 8; start += 1) {
    let end = start;
    while (end < 8 && words[end] === 0) end += 1;
    if (end - start > bestLength) { bestStart = start; bestLength = end - start; }
  }
  const hex = (items: readonly number[]) => items.map((word) => word.toString(16)).join(':');
  if (bestLength < 2) return hex(words);
  return `${hex(words.slice(0, bestStart))}::${hex(words.slice(bestStart + bestLength))}`;
}

const embedded = (high: number, low: number): BlockedRange => {
  const range = classifyIpv4([high >> 8, high & 255, low >> 8, low & 255]);
  return range ?? 'reserved';
};

function classifyIpv6(w: readonly number[]): BlockedRange | undefined {
  const [w0, w1, w2, w3, w4, w5, w6, w7] = w as [number, number, number, number, number, number, number, number];
  if (w0 === 0xfd00 && w1 === 0x0ec2 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0 && w6 === 0 && w7 === 0x0254) return 'metadata';
  const zeroTo5 = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0;
  if (zeroTo5 && w5 === 0) {
    if (w6 === 0 && w7 === 0) return 'unspecified';
    if (w6 === 0 && w7 === 1) return 'loopback';
    return 'reserved'; // ::/96, IPv4-compatible
  }
  if (zeroTo5 && w5 === 0xffff) return embedded(w6, w7); // IPv4-mapped
  if (w0 === 0x0064 && w1 === 0xff9b) return 'reserved'; // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48)
  if ((w4 & 0xfcff) === 0 && w5 === 0x5efe) return embedded(w6, w7); // ISATAP
  if ((w0 & 0xe000) !== 0x2000) {
    if ((w0 & 0xfe00) === 0xfc00) return 'private';
    if ((w0 & 0xffc0) === 0xfe80) return 'link_local';
    if ((w0 & 0xff00) === 0xff00) return 'multicast';
    return 'reserved'; // everything outside 2000::/3, including 100::/64 and fec0::/10
  }
  if (w0 === 0x2002) return embedded(w1, w2); // 6to4: never allowed, but name the inner range when there is one
  if (w0 === 0x2001 && w1 === 0x0db8) return 'documentation';
  if (w0 === 0x2001 && w1 === 0x0002 && w2 === 0) return 'benchmarking';
  if (w0 === 0x2001 && (w1 < 0x0200 || (w1 & 0xfff0) === 0x0010 || (w1 & 0xfff0) === 0x0020)) return 'reserved';
  if ((w0 & 0xfff0) === 0x3ff0 || w0 === 0x3fff) return 'documentation';
  return undefined;
}

/* ---------------------------------------------------------------- public classifier */

/** Classifies one address as text (any IPv4 spelling or IPv6). Anything unparseable is blocked as `invalid`. */
export function classifyAddress(text: string): Classified {
  if (typeof text !== 'string' || text === '' || text.length > 64) return invalid;
  if (text.includes(':')) {
    const words = parseIpv6(text);
    if (!words) return invalid;
    const range = classifyIpv6(words);
    return range ? { blocked: true, range } : { blocked: false, address: formatIpv6(words), family: 6 };
  }
  const bytes = parseIpv4(text);
  if (!bytes) return invalid;
  const range = classifyIpv4(bytes);
  return range ? { blocked: true, range } : { blocked: false, address: bytes.join('.'), family: 4 };
}

/* ---------------------------------------------------------------- URL checks */

const BLOCKED_NAME_SUFFIXES = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa'];

function isBlockedName(name: string): boolean {
  return name === 'localhost' || name === 'localdomain' || BLOCKED_NAME_SUFFIXES.some((suffix) => name.endsWith(suffix));
}

function endsInNumber(host: string): boolean {
  const parts = host.split('.');
  if (parts[parts.length - 1] === '' && parts.length > 1) parts.pop();
  const last = parts[parts.length - 1] ?? '';
  return /^[0-9]+$/.test(last) || /^0[xX][0-9a-fA-F]*$/.test(last);
}

function reasonFor(range: BlockedRange): GuardReason {
  return range === 'invalid' ? 'invalid_address' : `blocked:${range}`;
}

function accept(url: URL, hostname: string, port: number, addresses: readonly Extract<Classified, { blocked: false }>[]): GuardAllowed {
  const unique = [...new Set(addresses.map((item) => item.address))];
  const first = addresses[0] as Extract<Classified, { blocked: false }>;
  const next = new URL(url.href);
  next.hash = '';
  return { ok: true, url: next.href, hostname, port, address: first.address, family: first.family, addresses: unique };
}

/**
 * Checks one URL. For a name it asks the resolver exactly once and refuses if any answer is blocked. The caller must
 * connect to `address`, keeping `hostname` for the Host header and TLS server name.
 */
export async function checkDestination(url: string, resolver: Resolver, options: GuardOptions = {}): Promise<GuardResult> {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return refuse('invalid_url');
  // eslint-disable-next-line no-control-regex -- control characters and spaces never belong in a URL we send
  if (/[\u0000-\u0020\u007f-\u009f]/.test(url)) return refuse('invalid_url');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse('invalid_url');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return refuse('scheme');
  if (!/^https?:\/\/[^/\\?#]+/i.test(url)) return refuse('invalid_url');
  const authority = /^https?:\/\/([^/?#]*)/i.exec(url)?.[1] ?? '';
  if (authority.includes('@') || parsed.username !== '' || parsed.password !== '') return refuse('userinfo');

  const port = parsed.port === '' ? (parsed.protocol === 'https:' ? 443 : 80) : Number(parsed.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return refuse('invalid_url');
  if (options.allowedPorts && !options.allowedPorts.includes(port)) return refuse('port');

  let host = parsed.hostname.toLowerCase();
  const bracketed = host.startsWith('[') && host.endsWith(']');
  if (bracketed) host = host.slice(1, -1);
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (host === '' || host.length > 253) return refuse('invalid_url');

  if (bracketed || endsInNumber(host)) {
    const literal = classifyAddress(host);
    if (literal.blocked) return refuse(literal.range === 'invalid' ? 'invalid_host' : reasonFor(literal.range));
    return accept(parsed, host, port, [literal]);
  }

  if (host.split('.').some((label) => label === '' || label.length > 63 || !/^[a-z0-9_-]+$/.test(label))) {
    return refuse('invalid_host');
  }
  if (isBlockedName(host)) return refuse('blocked_name');

  let answers: readonly string[];
  try {
    answers = await resolver(host, options.signal);
  } catch {
    return refuse('dns_failure');
  }
  if (!Array.isArray(answers) || answers.length === 0 || answers.length > MAX_ANSWERS) return refuse('dns_failure');
  const allowed: Extract<Classified, { blocked: false }>[] = [];
  for (const answer of answers) {
    const result = classifyAddress(answer);
    if (result.blocked) return refuse(reasonFor(result.range));
    allowed.push(result);
  }
  return accept(parsed, host, port, allowed);
}

/**
 * Checks the next hop of a redirect. `hop` counts redirects followed so far including this one (1 for the first).
 * `location` may be relative; it is resolved against `from`. Every hop gets the full check, with a fresh lookup.
 */
export async function checkRedirect(
  from: string,
  location: string,
  hop: number,
  resolver: Resolver,
  options: GuardOptions & { maxRedirects?: number } = {},
): Promise<GuardResult> {
  const max = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  if (!Number.isInteger(hop) || hop < 1 || hop > max) return refuse('too_many_redirects');
  // eslint-disable-next-line no-control-regex -- see checkDestination
  if (typeof location !== 'string' || location === '' || /[\u0000-\u0020\u007f-\u009f]/.test(location)) return refuse('invalid_url');
  let next: URL;
  try {
    next = new URL(location, from);
  } catch {
    return refuse('invalid_url');
  }
  return checkDestination(next.href, resolver, options);
}
