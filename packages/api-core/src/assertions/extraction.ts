import { extractionSpecSchema, type ExtractionSpec } from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';
import { queryJsonPath } from './jsonPath.ts';
import { createAssertionContext, type AssertionResponse } from './registry.ts';
import { regexInputOk, safeRegex } from './safeRegex.ts';

const MAX_VALUE = 8 * 1024;
const credentialWord = /(?:token|secret|password|passwd|apikey|api_key|session|jwt|cookie|credential|authorization)/i;

/** True when a header name or a JSON path points at something that normally holds a credential. */
export function looksLikeCredentialSource(source: string): boolean {
  return isCredentialName(source) || credentialWord.test(source);
}

export interface ExtractionResult {
  name: string;
  status: 'extracted' | 'not_found' | 'not_checked';
  /** Present only when extracted. Callers treat `secret` values as secrets (mask them, never store them). */
  value?: string;
  secret: boolean;
  reason?: string;
}

function stringify(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value === null || value === undefined) return undefined;
  return JSON.stringify(value);
}

/** Takes values out of a response into variables for later steps. A value that does not fit or exist is reported, never guessed. */
export function extractValues(specs: readonly unknown[], response: AssertionResponse): { results: ExtractionResult[]; variables: Record<string, string> } {
  const context = createAssertionContext(response);
  const results: ExtractionResult[] = [];
  const variables: Record<string, string> = {};
  for (const raw of specs) {
    const parsed = extractionSpecSchema.safeParse(raw);
    if (!parsed.success) {
      const name = typeof raw === 'object' && raw !== null && typeof (raw as { name?: unknown }).name === 'string' ? (raw as { name: string }).name : '';
      results.push({ name, status: 'not_checked', secret: false, reason: 'This extraction is not set up correctly.' });
      continue;
    }
    const spec: ExtractionSpec = parsed.data;
    // A value is secret when its name or where it comes from looks like a credential.
    const secret = isCredentialName(spec.name) || (spec.from !== 'regex' && looksLikeCredentialSource(spec.expr));
    const base = { name: spec.name, secret };
    const outcome = (() => {
      if (spec.from === 'header') {
        const found = response.headers.find(([key]) => key.toLowerCase() === spec.expr.toLowerCase());
        return found ? { value: found[1] } : { notFound: 'The header is not in the response.' };
      }
      if (spec.from === 'jsonPath') {
        const doc = context.json();
        if (!doc.ok) return { unchecked: doc.reason };
        const found = queryJsonPath(doc.value, spec.expr);
        if (!found.ok) return { unchecked: found.reason };
        if (found.values.length === 0) return { notFound: 'The path matches nothing.' };
        if (found.values.length > 1) return { unchecked: 'The path matches more than one value.' };
        const value = stringify(found.values[0]);
        return value === undefined ? { notFound: 'The value is empty.' } : { value };
      }
      if (response.truncated) return { unchecked: 'The response body was truncated.' };
      if (!regexInputOk(response.body)) return { unchecked: 'The body is too long to search.' };
      const built = safeRegex(spec.expr);
      if (!built.ok) return { unchecked: built.reason };
      const match = built.regex.exec(response.body);
      if (!match) return { notFound: 'The pattern matches nothing.' };
      return { value: match[1] ?? match[0] };
    })();
    if ('value' in outcome && outcome.value === '[redacted]') {
      // The runner already hid it (a credential header). Keeping the mask as a variable would send a wrong value.
      results.push({ ...base, status: 'not_checked', reason: 'The runner hides this value. Take it from the response body instead.' });
    } else if ('value' in outcome && outcome.value !== undefined) {
      if (outcome.value.length > MAX_VALUE) {
        results.push({ ...base, status: 'not_checked', reason: 'The value is larger than 8 KB.' });
      } else {
        variables[spec.name] = outcome.value;
        results.push({ ...base, status: 'extracted', value: outcome.value });
      }
    } else if ('notFound' in outcome) results.push({ ...base, status: 'not_found', reason: outcome.notFound });
    else results.push({ ...base, status: 'not_checked', reason: (outcome as { unchecked: string }).unchecked });
  }
  return { results, variables };
}
