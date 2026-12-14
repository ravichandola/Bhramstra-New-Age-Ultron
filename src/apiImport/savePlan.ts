import type { TestCase } from '../testcase/types';

export interface SavePlan {
  add: TestCase[];
  /** Already saved and the source gives the same case. */
  unchanged: TestCase[];
  /** Already saved, and the file now says something else. The saved case is kept as it is. */
  changed: TestCase[];
}

/** Re-importing only ever adds: a saved case, edited or not, is never overwritten or copied. */
export function planSave(incoming: readonly TestCase[], saved: readonly TestCase[]): SavePlan {
  const known = new Map(saved.map((tc) => [tc.id, tc]));
  const plan: SavePlan = { add: [], unchanged: [], changed: [] };
  for (const tc of incoming) {
    const existing = known.get(tc.id);
    if (!existing) {
      plan.add.push(tc);
      known.set(tc.id, tc);
    } else if (existing.sourceFingerprint && existing.sourceFingerprint !== tc.sourceFingerprint) plan.changed.push(existing);
    else plan.unchanged.push(existing);
  }
  return plan;
}
