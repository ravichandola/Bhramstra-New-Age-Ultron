import { describe, expect, it } from 'vitest';
import { parseArgs } from './args.ts';

describe('parseArgs', () => {
  it('reads run with options', () => {
    expect(parseArgs(['run', 'p', '--suite', 's', '--junit', 'j.xml', '--publish', '--allow-unapproved'])).toEqual({
      cmd: 'run', target: 'p', suite: 's', junit: 'j.xml', publish: true, allowUnapproved: true,
    });
  });
  it.each([
    [['run'], 'Use: run'],
    [['run', 'a', 'b'], 'Use: run'],
    [['run', 'p', '--junit'], '--junit needs a value'],
    [['run', 'p', '--ci-token=abc'], 'BHRAMASTRA_CI_TOKEN'],
    [['pack'], 'Unknown pack command'],
    [['pack', 'check'], 'pack check'],
    [['nope'], 'Unknown command'],
  ])('refuses %j', (argv, text) => {
    const parsed = parseArgs(argv);
    expect(parsed.cmd).toBe('usage_error');
    expect(JSON.stringify(parsed)).toContain(text);
  });
  it('shows help and version', () => {
    expect(parseArgs(['-h']).cmd).toBe('help');
    expect(parseArgs(['--version']).cmd).toBe('version');
  });
});
