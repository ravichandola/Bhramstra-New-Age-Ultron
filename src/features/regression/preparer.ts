import { applyDataRows } from '../../testcase/dataSets';
import { pipeline, type TestCasePreparer } from '../../testcase/prepare';

/**
 * What a stored test case goes through before it is replayed, for companion runs and the CI export alike.
 * One stage per line, in order (see docs/test-maintenance-design.md): add a stage here, nowhere else.
 */
export function createPreparer(): TestCasePreparer {
  return pipeline(
    applyDataRows,
  );
}
