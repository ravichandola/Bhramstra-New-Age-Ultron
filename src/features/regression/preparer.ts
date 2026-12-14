import { expandBlocks } from '../../blocks/expand';
import type { ReusableBlock } from '../../blocks/types';
import type { SharedElement } from '../../elements/types';
import { resolveElements } from '../../elements/resolve';
import { applyDataRows } from '../../testcase/dataSets';
import { pipeline, type TestCasePreparer } from '../../testcase/prepare';

/** The shared things a stored test case points at. Passed in, so the pipeline never reads a store itself. */
export interface PreparerSources {
  elements?: readonly SharedElement[];
  /** Blocks whose recording is on this computer (see readyBlocks). */
  blocks?: readonly ReusableBlock[];
}

/**
 * What a stored test case goes through before it is replayed, for companion runs and the CI export alike.
 * One stage per line, in order (see docs/test-maintenance-design.md): add a stage here, nowhere else.
 * Blocks first, so their inlined steps are there when elements resolve; then elements, which update the test
 * case's own steps and the inlined ones alike; data rows last, so every row gets the final steps.
 */
export function createPreparer({ elements = [], blocks = [] }: PreparerSources = {}): TestCasePreparer {
  return pipeline(
    expandBlocks(blocks),
    resolveElements(elements),
    applyDataRows,
  );
}
