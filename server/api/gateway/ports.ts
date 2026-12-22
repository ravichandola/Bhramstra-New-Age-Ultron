import type { Capabilities } from '@bhramastra/api-contracts';
import type { GuardAllowed, GuardResult, TransportRequest } from '@bhramastra/api-core';
import type { Timeouts } from '@bhramastra/api-contracts';
import type { TransportResult } from '@bhramastra/api-core';

export type GatewayAuthorization =
  | { ok: true; userId: string; role: string }
  | { ok: false; reason: 'unauthenticated' | 'forbidden' | 'unavailable' };

/**
 * Decides whether a user's Supabase JWT may use the cloud runner in a workspace. The real adapter calls the
 * `api_gateway_authorize(workspace)` RPC with the caller's own JWT (a later PR, with its migration). The gateway never
 * trusts a token it has not passed here, and never logs it.
 */
export interface GatewayAuthorizer {
  authorize(token: string, workspaceId: string, signal: AbortSignal): Promise<GatewayAuthorization>;
}

export interface PinnedSendOptions {
  signal: AbortSignal;
  deadlines: Timeouts;
  onSent: () => void;
  /**
   * The destination the guard approved. The transport MUST connect to `destination.address` and no other, keep
   * `destination.hostname` for the Host header and TLS server name, and never resolve the name itself.
   */
  destination: GuardAllowed;
  /**
   * Call with every redirect Location before following it. Only a result with `ok: true` may be followed, and then
   * the transport connects to that result's `address`. A refusal ends the request as `config_error destination_guard`.
   */
  checkRedirect(location: string, hop: number): Promise<GuardResult>;
}

/**
 * The cloud runner's network port. The real implementation is the undici transport in `packages/api-node` (plan 08,
 * built in parallel) and is wired in a later pull request. Tests use a fake.
 */
export interface PinnedTransport {
  capabilities(): Capabilities;
  send(request: TransportRequest, options: PinnedSendOptions): Promise<TransportResult>;
}

export type GatewayLogEntry =
  | {
    event: 'execution'; executionId: string; workspaceId: string; host?: string; outcome: string; status?: number;
    bytes: number; durationMs: number; waitMs?: number;
  }
  | { event: 'guard_refused'; executionId: string; workspaceId: string; host?: string; reason: string }
  | { event: 'rate_limited'; executionId: string; workspaceId: string; host: string; scope: string }
  | { event: 'rejected'; status: number; code: string; executionId?: string; workspaceId?: string };

export interface GatewayLogger {
  log(entry: GatewayLogEntry): void;
}
