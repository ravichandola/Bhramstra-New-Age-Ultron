import { parseHttpUrl } from '@bhramastra/api-contracts';
import { createRunner, type SecretResolver } from '@bhramastra/api-core';
import { createBrowserTransport } from './browserTransport.ts';

interface Options {
  approvedOrigins: readonly string[];
  secrets: SecretResolver;
}

/** Creates an extension-local runner from explicitly approved canonical HTTP(S) origins. */
export function createBrowserWorkbenchRunner({ approvedOrigins, secrets }: Options) {
  const approved = new Set<string>();
  for (const origin of approvedOrigins) {
    if (parseHttpUrl(origin)?.origin !== origin) throw new TypeError('Expected a canonical HTTP(S) origin.');
    approved.add(origin);
  }
  const isApproved = (value: string): boolean => {
    const url = parseHttpUrl(value);
    return url !== undefined && approved.has(url.origin);
  };

  return createRunner({
    checkDestination: async (url) => isApproved(url),
    transport: createBrowserTransport({ isApproved }),
    secrets,
  });
}
