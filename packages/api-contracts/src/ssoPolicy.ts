/**
 * SEC-02: Enterprise SSO policy contracts and offline evaluation helpers.
 * Email domain matching NEVER grants membership or links accounts.
 */
export type SsoConfigState = 'unconfigured' | 'configured' | 'tested' | 'enforced';

export interface SsoConfiguration {
  workspaceId: string;
  providerId: string;
  /** Exact HTTPS callback origin allowlist. */
  allowedCallbackOrigins: readonly string[];
  state: SsoConfigState;
  ssoOnly: boolean;
  recoveryVerified: boolean;
}

export interface SsoIdentityClaim {
  providerId: string;
  subject: string;
  authMethod: 'saml' | 'oidc' | 'password';
  email: string;
}

export interface SsoBinding {
  workspaceId: string;
  providerId: string;
  subject: string;
  userId: string;
  active: boolean;
}

export type SsoDecision =
  | { allowed: true; reasonCode: 'allowed'; userId: string }
  | {
      allowed: false;
      reasonCode:
        | 'sso_unconfigured'
        | 'provider_mismatch'
        | 'binding_missing'
        | 'binding_inactive'
        | 'sso_required'
        | 'callback_rejected'
        | 'recovery_unverified';
    };

/** Validates that a SAML/OIDC callback URL matches an explicit HTTPS origin allowlist with no userinfo. */
export function validateSsoCallbackUrl(callbackUrl: string, allowedOrigins: readonly string[]): boolean {
  try {
    const parsed = new URL(callbackUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    return allowedOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}

/** Verifies SSO-only enforcement cannot be activated before a recovery route is tested. */
export function canEnforceSsoOnly(config: Pick<SsoConfiguration, 'state' | 'recoveryVerified' | 'allowedCallbackOrigins'>): boolean {
  return (
    (config.state === 'tested' || config.state === 'enforced') &&
    config.recoveryVerified &&
    config.allowedCallbackOrigins.length > 0 &&
    config.allowedCallbackOrigins.every((origin) => {
      try {
        const u = new URL(origin);
        return u.protocol === 'https:' && !u.username && !u.password && u.origin === origin;
      } catch {
        return false;
      }
    })
  );
}

/**
 * Evaluates workspace access strictly on verified `(providerId, subject)` binding and session method.
 * Never grants access based on matching email domain alone.
 */
export function evaluateSsoAccess(
  config: SsoConfiguration,
  claim: SsoIdentityClaim,
  bindings: readonly SsoBinding[],
): SsoDecision {
  if (config.ssoOnly && !config.recoveryVerified) {
    return { allowed: false, reasonCode: 'recovery_unverified' };
  }
  if (config.ssoOnly && claim.authMethod === 'password') {
    return { allowed: false, reasonCode: 'sso_required' };
  }
  if (config.state === 'unconfigured') {
    return { allowed: false, reasonCode: 'sso_unconfigured' };
  }
  if (claim.authMethod === 'password') {
    const match = bindings.find((b) => b.workspaceId === config.workspaceId && b.active && b.subject === claim.subject);
    if (!match) return { allowed: false, reasonCode: 'binding_missing' };
    return { allowed: true, reasonCode: 'allowed', userId: match.userId };
  }
  if (claim.providerId !== config.providerId) {
    return { allowed: false, reasonCode: 'provider_mismatch' };
  }
  const binding = bindings.find(
    (b) => b.workspaceId === config.workspaceId && b.providerId === claim.providerId && b.subject === claim.subject,
  );
  if (!binding) return { allowed: false, reasonCode: 'binding_missing' };
  if (!binding.active) return { allowed: false, reasonCode: 'binding_inactive' };
  return { allowed: true, reasonCode: 'allowed', userId: binding.userId };
}
