import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchRunnersRequestSchema,
  type Capabilities,
  type WorkbenchRunnersResponse,
} from '@bhramastra/api-contracts';
import { createBrowserTransport } from './browserTransport';
import type { CompanionClient } from './companionClient';
import { isConsoleSender, type ConsoleSender } from './workbenchAccess';

interface Deps {
  companion: Pick<CompanionClient, 'status'>;
  browserCapabilities?: () => Capabilities;
}

/** What the browser runner can do. Nothing is sent: the transport only describes itself. */
export const browserCapabilities = (): Capabilities => createBrowserTransport({ isApproved: () => false }).capabilities();

/**
 * Answers the runner picker: which runners can send right now and what each can do. It carries no account data, and the
 * Computer runner is listed as ready only when the companion answered.
 */
export function createRunnersListener(origin: string, deps: Deps) {
  return (message: unknown, sender: ConsoleSender, respond: (response: WorkbenchRunnersResponse) => void): true | undefined => {
    if (!isConsoleSender(origin, sender)) return;
    const parsed = workbenchRunnersRequestSchema.safeParse(message);
    if (!parsed.success) return;
    if (parsed.data.version !== WORKBENCH_BRIDGE_VERSION) return;

    void deps.companion.status().then((status) => {
      respond({
        type: 'BHRAMASTRA_WORKBENCH_RUNNERS_RESULT',
        version: WORKBENCH_BRIDGE_VERSION,
        runners: [
          { runner: 'browser', state: 'ready', capabilities: (deps.browserCapabilities ?? browserCapabilities)() },
          status
            ? { runner: 'companion', state: 'ready', capabilities: status.capabilities, keyring: status.keyring }
            : { runner: 'companion', state: 'unavailable' },
        ],
      });
    });
    return true;
  };
}
