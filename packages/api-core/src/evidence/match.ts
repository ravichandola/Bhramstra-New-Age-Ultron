import type { RedactedExchange, SpecOperation } from '@bhramastra/api-contracts';

/**
 * Evidence matching (WB-EVD-01). A pure, explainable function: for the exchanges a browser step made, which
 * operations of a kept spec do they look like, and why. No network, no storage, no recorded values.
 *
 * The score is a sum of named parts that adds up to exactly 1 in the best case. Method and path are required: an
 * operation with another method or path is never a candidate. Everything else only raises or lowers confidence.
 */
export const CONFIDENCE = {
  /** Method and path template both match. Alone this is listed, not pre-selected. */
  methodAndPath: 0.4,
  /** Extra for how many path segments are fixed text: /orders/latest beats /orders/{id}. Scaled by the share. */
  pathLiteralBonus: 0.1,
  /** The host is one of the environment's hosts. */
  host: 0.15,
  /** The exchange started inside the step's time window (plus slack). */
  window: 0.15,
  /** The request body field names fit the schema. Scaled by the share that fit. */
  body: 0.1,
  /** The response status is one the spec declares. */
  status: 0.1,
  /** Taken off when environment hosts are known and this host is not one of them. */
  hostMismatchPenalty: 0.2,
  /** Candidates under this are not listed. */
  list: 0.4,
  /** The best candidate is pre-selected at or above this, and only when it leads the next one by `margin`. */
  preselect: 0.75,
  margin: 0.1,
  /** Milliseconds either side of the step in which an exchange still counts as "during" it. */
  windowSlackMs: 1_000,
} as const;

export interface MatchContext {
  /** Hosts of the active environment (host or host:port). Empty means unknown: no host points, no penalty. */
  hosts: string[];
  /** When the step ran, in the same clock as `startedAt` of exchanges. */
  window?: { startedAt: number; endedAt: number };
  /** A path prefix the spec's servers add (for example "/v1"), removed from the exchange before matching. */
  basePath?: string;
}

export interface Candidate {
  operationId: string;
  exchangeId: string;
  confidence: number;
  reasons: string[];
  /** True for at most one candidate: the clear, confident leader. */
  preselected: boolean;
}

function segments(path: string): string[] {
  return path.split('/').filter((s) => s !== '');
}

/** Matches a concrete path against a template such as /orders/{id}. Case sensitive, whole segments only. */
export function pathMatch(path: string, template: string): { matched: boolean; literal: number; total: number } {
  const have = segments(path);
  const want = segments(template);
  if (have.length !== want.length) return { matched: false, literal: 0, total: want.length };
  let literal = 0;
  for (let i = 0; i < want.length; i += 1) {
    const w = want[i]!;
    if (/^\{[^{}/]+\}$/.test(w)) continue;
    if (w !== have[i]) return { matched: false, literal: 0, total: want.length };
    literal += 1;
  }
  return { matched: true, literal, total: want.length };
}

/** Does the status fit what the spec declares: exact code, same family ("4xx"), none, or nothing declared. */
export function statusFamilyMatches(status: number, declared: string[]): 'exact' | 'family' | 'none' | 'unknown' {
  if (declared.length === 0) return 'unknown';
  const lower = declared.map((d) => d.toLowerCase());
  if (lower.includes(String(status))) return 'exact';
  if (lower.includes(`${Math.floor(status / 100)}xx`)) return 'family';
  return 'none';
}

const round = (n: number) => Math.round(n * 1000) / 1000;

function scoreOne(exchange: RedactedExchange, op: SpecOperation, url: URL, ctx: MatchContext): Omit<Candidate, 'preselected'> | null {
  if (exchange.method !== op.method) return null;
  let path = url.pathname;
  if (ctx.basePath && ctx.basePath !== '/' && (path === ctx.basePath || path.startsWith(`${ctx.basePath}/`))) {
    path = path.slice(ctx.basePath.length) || '/';
  }
  const m = pathMatch(path, op.pathTemplate);
  if (!m.matched) return null;

  const reasons = [`method ${exchange.method} matches`, `path ${path} matches ${op.pathTemplate}`];
  let score: number = CONFIDENCE.methodAndPath;
  score += m.total === 0 ? CONFIDENCE.pathLiteralBonus : CONFIDENCE.pathLiteralBonus * (m.literal / m.total);

  if (ctx.hosts.length > 0) {
    const hosts = ctx.hosts.map((h) => h.toLowerCase());
    if (hosts.includes(url.host.toLowerCase()) || hosts.includes(url.hostname.toLowerCase())) {
      score += CONFIDENCE.host;
      reasons.push(`host ${url.hostname} is an environment host`);
    } else {
      score -= CONFIDENCE.hostMismatchPenalty;
      reasons.push(`host ${url.hostname} is not an environment host`);
    }
  }

  if (ctx.window) {
    const { startedAt, endedAt } = ctx.window;
    if (exchange.startedAt >= startedAt - CONFIDENCE.windowSlackMs && exchange.startedAt <= endedAt + CONFIDENCE.windowSlackMs) {
      score += CONFIDENCE.window;
      reasons.push('it ran inside the step time window');
    } else {
      reasons.push('it ran outside the step time window');
    }
  }

  const sent = exchange.requestBodyKeys;
  if (sent && sent.length > 0 && op.bodyKeys.length > 0) {
    const fit = sent.filter((k) => op.bodyKeys.includes(k));
    if (fit.length > 0) {
      score += CONFIDENCE.body * (fit.length / sent.length);
      reasons.push(`body fields ${fit.join(', ')} are in the schema`);
    } else {
      reasons.push('none of the body fields are in the schema');
    }
  }

  const status = statusFamilyMatches(exchange.status, op.statuses);
  if (status === 'exact' || status === 'family') {
    score += CONFIDENCE.status;
    reasons.push(`status ${exchange.status} is documented`);
  } else if (status === 'none') {
    reasons.push(`status ${exchange.status} is not documented`);
  }

  return { operationId: op.id, exchangeId: exchange.id, confidence: round(Math.min(1, Math.max(0, score))), reasons };
}

/**
 * Candidates for one step: the best exchange per operation, strongest first, weak ones dropped.
 * Equal scores keep the order of the operations so the result is stable.
 */
export function matchStep(exchanges: RedactedExchange[], operations: SpecOperation[], ctx: MatchContext): Candidate[] {
  const best = new Map<string, Omit<Candidate, 'preselected'>>();
  for (const exchange of exchanges) {
    let url: URL;
    try {
      url = new URL(exchange.url);
    } catch {
      continue;
    }
    for (const op of operations) {
      const scored = scoreOne(exchange, op, url, ctx);
      if (!scored || scored.confidence < CONFIDENCE.list) continue;
      const current = best.get(op.id);
      if (!current || scored.confidence > current.confidence) best.set(op.id, scored);
    }
  }
  const order = new Map(operations.map((o, i) => [o.id, i]));
  const sorted = [...best.values()].sort((a, b) => b.confidence - a.confidence || order.get(a.operationId)! - order.get(b.operationId)!);
  return sorted.map((c, i) => ({
    ...c,
    preselected: i === 0 && c.confidence >= CONFIDENCE.preselect
      && (sorted.length === 1 || c.confidence - sorted[1]!.confidence >= CONFIDENCE.margin - 1e-9),
  }));
}
