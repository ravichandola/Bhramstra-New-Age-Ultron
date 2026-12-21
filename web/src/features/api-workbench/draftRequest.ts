import { SECRET_NAME_PATTERN, bridgeAuthSchema, type BridgeAuth, type BridgeDefinition } from '@bhramastra/api-contracts';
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

/** How the request authenticates. Only a secret's name is ever held here, never its value. */
export type DraftAuth =
  | { type: 'none' }
  | { type: 'bearer'; secret: string }
  | { type: 'api_key'; location: 'header' | 'query'; name: string; secret: string }
  | { type: 'basic'; username: string; secret: string }
  | {
    type: 'oauth2';
    grant: 'client_credentials' | 'authorization_code';
    tokenUrl: string;
    /** Empty for client credentials. */
    authUrl: string;
    clientId: string;
    scopes: string;
    audience: string;
    clientAuth: 'basic' | 'body';
    /** The client secret's name. Empty is a public client, which authorization code allows. */
    secret: string;
  };

export const NO_AUTH: DraftAuth = { type: 'none' };

/** The name a new secret starts with for each type. */
export const DEFAULT_SECRET: Record<Exclude<DraftAuth['type'], 'none'>, string> = {
  bearer: 'token', api_key: 'api_key', basic: 'password', oauth2: 'client_secret',
};

export function authForType(type: DraftAuth['type']): DraftAuth {
  if (type === 'bearer') return { type, secret: DEFAULT_SECRET.bearer };
  if (type === 'api_key') return { type, location: 'header', name: 'X-Api-Key', secret: DEFAULT_SECRET.api_key };
  if (type === 'basic') return { type, username: '', secret: DEFAULT_SECRET.basic };
  if (type === 'oauth2') {
    return {
      type, grant: 'client_credentials', tokenUrl: '', authUrl: '', clientId: '', scopes: '', audience: '', clientAuth: 'basic',
      secret: DEFAULT_SECRET.oauth2,
    };
  }
  return NO_AUTH;
}

/** The secret a draft needs, or null. */
export const secretNameOf = (auth: DraftAuth): string | null => (auth.type === 'none' || auth.secret === '' ? null : auth.secret);

const SECRET_NAME_ERROR = 'Name the secret with lower-case letters, digits and underscores, starting with a letter (for example token). The value is entered in the extension, not here.';

/** The saved form of the authentication, or what is wrong with it. Shared by Validate, Send and Save. */
export function authToDefinition(auth: DraftAuth): { auth: BridgeAuth } | { error: string } {
  if (auth.type === 'none') return { auth: { type: 'none' } };
  if (auth.type === 'oauth2') return oauthToDefinition(auth);
  if (!SECRET_NAME_PATTERN.test(auth.secret)) return { error: SECRET_NAME_ERROR };
  if (auth.type === 'bearer') return { auth: { type: 'bearer', values: { token: { secret: auth.secret } } } };
  if (auth.type === 'basic') {
    if (auth.username.length > 256) return { error: 'The user name can be up to 256 characters.' };
    return { auth: { type: 'basic', values: { username: auth.username, password: { secret: auth.secret } } } };
  }
  const name = auth.name.trim();
  if (!name || name.length > 256) return { error: 'Enter the name of the API key header or query parameter.' };
  return { auth: { type: 'api_key', values: { location: auth.location, name, value: { secret: auth.secret } } } };
}

/** The saved form of OAuth 2.0 settings. A public client (authorization code only) may leave the secret name empty. */
function oauthToDefinition(auth: Extract<DraftAuth, { type: 'oauth2' }>): { auth: BridgeAuth } | { error: string } {
  const tokenUrl = auth.tokenUrl.trim();
  const authUrl = auth.grant === 'authorization_code' ? auth.authUrl.trim() : '';
  const clientId = auth.clientId.trim();
  if (!tokenUrl) return { error: 'Enter the token URL.' };
  if (auth.grant === 'authorization_code' && !authUrl) return { error: 'Enter the authorization URL.' };
  if (!clientId) return { error: 'Enter the client ID.' };
  const needsSecret = auth.grant === 'client_credentials' || auth.secret !== '';
  if (needsSecret && !SECRET_NAME_PATTERN.test(auth.secret)) return { error: SECRET_NAME_ERROR };
  const scopes = auth.scopes.split(/\s+/).filter(Boolean).join(' ');
  const parsed = bridgeAuthSchema.safeParse({
    type: 'oauth2',
    values: {
      grant: auth.grant, tokenUrl, authUrl, clientId, scopes, audience: auth.audience.trim(), clientAuth: auth.clientAuth,
      clientSecret: needsSecret ? { secret: auth.secret } : null,
    },
  });
  return parsed.success ? { auth: parsed.data } : { error: 'Check the OAuth 2.0 settings: the addresses, client ID, scopes and audience.' };
}

/** Authentication that would send the same header or parameter twice is refused before anything is sent. */
export function authConflict(auth: DraftAuth, draft: Pick<Draft, 'headers' | 'query'>): string | null {
  const names = (rows: RequestRow[]) => rows.filter((row) => row.enabled && row.key.trim()).map((row) => row.key.trim().toLowerCase());
  if ((auth.type === 'bearer' || auth.type === 'basic' || auth.type === 'oauth2') && names(draft.headers).includes('authorization')) {
    return 'Remove the Authorization header or set Authentication to None.';
  }
  if (auth.type === 'api_key') {
    const taken = auth.location === 'header' ? names(draft.headers) : names(draft.query);
    if (taken.includes(auth.name.trim().toLowerCase())) {
      return `Remove the ${auth.name.trim()} ${auth.location === 'header' ? 'header' : 'parameter'} or set Authentication to None.`;
    }
  }
  return null;
}

/** A short line for the preview. It names the secret and never a value. */
export function describeAuth(auth: DraftAuth): string | null {
  if (auth.type === 'none') return null;
  if (auth.type === 'bearer') return `Bearer token (secret ${auth.secret})`;
  if (auth.type === 'basic') return `Basic (secret ${auth.secret})`;
  if (auth.type === 'oauth2') {
    const grant = auth.grant === 'client_credentials' ? 'client credentials' : 'authorization code';
    return `OAuth 2.0 ${grant}${auth.secret ? ` (client secret ${auth.secret})` : ''}`;
  }
  return `API key ${auth.name.trim()} in ${auth.location === 'header' ? 'a header' : 'the query'} (secret ${auth.secret})`;
}

export type RowGroup = 'query' | 'headers' | 'variables';
export interface Draft {
  method: string;
  url: string;
  query: RequestRow[];
  headers: RequestRow[];
  variables: RequestRow[];
  auth: DraftAuth;
  bodyKind: 'none' | 'raw';
  mime: string;
  text: string;
}

/** Makes an isolated copy of a draft so later edits do not mutate a saved snapshot. */
export function cloneDraft(draft: Draft): Draft {
  return {
    ...draft,
    query: draft.query.map((row) => ({ ...row })),
    headers: draft.headers.map((row) => ({ ...row })),
    variables: draft.variables.map((row) => ({ ...row })),
    auth: { ...draft.auth },
  };
}

export const EMPTY_DRAFT: Draft = {
  method: 'GET', url: '', query: [], headers: [], variables: [], auth: NO_AUTH, bodyKind: 'none', mime: 'application/json', text: '',
};

export type Preview = { error: string } | {
  method: string;
  origin: string;
  queryCount: number;
  headerCount: number;
  bodyBytes: number | null;
  /** How it authenticates, naming the secret. Null for none. */
  auth: string | null;
};

// Disabled rows can stay incomplete while the person is editing their draft.
const enabledPairs = (rows: RequestRow[]) => rows.filter((row) => row.enabled).map(({ key, value, enabled }) => ({ key, value, enabled }));

/**
 * The draft's own variables. An empty one does not hide a profile value: a saved request keeps credential-named variables
 * with an empty value, so the profile (or the person) still has to be able to fill it in.
 */
export function draftOverrides(variables: ReadonlyArray<readonly [string, string]>, profileVars: Record<string, string>): Record<string, string> {
  return Object.fromEntries(variables.filter(([key, value]) => value !== '' || !Object.hasOwn(profileVars, key)));
}

const VAR_TEMPLATE_RE = /\{\{([^{}]+)\}\}/g;

function collectTokens(text: string, out: Set<string>) {
  for (const match of text.matchAll(VAR_TEMPLATE_RE)) {
    const name = match[1]?.trim() ?? '';
    if (name && !name.startsWith('$')) out.add(name);
  }
}

/** Names of non-dynamic `{{variables}}` referenced by any enabled part of a request definition. */
export function usedVariableNames(definition: BridgeDefinition): Set<string> {
  const used = new Set<string>();
  collectTokens(definition.url, used);
  for (const row of definition.query) if (row.enabled) { collectTokens(row.key, used); collectTokens(row.value, used); }
  for (const row of definition.headers) if (row.enabled) { collectTokens(row.key, used); collectTokens(row.value, used); }
  if (definition.auth.type === 'api_key') collectTokens(definition.auth.values.name, used);
  if (definition.auth.type === 'basic') collectTokens(definition.auth.values.username, used);
  if (definition.auth.type === 'oauth2') {
    const { tokenUrl, authUrl, clientId, scopes, audience } = definition.auth.values;
    for (const field of [tokenUrl, authUrl, clientId, scopes, audience]) collectTokens(field, used);
  }
  if (definition.body.kind === 'raw') {
    collectTokens(definition.body.mime, used);
    collectTokens(definition.body.text, used);
  } else if (definition.body.kind === 'urlencoded') {
    for (const field of definition.body.fields) if (field.enabled) { collectTokens(field.key, used); collectTokens(field.value, used); }
  }
  return used;
}

/** Keeps only variables actually referenced by the request so unused profile/draft values are never sent. */
export function pickUsedVariables(all: Record<string, string>, definition: BridgeDefinition): Record<string, string> {
  const used = usedVariableNames(definition);
  const picked: Record<string, string> = {};
  for (const name of used) {
    if (name !== '__proto__' && Object.hasOwn(all, name)) picked[name] = all[name]!;
  }
  return picked;
}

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
  const auth = authToDefinition(draft.auth);
  if ('error' in auth) return auth;
  const conflict = authConflict(draft.auth, draft);
  if (conflict) return { error: conflict };
  const definition: BridgeDefinition = {
    id: 'local-draft', revision: 1, source: { kind: 'manual' },
    method: draft.method, url: draft.url,
    query: enabledPairs(draft.query), headers: enabledPairs(draft.headers),
    auth: auth.auth,
    body: draft.bodyKind === 'raw' ? { kind: 'raw', mime: draft.mime, text: draft.text } : { kind: 'none' },
    settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
  };
  // Request-level draft variables take precedence over active Profile variables; only referenced ones are sent.
  const merged = { ...extraVars, ...draftOverrides(variables, extraVars) };
  return {
    definition,
    variables: pickUsedVariables(merged, definition),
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
    auth: describeAuth(draft.auth),
  };
}

/** The address a draft would be sent to, from the URL and variables alone, so an error elsewhere does not hide it. */
export function draftOrigin(draft: Draft, extraVars: Record<string, string> = {}): string | null {
  const names = draft.variables.map(({ key }) => key.trim());
  if (names.some((key) => !key || key.startsWith('$')) || new Set(names).size !== names.length) return null;
  const result = compileRequest(
    {
      id: 'local-draft', revision: 1, source: { kind: 'manual' }, method: 'GET', url: draft.url,
      query: [], headers: [], auth: { type: 'none' }, body: { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 } },
    },
    { profile: 'native', scopes: { local: { ...extraVars, ...draftOverrides(draft.variables.map(({ key, value }) => [key.trim(), value] as const), extraVars) } } },
  );
  return result.ok ? new URL(result.request.url).origin : null;
}

export interface ResolvedOAuth {
  /** The settings with variables filled in, the way the extension reads them. */
  oauth: Extract<BridgeAuth, { type: 'oauth2' }>['values'];
  /** The API address the token is for. */
  apiOrigin: string;
  /** Where the token request goes: the client secret is set for this address. */
  tokenOrigin: string;
}

/** The OAuth 2.0 settings of a draft with variables filled in, or null when they are not complete yet. */
export function resolveOAuth(draft: Draft, extraVars: Record<string, string> = {}): ResolvedOAuth | null {
  if (draft.auth.type !== 'oauth2') return null;
  const built = draftRequest(draft, extraVars);
  const apiOrigin = draftOrigin(draft, extraVars);
  if ('error' in built || !apiOrigin || built.definition.auth.type !== 'oauth2') return null;
  const fill = (text: string): string | null => {
    let missing = false;
    const out = text.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (_all, name: string) => {
      if (name === '__proto__' || !Object.hasOwn(built.variables, name)) { missing = true; return ''; }
      return built.variables[name]!;
    });
    return missing ? null : out;
  };
  const v = built.definition.auth.values;
  // The same tidying as the request compiler, so the extension looks up the token this Send will use.
  const tidy = (text: string): string | null => fill(text)?.trim() ?? null;
  const tokenUrl = tidy(v.tokenUrl);
  const authUrl = tidy(v.authUrl);
  const clientId = tidy(v.clientId);
  const scopesRaw = fill(v.scopes);
  const scopes = scopesRaw === null ? null : scopesRaw.split(/\s+/).filter(Boolean).join(' ');
  const audience = tidy(v.audience);
  if ([v.tokenUrl, v.authUrl, v.clientId, v.scopes, v.audience].some((text) => /\{\{\s*\$/.test(text))) return null;
  if (tokenUrl === null || authUrl === null || clientId === null || scopes === null || audience === null) return null;
  let tokenOrigin: string;
  try { tokenOrigin = new URL(tokenUrl).origin; } catch { return null; }
  return { oauth: { ...v, tokenUrl, authUrl, clientId, scopes, audience }, apiOrigin, tokenOrigin };
}
