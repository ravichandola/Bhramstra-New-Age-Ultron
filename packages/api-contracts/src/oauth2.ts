import { z } from 'zod';

/** RFC 6749 §3.3: scope tokens are printable ASCII without space, double quote or backslash, separated by one space. */
const SCOPE_TOKEN = '[\\x21\\x23-\\x5B\\x5D-\\x7E]+';
const SCOPES = new RegExp(`^(?:${SCOPE_TOKEN}(?: ${SCOPE_TOKEN})*)?$`);

export const OAUTH_LIMITS = { urlChars: 2048, clientIdChars: 256, scopeChars: 1024, audienceChars: 256 } as const;

export const oauthGrantSchema = z.enum(['client_credentials', 'authorization_code', 'password']);
export const oauthClientAuthSchema = z.enum(['basic', 'body']);

/**
 * The saved settings of an OAuth 2.0 request. Nothing here is secret: the client secret is a reference to a secret the
 * extension holds, and tokens are never part of a request. The user name and password of the password grant are not
 * here either: they are typed once in an extension window and never saved. The URLs, client id, scopes and audience may use `{{var}}`.
 */
export function oauth2ValuesSchema(slot: z.ZodType<{ secret: string }>) {
  return z.strictObject({
    grant: oauthGrantSchema,
    tokenUrl: z.string().trim().min(1).max(OAUTH_LIMITS.urlChars),
    /** Empty for client credentials and password. */
    authUrl: z.string().trim().max(OAUTH_LIMITS.urlChars),
    clientId: z.string().trim().min(1).max(OAUTH_LIMITS.clientIdChars),
    /** Null is a public client (authorization code with PKCE or password, and no client secret). */
    clientSecret: slot.nullable(),
    /** Space separated; empty asks for the provider's default scopes. */
    scopes: z.string().max(OAUTH_LIMITS.scopeChars).regex(SCOPES),
    /** Empty means the parameter is not sent. */
    audience: z.string().trim().max(OAUTH_LIMITS.audienceChars),
    clientAuth: oauthClientAuthSchema,
  }).superRefine((values, ctx) => {
    if (values.grant === 'authorization_code' && values.authUrl === '') {
      ctx.addIssue({ code: 'custom', path: ['authUrl'], message: 'Authorization code needs an authorization URL.' });
    }
    if (values.grant === 'client_credentials' && values.clientSecret === null) {
      ctx.addIssue({ code: 'custom', path: ['clientSecret'], message: 'Client credentials needs a client secret name.' });
    }
  });
}

export type OAuthGrant = z.infer<typeof oauthGrantSchema>;
export type OAuthClientAuth = z.infer<typeof oauthClientAuthSchema>;
