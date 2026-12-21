import { parse as parseYaml } from 'yaml';
import { utf8Bytes } from './sanitize';
import { IMPORT_LIMITS } from './types';

export type ParsedDocumentResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: string };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_PARSE_DEPTH = 64;
const MAX_PARSE_NODES = 50_000;

function stripUnsafeKeys(value: unknown, depth = 0, seen = new WeakSet<object>(), budget = { nodes: 0 }): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (++budget.nodes > MAX_PARSE_NODES) {
    throw new Error('Document has too many nodes.');
  }
  if (depth > MAX_PARSE_DEPTH) {
    throw new Error('Document nesting is too deep.');
  }
  if (seen.has(value)) {
    throw new Error('Circular YAML aliases are not supported.');
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((item) => stripUnsafeKeys(item, depth + 1, seen, budget));
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key)) continue;
      out[key] = stripUnsafeKeys(entry, depth + 1, seen, budget);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/** Parses JSON or YAML strictly in the browser with size, nesting, cycle, and alias limits. */
export function parseSpecDocument(raw: string, expectedLabel = 'Swagger/OpenAPI JSON or YAML document'): ParsedDocumentResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: `Paste or upload a ${expectedLabel} first.` };
  if (utf8Bytes(raw) > IMPORT_LIMITS.maxBytes) {
    return { ok: false, error: `File is too large. The maximum supported size is ${Math.round(IMPORT_LIMITS.maxBytes / (1024 * 1024))} MB.` };
  }

  let parsed: unknown;
  try {
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        // Flow-style YAML can also start with `{` or `[`.
        parsed = parseYaml(trimmed, {
          maxAliasCount: IMPORT_LIMITS.maxYamlAliases,
          merge: true,
          uniqueKeys: true,
        });
      }
    } else {
      parsed = parseYaml(trimmed, {
        maxAliasCount: IMPORT_LIMITS.maxYamlAliases,
        merge: true,
        uniqueKeys: true,
      });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] : 'Invalid syntax.';
    return { ok: false, error: `Could not parse document: ${detail}` };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: `Expected a JSON or YAML object representing a ${expectedLabel}.` };
  }

  try {
    return { ok: true, data: stripUnsafeKeys(parsed) as Record<string, unknown> };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Document structure is unsupported.';
    return { ok: false, error: `Could not parse document: ${detail}` };
  }
}
