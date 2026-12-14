import type { TestCaseRepository } from '../../application/ports';
import type { TestCaseSummary } from '../../domain/testCase';
import type { ReusableBlock, TestCaseRecording, TestCaseStep } from '../../shared-kernel/testCases';
import { check, type ClientProvider } from './client';
import { toSharedTestCase, type TestCaseRow } from './testCaseMapper';

export function supabaseTestCaseRepository(db: ClientProvider): TestCaseRepository {
  return {
    async list(workspaceId) {
      const rows = check(
        await db()
          .from('test_cases')
          .select('id, title, status, author_name, updated_at, steps, revision')
          .eq('workspace_id', workspaceId)
          .is('deleted_at', null)
          .order('updated_at', { ascending: false }),
      ) as Array<{
        id: string;
        title: string;
        status: TestCaseSummary['status'];
        author_name: string | null;
        updated_at: string | null;
        steps: unknown;
        revision?: number | null;
      }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        title: r.title || 'Untitled test case',
        status: r.status,
        author: r.author_name ?? 'Someone',
        updatedAt: r.updated_at,
        stepCount: Array.isArray(r.steps) ? r.steps.length : 0,
        steps: Array.isArray(r.steps)
          ? (r.steps as TestCaseStep[]).map((s) => ({ action: String(s.action ?? ''), expected: String(s.expected ?? ''), blockId: s.blockId }))
          : [],
        revision: typeof r.revision === 'number' ? r.revision : 1,
      }));
    },

    async get(workspaceId, id) {
      const rows = check(
        await db()
          .from('test_cases')
          .select('id, title, objective, preconditions, status, author_name, author_id, updated_at, revision, recording, recording_path, data_sets, approvals, approvals_needed, review_comment, published_snapshot, steps')
          .eq('workspace_id', workspaceId)
          .eq('id', id)
          .is('deleted_at', null)
          .limit(1),
      ) as Array<TestCaseRow>;
      const r = rows?.[0];
      return r ? toSharedTestCase(r) : null;
    },

    async waitingForReview(workspaceId) {
      const rows = check(
        await db().from('test_cases').select('id, title, author_name, submitted_at, approvals, approvals_needed')
          .eq('workspace_id', workspaceId).eq('status', 'submitted').is('deleted_at', null)
          .order('submitted_at', { ascending: true }).limit(200),
      ) as Array<{ id: string; title: string; author_name: string | null; submitted_at: string | null; approvals: unknown[] | null; approvals_needed: number }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        title: r.title || 'Untitled test case',
        author: r.author_name ?? 'Someone',
        submittedAt: r.submitted_at,
        approvals: r.approvals?.length ?? 0,
        approvalsNeeded: r.approvals_needed,
      }));
    },

    async blocks(workspaceId) {
      const rows = check(
        await db()
          .from('reusable_blocks')
          .select('id, name, steps, recording, updated_at')
          .eq('workspace_id', workspaceId)
          .is('deleted_at', null),
      ) as Array<{ id: string; name: string; steps: unknown; recording: unknown; updated_at: string | null }>;
      return (rows ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        steps: Array.isArray(r.steps) ? (r.steps as TestCaseStep[]) : [],
        recording: (r.recording as TestCaseRecording) ?? { session: { id: r.id, entryRoute: '', startedAt: 0 }, actions: [], checkpoints: [] },
        createdAt: 0,
        updatedAt: r.updated_at ? Date.parse(r.updated_at) : 0,
      }));
    },

    async library(workspaceId) {
      const rows = check(
        await db()
          .from('test_cases')
          .select('id, title, status, steps, data_sets, published_snapshot, recording, recording_path')
          .eq('workspace_id', workspaceId)
          .is('deleted_at', null)
          // Approved now, or approved before and being edited again.
          .or('status.eq.approved,published_snapshot.not.is.null'),
      ) as Array<TestCaseRow & { published_snapshot: { steps?: unknown; data_sets?: unknown } | null }>;
      return Promise.all((rows ?? []).map(async (r) => {
        const approved = r.status === 'approved' ? null : r.published_snapshot;
        const tc = toSharedTestCase({ ...r, ...(approved ? { steps: approved.steps, data_sets: approved.data_sets } : {}) });
        let recording = tc.recording ?? null;
        if (!recording && r.recording_path) {
          const { data } = await db().storage.from('workspace').download(r.recording_path);
          // Without the file the steps are still listed, as written instructions.
          recording = data ? (JSON.parse(await data.text()) as TestCaseRecording) : null;
        }
        return { id: tc.id, title: tc.title, steps: tc.steps, dataSets: tc.dataSets ?? [], recording };
      }));
    },

    async addBlock(workspaceId, block) {
      const existing = check(
        await db().from('reusable_blocks').select('id, deleted_at').eq('workspace_id', workspaceId).eq('id', block.id).limit(1),
      ) as Array<{ id: string; deleted_at: string | null }>;
      if (existing?.[0] && !existing[0].deleted_at) return block.id;
      const id = existing?.[0] ? `${block.id}-${block.updatedAt.toString(36)}` : block.id;
      const { error } = await db().from('reusable_blocks').insert({
        workspace_id: workspaceId, id, name: block.name, steps: block.steps, recording: block.recording, revision: block.updatedAt,
      });
      // Someone added the same step a moment ago: theirs is as good.
      if (error && error.code !== '23505') check({ data: null, error });
      return id;
    },

    async saveDraft(workspaceId, id, patch, expectedRevision) {
      const row = check(
        await db().rpc('save_test_case_draft', {
          p_workspace: workspaceId,
          p_id: id,
          p_case: patch,
          p_expected_revision: expectedRevision,
        }),
      ) as TestCaseRow;
      return toSharedTestCase(row);
    },

    async startRevision(workspaceId, id) {
      const row = check(
        await db().rpc('edit_approved_test_case', { p_workspace: workspaceId, p_id: id }),
      ) as TestCaseRow;
      return toSharedTestCase(row);
    },

    async submit(workspaceId, id, expectedRevision) {
      const row = check(
        await db().rpc('submit_web_test_case', { p_workspace: workspaceId, p_id: id, p_expected_revision: expectedRevision }),
      ) as TestCaseRow;
      return toSharedTestCase(row);
    },

    async review(workspaceId, id, decision, comment, expectedRevision) {
      const row = check(
        await db().rpc('review_test_case', {
          p_workspace: workspaceId,
          p_id: id,
          p_decision: decision,
          p_comment: comment,
          p_expected_revision: expectedRevision,
        }),
      ) as TestCaseRow;
      return toSharedTestCase(row);
    },
  };
}
