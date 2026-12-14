/** The best starting point for signing in, from what the file says. The tester can change all of it. */
import type { ApiInventory } from '../../apiImport/types';
import type { AuthConfig } from '../types';

const LOGIN_PATH = /\/(login|signin|sign-in|authenticate|auth\/token|token)\/?$/i;

function loginOperation(inventory: ApiInventory): AuthConfig | null {
  for (const op of inventory.operations) {
    if (op.method !== 'POST' || !LOGIN_PATH.test(op.path)) continue;
    const fields = Object.keys(op.body?.schema?.properties ?? (op.body?.example as Record<string, unknown> | undefined) ?? {});
    const passwordField = fields.find((f) => /passw|pwd/i.test(f));
    const usernameField = fields.find((f) => /user|email|login|phone/i.test(f) && f !== passwordField);
    if (passwordField && usernameField) return { type: 'login', values: { loginPath: op.path, usernameField, passwordField } };
  }
  return null;
}

export function detectAuth(inventory: ApiInventory): AuthConfig {
  const schemes = inventory.authSchemes;
  // Flows a machine can finish alone come first.
  const oauth = ['clientCredentials', 'password', 'authorizationCode'].flatMap((flow) => schemes.filter((s) => s.flow === flow))[0];
  const login = loginOperation(inventory);
  if (oauth) {
    const type = oauth.flow === 'password' ? 'oauthPassword' : oauth.flow === 'authorizationCode' ? 'oauthCode' : 'oauthClient';
    return { type, values: { tokenUrl: oauth.tokenUrl ?? '', authorizationUrl: oauth.authorizationUrl ?? '', scope: oauth.scopes?.join(' ') ?? '' } };
  }
  const bearer = schemes.find((s) => s.type === 'bearer');
  if (login && (bearer || !schemes.length)) return login;
  if (bearer) return { type: 'bearer', values: {} };
  if (schemes.some((s) => s.type === 'basic')) return { type: 'basic', values: {} };
  const key = schemes.find((s) => s.type === 'apiKey');
  if (key) return { type: 'apiKey', values: { name: key.name ?? '', in: key.in ?? 'header' } };
  // An OAuth flow that cannot be completed here: the tester pastes a token got elsewhere.
  if (schemes.some((s) => s.type === 'oauth2')) return { type: 'bearer', values: {} };
  return { type: 'none', values: {} };
}
