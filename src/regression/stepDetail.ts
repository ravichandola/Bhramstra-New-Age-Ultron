/**
 * What a regression report says about one step of a test: what was done, with which data, what was
 * expected and what was verified. The spec writes the plan (this shape) into a test annotation when it is
 * built; the companion joins it with what ran, by step title. Text only, and never a secret.
 */
export interface StepDetail {
  /** The test.step title in the spec, e.g. `Step 3: Enter the email`. The join key. */
  title: string;
  /** Stable step identity from TestCaseStep.id (and Block-expanded step id when applicable). */
  stepId?: string;
  /** Data set row id when running a data-driven variant. */
  dataRowId?: string;
  /** action: something done in the page. check: an assertion. safety: the end-of-test safety net. */
  type: 'action' | 'check' | 'safety';
  /** What is done, in plain words. */
  action: string;
  /** The value typed or chosen. Secrets and password fields are shown as hidden, never as text. */
  data?: string;
  /** What should happen, as the reviewer wrote it. */
  expected?: string;
  /** For a check: what exactly is compared, e.g. `Text equals: Monthly Orders Summary`. */
  verify?: string;
  /** The step is on one side of an If, so not running can simply mean the other side was chosen. */
  branch?: boolean;
}

export const STEP_DETAILS_ANNOTATION = 'steps';
/** Most steps carried per test and the longest text per field, so one odd recording cannot bloat a run. */
export const MAX_STEP_DETAILS = 200;
const LIMITS = { title: 300, action: 300, data: 200, expected: 400, verify: 300 } as const;

const oneLine = (text: string, max: number) => text.replace(/\s+/g, ' ').trim().slice(0, max);

/** Clamp a detail written by the spec generator (before it goes into the spec). */
export function clampDetail(detail: StepDetail): StepDetail {
  const out: StepDetail = { title: oneLine(detail.title, LIMITS.title), type: detail.type, action: oneLine(detail.action, LIMITS.action) };
  if (detail.stepId) out.stepId = oneLine(detail.stepId, 120);
  if (detail.dataRowId) out.dataRowId = oneLine(detail.dataRowId, 120);
  if (detail.data) out.data = oneLine(detail.data, LIMITS.data);
  if (detail.expected) out.expected = oneLine(detail.expected, LIMITS.expected);
  if (detail.verify) out.verify = oneLine(detail.verify, LIMITS.verify);
  if (detail.branch) out.branch = true;
  return out;
}

/** Read the annotation text the spec wrote. Anything that is not a well-formed list gives an empty one. */
export function parseStepDetails(description: string | undefined): StepDetail[] {
  if (!description) return [];
  try {
    const raw: unknown = JSON.parse(description);
    if (!Array.isArray(raw)) return [];
    const out: StepDetail[] = [];
    for (const item of raw.slice(0, MAX_STEP_DETAILS)) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      if (typeof o.title !== 'string' || typeof o.action !== 'string') continue;
      const type = o.type === 'check' || o.type === 'safety' ? o.type : 'action';
      out.push(clampDetail({
        title: o.title,
        ...(typeof o.stepId === 'string' ? { stepId: o.stepId } : {}),
        ...(typeof o.dataRowId === 'string' ? { dataRowId: o.dataRowId } : {}),
        type,
        action: o.action,
        ...(typeof o.data === 'string' ? { data: o.data } : {}),
        ...(typeof o.expected === 'string' ? { expected: o.expected } : {}),
        ...(typeof o.verify === 'string' ? { verify: o.verify } : {}),
        ...(o.branch === true ? { branch: true } : {}),
      }));
    }
    return out;
  } catch {
    return [];
  }
}
