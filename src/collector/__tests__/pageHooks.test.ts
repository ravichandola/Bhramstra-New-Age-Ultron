import { describe, expect, it, vi } from 'vitest';
import { installPageHooks, listenForPageHooks, PAGE_EVENT, PAGE_HOOKS_SWITCH, type PageHookEvent } from '../pageHooks';
import { withPageEvent } from '../../services/liveSessionService';

function fakeWindow(answers: { confirm?: boolean; prompt?: string | null; print?: () => void }) {
  const doc = document.implementation.createHTMLDocument('t');
  const events: PageHookEvent[] = [];
  doc.addEventListener(PAGE_EVENT, (e) => events.push(JSON.parse(String((e as CustomEvent).detail))));
  const getCurrentPosition = vi.fn();
  const historyBack = vi.fn();
  const win: any = {
    document: doc,
    alert: vi.fn(),
    confirm: vi.fn(() => answers.confirm ?? true),
    prompt: vi.fn(() => (answers.prompt === undefined ? 'typed' : answers.prompt)),
    history: { back: historyBack, forward: vi.fn(), go: vi.fn() },
    print: answers.print ?? vi.fn(),
    navigator: { geolocation: { getCurrentPosition, watchPosition: vi.fn() }, mediaDevices: { getUserMedia: vi.fn() } },
    Notification: Object.assign(function Notification() {}, { requestPermission: vi.fn() }),
  };
  installPageHooks(win);
  return { win, events, getCurrentPosition, historyBack };
}

describe('page hooks', () => {
  it("reports the page's own history.back() and still goes back", () => {
    const { win, events, historyBack } = fakeWindow({});
    win.history.back();
    win.history.go(-1);
    expect(events).toEqual([{ kind: 'history' }, { kind: 'history' }]);
    expect(historyBack).toHaveBeenCalledTimes(1);
  });

  it('reports window.print and still opens the print dialog', () => {
    const print = vi.fn();
    const { win, events } = fakeWindow({ print });
    win.print();
    expect(events).toEqual([{ kind: 'print' }]);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('reports each native dialog with the answer the user gave, and keeps the page result', () => {
    const { win, events } = fakeWindow({ confirm: false, prompt: 'Ravi' });
    expect(win.confirm('Delete?')).toBe(false);
    expect(win.prompt('Name?')).toBe('Ravi');
    win.alert('Saved');
    expect(events).toEqual([
      { kind: 'dialog', type: 'confirm', message: 'Delete?', accepted: false },
      { kind: 'dialog', type: 'prompt', message: 'Name?', accepted: true, promptText: 'Ravi' },
      { kind: 'dialog', type: 'alert', message: 'Saved', accepted: true },
    ]);
  });

  it('reports a cancelled prompt without text', () => {
    const { win, events } = fakeWindow({ prompt: null });
    expect(win.prompt('Name?')).toBeNull();
    expect(events[0]).toEqual({ kind: 'dialog', type: 'prompt', message: 'Name?', accepted: false });
  });

  it('reports permission requests and still calls the browser API', () => {
    const { win, events, getCurrentPosition } = fakeWindow({});
    win.navigator.geolocation.getCurrentPosition(() => {});
    win.navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    win.Notification.requestPermission();
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(events.map((e) => (e.kind === 'permission' ? e.permission : ''))).toEqual(['geolocation', 'camera', 'microphone', 'notifications']);
  });

  it('installs once', () => {
    const { win, events } = fakeWindow({});
    installPageHooks(win);
    win.alert('x');
    expect(events).toHaveLength(1);
  });
});

describe('page hooks switch', () => {
  it('wraps nothing until a recording starts, and gives the page its own functions back when it stops', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const alert = vi.fn();
    const getUserMedia = vi.fn();
    const win: any = { document: doc, alert, confirm: vi.fn(), prompt: vi.fn(), navigator: { mediaDevices: { getUserMedia } } };
    const events: unknown[] = [];
    doc.addEventListener(PAGE_EVENT, (e) => events.push(e));
    const flip = (detail: string) => doc.dispatchEvent(new CustomEvent(PAGE_HOOKS_SWITCH, { detail }));

    listenForPageHooks(win);
    expect(win.alert).toBe(alert);
    expect(win.navigator.mediaDevices.getUserMedia).toBe(getUserMedia);

    flip('on');
    expect(win.alert).not.toBe(alert);
    win.alert('x');
    expect(events).toHaveLength(1);

    flip('off');
    expect(win.alert).toBe(alert);
    expect(win.navigator.mediaDevices.getUserMedia).toBe(getUserMedia);
    win.alert('y');
    expect(events).toHaveLength(1);

    flip('on');
    win.alert('z');
    expect(events).toHaveLength(2);
  });

  it('leaves a function the page replaced itself while recording', () => {
    const doc = document.implementation.createHTMLDocument('t');
    const win: any = { document: doc, alert: vi.fn(), confirm: vi.fn(), prompt: vi.fn(), navigator: {} };
    const uninstall = installPageHooks(win);
    const pageOwn = vi.fn();
    win.alert = pageOwn;
    uninstall();
    expect(win.alert).toBe(pageOwn);
  });
});

describe('withPageEvent', () => {
  const action: any = { id: 'a', kind: 'click' };
  it('adds dialogs in order, bounded, and permissions once', () => {
    let a = action;
    for (let i = 0; i < 7; i += 1) a = withPageEvent(a, { kind: 'dialog', dialog: { type: 'alert', message: String(i), accepted: true } });
    expect(a.dialogs.map((d: any) => d.message)).toEqual(['0', '1', '2', '3', '4']);
    a = withPageEvent(a, { kind: 'permission', permission: 'geolocation' });
    expect(withPageEvent(a, { kind: 'permission', permission: 'geolocation' })).toBe(a);
  });
});

describe('recordedBrowserContext', () => {
  it('takes the tab size and the browser language and zone', async () => {
    const { recordedBrowserContext } = await import('../../services/liveSessionService');
    const ctx = recordedBrowserContext({ width: 1440, height: 900 } as chrome.tabs.Tab);
    expect(ctx?.viewport).toEqual({ width: 1440, height: 900 });
    expect(ctx?.locale).toBe(navigator.language);
    expect(ctx?.timezoneId).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(recordedBrowserContext({} as chrome.tabs.Tab)?.viewport).toBeUndefined();
  });
});
