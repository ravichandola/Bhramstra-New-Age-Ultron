/** Fills `{{variables}}` and `{path}` parameters. Pure. */
import type { ApiSuiteItem } from './types';

export type Values = Readonly<Record<string, string>>;

const VARIABLE = /\{\{([^{}]+)\}\}/g;
const PATH_PARAM = /(?<!\{)\{([\w.-]+)\}(?!\})/g;

export function fill(value: unknown, values: Values, missing: Set<string>): unknown {
  if (typeof value === 'string') {
    return value.replace(VARIABLE, (whole, name: string) => {
      const found = values[name];
      if (found === undefined || found === '') {
        missing.add(name);
        return whole;
      }
      return found;
    });
  }
  if (Array.isArray(value)) return value.map((v) => fill(v, values, missing));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v, values, missing)]));
  return value;
}

/** The path with its parameters, each taken from the case itself or else from the values. */
export function fillPath(item: Pick<ApiSuiteItem, 'path' | 'pathValues'>, values: Values, missing: Set<string>): string {
  return String(fill(item.path, values, missing)).replace(PATH_PARAM, (whole, name: string) => {
    const own = item.pathValues[name];
    const value = own === undefined || own === '' ? values[name] : String(fill(own, values, missing));
    if (value === undefined || value === '') {
      missing.add(name);
      return whole;
    }
    return encodeURIComponent(value);
  });
}

/** Every value the suite needs from the tester. */
export function variablesOf(items: readonly ApiSuiteItem[]): string[] {
  const missing = new Set<string>();
  for (const item of items) {
    fillPath(item, {}, missing);
    fill([item.query, item.headers, item.body ?? null], {}, missing);
  }
  // `$run` is filled by the runner.
  return [...missing].filter((name) => !name.startsWith('$')).sort();
}
