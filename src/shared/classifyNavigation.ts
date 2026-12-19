export type NavigationClass =
  | { kind: 'ignore' }
  | { kind: 'in-app' }
  | { kind: 'external'; origin: string; frame: boolean };

/**
 * Decides what a committed navigation means for the recording.
 * Any frame counts, whatever its nesting depth: Chrome fires onCommitted per frame, and a
 * frame is "external" when its origin differs from the app under test.
 */
export function classifyNavigation(input: {
  frameId: number;
  url: string;
  allowedOrigin: string;
  /** Other origins the recording follows as part of the app: their frames are not third-party. */
  captureOrigins?: readonly string[];
  /**
   * Whether the tab's top page is a page of the app. Third-party frames are reported only then: on a
   * followed site every ad frame would add a gap. Defaults to true.
   */
  tabTopIsApp?: boolean;
  isSupportedUrl: boolean;
  originOf: (url: string) => string | null;
}): NavigationClass {
  if (!input.isSupportedUrl) return { kind: 'ignore' };
  const origin = input.originOf(input.url);
  const frame = input.frameId !== 0;
  if (origin === input.allowedOrigin) return frame ? { kind: 'ignore' } : { kind: 'in-app' };
  if (frame && origin && input.captureOrigins?.includes(origin)) return { kind: 'ignore' };
  if (frame && input.tabTopIsApp === false) return { kind: 'ignore' };
  if (!origin) return frame ? { kind: 'ignore' } : { kind: 'external', origin: '', frame: false };
  return { kind: 'external', origin, frame };
}
