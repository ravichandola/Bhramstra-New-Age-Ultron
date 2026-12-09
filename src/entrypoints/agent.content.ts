import { defineContentScript } from 'wxt/utils/define-content-script';
import { AGENT_ACT, AGENT_OBSERVE, type AgentRequest, type AgentResponse } from '../agent/messages';
import { performAction } from '../agent/page/act';
import { observePage } from '../agent/page/observe';

declare global {
  interface Window {
    __bhramastraAgentReady?: boolean;
  }
}

/**
 * The agent's hands and eyes inside the page. It only answers messages from this extension, and it drives the page
 * with ordinary DOM events, so the recorder sees the agent's clicks exactly like a person's and writes the steps.
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: false,
  runAt: 'document_idle',
  main() {
    if (window.__bhramastraAgentReady) return;
    window.__bhramastraAgentReady = true;

    chrome.runtime.onMessage.addListener((message: AgentRequest, sender, sendResponse: (r: AgentResponse) => void) => {
      if (sender.id !== chrome.runtime.id) return false;
      if (message?.type === AGENT_OBSERVE) {
        try {
          sendResponse({ ok: true, observation: observePage(document, { secrets: message.secrets }) });
        } catch (err) {
          sendResponse({ ok: false, error: err instanceof Error ? err.message : 'Could not read the page.' });
        }
        return false;
      }
      if (message?.type === AGENT_ACT) {
        void performAction(document, message.action, {
          scopeOrigin: message.scopeOrigin,
          extraOrigins: message.extraOrigins,
          secrets: message.secrets,
          approvedRiskyIds: new Set(message.approvedRiskyIds ?? []),
        }).then((result) => sendResponse({ ok: true, result }));
        return true;
      }
      return false;
    });
  },
});
