import { describe, expect, it } from 'vitest';
import { classifyImportedScripts, createAgentTicketVerifier, type AgentTicket } from './agentTicket.ts';

const baseTicket: AgentTicket = {
  id: 'ticket-01',
  actorId: 'asha',
  workspaceId: 'ws-alpha',
  approvalId: 'approval-rev7',
  requestRevision: 7,
  environmentId: 'env-staging',
  runnerId: 'companion-device-1',
  expiresAt: '2026-12-22T12:05:00Z',
};

const baseCtx = {
  actorId: 'asha',
  workspaceId: 'ws-alpha',
  approvalId: 'approval-rev7',
  requestRevision: 7,
  environmentId: 'env-staging',
  runnerId: 'companion-device-1',
};

describe('paired runner tickets and script blocking (SEC-11)', () => {
  it('T22 accepts a matching ticket once, rejects replays, expiry, mismatch, and cloud fallback', () => {
    let clock = Date.parse('2026-12-22T12:00:00Z');
    const verifier = createAgentTicketVerifier({ now: () => clock });
    verifier.issue(baseTicket);

    expect(verifier.redeem('ticket-01', baseCtx, 'cloud')).toEqual({
      valid: false,
      reasonCode: 'cloud_fallback_forbidden',
    });
    expect(verifier.redeem('ticket-01', { ...baseCtx, runnerId: 'other-runner' }, 'local')).toEqual({
      valid: false,
      reasonCode: 'ticket_mismatch',
    });
    expect(verifier.redeem('ticket-01', { ...baseCtx, workspaceId: 'ws-beta' }, 'local')).toEqual({
      valid: false,
      reasonCode: 'ticket_mismatch',
    });
    expect(verifier.redeem('ticket-01', baseCtx, 'local')).toEqual({ valid: true, ticketId: 'ticket-01' });
    expect(verifier.redeem('ticket-01', baseCtx, 'local')).toEqual({ valid: false, reasonCode: 'ticket_replayed' });

    verifier.issue({ ...baseTicket, id: 'ticket-exp' });
    clock = Date.parse('2026-12-22T12:06:00Z');
    expect(verifier.redeem('ticket-exp', baseCtx, 'local')).toEqual({ valid: false, reasonCode: 'ticket_expired' });
  });

  it('T22 marks imported scripts disabled and blocked so they never produce a false pass', () => {
    const assessed = classifyImportedScripts(
      [{ name: 'test-script', content: 'pm.test("ok", () => pm.expect(1).to.eql(1));' }],
      (raw) => raw.replace(/secret/gi, '[redacted]'),
    );
    expect(assessed).toEqual([
      {
        name: 'test-script',
        executable: false,
        verdict: 'blocked',
        reasonCode: 'untrusted_scripts_disabled',
        preservedDisabledContent: 'pm.test("ok", () => pm.expect(1).to.eql(1));',
      },
    ]);
  });
});
