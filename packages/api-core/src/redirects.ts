import { parseHttpUrl } from '@bhramastra/api-contracts';
import type { TransportRequest } from './auth.ts';
import { isCredentialName } from './credentialNames.ts';

export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

export const DEFAULT_MAX_REDIRECTS = 10;
export const MAX_REDIRECT_LIMIT = 20;

const REDIRECT_STATUSES = new Set<number>([301, 302, 303, 307, 308]);
const ALWAYS_DROP_ON_CROSS_ORIGIN = new Set(['authorization', 'cookie', 'cookie2', 'host', 'proxy-authorization']);
const BODY_HEADERS = new Set([
  'content-type', 'content-length', 'content-encoding', 'content-language', 'content-location',
  'content-md5', 'digest', 'content-digest', 'repr-digest', 'transfer-encoding',
]);

export function isRedirectStatus(status: number): status is RedirectStatus {
  return REDIRECT_STATUSES.has(status);
}

export function headerValue(headers: readonly [string, string][], targetName: string): string | undefined {
  const lower = targetName.toLowerCase();
  for (const [name, value] of headers) {
    if (name.toLowerCase() === lower) return value;
  }
  return undefined;
}

export type RedirectStepResult =
  | {
    ok: true;
    status: RedirectStatus;
    url: string;
    methodAfter: string;
    droppedHeaders: string[];
    crossOrigin: boolean;
    nextRequest: TransportRequest;
  }
  | { ok: false; code: 'invalid_redirect_location' | 'redirect_downgrade' | 'non_repeatable_body' };

function isBodyRepeatable(body: TransportRequest['body']): boolean {
  return body === undefined || body.kind === 'raw' || body.kind === 'urlencoded';
}

function shouldDropBody(status: RedirectStatus, method: string): boolean {
  const upper = method.toUpperCase();
  if (status === 303) return upper !== 'GET' && upper !== 'HEAD';
  if (status === 301 || status === 302) return upper === 'POST';
  return false;
}

function methodAfterRedirect(status: RedirectStatus, method: string): string {
  const upper = method.toUpperCase();
  if (status === 303) return upper === 'HEAD' ? 'HEAD' : 'GET';
  if ((status === 301 || status === 302) && upper === 'POST') return 'GET';
  return upper;
}

/**
 * Pure RFC 9110 redirect transition calculator.
 * - 301/302 on POST become GET without body or body-describing headers.
 * - 303 becomes GET (or keeps HEAD) without body.
 * - 307/308 preserve method and body (refuses non-repeatable bodies).
 * - Cross-origin redirects drop Authorization, Cookie, Proxy-Authorization, and credential-named headers.
 * - HTTPS -> HTTP downgrades are refused unless `allowDowngrade` is explicitly enabled.
 */
export function resolveRedirectHop(
  current: TransportRequest,
  status: RedirectStatus,
  responseHeaders: readonly [string, string][],
): RedirectStepResult {
  const location = headerValue(responseHeaders, 'location')?.trim();
  if (!location || /[\u0000-\u001f\u007f]/.test(location)) return { ok: false, code: 'invalid_redirect_location' };

  const currentUrl = parseHttpUrl(current.url);
  if (!currentUrl) return { ok: false, code: 'invalid_redirect_location' };

  let resolved: URL;
  try {
    resolved = new URL(location, currentUrl);
  } catch {
    return { ok: false, code: 'invalid_redirect_location' };
  }
  const target = parseHttpUrl(resolved.href);
  if (!target) return { ok: false, code: 'invalid_redirect_location' };
  target.hash = '';

  if (currentUrl.protocol === 'https:' && target.protocol === 'http:' && current.settings.allowDowngrade !== true) {
    return { ok: false, code: 'redirect_downgrade' };
  }

  const nextMethod = methodAfterRedirect(status, current.method);
  const dropBody = shouldDropBody(status, current.method);
  if (!dropBody && current.body && !isBodyRepeatable(current.body)) {
    return { ok: false, code: 'non_repeatable_body' };
  }

  const crossOrigin = currentUrl.origin !== target.origin;
  const droppedHeaders: string[] = [];
  const nextHeaders: [string, string][] = [];

  for (const [name, value] of current.headers) {
    const lower = name.toLowerCase();
    if (crossOrigin && (ALWAYS_DROP_ON_CROSS_ORIGIN.has(lower) || isCredentialName(name))) {
      droppedHeaders.push(name);
      continue;
    }
    if (dropBody && BODY_HEADERS.has(lower)) {
      droppedHeaders.push(name);
      continue;
    }
    nextHeaders.push([name, value]);
  }

  return {
    ok: true,
    status,
    url: target.href,
    methodAfter: nextMethod,
    droppedHeaders,
    crossOrigin,
    nextRequest: {
      method: nextMethod,
      url: target.href,
      headers: nextHeaders,
      ...(dropBody ? {} : current.body ? { body: current.body } : {}),
      settings: current.settings,
    },
  };
}
