import { describe, expect, it, vi } from 'vitest';
import type { ClientProvider } from './client';
import { supabaseAccountSecurity, supabaseWorkspaceSecurity } from './accountSecurity';

function setup() {
  const mfa = {
    getAuthenticatorAssuranceLevel: vi.fn(async () => ({ data: { currentLevel: 'aal1' }, error: null })),
    listFactors: vi.fn(async () => ({ data: { totp: [
      { id: 'verified-factor', friendly_name: 'App', status: 'verified' },
      { id: 'pending-factor', status: 'unverified' },
    ] }, error: null })),
    enroll: vi.fn(async () => ({ data: { id: 'new-factor', totp: { qr_code: '<svg/>', secret: 'test-only-setup-key' } }, error: null })),
    challengeAndVerify: vi.fn(async () => ({ data: {}, error: null })),
  };
  const db = (() => ({ auth: { mfa } })) as unknown as ClientProvider;
  return { mfa, service: supabaseAccountSecurity(db) };
}

describe('Supabase account security adapter', () => {
  it('loads scoped server gates and refuses incomplete policy responses', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: {
      shared_execution_enabled: false, production_execution_enabled: false, sso_enabled: false,
      untrusted_scripts_enabled: false, policy_version: 1,
    }, error: null }).mockResolvedValueOnce({ data: { policy_version: 1 }, error: null });
    const service = supabaseWorkspaceSecurity((() => ({ rpc })) as unknown as ClientProvider);
    expect(await service.status('alpha')).toEqual({ sharedExecution: false, productionExecution: false, sso: false, untrustedScripts: false, policyVersion: 1 });
    expect(rpc).toHaveBeenCalledWith('api_security_status', { p_workspace: 'alpha' });
    await expect(service.status('beta')).rejects.toThrow('Account security is unavailable.');
  });
  it('loads provider assurance and verified factors only', async () => {
    const { service } = setup();
    expect(await service.status()).toEqual({ assurance: 'aal1', factors: [{ id: 'verified-factor', name: 'App' }] });
  });

  it('returns ephemeral enrollment material and submits the exact factor code', async () => {
    const { mfa, service } = setup();
    expect(await service.enroll()).toEqual({ factorId: 'new-factor', qrCode: '<svg/>', secret: 'test-only-setup-key' });
    expect(mfa.enroll).toHaveBeenCalledWith(expect.objectContaining({ factorType: 'totp' }));
    await service.verify('new-factor', '123456');
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'new-factor', code: '123456' });
  });

  it('refuses malformed input without making a challenge', async () => {
    const { mfa, service } = setup();
    await expect(service.verify('new-factor', 'synthetic-marker')).rejects.toThrow('Enter the six-digit authenticator code.');
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
  });

  it('does not expose provider errors', async () => {
    const { mfa, service } = setup();
    mfa.challengeAndVerify.mockResolvedValueOnce({ data: {}, error: { message: 'synthetic-marker' } } as never);
    await expect(service.verify('new-factor', '123456')).rejects.toThrow('The code could not be verified. Wait for a new code and try again.');
    mfa.listFactors.mockResolvedValueOnce({ data: null, error: { message: 'synthetic-marker' } } as never);
    await expect(service.status()).rejects.toThrow('Account security is unavailable. Try again or contact your administrator.');
  });
});
