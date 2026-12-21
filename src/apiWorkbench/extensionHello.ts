import {
  WORKBENCH_BRIDGE_VERSION,
  workbenchHelloRequestSchema,
  type WorkbenchHelloResponse,
} from '@bhramastra/api-contracts';
import { consoleBridgeOrigin } from './consoleBridgeOrigin';
import {
  createSupabaseWorkbenchAccess,
  isConsoleSender,
  verifyWorkbenchAccess,
  type AccessStatus as CheckStatus,
  type ConsoleSender as Sender,
  type WorkbenchAccess as ExtensionHelloAccess,
} from './workbenchAccess';

/** One diagnostic only. An external page cannot pass an API request through this listener. */
export function createExtensionHelloListener(origin: string, access: ExtensionHelloAccess) {
  return (message: unknown, sender: Sender, respond: (response: WorkbenchHelloResponse) => void): true | undefined => {
    if (!isConsoleSender(origin, sender)) return;
    const parsed = workbenchHelloRequestSchema.safeParse(message);
    if (!parsed.success) return;

    const { version, userId, workspaceId } = parsed.data;
    const reply = (status: CheckStatus) => respond({
      type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: WORKBENCH_BRIDGE_VERSION, status,
    });
    if (version !== WORKBENCH_BRIDGE_VERSION) {
      reply('incompatible');
      return;
    }
    void verifyWorkbenchAccess(access, userId, workspaceId).then(reply);
    return true;
  };
}

export function registerWorkbenchHello(): void {
  const origin = consoleBridgeOrigin(import.meta.env.WXT_ADMIN_URL, import.meta.env.WXT_WORKBENCH_BRIDGE);
  const access = origin ? createSupabaseWorkbenchAccess() : undefined;
  if (!origin || !access) return;
  chrome.runtime.onMessageExternal?.addListener(createExtensionHelloListener(origin, access));
}
