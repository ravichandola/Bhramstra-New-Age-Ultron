import { z } from 'zod';

export const WORKBENCH_BRIDGE_VERSION = 1;

/** The current bridge only checks whether the extension is ready for this workspace. */
export const workbenchHelloRequestSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_HELLO'),
  version: z.int().positive(),
  userId: z.uuid(),
  workspaceId: z.uuid(),
});

export const workbenchHelloResponseSchema = z.strictObject({
  type: z.literal('BHRAMASTRA_WORKBENCH_HELLO_RESULT'),
  version: z.literal(WORKBENCH_BRIDGE_VERSION),
  status: z.enum(['ready', 'sign_in_required', 'account_mismatch', 'workspace_unavailable', 'check_failed', 'incompatible']),
});

export type WorkbenchHelloRequest = z.infer<typeof workbenchHelloRequestSchema>;
export type WorkbenchHelloResponse = z.infer<typeof workbenchHelloResponseSchema>;
