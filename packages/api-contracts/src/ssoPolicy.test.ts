import { describe, expect, it } from 'vitest';
import {
  canEnforceSsoOnly,
  evaluateSsoAccess,
  validateSsoCallbackUrl,
  type SsoBinding,
  type SsoConfiguration,
} from './ssoPolicy.ts';

const baseConfig: SsoConfiguration = {
  workspaceId: 'ws-alpha',
  providerId: 'saml-alpha-idp',
  allowedCallbackOrigins: ['https://app.alpha.example'],
  state: 'tested',
  ssoOnly: true,
  recoveryVerified: true,
};

const activeBinding: SsoBinding = {
  workspaceId: 'ws-alpha',
  providerId: 'saml-alpha-idp',
  subject: 'idp-subject-asha-01',
  userId: 'user-asha',
  active: true,
};

describe('enterprise SSO policy contract (SEC-02)', () => {
  it('T03 allows bound active identity and denies unrelated provider or unbound matching email domain', () => {
    expect(
      evaluateSsoAccess(
        baseConfig,
        { providerId: 'saml-alpha-idp', subject: 'idp-subject-asha-01', authMethod: 'saml', email: 'asha@alpha.example' },
        [activeBinding],
      ),
    ).toEqual({ allowed: true, reasonCode: 'allowed', userId: 'user-asha' });

    expect(
      evaluateSsoAccess(
        baseConfig,
        { providerId: 'saml-other-idp', subject: 'idp-subject-asha-01', authMethod: 'saml', email: 'asha@alpha.example' },
        [activeBinding],
      ),
    ).toEqual({ allowed: false, reasonCode: 'provider_mismatch' });

    // Matching email domain with no explicit binding grants zero access.
    expect(
      evaluateSsoAccess(
        baseConfig,
        { providerId: 'saml-alpha-idp', subject: 'idp-subject-new-user', authMethod: 'saml', email: 'new@alpha.example' },
        [activeBinding],
      ),
    ).toEqual({ allowed: false, reasonCode: 'binding_missing' });
  });

  it('T04 blocks password sessions under SSO-only policy and blocks deprovisioned bindings', () => {
    expect(
      evaluateSsoAccess(
        baseConfig,
        { providerId: 'password', subject: 'idp-subject-asha-01', authMethod: 'password', email: 'asha@alpha.example' },
        [activeBinding],
      ),
    ).toEqual({ allowed: false, reasonCode: 'sso_required' });

    expect(
      evaluateSsoAccess(
        baseConfig,
        { providerId: 'saml-alpha-idp', subject: 'idp-subject-asha-01', authMethod: 'saml', email: 'asha@alpha.example' },
        [{ ...activeBinding, active: false }],
      ),
    ).toEqual({ allowed: false, reasonCode: 'binding_inactive' });
  });

  it('restricts callbacks to exact HTTPS allowlist and requires verified recovery before enforcement', () => {
    expect(validateSsoCallbackUrl('https://app.alpha.example/auth/callback', baseConfig.allowedCallbackOrigins)).toBe(true);
    expect(validateSsoCallbackUrl('http://app.alpha.example/auth/callback', baseConfig.allowedCallbackOrigins)).toBe(false);
    expect(validateSsoCallbackUrl('https://evil.example/auth/callback', baseConfig.allowedCallbackOrigins)).toBe(false);
    expect(validateSsoCallbackUrl('https://u:p@app.alpha.example/auth/callback', baseConfig.allowedCallbackOrigins)).toBe(false);

    expect(canEnforceSsoOnly({ state: 'configured', recoveryVerified: true, allowedCallbackOrigins: ['https://app.alpha.example'] })).toBe(false);
    expect(canEnforceSsoOnly({ state: 'tested', recoveryVerified: false, allowedCallbackOrigins: ['https://app.alpha.example'] })).toBe(false);
    expect(canEnforceSsoOnly({ state: 'tested', recoveryVerified: true, allowedCallbackOrigins: ['https://app.alpha.example'] })).toBe(true);
  });
});
