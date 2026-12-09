export const NETWORK_EVENT = '__bhramastra_net__';

/**
 * Runs in the page's own world (document_start, every frame). Reports which fetch/XHR requests are in
 * flight so the recorder keeps waiting for a slow response instead of giving up on a quiet page.
 * A DOM CustomEvent with a string payload crosses into the extension's world, and unlike postMessage
 * it is invisible to the page's own message handlers. Must stay self-contained and never throw.
 */
export function installNetworkTracker(eventName = NETWORK_EVENT): void {
  const win = window as unknown as Record<string, unknown>;
  if (win.__bhramastraNetPatched) return;
  win.__bhramastraNetPatched = true;
  let seq = 0;
  const announce = (type: 'start' | 'end', id: number): void => {
    try {
      document.dispatchEvent(new CustomEvent(eventName, { detail: JSON.stringify({ type, id, t: Date.now() }) }));
    } catch {
      // tracking must never break the page
    }
  };

  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function patchedFetch(this: unknown, ...args: Parameters<typeof fetch>) {
      const id = ++seq;
      announce('start', id);
      const pending = originalFetch.apply(this, args);
      const done = (): void => announce('end', id);
      pending.then(done, done);
      return pending;
    } as typeof fetch;
  }

  if (typeof XMLHttpRequest !== 'undefined') {
    const originalSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function patchedSend(this: XMLHttpRequest, ...args: Parameters<XMLHttpRequest['send']>) {
      const id = ++seq;
      announce('start', id);
      this.addEventListener('loadend', () => announce('end', id), { once: true });
      return originalSend.apply(this, args);
    };
  }
}
