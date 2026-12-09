import { describe, expect, it } from 'vitest';

import { buildWrapper, normalizeOrigin, parseInstallArgs, readWrapperOrigins, resolveOrigins } from '../../../scripts/nativeHostWrapper.mjs';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('parseInstallArgs', () => {
  it('needs a 32-letter extension id', () => {
    expect(() => parseInstallArgs([])).toThrow('extension id');
    expect(() => parseInstallArgs(['short'])).toThrow('extension id');
  });

  it('keeps what is installed when no origin option is given', () => {
    expect(parseInstallArgs(['--', ID])).toEqual({ extensionId: ID, allowOrigins: null, addOrigins: [] });
  });

  it('collects repeated and comma separated origins as bare origins without duplicates', () => {
    const parsed = parseInstallArgs([ID, '--allow-origin', 'https://www.youtube.com/watch?v=1', '--allow-origin=https://a.test:8443,https://www.youtube.com']);
    expect(parsed.allowOrigins).toEqual(['https://www.youtube.com', 'https://a.test:8443']);
  });

  it('clears origins on request and refuses to mix clearing with adding', () => {
    expect(parseInstallArgs([ID, '--clear-allowed-origins']).allowOrigins).toEqual([]);
    expect(() => parseInstallArgs([ID, '--clear-allowed-origins', '--allow-origin', 'https://a.test'])).toThrow('not both');
  });

  it('collects --add-origin separately from the replacing list', () => {
    const parsed = parseInstallArgs([ID, '--add-origin', 'https://a.test/x', '--add-origin=https://b.test,https://a.test']);
    expect(parsed.allowOrigins).toBeNull();
    expect(parsed.addOrigins).toEqual(['https://a.test', 'https://b.test']);
  });

  it('rejects a missing value, a non-web address and an unknown option', () => {
    expect(() => parseInstallArgs([ID, '--allow-origin'])).toThrow('needs an address');
    expect(() => parseInstallArgs([ID, '--add-origin'])).toThrow('--add-origin needs an address');
    expect(() => parseInstallArgs([ID, '--add-origin', 'ftp://a.test'])).toThrow('http');
    expect(() => parseInstallArgs([ID, '--allow-origin', 'ftp://a.test'])).toThrow('http');
    expect(() => parseInstallArgs([ID, '--allow-origin', 'not a url'])).toThrow('not an address');
    expect(() => parseInstallArgs([ID, '--nope'])).toThrow('Unknown option');
  });
});

describe('wrapper script', () => {
  const base = { nodePath: '/usr/bin/node', nativeHostPath: '/app/dist-server/nativeHost.mjs' };

  it('only launches the host when no origin is allowed', () => {
    expect(buildWrapper(base)).toBe('#!/bin/sh\nexec "/usr/bin/node" "/app/dist-server/nativeHost.mjs" "$@"\n');
  });

  it('exports the allowed origins before launching the host', () => {
    const script = buildWrapper({ ...base, allowOrigins: ['https://www.youtube.com', 'https://a.test'] });
    expect(script.split('\n')[1]).toBe("export BHRAMASTRA_ALLOWED_ORIGIN='https://www.youtube.com,https://a.test'");
    expect(script).toContain('exec "/usr/bin/node"');
  });

  it('reads back its own origins, and those written by hand with double quotes', () => {
    const script = buildWrapper({ ...base, allowOrigins: ['https://www.youtube.com', 'https://a.test'] });
    expect(readWrapperOrigins(script)).toEqual(['https://www.youtube.com', 'https://a.test']);
    expect(readWrapperOrigins('#!/bin/sh\nexport BHRAMASTRA_ALLOWED_ORIGIN="https://www.youtube.com"\nexec x\n')).toEqual(['https://www.youtube.com']);
    expect(readWrapperOrigins(buildWrapper(base))).toEqual([]);
    expect(readWrapperOrigins('')).toEqual([]);
  });

  it('turns an address with a path into its origin', () => {
    expect(normalizeOrigin('https://staging.example.com/app?x=1')).toBe('https://staging.example.com');
  });
});

describe('resolveOrigins', () => {
  const installed = ['https://www.youtube.com'];

  it('keeps the installed origins when no option is given', () => {
    expect(resolveOrigins({ allowOrigins: null, addOrigins: [] }, installed)).toEqual(installed);
  });

  it('adds to the installed origins without duplicates', () => {
    expect(resolveOrigins({ allowOrigins: null, addOrigins: ['https://a.test', 'https://www.youtube.com'] }, installed)).toEqual([
      'https://www.youtube.com',
      'https://a.test',
    ]);
  });

  it('replaces the installed origins with --allow-origin, and adds on top of that', () => {
    expect(resolveOrigins({ allowOrigins: ['https://b.test'], addOrigins: ['https://a.test'] }, installed)).toEqual(['https://b.test', 'https://a.test']);
  });

  it('starts from nothing after --clear-allowed-origins', () => {
    expect(resolveOrigins({ allowOrigins: [], addOrigins: ['https://a.test'] }, installed)).toEqual(['https://a.test']);
    expect(resolveOrigins({ allowOrigins: [], addOrigins: [] }, installed)).toEqual([]);
  });
});
