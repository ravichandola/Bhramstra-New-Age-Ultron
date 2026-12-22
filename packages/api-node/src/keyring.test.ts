// @vitest-environment node
import { expect, it } from 'vitest';
import {
  createInMemoryKeyring, createKeyringSecretResolver, createUnavailableKeyring, KeyringUnavailableError,
} from './keyring.ts';

const signal = new AbortController().signal;

it('resolves a secret name from the keyring, scoped, and returns undefined when it is not stored', async () => {
  const keyring = createInMemoryKeyring();
  const resolver = createKeyringSecretResolver(keyring, { scope: 'env-a' });
  await resolver.store('api_token', 'value-1');
  expect(await resolver.resolve({ secret: 'api_token' }, signal)).toBe('value-1');
  expect(await resolver.resolve({ secret: 'other' }, signal)).toBeUndefined();
  expect(await createKeyringSecretResolver(keyring, { scope: 'env-b' }).resolve({ secret: 'api_token' }, signal)).toBeUndefined();
  expect(await resolver.remove('api_token')).toBe(true);
  expect(await resolver.resolve({ secret: 'api_token' }, signal)).toBeUndefined();
});

it('does not read the keyring once cancelled', async () => {
  const keyring = createInMemoryKeyring();
  const resolver = createKeyringSecretResolver(keyring);
  await resolver.store('t', 'v');
  const controller = new AbortController();
  controller.abort();
  expect(await resolver.resolve({ secret: 't' }, controller.signal)).toBeUndefined();
});

it('says "keyring unavailable" with the stub, stores nothing, and resolves nothing', async () => {
  const keyring = createUnavailableKeyring();
  await expect(keyring.set('s', 'a', 'v')).rejects.toThrow(new KeyringUnavailableError());
  await expect(keyring.get('s', 'a')).rejects.toThrow('keyring unavailable');
  const resolver = createKeyringSecretResolver(keyring);
  expect(await resolver.available()).toBe(false);
  expect(await resolver.resolve({ secret: 't' }, signal)).toBeUndefined();
  await expect(resolver.store('t', 'v')).rejects.toBeInstanceOf(KeyringUnavailableError);
});

it('reports a working keyring as available', async () => {
  expect(await createKeyringSecretResolver(createInMemoryKeyring()).available()).toBe(true);
});
