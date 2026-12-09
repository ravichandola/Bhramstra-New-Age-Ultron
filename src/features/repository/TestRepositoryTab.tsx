import { PAGE_TITLE } from '../ui/EmptyState';
import { Library } from 'lucide-react';
import { useState } from 'react';
import { useSessionStore } from '../../store/useSessionStore';
import { useTestCaseStore } from '../../store/useTestCaseStore';
import { AutomationSuitePanel } from './AutomationSuitePanel';
import { ManualSuitePanel } from './ManualSuitePanel';
import { ghostBtn } from './ui';

type Kind = 'manual' | 'automation';

const SEGMENTS: { id: Kind; label: string }[] = [
  { id: 'manual', label: 'Manual suite' },
  { id: 'automation', label: 'Automation suite' },
];

/**
 * Test Repository: authorized test cases, grouped into manual suites (run by hand) and automation
 * suites (run with Playwright). Authorizing stays in Review; only authorized test cases appear here.
 */
export function TestRepositoryTab() {
  const [kind, setKind] = useState<Kind>('manual');
  const authorized = useTestCaseStore((s) => s.testCases.filter((t) => t.status === 'approved').length);
  const waiting = useTestCaseStore((s) => s.testCases.filter((t) => t.status !== 'approved').length);
  const setActiveTab = useSessionStore((s) => s.setActiveTab);

  return (
    <section aria-label="Test repository" data-testid="repo-section" className="flex flex-col gap-3">
      <header className="flex items-center justify-between px-1">
        <h1 className={`${PAGE_TITLE} flex items-center gap-2`}>
          <Library size={17} className="text-accent-text" aria-hidden="true" /> Test repository
        </h1>
        <span className="rounded-full border border-line bg-card px-2.5 py-0.5 font-mono text-[12px] text-muted" title="Authorized test cases" data-testid="repo-count">{authorized}</span>
      </header>

      <div role="tablist" aria-label="Suite type" className="grid grid-cols-2 gap-1 rounded-[var(--radius-btn)] border border-line bg-bg p-1">
        {SEGMENTS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`repo-tab-${s.id}`}
            aria-selected={kind === s.id}
            aria-controls={`repo-panel-${s.id}`}
            data-testid={`repo-tab-${s.id}`}
            className={`min-h-[38px] rounded-[calc(var(--radius-btn)-2px)] px-3 text-[13px] font-semibold transition-colors ${kind === s.id ? 'bg-accent/15 text-accent-text' : 'text-muted hover:text-text'}`}
            onClick={() => setKind(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      {waiting > 0 && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-[12px] text-muted" data-testid="repo-waiting">
          {waiting} {waiting === 1 ? 'test case is' : 'test cases are'} waiting for authorization in Review.
          <button type="button" className={`${ghostBtn} !min-h-[32px] !w-auto !px-3 !text-[12px]`} onClick={() => setActiveTab('review')}>Open Review</button>
        </p>
      )}

      <div role="tabpanel" id={`repo-panel-${kind}`} aria-labelledby={`repo-tab-${kind}`}>
        {kind === 'manual' ? <ManualSuitePanel /> : <AutomationSuitePanel />}
      </div>
    </section>
  );
}
