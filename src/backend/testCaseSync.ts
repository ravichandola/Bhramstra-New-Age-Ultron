import { CHECKPOINT_KINDS } from '../shared/checkpointKinds';
import { db } from '../storage/db';
import type { ReviewDecision, TestCase, TestCaseApproval, TestCaseRecording, TestCaseStep, TestDataRow } from '../testcase/types';
import type { WireTestCase } from './redactForUpload';
import type { OutboxEntry, Row, SyncClient, TableAdapter } from './sync';

/** Recordings up to this size travel inside the row; larger ones go to the workspace bucket first. */
export const INLINE_RECORDING_LIMIT = 256 * 1024;

export interface SubmitPayload {
  testCase: WireTestCase;
  recording: TestCaseRecording | null;
}

export interface ReviewPayload {
  decision: ReviewDecision;
  comment: string;
}

const SERVER_DECISION: Record<ReviewDecision, string> = { approved: 'approve', rejected: 'reject', sent_back: 'send_back' };

/** A file name the bucket accepts, whatever characters the id has. */
export function recordingPath(workspaceId: string, id: string): string {
  return `${workspaceId}/test-cases/${id.replace(/[^A-Za-z0-9._-]/g, '_')}.json`;
}

const ms = (iso: unknown): number | undefined => (typeof iso === 'string' ? Date.parse(iso) : undefined);
const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

/** A row id the companion accepts in `<test case id>::<row id>`. */
const ROW_ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

/** The data rows of a server row; anything that is not a row is dropped rather than trusted. */
export function dataSetsOf(row: Row): TestDataRow[] {
  const list = Array.isArray(row.data_sets) ? (row.data_sets as unknown[]) : [];
  const seen = new Set<string>();
  return list.flatMap((r) => {
    if (!r || typeof r !== 'object') return [];
    const o = r as Record<string, unknown>;
    if (typeof o.id !== 'string' || !ROW_ID_RE.test(o.id) || seen.has(o.id)) return [];
    seen.add(o.id);
    const values = o.values && typeof o.values === 'object' && !Array.isArray(o.values)
      ? Object.fromEntries(Object.entries(o.values as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {};
    const out = o.outcome as Record<string, unknown> | undefined;
    const kind = CHECKPOINT_KINDS.find((k) => k === out?.assertion);
    const outcome = out && typeof out.stepId === 'string' && kind
      ? { stepId: out.stepId, assertion: kind, value: String(out.value ?? ''), stopAfter: out.stopAfter === true }
      : undefined;
    return [{ id: o.id, name: String(o.name ?? ''), enabled: o.enabled !== false, values, ...(outcome ? { outcome } : {}) }];
  });
}

function approvalsOf(row: Row): TestCaseApproval[] {
  const list = Array.isArray(row.approvals) ? (row.approvals as Array<Record<string, unknown>>) : [];
  return list.map((a) => ({ userId: String(a.user_id ?? ''), name: String(a.name ?? 'Someone'), at: ms(a.at) ?? 0 }));
}

/**
 * The local copy after a server row arrives. Review fields always come from the server. The text comes from the
 * server too, except on the computer that submitted this round: there the unredacted local text is kept.
 */
export function mergeRemoteTestCase(local: TestCase | undefined, row: Row): TestCase {
  const round = Number(row.round ?? 0);
  const sameSubmission = !!local && local.authorId === row.author_id && (local.round ?? round) === round && local.steps.length > 0;
  const content = sameSubmission
    ? { title: local!.title, objective: local!.objective, preconditions: local!.preconditions, steps: local!.steps, dataSets: local!.dataSets }
    : {
        title: String(row.title ?? ''),
        objective: String(row.objective ?? ''),
        preconditions: String(row.preconditions ?? ''),
        steps: (Array.isArray(row.steps) ? row.steps : []) as TestCaseStep[],
        dataSets: dataSetsOf(row),
      };
  const recording = local?.recording ?? ((row.recording as TestCaseRecording | null) || undefined);
  return {
    ...(local ?? {}),
    id: String(row.id),
    sessionId: local?.sessionId ?? String(row.id),
    generatedAt: local?.generatedAt ?? ms(row.generated_at) ?? ms(row.submitted_at) ?? Date.now(),
    ...content,
    status: row.status as TestCase['status'],
    authorChecked: Boolean(row.author_checked),
    submittedBy: str(row.author_name),
    submittedAt: ms(row.submitted_at),
    reviewer: str(row.reviewer_name),
    reviewerId: str(row.reviewer_id),
    decidedAt: ms(row.decided_at),
    reviewComment: str(row.review_comment),
    approvals: approvalsOf(row),
    approvalsNeeded: Number(row.approvals_needed ?? 1),
    round,
    workspaceId: String(row.workspace_id),
    authorId: str(row.author_id),
    remoteUpdatedAt: str(row.updated_at),
    pendingDecision: undefined,
    recording,
    recordingPath: recording ? undefined : str(row.recording_path),
  };
}

export interface TestCaseSyncHooks {
  /** Local test cases changed: reload what the panel shows. */
  afterApply: () => Promise<void>;
  /** The server refused a change; the local copy was put back. `message` is for people. */
  onRejected: (testCaseId: string, op: string, message: string) => Promise<void> | void;
}

async function single(client: SyncClient, fn: string, args: Record<string, unknown>): Promise<Row[]> {
  const data = await client.rpc(fn, args);
  if (!data) return [];
  return (Array.isArray(data) ? data : [data]) as Row[];
}

async function downloadRecording(client: SyncClient, path: string): Promise<TestCaseRecording | undefined> {
  try {
    const blob = await client.download(path);
    return JSON.parse(await blob.text()) as TestCaseRecording;
  } catch {
    return undefined; // Kept as recordingPath; fetched again on a later pull.
  }
}

export function testCaseAdapter(hooks: TestCaseSyncHooks): TableAdapter {
  return {
    table: 'test_cases',

    async push(client, entry: OutboxEntry) {
      const ws = entry.workspaceId;
      switch (entry.op) {
        case 'submit': {
          const { testCase, recording } = entry.payload as SubmitPayload;
          const json = recording ? JSON.stringify(recording) : null;
          if (json && json.length > INLINE_RECORDING_LIMIT) {
            const path = recordingPath(ws, testCase.id);
            await client.upload(path, new Blob([json], { type: 'application/json' }), 'application/json');
            return single(client, 'submit_test_case', { p_workspace: ws, p_case: testCase, p_recording: null, p_recording_path: path });
          }
          return single(client, 'submit_test_case', { p_workspace: ws, p_case: testCase, p_recording: recording, p_recording_path: null });
        }
        case 'review': {
          const { decision, comment } = entry.payload as ReviewPayload;
          return single(client, 'review_test_case', { p_workspace: ws, p_id: entry.key, p_decision: SERVER_DECISION[decision], p_comment: comment || null });
        }
        case 'withdraw':
          return single(client, 'withdraw_test_case', { p_workspace: ws, p_id: entry.key });
        case 'vitals':
          await client.rpc('record_test_case_vitals', { p_workspace: ws, p_id: entry.key, p_vitals: (entry.payload as { vitals: unknown[] }).vitals });
          return [];
        case 'delete':
          await client.rpc('delete_test_case', { p_workspace: ws, p_id: entry.key });
          return [];
        default:
          return [];
      }
    },

    async applyRemote(rows, ctx) {
      let changed = false;
      for (const row of rows) {
        const id = String(row.id);
        if (ctx.pending.has(id)) continue; // A local change is on its way; the server's answer to it is applied then.
        const local = await db.testCases.get(id);
        if (local?.workspaceId && local.workspaceId !== ctx.workspaceId) continue;
        if (row.deleted_at) {
          if (local) {
            await db.testCases.delete(id);
            changed = true;
          }
          continue;
        }
        if (local?.remoteUpdatedAt && local.remoteUpdatedAt === row.updated_at && !local.pendingDecision) continue;
        const next = mergeRemoteTestCase(local, row);
        if (!next.recording && next.recordingPath) {
          const recording = await downloadRecording(ctx.client, next.recordingPath);
          if (recording) Object.assign(next, { recording, recordingPath: undefined });
        }
        await db.testCases.put(next);
        changed = true;
      }
      if (changed) await hooks.afterApply();
    },

    async onRejected(entry, message) {
      // Web Vitals only feed the team metrics; when the test case itself was refused, that error is the one to show.
      if (entry.op === 'vitals') return;
      const tc = await db.testCases.get(entry.key);
      if (tc && entry.op === 'submit' && tc.status === 'submitted' && !tc.round) {
        // Never reached the workspace: it is a local draft again.
        await db.testCases.put({ ...tc, status: 'draft', workspaceId: undefined, authorId: undefined, submittedBy: undefined, submittedAt: undefined });
      } else if (tc && entry.op === 'submit') {
        await db.testCases.put({ ...tc, status: 'draft' });
      } else if (tc && entry.op === 'review') {
        await db.testCases.put({ ...tc, pendingDecision: undefined });
      } else if (tc && entry.op === 'withdraw') {
        await db.testCases.put({ ...tc, remoteUpdatedAt: undefined });
      }
      await hooks.afterApply();
      await hooks.onRejected(entry.key, entry.op, message);
    },
  };
}
