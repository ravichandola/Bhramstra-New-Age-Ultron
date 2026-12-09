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
    async act(action, { secrets, scopeOrigin, extraOrigins, approvedRiskyIds }) {
      const res = await send(tabId, { type: AGENT_ACT, action, scopeOrigin, extraOrigins, secrets, approvedRiskyIds });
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

/**
 * Tabs that were open before the extension was installed or reloaded have no agent script yet. Injecting is safe to
 * repeat: the script ignores a second load. Pages the browser forbids (chrome://, the Web Store) still fail, loudly.
 */
export async function ensureAgentScript(tabId: number): Promise<void> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content-scripts/agent.js'] });
  } catch (err) {
    const why = err instanceof Error ? err.message : 'unknown error';
    throw new Error(`Could not attach the tester to this page (${why}). Open a normal http(s) page and try again.`);
  }
}
