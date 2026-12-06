import type { CollectorInjector, VitalsEvent } from '../features/metrics/webVitalsTypes';
import {
  installVitalsCollectorInPage,
  VITALS_COLLECTOR_CHANNEL,
} from './vitalsCollector';

export interface ExtensionInjectorOptions {
  tabId: number;
}

/**
 * Chrome MV3 CollectorInjector adapter.
 * Uses `chrome.scripting.executeScript({ injectImmediately: true, world: 'MAIN' })`
 * with a direct function reference (avoiding `new Function` / page CSP `unsafe-eval`)
 * alongside the static `document_start` `vitals.content.ts` entrypoint.
 */
export class ExtensionCollectorInjector implements CollectorInjector {
  private readonly tabId: number;
  private readonly listeners = new Set<(payload: VitalsEvent) => void>();
  private runtimeListener:
    | ((
        message: { type?: string; event?: VitalsEvent },
        sender: chrome.runtime.MessageSender
      ) => void)
    | null = null;

  constructor(options: ExtensionInjectorOptions) {
    this.tabId = options.tabId;
  }

  async injectBeforeLoad(_script: string): Promise<void> {
    if (typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
      return;
    }
    await chrome.scripting.executeScript({
      target: { tabId: this.tabId },
      world: 'MAIN',
      injectImmediately: true,
      func: installVitalsCollectorInPage,
      args: [VITALS_COLLECTOR_CHANNEL],
    });
  }

  onMessage(cb: (payload: VitalsEvent) => void): void {
    this.listeners.add(cb);
    if (
      !this.runtimeListener &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.onMessage
    ) {
      this.runtimeListener = (message, sender) => {
        if (
          message?.type === 'BHRAMASTRA_CONTENT_VITALS' &&
          message.event &&
          (sender.tab?.id === undefined || sender.tab.id === this.tabId)
        ) {
          for (const listener of this.listeners) {
            listener(message.event);
          }
        }
      };
      chrome.runtime.onMessage.addListener(this.runtimeListener);
    }
  }

  dispose(): void {
    if (
      this.runtimeListener &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.onMessage
    ) {
      chrome.runtime.onMessage.removeListener(this.runtimeListener);
      this.runtimeListener = null;
    }
    this.listeners.clear();
  }
}
