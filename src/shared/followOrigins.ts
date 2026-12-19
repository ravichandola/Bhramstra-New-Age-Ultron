/**
 * Which other origins a recording keeps recording on. The app is always recorded. A sign-in or payment provider the
 * app sent the tab to is followed too, and so is an ordinary site the tab went to when the recorder setting allows it.
 * Pure: no storage, no browser.
 */

export type FollowKind = 'sign-in' | 'payment' | 'site';

/** The part of the live-capture binding that says what is recorded. */
export interface FollowState {
  allowedOrigin: string;
  followOrigins?: string[];
  followKinds?: Record<string, FollowKind>;
  /** Sites the user chose to stop recording on: never followed again in this recording. */
  skipOrigins?: string[];
}

/** More sites than this in one recording are not followed. Nothing is dropped to make room: a dropped site loses steps. */
export const MAX_FOLLOWED_ORIGINS = 20;

/** The app itself, or a page the recording follows. */
export function isCaptureOrigin(state: Pick<FollowState, 'allowedOrigin' | 'followOrigins'>, origin: string | null | undefined): boolean {
  return !!origin && (origin === state.allowedOrigin || (state.followOrigins ?? []).includes(origin));
}

export type FollowDecision = { follow: FollowKind } | { follow: null; reason: 'off' | 'limit' | 'skipped' };

/**
 * What to do with a page of another origin that the session tab committed to.
 * `flow` is what the address is (a sign-in or payment provider), or null for an ordinary page.
 */
export function decideFollow(input: { origin: string; state: FollowState; recordOtherSites: boolean; flow: 'sign-in' | 'payment' | null }): FollowDecision {
  const { origin, state, recordOtherSites, flow } = input;
  if (flow) return { follow: flow };
  if ((state.skipOrigins ?? []).includes(origin)) return { follow: null, reason: 'skipped' };
  const known = state.followKinds?.[origin];
  if ((state.followOrigins ?? []).includes(origin)) return { follow: known ?? 'site' };
  if (!recordOtherSites) return { follow: null, reason: 'off' };
  if ((state.followOrigins ?? []).length >= MAX_FOLLOWED_ORIGINS) return { follow: null, reason: 'limit' };
  return { follow: 'site' };
}

/**
 * Whether a request to stop recording on `origin` is allowed: it comes from the extension's own panel (a page cannot
 * stop a site), names the recording that is running, and the origin is an ordinary site (a sign-in or payment
 * provider is part of the journey).
 */
export function canStopSite(input: { fromPanel: boolean; binding: (FollowState & { recordingId: string }) | null; recordingId: unknown; origin: string }): boolean {
  const { fromPanel, binding, recordingId, origin } = input;
  return fromPanel && !!binding && binding.recordingId === recordingId && binding.followKinds?.[origin] === 'site';
}

/** The state with `origin` no longer followed and never followed again. Not followed as a site: unchanged. */
export function withUnfollowedSite<T extends FollowState>(state: T, origin: string): T {
  if (state.followKinds?.[origin] !== 'site') return state;
  const { [origin]: _gone, ...kinds } = state.followKinds ?? {};
  return {
    ...state,
    followOrigins: (state.followOrigins ?? []).filter((o) => o !== origin),
    followKinds: kinds,
    skipOrigins: [...(state.skipOrigins ?? []), origin],
  };
}

/** The state with `origin` followed as `kind`. Already followed: unchanged. */
export function withFollowed<T extends FollowState>(state: T, origin: string, kind: FollowKind): T {
  if ((state.followOrigins ?? []).includes(origin)) return state;
  return { ...state, followOrigins: [...(state.followOrigins ?? []), origin], followKinds: { ...state.followKinds, [origin]: kind } };
}

/**
 * What a page is called when comparing visits: a route of the app stays as it is (`/cart`), a page of another site
 * carries its origin (`https://b.test/cart`), so the same path on two sites is two pages.
 */
export function pageKeyOf(origin: string, allowedOrigin: string, route: string): string {
  return origin === allowedOrigin ? route : `${origin}${route}`;
}
