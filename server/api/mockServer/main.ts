import { readFileSync } from 'node:fs';
import {
  mockRuntimeBundleSchema,
  mockServerConfigSchema,
  simulatorEnvironmentSchema,
  type MockServerConfig,
  type SimulatorEnvironment,
} from '@bhramastra/api-contracts';
import { startLocalMockServer } from './httpServer.ts';

function parseArg(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 ? args[idx + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const portRaw = parseArg(args, '--port');
  const port = portRaw ? Number(portRaw) : 4010;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write(`Invalid --port value: ${portRaw}\n`);
    process.exitCode = 1;
    return;
  }

  const host = parseArg(args, '--host') ?? '127.0.0.1';
  const configPath = parseArg(args, '--config');
  const allowedOrigins = [
    ...args.flatMap((arg, i) => (arg === '--allow-origin' ? [args[i + 1] ?? ''] : [])),
    ...(process.env.BHRAMASTRA_MOCK_ALLOWED_ORIGINS ?? '').split(',').filter((o) => o.trim()),
  ];
  const mockServers: MockServerConfig[] = [];
  const simulators: SimulatorEnvironment[] = [];

  if (configPath) {
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    const bundle = mockRuntimeBundleSchema.safeParse(raw);
    if (bundle.success) {
      if (bundle.data.mockServer) mockServers.push(bundle.data.mockServer);
      if (bundle.data.simulator) simulators.push(bundle.data.simulator);
    } else {
      const asMock = mockServerConfigSchema.safeParse(raw);
      const asSim = simulatorEnvironmentSchema.safeParse(raw);
      if (asMock.success) mockServers.push(asMock.data);
      else if (asSim.success) simulators.push(asSim.data);
      else {
        process.stderr.write(`Config file ${configPath} is not a valid mock server or simulator bundle.\n`);
        process.exitCode = 1;
        return;
      }
    }
  }

  const handle = await startLocalMockServer({
    host,
    port,
    allowedOrigins,
    ...(mockServers.length > 0 ? { mockServers } : {}),
    ...(simulators.length > 0 ? { simulators } : {}),
  });

  process.stdout.write(`Bhramastra Mock & Simulator Server listening at ${handle.url}\n`);
  process.stdout.write(`  Status:    ${handle.url}/__bhramastra__/status\n`);
  process.stdout.write(`  Mock URL:  ${handle.url}/mock/<slug>/...\n`);
  process.stdout.write(`  Sim URL:   ${handle.url}/sim/<envSlug>/...\n`);

  const shutdown = async () => {
    await handle.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
