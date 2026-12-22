import type { TokenResult } from '@bhramastra/api-core';
import { consoleBridgeOrigin } from './consoleBridgeOrigin';
import { DECISION_TYPE } from './approvalPrompt';
import { createChromeApprovalPrompt } from './approvalPrompt';
import { REMOVE_TYPE, createApprovalStorage, handleRemoveMessage } from './destinationApprovals';
import { loadCompanionSettings } from '../scan/extensionWorker';
import { createCompanionClient } from './companionClient';
import { createBrowserExecuteDeps, createExecuteBridge } from './executeBridge';
import { createRunnersListener } from './runnerList';
import { createChromeSecretPrompt } from './secretPrompt';
import { SECRET_REMOVE_TYPE, SECRET_SAVE_TYPE, createSecretExternalListener, handleSecretRemove, handleSecretSave } from './secretBridge';
import { OAUTH_CALLBACK_TYPE, OAUTH_PASSWORD_TYPE, OAUTH_TOKEN_REMOVE_TYPE, createOAuthExternalListener, handleOAuthCallback, handleOAuthPassword, handleTokenRemove } from './oauthBridge';
import { createChromeOAuthPrompt } from './oauthPrompt';
import { createTokenStorage } from './oauthTokens';
import { createSecretStorage } from './secretStore';
import { createSupabaseWorkbenchAccess } from './workbenchAccess';

/** Messages the Workbench listener answers itself. Other listeners must not reply to them. */
export function isWorkbenchPageMessage(message: unknown): boolean {
  const type = typeof message === 'object' && message !== null ? (message as { type?: unknown }).type : undefined;
  return type === DECISION_TYPE || type === REMOVE_TYPE || type === SECRET_SAVE_TYPE || type === SECRET_REMOVE_TYPE || type === OAUTH_CALLBACK_TYPE || type === OAUTH_PASSWORD_TYPE || type === OAUTH_TOKEN_REMOVE_TYPE;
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

  // The Computer runner: the companion holds the token, never the Console.
  const companion = createCompanionClient({
    connection: async () => {
      const { baseUrl, pairingToken } = await loadCompanionSettings();
      return pairingToken ? { baseUrl, pairingToken } : undefined;
    },
    extensionOrigin: () => `chrome-extension://${chrome.runtime.id}`,
  });
  chrome.runtime.onMessageExternal?.addListener(createRunnersListener(origin, { companion }));

  const secretPrompt = createChromeSecretPrompt();
  chrome.runtime.onMessageExternal?.addListener(createSecretExternalListener({ origin, access, secrets, approvals, prompt: secretPrompt }));
  // Get token and Send share one table of token calls in progress, so pressing both makes one call.
  const inflight = new Map<string, Promise<TokenResult>>();
  const oauthPrompt = createChromeOAuthPrompt();
  const oauthDeps = { access, tokens, secrets, approvals, prompt: oauthPrompt, inflight };
  chrome.runtime.onMessageExternal?.addListener(createOAuthExternalListener({
    origin, ...oauthDeps, redirectUri: () => chrome.identity.getRedirectURL('workbench-oauth'),
  }));
  chrome.runtime.onConnectExternal.addListener(createExecuteBridge(createBrowserExecuteDeps({ origin, access, approvals, prompt, secrets, tokens, inflight, companion })));
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (prompt.handleDecision(message, sender, chrome.runtime.id, pagePrefix)) return false;
    if (handleOAuthCallback(message, sender, chrome.runtime.id, pagePrefix, oauthDeps, (reply) => respond(reply))) return true;
    if (handleOAuthPassword(message, sender, chrome.runtime.id, pagePrefix, oauthDeps, (reply) => respond(reply))) return true;
    if (handleTokenRemove(message, sender, chrome.runtime.id, pagePrefix, {
      currentUserId: () => access.currentUserId(),
      remove: (scope) => tokens.remove(scope),
    }, (ok) => respond({ ok }))) return true;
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
