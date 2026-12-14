import { describe, expect, it } from 'vitest';

import { parseArgs, resolveOrigins } from '../args.ts';

const ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('parseArgs', () => {
  it('needs a 32-letter extension id', () => {
    expect(() => parseArgs([])).toThrow('extension id');
    expect(() => parseArgs(['short'])).toThrow('extension id');
  });

  it('keeps what is installed when no origin option is given', () => {
    expect(parseArgs(['--', ID])).toEqual({ command: 'install', extensionIds: [ID], allowOrigins: null, addOrigins: [], purge: false });
  });

  it('collects repeated and comma separated origins as bare origins without duplicates', () => {
    const parsed = parseArgs([ID, '--allow-origin', 'https://www.youtube.com/watch?v=1', '--allow-origin=https://a.test:8443,https://www.youtube.com']);
    expect(parsed.allowOrigins).toEqual(['https://www.youtube.com', 'https://a.test:8443']);
  });

  it('clears origins on request and refuses to mix clearing with adding', () => {
    expect(parseArgs([ID, '--clear-allowed-origins']).allowOrigins).toEqual([]);
    expect(() => parseArgs([ID, '--clear-allowed-origins', '--allow-origin', 'https://a.test'])).toThrow('not both');
  });

  it('collects --add-origin separately from the replacing list', () => {
    const parsed = parseArgs([ID, '--add-origin', 'https://a.test/x', '--add-origin=https://b.test,https://a.test']);
    expect(parsed.allowOrigins).toBeNull();
    expect(parsed.addOrigins).toEqual(['https://a.test', 'https://b.test']);
  });

  it('reads the command, the payload folder and several ids', () => {
    expect(parseArgs(['install', ID, 'a'.repeat(32), '--payload', '/tmp/p'])).toMatchObject({ command: 'install', extensionIds: [ID, 'a'.repeat(32)], payloadDir: '/tmp/p' });
    expect(parseArgs(['uninstall', '--purge'])).toMatchObject({ command: 'uninstall', extensionIds: [], purge: true });
  });

  it('rejects a missing value, a non-web address and an unknown option', () => {
    expect(() => parseArgs([ID, '--allow-origin'])).toThrow('needs an address');
    expect(() => parseArgs([ID, '--add-origin'])).toThrow('--add-origin needs an address');
    expect(() => parseArgs([ID, '--add-origin', 'ftp://a.test'])).toThrow('http');
    expect(() => parseArgs([ID, '--allow-origin', 'ftp://a.test'])).toThrow('http');
    expect(() => parseArgs([ID, '--allow-origin', 'not a url'])).toThrow('not an address');
    expect(() => parseArgs([ID, '--nope'])).toThrow('Unknown option');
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
