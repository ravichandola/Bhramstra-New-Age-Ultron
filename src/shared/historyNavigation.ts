/** Back, Forward and Reload: the browser's own navigation, told apart from a link or a typed address. */
export type HistoryNavigation = 'back' | 'forward' | 'reload';

/** The routes a tab has been through, and where it is now (what Back and Forward move along). */
export interface NavTrail {
  routes: string[];
  index: number;
}

const MAX_TRAIL = 50;

/** What a committed navigation is, from Chrome's transition fields. */
export function historyNavigationOf(transitionType: string | undefined, qualifiers: readonly string[] | undefined): 'reload' | 'back-or-forward' | null {
  // Chrome reports a Back or Forward load as type "reload" too; the qualifier is what tells them apart.
  if (qualifiers?.includes('forward_back')) return 'back-or-forward';
  if (transitionType === 'reload') return 'reload';
  return null;
}

/**
 * Moves the trail for one navigation and says which kind it was. Chrome only says "forward_back", so a
 * route that matches the previous entry is Back, the next entry Forward, and anything else counts as Back.
 */
export function advanceTrail(
  trail: NavTrail | undefined,
  route: string,
  kind: 'reload' | 'back-or-forward' | null
): { trail: NavTrail; navigation: HistoryNavigation | null } {
  const current: NavTrail = trail && trail.routes.length ? trail : { routes: [], index: -1 };
  if (kind === 'reload') {
    return { trail: current.routes.length ? current : { routes: [route], index: 0 }, navigation: 'reload' };
  }
  if (kind === 'back-or-forward') {
    if (current.routes[current.index + 1] === route && current.routes[current.index - 1] !== route) {
      return { trail: { ...current, index: current.index + 1 }, navigation: 'forward' };
    }
    const back = current.routes[current.index - 1] === route ? current.index - 1 : Math.max(current.index - 1, 0);
    return { trail: { ...current, index: back }, navigation: 'back' };
  }
  if (current.routes[current.index] === route) return { trail: current, navigation: null };
  const routes = [...current.routes.slice(0, current.index + 1), route].slice(-MAX_TRAIL);
  return { trail: { routes, index: routes.length - 1 }, navigation: null };
}

/** The step's label for a history navigation. */
export function historyNavigationLabel(navigation: HistoryNavigation, route: string): string {
  if (navigation === 'reload') return 'Reload';
  return `${navigation === 'back' ? 'Back' : 'Forward'} → ${route}`;
}

/** Reads it back from a recorded step's label; old recordings (plain "Navigate to") give null. */
export function historyNavigationOfLabel(label: string): HistoryNavigation | null {
  if (/^Reload\b/.test(label)) return 'reload';
  if (/^Back →/.test(label)) return 'back';
  if (/^Forward →/.test(label)) return 'forward';
  return null;
}
