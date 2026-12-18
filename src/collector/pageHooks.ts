/**
 * MAIN-world hooks for things a recording cannot see in the DOM: native dialogs (alert, confirm, prompt)
 * and browser permission requests. Each wrapper calls the page's own function first, so the page behaves
 * exactly as before, then reports what happened as a string CustomEvent the content script reads.
 *
 * Nothing is wrapped on page load: the page keeps its native functions until the content script says a
 * recording is running in this tab, and gets them back the moment it stops. Sites that check whether
 * `alert` or `getUserMedia` are native (banking, bot detection) therefore see them unchanged whenever
 * Bhramastra is not recording.
 */
import type { BrowserPermission, RecordedDialog } from '../types/session';

export const PAGE_EVENT = 'bhramastra:page-event';
/** Sent by the content script with detail "on" or "off" when recording starts or stops in this frame. */
export const PAGE_HOOKS_SWITCH = 'bhramastra:page-hooks';

export type PageHookEvent =
  | { kind: 'dialog'; type: RecordedDialog['type']; message: string; accepted: boolean; promptText?: string }
  | { kind: 'permission'; permission: BrowserPermission }
  | { kind: 'print' }
  | { kind: 'history' };

declare global {
  interface Window {
    __bhramastraPageHooks?: boolean;
    __bhramastraPageHooksListening?: boolean;
  }
}

/** Listen for the content script's on/off switch. Wraps nothing by itself. */
export function listenForPageHooks(win: Window = window): void {
  if (win.__bhramastraPageHooksListening) return;
  win.__bhramastraPageHooksListening = true;
  let uninstall: (() => void) | null = null;
  win.document.addEventListener(PAGE_HOOKS_SWITCH, (event) => {
    const on = (event as CustomEvent).detail === 'on';
    if (on && !uninstall) uninstall = installPageHooks(win);
    else if (!on && uninstall) {
      uninstall();
      uninstall = null;
    }
  });
}

/** Wraps the functions and returns a function that puts the page's own ones back. */
export function installPageHooks(win: Window = window): () => void {
  if (win.__bhramastraPageHooks) return () => {};
  win.__bhramastraPageHooks = true;
  const restores: (() => void)[] = [];
  const replace = <T extends object, K extends keyof T>(target: T, key: K, value: T[K]) => {
    const original = target[key];
    try {
      target[key] = value;
      restores.push(() => {
        // Only restore what is still ours: the page may have replaced it again in the meantime.
        if (target[key] === value) target[key] = original;
      });
    } catch {
      // Read-only in this browser: nothing to record.
    }
  };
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
    replace(win, 'alert', function (this: Window, message?: unknown) {
      const result = alert.call(this, message as string);
      emit({ kind: 'dialog', type: 'alert', message: text(message), accepted: true });
      return result;
    } as typeof win.alert);
  }
  if (typeof confirm === 'function') {
    replace(win, 'confirm', function (this: Window, message?: string) {
      const result = confirm.call(this, message);
      emit({ kind: 'dialog', type: 'confirm', message: text(message), accepted: result === true });
      return result;
    });
  }
  if (typeof prompt === 'function') {
    replace(win, 'prompt', function (this: Window, message?: string, defaultValue?: string) {
      const result = prompt.call(this, message, defaultValue);
      emit({ kind: 'dialog', type: 'prompt', message: text(message), accepted: result !== null, ...(result !== null ? { promptText: result.slice(0, 500) } : {}) });
      return result;
    });
  }

  // The page's own Back button: the traversal that follows is the click's, not the browser's Back.
  const history = win.history;
  for (const key of ['back', 'forward', 'go'] as const) {
    const original = history?.[key];
    if (typeof original !== 'function') continue;
    replace(history, key, function (this: History, ...args: unknown[]) {
      emit({ kind: 'history' });
      return (original as (...a: unknown[]) => void).apply(this, args);
    } as History[typeof key]);
  }

  const { print } = win;
  if (typeof print === 'function') {
    replace(win, 'print', function (this: Window) {
      emit({ kind: 'print' });
      return print.call(this);
    });
  }

  const wrap = <T extends object, K extends keyof T>(target: T | undefined, key: K, permission: (args: unknown[]) => BrowserPermission[]) => {
    const original = target?.[key];
    if (!target || typeof original !== 'function') return;
    replace(target, key, function (this: unknown, ...args: unknown[]) {
      for (const p of permission(args)) emit({ kind: 'permission', permission: p });
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as T[K]);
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

  return () => {
    for (const restore of restores.reverse()) restore();
    win.__bhramastraPageHooks = false;
  };
}
