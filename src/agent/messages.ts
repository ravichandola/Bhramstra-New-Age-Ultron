import type { ActionResult, AgentAction, AgentSecrets, PageObservation } from './types';

export const AGENT_OBSERVE = 'AGENT_OBSERVE' as const;
export const AGENT_ACT = 'AGENT_ACT' as const;

export interface AgentObserveRequest {
  type: typeof AGENT_OBSERVE;
  secrets?: AgentSecrets;
}

export interface AgentActRequest {
  type: typeof AGENT_ACT;
  action: AgentAction;
  /** Origin the run started on. The page refuses to leave it. */
  scopeOrigin: string;
  /** Sign-in provider origins that count as in scope too (SSO). */
  extraOrigins?: string[];
  secrets?: AgentSecrets;
  /** Element ids the tester explicitly allowed even though they look risky. */
  approvedRiskyIds?: number[];
}

export type AgentRequest = AgentObserveRequest | AgentActRequest;

export type AgentResponse =
  | { ok: true; observation: PageObservation }
  | { ok: true; result: ActionResult }
  | { ok: false; error: string };
