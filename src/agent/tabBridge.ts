import { AGENT_ACT, AGENT_OBSERVE, type AgentRequest, type AgentResponse } from './messages';
import type { PageBridge } from './runner';

type SendToTab = (tabId: number, message: AgentRequest) => Promise<AgentResponse | undefined>;

const defaultSend: SendToTab = (tabId, message) => chrome.tabs.sendMessage(tabId, message);

/** Connects the runner to the content script of one tab. Rejects while the page is still loading, so callers retry. */
export function createTabBridge(tabId: number, send: SendToTab = defaultSend): PageBridge {
  return {
    async observe({ secrets }) {
      const res = await send(tabId, { type: AGENT_OBSERVE, secrets });
      if (!res) throw new Error('The page did not answer.');
      if (!res.ok) throw new Error(res.error);
      if (!('observation' in res)) throw new Error('Unexpected answer from the page.');
      return res.observation;
    },
    async act(action, { secrets, scopeOrigin, approvedRiskyIds }) {
      const res = await send(tabId, { type: AGENT_ACT, action, scopeOrigin, secrets, approvedRiskyIds });
      if (!res) {
        // A click that navigates tears the page down before it can answer. That is success, not failure.
        return { ok: true, status: 'done', message: 'The page changed before it could answer (likely navigated).' };
      }
      if (!res.ok) return { ok: false, status: 'failed', message: res.error };
      if (!('result' in res)) return { ok: false, status: 'failed', message: 'Unexpected answer from the page.' };
      return res.result;
    },
  };
}
