import { describe, expect, it } from 'vitest';
import { planHistoryStep, advanceTrail, historyNavigationLabel, historyNavigationOf, historyNavigationOfLabel, type NavTrail } from '../historyNavigation';

describe('historyNavigationOf', () => {
  it('reads reload from the transition type and back or forward from the qualifier', () => {
    expect(historyNavigationOf('reload', [])).toBe('reload');
    expect(historyNavigationOf('link', ['forward_back'])).toBe('back-or-forward');
    expect(historyNavigationOf('reload', ['forward_back'])).toBe('back-or-forward');
    expect(historyNavigationOf('link', ['client_redirect'])).toBeNull();
    expect(historyNavigationOf(undefined, undefined)).toBeNull();
  });
});

describe('advanceTrail', () => {
  it('tells Back from Forward along the visited routes', () => {
    let trail: NavTrail | undefined;
    for (const r of ['/a', '/b', '/c']) trail = advanceTrail(trail, r, null).trail;
    expect(trail).toEqual({ routes: ['/a', '/b', '/c'], index: 2 });
    const back = advanceTrail(trail, '/b', 'back-or-forward');
    expect(back.navigation).toBe('back');
    const forward = advanceTrail(back.trail, '/c', 'back-or-forward');
    expect(forward.navigation).toBe('forward');
    expect(forward.trail.index).toBe(2);
  });

  it('drops the forward entries when a new page is opened after Back', () => {
    let trail = advanceTrail(undefined, '/a', null).trail;
    trail = advanceTrail(trail, '/b', null).trail;
    trail = advanceTrail(trail, '/a', 'back-or-forward').trail;
    expect(advanceTrail(trail, '/c', null).trail.routes).toEqual(['/a', '/c']);
  });

  it('counts an unknown route as Back and never goes below the first entry', () => {
    const r = advanceTrail(undefined, '/x', 'back-or-forward');
    expect(r.navigation).toBe('back');
    expect(r.trail.index).toBe(0);
  });

  it('keeps the position on reload and does not repeat the same route', () => {
    const trail = advanceTrail(advanceTrail(undefined, '/a', null).trail, '/b', null).trail;
    expect(advanceTrail(trail, '/b', 'reload')).toEqual({ trail, navigation: 'reload' });
    expect(advanceTrail(trail, '/b', null)).toEqual({ trail, navigation: null });
    expect(advanceTrail(undefined, '/a', 'reload').trail).toEqual({ routes: ['/a'], index: 0 });
  });

  it('caps the trail', () => {
    let trail: NavTrail | undefined;
    for (let i = 0; i < 80; i += 1) trail = advanceTrail(trail, `/p${i}`, null).trail;
    expect(trail!.routes).toHaveLength(50);
    expect(trail!.index).toBe(49);
  });
});

describe('labels', () => {
  it('writes and reads them back; plain navigations stay plain', () => {
    expect(historyNavigationLabel('back', '/b')).toBe('Back → /b');
    expect(historyNavigationLabel('forward', '/c')).toBe('Forward → /c');
    expect(historyNavigationLabel('reload', '/c')).toBe('Reload');
    for (const n of ['back', 'forward', 'reload'] as const) expect(historyNavigationOfLabel(historyNavigationLabel(n, '/x'))).toBe(n);
    expect(historyNavigationOfLabel('Navigate to /b')).toBeNull();
  });
});

describe('planHistoryStep', () => {
  const run = (binding: any, route: string, history: 'reload' | 'back-or-forward' | null, now = 100_000) =>
    planHistoryStep({ binding, tabId: 1, route, history, now });

  it('starts the trail from the route the session opened on, so Forward is not taken for Back', () => {
    let binding: any = { lastRoute: '/a', startedAt: 1 };
    const to = (route: string, history: 'reload' | 'back-or-forward' | null) => {
      const r = run(binding, route, history);
      binding = { ...binding, navTrails: { 1: r.trail }, lastRoute: route };
      return r.navigation;
    };
    expect(to('/b', null)).toBeNull();
    expect(to('/a', 'back-or-forward')).toBe('back');
    expect(to('/b', 'back-or-forward')).toBe('forward');
  });

  it('ignores a reload right after Start, but records a later one', () => {
    expect(run({ lastRoute: '/a', startedAt: 99_000 }, '/a', 'reload').skip).toBe(true);
    expect(run({ lastRoute: '/a', startedAt: 1 }, '/a', 'reload')).toMatchObject({ skip: false, navigation: 'reload' });
  });

  it('keeps a traversal the page asked for as plain navigation, but still moves the trail', () => {
    const binding = { lastRoute: '/b', navTrails: { 1: { routes: ['/a', '/b'], index: 1 } }, pageHistoryAt: 99_500, startedAt: 1 };
    const r = run(binding, '/a', 'back-or-forward');
    expect(r.navigation).toBeNull();
    expect(r.trail.index).toBe(0);
    expect(run({ ...binding, pageHistoryAt: 10_000 }, '/a', 'back-or-forward').navigation).toBe('back');
  });
});
