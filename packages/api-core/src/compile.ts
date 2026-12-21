import {
  authConfigSchema,
  compiledRequestSchema,
  httpHeaderNameSchema,
  httpHeaderValueSchema,
  oauth2ValuesSchema,
  parseHttpUrl,
  requestDefinitionSchema,
  secretRefSchema,
  type AuthConfig,
  type CompiledRequest,
  type RequestDefinition,
} from '@bhramastra/api-contracts';
import { oauthEndpointsOk } from './oauth.ts';
import { CompileFailure, createTemplateResolver, type CompileDiagnostic, type CompileOptions, type CompileWarning } from './variables.ts';

type Resolve = (text: string) => string;
type Pair = [string, string];

export type CompileResult =
  | { ok: true; request: CompiledRequest; warnings: CompileWarning[] }
  | { ok: false; error: CompileDiagnostic };

function enabledPairs(rows: RequestDefinition['query'], resolve: Resolve): Pair[] {
  return rows.filter((row) => row.enabled).map((row) => [resolve(row.key), resolve(row.value)]);
}

function compileUrl(definition: RequestDefinition, resolve: Resolve): string {
  const url = parseHttpUrl(resolve(definition.url));
  if (!url) throw new CompileFailure({ code: 'invalid_url' });

  const query = new URLSearchParams(enabledPairs(definition.query, resolve)).toString();
  if (query) url.search = url.search ? `${url.search}&${query}` : query;
  url.hash = '';
  return url.href;
}

const oauthValues = oauth2ValuesSchema(secretRefSchema);

/** Fills `{{var}}` in the OAuth fields, then checks the result the way a saved request is checked. */
function compileOAuth(auth: Extract<RequestDefinition['auth'], { type: 'oauth2' }>, resolve: Resolve): CompiledRequest['auth'] {
  const { values } = auth;
  // A value that changes on every send (`{{$guid}}`) would make a new token every time and crowd out the others.
  if ([values.tokenUrl, values.authUrl, values.clientId, values.scopes, values.audience].some((text) => /\{\{\s*\$/.test(text))) {
    throw new CompileFailure({ code: 'invalid_auth' });
  }
  const resolved = oauthValues.safeParse({
    ...values,
    tokenUrl: resolve(values.tokenUrl).trim(),
    authUrl: resolve(values.authUrl).trim(),
    clientId: resolve(values.clientId).trim(),
    scopes: resolve(values.scopes).split(/\s+/).filter(Boolean).join(' '),
    audience: resolve(values.audience).trim(),
  });
  if (!resolved.success || !oauthEndpointsOk(resolved.data).ok) throw new CompileFailure({ code: 'invalid_auth' });
  return { type: 'oauth2', values: resolved.data };
}

function resolveEffectiveAuth(definitionAuth: AuthConfig, options: CompileOptions): AuthConfig {
  let candidate: AuthConfig = definitionAuth;
  if (options.authOverride !== undefined) {
    const parsedOverride = authConfigSchema.safeParse(options.authOverride);
    if (!parsedOverride.success) throw new CompileFailure({ code: 'invalid_auth' });
    candidate = parsedOverride.data;
  }
  if (candidate.type !== 'profile') return candidate;

  const profileName = candidate.values.name;
  const profiles = options.authProfiles;
  if (!profiles || !Object.hasOwn(profiles, profileName)) {
    throw new CompileFailure({ code: 'auth_profile_not_found', name: profileName });
  }
  const parsedProfile = authConfigSchema.safeParse(profiles[profileName]);
  // Profiles cannot reference another profile (no cycles).
  if (!parsedProfile.success || parsedProfile.data.type === 'profile') {
    throw new CompileFailure({ code: 'invalid_auth' });
  }
  return parsedProfile.data;
}

function compileAuth(auth: RequestDefinition['auth'], resolve: Resolve): CompiledRequest['auth'] {
  if (auth.type === 'profile') throw new CompileFailure({ code: 'invalid_auth' });
  if (auth.type === 'basic') {
    return { type: 'basic', values: { ...auth.values, username: resolve(auth.values.username) } };
  }
  if (auth.type === 'oauth2') return compileOAuth(auth, resolve);
  if (auth.type !== 'api_key') return auth;

  const name = resolve(auth.values.name);
  if (!name.trim() || (auth.values.location === 'header' && !httpHeaderNameSchema.safeParse(name).success)) {
    throw new CompileFailure({ code: 'invalid_auth' });
  }
  return { type: 'api_key', values: { ...auth.values, name: name.trim() } };
}

function compileBody(body: RequestDefinition['body'], resolve: Resolve): CompiledRequest['body'] {
  switch (body.kind) {
    case 'none':
      return undefined;
    case 'raw': {
      const mime = resolve(body.mime);
      if (!mime.trim() || !httpHeaderValueSchema.safeParse(mime).success) throw new CompileFailure({ code: 'invalid_body' });
      return { kind: 'raw', mime: mime.trim(), text: resolve(body.text) };
    }
    case 'urlencoded':
      return { kind: 'urlencoded', text: new URLSearchParams(enabledPairs(body.fields, resolve)).toString() };
    case 'multipart':
      return {
        kind: 'multipart',
        parts: body.parts.filter((part) => part.enabled).map((part) => {
          const key = resolve(part.key);
          const rawType = part.contentType !== undefined ? resolve(part.contentType).trim() : undefined;
          if (rawType !== undefined && (!rawType || !httpHeaderValueSchema.safeParse(rawType).success)) {
            throw new CompileFailure({ code: 'invalid_body' });
          }
          if (part.kind === 'text') {
            return { kind: 'text', key, value: resolve(part.value), ...(rawType ? { contentType: rawType } : {}) };
          }
          if (!key) throw new CompileFailure({ code: 'invalid_body' });
          return { kind: 'file', key, fileRef: part.fileRef, ...(rawType ? { contentType: rawType } : {}) };
        }),
      };
    case 'binary': {
      const rawType = body.contentType !== undefined ? resolve(body.contentType).trim() : undefined;
      if (rawType !== undefined && (!rawType || !httpHeaderValueSchema.safeParse(rawType).success)) {
        throw new CompileFailure({ code: 'invalid_body' });
      }
      return { kind: 'binary', fileRef: body.fileRef, ...(rawType ? { contentType: rawType } : {}) };
    }
  }
}

/** Resolves a saved definition into an HTTP description for the runner. */
export function compileRequest(input: unknown, options: CompileOptions = {}): CompileResult {
  const parsed = requestDefinitionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: { code: 'invalid_definition' } };

  const definition = parsed.data;
  const { resolve, warnings } = createTemplateResolver(options);
  try {
    const url = compileUrl(definition, resolve);
    const headers = compiledRequestSchema.shape.headers.safeParse(enabledPairs(definition.headers, resolve));
    if (!headers.success) return { ok: false, error: { code: 'invalid_header' } };

    const auth = compileAuth(resolveEffectiveAuth(definition.auth, options), resolve);
    const body = compileBody(definition.body, resolve);
    return {
      ok: true,
      request: { method: definition.method, url, headers: headers.data, auth, body, settings: definition.settings },
      warnings: warnings(),
    };
  } catch (error) {
    if (error instanceof CompileFailure) return { ok: false, error: error.diagnostic };
    throw error;
  }
}
