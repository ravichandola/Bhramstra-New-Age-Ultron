import type { GatewayLogEntry, GatewayLogger } from './ports.ts';

const MAX_FIELD = 128;
const HOST = /^[a-z0-9._:[\]-]{1,255}$/;

const text = (value: unknown) => String(value).slice(0, MAX_FIELD);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : undefined);

/**
 * Builds a log record from a fixed list of fields. Anything else on the entry (a URL, a header, a body, a token) is
 * dropped here, so a caller's mistake cannot reach the log. Hosts that are not plain host names are replaced.
 */
function safe(entry: GatewayLogEntry): Record<string, unknown> {
  const raw = entry as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = { event: text(entry.event) };
  for (const key of ['executionId', 'workspaceId', 'outcome', 'reason', 'scope', 'code']) {
    if (raw[key] !== undefined) out[key] = text(raw[key]);
  }
  if (raw.host !== undefined) out.host = typeof raw.host === 'string' && HOST.test(raw.host) ? raw.host : '?';
  for (const key of ['status', 'bytes', 'durationMs', 'waitMs']) {
    const value = number(raw[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/** One JSON object per line. `write` is where the line goes (stdout in production, an array in tests). */
export function createJsonLogger(write: (line: string) => void, now: () => number = Date.now): GatewayLogger {
  return { log: (entry) => write(JSON.stringify({ ts: now(), ...safe(entry) })) };
}
