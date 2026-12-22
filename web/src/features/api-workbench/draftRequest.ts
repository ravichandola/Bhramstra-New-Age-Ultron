import {
  BRIDGE_LIMITS,
  SECRET_NAME_PATTERN,
  bridgeAuthSchema,
  savedRequestAuthSchema,
  type AuthProfile,
  type BridgeAuth,
  type BridgeDefinition,
  type SavedRequestAuth,
  type WorkbenchAttachment,
} from '@bhramastra/api-contracts';
import { compileRequest, type CompileDiagnostic } from '@bhramastra/api-core';
import type { ExtractionRow, TestRow } from '../../domain/requestTests';
import type { RequestRow } from './RequestRows';

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
const DIAGNOSTICS: Record<CompileDiagnostic['code'], string> = {
  invalid_definition: 'Enter a URL and give each enabled header a name.',
  invalid_url: 'Enter an HTTP or HTTPS URL without a username or password.',
  invalid_header: 'Check header names and values for invalid characters.',
  invalid_body: 'Check the body content type and multipart field names.',
  invalid_auth: 'Check authentication settings.',
  auth_profile_not_found: 'The selected auth profile was not found in the active environment.',
  missing_variable: 'Add values for the variables used in this request.',
  unknown_dynamic_variable: 'Use a named variable with a value in this draft.',
  dynamic_variable_failed: 'The request variable could not be resolved.',
};

/** How the request authenticates. Only a secret's name or profile name is ever held here, never its value. */
export type DraftAuth =
  | { type: 'none' }
  | { type: 'profile'; name: string }
  | { type: 'bearer'; secret: string }
  | { type: 'api_key'; location: 'header' | 'query'; name: string; secret: string }
  | { type: 'basic'; username: string; secret: string }
  | {
    type: 'oauth2';
    grant: 'client_credentials' | 'authorization_code' | 'password';
    tokenUrl: string;
    /** Empty for client credentials and password. */
    authUrl: string;
    clientId: string;
    scopes: string;
    audience: string;
    clientAuth: 'basic' | 'body';
    /** The client secret's name. Empty is a public client, which authorization code and password allow. */
    secret: string;
  };

export const NO_AUTH: DraftAuth = { type: 'none' };

/** The name a new secret starts with for each type. */
export const DEFAULT_SECRET: Record<Exclude<DraftAuth['type'], 'none' | 'profile'>, string> = {
  bearer: 'token', api_key: 'api_key', basic: 'password', oauth2: 'client_secret',
};

export function authForType(type: DraftAuth['type']): DraftAuth {
  if (type === 'profile') return { type, name: '' };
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

/** Converts a concrete `BridgeAuth` profile entry back to a `DraftAuth` for UI status checks. */
export function bridgeAuthToDraft(auth: BridgeAuth): DraftAuth {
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

/** Resolves a `{ type: 'profile' }` draft auth against the active environment's `authProfiles`, if available. */
export function resolveDraftAuth(
  auth: DraftAuth,
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): DraftAuth | null {
  if (auth.type !== 'profile') return auth;
  if (!auth.name || !authProfiles || !Object.hasOwn(authProfiles, auth.name)) return null;
  return bridgeAuthToDraft(authProfiles[auth.name]!);
}

/** The secret a draft needs, or null. */
export const secretNameOf = (auth: DraftAuth): string | null => (
  auth.type === 'none' || auth.type === 'profile' || auth.secret === '' ? null : auth.secret
);

const SECRET_NAME_ERROR = 'Name the secret with lower-case letters, digits and underscores, starting with a letter (for example token). The value is entered in the extension, not here.';

/** The saved form of the authentication, keeping `{ type: 'profile' }` references intact. */
export function authToSaved(auth: DraftAuth): { auth: SavedRequestAuth } | { error: string } {
  if (auth.type === 'profile') {
    const name = auth.name.trim();
    const parsed = savedRequestAuthSchema.safeParse({ type: 'profile', values: { name } });
    return parsed.success
      ? { auth: parsed.data }
      : { error: 'Choose an auth profile name using lower-case letters, digits, underscores or hyphens.' };
  }
  return authToDefinition(auth);
}

/** The concrete bridge form of the authentication, or what is wrong with it. Shared by Validate and Send. */
export function authToDefinition(
  auth: DraftAuth,
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): { auth: BridgeAuth } | { error: string } {
  if (auth.type === 'profile') {
    const name = auth.name.trim();
    if (!name) return { error: 'Choose an auth profile under Authentication.' };
    if (!authProfiles || !Object.hasOwn(authProfiles, name)) {
      return { error: `Auth profile "${name}" was not found in the active environment, so nothing was sent.` };
    }
    return { auth: authProfiles[name]! };
  }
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

/** The saved form of OAuth 2.0 settings. A public client (authorization code and password) may leave the secret name empty. */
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

/** A short line for the preview. It names the secret or profile and never a value. */
export function describeAuth(auth: DraftAuth, authProfiles?: Readonly<Record<string, AuthProfile>>): string | null {
  if (auth.type === 'none') return null;
  if (auth.type === 'profile') {
    const resolved = resolveDraftAuth(auth, authProfiles);
    return resolved
      ? `Profile "${auth.name}" (${describeAuth(resolved) ?? 'none'})`
      : `Profile "${auth.name}" (not found in active environment)`;
  }
  if (auth.type === 'bearer') return `Bearer token (secret ${auth.secret})`;
  if (auth.type === 'basic') return `Basic (secret ${auth.secret})`;
  if (auth.type === 'oauth2') {
    const grant = auth.grant === 'client_credentials' ? 'client credentials' : auth.grant === 'password' ? 'password' : 'authorization code';
    return `OAuth 2.0 ${grant}${auth.secret ? ` (client secret ${auth.secret})` : ''}`;
  }
  return `API key ${auth.name.trim()} in ${auth.location === 'header' ? 'a header' : 'the query'} (secret ${auth.secret})`;
}

export interface DraftMultipartPart {
  id: number;
  kind: 'text' | 'file';
  key: string;
  /** Text value when `kind === 'text'` (accepts `{{var}}`). Ignored for file parts. */
  value: string;
  /** File name hint saved with the request when `kind === 'file'`. Never holds bytes. */
  fileRef: string;
  contentType: string;
  enabled: boolean;
  /** Page-memory-only File chosen for this tab; never saved or placed in Recent history. */
  file?: File;
}

export type SentBodySummary =
  | {
    kind: 'multipart';
    parts: Array<{ key: string; partKind: 'text' | 'file'; fileName?: string; contentType: string; size: number | null }>;
  }
  | { kind: 'binary'; fileName: string; contentType: string; size: number | null };

export type RowGroup = 'query' | 'headers' | 'variables';
export interface Draft {
  method: string;
  url: string;
  query: RequestRow[];
  headers: RequestRow[];
  variables: RequestRow[];
  auth: DraftAuth;
  bodyKind: 'none' | 'raw' | 'multipart' | 'binary';
  mime: string;
  text: string;
  multipartParts: DraftMultipartPart[];
  binaryFileRef: string;
  binaryContentType: string;
  /** Page-memory-only File chosen for this tab; never saved or placed in Recent history. */
  binaryFile?: File;
  followRedirects: boolean;
  maxRedirects: number;
  allowDowngrade: boolean;
  /** Checks on the response, saved with the request. */
  tests: TestRow[];
  /** Values to take from the response for later requests, saved with the request. */
  extractions: ExtractionRow[];
}

/** Makes an isolated copy of a draft. Local File objects are stripped so history never holds file bytes. */
export function cloneDraft(draft: Draft): Draft {
  return {
    ...draft,
    query: draft.query.map((row) => ({ ...row })),
    headers: draft.headers.map((row) => ({ ...row })),
    variables: draft.variables.map((row) => ({ ...row })),
    tests: draft.tests.map((row) => ({ ...row })),
    extractions: draft.extractions.map((row) => ({ ...row })),
    auth: { ...draft.auth },
    multipartParts: draft.multipartParts.map(({ file: _file, ...part }) => ({ ...part })),
    binaryFile: undefined,
  };
}

export const EMPTY_DRAFT: Draft = {
  method: 'GET', url: '', query: [], headers: [], variables: [], auth: NO_AUTH,
  bodyKind: 'none', mime: 'application/json', text: '',
  multipartParts: [], binaryFileRef: '', binaryContentType: '',
  followRedirects: false, maxRedirects: 0, allowDowngrade: false,
  tests: [], extractions: [],
};

export type Preview = { error: string } | {
  method: string;
  origin: string;
  queryCount: number;
  headerCount: number;
  bodyBytes: number | null;
  bodySummary?: string;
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
  } else if (definition.body.kind === 'multipart') {
    for (const part of definition.body.parts) {
      if (!part.enabled) continue;
      collectTokens(part.key, used);
      if (part.kind === 'text') collectTokens(part.value, used);
      if (part.contentType) collectTokens(part.contentType, used);
    }
  } else if (definition.body.kind === 'binary' && definition.body.contentType) {
    collectTokens(definition.body.contentType, used);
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

const HEADER_VALUE_RE = /^[\t\x20-\x7e\x80-\xff]*$/;

function validContentType(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= BRIDGE_LIMITS.keyChars && HEADER_VALUE_RE.test(trimmed);
}

function safeFileName(name: string, fallback: string): string {
  const cleaned = name.replace(/[\r\n\0]/g, '').trim().slice(0, BRIDGE_LIMITS.keyChars).trim();
  return cleaned || fallback;
}

function safeFileMime(type: string): string {
  const cleaned = type.trim().slice(0, BRIDGE_LIMITS.keyChars).trim();
  return cleaned && HEADER_VALUE_RE.test(cleaned) ? cleaned : 'application/octet-stream';
}

/** Enabled multipart parts shared by `draftRequest` and `encodeDraftAttachments` so indices stay aligned. */
export function enabledMultipartParts(draft: Pick<Draft, 'multipartParts'>): DraftMultipartPart[] {
  return draft.multipartParts.filter((part) => part.enabled);
}

function buildBody(draft: Draft): { body: BridgeDefinition['body'] } | { error: string } {
  if (draft.bodyKind === 'none') return { body: { kind: 'none' } };
  if (draft.method === 'GET' || draft.method === 'HEAD') {
    return { error: 'Choose No body for GET and HEAD requests.' };
  }
  if (draft.bodyKind === 'raw') {
    if (!draft.mime.trim()) return { error: DIAGNOSTICS.invalid_body };
    return { body: { kind: 'raw', mime: draft.mime, text: draft.text } };
  }
  if (draft.bodyKind === 'binary') {
    const fileRef = (draft.binaryFile?.name || draft.binaryFileRef).trim();
    if (!fileRef) return { error: 'Choose a file or enter a file name hint for the binary body.' };
    const ct = draft.binaryContentType.trim();
    if (ct && !validContentType(ct)) return { error: DIAGNOSTICS.invalid_body };
    return { body: { kind: 'binary', fileRef, ...(ct ? { contentType: ct } : {}) } };
  }
  const parts: Extract<BridgeDefinition['body'], { kind: 'multipart' }>['parts'] = [];
  for (const part of enabledMultipartParts(draft)) {
    const ct = part.contentType.trim();
    if (ct && !validContentType(ct)) return { error: DIAGNOSTICS.invalid_body };
    if (part.kind === 'text') {
      parts.push({ kind: 'text', key: part.key, value: part.value, enabled: true, ...(ct ? { contentType: ct } : {}) });
    } else {
      const key = part.key.trim();
      const fileRef = (part.file?.name || part.fileRef).trim();
      if (!key) return { error: 'Enter a field name for each enabled file part.' };
      if (!fileRef) return { error: `Choose a file or enter a file name hint for the "${key}" part.` };
      parts.push({ kind: 'file', key, fileRef, enabled: true, ...(ct ? { contentType: ct } : {}) });
    }
  }
  return { body: { kind: 'multipart', parts } };
}

/** Reads file bytes using `arrayBuffer()` when available, falling back to `FileReader` (for jsdom). */
async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file.'));
    reader.readAsArrayBuffer(file);
  });
  return new Uint8Array(buffer);
}

/** Encodes a `Uint8Array` into base64 in bounded chunks so large files never overflow the call stack. */
async function fileToBase64(file: File): Promise<string> {
  const bytes = await readFileBytes(file);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Validates picked files and encodes them for one bridge send; never mutates saved requests or history. */
export async function encodeDraftAttachments(
  draft: Draft,
): Promise<{ attachments: WorkbenchAttachment[] } | { error: string }> {
  if (draft.bodyKind !== 'multipart' && draft.bodyKind !== 'binary') return { attachments: [] };
  if (draft.bodyKind === 'binary') {
    const file = draft.binaryFile;
    if (!file) {
      const hint = draft.binaryFileRef.trim();
      return { error: `Choose a file${hint ? ` (${hint})` : ''} before sending.` };
    }
    if (file.size > BRIDGE_LIMITS.attachmentBytes) {
      return { error: 'Selected files exceed the 25 MB limit.' };
    }
    return {
      attachments: [{
        partIndex: 0,
        fileName: safeFileName(file.name, safeFileName(draft.binaryFileRef, 'file')),
        contentType: safeFileMime(file.type),
        size: file.size,
        dataBase64: await fileToBase64(file),
      }],
    };
  }
  const active = enabledMultipartParts(draft);
  let totalBytes = 0;
  const chosen: Array<{ partIndex: number; part: DraftMultipartPart; file: File }> = [];
  for (let i = 0; i < active.length; i++) {
    const part = active[i]!;
    if (part.kind !== 'file') continue;
    if (!part.file) {
      const label = part.key.trim() || `Part ${i + 1}`;
      return { error: `Choose a file for the "${label}" part before sending.` };
    }
    totalBytes += part.file.size;
    chosen.push({ partIndex: i, part, file: part.file });
  }
  if (totalBytes > BRIDGE_LIMITS.attachmentBytes) {
    return { error: 'Selected files exceed the 25 MB limit.' };
  }
  const attachments: WorkbenchAttachment[] = [];
  for (const { partIndex, part, file } of chosen) {
    attachments.push({
      partIndex,
      fileName: safeFileName(file.name, safeFileName(part.fileRef, 'file')),
      contentType: safeFileMime(file.type),
      size: file.size,
      dataBase64: await fileToBase64(file),
    });
  }
  return { attachments };
}

/** Metadata-only summary of a multipart or binary body for the "Request" view; never includes file bytes. */
export function buildSentBodySummary(draft: Draft, extraVars: Record<string, string> = {}): SentBodySummary | null {
  const built = draftRequest(draft, extraVars);
  const compiled = !('error' in built)
    ? compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } })
    : null;
  if (draft.bodyKind === 'binary') {
    const body = compiled?.ok && compiled.request.body?.kind === 'binary' ? compiled.request.body : undefined;
    const fileName = safeFileName(draft.binaryFile?.name || draft.binaryFileRef, 'file');
    return {
      kind: 'binary',
      fileName,
      contentType: body?.contentType || draft.binaryFile?.type || 'application/octet-stream',
      size: draft.binaryFile?.size ?? null,
    };
  }
  if (draft.bodyKind === 'multipart') {
    const encoder = new TextEncoder();
    const compiledParts = compiled?.ok && compiled.request.body?.kind === 'multipart' ? compiled.request.body.parts : null;
    const active = enabledMultipartParts(draft);
    return {
      kind: 'multipart',
      parts: active.map((part, idx) => {
        const compiledPart = compiledParts?.[idx];
        const key = compiledPart?.key ?? part.key;
        const size = part.kind === 'file'
          ? (part.file?.size ?? null)
          : encoder.encode(compiledPart?.kind === 'text' ? compiledPart.value : part.value).byteLength;
        return {
          key,
          partKind: part.kind,
          ...(part.kind === 'file' ? { fileName: safeFileName(part.file?.name || part.fileRef, 'file') } : {}),
          contentType: part.kind === 'file'
            ? (compiledPart?.contentType || part.file?.type || 'application/octet-stream')
            : (compiledPart?.contentType || 'text/plain'),
          size,
        };
      }),
    };
  }
  return null;
}

const DEFAULT_TIMEOUTS = { connectMs: 5_000, headersMs: 15_000, totalMs: 30_000 };

/** Normalizes redirect settings for validation, send, and save. */
export function buildRedirectSettings(draft: Pick<Draft, 'followRedirects' | 'maxRedirects' | 'allowDowngrade'>): BridgeDefinition['settings'] {
  return {
    followRedirects: draft.followRedirects,
    maxRedirects: draft.followRedirects && Number.isFinite(draft.maxRedirects)
      ? Math.min(Math.max(Math.trunc(draft.maxRedirects), 0), 20)
      : 0,
    ...(draft.followRedirects && draft.allowDowngrade ? { allowDowngrade: true } : {}),
    timeouts: DEFAULT_TIMEOUTS,
  };
}

/** The definition and variables for a draft, or what is wrong with it. Shared by Validate and Send. */
export function draftRequest(
  draft: Draft,
  extraVars: Record<string, string> = {},
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): { error: string } | { definition: BridgeDefinition; variables: Record<string, string> } {
  const variables = draft.variables.map(({ key, value }) => [key.trim(), value] as const);
  const names = variables.map(([key]) => key);
  if (names.some((key) => !key || key.startsWith('$')) || new Set(names).size !== names.length) {
    return { error: 'Use a unique name for each variable. Variable names cannot start with $.' };
  }
  const builtBody = buildBody(draft);
  if ('error' in builtBody) return builtBody;
  const auth = authToDefinition(draft.auth, authProfiles);
  if ('error' in auth) return auth;
  const effectiveAuth = resolveDraftAuth(draft.auth, authProfiles) ?? draft.auth;
  const conflict = authConflict(effectiveAuth, draft);
  if (conflict) return { error: conflict };
  const definition: BridgeDefinition = {
    id: 'local-draft', revision: 1, source: { kind: 'manual' },
    method: draft.method, url: draft.url,
    query: enabledPairs(draft.query), headers: enabledPairs(draft.headers),
    auth: auth.auth,
    body: builtBody.body,
    settings: buildRedirectSettings(draft),
  };
  // Request-level draft variables take precedence over active Profile variables; only referenced ones are sent.
  const merged = { ...extraVars, ...draftOverrides(variables, extraVars) };
  return {
    definition,
    variables: pickUsedVariables(merged, definition),
  };
}

export function previewDraft(
  draft: Draft,
  extraVars: Record<string, string> = {},
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): Preview {
  const built = draftRequest(draft, extraVars, authProfiles);
  if ('error' in built) return built;
  const result = compileRequest(built.definition, { profile: 'native', scopes: { local: built.variables } });
  if (!result.ok) return { error: DIAGNOSTICS[result.error.code] };

  const target = new URL(result.request.url);
  const body = result.request.body;
  const bodySummary = body?.kind === 'multipart'
    ? `Multipart (${body.parts.length} ${body.parts.length === 1 ? 'part' : 'parts'})`
    : body?.kind === 'binary'
      ? `Binary (${body.fileRef})`
      : undefined;
  return {
    method: result.request.method,
    origin: target.origin,
    queryCount: target.searchParams.size,
    headerCount: result.request.headers.length,
    bodyBytes: body?.kind === 'raw' ? new TextEncoder().encode(body.text).byteLength : null,
    ...(bodySummary ? { bodySummary } : {}),
    auth: describeAuth(draft.auth, authProfiles),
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
      settings: buildRedirectSettings(draft),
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
export function resolveOAuth(
  draft: Draft,
  extraVars: Record<string, string> = {},
  authProfiles?: Readonly<Record<string, AuthProfile>>,
): ResolvedOAuth | null {
  const effectiveAuth = resolveDraftAuth(draft.auth, authProfiles);
  if (!effectiveAuth || effectiveAuth.type !== 'oauth2') return null;
  const built = draftRequest(draft, extraVars, authProfiles);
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
