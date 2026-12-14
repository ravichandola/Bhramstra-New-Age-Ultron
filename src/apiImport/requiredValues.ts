import { buildBaseRequest } from './generate/request';
import type { ApiOperation } from './types';

/** The values a tester has to supply before this operation can be called. */
export function requiredValues(operation: ApiOperation): string[] {
  const { base } = buildBaseRequest(operation);
  const text = JSON.stringify(base);
  const names = [...text.matchAll(/\{\{([^{}"]+)\}\}/g)].map((m) => m[1]!);
  for (const [, name] of operation.path.matchAll(/(?<!\{)\{([\w.-]+)\}(?!\})/g)) if (base.pathValues[name!] === undefined) names.push(name!);
  for (const [, name] of operation.path.matchAll(/\{\{([^{}]+)\}\}/g)) names.push(name!);
  return ['baseUrl', ...new Set(names.filter((n) => n !== 'baseUrl'))];
}
