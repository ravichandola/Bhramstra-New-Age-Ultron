// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createJsonLogger } from './logger.ts';

describe('createJsonLogger', () => {
  it('writes one JSON line per entry with only the allowed fields', () => {
    const lines: string[] = [];
    const logger = createJsonLogger((line) => lines.push(line), () => 5);
    logger.log({ event: 'execution', executionId: 'e', workspaceId: 'w', host: 'example.com', outcome: 'response', status: 200, bytes: 3, durationMs: 4, url: 'https://x/?k=v' } as never);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toEqual({ ts: 5, event: 'execution', executionId: 'e', workspaceId: 'w', host: 'example.com', outcome: 'response', status: 200, bytes: 3, durationMs: 4 });
  });

  it('replaces a host that is not a plain host name and cuts long values', () => {
    const lines: string[] = [];
    const logger = createJsonLogger((line) => lines.push(line), () => 1);
    logger.log({ event: 'guard_refused', executionId: 'e'.repeat(500), workspaceId: 'w', host: 'a/b?token=1', reason: 'blocked:private' });
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.host).toBe('?');
    expect(parsed.executionId).toHaveLength(128);
  });
});
