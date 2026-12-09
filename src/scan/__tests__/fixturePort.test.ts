import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { describePortHolder, startScanFixtureServer } from '../../../server/scan/fixtureServer';

const open: http.Server[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
});

async function listen(): Promise<number> {
  const server = http.createServer((_req, res) => res.end('x'));
  open.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  return (server.address() as { port: number }).port;
}

describe('fixture server port conflicts', () => {
  it('says the port is in use and what to do, instead of a bare EADDRINUSE', async () => {
    const port = await listen();
    const error = await startScanFixtureServer({ port }).then(
      () => null,
      (e: Error) => e
    );
    expect(error).toBeInstanceOf(Error);
    expect(error!.message).toContain(`Fixture port ${port}`);
    expect(error!.message).toContain('already in use');
    expect(error!.message).toContain('SCAN_FIXTURE_PORT');
    expect((error!.cause as NodeJS.ErrnoException).code).toBe('EADDRINUSE');
  });

  it('names the holder when it can find it, and says nothing about a free port', async () => {
    const port = await listen();
    const holder = await describePortHolder(port);
    if (holder !== null) expect(holder).toContain(`pid ${process.pid}`);
    open.splice(0).forEach((s) => s.close());
    await new Promise((r) => setTimeout(r, 50));
    expect(await describePortHolder(port)).toBeNull();
  });

  it('still starts on a free port', async () => {
    const fixture = await startScanFixtureServer({ port: 0 });
    expect(fixture.port).toBeGreaterThan(0);
    await fixture.close();
  });
});
