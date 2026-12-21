import { consoleBridgeOrigin } from './consoleBridgeOrigin';
import { createChromeApprovalPrompt } from './approvalPrompt';
import { createApprovalStorage, handleRemoveMessage } from './destinationApprovals';
import { createBrowserExecuteDeps, createExecuteBridge } from './executeBridge';
import { createSupabaseWorkbenchAccess } from './workbenchAccess';

/** Only in a bridge build with a backend. Called once from the background worker. */
export function registerWorkbenchExecute(): void {
  const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
  const access = origin ? createSupabaseWorkbenchAccess() : undefined;
  if (!origin || !access || !chrome.runtime.onConnectExternal) return;

  const prompt = createChromeApprovalPrompt();
  const approvals = createApprovalStorage();
  const pagePrefix = chrome.runtime.getURL('/workbench-approval.html');

  chrome.runtime.onConnectExternal.addListener(createExecuteBridge(createBrowserExecuteDeps({ origin, access, approvals, prompt })));
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (prompt.handleDecision(message, sender, chrome.runtime.id, pagePrefix)) return false;
    // Answer asynchronously, so keep the channel open for a removal.
    return handleRemoveMessage(message, sender, chrome.runtime.id, pagePrefix, {
      currentUserId: () => access.currentUserId(),
      remove: (userId, destination) => approvals.remove(userId, destination),
    }, (ok) => respond({ ok }));
  });
}
