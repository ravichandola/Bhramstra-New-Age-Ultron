import type { SpecOperation } from '@bhramastra/api-contracts';
import { isCredentialName } from '../credentialNames.ts';

/** A value the person picked for a path parameter: a variable name, or a literal they typed. */
export type TestDatum = { kind: 'variable' | 'literal'; value: string };

export interface DraftOptions {
  testData?: Record<string, TestDatum>;
  /** The variable the base URL comes from. The draft never contains a host from a recording. */
  baseUrlVariable?: string;
}

interface Field { key: string; value: string; enabled: boolean }

/** An unsaved request, in plain terms the Console turns into its editor draft. */
export interface EvidenceDraft {
  name: string;
  method: string;
  url: string;
  query: Field[];
  headers: Field[];
  body: { kind: 'none' } | { kind: 'raw'; mime: string; text: string };
  /** Variables the draft refers to, with empty values for the person to fill in. */
  variables: Record<string, string>;
  /** Which operation and exchange it came from, for the evidence link. Ids only. */
  source: { stepOperation: string; fromExchange: string };
}

const VARIABLE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/**
 * WB-EVD-02. Builds a draft from a candidate. It reads the operation's spec example and nothing else: the
 * candidate holds ids, so no recorded token, id or cookie can reach the draft. Credential-looking names in the
 * example are dropped. Returns null when the operation is gone or the chosen test data is not usable.
 */
export function draftFromCandidate(
  candidate: { operationId: string; exchangeId: string }, operations: SpecOperation[], options: DraftOptions = {},
): EvidenceDraft | null {
  const op = operations.find((o) => o.id === candidate.operationId);
  if (!op) return null;

  const baseVar = options.baseUrlVariable ?? 'baseUrl';
  if (!VARIABLE.test(baseVar)) return null;
  const variables: Record<string, string> = { [baseVar]: '' };

  let failed = false;
  const path = op.pathTemplate.replace(/\{([^{}/]+)\}/g, (_all, param: string) => {
    const datum = options.testData?.[param];
    if (datum?.kind === 'literal') {
      if (/[\r\n\0/?#]/.test(datum.value)) failed = true;
      return encodeURIComponent(datum.value);
    }
    const name = datum?.kind === 'variable' ? datum.value : param;
    if (!VARIABLE.test(name)) {
      failed = true;
      return '';
    }
    variables[name] = '';
    return `{{${name}}}`;
  });
  if (failed) return null;

  const safe = (key: string) => key.trim() !== '' && !isCredentialName(key);
  const query = Object.entries(op.example?.query ?? {}).filter(([k]) => safe(k)).map(([key, value]) => ({ key, value, enabled: true }));
  const rows = Object.entries(op.example?.headers ?? {}).filter(([k, v]) => safe(k) && !/[\r\n\0]/.test(k + v));
  const contentType = rows.find(([k]) => k.toLowerCase() === 'content-type')?.[1];
  const headers = rows.filter(([k]) => k.toLowerCase() !== 'content-type').map(([key, value]) => ({ key, value, enabled: true }));
  const text = op.example?.body;

  return {
    name: `${op.method} ${op.pathTemplate}`,
    method: op.method,
    url: `{{${baseVar}}}${path}`,
    query,
    headers,
    body: text === undefined ? { kind: 'none' } : { kind: 'raw', mime: contentType ?? 'application/json', text },
    variables,
    source: { stepOperation: op.id, fromExchange: candidate.exchangeId },
  };
}
