import type { AccountSecurity, WorkspaceSecurity } from '../../application/security';
import type { ClientProvider } from './client';

const unavailable = () => new Error('Account security is unavailable. Try again or contact your administrator.');

/** Uses the existing Auth session and the supported Supabase MFA APIs. No tokens or enrollment data are logged. */
export function supabaseAccountSecurity(db: ClientProvider): AccountSecurity {
  return {
    async status() {
      const mfa = db().auth.mfa;
      const [levels, factors] = await Promise.all([mfa.getAuthenticatorAssuranceLevel(), mfa.listFactors()]);
      if (levels.error || factors.error) throw unavailable();
      return {
        assurance: levels.data.currentLevel === 'aal1' ? 'aal1' : levels.data.currentLevel === 'aal2' ? 'aal2' : 'unknown',
        factors: factors.data.totp.filter((f) => f.status === 'verified').map((f) => ({ id: f.id, name: f.friendly_name || 'Authenticator' })),
      };
    },
    async enroll() {
      const { data, error } = await db().auth.mfa.enroll({ factorType: 'totp', friendlyName: `Bhramastra ${new Date().toISOString()}` });
      if (error) throw unavailable();
      return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
    },
    async verify(factorId, code) {
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the six-digit authenticator code.');
      const { error } = await db().auth.mfa.challengeAndVerify({ factorId, code });
      if (error) throw new Error('The code could not be verified. Wait for a new code and try again.');
    },
  };
}

/** Only a scoped server response may describe enforced release gates. No local configuration is treated as proof. */
export function supabaseWorkspaceSecurity(db: ClientProvider): WorkspaceSecurity {
  return {
    async status(workspaceId) {
      const { data, error } = await db().rpc('api_security_status', { p_workspace: workspaceId });
      if (error || !data || typeof data !== 'object') throw unavailable();
      const fields = ['shared_execution_enabled', 'production_execution_enabled', 'sso_enabled', 'untrusted_scripts_enabled'];
      if (fields.some((field) => typeof data[field] !== 'boolean') || !Number.isSafeInteger(data.policy_version)) throw unavailable();
      return {
        sharedExecution: data.shared_execution_enabled,
        productionExecution: data.production_execution_enabled,
        sso: data.sso_enabled,
        untrustedScripts: data.untrusted_scripts_enabled,
        policyVersion: data.policy_version,
      };
    },
  };
}
