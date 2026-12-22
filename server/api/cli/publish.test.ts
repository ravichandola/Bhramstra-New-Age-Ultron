// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { PublishSummary } from '@bhramastra/api-contracts';
import { publishSummary } from './publish.ts';

describe('CI publish destination policy', () => {
  it.each(['http://workspace.test', 'https://user:synthetic-marker@workspace.test', 'https://workspace.test/?key=synthetic-marker', 'https://workspace.test/other', 'not a URL'])('refuses unsafe origin before token handoff: %s', async (origin) => {
    const send = vi.fn<typeof fetch>();
    const result = await publishSummary(origin, 'synthetic-marker', {} as PublishSummary, send);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('synthetic-marker');
    expect(send).not.toHaveBeenCalled();
  });

  it('uses verified HTTPS, disables redirects and bounds the operation', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 200 }));
    expect(await publishSummary('https://workspace.test', 'synthetic-token', {} as PublishSummary, send)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledWith('https://workspace.test/functions/v1/ci-api-publish', expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }));
  });
});
