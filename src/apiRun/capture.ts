/**
 * Ids one call gets and another needs. An id the run created may be used by any call. An id seen in a list may
 * only be used to read: writing or deleting with it would touch a record the run does not own.
 */
import { fieldAt, parseJson } from './checks';
import type { ApiSuiteItem } from './types';

const singular = (word: string) => word.replace(/ies$/i, 'y').replace(/s$/i, '');
const resourceOf = (path: string) => singular(path.split('/').filter((s) => s && !s.startsWith('{')).at(-1) ?? '');
const named = (resource: string, value: unknown): Record<string, string> =>
  typeof value === 'string' || typeof value === 'number' ? { [`${resource}Id`]: String(value), [`${resource}_id`]: String(value) } : {};

const idOf = (json: unknown, resource: string): unknown =>
  ['id', `${resource}Id`, `${resource}_id`, 'data.id'].map((p) => fieldAt(json, p).value).find((v) => typeof v === 'string' || typeof v === 'number');

export function capturedIds(item: ApiSuiteItem, status: number, body: string): Record<string, string> {
  const resource = resourceOf(item.path);
  if (item.method !== 'POST' || status < 200 || status >= 300 || !resource) return {};
  return named(resource, idOf(parseJson(body), resource));
}

export function listedIds(item: ApiSuiteItem, status: number, body: string): Record<string, string> {
  const resource = resourceOf(item.path);
  if (item.method !== 'GET' || status < 200 || status >= 300 || !resource || item.path.endsWith('}')) return {};
  const json = parseJson(body);
  const list = [json, ...['data', 'items', 'results', 'content'].map((p) => fieldAt(json, p).value)].find(Array.isArray) as unknown[] | undefined;
  return list?.length ? named(resource, idOf(list[0], resource)) : {};
}
