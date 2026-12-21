import type { BridgeDefinition } from '@bhramastra/api-contracts';
import { compileRequest, type CompileDiagnostic } from '@bhramastra/api-core';
import type { RequestRow } from './RequestRows';

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const DIAGNOSTICS: Record<CompileDiagnostic['code'], string> = {
  invalid_definition: 'Enter a URL and give each enabled header a name.',
  invalid_url: 'Enter an HTTP or HTTPS URL without a username or password.',
  invalid_header: 'Check header names and values for invalid characters.',
  invalid_body: 'Enter a valid content type for the request body.',
  invalid_auth: 'Check authentication settings.',
  missing_variable: 'Add values for the variables used in this request.',
  unknown_dynamic_variable: 'Use a named variable with a value in this draft.',
  dynamic_variable_failed: 'The request variable could not be resolved.',
};

export type RowGroup = 'query' | 'headers' | 'variables';
export interface Draft {
  method: string;
  url: string;
  query: RequestRow[];
  headers: RequestRow[];
  variables: RequestRow[];
  bodyKind: 'none' | 'raw';
  mime: string;
  text: string;
}

export const EMPTY_DRAFT: Draft = {
  method: 'GET', url: '', query: [], headers: [], variables: [], bodyKind: 'none', mime: 'application/json', text: '',
};

export type Preview = { error: string } | {
  method: string;
  origin: string;
  queryCount: number;
  headerCount: number;
  bodyBytes: number | null;
};

// Disabled rows can stay incomplete while the person is editing their draft.
const enabledPairs = (rows: RequestRow[]) => rows.filter((row) => row.enabled).map(({ key, value, enabled }) => ({ key, value, enabled }));

/** The definition and variables for a draft, or what is wrong with it. Shared by Validate and Send. */
export function draftRequest(
  draft: Draft,
  extraVars: Record<string, string> = {},
): { error: string } | { definition: BridgeDefinition; variables: Record<string, string> } {
  const variables = draft.variables.map(({ key, value }) => [key.trim(), value] as const);
  const names = variables.map(([key]) => key);
  if (names.some((key) => !key || key.startsWith('$')) || new Set(names).size !== names.length) {
    return { error: 'Use a unique name for each variable. Variable names cannot start with $.' };
  }
  if (draft.bodyKind === 'raw' && (draft.method === 'GET' || draft.method === 'HEAD')) {
    return { error: 'Choose No body for GET and HEAD requests.' };
  }
  if (draft.bodyKind === 'raw' && !draft.mime.trim()) return { error: DIAGNOSTICS.invalid_body };
  return {
    definition: {
      id: 'local-draft', revision: 1, source: { kind: 'manual' },
      method: draft.method, url: draft.url,
      query: enabledPairs(draft.query), headers: enabledPairs(draft.headers),
      auth: { type: 'none' },
      body: draft.bodyKind === 'raw' ? { kind: 'raw', mime: draft.mime, text: draft.text } : { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    },
    // Request-level draft variables take precedence over active Profile variables.
    variables: { ...extraVars, ...Object.fromEntries(variables) },
  };
}

export function previewDraft(draft: Draft, extraVars: Record<string, string> = {}): Preview {
  const built = draftRequest(draft, extraVars);
  if ('error' in built) return built;
  const result = compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } });
  if (!result.ok) return { error: DIAGNOSTICS[result.error.code] };

  const target = new URL(result.request.url);
  return {
    method: result.request.method,
    origin: target.origin,
    queryCount: target.searchParams.size,
    headerCount: result.request.headers.length,
    bodyBytes: result.request.body?.kind === 'raw' ? new TextEncoder().encode(result.request.body.text).byteLength : null,
  };
}
