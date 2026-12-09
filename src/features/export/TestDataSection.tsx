import { ShieldCheck } from 'lucide-react';
import { useEffect } from 'react';
import { AI_USABLE } from '../../ai/types';
import { useAiStore } from '../../store/useAiStore';
import { useTestDataStore } from '../../store/useTestDataStore';
import { AiActionButton } from './AiActionButton';
import type { TestDataView } from './useTestData';

/** Shows which typed values will leave the exported steps as `TEST_DATA` variables. Detection is rule-based; AI only suggests names. */
export function TestDataSection({ testData }: { testData: TestDataView }) {
  const { detected, enabled } = testData;
  const setEnabled = useTestDataStore((s) => s.setEnabled);
  const availability = useAiStore((s) => s.availability);
  const hasNames = useAiStore((s) => Object.keys(s.variableNames).length > 0);
  const refreshAvailability = useAiStore((s) => s.refreshAvailability);
  const generateVariableNames = useAiStore((s) => s.generateVariableNames);
  const clearVariableNames = useAiStore((s) => s.clearVariableNames);

  useEffect(() => {
    void refreshAvailability();
  }, [refreshAvailability]);

  if (detected.length === 0) {
    return <p data-testid="test-data-empty" className="m-0 text-[12px] text-muted">No sensitive or personal values detected in the typed inputs.</p>;
  }

  return (
    <div data-testid="test-data" className="flex min-w-0 flex-col gap-2">
      <label className="flex items-start gap-2 text-[12px] text-text">
        <input type="checkbox" data-testid="test-data-toggle" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="mt-0.5" />
        <span>
          Move {detected.length} detected value{detected.length === 1 ? '' : 's'} into <code>TEST_DATA</code> in exports.
          Secrets are never written to the file.
        </span>
      </label>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12px]">
        {detected.map((v) => (
          <li key={v.key} data-testid={`test-data-${v.name}`} className="flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 truncate"><code>{v.name}</code> <span className="text-muted">· {v.fieldLabel || v.kind}</span></span>
            <span className={`inline-flex shrink-0 items-center gap-1 text-[11px] ${v.secret ? 'text-warning' : 'text-muted'}`}>
              {v.secret && <ShieldCheck size={12} aria-hidden="true" />}
              {v.secret ? `secret · ${v.envName}` : v.kind}
            </span>
          </li>
        ))}
      </ul>
      {AI_USABLE.has(availability) && (
        <>
          <AiActionButton
            task="names"
            testId="ai-names-btn"
            idleLabel={hasNames ? 'Re-suggest variable names with AI' : 'Suggest variable names with AI'}
            busyLabel="Naming variables…"
            onClick={() => void generateVariableNames(detected)}
          />
          {hasNames && (
            <button type="button" onClick={clearVariableNames} className="self-start text-[12px] text-muted underline hover:text-text">Use default names</button>
          )}
        </>
      )}
    </div>
  );
}
