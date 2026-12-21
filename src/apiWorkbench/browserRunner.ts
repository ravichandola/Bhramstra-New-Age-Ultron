import { isUrlAllowedByHosts, parseHttpUrl } from '@bhramastra/api-contracts';
import { createRunner, type SecretResolver, type TokenProvider } from '@bhramastra/api-core';
import { createBrowserTransport } from './browserTransport.ts';

interface Options {
  approvedOrigins: readonly string[];
  secrets: SecretResolver;
  /** Optional admin-configured host allowlist from the active shared environment; narrows approval, never widens it. */
  allowedHosts?: readonly string[];
  /** Gives OAuth 2.0 requests their token. Without it they are refused, never sent without one. */
  tokens?: TokenProvider;
  /** Lowers the response preview cap (tests and small screens); never raises it above the engine's cap. */
  previewBytes?: number;
}

/** Creates an extension-local runner from explicitly approved canonical HTTP(S) origins. */
export function createBrowserWorkbenchRunner({ approvedOrigins, secrets, allowedHosts = [], tokens, previewBytes }: Options) {
  const approved = new Set<string>();
  for (const origin of approvedOrigins) {
    if (parseHttpUrl(origin)?.origin !== origin) throw new TypeError('Expected a canonical HTTP(S) origin.');
    approved.add(origin);
  }
  const isApproved = (value: string): boolean => {
    const url = parseHttpUrl(value);
    return url !== undefined && approved.has(url.origin) && isUrlAllowedByHosts(url.href, allowedHosts);
  };

  return createRunner({
    checkDestination: async (url) => isApproved(url),
    transport: createBrowserTransport({ isApproved }),
    secrets,
    ...(tokens === undefined ? {} : { tokens }),
    ...(previewBytes === undefined ? {} : { previewBytes }),
  });
}
