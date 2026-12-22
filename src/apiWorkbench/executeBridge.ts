import {
  COMPANION_API_PROTOCOL,
  WORKBENCH_BRIDGE_VERSION,
  isUrlAllowedByHosts,
  parseHttpUrl,
  workbenchPortRequestSchema,
  type ExecutionEvent,
  type WorkbenchAttachment,
  type WorkbenchExecute,
  type WorkbenchPortReply,
} from '@bhramastra/api-contracts';
import { compileRequest, type EventSink, type TokenResult, type TransportAttachment } from '@bhramastra/api-core';
import type { ApprovalOutcome, ApprovalRequest } from './approvalPrompt';
import type { CompanionClient } from './companionClient';
import type { ApprovalStore } from './destinationApprovals';
import { isApproved } from './destinationApprovals';
import { createBrowserWorkbenchRunner } from './browserRunner';
import { createOAuthClient } from './oauthProvider';
import type { TokenStorage } from './oauthTokens';
import { createSecretResolver, type SecretScope, type SecretStorage } from './secretStore';
import { isConsoleSender, verifyWorkbenchAccess, type WorkbenchAccess } from './workbenchAccess';

export const FIRST_MESSAGE_TIMEOUT_MS = 5_000;
export const MAX_EXECUTIONS = 4;
export const PORT_NAME = 'bhramastra-workbench-execute';

type PortLike = Pick<chrome.runtime.Port, 'name' | 'sender' | 'postMessage' | 'disconnect' | 'onMessage' | 'onDisconnect'>;
type Runner = ReturnType<typeof createBrowserWorkbenchRunner>;
type Refusal = Extract<WorkbenchPortReply, { type: 'BHRAMASTRA_WORKBENCH_REFUSED' }>['reason'];

export interface ExecuteBridgeDeps {
  /** The one Console origin this build serves. */
  origin: string;
  access: WorkbenchAccess;
  approvals: { read(): Promise<ApprovalStore>; approve(userId: string, origin: string): Promise<unknown> };
  prompt: { request(info: ApprovalRequest): Promise<ApprovalOutcome>; cancel(): void };
  /**
   * Builds a runner that may reach exactly these origins. Secret values never cross this bridge: the runner is given a
   * resolver for `scope` only (this account, this workspace, the destination). No scope means no secrets at all.
   */
  createRunner(approvedOrigins: string[], scope?: SecretScope, allowedHosts?: readonly string[]): Pick<Runner, 'execute'>;
  /** Sends from the person's computer through the companion. Without it, a request for that runner is refused. */
  companion?: Pick<CompanionClient, 'execute'>;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
}

const APPROVAL_REFUSAL: Record<Exclude<ApprovalOutcome, 'approved'>, Refusal> = {
  denied: 'approval_denied', timeout: 'approval_timeout', busy: 'approval_busy',
};

const BASE64_CHUNK = 64 * 1024;

function decodeBase64(dataBase64: string, size: number): Uint8Array {
  const out = new Uint8Array(size);
  let offset = 0;
  for (let i = 0; i < dataBase64.length; i += BASE64_CHUNK) {
    const bin = atob(dataBase64.slice(i, i + BASE64_CHUNK));
    for (let j = 0; j < bin.length; j++) out[offset++] = bin.charCodeAt(j);
  }
  return out;
}

function allowsBody(definition: WorkbenchExecute['definition']): boolean {
  const method = definition.method.toUpperCase();
  return definition.body.kind === 'none' || (method !== 'GET' && method !== 'HEAD');
}

function hasRequiredAttachments(definition: WorkbenchExecute['definition'], attachments: readonly WorkbenchAttachment[] = []): boolean {
  const present = new Set(attachments.map((att) => att.partIndex));
  if (definition.body.kind === 'binary') return present.has(0);
  if (definition.body.kind === 'multipart') {
    return definition.body.parts.every((part, idx) => !part.enabled || part.kind !== 'file' || present.has(idx));
  }
  return true;
}

/** Handles one execution port at a time: check the sender and the person, ask for approval, run, stream events. */
export function createExecuteBridge(deps: ExecuteBridgeDeps) {
  const { origin: consoleOrigin, access, approvals, prompt } = deps;
  const setTimer = deps.setTimeout ?? setTimeout;
  const clearTimer = deps.clearTimeout ?? clearTimeout;
  let running = 0;

  return function onConnect(port: PortLike): void {
    if (port.name !== PORT_NAME || !isConsoleSender(consoleOrigin, port.sender)) {
      port.disconnect();
      return;
    }

    const controller = new AbortController();
    let started = false;
    let executionId: string | undefined;
    let waitingForApproval = false;
    /** True once the Console has been told how this execution ended (a refusal, or the runner's own last event). */
    let settled = false;

    function post(reply: WorkbenchPortReply) {
      try { port.postMessage(reply); } catch { /* the Console is gone */ }
    }
    const refuse = (id: string, reason: Refusal) => {
      settled = true;
      post({ type: 'BHRAMASTRA_WORKBENCH_REFUSED', version: WORKBENCH_BRIDGE_VERSION, executionId: id, reason });
      port.disconnect();
    };
    const sink: EventSink = {
      emit: (event: ExecutionEvent) => post({ type: 'BHRAMASTRA_WORKBENCH_EVENT', version: WORKBENCH_BRIDGE_VERSION, event }),
    };

    const firstTimer = setTimer(() => { if (!started) port.disconnect(); }, FIRST_MESSAGE_TIMEOUT_MS);

    port.onDisconnect.addListener(() => {
      clearTimer(firstTimer);
      controller.abort();
      if (waitingForApproval) prompt.cancel();
    });

    port.onMessage.addListener((message: unknown) => {
      const parsed = workbenchPortRequestSchema.safeParse(message);
      if (!parsed.success) {
        if (!started) port.disconnect();
        return;
      }
      const request = parsed.data;
      if (request.type === 'BHRAMASTRA_WORKBENCH_EXECUTE') {
        if (started) return;
        started = true;
        clearTimer(firstTimer);
        executionId = request.executionId;
        void execute(request);
        return;
      }
      if (request.executionId !== executionId) return;
      if (request.type === 'BHRAMASTRA_WORKBENCH_CANCEL') {
        controller.abort();
        if (waitingForApproval) prompt.cancel();
      }
    });

    async function execute(request: WorkbenchExecute) {
      const id = request.executionId;
      if (request.version !== WORKBENCH_BRIDGE_VERSION) return refuse(id, 'incompatible');
      if (running >= MAX_EXECUTIONS) return refuse(id, 'busy');
      running++;

      try {
        const status = await verifyWorkbenchAccess(access, request.userId, request.workspaceId);
        if (controller.signal.aborted) return;
        if (status !== 'ready') return refuse(id, status);

        // The extension builds the compile options. The Console cannot choose a variable profile.
        const compileOptions = { profile: 'native', scopes: { local: request.variables } } as const;
        const compiled = compileRequest(request.definition, compileOptions);
        let approvedOrigins: string[] = [];
        let scope: SecretScope | undefined;

        if (compiled.ok && allowsBody(request.definition) && hasRequiredAttachments(request.definition, request.attachments)) {
          const allowedHosts = request.allowedHosts ?? [];
          if (allowedHosts.length > 0 && !isUrlAllowedByHosts(compiled.request.url, allowedHosts)) {
            settled = true;
            sink.emit({ executionId: id, seq: 1, type: 'accepted', data: {} });
            sink.emit({ executionId: id, seq: 2, type: 'error', data: { outcome: 'config_error', code: 'host_not_allowed' } });
            return;
          }
          const destination = parseHttpUrl(compiled.request.url)?.origin;
          if (!destination) return refuse(id, 'invalid_request');
          if (!isApproved(await approvals.read(), request.userId, destination)) {
            const refusal = await askForApproval(request, destination);
            if (refusal && refusal !== 'aborted') return refuse(id, refusal);
          }
          if (controller.signal.aborted) return;
          approvedOrigins = [destination];
          scope = { userId: request.userId, workspaceId: request.workspaceId, origin: destination };
        }
        const attachments: TransportAttachment[] | undefined = approvedOrigins.length > 0 && request.attachments?.length
          ? request.attachments.map((att) => ({
            partIndex: att.partIndex,
            fileName: att.fileName,
            contentType: att.contentType,
            bytes: decodeBase64(att.dataBase64, att.size),
          }))
          : undefined;
        if (request.runner === 'companion' && !deps.companion) return refuse(id, 'incompatible');
        if (request.runner === 'companion' && deps.companion && approvedOrigins.length > 0) {
          // Approval happened above, in this extension. The companion enforces the same origins on every hop.
          settled = true;
          await deps.companion.execute({
            protocol: COMPANION_API_PROTOCOL, environmentId: request.environmentId ?? 'default', approvedOrigins, execute: request,
          }, sink, controller.signal);
          return;
        }
        // A request that does not compile or lacks a required file still goes through the runner, so its config_error looks like any other.
        settled = true;
        await (request.allowedHosts?.length
          ? deps.createRunner(approvedOrigins, scope, request.allowedHosts)
          : deps.createRunner(approvedOrigins, scope)
        ).execute(
          { executionId: id, definition: request.definition, compileOptions, ...(attachments ? { attachments } : {}) },
          sink,
          controller.signal,
        );
      } catch {
        // A storage or runner fault ends closed. If the runner had not started, tell the Console plainly.
        if (!settled) refuse(id, 'check_failed');
      } finally {
        running--;
        // Cancelled or disconnected before anything was sent: say so, instead of leaving the Console guessing.
        if (!settled) {
          post({
            type: 'BHRAMASTRA_WORKBENCH_EVENT', version: WORKBENCH_BRIDGE_VERSION,
            event: { executionId: id, seq: 1, type: 'error', data: { outcome: 'cancelled', sent: false } },
          });
        }
        port.disconnect();
      }
    }

    async function askForApproval(request: WorkbenchExecute, destination: string): Promise<Refusal | 'aborted' | undefined> {
      post({
        type: 'BHRAMASTRA_WORKBENCH_STATE', version: WORKBENCH_BRIDGE_VERSION,
        executionId: request.executionId, state: 'approval_required', origin: destination,
      });
      const workspaceName = (await access.workspaces().catch(() => [])).find((w) => w.id === request.workspaceId)?.name;
      if (controller.signal.aborted) return 'aborted';
      // request() claims the single prompt slot synchronously, so cancel() below can only end our own prompt.
      waitingForApproval = true;
      let outcome: ApprovalOutcome;
      try {
        outcome = await prompt.request({
          userId: request.userId,
          workspaceName: workspaceName ?? request.workspaceId,
          consoleOrigin,
          origin: destination,
          method: request.definition.method.toUpperCase(),
        });
      } finally {
        waitingForApproval = false;
      }
      if (controller.signal.aborted) return 'aborted';
      if (outcome !== 'approved') return APPROVAL_REFUSAL[outcome];
      // Time has passed: the account or the workspace switch may have changed while the window was open.
      // Only after this check is the approval stored, and only for the account the session still has.
      const status = await verifyWorkbenchAccess(access, request.userId, request.workspaceId);
      if (controller.signal.aborted) return 'aborted';
      if (status !== 'ready') return status;
      await approvals.approve(request.userId, destination);
      post({
        type: 'BHRAMASTRA_WORKBENCH_STATE', version: WORKBENCH_BRIDGE_VERSION,
        executionId: request.executionId, state: 'approved', origin: destination,
      });
      return undefined;
    }
  };
}

const NO_SECRETS = { resolve: async () => undefined };

/**
 * The bridge for a bridge build: Supabase access, stored approvals, the extension window and the browser runner.
 * With `tokens`, OAuth 2.0 requests get their token from the extension (the token call and the client secret never leave
 * it); without, they are refused.
 */
export function createBrowserExecuteDeps(
  base: Pick<ExecuteBridgeDeps, 'origin' | 'access' | 'approvals' | 'prompt' | 'companion'> & {
    secrets: Pick<SecretStorage, 'read'>;
    tokens?: Pick<TokenStorage, 'read' | 'save' | 'remove'>;
    /** Shared with the OAuth bridge, so Get token and Send for the same token make one token call. */
    inflight?: Map<string, Promise<TokenResult>>;
  },
): ExecuteBridgeDeps {
  const { secrets, tokens, inflight: shared, ...rest } = base;
  // Shared by every execution, so two Sends at once for the same token make one token call.
  const inflight = shared ?? new Map<string, Promise<TokenResult>>();
  return {
    ...rest,
    createRunner: (approvedOrigins, scope, allowedHosts) => createBrowserWorkbenchRunner({
      approvedOrigins,
      ...(allowedHosts?.length ? { allowedHosts } : {}),
      secrets: scope ? createSecretResolver(secrets, scope) : NO_SECRETS,
      ...(scope && tokens ? {
        tokens: createOAuthClient({
          tokens, secrets, inflight,
          isApproved: async (tokenOrigin) => isApproved(await base.approvals.read(), scope.userId, tokenOrigin),
          scope: { userId: scope.userId, workspaceId: scope.workspaceId, apiOrigin: scope.origin },
        }).provider,
      } : {}),
    }),
  };
}
