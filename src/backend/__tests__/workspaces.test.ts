import { describe, expect, it } from 'vitest';
import { friendlyRpcError } from '../workspaces';

describe('friendlyRpcError', () => {
  it('explains enforced security prerequisites without displaying internal codes', () => {
    expect(friendlyRpcError({ code: '42501', message: 'mfa_required' }).message).toMatch(/authenticator in Security Center/);
    for (const reason of ['fresh_challenge_unavailable', 'shared_execution_disabled', 'retention_cleanup_unavailable']) {
      const message = friendlyRpcError({ code: '42501', message: reason }).message;
      expect(message).toMatch(/unavailable/);
      expect(message).not.toContain(reason);
    }
  });
  it('passes on the messages the database writes for people', () => {
    expect(friendlyRpcError({ code: '42501', message: 'Only the owner can invite admins.' }).message).toBe('Only the owner can invite admins.');
  });

  it('passes on the message of a save that lost to someone else', () => {
    const message = 'This draft was updated by someone else. Reload before submitting.';
    expect(friendlyRpcError({ code: '40001', message }).message).toBe(message);
  });

  it('replaces network and server faults with a plain sentence', () => {
    expect(friendlyRpcError({ message: 'TypeError: Failed to fetch' }).message).toMatch(/Could not reach the server/);
    expect(friendlyRpcError({ code: 'PGRST202', message: 'Could not find the function public.my_workspaces' }).message).toMatch(/Run the latest migration/);
    expect(friendlyRpcError({ code: 'XX000', message: 'internal' }).message).toMatch(/Something went wrong/);
  });
});
