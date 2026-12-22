import type { SecretRef } from '@bhramastra/api-contracts';
import type { SecretResolver } from '@bhramastra/api-core';

/**
 * Where secret values live on the person's computer. The operating system's keyring is the intended store, but the
 * library that talks to it is an open decision (docs/Workbench/spikes/s5-keyring.md), so the rest of the code
 * depends on this interface only.
 */
export interface Keyring {
  get(service: string, account: string): Promise<string | undefined>;
  set(service: string, account: string, value: string): Promise<void>;
  delete(service: string, account: string): Promise<boolean>;
}

export class KeyringUnavailableError extends Error {
  readonly code = 'keyring_unavailable';
  constructor() { super('keyring unavailable'); }
}

/** For tests and development. Holds values in memory only. */
export function createInMemoryKeyring(): Keyring {
  const values = new Map<string, string>();
  const key = (service: string, account: string) => `${service}\0${account}`;
  return {
    get: async (service, account) => values.get(key(service, account)),
    set: async (service, account, value) => { values.set(key(service, account), value); },
    delete: async (service, account) => values.delete(key(service, account)),
  };
}

/** Used until a keyring library is chosen: every call says so, and nothing is stored anywhere. */
export function createUnavailableKeyring(): Keyring {
  const fail = async (): Promise<never> => { throw new KeyringUnavailableError(); };
  return { get: fail, set: fail, delete: fail };
}

export const KEYRING_SERVICE = 'bhramastra-workbench';

export interface KeyringSecretResolver extends SecretResolver {
  /** False when the keyring cannot be used at all, so the Console can say "keyring unavailable" instead of "missing secret". */
  available(): Promise<boolean>;
  store(name: string, value: string): Promise<void>;
  remove(name: string): Promise<boolean>;
}

/** Resolves a secret name to its value from a keyring. The name is the only thing that ever travels. */
export function createKeyringSecretResolver(
  keyring: Keyring,
  options: { service?: string; scope?: string } = {},
): KeyringSecretResolver {
  const service = options.service ?? KEYRING_SERVICE;
  const account = (name: string) => (options.scope ? `${options.scope}/${name}` : name);
  return {
    async resolve(ref: Readonly<SecretRef>, signal) {
      if (signal.aborted) return undefined;
      try {
        return await keyring.get(service, account(ref.secret));
      } catch {
        return undefined;
      }
    },
    async available() {
      try {
        await keyring.get(service, '\0probe');
        return true;
      } catch {
        return false;
      }
    },
    store: (name, value) => keyring.set(service, account(name), value),
    remove: (name) => keyring.delete(service, account(name)),
  };
}
