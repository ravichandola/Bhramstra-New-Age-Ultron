/**
 * SEC-11: Single-use paired runner tickets and disabled-script classification.
 * Tickets are short-lived and bound to actor, workspace, approved revision, environment, and runner.
 * No silent fallback to cloud execution is permitted.
 */
export interface AgentTicket {
  id: string;
  actorId: string;
  workspaceId: string;
  approvalId: string;
  requestRevision: number;
  environmentId: string;
  runnerId: string;
  /** ISO-8601 UTC expiry timestamp. */
  expiresAt: string;
}

export interface AgentTicketContext {
  actorId: string;
  workspaceId: string;
  approvalId: string;
  requestRevision: number;
  environmentId: string;
  runnerId: string;
}

export type TicketVerificationResult =
  | { valid: true; ticketId: string }
  | {
      valid: false;
      reasonCode: 'ticket_missing' | 'ticket_expired' | 'ticket_replayed' | 'ticket_mismatch' | 'cloud_fallback_forbidden';
    };

/** Single-use in-memory verifier contract (backed by durable storage in production). */
export function createAgentTicketVerifier(options: { now?: () => number } = {}) {
  const now = options.now ?? Date.now;
  const issued = new Map<string, AgentTicket>();
  const consumed = new Set<string>();

  return {
    issue(ticket: AgentTicket): void {
      if (!ticket.id || !ticket.actorId || !ticket.workspaceId || !ticket.runnerId) {
        throw new Error('ticket_invalid');
      }
      if (issued.has(ticket.id) || consumed.has(ticket.id)) {
        throw new Error('ticket_duplicate');
      }
      issued.set(ticket.id, { ...ticket });
    },
    redeem(ticketId: string, context: AgentTicketContext, route: 'local' | 'cloud' = 'local'): TicketVerificationResult {
      if (route !== 'local') {
        return { valid: false, reasonCode: 'cloud_fallback_forbidden' };
      }
      if (consumed.has(ticketId)) {
        return { valid: false, reasonCode: 'ticket_replayed' };
      }
      const ticket = issued.get(ticketId);
      if (!ticket) {
        return { valid: false, reasonCode: 'ticket_missing' };
      }
      const expiryMs = Date.parse(ticket.expiresAt);
      if (!Number.isFinite(expiryMs) || expiryMs <= now()) {
        issued.delete(ticketId);
        return { valid: false, reasonCode: 'ticket_expired' };
      }
      if (
        ticket.actorId !== context.actorId ||
        ticket.workspaceId !== context.workspaceId ||
        ticket.approvalId !== context.approvalId ||
        ticket.requestRevision !== context.requestRevision ||
        ticket.environmentId !== context.environmentId ||
        ticket.runnerId !== context.runnerId
      ) {
        return { valid: false, reasonCode: 'ticket_mismatch' };
      }
      // Consume atomically before returning success so replays always fail.
      issued.delete(ticketId);
      consumed.add(ticketId);
      return { valid: true, ticketId: ticket.id };
    },
  };
}

export interface ImportedScriptAssessment {
  name: string;
  executable: false;
  verdict: 'blocked';
  reasonCode: 'untrusted_scripts_disabled';
  preservedDisabledContent: string;
}

/**
 * Untrusted imported scripts (pre-request/test JS) are preserved as disabled text only.
 * They never execute and never yield a passing verdict.
 */
export function classifyImportedScripts(
  scripts: readonly { name: string; content: string }[],
  sanitize: (raw: string) => string = (raw) => raw,
): ImportedScriptAssessment[] {
  return scripts.map((script) => ({
    name: script.name,
    executable: false,
    verdict: 'blocked',
    reasonCode: 'untrusted_scripts_disabled',
    preservedDisabledContent: sanitize(script.content),
  }));
}
