/**
 * MAIN-world hooks for things a recording cannot see in the DOM: native dialogs (alert, confirm, prompt)
 * and browser permission requests. Each wrapper calls the page's own function first, so the page behaves
 * exactly as before, then reports what happened as a string CustomEvent the content script reads.
 * Nothing here runs unless the page itself calls these functions.
 */
import type { BrowserPermission, RecordedDialog } from '../types/session';

export const PAGE_EVENT = 'bhramastra:page-event';

export type PageHookEvent =
  | { kind: 'dialog'; type: RecordedDialog['type']; message: string; accepted: boolean; promptText?: string }
  | { kind: 'permission'; permission: BrowserPermission };

declare global {
  interface Window {
    __bhramastraPageHooks?: boolean;
  }
}

export function installPageHooks(win: Window = window): void {
  if (win.__bhramastraPageHooks) return;
  win.__bhramastraPageHooks = true;
  const emit = (event: PageHookEvent) => {
    try {
      win.document.dispatchEvent(new CustomEvent(PAGE_EVENT, { detail: JSON.stringify(event) }));
    } catch {
      // Reporting must never break the page.
    }
  };
  const text = (value: unknown) => (value === undefined ? '' : String(value)).slice(0, 300);

  const { alert, confirm, prompt } = win;
  if (typeof alert === 'function') {
    win.alert = function (this: Window, message?: unknown) {
      const result = alert.call(this, message as string);
      emit({ kind: 'dialog', type: 'alert', message: text(message), accepted: true });
      return result;
    } as typeof win.alert;
  }
  if (typeof confirm === 'function') {
    win.confirm = function (this: Window, message?: string) {
      const result = confirm.call(this, message);
      emit({ kind: 'dialog', type: 'confirm', message: text(message), accepted: result === true });
      return result;
    };
  }
  if (typeof prompt === 'function') {
    win.prompt = function (this: Window, message?: string, defaultValue?: string) {
      const result = prompt.call(this, message, defaultValue);
      emit({ kind: 'dialog', type: 'prompt', message: text(message), accepted: result !== null, ...(result !== null ? { promptText: result.slice(0, 500) } : {}) });
      return result;
    };
  }

  const wrap = <T extends object, K extends keyof T>(target: T | undefined, key: K, permission: (args: unknown[]) => BrowserPermission[]) => {
    const original = target?.[key];
    if (!target || typeof original !== 'function') return;
    try {
      (target as Record<K, unknown>)[key] = function (this: unknown, ...args: unknown[]) {
        for (const p of permission(args)) emit({ kind: 'permission', permission: p });
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    } catch {
      // Read-only in this browser: nothing to record.
    }
  };
  const nav = win.navigator;
  wrap(nav.geolocation, 'getCurrentPosition', () => ['geolocation']);
  wrap(nav.geolocation, 'watchPosition', () => ['geolocation']);
  wrap(nav.clipboard, 'readText', () => ['clipboard-read']);
  wrap(nav.clipboard, 'read', () => ['clipboard-read']);
  wrap(nav.mediaDevices, 'getUserMedia', (args) => {
    const c = (args[0] ?? {}) as { audio?: unknown; video?: unknown };
    return [...(c.video ? (['camera'] as const) : []), ...(c.audio ? (['microphone'] as const) : [])];
  });
  const notification = (win as unknown as { Notification?: { requestPermission: () => unknown } }).Notification;
  if (typeof notification === 'function') wrap(notification, 'requestPermission', () => ['notifications']);
}
