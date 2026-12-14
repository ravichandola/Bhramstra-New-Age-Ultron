/**
 * Which browser the companion drives. A packaged install sets BHRAMASTRA_BROWSER_CHANNEL so tests use the
 * Chrome or Edge already on the computer; a repository checkout leaves it unset and uses Playwright's Chromium.
 */
export type BrowserChannel = 'chrome' | 'msedge';

export function browserChannel(env: Record<string, string | undefined> = process.env): BrowserChannel | undefined {
  const value = env.BHRAMASTRA_BROWSER_CHANNEL?.trim();
  return value === 'chrome' || value === 'msedge' ? value : undefined;
}

/** Spread into Playwright launch options or a config's `use` block. */
export function channelOptions(channel: BrowserChannel | undefined = browserChannel()): { channel?: BrowserChannel } {
  return channel ? { channel } : {};
}
