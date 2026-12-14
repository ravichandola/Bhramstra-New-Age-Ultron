import { useState } from 'react';
import { ApiImportError, generateCases, importApiText, type ApiInventory, type Depth, type GeneratedCase } from '../../apiImport';
import { MAX_FILE_BYTES } from '../../apiImport/document';
import type { SavePlan } from '../../apiImport/savePlan';
import type { ApiSuite } from '../../apiRun/types';
import { useApiSuiteStore } from '../../store/useApiSuiteStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import type { TestCase, TestCaseStep } from '../../testcase/types';

export type ImportStage =
  | { name: 'pick' }
  | { name: 'inventory'; inventory: ApiInventory }
  | { name: 'cases'; inventory: ApiInventory }
  | { name: 'saved'; plan: SavePlan; suite: ApiSuite };

/** The import workflow's state. The screens below only draw it and call these. */
export function useApiImport() {
  const addImported = useTestCaseStore((s) => s.addImported);
  const addSuite = useApiSuiteStore((s) => s.addImport);
  const [stage, setStage] = useState<ImportStage>({ name: 'pick' });
  const [error, setError] = useState('');
  const [depth, setDepth] = useState<Depth>('normal');
  const [operations, setOperations] = useState<ReadonlySet<string>>(new Set());
  const [cases, setCases] = useState<GeneratedCase[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const open = async (file: File) => {
    setError('');
    try {
      if (file.size > MAX_FILE_BYTES) throw new ApiImportError('The file is larger than 5 MB. Split it and import the parts.');
      const inventory = importApiText(await file.text());
      setOperations(new Set());
      setStage({ name: 'inventory', inventory });
    } catch (cause) {
      // Only our own messages are shown: they never quote the file.
      setError(cause instanceof ApiImportError ? cause.message : 'This file could not be read.');
    }
  };

  const generate = () => {
    if (stage.name !== 'inventory') return;
    const next = generateCases(stage.inventory, operations, Date.now(), depth);
    setCases(next);
    setChosen(new Set(next.map((c) => c.testCase.id)));
    setStage({ name: 'cases', inventory: stage.inventory });
  };

  const edit = (id: string, patch: Partial<Pick<TestCase, 'title'>>, step?: Partial<Pick<TestCaseStep, 'action' | 'expected'>>) =>
    setCases((all) =>
      all.map((c) =>
        c.testCase.id === id
          ? { ...c, testCase: { ...c.testCase, ...patch, steps: step ? c.testCase.steps.map((s, i) => (i === 0 ? { ...s, ...step, edited: true } : s)) : c.testCase.steps } }
          : c,
      ),
    );

  /** Saves the drafts and the automated suite that runs them. */
  const keep = async (inventory: ApiInventory, kept: readonly GeneratedCase[]) => {
    setSaving(true);
    setError('');
    try {
      const plan = await addImported(kept.map((c) => c.testCase));
      const suite = await addSuite(inventory, kept.map((c) => c.item));
      setStage({ name: 'saved', plan, suite });
    } catch {
      setError('The test cases could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    if (stage.name !== 'cases') return;
    // What was edited in the preview is in the case; the request and checks are edited in the suite.
    await keep(stage.inventory, cases.filter((c) => chosen.has(c.testCase.id)));
  };

  /** Everything in one step: all operations, all cases, one suite. */
  const createSuite = async () => {
    if (stage.name !== 'inventory') return;
    await keep(stage.inventory, generateCases(stage.inventory, new Set(stage.inventory.operations.map((o) => o.key)), Date.now(), depth));
  };

  const back = () => {
    setError('');
    if (stage.name === 'cases') setStage({ name: 'inventory', inventory: stage.inventory });
    else setStage({ name: 'pick' });
  };

  return { stage, error, operations, setOperations, cases, chosen, setChosen, saving, open, generate, createSuite, edit, save, back, depth, setDepth };
}
