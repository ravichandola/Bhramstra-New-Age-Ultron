import { consoleBridgeOrigin } from './consoleBridgeOrigin';
import { DECISION_TYPE } from './approvalPrompt';
import { createChromeApprovalPrompt } from './approvalPrompt';
import { REMOVE_TYPE, createApprovalStorage, handleRemoveMessage } from './destinationApprovals';
import { createBrowserExecuteDeps, createExecuteBridge } from './executeBridge';
import { createSecretStorage } from './secretStore';
import { createSupabaseWorkbenchAccess } from './workbenchAccess';

/** Messages the Workbench listener answers itself. Other listeners must not reply to them. */
export function isWorkbenchPageMessage(message: unknown): boolean {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  return type === DECISION_TYPE || type === REMOVE_TYPE;
}

/** Only in a bridge build with a backend. Called once from the background worker. */
export function registerWorkbenchExecute(): void {
  const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
  const access = origin ? createSupabaseWorkbenchAccess() : undefined;
  if (!origin || !access || !chrome.runtime.onConnectExternal) return;

  const prompt = createChromeApprovalPrompt();
  const approvals = createApprovalStorage();
  const secrets = createSecretStorage();
  const pagePrefix = chrome.runtime.getURL('/workbench-approval.html');

  chrome.runtime.onConnectExternal.addListener(createExecuteBridge(createBrowserExecuteDeps({ origin, access, approvals, prompt, secrets })));
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (prompt.handleDecision(message, sender, chrome.runtime.id, pagePrefix)) return false;
    // Answer asynchronously, so keep the channel open for a removal.
    return handleRemoveMessage(message, sender, chrome.runtime.id, pagePrefix, {
      currentUserId: () => access.currentUserId(),
      remove: (userId, destination) => approvals.remove(userId, destination),
    }, (ok) => respond({ ok }));
  });
}
