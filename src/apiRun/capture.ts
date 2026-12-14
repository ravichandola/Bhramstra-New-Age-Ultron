/**
 * Ids made by one call and needed by another: after `POST /payments` succeeds, its `id` fills `{paymentId}`.
 * Only an id the run itself received is used, never a guess at an existing one.
 */
import { fieldAt, parseJson } from './checks';
import type { ApiSuiteItem } from './types';

const singular = (word: string) => word.replace(/ies$/i, 'y').replace(/s$/i, '');

export function capturedIds(item: ApiSuiteItem, status: number, body: string): Record<string, string> {
  if (item.method !== 'POST' || status < 200 || status >= 300) return {};
  const json = parseJson(body);
  const resource = singular(item.path.split('/').filter((s) => s && !s.startsWith('{')).at(-1) ?? '');
  if (!resource) return {};
  const names = [`${resource}Id`, `${resource}_id`];
  for (const path of ['id', `${resource}Id`, `${resource}_id`, 'data.id']) {
    const { value } = fieldAt(json, path);
    if (typeof value === 'string' || typeof value === 'number') return Object.fromEntries(names.map((n) => [n, String(value)]));
  }
  return {};
}
