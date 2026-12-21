import { savedRequestContentSchema, type SavedRequestContent } from '@bhramastra/api-contracts';
import { isCredentialName } from '@bhramastra/api-core';
import { authConflict, authToDefinition, EMPTY_DRAFT, NO_AUTH, type Draft, type DraftAuth } from './draftRequest';
import type { RequestRow } from './RequestRows';

const TIMEOUTS = { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 };

/** A value that only refers to a variable, with or without a scheme word: `{{token}}`, `Bearer {{token}}`. */
const TEMPLATE_ONLY = /^(?:[A-Za-z][A-Za-z-]*\s+)?\{\{[^{}]+\}\}$/;

export type DraftContent = { content: SavedRequestContent } | { error: string };

const literalCredential = (name: string, value: string) =>
  isCredentialName(name) && value.trim() !== '' && !TEMPLATE_ONLY.test(value.trim());

const credentialMessage = (name: string) =>
  `Use Authentication and a secret for ${name}, or put the value in a variable such as {{token}}, so the secret is not saved with the request.`;

/** Some APIs take the key itself as the Basic user name (`sk_live_…`). A user name like that would be saved in the request. */
const KEY_LIKE_USERNAME = /^(?:sk|rk|pk|ghp|gho|ghs|xox[a-z]|AKIA|AIza)[_-]?[A-Za-z0-9]|^[A-Za-z0-9_-]{32,}$/;
const keyLikeUsername = (auth: DraftAuth) =>
  auth.type === 'basic' && auth.username.trim() !== '' && !/\{\{[^{}]+\}\}/.test(auth.username) && KEY_LIKE_USERNAME.test(auth.username.trim());

const keepRow = (row: RequestRow) => row.key.trim() !== '';
const asRow = ({ key, value, enabled }: RequestRow) => ({ key, value, enabled });

/** `https://user:pass@host`: a password in the address would be saved in a revision that can never be changed. */
const URL_USERINFO = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*@/i;

/** The variables a credential-named header or query value points at: their values are not saved either. */
function credentialVariables(rows: readonly RequestRow[], url: string): Set<string> {
  const names = new Set<string>();
  const collect = (text: string) => { for (const m of text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) names.add(m[1]!); };
  for (const row of rows) if (isCredentialName(row.key.trim())) collect(row.value);
  const query = url.split('#')[0]?.split('?')[1];
  if (query) for (const [name, value] of new URLSearchParams(query)) if (isCredentialName(name)) collect(value);
  return names;
}

function urlQueryCredential(url: string): string | null {
  const query = url.split('#')[0]?.split('?')[1];
  if (!query) return null;
  for (const [name, value] of new URLSearchParams(query)) if (literalCredential(name, value)) return name;
  return null;
}

/**
 * What would be saved for this draft, or what is wrong with it. Blank rows are dropped, and nothing that looks like a
 * secret is kept: a credential-named header or query value must be a variable reference, and credential-named
 * variables are saved without their value. The page keeps what was typed, so Send still works until the person leaves.
 */
export function draftToContent(draft: Draft): DraftContent {
  if (!draft.url.trim()) return { error: 'Enter a request URL.' };
  if (draft.bodyKind === 'raw' && (draft.method === 'GET' || draft.method === 'HEAD')) {
    return { error: 'Choose No body for GET and HEAD requests.' };
  }
  if (draft.bodyKind === 'raw' && !draft.mime.trim()) return { error: 'Enter a valid content type for the request body.' };

  const variables = draft.variables.filter(keepRow).map(({ key, value }) => ({ key: key.trim(), value }));
  const names = variables.map((variable) => variable.key);
  if (names.some((name) => name.startsWith('$')) || new Set(names).size !== names.length) {
    return { error: 'Use a unique name for each variable. Variable names cannot start with $.' };
  }

  const authDefinition = authToDefinition(draft.auth);
  if ('error' in authDefinition) return authDefinition;
  const conflict = authConflict(draft.auth, draft);
  if (conflict) return { error: conflict };

  if (keyLikeUsername(draft.auth)) return { error: 'The user name looks like a key. Put it in a variable such as {{user}}, so it is not saved with the request.' };
  const leaked = [...draft.query, ...draft.headers].filter(keepRow).find((row) => literalCredential(row.key.trim(), row.value));
  if (leaked) return { error: credentialMessage(leaked.key.trim()) };
  if (URL_USERINFO.test(draft.url.trim())) return { error: 'Remove the user name and password from the address. Put the secret in a variable and a header instead.' };
  const inUrl = urlQueryCredential(draft.url);
  if (inUrl) return { error: credentialMessage(inUrl) };

  const secretVariables = credentialVariables([...draft.query, ...draft.headers].filter(keepRow), draft.url);
  // A variable used as the Basic user name or the API key name is saved without its value, like one in a credential header.
  const authText = draft.auth.type === 'basic' ? draft.auth.username : draft.auth.type === 'api_key' ? draft.auth.name : '';
  for (const m of authText.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)) secretVariables.add(m[1]!);
  const parsed = savedRequestContentSchema.safeParse({
    format: 1,
    definition: {
      method: draft.method,
      url: draft.url.trim(),
      query: draft.query.filter(keepRow).map(asRow),
      headers: draft.headers.filter(keepRow).map(asRow),
      auth: authDefinition.auth,
      body: draft.bodyKind === 'raw' ? { kind: 'raw', mime: draft.mime, text: draft.text } : { kind: 'none' },
      settings: { followRedirects: false, maxRedirects: 0, timeouts: TIMEOUTS },
      source: { kind: 'manual' },
    },
    // A credential-named variable keeps its name, so `{{token}}` still has something to point at, but not its value.
    variables: variables.map((variable) => (isCredentialName(variable.key) || secretVariables.has(variable.key) ? { ...variable, value: '' } : variable)),
  });
  if (!parsed.success) {
    const tooLarge = parsed.error.issues.some((issue) => issue.message === 'The saved request is too large.');
    return { error: tooLarge ? 'This request is too large to save. Shorten the body or remove variables.' : 'This request cannot be saved. Check the URL, header names and values.' };
  }
  return { content: parsed.data };
}

/** Rows get new ids, starting after `from`. */
const toRows = (rows: readonly { key: string; value: string; enabled?: boolean }[], from: number): RequestRow[] =>
  rows.map((row, index) => ({ id: from + index, key: row.key, value: row.value, enabled: row.enabled ?? true }));

function authToDraft(auth: SavedRequestContent['definition']['auth']): DraftAuth {
  if (auth.type === 'bearer') return { type: 'bearer', secret: auth.values.token.secret };
  if (auth.type === 'basic') return { type: 'basic', username: auth.values.username, secret: auth.values.password.secret };
  if (auth.type === 'api_key') {
    return { type: 'api_key', location: auth.values.location, name: auth.values.name, secret: auth.values.value.secret };
  }
  if (auth.type === 'oauth2') {
    const { grant, tokenUrl, authUrl, clientId, scopes, audience, clientAuth, clientSecret } = auth.values;
    return { type: 'oauth2', grant, tokenUrl, authUrl, clientId, scopes, audience, clientAuth, secret: clientSecret?.secret ?? '' };
  }
  return NO_AUTH;
}

/** The draft a saved request opens as. */
export function contentToDraft(content: SavedRequestContent): Draft {
  const { definition } = content;
  const query = toRows(definition.query, 0);
  const headers = toRows(definition.headers, query.length);
  const variables = toRows(content.variables, query.length + headers.length);
  const body = definition.body;
  return {
    method: definition.method,
    url: definition.url,
    query,
    headers,
    variables,
    auth: authToDraft(definition.auth),
    bodyKind: body.kind === 'none' ? 'none' : 'raw',
    mime: body.kind === 'raw' ? body.mime : body.kind === 'urlencoded' ? 'application/x-www-form-urlencoded' : EMPTY_DRAFT.mime,
    text: body.kind === 'raw'
      ? body.text
      : body.kind === 'urlencoded' ? new URLSearchParams(body.fields.filter((f) => f.enabled).map((f) => [f.key, f.value])).toString() : '',
  };
}

/** The id for the next row added to a draft. Never reuses one, even after rows were removed or a request was opened. */
export function nextRowId(draft: Draft): number {
  const ids = [...draft.query, ...draft.headers, ...draft.variables].map((row) => row.id);
  return ids.length ? Math.max(...ids) + 1 : 0;
}

/** Key order does not matter: the database stores jsonb, which sorts keys. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sameContent = (a: SavedRequestContent, b: SavedRequestContent): boolean => canonical(a) === canonical(b);

/**
 * Whether the draft differs from what is saved. With nothing saved, any change from an empty draft counts. A draft
 * that cannot be saved as it is (a literal secret, no URL) differs from anything saved.
 */
export function isDirty(draft: Draft, base: SavedRequestContent | null): boolean {
  if (base === null) return canonical(draftShape(draft)) !== canonical(draftShape(EMPTY_DRAFT));
  const now = draftToContent(draft);
  return 'error' in now || !sameContent(now.content, base);
}

/** What counts as typed into a draft: row ids and blank rows do not. */
function draftShape(draft: Draft) {
  const rows = (list: RequestRow[]) => list.filter(keepRow).map(asRow);
  return { ...draft, query: rows(draft.query), headers: rows(draft.headers), variables: rows(draft.variables) };
}
