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
  isSupportedUrl: boolean;
  originOf: (url: string) => string | null;
}): NavigationClass {
  if (!input.isSupportedUrl) return { kind: 'ignore' };
  const origin = input.originOf(input.url);
  const frame = input.frameId !== 0;
  if (origin === input.allowedOrigin) return frame ? { kind: 'ignore' } : { kind: 'in-app' };
  if (frame && origin && input.captureOrigins?.includes(origin)) return { kind: 'ignore' };
  if (!origin) return frame ? { kind: 'ignore' } : { kind: 'external', origin: '', frame: false };
  return { kind: 'external', origin, frame };
}
