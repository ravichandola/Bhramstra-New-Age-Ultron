/**
 * Dynamic test-data template renderer for Mock Servers and Simulator responses.
 * Pure TypeScript with injectable RNG/clock/sequence counters so tests are deterministic.
 *
 * Supported tokens:
 *  - Dynamic generators: {{uuid}}, {{randomInt(1,100)}}, {{randomFloat(1,100)}},
 *    {{timestamp}}, {{isoDate}}, {{randomEmail}}, {{randomName}}, {{randomBool}},
 *    {{pick(SUCCESS,PENDING,FAILED)}}, {{sequence(PAY)}}
 *  - Request context: {{req.params.id}}, {{req.query.amount}}, {{req.headers.x-env}},
 *    {{req.body.amount}}, {{req.method}}, {{req.path}}
 *  - Shared simulator state: {{state.lastPaymentId}}
 */

import { queryJsonPath } from '../assertions/index.ts';

export interface TemplateContext {
  method: string;
  path: string;
  pathParams: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: unknown;
  state: Record<string, unknown>;
  /** Optional random number generator returning [0, 1). */
  rng?: () => number;
  /** Optional clock returning epoch ms. */
  nowMs?: () => number;
  /** Optional mutable counter map used by `{{sequence(PREFIX)}}`. */
  sequences?: Map<string, number>;
}

const FIRST_NAMES = ['Aarav', 'Ananya', 'Dev', 'Diya', 'Kabir', 'Meera', 'Rohan', 'Saanvi', 'Vikram', 'Zara'] as const;
const LAST_NAMES = ['Sharma', 'Verma', 'Patel', 'Nair', 'Singh', 'Iyer', 'Gupta', 'Mehta', 'Rao', 'Kapoor'] as const;
const DOMAINS = ['example.com', 'testmail.local', 'demo.bhramastra.dev'] as const;

export const DYNAMIC_TOKEN_CATALOG: ReadonlyArray<{ token: string; description: string }> = [
  { token: '{{uuid}}', description: 'Random UUID v4' },
  { token: '{{randomInt(100,999)}}', description: 'Random integer in range' },
  { token: '{{randomFloat(10,500)}}', description: 'Random float with 2 decimals' },
  { token: '{{timestamp}}', description: 'Current Unix epoch ms' },
  { token: '{{isoDate}}', description: 'Current ISO-8601 timestamp' },
  { token: '{{randomEmail}}', description: 'Realistic random test email' },
  { token: '{{randomName}}', description: 'Random full name' },
  { token: '{{randomBool}}', description: 'Random true or false' },
  { token: '{{pick(SUCCESS,PENDING)}}', description: 'Random value from list' },
  { token: '{{sequence(PAY)}}', description: 'Auto-incrementing ID (PAY1, PAY2…)' },
  { token: '{{req.params.id}}', description: 'Echo path parameter' },
  { token: '{{req.query.amount}}', description: 'Echo query parameter' },
  { token: '{{req.body.amount}}', description: 'Echo JSON request body field' },
  { token: '{{req.headers.x-request-id}}', description: 'Echo request header' },
  { token: '{{state.lastPaymentId}}', description: 'Read shared Simulator state key' },
];

function makeUuid(rng: () => number): string {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) {
      out += '-';
    } else if (i === 14) {
      out += '4';
    } else if (i === 19) {
      out += hex[(Math.floor(rng() * 16) & 0x3) | 0x8];
    } else {
      out += hex[Math.floor(rng() * 16)];
    }
  }
  return out;
}

function readNestedPath(root: unknown, dotPath: string): unknown {
  if (root === null || root === undefined) return undefined;
  const trimmed = dotPath.trim();
  if (!trimmed) return undefined;
  const expr = trimmed.startsWith('$') ? trimmed : `$.${trimmed}`;
  const res = queryJsonPath(root, expr);
  return res.ok && res.values.length > 0 ? res.values[0] : undefined;
}

function stringifyValue(val: unknown): string {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return '';
  }
}

function parseRange(raw: string, defaultMin: number, defaultMax: number): [number, number] {
  const parts = raw.split(',').map((p) => Number(p.trim()));
  const min = Number.isFinite(parts[0]) ? parts[0]! : defaultMin;
  const max = Number.isFinite(parts[1]) ? parts[1]! : Math.max(min, defaultMax);
  return min <= max ? [min, max] : [max, min];
}

function pickFrom<T>(list: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * list.length);
  return list[Math.min(list.length - 1, Math.max(0, idx))]!;
}

const TOKEN_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

export function renderMockTemplate(template: string, ctx: TemplateContext): string {
  if (!template.includes('{{')) return template;
  const rng = ctx.rng ?? Math.random;
  const nowMs = ctx.nowMs ?? Date.now;
  const sequences = ctx.sequences ?? new Map<string, number>();

  return template.replace(TOKEN_RE, (full, rawExpr: string) => {
    const expr = rawExpr.trim();
    const lower = expr.toLowerCase();

    if (lower === 'uuid') return makeUuid(rng);
    if (lower === 'timestamp') return String(nowMs());
    if (lower === 'isodate') return new Date(nowMs()).toISOString();
    if (lower === 'randombool') return rng() >= 0.5 ? 'true' : 'false';
    if (lower === 'randomname') return `${pickFrom(FIRST_NAMES, rng)} ${pickFrom(LAST_NAMES, rng)}`;
    if (lower === 'randomemail') {
      const first = pickFrom(FIRST_NAMES, rng).toLowerCase();
      const num = Math.floor(rng() * 900) + 100;
      return `${first}.${num}@${pickFrom(DOMAINS, rng)}`;
    }

    const intMatch = expr.match(/^randomInt\(([^)]*)\)$/i);
    if (intMatch) {
      const [min, max] = parseRange(intMatch[1] ?? '', 1, 1000);
      const low = Math.ceil(min);
      const high = Math.floor(max);
      return String(low + Math.floor(rng() * (Math.max(low, high) - low + 1)));
    }

    const floatMatch = expr.match(/^randomFloat\(([^)]*)\)$/i);
    if (floatMatch) {
      const [min, max] = parseRange(floatMatch[1] ?? '', 0, 1000);
      return (min + rng() * (max - min)).toFixed(2);
    }

    const pickMatch = expr.match(/^pick\(([^)]+)\)$/i);
    if (pickMatch) {
      const items = (pickMatch[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      return items.length > 0 ? pickFrom(items, rng) : '';
    }

    const seqMatch = expr.match(/^sequence\(([^)]*)\)$/i);
    if (seqMatch) {
      const prefix = (seqMatch[1] ?? 'ID').trim().replace(/^['"]|['"]$/g, '') || 'ID';
      const next = (sequences.get(prefix) ?? 0) + 1;
      sequences.set(prefix, next);
      return `${prefix}${next}`;
    }

    if (lower === 'req.method') return ctx.method.toUpperCase();
    if (lower === 'req.path') return ctx.path;
    if (expr.startsWith('req.params.')) {
      const key = expr.slice('req.params.'.length);
      return ctx.pathParams[key] ?? '';
    }
    if (expr.startsWith('req.query.')) {
      const key = expr.slice('req.query.'.length);
      return ctx.query[key] ?? '';
    }
    if (expr.startsWith('req.headers.')) {
      const key = expr.slice('req.headers.'.length).toLowerCase();
      return ctx.headers[key] ?? '';
    }
    if (expr.startsWith('req.body.')) {
      const key = expr.slice('req.body.'.length);
      return stringifyValue(readNestedPath(ctx.body, key));
    }
    if (expr.startsWith('state.')) {
      const key = expr.slice('state.'.length);
      return stringifyValue(readNestedPath(ctx.state, key));
    }

    return full;
  });
}

export function renderMockHeaders(headers: Record<string, string>, ctx: TemplateContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(headers)) {
    out[key.toLowerCase()] = renderMockTemplate(val, ctx);
  }
  return out;
}
