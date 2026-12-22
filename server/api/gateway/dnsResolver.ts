import { lookup } from 'node:dns/promises';
import type { Resolver } from '@bhramastra/api-core';

const DNS_TIMEOUT_MS = 5000;

/** Resolves A and AAAA records with the system resolver. The guard calls it once per name and hop. */
export const nodeResolver: Resolver = async (host, signal) => {
  const timeout = AbortSignal.timeout(DNS_TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const answers = await Promise.race([
    lookup(host, { all: true, verbatim: true }),
    new Promise<never>((_resolve, reject) => {
      stop.addEventListener('abort', () => reject(new Error('dns aborted')), { once: true });
    }),
  ]);
  return answers.map((answer) => answer.address);
};
