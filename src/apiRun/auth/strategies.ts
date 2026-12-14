import { fieldAt, parseJson } from '../checks';
import type { HttpRequest } from '../http';
import { AuthError, type AuthContext, type AuthField, type AuthRegistry, type Signer } from './types';

const header = (name: string, value: string): Signer => (request) => ({ ...request, headers: { ...request.headers, [name]: value } });
const bearer = (token: string): Signer => header('Authorization', `Bearer ${token}`);
const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
const absolute = (address: string, baseUrl: string) => new URL(address, `${baseUrl.replace(/\/$/, '')}/`).toString();

/** Where APIs usually put the token they hand out. */
const TOKEN_PATHS = ['access_token', 'token', 'accessToken', 'data.access_token', 'data.token', 'data.accessToken', 'jwt', 'id_token'];

async function tokenFrom(context: AuthContext, request: HttpRequest, path?: string): Promise<Signer> {
  let response;
  try {
    response = await context.http.send(request);
  } catch {
    throw new AuthError(`Could not reach the sign-in address ${new URL(request.url).origin}.`);
  }
  if (response.status >= 300) throw new AuthError(`Sign-in was refused with status ${response.status}. Check the credentials.`);
  const json = parseJson(response.body);
  for (const candidate of path ? [path] : TOKEN_PATHS) {
    const found = fieldAt(json, candidate).value;
    if (typeof found === 'string' && found) return bearer(found);
  }
  throw new AuthError(path ? `The sign-in answer has no "${path}" field.` : 'The sign-in answer has no token. Fill in "Token field".');
}

/** An OAuth 2.0 token request (RFC 6749). */
function oauthToken(context: AuthContext, form: Record<string, string>): Promise<Signer> {
  const { values } = context;
  const body = new URLSearchParams(form);
  body.set('client_id', values.clientId ?? '');
  if (values.clientSecret) body.set('client_secret', values.clientSecret);
  if (values.scope && form.grant_type !== 'authorization_code') body.set('scope', values.scope);
  return tokenFrom(context, {
    method: 'POST',
    url: absolute(values.tokenUrl ?? '', context.baseUrl),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
}

const base64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = () => base64Url(crypto.getRandomValues(new Uint8Array(32)));

/** Authorization code with PKCE: the tester signs in on the provider's own page. */
async function codeFlow(context: AuthContext): Promise<Signer> {
  const { values, redirectUrl } = context;
  const verifier = random();
  const state = random();
  const url = new URL(values.authorizationUrl ?? '');
  url.search = new URLSearchParams({
    ...Object.fromEntries(url.searchParams),
    response_type: 'code',
    client_id: values.clientId ?? '',
    redirect_uri: redirectUrl,
    state,
    code_challenge: base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))),
    code_challenge_method: 'S256',
    ...(values.scope ? { scope: values.scope } : {}),
  }).toString();
  let landed: URL;
  try {
    landed = new URL(await context.openSignIn(url.toString()));
  } catch {
    throw new AuthError('The sign-in window was closed or did not return.');
  }
  const code = landed.searchParams.get('code');
  if (landed.searchParams.get('state') !== state || !code) throw new AuthError('The provider did not return a sign-in code.');
  return oauthToken(context, { grant_type: 'authorization_code', code, redirect_uri: redirectUrl, code_verifier: verifier });
}

const username: AuthField = { key: 'username', label: 'Username' };
const password: AuthField = { key: 'password', label: 'Password', secret: true };
const tokenUrl: AuthField = { key: 'tokenUrl', label: 'Token URL' };
const clientId: AuthField = { key: 'clientId', label: 'Client ID' };
const clientSecret: AuthField = { key: 'clientSecret', label: 'Client secret', secret: true };
const scope: AuthField = { key: 'scope', label: 'Scopes (space separated)', optional: true };

export const AUTH_STRATEGIES: AuthRegistry = {
  none: { label: 'No sign-in', fields: [], signIn: async () => (request) => request },
  apiKey: {
    label: 'API key',
    fields: [{ key: 'name', label: 'Header or query name' }, { key: 'in', label: 'Send in ("header" or "query")' }, { key: 'key', label: 'API key', secret: true }],
    signIn: async ({ values }) => {
      if (values.in !== 'query') return header(values.name ?? 'x-api-key', values.key ?? '');
      return (request) => {
        const url = new URL(request.url);
        url.searchParams.set(values.name ?? 'api_key', values.key ?? '');
        return { ...request, url: url.toString() };
      };
    },
  },
  bearer: { label: 'Bearer token', fields: [{ key: 'token', label: 'Token', secret: true }], signIn: async ({ values }) => bearer(values.token ?? '') },
  basic: {
    label: 'Username and password (Basic)',
    fields: [username, password],
    signIn: async ({ values }) => header('Authorization', `Basic ${base64(`${values.username}:${values.password}`)}`),
  },
  login: {
    label: 'Login request, then token',
    fields: [
      { key: 'loginPath', label: 'Login path' },
      { key: 'usernameField', label: 'Username field name' },
      { key: 'passwordField', label: 'Password field name' },
      username,
      password,
      { key: 'tokenPath', label: 'Token field (blank: find it)', optional: true },
    ],
    signIn: (context) => {
      const { values, baseUrl } = context;
      return tokenFrom(
        context,
        {
          method: 'POST',
          url: `${baseUrl.replace(/\/$/, '')}/${(values.loginPath ?? '').replace(/^\//, '')}`,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ [values.usernameField || 'username']: values.username, [values.passwordField || 'password']: values.password }),
        },
        values.tokenPath || undefined,
      );
    },
  },
  oauthClient: {
    label: 'OAuth 2.0: client credentials',
    fields: [tokenUrl, clientId, clientSecret, scope],
    signIn: (context) => oauthToken(context, { grant_type: 'client_credentials' }),
  },
  oauthPassword: {
    label: 'OAuth 2.0: password',
    fields: [tokenUrl, clientId, { ...clientSecret, optional: true }, username, password, scope],
    signIn: (context) => oauthToken(context, { grant_type: 'password', username: context.values.username ?? '', password: context.values.password ?? '' }),
  },
  oauthCode: {
    label: 'OAuth 2.0: sign in in a window',
    fields: [{ key: 'authorizationUrl', label: 'Authorization URL' }, tokenUrl, clientId, { ...clientSecret, optional: true }, scope],
    signIn: codeFlow,
  },
};
