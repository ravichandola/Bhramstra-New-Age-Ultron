import { checkDestination, checkRedirect, type GuardResult, type Resolver, type Transport } from '@bhramastra/api-core';
import type { PinnedTransport } from './ports.ts';

export interface GuardedTransportOptions {
  inner: PinnedTransport;
  resolver: Resolver;
  /** Called with the guard's reason code and the host (never the URL) each time a destination is refused. */
  onRefused?: (reason: string, host: string | undefined) => void;
  /** Spends a rate-limit token for a redirect hop's host; false means limited. The first hop is limited by the gateway. */
  takeToken?: (host: string) => boolean;
  /** Current membership/policy check before every connection and redirect. Exceptions deny. */
  reauthorize?: () => Promise<boolean>;
}

function hostOf(url: string): string | undefined {
  try { return new URL(url).hostname.toLowerCase(); } catch { return undefined; }
}

/**
 * The only way the gateway reaches the network: every connection and every redirect hop passes the destination guard
 * first, and the inner transport is told which address to connect to. The refusal carries no reason, so a caller
 * cannot probe which internal names exist; the reason goes to the log and the counters.
 */
export function createGuardedTransport(options: GuardedTransportOptions): Transport {
  const { inner, resolver, onRefused, takeToken } = options;
  return {
    capabilities: () => ({ ...inner.capabilities(), runner: 'cloud', privateNetwork: false }),
    async send(request, sendOptions) {
      const authorized = async () => {
        try { return !sendOptions.signal.aborted && (!options.reauthorize || await options.reauthorize()); }
        catch { return false; }
      };
      if (!await authorized()) return { outcome: 'config_error', code: 'authorization_revoked' };
      if (!isHttps(request.url)) {
        onRefused?.('scheme', hostOf(request.url));
        return { outcome: 'config_error', code: 'destination_guard' };
      }
      const guard = await checkDestination(request.url, resolver, { signal: sendOptions.signal });
      if (!guard.ok) {
        onRefused?.(guard.reason, hostOf(request.url));
        return { outcome: 'config_error', code: 'destination_guard' };
      }
      let current = guard.url;
      const guardRedirect = async (location: string, hop: number): Promise<GuardResult> => {
        if (!await authorized()) return { ok: false, reason: 'authorization_revoked' };
        if (!isHttps(location, current)) {
          onRefused?.('scheme', hostOf(location));
          return { ok: false, reason: 'scheme' };
        }
        const next = await checkRedirect(current, location, hop, resolver, { signal: sendOptions.signal });
        if (next.ok) {
          if (!await authorized()) return { ok: false, reason: 'authorization_revoked' };
          if (takeToken && !takeToken(next.hostname)) {
            onRefused?.('rate_limited', next.hostname);
            return { ok: false, reason: 'rate_limited' };
          }
          current = next.url;
          return next;
        }
        onRefused?.(next.reason, hostOf(location) ?? hostOf(current));
        return next;
      };
      if (!await authorized()) return { outcome: 'config_error', code: 'authorization_revoked' };
      return inner.send(request, { ...sendOptions, destination: guard, checkRedirect: guardRedirect });
    },
  };
}

function isHttps(value: string, base?: string): boolean {
  try { return new URL(value, base).protocol === 'https:'; }
  catch { return false; }
}
