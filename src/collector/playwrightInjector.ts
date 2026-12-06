import type { BrowserContext } from 'playwright';
import type { CollectorInjector, VitalsEvent } from '../features/metrics/webVitalsTypes';

const EXPOSE_CALLBACK_NAME = '__bhramastraEmitVitals';

/**
 * Playwright CollectorInjector adapter for Deep Scan.
 * Uses `context.addInitScript({ content: script })` directly (no `eval`/`new Function`)
 * so the collector runs before page JS even on strict-CSP origins.
 */
export class PlaywrightCollectorInjector implements CollectorInjector {
  private readonly context: BrowserContext;
  private readonly listeners = new Set<(payload: VitalsEvent) => void>();
  private exposed = false;

  constructor(context: BrowserContext) {
    this.context = context;
  }

  async injectBeforeLoad(script: string): Promise<void> {
    if (!this.exposed) {
      this.exposed = true;
      await this.context
        .exposeFunction(EXPOSE_CALLBACK_NAME, (payload: VitalsEvent) => {
          for (const listener of this.listeners) {
            listener(payload);
          }
        })
        .catch(() => {
          // May already be exposed on the context
        });

      await this.context.addInitScript((fnName: string) => {
        window.addEventListener('message', (event) => {
          if (event.source !== window || !event.data) return;
          const data = event.data as { source?: string; payload?: unknown };
          if (data.source === '__bhramastra_vitals_event__' && data.payload) {
            const bridge = (window as unknown as Record<string, unknown>)[fnName];
            if (typeof bridge === 'function') {
              void (bridge as (p: unknown) => Promise<void>)(data.payload).catch(() => {});
            }
          }
        });
      }, EXPOSE_CALLBACK_NAME);
    }

    await this.context.addInitScript({ content: script });
  }

  onMessage(cb: (payload: VitalsEvent) => void): void {
    this.listeners.add(cb);
  }
}
