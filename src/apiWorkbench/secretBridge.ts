import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchSecretSetupRequestSchema,
  workbenchSecretStatusRequestSchema,
  SECRET_NAME_PATTERN,
  type WorkbenchSecretSetupResponse,
  type WorkbenchSecretStatusResponse,
} from '@bhramastra/api-contracts';
import type { ApprovalStore } from './destinationApprovals';
import type { SecretPrompt } from './secretPrompt';
import { MAX_SECRET_CHARS, setNames, type SecretScope, type SecretStorage } from './secretStore';
import { isConsoleSender, verifyWorkbenchAccess, type ConsoleSender, type WorkbenchAccess } from './workbenchAccess';

export const SECRET_SAVE_TYPE = 'BHRAMASTRA_WORKBENCH_SECRET_SAVE';
export const SECRET_REMOVE_TYPE = 'BHRAMASTRA_WORKBENCH_SECRET_REMOVE';

type Reply = WorkbenchSecretStatusResponse | WorkbenchSecretSetupResponse;

export interface SecretBridgeDeps {
  origin: string;
  access: WorkbenchAccess;
  secrets: Pick<SecretStorage, 'read' | 'save' | 'remove'>;
  approvals: { approve(userId: string, origin: string): Promise<unknown>; read(): Promise<ApprovalStore> };
  prompt: SecretPrompt;
}

/**
 * The two questions the Console may ask about secrets, from its one allowed origin: which are set, and "open the
 * window where I type one". The Console never sends or receives a value. Replies hold names and a status only.
 */
export function createSecretExternalListener(deps: SecretBridgeDeps) {
  const { origin: consoleOrigin, access, secrets, prompt } = deps;

  return (message: unknown, sender: ConsoleSender, respond: (response: Reply) => void): true | undefined => {
    if (!isConsoleSender(consoleOrigin, sender)) return;

    const status = workbenchSecretStatusRequestSchema.safeParse(message);
    if (status.success) {
      const { version, userId, workspaceId, origin, names } = status.data;
      const reply = (result: WorkbenchSecretStatusResponse['status'], set: string[] = []) => respond({
        type: 'BHRAMASTRA_WORKBENCH_SECRET_STATUS_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: result, set,
      });
      if (version !== WORKBENCH_BRIDGE_VERSION) {
        reply('incompatible');
        return;
      }
      void (async () => {
        const result = await verifyWorkbenchAccess(access, userId, workspaceId);
        if (result !== 'ready') return reply(result);
        reply('ready', setNames(await secrets.read(), { userId, workspaceId, origin }, names));
      })().catch(() => reply('check_failed'));
      return true;
    }

    const setup = workbenchSecretSetupRequestSchema.safeParse(message);
    if (setup.success) {
      const { version, userId, workspaceId, origin, name } = setup.data;
      const reply = (result: WorkbenchSecretSetupResponse['status']) => respond({
        type: 'BHRAMASTRA_WORKBENCH_SECRET_SETUP_RESULT', version: WORKBENCH_BRIDGE_VERSION, status: result,
      });
      if (version !== WORKBENCH_BRIDGE_VERSION) {
        reply('incompatible');
        return;
      }
      void (async () => {
        const result = await verifyWorkbenchAccess(access, userId, workspaceId);
        if (result !== 'ready') return reply(result);
        const workspaceName = (await access.workspaces().catch(() => [])).find((w) => w.id === workspaceId)?.name;
        reply(await prompt.open({ userId, workspaceId, workspaceName: workspaceName ?? workspaceId, consoleOrigin, origin, name }));
      })().catch(() => reply('check_failed'));
      return true;
    }
  };
}

type PageSender = Pick<chrome.runtime.MessageSender, 'id' | 'url'>;
const fromPage = (sender: PageSender, runtimeId: string, pageUrlPrefix: string) =>
  sender.id === runtimeId && typeof sender.url === 'string' && sender.url.startsWith(pageUrlPrefix);

/**
 * The set-secret window sends the typed value here. Only the extension's own page may, the account comes from the
 * extension's session (never the message), and what is saved is what the pending entry says: the page cannot choose
 * another name or address. The reply is `{ ok }` and never the value. Returns whether the message was handled.
 */
export function handleSecretSave(
  message: unknown,
  sender: PageSender,
  runtimeId: string,
  pageUrlPrefix: string,
  deps: Pick<SecretBridgeDeps, 'access' | 'secrets' | 'approvals' | 'prompt'>,
  done: (ok: boolean) => void,
): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const { type, id, value } = message as Record<string, unknown>;
  if (type !== SECRET_SAVE_TYPE) return false;
  if (!fromPage(sender, runtimeId, pageUrlPrefix) || typeof id !== 'string') return false;

  void (async () => {
    if (typeof value !== 'string' || value.length < 1 || value.length > MAX_SECRET_CHARS) return done(false);
    const pending = await deps.prompt.readPending(id);
    if (!pending) return done(false);
    // The window may have been open a while: the account or the workspace switch may have changed.
    if ((await verifyWorkbenchAccess(deps.access, pending.userId, pending.workspaceId)) !== 'ready') return done(false);
    const scope: SecretScope = { userId: pending.userId, workspaceId: pending.workspaceId, origin: pending.origin };
    await deps.secrets.save(scope, pending.name, value);
    // One window instead of two: a secret for an address is also the person's approval of that address.
    await deps.approvals.approve(pending.userId, pending.origin);
    await deps.prompt.finish(pending.id);
    done(true);
  })().catch(() => done(false));
  return true;
}

/** Removes one secret of the signed-in account. Only the extension's own page may ask. */
export function handleSecretRemove(
  message: unknown,
  sender: PageSender,
  runtimeId: string,
  pageUrlPrefix: string,
  deps: { currentUserId(): Promise<string | null>; remove(scope: SecretScope, name: string): Promise<unknown> },
  done: (ok: boolean) => void,
): boolean {
  if (typeof message !== 'object' || message === null) return false;
  const { type, workspaceId, origin, name } = message as Record<string, unknown>;
  if (type !== SECRET_REMOVE_TYPE) return false;
  if (!fromPage(sender, runtimeId, pageUrlPrefix)) return false;
  if (typeof workspaceId !== 'string' || typeof origin !== 'string' || typeof name !== 'string' || !SECRET_NAME_PATTERN.test(name)) return false;
  void deps.currentUserId()
    .then(async (userId) => {
      if (!userId) return done(false);
      await deps.remove({ userId, workspaceId, origin }, name);
      done(true);
    })
    .catch(() => done(false));
  return true;
}
