import type { SharedElement } from '../../elements/types';
import { resolveElements } from '../../elements/resolve';
import { applyDataRows } from '../../testcase/dataSets';
import { pipeline, type TestCasePreparer } from '../../testcase/prepare';

/** The shared things a stored test case points at. Passed in, so the pipeline never reads a store itself. */
export interface PreparerSources {
  elements?: readonly SharedElement[];
}

/**
 * What a stored test case goes through before it is replayed, for companion runs and the CI export alike.
 * One stage per line, in order (see docs/test-maintenance-design.md): add a stage here, nowhere else.
 * Elements first, so locators are current before anything copies steps; data rows last, so every row gets them.
 */
export function createPreparer({ elements = [] }: PreparerSources = {}): TestCasePreparer {
  return pipeline(
    resolveElements(elements),
    applyDataRows,
  );
}
