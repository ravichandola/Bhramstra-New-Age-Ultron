import type { PublishedSnapshot, SharedTestCase, SharedTestCaseStep } from '../../domain/testCase';
import type { TestCaseRecording, TestCaseStep, TestDataRow } from '../../shared-kernel/testCases';

/** A `test_cases` row as the web app uses it. */
function normalizeStep(s: Record<string, unknown>, index: number): SharedTestCaseStep {
  return {
    ...s,
    id: typeof s.id === 'string' && s.id ? s.id : `step-${index + 1}`,
    step: typeof s.step === 'number' ? s.step : index + 1,
    action: String(s.action ?? ''),
    expected: String(s.expected ?? ''),
    assertion: (s.assertion as TestCaseStep['assertion']) ?? null,
    assertValue: String(s.assertValue ?? ''),
    target: String(s.target ?? ''),
    observed: String(s.observed ?? ''),
    validation: (s.validation as TestCaseStep['validation']) ?? 'inferred',
    included: s.included !== false,
    edited: Boolean(s.edited),
  };
}

export function toSharedTestCase(r: {
  id: string;
  title: string;
  objective?: string | null;
  preconditions?: string | null;
  status: string;
  author_name: string | null;
  author_id?: string | null;
  updated_at: string | null;
  revision?: number | null;
  recording?: unknown;
  recording_path?: string | null;
  data_sets?: unknown;
  approvals?: unknown;
  approvals_needed?: number | null;
  review_comment?: string | null;
  published_snapshot?: unknown;
  steps: unknown;
}): SharedTestCase {
  const steps = Array.isArray(r.steps)
    ? (r.steps as Array<Record<string, unknown>>).map((s, i) => normalizeStep(s, i))
    : [];
  const snap = r.published_snapshot && typeof r.published_snapshot === 'object'
    ? (r.published_snapshot as PublishedSnapshot)
    : null;
  return {
    id: r.id,
    title: r.title || 'Untitled test case',
    objective: r.objective ?? '',
    preconditions: r.preconditions ?? '',
    status: r.status,
    author: r.author_name ?? 'Someone',
    authorId: r.author_id ?? null,
    updatedAt: r.updated_at,
    revision: typeof r.revision === 'number' ? r.revision : 1,
    hasRecording: Boolean(r.recording || r.recording_path),
    recording: (r.recording as TestCaseRecording | null) ?? null,
    dataSets: Array.isArray(r.data_sets) ? (r.data_sets as TestDataRow[]) : [],
    approvals: Array.isArray(r.approvals) ? (r.approvals as SharedTestCase['approvals']) : [],
    approvalsNeeded: typeof r.approvals_needed === 'number' ? r.approvals_needed : 1,
    reviewComment: r.review_comment ?? null,
    publishedSnapshot: snap,
    steps,
  };
}

export type TestCaseRow = Parameters<typeof toSharedTestCase>[0];
