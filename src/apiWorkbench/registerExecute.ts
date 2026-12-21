import { consoleBridgeOrigin } from './consoleBridgeOrigin';
import { DECISION_TYPE } from './approvalPrompt';
import { createChromeApprovalPrompt } from './approvalPrompt';
import { REMOVE_TYPE, createApprovalStorage, handleRemoveMessage } from './destinationApprovals';
import { createBrowserExecuteDeps, createExecuteBridge } from './executeBridge';
import { createChromeSecretPrompt } from './secretPrompt';
import { SECRET_REMOVE_TYPE, SECRET_SAVE_TYPE, createSecretExternalListener, handleSecretRemove, handleSecretSave } from './secretBridge';
import { createTokenStorage } from './oauthTokens';
import { createSecretStorage } from './secretStore';
import { createSupabaseWorkbenchAccess } from './workbenchAccess';

/** Messages the Workbench listener answers itself. Other listeners must not reply to them. */
export function isWorkbenchPageMessage(message: unknown): boolean {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  return type === DECISION_TYPE || type === REMOVE_TYPE || type === SECRET_SAVE_TYPE || type === SECRET_REMOVE_TYPE;
}

/** Only in a bridge build with a backend. Called once from the background worker. */
export function registerWorkbenchExecute(): void {
  const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
  const access = origin ? createSupabaseWorkbenchAccess() : undefined;
  if (!origin || !access || !chrome.runtime.onConnectExternal) return;

  const prompt = createChromeApprovalPrompt();
  const approvals = createApprovalStorage();
  const secrets = createSecretStorage();
  const tokens = createTokenStorage();
  const pagePrefix = chrome.runtime.getURL('/workbench-approval.html');

  const secretPrompt = createChromeSecretPrompt();
  chrome.runtime.onMessageExternal?.addListener(createSecretExternalListener({ origin, access, secrets, approvals, prompt: secretPrompt }));
  chrome.runtime.onConnectExternal.addListener(createExecuteBridge(createBrowserExecuteDeps({ origin, access, approvals, prompt, secrets, tokens })));
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (prompt.handleDecision(message, sender, chrome.runtime.id, pagePrefix)) return false;
    if (handleSecretSave(message, sender, chrome.runtime.id, pagePrefix, { access, secrets, approvals, prompt: secretPrompt }, (ok) => respond({ ok }))) return true;
    if (handleSecretRemove(message, sender, chrome.runtime.id, pagePrefix, {
      currentUserId: () => access.currentUserId(),
      remove: (scope, name) => secrets.remove(scope, name),
    }, (ok) => respond({ ok }))) return true;
    // Answer asynchronously, so keep the channel open for a removal.
    return handleRemoveMessage(message, sender, chrome.runtime.id, pagePrefix, {
      currentUserId: () => access.currentUserId(),
      remove: (userId, destination) => approvals.remove(userId, destination),
    }, (ok) => respond({ ok }));
  });
}
