import { describe, expect, it } from 'vitest';
import { workbenchHelloRequestSchema, workbenchHelloResponseSchema } from './workbenchBridge';

const hello = {
  type: 'BHRAMASTRA_WORKBENCH_HELLO', version: 1,
  userId: '3edbca4d-3b8f-45f5-8920-aa8d4b3b68b2', workspaceId: '01ba5783-3326-4d0f-9bb7-9fb393aa0c2f',
};

describe('Workbench hello protocol', () => {
  it('validates IDs and permits a clean version mismatch to be reported', () => {
    expect(workbenchHelloRequestSchema.safeParse(hello).success).toBe(true);
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, version: 2 }).success).toBe(true);
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, workspaceId: 'unknown' }).success).toBe(false);
  });

  it('rejects extra payloads on both sides of the connection check', () => {
    const reply = { type: 'BHRAMASTRA_WORKBENCH_HELLO_RESULT', version: 1, status: 'ready' };
    expect(workbenchHelloRequestSchema.safeParse({ ...hello, request: { method: 'GET' } }).success).toBe(false);
    expect(workbenchHelloResponseSchema.safeParse(reply).success).toBe(true);
    expect(workbenchHelloResponseSchema.safeParse({ ...reply, details: {} }).success).toBe(false);
  });
});
